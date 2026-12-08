import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {resumeTransientErplain,recordTransientFailure} from '../src/erplain-transient-recovery.mjs';
import {customerCreationStarted,customerCreationFailed,canRetryCustomerCreation} from '../src/customer-creation-recovery.mjs';
import {retryDecision,transientErpError} from '../src/erp-transient-policy.mjs';
import {erplainBatchError} from '../src/erplain-accounts.mjs';
import {legacyBcCreationMessage} from '../src/customer-creation-recovery.mjs';

const old=new Date(Date.now()-600000).toISOString();
const order=state=>({id:'o',reference:'PO-069-1',channel:'temu',archived:false,partial_mode:false,resolution_pending_resume:false,source_payload:{},erp_live:state});

test('refresh preserves an active transient BC failure for reconciliation without authorizing a mutation replay',async()=>{
 const prior={originalError:'Erplain HTTP 429',lastError:'Erplain HTTP 429',attempts:0,lastFailureAt:old,requestNotSent:true,providerRateLimited:false,readRateLimited:false,nextReadCheckAt:null};
 const o=order({phase:'creating_bc',customer:{id:'1'},transientRecovery:prior}),writes=[];
 const message=await recordTransientFailure({query:async(q,p)=>writes.push({q,p})},o,legacyBcCreationMessage,new Error(legacyBcCreationMessage));
 assert.match(message,/reprise automatique en attente \(0\/3\)/);
 assert.equal(o.erp_live.phase,'creating_bc');assert.equal(o.erp_live.bc,undefined);
 assert.deepEqual(o.erp_live.transientRecovery,prior);
 assert.equal(writes.length,1);assert.match(writes[0].q,/UPDATE orders SET erp_live=jsonb_set/);
 assert.equal(retryDecision(o,o.erp_live.transientRecovery.lastError,old),true);
});

test('a BC guard cannot revive an old cleared failure or hide a new business error',async()=>{
 for(const [lastError,message] of [[null,legacyBcCreationMessage],['Erplain HTTP 429','BC · Prix invalide']]){
  const o=order({phase:'creating_bc',customer:{id:'1'},transientRecovery:{originalError:'Erplain HTTP 429',lastError}});
  assert.equal(await recordTransientFailure({query:async()=>{}},o,message,new Error(message)),message);
  assert.equal(o.erp_live.transientRecovery.lastError,null);
 }
});

test('refresh keeps the quota cooldown and retry count of a pending BC reconciliation',async()=>{
 const retryAt=new Date(Date.now()+60000).toISOString();
 const prior={lastError:'Erplain HTTP 429',attempts:2,lastFailureAt:old,readRateLimited:true,requestNotSent:false,providerRateLimited:true,nextReadCheckAt:retryAt};
 const o=order({phase:'creating_bc',customer:{id:'1'},transientRecovery:prior});
 await recordTransientFailure({query:async()=>{}},o,legacyBcCreationMessage,new Error(legacyBcCreationMessage));
 assert.equal(o.erp_live.transientRecovery.attempts,2);
 assert.equal(o.erp_live.transientRecovery.nextReadCheckAt,retryAt);
 assert.equal(o.erp_live.transientRecovery.readRateLimited,true);
 assert.equal(o.erp_live.transientRecovery.providerRateLimited,true);
 assert.equal(retryDecision(o,o.erp_live.transientRecovery.lastError,old),false);
});

test('transient failures before BC creation are eligible but protected orders stay blocked',()=>{
 for(const state of [{},{phase:'creating_customer',customerNumber:'C1'},{phase:'customer_created',customer:{id:'1'}}]){
  assert.equal(retryDecision(order(state),'Erplain HTTP 429',old),true);
  for(const block of [{archived:true},{resolution_pending_resume:true},{partial_mode:true},{tracking_status:'shipped'},{label_status:'cancelled'},{suspension:{active:true}}])assert.equal(retryDecision({...order(state),...block},'Erplain HTTP 429',old),false);
 }
 assert.equal(retryDecision(order({phase:'creating_stock'}),'Erplain HTTP 429',old),false);
 assert.equal(retryDecision(order({}),'Stock non vérifiable',old),false);
});

test('batch rate limits retain their classification without claiming a safe mutation replay',()=>{
 const e=erplainBatchError({_v3Errors:[{path:['p0'],code:'RATE_LIMITED',message:'Too many requests'}]},'p0','creating_customer');
 assert.equal(e.httpStatus,429);assert.equal(e.erplainReadOnly,false);assert.equal(e.confirmedRateLimitRejection,false);
 assert.match(e.message,/Erplain HTTP 429/);
 assert.equal(erplainBatchError({},'p1','creating_bc').message,'Réponse incomplète creating_bc');
});

