import test from 'node:test';
import assert from 'node:assert/strict';
import {isAmazonBusiness,hospitalAttention} from '../src/amazon-delivery-policy.mjs';
import {chosenRoute,defaultRouting} from '../src/routing.mjs';
test('Business markers identify the filter category without changing Amazon routing by weight or manual choice',()=>{
 for(const source_payload of [{isbusinessorder:'true'},{IsBusinessOrder:true},{'is-business-order':'YES'},{isB2B:1}]){
  const o={received_at:new Date('2026-12-04T18:53:56.266Z'),channel:'amazon',source_payload,address:{country:'FR',postal:'75001'}};
  assert.equal(isAmazonBusiness(o),true);assert.equal(chosenRoute(o,1,defaultRouting).carrier,'gofo');assert.equal(chosenRoute(o,61,defaultRouting).carrier,'gls');assert.equal(chosenRoute(o,61,defaultRouting).parcels,3);
  assert.equal(chosenRoute({...o,transport_choice:'gofo'},61,defaultRouting).carrier,'gofo');
 }
 for(const source_payload of [{isbusinessorder:'false'},{isbusinessorder:'0'},{company:'Some company'},{}])assert.equal(chosenRoute({channel:'amazon',source_payload,address:{country:'FR',postal:'75001'}},1,defaultRouting).carrier,'gofo');
 assert.equal(chosenRoute({channel:'amazon',received_at:'2026-12-03T11:16:43Z',source_payload:{isbusinessorder:true},address:{country:'FR',postal:'75001'}},1,defaultRouting).carrier,'gofo');
 assert.equal(isAmazonBusiness({channel:'shopify',source_payload:{isbusinessorder:true}}),false);
});
test('Hospital attention matches institutions and aliases, not a customer merely living in the same city',()=>{
 for(const name of ['CH MONTLUÇON','CHU DE NANTES','CHI Caux Vallée de Seine','Hôpitaux universitaires de Strasbourg','HUS'])assert.ok(hospitalAttention({recipient:name}));
 assert.equal(hospitalAttention({recipient:'Jean Martin',address:{city:'NANTES'}}),null);
 assert.equal(hospitalAttention({recipient:'Pharmacie de Nantes'}),null);
 assert.equal(hospitalAttention({recipient:'Pharmacie DM',erp_live:{bc:{customer:{label:'CHU DE NANTES'}}}}),'CH Nantes');
});

test('Business filter, counts and exports share the same SQL classification',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const {orderQuery}=await import('../src/order-query.mjs');const db=new PGlite();try{
 await db.exec(`CREATE TABLE orders(id text,reference text,channel text,erp_live jsonb,source_payload jsonb,archived boolean DEFAULT false,source_date text,received_at timestamptz DEFAULT now());`);
 for(const [id,channel,payload] of [['business','amazon',{isbusinessorder:'true',isprime:'true'}],['prime','amazon',{isprime:true}],['standard','amazon',{}],['other','shopify',{isbusinessorder:true}],['historical','amazon',{isbusinessorder:true,isprime:true}]])await db.query('INSERT INTO orders VALUES($1,$1,$2,$3,$4,false,null,$5)',[id,channel,{},payload,id==='historical'?'2026-12-03T11:16:43Z':'2026-12-04T18:53:56.266Z']);
 const read=async values=>{const q=orderQuery(new URLSearchParams(values.map(v=>['channel',v])));return (await db.query('SELECT id FROM orders '+q.where+' ORDER BY id',q.args)).rows.map(r=>r.id);};
 assert.deepEqual(await read(['amazon_business']),['business']);assert.deepEqual(await read(['amazon']),['business','historical','prime','standard']);assert.deepEqual(await read(['amazon_prime']),['historical','prime']);assert.deepEqual(await read(['amazon_business','amazon_prime']),['business','historical','prime']);
 }finally{await db.close();}
});
