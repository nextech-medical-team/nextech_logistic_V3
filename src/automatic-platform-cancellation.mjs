import {taskControls} from './background-controls.mjs';

export async function initializeAutomaticPlatformCancellation(db){
 await db.exec(`CREATE TABLE IF NOT EXISTS automatic_platform_cancellation(
 day TEXT PRIMARY KEY,report_id TEXT,cursor TEXT NOT NULL DEFAULT '',
 phase TEXT NOT NULL DEFAULT 'checking',updated_at TIMESTAMPTZ NOT NULL DEFAULT now());`);
}

export function cancellationSchedule(now=new Date(),timeZone='Europe/Paris'){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
 return {day:`${parts.year}-${parts.month}-${parts.day}`,due:Number(parts.hour)*60+Number(parts.minute)>=450};
}

// One persisted step per tick; restarting resumes the report before starting a new day.
export function automaticPlatformCancellation(db,reports,{now=()=>new Date(),timeZone='Europe/Paris',shouldStop=()=>false,applyObservedTemu}={}){
 const user={email:'automatic-platform-cancellation@system',role:'operator'};
 let running=false,nextObservationAt=0;
 const allowed=async()=>!shouldStop()&&(await taskControls(db))['platform-cancellation']&&!shouldStop();
 return {async run(){
  if(running||shouldStop())return;
  running=true;
  try{
   if(!await allowed())return;
   const time=now();
   if(applyObservedTemu&&time.getTime()>=nextObservationAt){
    nextObservationAt=time.getTime()+60_000;
    const retryBefore=new Date(time.getTime()-6*60*60*1000).toISOString();
    const candidate=(await db.query(`WITH candidate AS (
     SELECT id FROM orders
     WHERE channel='temu' AND archived=false
       AND source_payload->'platformCancellationObservation'->>'source'='temu_direct'
       AND source_payload->'platformCancellationObservation'->>'status'='3'
       AND source_payload->'platformCancellationObservation'->>'reference'=reference
       AND coalesce(source_payload->>'automaticTemuCancellationAttemptAt','')<$1
       AND (label_status IS DISTINCT FROM 'cancelled' OR
         (erp_live->'bc'->>'id' IS NOT NULL AND
          suspension->'erplainCancellation'->>'status' IS DISTINCT FROM 'complete'))
     ORDER BY source_payload->'platformCancellationObservation'->>'observedAt',id
     LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE orders o SET source_payload=jsonb_set(o.source_payload,'{automaticTemuCancellationAttemptAt}',to_jsonb($2::text))
    FROM candidate WHERE o.id=candidate.id RETURNING o.id`,[retryBefore,time.toISOString()])).rows[0];
    if(candidate&&await allowed())await applyObservedTemu({id:candidate.id,channels:['temu']},user);
   }
   const schedule=cancellationSchedule(time,timeZone);
   let job=(await db.query("SELECT * FROM automatic_platform_cancellation WHERE phase<>'complete' ORDER BY day LIMIT 1")).rows[0];
   if(!job&&schedule.due){
    await db.query('INSERT INTO automatic_platform_cancellation(day) VALUES($1) ON CONFLICT DO NOTHING',[schedule.day]);
    job=(await db.query("SELECT * FROM automatic_platform_cancellation WHERE day=$1 AND phase<>'complete'",[schedule.day])).rows[0];
   }
   if(!job)return;
   if(job.phase==='checking'){
    // A crash can occur after the report is completed but before the cursor is saved.
    const complete=job.report_id&&(await reports.read(job.report_id)).scan_complete;
    if(!await allowed())return;
    const response=complete?{done:true,reportId:job.report_id}:await reports.next({reportId:job.report_id||undefined,cursor:job.cursor||undefined,channels:['temu','shopify']},user);
    await db.query('UPDATE automatic_platform_cancellation SET report_id=$2,cursor=$3,phase=$4,updated_at=now() WHERE day=$1',[job.day,response.reportId,response.done?'':response.cursor,response.done?'applying':'checking']);
    return;
   }
   const row=(await db.query(`SELECT order_id FROM platform_cancellation_report_rows
    WHERE report_id=$1 AND checked->>'platformCancelled'='true' AND applied IS NULL ORDER BY order_id LIMIT 1`,[job.report_id])).rows[0];
   if(!await allowed())return;
   if(row){await reports.apply({reportId:job.report_id,id:row.order_id},user);return;}
   await reports.finish({reportId:job.report_id,issues:[]});
   await db.query("UPDATE platform_cancellation_reports SET status='complete',updated_at=now() WHERE id=$1",[job.report_id]);
   await db.query("UPDATE automatic_platform_cancellation SET phase='complete',updated_at=now() WHERE day=$1",[job.day]);
  }finally{running=false;}
 }};
}
export async function automaticCancellationControl(db,input,user){
 if(!['admin','manager','operator'].includes(user?.role))throw Object.assign(Error('Droits insuffisants'),{status:403});
 if(input!==undefined){
  if(user.role!=='admin')throw Object.assign(Error('Réservé aux administrateurs'),{status:403});
  if(!input||typeof input.enabled!=='boolean'||Object.keys(input).some(key=>key!=='enabled'))throw Error('Activation automatique invalide');
 }
 const tasks=await taskControls(db,input===undefined?undefined:{'platform-cancellation':input.enabled});
 if(input!==undefined)await db.query('INSERT INTO audit(user_email,action,detail) VALUES($1,$2,$3)',[user.email,'order.automatic_platform_cancellation_control',JSON.stringify({enabled:tasks['platform-cancellation']})]);
 return {enabled:tasks['platform-cancellation'],canManage:user.role==='admin'};
}