test('database recovery reconciles drafts and customers using reads only',async()=>{
 const engine=new PGlite(),wrap=e=>({query:(q,p)=>e.query(q,p)}),db={...wrap(engine),transaction:f=>engine.transaction(tx=>f(wrap(tx)))};
 try{
  await engine.exec(`CREATE TABLE orders(id text PRIMARY KEY,reference text,channel text,source_payload jsonb DEFAULT '{}',erp_live jsonb,label_status text,tracking_status text,issue text,suspension jsonb DEFAULT '{}',archived boolean DEFAULT false,partial_mode boolean DEFAULT false,resolution_pending_resume boolean DEFAULT false);
   CREATE TABLE erp_live_jobs(order_id text,status text,error text,updated_at timestamptz);
   CREATE TABLE resolution_jobs(order_id text,status text);CREATE TABLE correction_jobs(order_id text,status text);`);
  async function check(state,response,{resumed=true,error=null,jobError='Erplain HTTP 429'}={}){
   await engine.exec('TRUNCATE orders,erp_live_jobs');
   await db.query("INSERT INTO orders(id,reference,channel,erp_live) VALUES('o','PO-069-1','temu',$1)",[JSON.stringify(state)]);
   await db.query("INSERT INTO erp_live_jobs VALUES('o','review',$2,$1)",[old,jobError]);
   const calls=[];
   const count=await resumeTransientErplain(db,{request:async(q,v)=>{assert.match(q,/^query /);calls.push({q,v});if(response instanceof Error)throw response;return response;}});
   assert.equal(count,resumed?1:0);assert.equal(calls.length,1);
   const j=(await db.query('SELECT * FROM erp_live_jobs')).rows[0],o=(await db.query('SELECT erp_live FROM orders')).rows[0];
   assert.equal(j.status,resumed?'pending':'review');if(error)assert.match(j.error,error);
   return {state:o.erp_live,calls};
  }
  const draft={phase:'bc_created',bc:{id:'12',status:'unpublished'}};
  const response={Order:{id:'12',status:'unpublished',shipping_orders:{data:[],paginatorInfo:{hasMorePages:false}}}};
  assert.equal((await check(draft,response)).state.bc.id,'12');
  await check(draft,response,{jobError:'Incident temporaire Erplain : rapprochement et reprise automatique en attente (0/3)'});
  await check({...draft,transientRecovery:{attempts:1,lastError:null}},response,{jobError:'BC/BL : rapprochement incomplet ou ambigu, contrôle nécessaire'});
  await check(draft,{Order:{...response.Order,status:'cancelled'}},{resumed:false,error:/rapprochement/});
  await check(draft,{Order:{...response.Order,id:'99'}},{resumed:false,error:/rapprochement/});
  await check(draft,{Order:{...response.Order,shipping_orders:{data:[{id:'bl'}],paginatorInfo:{hasMorePages:false}}}},{resumed:false,error:/rapprochement/});
  await check({...draft,phase:'creating_bl'},response,{resumed:false,error:/rapprochement/});
  await check(draft,{Order:{...response.Order,shipping_orders:{data:[],paginatorInfo:{hasMorePages:true}}}},{resumed:false,error:/rapprochement/});
  const customer={phase:'creating_customer',customerNumber:'C1'};
  const found={Customers:{data:[{id:'9',customer_number:'C1'}],paginatorInfo:{hasMorePages:false}}};
  const recovered=await check(customer,found);
  assert.equal(recovered.state.phase,'customer_created');assert.equal(recovered.state.customer.id,'9');
  assert.equal(recovered.calls[0].v.where.value,'C1');
  await check(customer,{Customers:{data:[],paginatorInfo:{hasMorePages:false}}},{resumed:false,error:/aucune nouvelle cr[ée]ation/});
  const rejected=await check({...customer,customerCreationAttempt:customerCreationFailed(customerCreationStarted(order(customer)),{httpStatus:429,confirmedRateLimitRejection:true})},{Customers:{data:[],paginatorInfo:{hasMorePages:false}}});
  assert.equal(rejected.state.phase,undefined);assert.equal(rejected.state.customerNumber,'C1');assert.equal(rejected.state.customerReconciliation.retryAuthorizedBy,'confirmed_no_write');
  await check(customer,{Customers:{...found.Customers,data:[...found.Customers.data,...found.Customers.data]}},{resumed:false,error:/ambigu/});
  await check({...customer,phase:'customer_created',customer:{id:'other'}},found,{resumed:false,error:/différent/i});
  await check({},{Company:{id:100174}});
  await check({},{Company:{id:1}},{resumed:false,error:/Identité/});
  const limited=Object.assign(Error('Erplain HTTP 429'),{httpStatus:429,erplainReadOnly:true,retryAfter:120});
  const deferred=await check(draft,limited,{resumed:false,error:/automatique programmée/});
  assert.equal(deferred.state.transientRecovery.attempts,0);
  assert.ok(Date.parse(deferred.state.transientRecovery.nextReadCheckAt)>Date.now());
  const quotaDraft={...draft,transientRecovery:{attempts:3,lastError:'Erplain HTTP 429',writeQuotaWait:true,nextReadCheckAt:old}};
  const deferredWrite=await check(quotaDraft,limited,{resumed:false,error:/automatique programmée/});
  assert.equal(deferredWrite.state.transientRecovery.writeQuotaWait,true);
  assert.equal(deferredWrite.state.transientRecovery.attempts,3);
  const resumed=await check(quotaDraft,response,{jobError:'Accès Erplain en attente · reprise automatique programmée'});
  assert.equal(resumed.state.transientRecovery.attempts,3);
  assert.equal(resumed.state.transientRecovery.writeQuotaWait,undefined);
  const ambiguous=await check(quotaDraft,{Order:{...response.Order,id:'99'}},{resumed:false,error:/rapprochement/});
  assert.equal(ambiguous.state.transientRecovery.writeQuotaWait,undefined);
  await engine.exec('TRUNCATE orders,erp_live_jobs');
  for(const id of ['12','13']){
   await db.query("INSERT INTO orders(id,reference,channel,erp_live) VALUES($1,$1,'temu',$2)",[id,JSON.stringify({...draft,bc:{...draft.bc,id}})]);
   await db.query("INSERT INTO erp_live_jobs VALUES($1,'review','Erplain HTTP 429',$2)",[id,old]);
  }
  const groupedCalls=[];
  assert.equal(await resumeTransientErplain(db,{request:async(q,v)=>{
   groupedCalls.push(q);
   assert.match(q,/^query V3TransientOrders/);
   assert.deepEqual(v,{bc0:'12',bc1:'13'});
   return {bc0:response.Order,bc1:{...response.Order,id:'13'}};
  }}),2);
  assert.equal(groupedCalls.length,1);
 }finally{await engine.close();}
});

