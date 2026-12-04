import {applyAmazonBusiness} from './amazon-delivery-policy.mjs';
import {readParentAllocatedLots} from './partial-parent-lots.mjs';
import {readExistingBlShipment,matchesExistingBlRequest} from './existing-bl-label.mjs';
import {assertBlBatchNumbers} from './bl-batch-required.mjs';
import {validatePartialStock,partialStockNumeric} from './partial-stock-validation.mjs';
import {preserveTemuPartialLabels} from './temu-partial-labels.mjs';
import {partialPreparationChoice,assertPartialTransportMode} from './partial-transport-mode.mjs';
import {verifyRecordedOrSourceTotals} from './existing-bc-execution.mjs';
import {assertDirectCarrierAllowed} from './temu-label-policy.mjs';
import {chosenRoute} from './routing.mjs';
import {partialDocumentNotes} from './partial-document-notes.mjs';
import {refreshErplainDocuments} from './erplain-documents-sync.mjs';
import {refreshPartialFromErplain} from './partial-erplain-sync.mjs';
import {temuSellerTotals} from './temu-commercial-source.mjs';
import {prepareFifoStockLines,assertStockLotAssignments} from './stock-lots.mjs';
import {hasPartialCreatedBl} from './created-bl-label.mjs';
import {suspensionBlock} from './order-suspension.mjs';
import {verifySourceCommercialTotals} from './bc-pricing.mjs';
import {publishHistoricalBl,assertHistoricalBlNumber} from './bl-numbering.mjs';
import {documentMetadata} from './erplain-document-metadata.mjs';
import {configuredShopifyMode} from './shopify-delivery.mjs';
import {assertStockResolved} from './stock-gate.mjs';
import {randomUUID} from 'node:crypto';
import {partialLabelWeight,retryPartialLabel} from './partial-label-recovery.mjs';
import {erplainAccount} from './erplain-accounts.mjs';
import {configuredRoute,loadRouting} from './routing.mjs';
import {createProductionCarriers,createTestCarriers,pdfBytes} from './carriers-test.mjs';
import {withShipmentLock} from './shipment-lock.mjs';
export async function initializePartialDeliveries(db){await db.exec(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS partial_mode BOOLEAN NOT NULL DEFAULT false;
 CREATE TABLE IF NOT EXISTS partial_deliveries(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,request_id TEXT UNIQUE NOT NULL,status TEXT NOT NULL DEFAULT 'queued',selection JSONB NOT NULL,bl JSONB,carrier TEXT,weight_kg NUMERIC,parcel_count INT,tracking JSONB DEFAULT '[]',carrier_result JSONB,error TEXT,created_at TIMESTAMPTZ DEFAULT now(),updated_at TIMESTAMPTZ DEFAULT now());
 ALTER TABLE partial_deliveries ADD COLUMN IF NOT EXISTS stock_document JSONB;
 ALTER TABLE partial_deliveries ADD COLUMN IF NOT EXISTS label_choice TEXT NOT NULL DEFAULT 'new';
 ALTER TABLE partial_deliveries ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'test';
 ALTER TABLE partial_deliveries ADD COLUMN IF NOT EXISTS stage TEXT DEFAULT 'queued';
 CREATE INDEX IF NOT EXISTS partial_order_idx ON partial_deliveries(order_id,created_at);
 CREATE TABLE IF NOT EXISTS partial_documents(delivery_id TEXT REFERENCES partial_deliveries(id) ON DELETE CASCADE,document_index INT,pdf BYTEA NOT NULL,PRIMARY KEY(delivery_id,document_index));`);
 if(db.recoverInterrupted!==false)await db.query("UPDATE partial_deliveries SET status='review',error='Traitement interrompu : vérifier les documents avant reprise' WHERE status IN ('creating_bl','publishing_bl','creating_stock','creating_label')");}
function partialUnitPrice(value,sku){if(value==null||!['number','string'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(Number(value))||Number(value)<0)throw Error('BL partiel · Prix Erplain absent ou invalide : '+sku);return Number(value);}
export function partialLines(lines,deliveries=[],exclude){
 const used=new Map(),reservedStock=new Map(),stockHoldRows=new Map();for(const d of deliveries)if(d.id!==exclude&&d.status!=='cancelled'&&d.bl?.status!=='cancelled')for(const l of d.selection){const key=String(l.lineId),q=used.get(key)||{published:0,reserved:0};if(['pending','make_the_shipment','in_preparation','ready_to_ship','shipped','delivered'].includes(d.bl?.status))q.published+=Number(l.quantity);else{q.reserved+=Number(l.quantity);const raw=lines.find(x=>String(x.id)===key),stockKey=(l.variantId||raw?.variant?.id)+':'+(l.locationId||raw?.location?.id);reservedStock.set(stockKey,(reservedStock.get(stockKey)||0)+Number(l.quantity));stockHoldRows.set(stockKey,[...(stockHoldRows.get(stockKey)||[]),l.quantity]);}used.set(key,q);}
 const proposedUse=new Map();
 return lines.filter(l=>l.variant).map(l=>{const u=used.get(String(l.id))||{published:0,reserved:0},fulfilled=Math.max(Number(l.shipped_quantity)||0,u.published),remaining=Math.max(0,Number(l.quantity)-fulfilled-u.reserved),tracked=l.variant.track_inventory!==false;
 const key=l.variant.id+':'+l.location?.id;let stockUsable=null;
 if(l.variant.track_inventory===false)stockUsable=remaining;else if(l.variant.track_inventory===true&&[l.on_hand,l.available,l.reserved_quantity].every(partialStockNumeric))stockUsable=Math.max(0,Math.min(Number(l.on_hand),Number(l.available)+Number(l.reserved_quantity))-(reservedStock.get(key)||0));
 const available=stockUsable===null?null:Math.min(remaining,stockUsable),proposed=available===null?0:Math.min(remaining,Math.max(0,stockUsable-(tracked?(proposedUse.get(key)||0):0)));if(tracked)proposedUse.set(key,(proposedUse.get(key)||0)+proposed);
 return {lineId:String(l.id),variantId:String(l.variant.id),locationId:String(l.location?.id||''),sku:l.variant.sku,ordered:Number(l.quantity),fulfilled,reserved:u.reserved,remaining,available,stockUsable,proposed,tracked,stockSnapshot:{on_hand:l.on_hand,available:l.available,reserved_quantity:l.reserved_quantity,heldQuantities:stockHoldRows.get(key)||[]},price:partialUnitPrice(l.price,l.variant.sku)};});}
export function validatePartial(lines,selection){return validatePartialStock(lines,selection,partialUnitPrice);}

export function withRecordedDeliveries(bc){
 const connection=bc.shipping_orders;
 if(!Array.isArray(connection?.data)||connection.paginatorInfo?.hasMorePages)throw Error('API Erplain · Historique des BL incomplet');
 const totals=new Map();for(const bl of connection.data){if(['cancelled','unpublished'].includes(bl.status))continue;
  if(!['pending','make_the_shipment','in_preparation','ready_to_ship','delivered','completed','shipped'].includes(bl.status))throw Error('Statut BL à vérifier : '+bl.status);
  for(const item of bl.line_items||[]){if(!item.variant)continue;let matches=bc.line_items.filter(l=>String(l.id)===String(item.parent_id));if(!matches.length)matches=bc.line_items.filter(l=>String(l.variant?.id)===String(item.variant?.id));if(matches.length!==1)throw Error('Ligne BL ambiguë : vérifier les quantités déjà livrées');const key=String(matches[0].id),q=Number(item.quantity);if(!Number.isFinite(q)||q<0)throw Error('API Erplain · Quantité BL invalide');totals.set(key,(totals.get(key)||0)+q);}
 }
 return bc.line_items.map(l=>({...l,shipped_quantity:totals.get(String(l.id))||0}));
}
export function partialService(db,directory,{api=erplainAccount(directory,'live'),clients,carrierConfig,testConfig,metadata=documentMetadata,refreshDocuments=refreshErplainDocuments}={}){
 let running=false;const client=clients||(carrierConfig?createProductionCarriers(carrierConfig):null);const legacyClient=testConfig?createTestCarriers(testConfig):null;
 async function snapshot(id,exclude){let syncedBc=null;let o=(await db.query('SELECT * FROM orders WHERE id=$1',[id])).rows[0];if(o?.erp_live?.bc?.id){syncedBc=(await refreshDocuments(db,api,id)).bc;o=(await db.query('SELECT * FROM orders WHERE id=$1',[id])).rows[0];}if(!o?.erp_live?.bc?.id)throw new Error('BC Erplain LIVE requis avant une préparation partielle');
 if(o.source_payload?.erplainValidationHold&&o.source_payload?.erplainValidation!=='approved')throw Error('Commande Erplain en attente de validation manuelle : ouvrir Commandes Erplain à valider');
 if(o.channel==='relay')throw new Error('Livraison partielle non disponible pour ce circuit transport');
 if(!syncedBc)await api.verify();const r=syncedBc?{Order:syncedBc}:await api.request('query V3PartialOrder($id:ID!){Order(id:$id){id status total currency{label} update_stock customer{id} line_items{id tax_amount quantity price shipped_quantity reserved_quantity available on_hand location{id} variant{id sku track_inventory}} shipping_orders(first:100){data{id status line_items{parent_id quantity variant{id}}} paginatorInfo{hasMorePages}}}}',{id:String(o.erp_live.bc.id)});
 if(!r.Order)throw new Error('BC LIVE introuvable');await verifyRecordedOrSourceTotals(api,o,r.Order,()=>o.channel==='temu'?temuSellerTotals(o):o.source_payload?.erplainImported?(o.erp_live.importedCommercialSource||{total:r.Order.total,tax:r.Order.line_items.reduce((n,l)=>n+Number(l.tax_amount),0),currency:r.Order.currency.label}):o.channel==='tender'&&o.erp_live.partialSource?.pricing?o.erp_live.partialSource.pricing:o.erp_live.pricing);if(typeof r.Order.update_stock!=='boolean')throw new Error('API Erplain · Politique de stock du BC non reçue');const deliveries=(await db.query('SELECT id,status,selection,bl,stock_document,carrier,weight_kg,parcel_count,tracking,error,created_at FROM partial_deliveries WHERE order_id=$1 ORDER BY created_at',[id])).rows;
 if(r.Order.update_stock===true&&(o.erp_live.stockDocument?.id||o.erp_live.stockCreationAttemptedAt||deliveries.some(d=>d.stock_document?.id)))throw Error('BC réservé : sortie de stock séparée à rapprocher avant livraison partielle');
 const lines=partialLines(withRecordedDeliveries(r.Order),deliveries,exclude);const existing=(await db.query("SELECT c.status,(SELECT count(*)::int FROM carrier_documents WHERE order_id=c.order_id) documents FROM carrier_jobs c WHERE c.order_id=$1",[id])).rows[0];
 const claimed=(await db.query("SELECT 1 FROM partial_deliveries WHERE order_id=$1 AND label_choice='reuse' AND status<>'cancelled'",[id])).rows.length;
 return {order:o,bc:r.Order,lines,deliveries,stockHolds:o.erp_live.documentSource?.stockHolds||o.erp_live.partialSource?.stockHolds||[],existingLabel:!!(existing?.status==='ready'&&existing.documents>0&&!claimed)};}
 async function prepare(id,selection,requestId,labelChoice=null){if(!/^[a-f0-9-]{36}$/i.test(requestId||''))throw new Error('Identifiant de validation requis');
 return withShipmentLock(async()=>{const policyOrder=(await db.query('SELECT * FROM orders WHERE id=$1',[id])).rows[0];labelChoice=partialPreparationChoice(policyOrder,labelChoice);const prior=(await db.query('SELECT id,order_id,selection,label_choice FROM partial_deliveries WHERE request_id=$1',[requestId])).rows[0];if(prior){if(prior.label_choice!==(labelChoice||'new')||prior.order_id!==id||JSON.stringify(prior.selection.map(l=>({lineId:l.lineId,quantity:l.quantity})))!==JSON.stringify(selection))throw new Error('Validation déjà utilisée');return {id:prior.id,replayed:true};}
 const s=await snapshot(id);const blOnly=assertPartialTransportMode(s.order,{label_choice:labelChoice});if(!blOnly)assertDirectCarrierAllowed(s.order);if(['cancelled','closed','completed'].includes(s.order.erp_live.bc.status))throw Error('BC annulé ou clôturé : nouvelle allocation interdite');if(s.stockHolds.length)throw Error(s.stockHolds.map(h=>h.message+' · '+h.bl+' / '+h.stockLabel).join('; '));const chosen=validatePartial(s.lines,selection);
 return db.transaction(async tx=>{await tx.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE',[id]);const job=(await tx.query('SELECT status FROM erp_live_jobs WHERE order_id=$1',[id])).rows[0];if(job?.status==='processing')throw new Error('Traitement BC/BL en cours : attendre sa fin');
 if(blOnly){const temu=(await tx.query('SELECT status FROM temu_label_jobs WHERE reference=$1 FOR UPDATE',[s.order.reference])).rows[0];if(['purchasing','uncertain'].includes(temu?.status))throw Error('TEMU · Achat en cours ou résultat incertain : rapprocher avant préparation partielle');}
 const current=(await tx.query('SELECT * FROM carrier_jobs WHERE order_id=$1',[id])).rows[0];if(current&&['pending','creating','awaiting_pdf','review'].includes(current.status))throw new Error('Résultat transporteur incertain : vérifier avant fractionnement');
 const docs=(await tx.query('SELECT document_index,pdf FROM carrier_documents WHERE order_id=$1 ORDER BY document_index',[id])).rows;
 const hasLabel=current?.status==='ready'&&docs.length>0;
 if(blOnly&&(docs.length||(await tx.query('SELECT 1 FROM temu_label_documents WHERE reference=$1 LIMIT 1',[s.order.reference])).rows.length))await preserveTemuPartialLabels(tx,s.order);
 const claimed=(await tx.query("SELECT 1 FROM partial_deliveries WHERE order_id=$1 AND label_choice='reuse' AND status<>'cancelled'",[id])).rows.length;
 
 if(labelChoice==='reuse'&&hasLabel&&current?.environment!=='production')throw Error('Étiquette TEST : créer une nouvelle étiquette de production');
 if(labelChoice==='reuse'&&(!hasLabel||claimed||!current.tracking?.length))throw Error('Cette étiquette est indisponible ou déjà affectée à une livraison partielle');
 if(!blOnly&&current&&labelChoice!=='reuse'&&!claimed)await tx.query("UPDATE carrier_jobs SET status='superseded',error='Livraison partielle : ancienne étiquette à ne pas utiliser' WHERE order_id=$1",[id]);
 const deliveryId=randomUUID();await tx.query('INSERT INTO partial_deliveries(id,order_id,request_id,selection,label_choice,environment,carrier) VALUES($1,$2,$3,$4,$5,$6,$7)',[deliveryId,id,requestId,JSON.stringify(chosen),labelChoice||'new',labelChoice==='reuse'?current.environment:'production',blOnly?'temu':null]);
 if(labelChoice==='reuse'){
  await tx.query('UPDATE partial_deliveries SET carrier=$2,weight_kg=$3,parcel_count=$4,tracking=$5,carrier_result=$6 WHERE id=$1',[deliveryId,s.order.carrier||current.carrier,s.order.weight_kg,s.order.parcel_count,JSON.stringify(current.tracking),JSON.stringify({reused:true,sourceOrderId:id,reference:current.reference})]);
  for(const doc of docs)await tx.query('INSERT INTO partial_documents(delivery_id,document_index,pdf) VALUES($1,$2,$3)',[deliveryId,doc.document_index,doc.pdf]);
 }
 await tx.query("UPDATE orders SET partial_mode=true,erp_status='partial_pending',label_status='partial',issue=null WHERE id=$1",[id]);await tx.query("UPDATE erp_live_jobs SET status='partial',error=null WHERE order_id=$1",[id]);return {id:deliveryId};});});}
 const save=async(d,status,values={})=>{Object.assign(d,values,{status});await db.query(`UPDATE partial_deliveries SET status=$2,selection=$3,bl=$4,carrier=$5,weight_kg=$6,parcel_count=$7,tracking=$8,carrier_result=$9,error=$10,stage=CASE WHEN $2='review' THEN stage ELSE $2 END,updated_at=now() WHERE id=$1`,[d.id,status,JSON.stringify(d.selection),d.bl?JSON.stringify(d.bl):null,d.carrier||null,d.weight_kg||null,d.parcel_count||null,JSON.stringify(d.tracking||[]),d.carrier_result?JSON.stringify(d.carrier_result):null,d.error||null]);};
 async function run(){if(running)return;running=true;try{const d=(await db.query("SELECT * FROM partial_deliveries WHERE NOT EXISTS(SELECT 1 FROM orders suspended_order WHERE suspended_order.id=partial_deliveries.order_id AND (coalesce(suspended_order.suspension->>'active','false')='true' OR suspended_order.suspension ? 'erplainCancellation')) AND status IN ('queued','finalizing_bl','bl_ready','awaiting_pdf') ORDER BY created_at LIMIT 1")).rows[0];if(!d)return;
 try{const modeOrder=(await db.query('SELECT * FROM orders WHERE id=$1',[d.order_id])).rows[0];const blOnly=assertPartialTransportMode(modeOrder,d);if(d.status==='queued')await withShipmentLock(async()=>{const s=await snapshot(d.order_id,d.id);assertPartialTransportMode(s.order,d);const chosen=validatePartial(s.lines,d.selection);await assertStockResolved(db,chosen.map(l=>l.variantId),{orderId:d.order_id,deliveryId:d.id});const o=s.order,a=o.address;
 await assertBlBatchNumbers(api,o,chosen.map(l=>({variant:{id:l.variantId,sku:l.sku},quantity:l.quantity})));
 await save(d,'creating_bl');const result=await api.request('mutation V3CreatePartialDraft($input:ShippingOrderFromInput!){CreateShippingOrderFrom(input:$input){id label status update_stock line_items{id quantity parent_id variant{id}} orders(first:10){data{id}}}}',{input:{Order:[String(o.erp_live.bc.id)]}});
 const b=result.CreateShippingOrderFrom;if(!b?.id)throw new Error('BL partiel non confirmé');await save(d,'draft_ready',{bl:b});
 if(b.status!=='unpublished'||b.update_stock!==s.bc.update_stock)throw new Error('BL brouillon avec politique de stock inattendue : ne pas publier');
 const fifo=s.bc.update_stock?await readParentAllocatedLots(api,s.bc.id,chosen,{excludeBlId:b.id}):null;
 const selected=chosen.map((l,index)=>{const matches=b.line_items.filter(x=>String(x.parent_id)===l.lineId&&String(x.variant.id)===l.variantId);if(matches.length!==1)throw new Error('Ligne BL introuvable ou ambiguë : '+l.sku);return {id:String(matches[0].id),parent_id:Number(l.lineId),variant:{id:l.variantId},location:{id:l.locationId},customer:{id:String(s.bc.customer.id)},quantity:l.quantity,price:l.price,...(fifo?.[index].batch_numbers?{batch_numbers:fifo[index].batch_numbers}:{})};});
 const edited=await api.request('mutation V3SelectPartialLines($id:ID!,$input:ShippingOrderInput!){UpdateShippingOrder(id:$id,input:$input){id label status update_stock line_items{id quantity parent_id variant{id} location{id} batch_numbers{quantity batch_number{id}}} orders(first:10){data{id}}}}',{id:String(b.id),input:{label:'V3P-'+d.id,status:'unpublished',...(blOnly?{external_reference:s.bc.external_reference||o.reference}:await metadata(o,directory)),notes:partialDocumentNotes(o),line_items:selected}});
 const check=edited.UpdateShippingOrder;await save(d,'draft_ready',{bl:check});
 if(check.update_stock!==s.bc.update_stock||!['unpublished','pending'].includes(check.status)||check.orders.data.length!==1||String(check.orders.data[0].id)!==String(o.erp_live.bc.id)||check.line_items.length!==chosen.length||chosen.some(l=>!check.line_items.some(x=>String(x.parent_id)===l.lineId&&Number(x.quantity)===l.quantity&&String(x.variant.id)===l.variantId)))throw new Error('Écart BL partiel : contrôle requis avant publication');
 if(fifo)assertStockLotAssignments(check.line_items,fifo);
 await save(d,'publishing_bl');const numbered=assertHistoricalBlNumber(await publishHistoricalBl(api,check.id));if(!['pending','ready_to_ship'].includes(numbered.status))throw new Error('Publication BL partiel non confirmée');await save(d,'creating_stock',{bl:{...check,...numbered}});
 if(s.bc.update_stock===false){const stockLines=await prepareFifoStockLines(api,chosen.map(l=>({variant:{id:l.variantId},location:{id:l.locationId},quantity:l.quantity})));const stock=await api.request('mutation V3PartialStockMovement($input:StockAdjustmentInput!){CreateStockRemoval(input:$input){id label status update_stock}}',{input:{label:'V3PS-'+d.id,status:'completed',update_stock:true,dated_at:new Date().toISOString().slice(0,10),notes:'LIVE : sortie liée au BL '+d.bl.label+' et au BC '+o.erp_live.bc.label,line_items:stockLines}});if(!stock.CreateStockRemoval?.id)throw new Error('Sortie de stock non confirmée');await db.query('UPDATE partial_deliveries SET stock_document=$2 WHERE id=$1',[d.id,JSON.stringify(stock.CreateStockRemoval)]);d.stock_document=stock.CreateStockRemoval;}else{await db.query('UPDATE partial_deliveries SET stock_document=$2 WHERE id=$1',[d.id,JSON.stringify({notRequired:true,reason:'Stock géré par le cycle BC/BL Erplain',bcId:s.bc.id})]);d.stock_document={notRequired:true,bcId:s.bc.id};}await save(d,'finalizing_bl');
 await db.query("UPDATE orders SET erp_status='partial_created' WHERE id=$1",[o.id]);});
 if(d.status==='finalizing_bl'){if(!hasPartialCreatedBl(d))throw Error('BL publié requis avant étiquette');await save(d,blOnly?'bl_only':'bl_ready');}
 if(blOnly){if(!hasPartialCreatedBl(d))throw Error('TEMU · BL publié actif requis pour terminer la préparation');assertHistoricalBlNumber(d.bl);if(d.status==='bl_ready')await save(d,'bl_only');if(d.status!=='bl_only')throw Error('TEMU · Étape transport interdite pour un BL partiel seul');return;}

 if(d.status==='bl_ready'&&d.label_choice==='reuse'){assertHistoricalBlNumber(d.bl);
 const docs=(await db.query('SELECT count(*)::int n FROM partial_documents WHERE delivery_id=$1',[d.id])).rows[0].n;if(!docs||!d.tracking?.length)throw Error('Étiquette existante indisponible : vérifier le PDF et le suivi');await save(d,'ready');
 }
 if(d.status==='bl_ready'){assertHistoricalBlNumber(d.bl);if(!hasPartialCreatedBl(d))throw Error('BL annulé, non publié ou déjà expédié : aucune nouvelle étiquette');if(d.carrier_result||d.tracking?.length||(await db.query('SELECT 1 FROM partial_documents WHERE delivery_id=$1 LIMIT 1',[d.id])).rows.length)throw Error('Étiquette ou création existante : conserver le résultat sans recréer');
 if(d.environment!=='production')throw new Error('Ancienne préparation TEST : rapprochement requis avant passage en production');if(!client)throw new Error('Transporteurs de production non configurés');const o=(await db.query('SELECT * FROM orders WHERE id=$1',[d.order_id])).rows[0];if(suspensionBlock(o)||o.archived||o.erp_live?.bc?.status==='cancelled'||(o.tracking_status==='cancelled'||d.label_choice!=='existing_bl'&&['shipped','delivered','in_transit','delivered_simulated'].includes(o.tracking_status)))throw Error('Expédition suspendue, annulée ou déjà expédiée');assertDirectCarrierAllowed(o);if(d.label_choice==='existing_bl'){const shipment=await readExistingBlShipment(db,api,o,String(d.bl.id));if(!matchesExistingBlRequest(o,d,shipment))throw Error('BL ou adresse modifié depuis la demande : rapprochement requis');o.address=shipment.address;o.recipient=shipment.address.name;o.erp_live={...o.erp_live,bl:shipment.bl};}const skus=d.selection.map(l=>l.sku);const weights=(await db.query('SELECT sku,weight_kg FROM products WHERE sku=ANY($1::text[])',[skus])).rows;const weightProof=partialLabelWeight(d,o,weights),weight=weightProof.weight;
 const routing=await loadRouting(db);o.glsInternational=routing.international;const mode=o.channel==='shopify'?configuredShopifyMode(o.source_payload,routing):null;if(mode==='unknown')throw Error('Shopify · Règle transport manquante');const route=applyAmazonBusiness(o.source_payload?.erplainImported||d.label_choice==='existing_bl'?chosenRoute(o,weight,routing):configuredRoute(mode==='relay'?'relay':o.channel,weight,routing,o.address?.country),o,routing);if(!['gls','gls_pharma','gls_shop','gofo'].includes(route.carrier))throw new Error('Circuit transport partiel non disponible');await save(d,'creating_label',{carrier:route.carrier,weight_kg:route.weight,parcel_count:route.parcels});
 if(d.carrier==='gls_shop'){const shop=await client.resolveParcelShop(o);o.source_payload={...o.source_payload,glsParcelShopId:shop.parcelShopId,glsParcelShop:shop};await db.query('UPDATE orders SET source_payload=$2 WHERE id=$1',[o.id,JSON.stringify(o.source_payload)]);}
 const shipment={...o,associated_bl_label:d.label_choice==='existing_bl',id:d.id,duplicate_of:d.order_id,reference:o.reference,label_bl:d.bl?.label,label_bl_id:d.bl?.id,carrier:d.carrier,weight_kg:d.weight_kg,parcel_count:d.parcel_count,lines:d.selection.map(l=>({target_sku:l.sku,target_quantity:l.quantity}))};
 let result;try{result=d.carrier==='gofo'?await client.gofoCreate(shipment):await client.gls(shipment);}catch(e){if(d.carrier!=='gofo'||!e.zoneRejected)throw e;shipment.carrier='gls';shipment.parcel_count=Math.ceil(weight/30);await save(d,'creating_label',{carrier:'gls',parcel_count:shipment.parcel_count});result=await client.gls(shipment);}
 await save(d,'awaiting_pdf',{carrier_result:{...result,labelWeightSource:weightProof.source},tracking:result.tracking});}
 if(d.status==='awaiting_pdf'){const pdfClient=d.environment==='production'?client:legacyClient;const result=d.carrier_result;if(d.carrier==='gofo'&&!pdfClient)throw Error('Accès au PDF transporteur non configuré pour cet environnement');const docs=d.carrier==='gofo'?[await pdfClient.gofoLabel(result.reference)]:result.documents;if(!docs?.length||!d.tracking.length)throw new Error('Création conservée : PDF ou suivi manquant, vérifier sans recréer');
 await db.transaction(async tx=>{for(let i=0;i<docs.length;i++)await tx.query('INSERT INTO partial_documents VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[d.id,i,pdfBytes(docs[i])]);});await save(d,'ready');}
 }catch(e){await save(d,'review',{error:e.message,...(e.partialResult?{carrier_result:e.partialResult,tracking:e.partialResult.tracking}:{})});}
 }finally{running=false;}}
 return {snapshot,prepare,refresh:id=>withShipmentLock(()=>refreshPartialFromErplain(db,api,id)),retry:id=>withShipmentLock(()=>retryPartialLabel(db,id)),run:()=>withShipmentLock(run),get running(){return running;}};
}

