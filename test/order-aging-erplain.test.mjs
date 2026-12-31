import test from 'node:test';
import assert from 'node:assert/strict';
import {readErplainAging,projectErplainAging,erplainOrderAgingDashboard} from '../src/order-aging-erplain.mjs';
import {selectOrderAging,agingCsv} from '../src/order-aging-dashboard.mjs';
const now=Date.parse('2026-12-30T16:00:00Z'),ago=h=>new Date(now-h*3600000).toISOString();
const connection=(data,hasMorePages=false)=>({data,paginatorInfo:{hasMorePages}});
const bc=(id='bc',patch={})=>({id,label:'BC-'+id,status:'active',external_reference:'ORDER-'+id,created_at:ago(100),dated_at:'2026-12-27',account_representative:{id:10,label:'Boutique'},customer:{label:'Client fictif'},shipping_address:{country:'FR'},shipping_orders:connection([]),...patch});
const bl=(id='bl',status='in_preparation',hours=60,parent=bc())=>({id,label:'SHO-'+id,status,created_at:ago(hours),orders:connection([parent])});
const source=(bls=[],amazonOrders=[])=>({bls,amazonOrders,checkedAt:new Date(now).toISOString()});
const report=(s,category='preparation',days=2)=>selectOrderAging(s,new URLSearchParams({category,days:String(days)}));
test('Erplain BLs count independently of V3 presence, archive/simulation flags and local observation times',()=>{
 const s=projectErplainAging(source([bl('1'),bl('2'),bl('3','ready_to_ship',60,bc('absent'))]),[{id:'local',bc_id:'bc',archived:true,simulation:true,observed_since:ago(1)}],{now});
 assert.equal(report(s).summary.preparation.count,2);assert.equal(report(s).total,2);
 assert.equal(report(s,'ready').total,1);assert.equal(report(s,'ready').rows[0].orderId,null);
 assert.equal(report(s).rows[0].orderId,'local');assert.equal(report(s,'preparation',1).total,2);assert.equal(report(s,'preparation',3).total,0);
 assert.equal(report(s).rows[0].ageHours,60);assert.match(report(s).rows[0].basis,/Création du BL Erplain/);
 assert.equal(report(s).rows[0].estimated,false);assert.equal(report(s).summary.preparation.estimated,0);
});
test('Amazon includes active BCs without BL, pending BLs on partially shipped BCs and pending parents; delivered BCs are excluded',()=>{
 const amazon=(id,patch={})=>bc(id,{account_representative:{id:100253,label:'Amazon .fr'},...patch});
 const noBl=amazon('empty'),sent=amazon('sent',{shipping_orders:connection([{id:'s',label:'S',status:'delivered'}])});
 const partial=amazon('partial',{shipping_orders:connection([{id:'s',label:'S',status:'shipped'},{id:'p',label:'P',status:'in_preparation'}])});
 const completedParent=amazon('old',{status:'completed'}),remainder=amazon('remainder',{shipping_status:'partially_shipped',shipping_orders:connection([{id:'r',label:'R',status:'delivered'}])});
 const s=projectErplainAging(source([bl('p','in_preparation',80,partial),bl('other','ready_to_ship',80,completedParent)],[noBl,sent,partial,remainder]),[],{now});
 const r=report(s,'amazon');assert.equal(r.total,4);assert.deepEqual(new Set(r.rows.map(x=>x.bcId)),new Set(['empty','partial','old','remainder']));
 assert.equal(r.rows.find(x=>x.bcId==='empty').status,'without_bl');
});
test('unknown BL dates are visible in diagnostics, never substituted with the first local read',()=>{
 const a=bl('bad');a.created_at=null;const b=bl('future');b.created_at='2099-01-01';
 const r=report(projectErplainAging(source([a,b]),[],{now}));assert.equal(r.total,0);assert.equal(r.summary.preparation.unknownDate,2);
});
test('cancelled BCs and cancelled-only Amazon BLs are excluded without hiding active replacements or orders genuinely without BL',()=>{
 const amazon=(id,patch={})=>bc(id,{account_representative:{id:100253,label:'Amazon .fr'},shipping_status:'not_shipped',...patch});
 const cancelled=amazon('cancelled',{status:'cancelled'});
 const cancelledOnly=amazon('cancelled-only',{shipping_orders:connection([{id:'c',label:'C',status:'cancelled'}])});
 const stale=amazon('stale',{shipping_orders:connection([{id:'stale-bl',label:'STALE',status:'cancelled'}])});
 const replacement=amazon('replacement',{shipping_orders:connection([{id:'old',label:'OLD',status:'cancelled'},{id:'new',label:'NEW',status:'in_preparation'}])});
 const noBl=amazon('no-bl');
 const s=projectErplainAging(source([bl('cancelled-prep','in_preparation',60,cancelled),bl('cancelled-ready','ready_to_ship',60,cancelled),bl('stale-bl','in_preparation',60,stale)],[cancelled,cancelledOnly,stale,replacement,noBl]),[],{now});
 const r=report(s,'amazon');
 assert.deepEqual(new Set(r.rows.map(x=>x.bcId)),new Set(['replacement','no-bl']));
 assert.equal(r.summary.amazon.count,2);assert.equal(r.rows.find(x=>x.bcId==='replacement').bl,'NEW');
 assert.equal(r.rows.find(x=>x.bcId==='no-bl').status,'without_bl');
 assert.doesNotMatch(agingCsv(r),/ORDER-cancelled|ORDER-stale|OLD/);
 assert.equal(report(s).total,0);assert.equal(report(s,'ready').total,0);
});
test('Amazon starts on 1 October 2026 by Erplain order date, including pending BL parents and the exact Paris midnight boundary',()=>{
 const amazon=(id,patch={})=>bc(id,{account_representative:{id:100253,label:'Amazon .fr'},...patch});
 const old=amazon('old',{dated_at:'2026-09-30',created_at:ago(50)});
 const oldParent=amazon('old-parent',{dated_at:'2026-06-29'});
 const october=amazon('october',{dated_at:'2026-10-01'});
 const boundary=amazon('boundary',{dated_at:'2026-09-30T22:00:00Z'});
 const before=amazon('before',{dated_at:'2026-09-30T21:59:59.999Z'});
 const fallback=amazon('fallback',{dated_at:null,created_at:'2026-10-01T00:00:00+02:00'});
 const recent=amazon('recent',{dated_at:ago(24)});
 const s=projectErplainAging(source([bl('old-prep','in_preparation',80,oldParent),bl('old-ready','ready_to_ship',80,oldParent)],[old,october,boundary,before,fallback,recent]),[],{now});
 const r=report(s,'amazon');
 assert.deepEqual(new Set(r.rows.map(x=>x.bcId)),new Set(['october','boundary','fallback']));
 assert.equal(r.summary.amazon.count,3);
 const csv=agingCsv(report(s,'amazon'));assert.match(csv,/ORDER-october/);assert.doesNotMatch(csv,/ORDER-old|ORDER-before|ORDER-recent/);
 assert.equal(report(s,'preparation').total,1);assert.equal(report(s,'ready').total,1);
 assert.equal(report(s,'amazon',100).total,0);
 assert.equal(report(s,'amazon',1).total,4);
 assert.equal(report(s,'amazon',2).rows.some(x=>x.bcId==='recent'),false);
});
test('all root and nested relation pages are read before publishing an Erplain snapshot',async()=>{
 const calls=[],first=bl('first');first.orders=connection([bc('a')],true);
 const api={verify:async()=>{},request:async(q,v)=>{calls.push({q,v});assert.match(q,/^query /);assert.doesNotMatch(q,/\bmutation\b/);
  if(q.includes('V3DashboardPendingBls'))return {ShippingOrders:v.page===1?connection([first],true):connection([bl('last','ready_to_ship')])};
  if(q.includes('V3DashboardRelationPage'))return {ShippingOrder:{id:'first',orders:connection([bc('b')])}};
  if(q.includes('V3DashboardAmazonOrders'))return {Orders:connection([])};
  assert.fail(q);
 }};
 const s=await readErplainAging(api);assert.equal(s.bls.length,2);assert.equal(s.bls[0].orders.data.length,2);
 assert.deepEqual(calls.filter(c=>c.q.includes('V3DashboardPendingBls')).map(c=>c.v.page),[1,2]);
 assert.equal(calls.find(c=>c.q.includes('V3DashboardAmazonOrders')).v.where.AND[0].column,'ACCOUNT_REPRESENTATIVE_ID');
});
test('duplicate or truncated API pages are rejected rather than displayed as complete results',async()=>{
 for(const root of [connection([bl()],true),{data:[bl()]}]){
  const api={verify:async()=>{},request:async()=>({ShippingOrders:root})};
  await assert.rejects(readErplainAging(api),/incohérente|incomplète/);
 }
});
test('Amazon API query limits the scan to unshipped quantities and accepts BCs without any BL',async()=>{
 const order=bc('amazon',{shipping_status:'not_shipped',account_representative:{id:100253,label:'Amazon .fr'}});
 const api={verify:async()=>{},request:async(q,v)=>{
  if(q.includes('V3DashboardPendingBls'))return {ShippingOrders:connection([])};
  assert.deepEqual(v.where.AND[2].OR.map(p=>p.value),['not_shipped','partially_shipped']);
  return {Orders:connection([order])};
 }};
 const s=await readErplainAging(api);assert.equal(report(projectErplainAging({...s,checkedAt:new Date(now).toISOString()},[],{now}),'amazon').total,1);
 order.shipping_status='shipped';await assert.rejects(readErplainAging(api),/hors du périmètre/);
});
test('concurrent category requests share one complete API read; later API failure preserves its timestamp and warns',async()=>{
 let verifies=0,queries=0,time=Date.now(),fail=false;
 const sample={...bl(),created_at:new Date(time-60*3600000).toISOString()};
 const api={verify:async()=>{verifies++;},request:async q=>{queries++;if(fail)throw Error('Quota indisponible');return q.includes('V3DashboardPendingBls')?{ShippingOrders:connection([sample])}:{Orders:connection([])};}};
 const db={query:async q=>{assert.match(q,/^SELECT /);assert.doesNotMatch(q,/archived=false|simulation=false/);return {rows:[]};}};
 const read=erplainOrderAgingDashboard(db,api,{now:()=>time});
 const [a,b]=await Promise.all([read(new URLSearchParams()),read(new URLSearchParams('category=ready'))]);
 assert.equal(verifies,1);assert.equal(queries,2);assert.equal(a.total,1);assert.equal(b.total,0);assert.equal(a.source,'erplain');
 time+=60001;fail=true;const stale=await read(new URLSearchParams());assert.equal(stale.total,1);assert.equal(stale.checkedAt,a.checkedAt);assert.equal(stale.stale,true);assert.match(stale.warning,/Quota/);
 const never=erplainOrderAgingDashboard(db,api);await assert.rejects(never(new URLSearchParams()),/Lecture Erplain impossible/);
 const untouched=erplainOrderAgingDashboard({query:()=>assert.fail('No local fallback')},{verify:()=>assert.fail('Invalid filters do not call Erplain')});
 await assert.rejects(untouched(new URLSearchParams('days=0')),e=>e.status===400);
});
