import {businessWeight} from './weight-business-policy.mjs';
import {shippingProductLines} from './erplain-shipping-lines.mjs';
import {hasCreatedBl} from './created-bl-label.mjs';
import {suspensionBlock} from './order-suspension.mjs';
import {addressIssue} from './domain.mjs';
import {assertImportedPostalAddress} from './imported-postal-authority.mjs';
import {chosenRoute,loadRouting} from './routing.mjs';
import {canRetryFailedCarrier} from './carrier-attempt-proof.mjs';
import {assertDocumentIdle} from './erplain-document-read.mjs';

const correctable=/adresse|destinataire|téléphone|code postal|informations (transport|obligatoires) manquantes|quantité|poids (?:du colis |produit )?(?:manquant|absent)|commande sans lignes/i;
const clean=x=>String(x??'').trim();

export function correctedDelivery(o,bc){
 if(!bc?.id||String(o.erp_live?.bc?.id)!==String(bc.id)||bc.status!=='active'||
    o.archived||o.partial_mode||o.duplicate_of||o.label_override||suspensionBlock(o)||
    o.source_payload?.visibilityHold||o.source_payload?.externalLabel?.active||
    o.source_payload?.marketplacePendingCorrection||o.source_payload?.historicalShipments?.length||
    o.source_payload?.erplainValidationHold||o.reference?.startsWith('DEMO-')||
    ['cancelled','shipped','in_transit','delivered','delivered_simulated'].includes(o.tracking_status)||
    ['production_ready','cancelled'].includes(o.label_status))return;
 const active=bc.shipping_orders?.data?.filter(b=>b.status!=='cancelled');
 if(!active||active.length>1||bc.shipping_orders.paginatorInfo?.hasMorePages!==false)return;
 if(!active.length&&(bc.shipping_orders.data.length||o.erp_live.bl?.id||o.erp_live.stockDocument?.id||
    o.erp_live.stockCreationAttemptedAt||!['bc_created','historical_review'].includes(o.erp_live.phase)))return;
 const bl=active[0];
 if(bl&&(!hasCreatedBl({erp_live:{bl}})||!bl.label||String(bl.id)!==String(o.erp_live?.bl?.id)||
    o.erp_live?.documentSource?.stockHolds?.length))return;
 const a=(bl||bc).shipping_address;
 if(!a||/^V3[PT]-/i.test(bl?.label))return;
 const address={...o.address,name:clean(a.label),street1:clean(a.address_1),street2:clean(a.address_2),
  street:[clean(a.address_1),clean(a.address_2)].filter(Boolean).join(' '),postal:clean(a.postal_code),
  city:clean(a.city),country:clean(a.country).toUpperCase(),phone:clean(a.phone)};
 if(!address.street1||addressIssue(address))return;
 assertImportedPostalAddress(o,address);
 const lines=shippingProductLines((bl||bc).line_items);
 if(!lines.length||lines.some(l=>!l.variant?.id||!clean(l.variant.sku)||!Number.isFinite(+l.quantity)||+l.quantity<=0))return;
 let weight=0;
 for(const l of lines){
  const w=businessWeight(l.variant.weight_amount,l.variant.weight_unit);
  if(w.defaulted)return;
  weight+=w.weightKg*Number(l.quantity);
 }
 if(!Number.isFinite(weight)||weight<=0)return;
 return {address,lines,bl,weight:Math.ceil((weight-1e-9)*1000)/1000};
}

