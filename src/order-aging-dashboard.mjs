const HOUR=3600000,thresholdHours=48;
const pending=new Set(['pending','make_the_shipment','in_preparation','ready_to_ship']);
const terminal=new Set(['shipped','delivered','completed','cancelled','closed']);
// Keep the first locally observed status transition. Routine refreshes do not
// reset its age; old rows begin with an unknown transition date.
export async function initializeOrderAging(db){
 await db.exec(`CREATE TABLE IF NOT EXISTS order_aging_observations(
 order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,bl_id TEXT NOT NULL,status TEXT NOT NULL,observed_since TIMESTAMPTZ,
 PRIMARY KEY(order_id,bl_id));
 CREATE OR REPLACE FUNCTION nextech_observe_bl_age() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE owner_id text; docs jsonb; doc jsonb; seen text[]:=ARRAY[]::text[];
 BEGIN
 IF TG_TABLE_NAME='orders' THEN
 owner_id:=NEW.id;
 docs:=jsonb_build_array(NEW.erp_live->'bl')
 ||CASE WHEN jsonb_typeof(NEW.erp_live->'documentSource'->'shippingOrders')='array' THEN NEW.erp_live->'documentSource'->'shippingOrders' ELSE '[]'::jsonb END
 ||CASE WHEN jsonb_typeof(NEW.erp_live->'bc'->'shipping_orders'->'data')='array' THEN NEW.erp_live->'bc'->'shipping_orders'->'data' ELSE '[]'::jsonb END;
 ELSE owner_id:=NEW.order_id;docs:=jsonb_build_array(NEW.bl); END IF;
 FOR doc IN SELECT value FROM jsonb_array_elements(docs) LOOP
 IF nullif(doc->>'id','') IS NOT NULL AND nullif(doc->>'status','') IS NOT NULL AND NOT (doc->>'id'=ANY(seen)) THEN
 seen:=array_append(seen,doc->>'id');
 INSERT INTO order_aging_observations(order_id,bl_id,status,observed_since) VALUES(owner_id,doc->>'id',doc->>'status',now())
 ON CONFLICT(order_id,bl_id) DO UPDATE SET status=excluded.status,observed_since=CASE WHEN order_aging_observations.status IS DISTINCT FROM excluded.status THEN now() ELSE order_aging_observations.observed_since END;
 END IF;END LOOP;RETURN NEW;END $$;
 INSERT INTO order_aging_observations(order_id,bl_id,status)
 SELECT DISTINCT ON(owner_id,doc->>'id') owner_id,doc->>'id',doc->>'status' FROM (
 SELECT orders.id owner_id,doc,ordinal+100 priority FROM orders CROSS JOIN LATERAL jsonb_array_elements(
 jsonb_build_array(erp_live->'bl')||CASE WHEN jsonb_typeof(erp_live->'documentSource'->'shippingOrders')='array' THEN erp_live->'documentSource'->'shippingOrders' ELSE '[]'::jsonb END
 ||CASE WHEN jsonb_typeof(erp_live->'bc'->'shipping_orders'->'data')='array' THEN erp_live->'bc'->'shipping_orders'->'data' ELSE '[]'::jsonb END) WITH ORDINALITY AS d(doc,ordinal)
 UNION ALL SELECT order_id,bl,0 FROM partial_deliveries WHERE status<>'cancelled') initial
 WHERE nullif(doc->>'id','') IS NOT NULL AND nullif(doc->>'status','') IS NOT NULL ORDER BY owner_id,doc->>'id',priority ON CONFLICT DO NOTHING;
 DROP TRIGGER IF EXISTS nextech_bl_age_orders ON orders;
 DROP TRIGGER IF EXISTS nextech_bl_age_partials ON partial_deliveries;
 CREATE TRIGGER nextech_bl_age_orders AFTER INSERT OR UPDATE OF erp_live ON orders FOR EACH ROW EXECUTE FUNCTION nextech_observe_bl_age();
 CREATE TRIGGER nextech_bl_age_partials AFTER INSERT OR UPDATE OF bl ON partial_deliveries FOR EACH ROW EXECUTE FUNCTION nextech_observe_bl_age();`);
}
function parisMidnight(year,month,day){
 const value=Date.UTC(year,month-1,day),d=new Date(value);
 if(d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day)return null;
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hour:'2-digit',hourCycle:'h23'}).formatToParts(d);
 return value-Number(parts.find(p=>p.type==='hour').value)*HOUR;
}
export function agingDate(value){
 if(value instanceof Date)return Number.isFinite(+value)?+value:null;
 if(typeof value!=='string'||!value.trim())return null;
 const s=value.trim();let m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
 if(m)return parisMidnight(...m.slice(1).map(Number));
 m=/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
 if(m)return parisMidnight(Number(m[3])+(m[3].length===2?2000:0),Number(m[2]),Number(m[1]));
 if(!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s))return null;
 // Erplain timestamps without an offset use the account's France timezone.
 if(!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)){
  const stamp=s.replace(' ','T'),date=stamp.slice(0,10),base=parisMidnight(...date.split('-').map(Number));
  const time=/T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(stamp);
  if(base===null||!time||Number(time[1])>23||Number(time[2])>59||Number(time[3]||0)>59)return null;
  return base+Number(time[1])*HOUR+Number(time[2])*60000+Number(time[3]||0)*1000;
 }
 const n=Date.parse(s);return Number.isFinite(n)?n:null;
}
const manager=order=>order.erp_live?.bc?.account_representative?.label||order.channel;
function amazon(order){return order.channel==='amazon'||String(order.erp_live?.bc?.account_representative?.id)==='100253'||/^amazon(?:\b|[ ._-])/i.test(manager(order)||'');}
function dateProof(candidates,now){for(const [value,basis,estimated] of candidates){const time=agingDate(value);if(time!==null&&time<=now)return {since:new Date(time).toISOString(),ageHours:Math.floor((now-time)/HOUR),basis,estimated};}return null;}
function documents(o){
 const map=new Map();
 const add=b=>{
  if(!b?.id)return;
  const previous=map.get(String(b.id));
  if(!previous||!terminal.has(previous.status)&&terminal.has(b.status))map.set(String(b.id),b);
 };
 // Erplain's documentary snapshot takes precedence over preparation copies.
 // A terminal observation for the same BL must not become pending again merely
 // because another local copy is stale. Other pending BLs remain independent.
 for(const b of o.erp_live?.documentSource?.shippingOrders||[])add(b);
 for(const b of o.erp_live?.bc?.shipping_orders?.data||[])add(b);
 add(o.erp_live?.bl);
 for(const d of o.partials||[])if(d.status!=='cancelled')add(d.bl);
 return [...map.values()];
}
export function projectOrderAging(orders,{now=Date.now(),minimumHours=thresholdHours}={}){
 const rows=[],unknown={preparation:0,ready:0,amazon:0};
 for(const o of orders){
  if(o.archived||o.simulation||o.erp_live?.bc?.status==='cancelled'||o.label_status==='cancelled'||o.tracking_status==='cancelled')continue;
  const bls=documents(o),active=bls.filter(b=>pending.has(b.status));
  const base={orderId:o.id,reference:o.reference,recipient:o.recipient||'',channel:o.channel,manager:manager(o),bc:o.erp_live?.bc?.label||'',country:o.address?.country||'',blocker:o.issue||'',suspended:o.suspension?.active===true};
  const orderProof=dateProof([[o.source_date,'Date de commande',true],[o.received_at,'Réception dans V3',true]],now);
  for(const b of active){
   const category=b.status==='in_preparation'?'preparation':b.status==='ready_to_ship'?'ready':null;if(!category)continue;
   const observed=(o.observations||[]).find(x=>String(x.bl_id)===String(b.id)&&x.status===b.status);
   const proof=dateProof([[observed?.observed_since,'Statut observé dans V3',false],[b.created_at,'Création du BL · entrée dans le statut inconnue',true],[o.source_date,'Date de commande · entrée dans le statut inconnue',true],[o.received_at,'Réception V3 · entrée dans le statut inconnue',true]],now);
   if(!proof){unknown[category]++;continue;}
   if(proof.ageHours>=minimumHours)rows.push({...base,...proof,id:o.id+':'+b.id+':'+category,bl:b.label||String(b.id),status:b.status,category});
  }
  if(amazon(o)&&!['cancelled','unpublished'].includes(o.erp_live?.bc?.status)){
   const sent=['shipped','in_transit','delivered','delivered_simulated'].includes(o.tracking_status)||bls.length>0&&bls.every(b=>terminal.has(b.status));
   if(!active.length&&sent)continue;
   if(!orderProof){unknown.amazon++;continue;}
   if(orderProof.ageHours>=minimumHours)rows.push({...base,...orderProof,estimated:orderProof.basis==='Réception dans V3',id:o.id+':amazon',bl:active.map(b=>b.label).filter(Boolean).join(', ')||o.erp_live?.bl?.label||'',status:active[0]?.status||'without_bl',category:'amazon'});
  }
 }
 rows.sort((a,b)=>b.ageHours-a.ageHours||a.reference.localeCompare(b.reference)||a.id.localeCompare(b.id));
 const summary=Object.fromEntries(['preparation','ready','amazon'].map(category=>{const list=rows.filter(r=>r.category===category);return [category,{count:new Set(list.map(r=>r.orderId)).size,deliveries:list.length,estimated:list.filter(r=>r.estimated).length,unknownDate:unknown[category]}];}));
 return {checkedAt:new Date(now).toISOString(),thresholdHours:minimumHours,summary,rows};
}
const blFields=expression=>`jsonb_build_object('id',${expression}->>'id','label',${expression}->>'label','status',${expression}->>'status','created_at',${expression}->>'created_at')`;
const blArray=expression=>`(SELECT coalesce(jsonb_agg(${blFields('b')}),'[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${expression})='array' THEN ${expression} ELSE '[]'::jsonb END) b)`;
export const agingOrdersSql=`SELECT orders.id,reference,recipient,channel,source_date,received_at,archived,simulation,label_status,tracking_status,issue,address,suspension,
 jsonb_build_object('bl',${blFields("erp_live->'bl'")},'bc',jsonb_build_object('label',erp_live->'bc'->>'label','status',erp_live->'bc'->>'status','account_representative',erp_live->'bc'->'account_representative','shipping_orders',jsonb_build_object('data',${blArray("erp_live->'bc'->'shipping_orders'->'data'")})),'documentSource',jsonb_build_object('shippingOrders',${blArray("erp_live->'documentSource'->'shippingOrders'")})) AS erp_live,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('status',p.status,'bl',${blFields('p.bl')})),'[]'::jsonb) FROM partial_deliveries p WHERE p.order_id=orders.id) AS partials,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('bl_id',a.bl_id,'status',a.status,'observed_since',a.observed_since)),'[]'::jsonb) FROM order_aging_observations a WHERE a.order_id=orders.id) AS observations
 FROM orders WHERE archived=false AND simulation=false`;
