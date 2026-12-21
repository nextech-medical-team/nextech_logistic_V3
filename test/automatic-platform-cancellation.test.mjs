import {manualPlatformCancellation} from '../src/manual-platform-cancellation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {initializeAutomaticPlatformCancellation,automaticPlatformCancellation,cancellationSchedule,automaticCancellationControl} from '../src/automatic-platform-cancellation.mjs';
import {initializePlatformCancellationReports,platformCancellationReports} from '../src/platform-cancellation-reports.mjs';
const initializeControls=db=>db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value JSONB);CREATE TABLE audit(user_email TEXT,action TEXT,detail JSONB)');

test('daily schedule uses Paris and starts at 07:30 in winter and summer',()=>{
 assert.equal(cancellationSchedule(new Date('2026-11-07T06:29:59Z')).due,false);
 assert.deepEqual(cancellationSchedule(new Date('2026-11-07T06:30:00Z')),{day:'2026-11-07',due:true});
 assert.equal(cancellationSchedule(new Date('2026-07-07T05:29:59Z')).due,false);
 assert.deepEqual(cancellationSchedule(new Date('2026-07-07T05:30:00Z')),{day:'2026-07-07',due:true});
});

test('scan completes before applying; restart resumes and finished day does not repeat',async()=>{
 const db=new PGlite();
 try{
  await initializeControls(db);await initializePlatformCancellationReports(db);await initializeAutomaticPlatformCancellation(db);
  let scans=0,applications=0,date=new Date('2026-11-07T06:29:00Z');
  const reports=platformCancellationReports(db,{
   async next(input){scans++;return input.cursor?{done:true}:{done:false,cursor:'a',result:{id:'a',platformCancelled:true}};},
   async apply(){applications++;return {result:{id:'a',applied:true}};}
  });
  const make=()=>automaticPlatformCancellation(db,reports,{now:()=>date});
  let worker=make();await worker.run();assert.equal(scans,0);
  date=new Date('2026-11-07T06:30:00Z');await worker.run();assert.equal(scans,1);assert.equal(applications,0);
  worker=make();await worker.run();assert.equal(scans,2);assert.equal(applications,0);
  await worker.run();assert.equal(applications,1);
  await worker.run();await worker.run();assert.equal(scans,2);assert.equal(applications,1);
  const history=await reports.history();assert.equal(history.rows[0].status,'complete');
  date=new Date('2026-11-08T06:30:00Z');await worker.run();assert.equal(scans,3);
 }finally{await db.close();}
});

test('empty scan completes without application and transient errors are retried',async()=>{
 const db=new PGlite();
 try{
  await initializeControls(db);await initializePlatformCancellationReports(db);await initializeAutomaticPlatformCancellation(db);
  let fail=true;
  const reports=platformCancellationReports(db,{async next(){if(fail){fail=false;throw Error('offline');}return {done:true};},async apply(){assert.fail('empty report');}});
  const worker=automaticPlatformCancellation(db,reports,{now:()=>new Date('2026-11-07T10:00:00Z')});
  await assert.rejects(()=>worker.run(),/offline/);await worker.run();await worker.run();
  assert.equal((await db.query('SELECT phase FROM automatic_platform_cancellation')).rows[0].phase,'complete');
 }finally{await db.close();}
});

test('persisted switch prevents new scans and pauses existing scans and applications across restarts',async()=>{
 const db=new PGlite(),admin={role:'admin',email:'admin@example.test'};
 try{
  await initializeControls(db);await initializePlatformCancellationReports(db);await initializeAutomaticPlatformCancellation(db);
  let scans=0,applications=0;
  const reports=platformCancellationReports(db,{next:async input=>{scans++;return input.cursor?{done:true}:{done:false,cursor:'a',result:{id:'a',platformCancelled:true}};},apply:async()=>{applications++;return {result:{id:'a',applied:true}};}});
  const make=()=>automaticPlatformCancellation(db,reports,{now:()=>new Date('2026-11-10T10:00:00Z')});let worker=make();
  await automaticCancellationControl(db,{enabled:false},admin);await worker.run();
  assert.equal(scans,0);assert.equal((await db.query('SELECT * FROM automatic_platform_cancellation')).rows.length,0);
  await automaticCancellationControl(db,{enabled:true},admin);await worker.run();assert.equal(scans,1);
  await automaticCancellationControl(db,{enabled:false},admin);worker=make();await worker.run();assert.equal(scans,1);
  assert.deepEqual(await automaticCancellationControl(db,undefined,{role:'operator'}),{enabled:false,canManage:false});
  await automaticCancellationControl(db,{enabled:true},admin);await worker.run();assert.equal(scans,2);
  await automaticCancellationControl(db,{enabled:false},admin);await worker.run();assert.equal(applications,0);
  await automaticCancellationControl(db,{enabled:true},admin);await worker.run();assert.equal(applications,1);
  assert.equal((await db.query('SELECT * FROM automatic_platform_cancellation')).rows.length,1);
  assert.equal((await db.query("SELECT * FROM audit WHERE action='order.automatic_platform_cancellation_control'")).rows.length,6);
 }finally{await db.close();}
});

