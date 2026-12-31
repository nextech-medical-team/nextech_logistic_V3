import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {readErplainDocuments,assertDocumentIdle} from './erplain-document-read.mjs';
import {syncedSelection} from './partial-erplain-sync.mjs';
import {suspensionBlock} from './order-suspension.mjs';
import {preserveTemuPartialLabels} from './temu-partial-labels.mjs';
import {withShipmentLock} from './shipment-lock.mjs';

// Register the existing immutable BL for the partial TEMU label workflow.
// This operation never creates an Erplain document, moves stock or buys a label.
export async function registerRecoveredTemuBl(db,api,{id,blId},user,{preserve=preserveTemuPartialLabels}={}){
 if(typeof id!=='string'||!id||!/^\d+$/.test(String(blId||''))||!user?.email)throw Error('Commande, BL et utilisateur requis');
 blId=String(blId);
 return withShipmentLock(async()=>{
  const order=(await db.query('SELECT * FROM orders WHERE id=$1',[id])).rows[0];
  if(!order||order.channel!=='temu'||order.archived||order.transport_choice||order.source_payload?.externalLabel?.active||order.label_status==='cancelled'||['cancelled','shipped','in_transit','delivered','delivered_simulated'].includes(order.tracking_status))throw Error('Commande TEMU indisponible pour une nouvelle étiquette');
  const blocked=suspensionBlock(order);if(blocked)throw Error(blocked);
  if(order.source_payload?.erplainValidationHold&&order.source_payload?.erplainValidation!=='approved')throw Error('Validation de la commande Erplain requise');
  if(!order.erp_live?.bc?.id)throw Error('BC Erplain associé requis');
  await assertDocumentIdle(db,id);await api.verify();
  const bc=await readErplainDocuments(api,order.erp_live.bc.id);
  if(!['active','completed'].includes(bc.status))throw Error('BC annulé ou non confirmé');
  const matches=bc.shipping_orders.data.filter(bl=>String(bl.id)===blId);
  if(matches.length!==1||!matches[0].label||!['pending','make_the_shipment','in_preparation','ready_to_ship'].includes(matches[0].status))throw Error('BL absent, annulé ou déjà expédié');
  const bl=matches[0],selection=syncedSelection(bc,bl).filter(line=>line.quantity>0);
  if(!selection.length||selection.some(line=>!line.sku||!Number.isFinite(line.ordered)||line.ordered<=0||line.quantity>line.ordered))throw Error('Quantités du BL non rattachables à la commande');
  return db.transaction(async tx=>{
   const fresh=(await tx.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[id])).rows[0];
   if(!isDeepStrictEqual(fresh,order))throw Error('Commande modifiée pendant la lecture : actualiser');
   await assertDocumentIdle(tx,id);
   const known=(await tx.query("SELECT * FROM partial_deliveries WHERE bl->>'id'=$1 FOR UPDATE",[blId])).rows;
   if(known.length){
    if(known.length!==1||known[0].order_id!==id||known[0].label_choice!=='bl_only_temu')throw Error('Ce BL possède déjà un autre traitement : vérifier sa livraison');
    return {id:known[0].id,status:known[0].status,existing:true};
   }
   if((await tx.query("SELECT 1 FROM orders WHERE id<>$1 AND erp_live->'bl'->>'id'=$2",[id,blId])).rows.length)throw Error('BL rattaché à une autre commande');
   if((await tx.query("SELECT 1 FROM erp_live_jobs WHERE order_id=$1 AND status IN ('pending','processing') UNION ALL SELECT 1 FROM carrier_jobs WHERE order_id=$1 AND status IN ('pending','creating','awaiting_pdf','review')",[id])).rows.length)throw Error('Traitement en cours ou incertain : vérifier avant préparation');
   const job=(await tx.query('SELECT status,attempt_id,packages FROM temu_label_jobs WHERE reference=$1',[order.reference])).rows[0];
   if(['purchasing','uncertain'].includes(job?.status)||job?.attempt_id&&!job.packages?.length)throw Error('Achat TEMU en cours ou incertain : récupération requise');
   await preserve(tx,order);
   const deliveryId=randomUUID();
   await tx.query("INSERT INTO partial_deliveries(id,order_id,request_id,status,stage,selection,bl,label_choice,environment,carrier) VALUES($1,$2,$3,'bl_only','bl_only',$4,$5,'bl_only_temu','production','temu')",[deliveryId,id,'recovered-bl:'+id+':'+blId,JSON.stringify(selection),JSON.stringify({...bl,recoveredLabelSource:true})]);
   const erp={...order.erp_live,bc:{...order.erp_live.bc,...bc},documentSource:{...order.erp_live.documentSource,shippingOrders:bc.shipping_orders.data,checkedAt:new Date().toISOString()}};
   await tx.query("UPDATE orders SET partial_mode=true,label_status='partial',erp_live=$2 WHERE id=$1",[id,JSON.stringify(erp)]);
   await tx.query("INSERT INTO audit(user_email,action,detail) VALUES($1,'label.recovered_temu_bl_prepared',$2)",[user.email,JSON.stringify({orderId:id,deliveryId,blId,bl:bl.label})]);
   return {id:deliveryId,status:'bl_only',existing:false};
  });
 });
}
