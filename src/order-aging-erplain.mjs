import {agingDate,selectOrderAging} from './order-aging-dashboard.mjs';

const HOUR=3600000;
// Amazon backlog starts on the Erplain order date, not its later import date.
const amazonStart=agingDate('2026-10-01');
const pendingStatus=new Set(['in_preparation','ready_to_ship']);
const sentStatus=new Set(['shipped','delivered','completed','closed']);
const amazon=o=>String(o.account_representative?.id)==='100253'||/^amazon(?:\b|[ ._-])/i.test(o.account_representative?.label||'');
const orderFields='id label status shipping_status external_reference created_at dated_at account_representative{id label} customer{id label} shipping_address{label city country}';
export const erplainPendingQuery=`query V3DashboardPendingBls($page:Int!,$where:QueryShippingOrdersWhereWhereConditions!){ShippingOrders(first:100,page:$page,where:$where){data{id label status created_at external_reference shipping_address{label city country} orders(first:100){data{${orderFields}}paginatorInfo{hasMorePages}}}paginatorInfo{hasMorePages}}}`;
export const erplainAmazonQuery=`query V3DashboardAmazonOrders($page:Int!,$where:QueryOrdersWhereWhereConditions!){Orders(first:100,page:$page,where:$where){data{${orderFields} shipping_orders(first:100){data{id label status}paginatorInfo{hasMorePages}}}paginatorInfo{hasMorePages}}}`;
const failure=message=>Object.assign(Error(message),{status:503});
function connection(c,context){
 if(!Array.isArray(c?.data)||typeof c.paginatorInfo?.hasMorePages!=='boolean')throw failure('Erplain · Lecture incomplète : '+context);
 return c;
}
async function scan(api,query,root,where){
 const rows=[],seen=new Set();
 for(let page=1;page<=100;page++){
  const c=connection((await api.request(query,{page,where}))[root],root);
  for(const row of c.data){if(!row?.id||!row.label||!row.status||seen.has(String(row.id)))throw failure('Erplain · Pagination incohérente : '+root);seen.add(String(row.id));rows.push(row);}
  if(!c.paginatorInfo.hasMorePages)return rows;
  if(!c.data.length)throw failure('Erplain · Page vide avant la fin de '+root);
 }
 throw failure('Erplain · Limite de pagination atteinte : '+root);
}
async function completeRelation(api,owner,kind){
 const key=kind==='bl'?'orders':'shipping_orders',root=kind==='bl'?'ShippingOrder':'Order';
 let c=connection(owner[key],key),rows=[],seen=new Set();
 for(let page=1;page<=100;page++){
  for(const row of c.data){if(!row?.id||!row.label||!row.status||seen.has(String(row.id)))throw failure('Erplain · Relation documentaire incohérente');seen.add(String(row.id));rows.push(row);}
  if(!c.paginatorInfo.hasMorePages)return {...owner,[key]:{data:rows,paginatorInfo:{hasMorePages:false}}};
  if(!c.data.length||page===100)throw failure('Erplain · Relation documentaire incomplète');
  const fields=kind==='bl'?orderFields:'id label status';
  const q=`query V3DashboardRelationPage($id:ID!,$page:Int!){${root}(id:$id){id ${key}(first:100,page:$page){data{${fields}}paginatorInfo{hasMorePages}}}}`;
  const next=(await api.request(q,{id:String(owner.id),page:page+1}))[root];
  if(String(next?.id)!==String(owner.id))throw failure('Erplain · Identité modifiée pendant la pagination');
  c=connection(next[key],key);
 }
}
export async function readErplainAging(api){
 const startedAt=new Date().toISOString();await api.verify();
 const bls=await scan(api,erplainPendingQuery,'ShippingOrders',{OR:[{column:'STATUS',operator:'EQ',value:'in_preparation'},{column:'STATUS',operator:'EQ',value:'ready_to_ship'}]});
 for(let i=0;i<bls.length;i++){
  if(!pendingStatus.has(bls[i].status))throw failure('Erplain · Statut BL hors du périmètre demandé');
  bls[i]=await completeRelation(api,bls[i],'bl');
 }
 const amazonOrders=await scan(api,erplainAmazonQuery,'Orders',{AND:[{column:'ACCOUNT_REPRESENTATIVE_ID',operator:'EQ',value:'100253'},{column:'STATUS',operator:'EQ',value:'active'},{OR:[{column:'SHIPPING_STATUS',operator:'EQ',value:'not_shipped'},{column:'SHIPPING_STATUS',operator:'EQ',value:'partially_shipped'}]}]});
 for(let i=0;i<amazonOrders.length;i++){
  if(!amazon(amazonOrders[i])||amazonOrders[i].status!=='active'||!['not_shipped','partially_shipped'].includes(amazonOrders[i].shipping_status))throw failure('Erplain · Commande Amazon hors du périmètre demandé');
  amazonOrders[i]=await completeRelation(api,amazonOrders[i],'order');
 }
 return {bls,amazonOrders,startedAt,checkedAt:new Date().toISOString()};
}
export function projectErplainAging(source,localOrders=[],{now=Date.now()}={}){
 const rows=[],unknown={preparation:0,ready:0,amazon:0},localByBc=new Map();
 const refreshedBlStatuses=new Map(source.amazonOrders.flatMap(bc=>bc.shipping_orders?.data||[]).map(bl=>[String(bl.id),bl.status]));
 for(const o of localOrders){const key=String(o.bc_id||'');if(!key)continue;const matches=localByBc.get(key)||[];matches.push(o);localByBc.set(key,matches);}
 const link=bcIds=>{const matches=new Map();for(const id of bcIds)for(const o of localByBc.get(String(id))||[])matches.set(o.id,o);return matches.size===1?[...matches.values()][0]:null;};
 const age=(value,category,basis)=>{const since=agingDate(value);if(since===null||since>now){unknown[category]++;return null;}return {since:new Date(since).toISOString(),ageHours:Math.floor((now-since)/HOUR),basis,estimated:false};};
 const pendingAmazon=new Map();
 for(const bl of source.bls){
  if(!pendingStatus.has(bl.status))continue;
  const refreshedStatus=refreshedBlStatuses.get(String(bl.id));
  if(refreshedStatus==='cancelled'||sentStatus.has(refreshedStatus))continue;
  if(bl.orders.data.length&&bl.orders.data.every(bc=>bc.status==='cancelled'))continue;
  const category=bl.status==='in_preparation'?'preparation':'ready',proof=age(bl.created_at,category,'Création du BL Erplain');
  const bcs=bl.orders.data,local=link(bcs.map(b=>b.id)),primary=bcs[0],address=bl.shipping_address||primary?.shipping_address||{};
  for(const bc of bcs)if(amazon(bc)&&!['cancelled','closed','unpublished'].includes(bc.status))pendingAmazon.set(String(bc.id),{bc,bls:[...(pendingAmazon.get(String(bc.id))?.bls||[]),bl]});
  if(!proof)continue;
  rows.push({...proof,id:'erplain-bl:'+bl.id,orderId:local?.id||null,countKey:'bl:'+bl.id,blId:String(bl.id),bcId:primary?String(primary.id):null,category,status:bl.status,bl:bl.label,bc:bcs.map(b=>b.label).join(', '),reference:bl.external_reference||bcs.map(b=>b.external_reference).filter(Boolean).join(', ')||bl.label,recipient:address.label||primary?.customer?.label||'',country:address.country||'',manager:[...new Set(bcs.map(b=>b.account_representative?.label).filter(Boolean))].join(', '),channel:'erplain',blocker:bcs.length?'':'BL sans BC associé : à vérifier',suspended:false,erplainUrl:primary?'https://go.erplain.app/sales/orders/'+encodeURIComponent(primary.id)+'/view/info':null});
 }
 const amazonCandidates=new Map(source.amazonOrders.map(bc=>[String(bc.id),bc]));
 for(const [id,{bc}] of pendingAmazon)if(!amazonCandidates.has(id))amazonCandidates.set(id,bc);
 for(const [id,bc] of amazonCandidates){
  if(!amazon(bc)||['cancelled','closed','unpublished'].includes(bc.status))continue;
  const deliveries=bc.shipping_orders?.data||[],currentStatuses=new Map(deliveries.map(b=>[String(b.id),b.status]));
  // The BC's complete relation may be newer than the pending-BL scan. A BL
  // cancelled in that relation must not reappear as a pending Amazon shipment.
  const pending=(pendingAmazon.get(id)?.bls||[]).filter(b=>!currentStatuses.has(String(b.id))||pendingStatus.has(currentStatuses.get(String(b.id))));
  const live=deliveries.filter(b=>b.status!=='cancelled');
  if(!pending.length&&deliveries.length&&!live.length)continue;
  const remainder=['not_shipped','partially_shipped'].includes(bc.shipping_status);
  if(!pending.length&&!remainder&&live.length&&live.every(b=>sentStatus.has(b.status)))continue;
  const proof=age(bc.dated_at||bc.created_at,'amazon',bc.dated_at?'Date de commande Erplain':'Création du BC Erplain');if(!proof)continue;
  if(agingDate(proof.since)<amazonStart)continue;
  const local=link([bc.id]),address=bc.shipping_address||{},bls=pending.length?pending:live.filter(b=>!sentStatus.has(b.status));
  rows.push({...proof,estimated:false,id:'erplain-amazon:'+id,orderId:local?.id||null,countKey:'bc:'+id,bcId:id,category:'amazon',status:bls[0]?.status||'without_bl',bl:bls.map(b=>b.label).join(', '),bc:bc.label,reference:bc.external_reference||bc.label,recipient:address.label||bc.customer?.label||'',country:address.country||'',manager:bc.account_representative?.label||'Amazon',channel:'amazon',blocker:'',suspended:false,erplainUrl:'https://go.erplain.app/sales/orders/'+encodeURIComponent(bc.id)+'/view/info'});
 }
 rows.sort((a,b)=>b.ageHours-a.ageHours||a.id.localeCompare(b.id));
 const summary=Object.fromEntries(['preparation','ready','amazon'].map(category=>{const list=rows.filter(r=>r.category===category);return [category,{count:new Set(list.map(r=>r.countKey)).size,deliveries:list.length,estimated:list.filter(r=>r.estimated).length,unknownDate:unknown[category]}];}));
 return {rows,summary,thresholdHours:0,checkedAt:source.checkedAt,startedAt:source.startedAt,source:'erplain',sourceTotals:{bls:source.bls.length,amazonOrders:source.amazonOrders.length},stale:false};
}
export function erplainOrderAgingDashboard(db,api,{ttlMs=60000,now=()=>Date.now()}={}){
 let cached,inflight;
 return async(params,options)=>{
  // Validate filters before any API call; never return local-only counts as live.
  selectOrderAging({rows:[],checkedAt:new Date(now()).toISOString(),summary:{preparation:{unknownDate:0},ready:{unknownDate:0},amazon:{unknownDate:0}}},params);
  if(!cached||now()-cached.at>=ttlMs){
   if(!inflight)inflight=(async()=>{
    try{
     const source=await readErplainAging(api);
     const ids=[...new Set([...source.bls.flatMap(b=>b.orders.data.map(o=>String(o.id))),...source.amazonOrders.map(o=>String(o.id))])];
     const local=ids.length?(await db.query("SELECT id,erp_live->'bc'->>'id' bc_id FROM orders WHERE erp_live->'bc'->>'id'=ANY($1::text[])",[ids])).rows:[];
     cached={at:now(),snapshot:projectErplainAging(source,local,{now:now()})};
    }catch(e){if(!cached)throw failure('Lecture Erplain impossible : '+e.message);cached={at:now(),snapshot:{...cached.snapshot,stale:true,warning:'Actualisation Erplain impossible : '+e.message}};}
   })().finally(()=>{inflight=null;});
   await inflight;
  }
  return selectOrderAging(cached.snapshot,params,options);
 };
}
