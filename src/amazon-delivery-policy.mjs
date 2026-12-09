const clean=value=>String(value??'').trim().toUpperCase();
const departments=new Set([...Array.from({length:95},(_,i)=>String(i+1).padStart(2,'0')).filter(d=>d!=='20'),'2A','2B','971','972','973','974','975','976','977','978','984','986','987','988']);
const amazon48hDepartments=new Set(['35','76','91','10','51','74','77','13','17','22','28','37','38','41','44','56','59','60','62','78','79','89','92','93','94','95']);
export function departmentCode(value){const s=clean(value);return departments.has(s)?s:null;}
export function departmentFromPostal(value,country='FR'){
 if(clean(country)!=='FR')return null;
 const postal=clean(value).replace(/\s/g,'');if(!/^\d{5}$/.test(postal))return null;
 if(postal.startsWith('20'))return Number(postal)<20200?'2A':'2B';
 return departmentCode(/^(97|98)/.test(postal)?postal.slice(0,3):postal.slice(0,2));
}
export function amazonDestination(order){
 const address=order.erp_live?.bl?.shipping_address;
 // A BL address, when present, is authoritative even if it is incomplete.
 return address?{postal:address.postal_code,country:Object.hasOwn(address,'country')?address.country:order.address?.country,source:'bl'}:{postal:order.address?.postal,country:order.address?.country,source:'order'};
}
export function validateAmazonDelivery(config){
 const excluded=config.gofoExcludedDepartments??[];
 if(!Array.isArray(excluded)||excluded.length>110||excluded.some(d=>!departmentCode(d)))throw Error('Départements exclus GOFO invalides : utiliser 01 à 95, 2A/2B ou un département ultramarin reconnu.');
 const origins=config.amazonDeliveryOrigins??{};
 if(!origins||typeof origins!=='object'||Array.isArray(origins))throw Error('Entrepôts de départ Amazon invalides');
 const normalizedOrigins={};for(const carrier of ['gofo','gls']){const postal=clean(origins[carrier]);if(postal&&!/^\d{5}$/.test(postal))throw Error('Code postal de départ '+carrier.toUpperCase()+' : cinq chiffres requis');normalizedOrigins[carrier]=postal;}
 const rules=config.amazonDeliveryRules??[];
 if(!Array.isArray(rules)||rules.length>2200)throw Error('Grille des délais Amazon invalide');
 const seen=new Set(),normalizedRules=rules.map(r=>{
  if(!r||!['gls','gofo'].includes(r.carrier)||!/^\d{5}$/.test(clean(r.originPostal))||!departmentCode(r.department)||!Number.isInteger(Number(r.workDays))||Number(r.workDays)<1||Number(r.workDays)>10)throw Error('Chaque délai exige un transporteur, un départ à cinq chiffres, un département reconnu et 1 à 10 jours ouvrés.');
  const rule={carrier:r.carrier,originPostal:clean(r.originPostal),department:departmentCode(r.department),workDays:Number(r.workDays)},key=JSON.stringify([rule.carrier,rule.originPostal,rule.department]);
  if(seen.has(key))throw Error('Délai dupliqué pour '+rule.carrier.toUpperCase()+' / '+rule.originPostal+' / '+rule.department);seen.add(key);return rule;
 });
 return {gofoExcludedDepartments:[...new Set(excluded.map(departmentCode))].sort(),amazonDeliveryOrigins:normalizedOrigins,amazonDeliveryRules:normalizedRules};
}
export function applyAmazonDepartment(route,{channel,postal,country},config){
 if(channel!=='amazon'||route.carrier!=='gofo')return route;
 const department=departmentFromPostal(postal,country);
 if(!department||!(config.gofoExcludedDepartments||[]).includes(department))return route;
 return {...route,carrier:'gls',parcels:Math.ceil(route.weight/config.maxParcelKg),gofoDepartmentExclusion:{department,postal:String(postal),previousCarrier:'gofo'}};
}
export function amazonDeliveryEstimate(order,config){
 if(order.channel!=='amazon')return null;
 const destination=amazonDestination(order),department=departmentFromPostal(destination.postal,destination.country),carrier=order.carrier;
 const base={carrier,department,postal:destination.postal||'',destinationSource:destination.source,source:'configured_grid',estimated:true};
 if(order.partial_mode)return {...base,state:'partial_deliveries',workDays:null};
 if(!department||!['gls','gofo'].includes(carrier))return {...base,state:'unavailable',workDays:null};
 const originPostal=config.amazonDeliveryOrigins?.[carrier]||'';
 const matches=(config.amazonDeliveryRules||[]).filter(r=>r.carrier===carrier&&r.originPostal===originPostal&&r.department===department);
 if(matches.length!==1)return {...base,originPostal,state:'unconfigured',workDays:null};
 const days=matches[0].workDays;if(!Number.isInteger(days)||days<1||days>10)return {...base,originPostal,state:'unconfigured',workDays:null};
 return {...base,originPostal,state:'configured',workDays:days};
}