test('switch is rechecked after awaited report reads before launching the next scan',async()=>{
 let enabled=true,scans=0;
 const db={query:async sql=>({rows:sql.includes('FROM settings')?[{value:{'platform-cancellation':enabled}}]:[{day:'2026-11-10',phase:'checking',report_id:'r',cursor:'a'}]})};
 const worker=automaticPlatformCancellation(db,{read:async()=>{enabled=false;return {scan_complete:false};},next:async()=>{scans++;throw Error('Must not launch');}});
 await worker.run();assert.equal(scans,0);
});

test('automatic switch rejects unauthorized writes and invalid values before database access',async()=>{
 const db={query:async()=>assert.fail('No database access')};
 for(const role of ['operator','manager','viewer'])await assert.rejects(()=>automaticCancellationControl(db,{enabled:false},{role}),/administrateurs|Droits/);
 for(const input of [null,{},[],{enabled:'false'},{enabled:false,other:true}])await assert.rejects(()=>automaticCancellationControl(db,input,{role:'admin'}),/invalide/);
 await assert.rejects(()=>automaticCancellationControl(db,undefined,{role:'viewer'}),/Droits/);
});

test('archived row is retained for review while the next row and day complete',async()=>{
 const db=new PGlite();
 try{
  await initializeControls(db);await initializePlatformCancellationReports(db);await initializeAutomaticPlatformCancellation(db);
  let audit=0,applied=[];
  const missing=manualPlatformCancellation({async query(sql){
   if(sql.startsWith('SELECT * FROM orders'))return {rows:[]};
   assert.match(sql,/INSERT INTO audit/);audit++;return {rows:[]};
  }},'unused',{}, {shopify:{async cancel(){assert.fail('no provider call');}},connect:async()=>assert.fail('no provider call')});
  const reports=platformCancellationReports(db,{
   async next(){assert.fail('seeded scan is complete');},
   async apply(input,user){applied.push(input.id);return input.id==='a'?missing.apply(input,user):{result:{id:input.id,applied:true}};}
  });
  await db.query("INSERT INTO platform_cancellation_reports(id,owner,scope,scan_complete) VALUES('r','test','{}',true)");
  for(const id of ['a','b'])await db.query('INSERT INTO platform_cancellation_report_rows(report_id,order_id,checked) VALUES($1,$2,$3)',['r',id,JSON.stringify({id,platformCancelled:true})]);
  await db.query("INSERT INTO automatic_platform_cancellation(day,report_id,phase) VALUES('2026-11-07','r','applying')");
  const worker=automaticPlatformCancellation(db,reports,{now:()=>new Date('2026-11-07T09:00:00Z')});
  await worker.run();await worker.run();await worker.run();await worker.run();
  assert.deepEqual(applied,['a','b']);assert.equal(audit,1);
  const report=await reports.read('r');
  assert.equal(report.results[0].status,'review');assert.equal(report.results[0].applied,false);
  assert.equal(report.results[0].platformCancelled,true);assert.equal(report.results[1].applied,true);
  assert.equal((await db.query('SELECT phase FROM automatic_platform_cancellation')).rows[0].phase,'complete');
 }finally{await db.close();}
});

test('confirmed TEMU observations are sent to the guarded application before the daily scan',async()=>{
 const db=new PGlite();
 try{
  await initializeControls(db);await initializeAutomaticPlatformCancellation(db);
  await db.exec("CREATE TABLE orders(id text PRIMARY KEY,channel text,archived boolean,reference text,label_status text,erp_live jsonb,suspension jsonb,source_payload jsonb)");
  const observation={source:'temu_direct',status:3,reference:'PO-069-1',observedAt:'2026-12-21T05:00:00Z'};
  await db.query("INSERT INTO orders VALUES('a','temu',false,'PO-069-1','pending',null,null,$1),('other','shopify',false,'PO-069-1','pending',null,null,$1)",[JSON.stringify({platformCancellationObservation:observation})]);
  let date=new Date('2026-12-21T06:00:00Z'),calls=0;
  const make=()=>automaticPlatformCancellation(db,{next:async()=>assert.fail('Too early for the daily scan')},{now:()=>date,applyObservedTemu:async(input,user)=>{
   assert.deepEqual(input,{id:'a',channels:['temu']});assert.equal(user.role,'operator');calls++;
  }});
  await make().run();assert.equal(calls,1);
  date=new Date('2026-12-21T06:01:00Z');await make().run();assert.equal(calls,1);
  await automaticCancellationControl(db,{enabled:false},{role:'admin',email:'admin@example.test'});
  await db.exec("UPDATE orders SET source_payload=source_payload-'automaticTemuCancellationAttemptAt'");
  await make().run();assert.equal(calls,1);
 }finally{await db.close();}
});
