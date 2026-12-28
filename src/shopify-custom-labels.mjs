import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {createHmac} from "node:crypto";
import ExcelJS from "exceljs";
const API_VERSION = "2026-07";
const NAMESPACE = "mm-google-shopping";
const LABEL_INDEXES = [
    0,
    1,
    2,
    3,
    4
];
export const SHOPIFY_METAFIELD_EXECUTION_CONFIRMATION = "UPDATE_SHOPIFY_CUSTOM_LABELS";
export class ShopifyVariantMetafieldImportService {
    constructor(config){
        this.config = config;
    }
    async process(input) {
        const values = normalizeSelectedValues(input.values);
        if (input.execute && input.confirmation !== SHOPIFY_METAFIELD_EXECUTION_CONFIRMATION) {
            throw new Error("Confirmation d'exécution incorrecte.");
        }
        const shop = String(this.config.storeDomain || "").trim();
        if (!/^[a-z0-9][a-z0-9-]*[.]myshopify[.]com$/i.test(shop) || !this.config.clientId || !this.config.clientSecret) {
            throw new Error("L'application Shopify Product Labels n'est pas configurée sur le serveur.");
        }
        const references = input.sku ? [input.sku] : await readReferences(input.buffer);
        if (!references.length) {
            throw new Error("Aucune référence trouvée dans le fichier.");
        }
        if (references.length > 2000) {
            throw new Error("Le fichier dépasse 2 000 références.");
        }
        const token = await this.getToken(shop);
        const types = await this.verifyConfiguration(shop, token, Object.keys(values));
        const rows = [];
        const updates = [];
        for (const reference of references){
            try {
                const variants = await this.findActiveVariants(shop, token, reference);
                if (!variants.length) {
                    rows.push({
                        reference,
                        before: "",
                        after: formatLabels(values),
                        status: "not_found"
                    });
                    continue;
                }
                if (variants.length > 1) {
                    rows.push({
                        reference,
                        before: "",
                        after: formatLabels(values),
                        status: "ambiguous",
                        details: `${variants.length} variantes actives`
                    });
                    continue;
                }
                const variant = variants[0];
                const beforeValues = Object.fromEntries(Object.keys(values).map((index)=>[
                        index,
                        getLabel(variant, index)?.value || ""
                    ]));
                const changedIndexes = Object.keys(values).filter((index)=>beforeValues[index] !== values[index]);
                rows.push({
                    reference,
                    product: variant.product.title,
                    variant: variant.title,
                    before: formatLabels(beforeValues),
                    after: formatLabels(values),
                    status: changedIndexes.length ? input.execute ? "updated" : "would_update" : "unchanged"
                });
                for (const index of changedIndexes){
                    updates.push({
                        ownerId: variant.id,
                        compareDigest: getLabel(variant,index)?.compareDigest ?? null,
                        namespace: NAMESPACE,
                        key: `custom_label_${index}`,
                        value: values[index],
                        type: getLabel(variant, index)?.type || types[index]
                    });
                }
            } catch (error) {
                rows.push({
                    reference,
                    before: "",
                    after: formatLabels(values),
                    status: "error",
                    details: error instanceof Error ? error.message : String(error)
                });
            }
        }
        const blocked = rows.some(r=>!["unchanged","would_update","updated"].includes(r.status));
        const fingerprint = createHmac("sha256",this.config.clientSecret).update(JSON.stringify([shop,input.actor,references,values,updates])).digest("hex");
        if (input.execute) {
            if(blocked || !updates.length || input.preview!==fingerprint) throw Error("Simulation absente ou modifiée. Relancez la simulation.");
            await input.record("début", {shop, references, values, fingerprint});
            for(let index = 0; index < updates.length; index += 25){
                try {
                    await this.update(shop, token, updates.slice(index, index + 25));
                    await input.record("confirmé", {fingerprint, from:index, count:Math.min(25,updates.length-index)});
                } catch {
                    throw Error("Traitement interrompu après "+index+" métachamps confirmés. Vérifiez le dernier lot par simulation.");
                }
            }
        }
        const counts = rows.reduce((all, row)=>({
                ...all,
                [row.status]: (all[row.status] || 0) + 1
            }), {});
        return {
            mode: input.execute ? "execute" : "dry-run",
            preview: !input.execute && !blocked && updates.length ? fingerprint : null,
            totalReferences: references.length,
            selectedLabels: Object.keys(values).map(Number),
            counts,
            rows
        };
    }
    async getToken(shop) {
        const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                grant_type: "client_credentials",
                client_id: this.config.clientId,
                client_secret: this.config.clientSecret
            })
        });
        const payload = await response.json();
        if (!response.ok || !payload.access_token) {
            throw new Error("Authentification Shopify refusée.");
        }
        return payload.access_token;
    }
    async verifyConfiguration(shop, token, indexes) {
        const data = await this.graphql(shop, token, `query {
      currentAppInstallation { accessScopes { handle } }
      metafieldDefinitions(first: 20, ownerType: PRODUCTVARIANT, namespace: "${NAMESPACE}") { nodes { key type { name } } }
    }`);
        if (!data.currentAppInstallation.accessScopes.some((scope)=>scope.handle === "write_products")) {
            throw new Error("Permission write_products absente.");
        }
        const types = Object.fromEntries(data.metafieldDefinitions.nodes.map((item)=>[
                item.key.replace("custom_label_", ""),
                item.type.name
            ]));
        const missing = indexes.filter((index)=>!types[index]);
        if (missing.length) {
            throw new Error(`Définition introuvable pour Custom Label ${missing.join(", ")}.`);
        }
        return types;
    }
    async findActiveVariants(shop, token, reference) {
        const data = await this.graphql(shop, token, `query Find($query: String!) {
      productVariants(first: 20, query: $query) { pageInfo { hasNextPage } nodes {
        id sku title product { title status }
        customLabel0: metafield(namespace: "${NAMESPACE}", key: "custom_label_0") { value type compareDigest }
        customLabel1: metafield(namespace: "${NAMESPACE}", key: "custom_label_1") { value type compareDigest }
        customLabel2: metafield(namespace: "${NAMESPACE}", key: "custom_label_2") { value type compareDigest }
        customLabel3: metafield(namespace: "${NAMESPACE}", key: "custom_label_3") { value type compareDigest }
        customLabel4: metafield(namespace: "${NAMESPACE}", key: "custom_label_4") { value type compareDigest }
      } }
    }`, {
            query: `sku:\"${reference.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}\"`
        });
        if(data.productVariants.pageInfo.hasNextPage) throw Error("Trop de variantes pour garantir une correspondance unique.");
        return data.productVariants.nodes.filter((variant)=>variant.sku.trim().toLowerCase() === reference.toLowerCase() && variant.product.status === "ACTIVE");
    }
    async update(shop, token, metafields) {
        const data = await this.graphql(shop, token, `mutation Set($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) { userErrors { message } }
    }`, {
            metafields
        });
        if (data.metafieldsSet.userErrors.length) {
            throw new Error(data.metafieldsSet.userErrors.map((error)=>error.message).join(" | "));
        }
    }
    async graphql(shop, token, query, variables = {}) {
        const response = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
            headers: {
                "Content-Type": "application/json",
                "X-Shopify-Access-Token": token
            },
            body: JSON.stringify({
                query,
                variables
            })
        });
        const payload = await response.json();
        if (!response.ok || payload.errors?.length || !payload.data) {
            throw new Error(payload.errors?.map((error)=>error.message).join(" | ") || `Erreur Shopify ${response.status}.`);
        }
        return payload.data;
    }
}
function normalizeSelectedValues(input) {
    const values = Object.fromEntries(LABEL_INDEXES.flatMap((index)=>{
        const value = String(input[index] || "").trim();
        if (value.length > 100) {
            throw new Error(`Custom Label ${index} dépasse 100 caractères.`);
        }
        return value ? [
            [
                String(index),
                value
            ]
        ] : [];
    }));
    if (!Object.keys(values).length) {
        throw new Error("Sélectionnez et renseignez au moins un Custom Label.");
    }
    return values;
}
function getLabel(variant, index) {
    return variant[`customLabel${index}`];
}
function formatLabels(values) {
    return Object.entries(values).map(([index, value])=>`Label ${index}: ${value || "(vide)"}`).join(" | ");
}
async function readReferences(buffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
        throw new Error("Le fichier Excel ne contient aucune feuille.");
    }
    let referenceColumn = 0;
    sheet.getRow(1).eachCell((cell, column)=>{
        const header = String(cell.text || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        if (header === "reference" || header === "sku") {
            referenceColumn = column;
        }
    });
    if (!referenceColumn) {
        throw new Error("Colonne 'référence' introuvable.");
    }
    if(sheet.rowCount>10001) throw Error("Limite de 10 000 lignes Excel.");
    const references = new Map();
    for(let row = 2; row <= sheet.rowCount; row += 1){
        const reference = sheet.getRow(row).getCell(referenceColumn).text.trim();
        if (reference) {
            references.set(reference.toLowerCase(),reference);
        }
    }
    return [
        ...references.values()
    ];
}