export function isAmazonBusiness(order){
 if(order.channel!=='amazon')return false;
 if(order.account_manager==='amazon_business'||order.amazon_business===true)return true;
 return Object.entries(order.source_payload||{}).some(([key,value])=>['isbusinessorder','isb2b','b2b'].includes(key.toLowerCase().replace(/[^a-z0-9]/g,''))&&['true','yes','1','oui'].includes(String(value).trim().toLowerCase()));
}
function isAmazonPrime(order){
 if(order?.channel!=='amazon')return false;
 if(order.account_manager==='amazon_prime'||order.amazon_prime===true)return true;
 return Object.entries(order.source_payload||{}).some(([key,value])=>['isprime','isprimeorder','amazonprime'].includes(key.toLowerCase().replace(/[^a-z0-9]/g,''))&&['true','yes','1','oui'].includes(String(value).trim().toLowerCase()));
}
function isAmazonPriority(order){
 if(order?.account_manager==='amazon_priority'||order?.amazon_priority===true)return true;
 return Object.entries(order?.source_payload||{}).some(([key,value])=>['shipservicelevel','shippingservicelevel'].includes(key.toLowerCase().replace(/[^a-z0-9]/g,''))&&String(value).trim().toLowerCase()==='priority');
}
export function amazonGofo48HourZone(order,config){
 if(order?.channel!=='amazon')return false;
 const destination=amazonDestination(order),department=departmentFromPostal(destination.postal,destination.country);
 if(!department)return false;
 if(amazon48hDepartments.has(department))return true;
 const originPostal=config.amazonDeliveryOrigins?.gofo||'';
 return (config.amazonDeliveryRules||[]).some(rule=>rule.carrier==='gofo'&&rule.originPostal===originPostal&&rule.department===department&&Number(rule.workDays)===2);
}
export function amazonShippingInstruction(order,config){
 if(order?.channel!=='amazon'||!isNewAmazonImport(order)||isAmazonBusiness(order)||isAmazonPriority(order))return null;
 const destination=amazonDestination(order);
 if(!departmentFromPostal(destination.postal,destination.country)||amazonGofo48HourZone(order,config)||!isAmazonPrime(order))return null;
 return {carrier:'gls',message:'Amazon Prime · étiquette GLS avec suivi (GLS uniquement)'};
}
// Display guidance only: this message does not participate in carrier selection.
export function amazonShippingLabelMessage(order,config,{hasExistingLabel=false}={}){
 if(order?.channel!=='amazon'||isAmazonPriority(order))return null;
 const destination=amazonDestination(order),department=departmentFromPostal(destination.postal,destination.country);
 if(department&&!amazon48hDepartments.has(department)&&!isAmazonBusiness(order)&&!isAmazonPrime(order)){
  return 'Amazon Standard · livraison confirmée · self delivery';
 }
 if(hasExistingLabel)return null;
 const instruction=amazonShippingInstruction(order,config);
 if(instruction)return instruction.message;
 if(isNewAmazonImport(order)&&amazonGofo48HourZone(order,config)){
  if(isAmazonPrime(order))return 'Amazon Prime · étiquette YT + suivi';
  if(isAmazonBusiness(order))return 'Amazon Business · étiquette GOFO avec suivi';
 }
 return null;
}
export function applyAmazonOutsideGofo48(route,order,config){
 const instruction=amazonShippingInstruction(order,config);
 if(!instruction)return route;
 return {...route,carrier:instruction.carrier,parcels:instruction.carrier==='gls'?Math.ceil(route.weight/config.maxParcelKg):1,amazonShippingInstruction:instruction.message};
}
export function hospitalAttention(order){
 const names=[order.recipient,order.erp_live?.customer?.label,order.erp_live?.bc?.customer?.label,order.erp_live?.bl?.shipping_address?.label];
 const text=names.filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ');
 const hospital=/\b(CH|CHU|CHI|HUS)\b|CENTRE HOSPITALIER|HOPITAUX UNIVERSITAIRES/.test(text);
 if(!hospital)return null;
 for(const [pattern,label] of [[/\bMONTLUCON\b/,'CH Montluçon'],[/\bNANTES\b/,'CH Nantes'],[/\bCAUX\b.*\bSEINE\b/,'CH Caux Vallée de Seine'],[/\bSTRASBOURG\b|\bHUS\b/,'CH Strasbourg']])if(pattern.test(text))return label;
 return null;
}

export const amazonNewImportCutover='2026-12-04T18:53:56.266Z';
export function isNewAmazonImport(order){return order.channel==='amazon'&&new Date(order.received_at).getTime()>=Date.parse(amazonNewImportCutover);}
