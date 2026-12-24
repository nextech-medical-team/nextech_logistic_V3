import {isDeepStrictEqual} from 'node:util';
import {assertNativeBcSnapshot} from './native-bl-policy.mjs';

const fail=()=>{throw Error('BC et BL TEMU à rapprocher : vérifier les lignes, les lots et le statut avant de reprendre.');};
const same=(a,b)=>!!a&&!!b&&String(a)===String(b);
const fields='id label status update_stock external_reference orders(first:2){data{id} paginatorInfo{hasMorePages}} line_items{id parent_id type quantity location{id} variant{id sku has_batch_numbers has_serial_numbers} batch_numbers{quantity batch_number{id}}}';
async function read(api,id){
 const r=await api.request('query V3EquivalentBl($id:ID!){ShippingOrder(id:$id){'+fields+'}}',{id:String(id)});
 return r.ShippingOrder;
}
function checkLinks(o,bc,bl){
 assertNativeBcSnapshot(o,bc);
 const linked=bc.shipping_orders.data;
 if(linked.length!==1||!same(bl?.id,o.erp_live.bl.id)||!same(linked[0].id,bl.id)||
    bl.status!==linked[0].status||!['pending','make_the_shipment','in_preparation','ready_to_ship'].includes(bl.status)||
    bl.update_stock!==true||!same(bl.label,o.erp_live.bl.label)||bl.external_reference!==o.reference||
    bl.orders?.paginatorInfo?.hasMorePages!==false||bl.orders.data.length!==1||!same(bl.orders.data[0].id,bc.id))fail();
}
const products=bc=>bc.line_items.filter(l=>l.type==='normal');
function checkLines(bc,bl){
 const rows=products(bc);
 if(!rows.length||rows.length!==bl.line_items?.length||new Set(rows.map(l=>String(l.id))).size!==rows.length||
    new Set(bl.line_items.map(l=>String(l.id))).size!==rows.length)fail();
 for(const l of rows){
  const matches=bl.line_items.filter(x=>same(x.parent_id,l.id)),x=matches[0];
  if(matches.length!==1||!x.id||x.type!=='normal'||!same(x.variant?.id,l.variant?.id)||x.variant.sku!==l.variant.sku||
     !same(x.location?.id,l.location?.id)||!(Number(l.quantity)>0)||Number(x.quantity)!==Number(l.quantity)||
     x.variant.has_batch_numbers!==false||x.variant.has_serial_numbers!==false||x.batch_numbers?.length||
     l.batch_numbers?.length||Number(l.shipped_quantity)!==0)fail();
 }
}
export async function openBlPlan(api,o,bc,b,variant){
 if(o.channel!=='temu'||b.scope!=='order'||b.importRow||o.duplicate_of||o.transport_choice||
    o.source_payload?.externalLabel?.active||o.source_payload?.historicalShipments?.length||
    variant.has_batch_numbers!==false||variant.has_serial_numbers!==false||variant.track_inventory!==true)fail();
 const bl=await read(api,o.erp_live.bl.id);
 checkLinks(o,bc,bl);
 checkLines(bc,bl);
 const originals=products(bc).filter(l=>l.variant.sku===b.sku.trim()),line=originals[0];
 if(originals.length!==1||Number(line.quantity)!==Number(b.replaceQuantity)||
    Number(line.quantity)!==Number(b.replacementQuantity)||products(bc).some(l=>same(l.variant.id,variant.id)))fail();
 return {bl,lineId:String(line.id),target:{id:String(variant.id),sku:variant.sku}};
}

// Never create, cancel or republish a BL. The BC may already have propagated
// the edit. Only patch the unchanged linked line and verify the remote result.
export async function syncOpenBl(api,o,before,bc,proof){
 const {bl,lineId,target}=proof;
 const current=await read(api,bl.id);
 checkLinks(o,bc,current);
 const changed=bc.line_items.find(l=>same(l.id,lineId));
 if(!same(changed?.variant?.id,target.id)||changed.variant.sku!==target.sku||
    bc.line_items.length!==before.line_items.length||bc.total!==before.total)fail();
 for(const l of before.line_items){
  const x=bc.line_items.find(r=>same(r.id,l.id));
  if(!x||x.type!==l.type||Number(x.quantity)!==Number(l.quantity)||x.price!==l.price||
     x.location?.id!==l.location?.id||(!same(l.id,lineId)&&x.variant?.id!==l.variant?.id))fail();
 }
 const expected={...bl,line_items:bl.line_items.map(l=>same(l.parent_id,lineId)?{...l,variant:{...l.variant,...target}}:l)};
 checkLines(bc,expected);
 if(isDeepStrictEqual(current,expected))return current;
 if(!isDeepStrictEqual(current,bl))fail();
 const line_items=expected.line_items.map(l=>({id:String(l.id),quantity:l.quantity,...(same(l.parent_id,lineId)?{variant:{id:target.id}}:{})}));
 const id=String(bl.id);
 const response=await api.request('mutation V3EquivalentBlLine($id:ID!,$input:ShippingOrderInput!){UpdateShippingOrder(id:$id,input:$input){id}}',{id,input:{line_items}});
 if(!same(response.UpdateShippingOrder?.id,id))fail();
 const final=await read(api,id);
 if(!isDeepStrictEqual(final,expected))fail();
 return final;
}