export async function productLabelConfig(directory){
    const load=async name=>JSON.parse((await readFile(join(directory,name),'utf8')).replace(/^\uFEFF/,''));
    const [products,orders]=await Promise.all([load('shopify-products.json'),load('shopify-readonly.json')])
        .catch(()=>{throw Error("Configuration Shopify Produits indisponible.");});
    if(!products?.SHOPIFY_STORE_DOMAIN || products.SHOPIFY_STORE_DOMAIN!==orders?.SHOPIFY_STORE_DOMAIN)
        throw Error("La boutique Shopify Produits ne correspond pas à celle des commandes V3.");
    return products;
}

export async function shopifyLabelsRequest(data,user,audit,env){
    const sku=String(data.sku||'').trim();
    if(Boolean(sku)===Boolean(data.file)||sku.length>150||(!sku&&(typeof data.file!=='string'||data.file.length>2800000)))
        throw Error('Indiquez un SKU ou un fichier Excel de 2 Mo maximum.');
    const service=new ShopifyVariantMetafieldImportService({
        storeDomain:env.SHOPIFY_STORE_DOMAIN,
        clientId:env.SHOPIFY_CLIENT_ID,
        clientSecret:env.SHOPIFY_CLIENT_SECRET
    });
    return service.process({sku,buffer:sku?null:Buffer.from(data.file,'base64'),values:data.values||{},
        execute:data.execute===true,confirmation:data.confirmation,preview:data.preview,actor:user.email,
        record:(action,detail)=>audit(user,'shopify.labels.'+action,detail)});
}
