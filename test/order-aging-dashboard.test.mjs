import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeOrderAging,projectOrderAging,agingDate,agingOrdersSql,selectOrderAging,agingCsv,orderAgingDashboard} from '../src/order-aging-dashboard.mjs';
const now=Date.parse('2026-12-30T12:00:00Z'),ago=hours=>new Date(now-hours*3600000).toISOString();
function order(patch={}){return {id:'o',reference:'ORDER-1',channel:'temu',source_date:ago(80),received_at:ago(70),erp_live:{bc:{id:'bc',label:'C1',status:'active'},bl:{id:'bl',label:'SHO1',status:'in_preparation',created_at:ago(60)}},...patch};}
test('48h boundary uses status observations; refresh time and old purchase date cannot age a new status',()=>{
 for(const [hours,expected] of [[47.99,0],[48,1],[49,1]]){
  const o=order({observations:[{bl_id:'bl',status:'in_preparation',observed_since:ago(hours)}]});const r=projectOrderAging([o],{now});assert.equal(r.rows.length,expected);if(expected)assert.equal(r.rows[0].estimated,false);
 }
 const changed=order({observations:[{bl_id:'bl',status:'ready_to_ship',observed_since:ago(100)}]});assert.equal(projectOrderAging([changed],{now}).rows[0].basis,'Création du BL · entrée dans le statut inconnue');
});
test('historical age is explicitly estimated and invalid/future dates are never overdue',()=>{
 const result=projectOrderAging([order()],{now});assert.equal(result.summary.preparation.estimated,1);assert.equal(result.rows[0].ageHours,60);
 const o=order({source_date:'bad',received_at:'2099-01-01',erp_live:{bl:{id:'bl',status:'in_preparation',created_at:'bad'}}});const d=projectOrderAging([o],{now});assert.equal(d.rows.length,0);assert.equal(d.summary.preparation.unknownDate,1);
 assert.equal(agingDate('31/02/26'),null);assert.equal(agingDate('28/12/2026'),Date.parse('2026-12-27T23:00:00Z'));assert.equal(agingDate('2026-07-01'),Date.parse('2026-06-30T22:00:00Z'));
});
test('pending second BL is included even when the main shipment was delivered, with unique-order counts',()=>{
 const o=order({tracking_status:'delivered',channel:'amazon',erp_live:{bc:{status:'active'},bl:{id:'sent',status:'delivered'},documentSource:{shippingOrders:[{id:'b2',label:'SHO2',status:'ready_to_ship',created_at:ago(60)},{id:'b3',status:'ready_to_ship',created_at:ago(55)}]}}});
 const r=projectOrderAging([o],{now});assert.equal(r.summary.ready.count,1);assert.equal(r.summary.ready.deliveries,2);assert.equal(r.summary.amazon.count,1);
});
test('terminal Erplain statuses override stale preparation copies for that BL only',()=>{
 for(const status of ['delivered','shipped','completed','cancelled','closed']){
  const stale={id:1931500,label:'SHO00745935',status:'ready_to_ship',created_at:ago(100)};
  const fresh={...stale,id:String(stale.id),status};
  for(const source of ['snapshot','bc','primary','partial']){
   const o=order({channel:'amazon',partials:[{status:'ready',bl:stale}],erp_live:{bc:{status:'active',shipping_orders:{data:source==='bc'?[fresh]:[]}},bl:source==='primary'?fresh:stale,documentSource:{shippingOrders:source==='snapshot'?[fresh]:[]}}});
   if(source==='partial')o.partials.unshift({status:'ready',bl:fresh});
   let r=projectOrderAging([o],{now});assert.equal(r.summary.ready.count,0,source+' '+status);assert.equal(r.summary.amazon.count,0,source+' '+status);
   o.partials.push({status:'ready',bl:{id:'independent',label:'SHO-REMAINING',status:'ready_to_ship',created_at:ago(60)}});
   r=projectOrderAging([o],{now});assert.equal(r.summary.ready.deliveries,1);assert.equal(r.rows.find(x=>x.category==='ready').bl,'SHO-REMAINING');assert.equal(r.summary.amazon.count,1);
  }
 }
});
test('documentary snapshot resolves nonterminal status conflicts without duplicating a BL',()=>{
 const o=order();o.erp_live.documentSource={shippingOrders:[{...o.erp_live.bl,status:'ready_to_ship'}]};o.partials=[{status:'ready',bl:o.erp_live.bl}];
 const r=projectOrderAging([o],{now});assert.equal(r.summary.preparation.count,0);assert.equal(r.summary.ready.deliveries,1);
});
test('Amazon includes orders without BL and imported Amazon managers; completed/cancelled/archived/simulated orders are excluded',()=>{
 const unprepared=order({channel:'amazon',erp_live:{},id:'a'}),imported=order({channel:'erplain',id:'b'});imported.erp_live.bc.account_representative={id:100253,label:'Amazon .fr'};
 const excluded=[order({archived:true}),order({simulation:true}),order({tracking_status:'cancelled'}),order({label_status:'cancelled'}),order({channel:'amazon',tracking_status:'delivered',erp_live:{bl:{id:'b',status:'delivered'}}}),order({channel:'amazon',erp_live:{bc:{status:'cancelled'}}})];
 const d=projectOrderAging([unprepared,imported,...excluded],{now});assert.equal(d.summary.amazon.count,2);assert.equal(d.summary.preparation.count,1);
});
test('search, paging and CSV are consistent and neutralize spreadsheet formulas',()=>{
 const orders=Array.from({length:62},(_,i)=>{const o=order({id:String(i),reference:i?'ORDER-'+i:'=DANGER'});o.erp_live.bl.created_at=ago(60);return o;});const snapshot=projectOrderAging(orders,{now,minimumHours:0});
 const d=selectOrderAging(snapshot,new URLSearchParams('category=preparation&page=2'));assert.equal(d.rows.length,12);assert.equal(d.total,62);
 const found=selectOrderAging(snapshot,new URLSearchParams('category=preparation&search=DANGER'),{all:true});assert.equal(found.rows.length,1);assert.match(agingCsv(found),/"'=DANGER"/);assert.throws(()=>selectOrderAging(snapshot,new URLSearchParams('category=invalid')),/Catégorie/);
});
test('minimum age filters all categories and CSV at exact 24-hour boundaries',()=>{
 const orders=[];for(const category of ['preparation','ready','amazon'])for(const hours of [23,24,47,48,71,72,96]){
  const o=order({id:category+hours,reference:category+hours,channel:category==='amazon'?'amazon':'temu',source_date:ago(hours),received_at:ago(hours)});
  o.erp_live=category==='amazon'?{}:{bl:{id:o.id,label:o.id,status:category==='preparation'?'in_preparation':'ready_to_ship',created_at:ago(hours)}};orders.push(o);
 }
 const snapshot=projectOrderAging(orders,{now,minimumHours:0});
 for(const [days,count] of [[1,6],[2,4],[3,2],[4,1],[5,0]])for(const category of ['preparation','ready','amazon']){
  const report=selectOrderAging(snapshot,new URLSearchParams({days:String(days),category}),{all:true});
  assert.equal(report.total,count);assert.equal(report.thresholdHours,days*24);assert.equal(report.thresholdDays,days);
  for(const key of ['preparation','ready','amazon'])assert.equal(report.summary[key].count,count);
  assert.equal(agingCsv(report).split('\r\n').length,count+1);
 }
 assert.equal(selectOrderAging(snapshot,new URLSearchParams()).thresholdHours,48);
 for(const days of ['','0','-1','2.5','bad','Infinity','3651'])assert.throws(()=>selectOrderAging(snapshot,new URLSearchParams({days})),e=>e.status===400);
 const search=selectOrderAging(snapshot,new URLSearchParams('days=3&category=preparation&search=72'));assert.equal(search.total,1);assert.equal(search.summary.preparation.count,2);
 assert.equal(search.periodStart,null);assert.equal(search.periodEnd,ago(72));assert.equal(search.cutoffAt,ago(72));assert.equal(search.dateFilter,'minimum_age');
 const sample=snapshot.rows.find(r=>r.category==='preparation');
 const precise={...snapshot,rows:[{...sample,id:'edge',since:ago(48)},{...sample,id:'older',since:new Date(now-48*3600000-1).toISOString()},{...sample,id:'too-young',since:new Date(now-48*3600000+1).toISOString()},{...sample,id:'future',since:new Date(now+1).toISOString()}]};
 assert.deepEqual(selectOrderAging(precise,new URLSearchParams()).rows.map(r=>r.id),['edge','older']);
});
test('shared cache retains younger orders when switching from a high day threshold to a lower one',async()=>{
 const since=new Date(Date.now()-36*3600000).toISOString();let reads=0;
 const read=orderAgingDashboard({query:async()=>{reads++;return {rows:[order({channel:'amazon',source_date:since,received_at:since,erp_live:{}})]};}});
 assert.equal((await read(new URLSearchParams('days=4&category=amazon'))).total,0);
 assert.equal((await read(new URLSearchParams('days=1&category=amazon'))).total,1);
 assert.equal((await read(new URLSearchParams('category=amazon'))).total,0);assert.equal(reads,1);
 await assert.rejects(read(new URLSearchParams('days=0')),e=>e.status===400);assert.equal(reads,1);
});
test('database migration records transitions, preserves unknown historical ages, and the endpoint query reads all pages without business writes',async t=>{
 const e=new PGlite();t.after(()=>e.close());const db={exec:s=>e.exec(s),query:(s,p)=>e.query(s,p)};
 await e.exec(`CREATE TABLE orders(id text PRIMARY KEY,reference text,recipient text,channel text,source_date text,received_at timestamptz,archived boolean DEFAULT false,simulation boolean DEFAULT false,label_status text,tracking_status text,issue text,address jsonb,suspension jsonb,erp_live jsonb);CREATE TABLE partial_deliveries(id text PRIMARY KEY,order_id text REFERENCES orders(id),status text,bl jsonb);`);
 const o=order();await e.query("INSERT INTO orders(id,reference,channel,source_date,received_at,erp_live) VALUES('o','ORDER-1','temu',$1,$2,$3)",[o.source_date,o.received_at,JSON.stringify(o.erp_live)]);
 await initializeOrderAging(db);
 const read=async()=>((await e.query("SELECT * FROM order_aging_observations WHERE order_id='o' AND bl_id='bl'")).rows[0]);assert.equal((await read()).observed_since,null);
 await e.query("UPDATE orders SET erp_live=erp_live||'{\"verifiedAt\":\"2026-12-30T12:00:00Z\"}' WHERE id='o'");assert.equal((await read()).observed_since,null);
 await e.query("UPDATE orders SET erp_live=jsonb_set(erp_live,'{bl,status}','\"ready_to_ship\"') WHERE id='o'");const first=await read();assert.equal(first.status,'ready_to_ship');assert(first.observed_since);
 await e.query("UPDATE orders SET erp_live=erp_live||'{\"verifiedAt\":\"2026-12-30T12:05:00Z\"}' WHERE id='o'");assert.deepEqual((await read()).observed_since,first.observed_since);
 await e.query("INSERT INTO partial_deliveries VALUES('d','o','ready',$1)",[JSON.stringify({id:'second',label:'SHO2',status:'in_preparation'})]);assert.equal((await e.query("SELECT status FROM order_aging_observations WHERE bl_id='second'")).rows[0].status,'in_preparation');
 const rows=(await e.query(agingOrdersSql)).rows;assert.equal(rows.length,1);assert.equal(rows[0].partials[0].bl.label,'SHO2');assert.equal(rows[0].observations.length,2);
 assert.deepEqual(rows[0].erp_live.bl.status,'ready_to_ship');assert.equal((await e.query('SELECT count(*)::int n FROM orders')).rows[0].n,1);
});