// Only the automatic monitor, after a fresh, successful document read.
// Never create a shipment here. The existing carrier queue remains the only admission path.
export async function resumeCorrectedDelivery(db,previous,result,allowed){
 const bc=result?.bc;
 if(!allowed()||!bc?.id||result.delivered||(result.stockIncident&&!result.stockIncident.notApplicable)||result.error||result.stockHolds?.length||result.identityIssue||
    !correctable.test([previous.issue,previous.state?.result,previous.state?.externalResult].join(' ')))return;
 return db.transaction(async tx=>{
  const id=previous.id;
  const o=(await tx.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!o||o.suspension?.suspendedAt&&o.resolution_pending_resume||!allowed()||o.channel==='temu'||o.carrier==='gls_shop'||o.issue&&!correctable.test(o.issue))return;
  if(!(await tx.query("SELECT 1 FROM settings WHERE key='automatic_live' AND value->'enabled'='true'::jsonb")).rows.length)return;
  if(/stock insuffisant|lots? fifo|annul|rapprochement|doublon/i.test(o.issue||previous.issue||""))return;
  const plan=correctedDelivery(o,bc);
  if(!plan)return;
  // Before the first BL, only project a concordant BC. The existing stock
  // continuation still owns BL creation and must verify its own fingerprint.
  if(!plan.bl&&result.comparison?.concordant!==true)return;
  const doc=plan.bl||bc;
  const kind=plan.bl?'bl':'bc';
  await assertDocumentIdle(tx,id);
  const guard=await tx.query(`SELECT 1 FROM orders WHERE id=$1 AND erp_live->'${kind}'->'line_items'=$2::jsonb
   AND erp_live->'${kind}'->'shipping_address'=$3::jsonb AND erp_live->'${kind}'->>'status'=$4
   AND NOT EXISTS(SELECT 1 FROM carrier_documents WHERE order_id=$1)
   AND NOT EXISTS(SELECT 1 FROM carrier_label_history WHERE order_id=$1)
   AND NOT EXISTS(SELECT 1 FROM extra_parcels WHERE order_id=$1)
   AND NOT EXISTS(SELECT 1 FROM partial_deliveries WHERE order_id=$1)
   AND NOT EXISTS(SELECT 1 FROM correction_jobs WHERE order_id=$1 AND status IN ('pending','queued','running','applying','checking','waiting','review'))`,
   [id,JSON.stringify(doc.line_items),JSON.stringify(doc.shipping_address),doc.status]);
  if(!guard.rows.length)return;
  const job=(await tx.query('SELECT * FROM carrier_jobs WHERE order_id=$1 FOR UPDATE',[id])).rows[0];
  if(o.label_status==='production_pending'&&!job)return;
  if(job&&!plan.bl)return;
  if(job&&(job.environment!=='production'||job.failure_phase!=='preflight'||job.manual_bl_request||job.stock_override||
    !correctable.test(job.error||job.original_error)||!await canRetryFailedCarrier(tx,job)))return;
  const local=(await tx.query('SELECT * FROM lines WHERE order_id=$1 FOR UPDATE',[id])).rows;
  const pairs=plan.lines.map(l=>[l,local.filter(x=>(x.target_sku||x.source_sku)===l.variant.sku)]);
  if(local.length!==pairs.length||pairs.some(([,xs])=>xs.length!==1)||new Set(pairs.map(([,xs])=>xs[0].id)).size!==local.length)return;
  const fields=['name','street','city','country','postal','phone'];
  const changed=fields.some(k=>clean(previous.address?.[k])!==plan.address[k])||
    pairs.some(([l,[x]])=>Number(x.target_quantity??x.quantity)!==Number(l.quantity))||
    Number(previous.weight_kg)!==plan.weight;
  if(!changed)return;
  if(job&&(!plan.address.phone&&/téléphone/i.test(job.error||job.original_error||'')))return;
  const route=chosenRoute({...o,address:plan.address},plan.weight,await loadRouting(tx));
  if(!['gls','gls_pharma','gofo'].includes(route.carrier)||!allowed())return;
  for(const [l,[x]] of pairs){
   await tx.query(`UPDATE lines SET target_sku=$2,target_quantity=$3,source_payload=coalesce(source_payload,'{}')||'{"mappingScope":"order"}'::jsonb WHERE id=$1`,[x.id,l.variant.sku,l.quantity]);
  }
  if(job)await tx.query("DELETE FROM carrier_jobs WHERE order_id=$1 AND status='failed' AND creation_started_at IS NULL",[id]);
  await tx.query(`UPDATE orders SET address=$2,recipient=$3,weight_kg=$4,parcel_count=$5,carrier=$6,
    label_status=CASE WHEN $7 THEN 'pending' ELSE label_status END,issue=CASE WHEN $7 THEN NULL ELSE issue END WHERE id=$1`,[id,JSON.stringify(plan.address),plan.address.name,route.weight,route.parcels,route.carrier,!!plan.bl]);
  await tx.query("INSERT INTO audit(user_email,action,detail) VALUES('system','erplain.corrected_delivery',$1)",[JSON.stringify({orderId:id,bcId:bc.id,blId:plan.bl?.id,previousError:job?.error||o.issue,previousCreation:job?.creation_id})]);
  return true;
 });
}