test('only a proven unsent or rejected write enters quota wait after three recoveries',async()=>{
 for(const proof of [{erplainRequestNotSent:true},{confirmedRateLimitRejection:true},{confirmedRateLimitRejection:false},{}]){
  const o=order({phase:'bc_created',bc:{id:'12',status:'active'},transientRecovery:{attempts:3}});
  const error=Object.assign(Error('Erplain HTTP 429'),{httpStatus:429,erplainReadOnly:false,retryAfter:45,...proof});
  const result=await recordTransientFailure({query:async()=>{}},o,error.message,error);
  const deferred=proof.erplainRequestNotSent===true||proof.confirmedRateLimitRejection===true;
  assert.match(result,deferred?/automatique programmée/:/contrôle nécessaire/);
  assert.equal(o.erp_live.transientRecovery.writeQuotaWait===true,deferred);
  assert.equal(retryDecision(o,error.message,old),false);
  assert.equal(retryDecision(o,error.message,old,Date.now()+46000),deferred);
 }
});

 test('only explicit whole-request rate-limit rejection releases customer creation',async()=>{
 for(const confirmed of [true,false,undefined]){
  const o=order({phase:'creating_customer'});
  const error={httpStatus:429,confirmedRateLimitRejection:confirmed};
  o.erp_live.customerCreationAttempt=customerCreationFailed(customerCreationStarted(o),error);
  await recordTransientFailure({query:async()=>({rows:[]})},o,'Erplain HTTP 429',error);
  assert.equal(canRetryCustomerCreation(o,'V3:o'),confirmed===true);
 }
});

test('legacy waiting incident without lastError is retried only within the bounded protected cycle',()=>{
 const message='Incident temporaire Erplain : rapprochement et reprise automatique en attente (0/3)';
 const o=order({phase:'bc_created',bc:{id:'12',status:'active'}});
 assert.equal(retryDecision(o,message,old),true);
 for(const attempts of [3,4,-1])assert.equal(retryDecision({...o,erp_live:{...o.erp_live,transientRecovery:{attempts}}},message,old),false);
 for(const block of [{suspension:{active:true}},{archived:true},{partial_mode:true},{resolution_pending_resume:true},{tracking_status:'shipped'}])assert.equal(retryDecision({...o,...block},message,old),false);
 assert.equal(retryDecision(o,'Incident temporaire Erplain persistant après 3 reprises : contrôle nécessaire',old),false);
});

 test('connection pool timeout permits bounded reconciliation of an existing draft',()=>{
 const error='timeout exceeded when trying to connect';
 const state={phase:'bc_created',bc:{id:'1956050',status:'unpublished'}};
 assert.equal(transientErpError(error),true);
 assert.equal(retryDecision(order(state),error,old),true);
 assert.equal(retryDecision(order(state),error,new Date().toISOString()),false);
 assert.equal(retryDecision(order({...state,transientRecovery:{attempts:3}}),error,old),false);
 assert.equal(retryDecision(order({...state,phase:'creating_stock'}),error,old),false);
 assert.equal(retryDecision({...order(state),suspension:{active:true}},error,old),false);
 assert.equal(retryDecision(order(state),'BL bloqué — stock insuffisant',old),false);
 });
