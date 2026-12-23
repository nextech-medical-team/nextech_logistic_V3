import {dailyTrackingWindow} from './tracking-sync-schedule.mjs';
import {randomUUID} from 'node:crypto';
import {trackingSyncClients} from './tracking-sync-clients.mjs';
import {loadTrackingTargets,trackingSyncStore} from './tracking-sync-store.mjs';
import {saveTrackingObservation,trackingOverview,trackingHistory} from './tracking-sync-history.mjs';
import {synchronizeTracking} from './tracking-sync.mjs';
import {aggregateParcels} from './status-policy.mjs';
import {loadTrackingExport,trackingWorkbook} from './tracking-sync-export.mjs';

function selectedTrackingOrders(ids){
 if(!Array.isArray(ids)||!ids.length||ids.length>5||ids.some(id=>typeof id!=='string'||!id.trim()||id.length>100))throw Error('Sélection de commandes invalide : cochez de 1 à 5 commandes maximum pour ce test.');
 return [...new Set(ids)];
}

export function trackingSyncService(db,directory,{env=process.env,shouldStop=()=>false,clients,now=()=>new Date()}={}){
 let running=false,nextAutomaticCheck=0;
 const defaultClients=clients?null:trackingSyncClients(directory);
 clients??=()=>defaultClients;
 const store=trackingSyncStore(db);
 async function capabilities(){
  const controls=(await db.query("SELECT value FROM settings WHERE key='background_tasks'")).rows[0]?.value||{};
  const canApply=env.ERPLAIN_LIVE_WRITES==='1'&&env.MIGRATION_PREPARATION!=='1'&&(controls.lifecycle===false||controls['automatic-tracking-status']===true);
  const workerAvailable=controls['tracking-sync']!==false&&(await db.query(`SELECT 1 FROM worker_health WHERE role IN ('all','worker') AND heartbeat>now()-interval '30 seconds' AND coalesce((state->>'stopping')::boolean,false)=false AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(state->'tasks','[]'::jsonb)) task WHERE task->>'name'='tracking-sync' AND coalesce(task->>'enabled','true')<>'false') LIMIT 1`)).rows.length>0;
  return {canApply,workerAvailable,reason:canApply?'Les statuts des BL seront synchronisés dans Erplain.':'Les suivis seront actualisés dans V3. La mise à jour Erplain n’est pas activée.'};
 }
 async function enqueue(input,user){
  if(!input||!['preview','apply'].includes(input.mode))throw Error('Mode de synchronisation invalide');
  const ids=selectedTrackingOrders(input.ids);
  const options=await capabilities();
  if(!options.workerAvailable)throw Error('Le service de synchronisation est arrêté ou indisponible. Contactez un administrateur.');
  if(input.mode==='apply'&&!options.canApply)throw Error('La mise à jour Erplain n’est pas activée. Relancez une actualisation V3 uniquement.');
  const id=randomUUID();
  const inserted=await db.query(`INSERT INTO tracking_sync_runs(id,requested_by,mode,order_ids) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *`,[id,user.email,input.mode,JSON.stringify(ids)]);
  if(inserted.rows.length)return {run:inserted.rows[0],existing:false};
  return {run:(await db.query("SELECT * FROM tracking_sync_runs WHERE status IN ('queued','running') ORDER BY created_at LIMIT 1")).rows[0],existing:true};
 }
 async function enqueueAutomatic(){
  if(Date.now()<nextAutomaticCheck)return;
  nextAutomaticCheck=Date.now()+60000;
  const controls=(await db.query("SELECT value FROM settings WHERE key='background_tasks'")).rows[0]?.value||{};
  if(controls['automatic-tracking-status']!==true||controls['tracking-sync']===false||!(await capabilities()).canApply)return;
  const schedule=(await db.query("SELECT value FROM settings WHERE key='automatic_tracking_schedule'")).rows[0]?.value;
  const window=schedule?.mode==='daily'?dailyTrackingWindow(now(),schedule.hour===22?22:7):null;
  if(window&&(!window.due||(schedule.startsAt&&Date.parse(window.cutoff)<Date.parse(schedule.startsAt))))return;
  // A daily run covers orders present at the scheduled cutoff and visits each once, even after restart.
  const since=window?.cutoff||new Date(now().getTime()-3600000).toISOString();
  const ids=(await db.query(`SELECT o.id FROM orders o
   WHERE NOT o.archived AND coalesce(o.suspension->>'active','false')<>'true'
   AND NOT (o.suspension ? 'erplainCancellation')
   AND o.erp_live->'bc'->>'id' ~ '^[0-9]+$'
   AND ((NOT o.partial_mode AND o.erp_live->'bl'->>'id' ~ '^[0-9]+$'
     AND coalesce(o.erp_live->'bl'->>'status','') NOT IN ('delivered','cancelled','unpublished'))
    OR (o.partial_mode AND EXISTS(SELECT 1 FROM partial_deliveries p WHERE p.order_id=o.id AND p.environment='production' AND p.status='ready' AND p.bl->>'id' ~ '^[0-9]+$' AND coalesce(p.bl->>'status','') NOT IN ('delivered','cancelled','unpublished'))))
   AND ($2::timestamptz IS NULL OR o.received_at<=$2::timestamptz)
   AND NOT EXISTS(SELECT 1 FROM tracking_sync_observations h WHERE h.order_id=o.id AND h.created_at>=$1::timestamptz)
   AND (EXISTS(SELECT 1 FROM carrier_jobs c WHERE c.order_id=o.id AND c.environment='production' AND c.status='ready')
    OR EXISTS(SELECT 1 FROM partial_deliveries p WHERE p.order_id=o.id AND p.environment='production' AND p.status='ready')
    OR EXISTS(SELECT 1 FROM temu_label_jobs t WHERE t.reference=o.reference AND t.status='complete'))
   ORDER BY (SELECT max(h.created_at) FROM tracking_sync_observations h WHERE h.order_id=o.id) NULLS FIRST,o.id LIMIT 5`,[since,window?.cutoff||null])).rows.map(r=>r.id);
  if(ids.length)await db.query(`INSERT INTO tracking_sync_runs(id,requested_by,mode,order_ids) VALUES($1,'system:automatic-tracking','apply',$2) ON CONFLICT DO NOTHING`,[randomUUID(),JSON.stringify(ids)]);
 }
 async function run(){
  if(running||shouldStop())return;running=true;
  let job;
  try{
   await enqueueAutomatic();
   job=(await db.query(`UPDATE tracking_sync_runs SET status='running',started_at=now() WHERE status='queued' AND id=(SELECT id FROM tracking_sync_runs WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`)).rows[0];
   if(!job)return;
   if(job.mode==='apply'&&!(await capabilities()).canApply)throw Error('Configuration Erplain modifiée : synchronisation interrompue');
   const wanted=new Set(selectedTrackingOrders(job.order_ids));
   const targets=[];
   for(const id of wanted)targets.push(...await loadTrackingTargets(db,id));
   await db.query('UPDATE tracking_sync_runs SET total=$2 WHERE id=$1',[job.id,targets.length]);
   const report=await synchronizeTracking({targets,...clients(),store,apply:job.mode==='apply',shouldStop,onRow:async(row,target)=>{
    if(row.events?.length&&!target.issue){
     try{
      await store.assertCurrent(target);
      const aggregate=aggregateParcels(row.tracking,row.events);
      if(!target.partialId&&aggregate.complete&&['shipped','delivered','not_shipped','exception'].includes(aggregate.status)){
       await db.query(`UPDATE orders SET tracking_status=$2 WHERE id=$1 AND NOT archived AND coalesce(suspension->>'active','false')<>'true' AND NOT (suspension ? 'erplainCancellation') AND tracking_status IS DISTINCT FROM $2 AND coalesce(tracking_status,'')<>'delivered' AND NOT (coalesce(tracking_status,'') IN ('shipped','in_transit') AND $2='not_shipped')`,[target.orderId,aggregate.status]);
      }
     }catch(e){row.localError=String(e.message).slice(0,400);}
    }
    await saveTrackingObservation(db,row,target,job.id);
   }});
   await db.query('UPDATE tracking_sync_runs SET status=$2,counts=$3,finished_at=now() WHERE id=$1',[job.id,shouldStop()?'interrupted':'complete',JSON.stringify(report.counts)]);
  }catch(e){if(job)await db.query("UPDATE tracking_sync_runs SET status='failed',error=$2,finished_at=now() WHERE id=$1",[job.id,String(e.message).slice(0,500)]);else throw e;}
  finally{running=false;}
 }
 return {enqueue,run,capabilities,get running(){return running;},
  async overview(options){return {...await trackingOverview(db,options),...await capabilities()};},
  async exportExcel(options){return trackingWorkbook(await loadTrackingExport(db,options));},
  history:(key,options)=>trackingHistory(db,key,options)};
}

export async function trackingSyncRoutes({p,url,req,res,service,user,body,json,permitted}){
 if(!p.startsWith('/api/tracking-sync'))return false;
 permitted(user,['admin','manager','operator','accounting','viewer']);
 if(p==='/api/tracking-sync/export.xlsx'&&req.method==='GET'){
  const bytes=await service.exportExcel({search:url.searchParams.get('search')||'',runId:url.searchParams.get('run')||null});
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition','attachment; filename="suivi-statuts-v3.xlsx"');
  res.setHeader('Cache-Control','no-store');res.end(bytes);return true;
 }
 if(p==='/api/tracking-sync'&&req.method==='GET'){
  json(res,200,await service.overview({page:url.searchParams.get('page')||1,search:url.searchParams.get('search')||'',runId:url.searchParams.get('run')||null}));return true;
 }
 if(p==='/api/tracking-sync/history'&&req.method==='GET'){
  json(res,200,await service.history(url.searchParams.get('key'),{before:url.searchParams.get('before')}));return true;
 }
 if(p==='/api/tracking-sync'&&req.method==='POST'){
  permitted(user,['admin','manager','operator']);json(res,202,await service.enqueue(await body(req),user));return true;
 }
 return false;
}
