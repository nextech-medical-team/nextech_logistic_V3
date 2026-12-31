import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializePartialDeliveries} from '../src/partial-deliveries.mjs';
import {registerRecoveredTemuBl} from '../src/recovered-temu-bl.mjs';

async function fixture(){
 const engine=new PGlite();const wrap=tx=>({query:(...args)=>tx.query(...args)});
 const db={...wrap(engine),exec:sql=>engine.exec(sql),transaction:work=>engine.transaction(tx=>work(wrap(tx)))};
 await engine.exec(`CREATE TABLE orders(id text PRIMARY KEY,channel text,reference text,archived boolean DEFAULT false,transport_choice text,source_payload jsonb DEFAULT '{}',label_status text,tracking_status text,suspension jsonb DEFAULT '{}',erp_live jsonb,partial_mode boolean DEFAULT false);
 CREATE TABLE erp_live_jobs(order_id text,status text);CREATE TABLE carrier_jobs(order_id text,status text);CREATE TABLE resolution_jobs(order_id text,status text);
 CREATE TABLE temu_label_jobs(reference text,status text,attempt_id text,packages jsonb);
 CREATE TABLE audit(user_email text,action text,detail jsonb);`);
 await initializePartialDeliveries(db);
 const line={id:'10',quantity:100,price:1,variant:{id:'20',sku:'SKU',track_inventory:true},location:{id:'30'}};
 const bl={id:'50',label:'SHO00000050',status:'ready_to_ship',line_items:[{...line,id:'11',parent_id:'10',quantity:30}]};
 const bc={id:'40',label:'BC40',status:'active',line_items:[line],shipping_orders:{data:[bl],paginatorInfo:{hasMorePages:false}}};
 await engine.query("INSERT INTO orders(id,channel,reference,label_status,tracking_status,erp_live) VALUES('o','temu','PO-100-200','pending','not_shipped',$1)",[JSON.stringify({bc:{id:'40'}})]);
 const calls=[],api={verify:async()=>{},request:async(query)=>{calls.push(query);assert.match(query,/^query /);return {Order:structuredClone(bc)};}};
 let preserved=0;const options={preserve:async()=>{preserved++;}};
 return {engine,db,api,bc,bl,calls,options,preserved:()=>preserved};
}
test('recovered TEMU BL registers its existing quantities once without Erplain/stock/purchase writes',async()=>{
 const f=await fixture();try{
  const input={id:'o',blId:'50'},user={email:'operator@example.invalid'};
  const first=await registerRecoveredTemuBl(f.db,f.api,input,user,f.options);
  const replay=await registerRecoveredTemuBl(f.db,f.api,input,user,f.options);
  assert.equal(first.id,replay.id);assert.equal(replay.existing,true);assert.equal(f.preserved(),1);
  const delivery=(await f.engine.query('SELECT * FROM partial_deliveries')).rows[0];
  assert.equal(delivery.label_choice,'bl_only_temu');assert.equal(delivery.status,'bl_only');assert.equal(delivery.bl.id,'50');
  assert.equal(delivery.selection[0].quantity,30);assert.equal(delivery.selection[0].ordered,100);
  assert.equal(delivery.stock_document,null);assert.equal(delivery.carrier_result,null);assert.deepEqual(delivery.tracking,[]);
  assert.equal((await f.engine.query('SELECT * FROM partial_documents')).rows.length,0);
  assert.equal((await f.engine.query('SELECT partial_mode FROM orders')).rows[0].partial_mode,true);
  assert.equal((await f.engine.query('SELECT * FROM temu_label_jobs')).rows.length,0);
 }finally{await f.engine.close();}
});
test('cancelled, foreign, suspended and uncertain recovered BLs cannot create a label request',async()=>{
 for(const kind of ['cancelled','foreign','suspended','uncertain','busy']){
  const f=await fixture();try{
   if(kind==='cancelled')f.bl.status='cancelled';
   if(kind==='foreign')f.bc.shipping_orders.data=[];
   if(kind==='suspended')await f.engine.exec("UPDATE orders SET suspension='{\"active\":true}'");
   if(kind==='uncertain')await f.engine.exec("INSERT INTO temu_label_jobs VALUES('PO-100-200','uncertain','attempt','[]')");
   if(kind==='busy')await f.engine.exec("INSERT INTO erp_live_jobs VALUES('o','pending')");
   await assert.rejects(registerRecoveredTemuBl(f.db,f.api,{id:'o',blId:'50'},{email:'operator'},f.options));
   assert.equal((await f.engine.query('SELECT * FROM partial_deliveries')).rows.length,0,kind);
   assert.equal(f.preserved(),0,kind);
  }finally{await f.engine.close();}
 }
});