function selectedDays(params){
 const days=Number(params.get('days')??'2');
 if(!Number.isInteger(days)||days<1||days>3650)throw Object.assign(Error('Choisir un nombre entier de jours entre 1 et 3650'),{status:400});
 return days;
}
export function selectOrderAging(snapshot,params,{all=false}={}){
 const thresholdDays=selectedDays(params),hours=thresholdDays*24;
 const category=params.get('category')||'preparation';if(!['preparation','ready','amazon'].includes(category))throw Error('Catégorie du tableau de bord invalide');
 const search=(params.get('search')||'').trim().toLocaleLowerCase('fr-FR').slice(0,200);
 const end=agingDate(snapshot.checkedAt);if(end===null)throw Error('Date de lecture du tableau de bord invalide');
 const cutoff=end-hours*HOUR;
 // A minimum waiting age: two days includes 48 hours and older, never newer.
 // Compare exact timestamps; rounding must not include a document below 48 h.
 const eligible=snapshot.rows.filter(r=>{const time=agingDate(r.since);return time!==null&&time<=cutoff;});
 const summary=Object.fromEntries(['preparation','ready','amazon'].map(key=>{const rows=eligible.filter(r=>r.category===key);return [key,{count:new Set(rows.map(r=>r.countKey||r.orderId)).size,deliveries:rows.length,estimated:rows.filter(r=>r.estimated).length,unknownDate:snapshot.summary[key].unknownDate}];}));
 const filtered=eligible.filter(r=>r.category===category&&(!search||[r.reference,r.bl,r.bc,r.recipient,r.manager].some(v=>String(v).toLocaleLowerCase('fr-FR').includes(search))));
 const pageSize=50,pages=Math.max(1,Math.ceil(filtered.length/pageSize)),page=Math.min(pages,Math.max(1,parseInt(params.get('page')||'1',10)||1));
 return {...snapshot,thresholdDays,thresholdHours:hours,dateFilter:'minimum_age',cutoffAt:new Date(cutoff).toISOString(),periodStart:null,periodEnd:new Date(cutoff).toISOString(),summary,category,total:filtered.length,page,pages,pageSize,rows:all?filtered:filtered.slice((page-1)*pageSize,page*pageSize)};
}
export function orderAgingDashboard(db){let cached,inflight;
 // Cache every eligible age so switching to one day can include younger orders.
 // Apply the selected threshold to all counters before search and pagination.
 return async(params,options)=>{selectedDays(params);if(!cached||Date.now()-cached.at>15000){if(!inflight)inflight=(async()=>{const {rows}=await db.query(agingOrdersSql);cached={at:Date.now(),snapshot:projectOrderAging(rows,{minimumHours:0})};})().finally(()=>{inflight=null;});await inflight;}return selectOrderAging(cached.snapshot,params,options);};
}
export function agingCsv(report){
 const labels={in_preparation:'En préparation',ready_to_ship:'Prêt à livrer',without_bl:'Sans BL'};
 const cell=value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
 const rows=[['Commande','Gestionnaire','BC','BL','Destinataire','Pays','Statut','Ancienneté (heures)','Date de référence UTC','Base du délai','Estimation','Blocage'],...report.rows.map(r=>[r.reference,r.manager,r.bc,r.bl,r.recipient,r.country,labels[r.status]||r.status,r.ageHours,r.since,r.basis,r.estimated?'Oui':'Non',r.blocker])];
 return '\ufeff'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
}
