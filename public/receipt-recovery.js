(() => {
 'use strict';
 const $=id=>document.getElementById(id),states={queued:'Analyse en attente',reading:'Lecture ERPLAIN en cours',ready:'Analyse disponible',applying:'Préparation en cours',finished:'Traitement terminé · vérifier les résultats',failed:'Analyse impossible',eligible:'Admissible',blocked:'Blocage à examiner',documents:'BL existant',selected:'En attente',preparing:'Préparation du BL',label_pending:'Étiquette en cours',complete:'BL et étiquette disponibles',available:'Documents prêts',label_action_required:'Action TEMU requise'};
 let current=null,timer=null,busy=false,user=null,selected=new Set(),previewRequest=null,exportTimer=null,directExport=null,pendingDownload=null,exportRevision=0;
 const date=v=>v?new Date(v).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}):'';
 function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
 function error(e){$('receipt-error').textContent=displayErrorMessage(e);$('receipt-error').hidden=false;}
 async function api(path,body){const r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});if(r.status===401)throw Error('Session expirée : connectez-vous depuis la page V3 puis revenez aux réceptions.');const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'Demande indisponible'),{status:r.status});return j;}
 const exportable=r=>r.work!=='history'&&r.labels?.length&&(r.currentBl?.id||r.bls?.length||r.labels.some(l=>l.url.startsWith('/api/partial/documents/')));
 const directIds=()=>current?.plan?.rows.filter(r=>r.documentsComplete&&exportable(r)).map(r=>r.id).sort()||[];
 const selectable=r=>r.status==='eligible'||r.status==='documents'&&r.canLabel&&!r.labels?.length;
 const analysisTitle=r=>r.state==='ready'&&(r.plan?.coverage?.complete===false||r.analysis_complete==='false')?'Analyse incomplète — lectures à reprendre':states[r.state]||r.state;
 function outcome(r){
  const b=r.outcome;if(!b){$('receipt-outcome').replaceChildren();return;}
  $('receipt-outcome-note').textContent=!b.complete?'Analyse incomplète : cette liste ne couvre pas encore toutes les commandes.':r.state==='applying'?'Traitement en cours : bilan provisoire, actualisé automatiquement.':'Bilan vérifié sur les BL et PDF actuellement disponibles.';
  const groups=[['finalized','Commandes finalisées pendant ce traitement'],['unfinished','Commandes non finalisées'],['existing','Commandes déjà complètes avant le traitement'],['excluded','Commandes annulées, archivées ou déjà expédiées']];
  const blocks=groups.map(([key,title])=>{const section=node('section');section.append(node('h4',title+' : '+b[key].length));const list=node('ul');for(const row of b[key]){const li=node('li');li.append(node('p',row.reference+' · BL '+(row.bl||'absent')+(row.stage?' · '+row.stage:'')));if(row.reason)li.append(node('p',row.reason));if(row.action)li.append(node('p','Action restante : '+row.action));for(const pdf of row.labels){const a=node('a',pdf.name);a.href=pdf.url;a.target='_blank';a.rel='noopener';li.append(a,node('span',' '));}list.append(li);}section.append(list);return section;});$('receipt-outcome').replaceChildren(...blocks);
 }
 function selection(){for(const kind of ['bl','labels'])$('receipt-download-'+kind).disabled=busy||!!pendingDownload||!['admin','manager'].includes(user?.role)||!current?.plan?.rows.some(r=>r.documentsComplete&&exportable(r));$('receipt-select-complete').disabled=busy||!['admin','manager'].includes(user?.role)||![...(current?.outcome?.finalized||[]),...(current?.outcome?.existing||[])].length;document.querySelectorAll('.receipt-temu-action').forEach(b=>b.disabled=busy);const eligible=current?.state==='ready'&&(current.plan?.coverage?.complete||selected.size>0&&[...selected].every(id=>current.plan.rows.some(row=>row.id===id&&row.action==='label')))&&['admin','manager'].includes(user?.role);$('receipt-execute').disabled=!eligible||!current.plan.rows.some(r=>selected.has(r.id)&&selectable(r))||busy;$('receipt-select-all').disabled=!eligible||!current.plan.rows.some(selectable);$('receipt-export-start').disabled=busy||!!pendingDownload||!['admin','manager'].includes(user?.role)||!current?.plan?.rows.some(r=>selected.has(r.id)&&exportable(r));$('receipt-export-select-all').disabled=busy||!['admin','manager'].includes(user?.role)||!current?.plan?.rows.some(exportable);$('receipt-execute').textContent=selected.size?'Traiter '+selected.size+' commande'+(selected.size>1?'s':''):'Préparer les commandes sélectionnées';}
 function render(r){
  const changed=current?.id!==r.id;current=r;if(changed){selected.clear();clearTimeout(exportTimer);exportRevision++;directExport=null;pendingDownload=null;for(const kind of ['bl','labels'])$('receipt-download-'+kind).hidden=false;$('receipt-export-links').replaceChildren();$('receipt-export-status').textContent='';$('receipt-copy-status').textContent='';}if(!changed&&directExport&&directExport.key!==JSON.stringify(directIds())){exportRevision++;clearTimeout(exportTimer);directExport=null;pendingDownload=null;$('receipt-export-links').replaceChildren();$('receipt-export-status').textContent='Le lot a changé : téléchargez le lot actualisé pour inclure toutes les commandes complètes.';for(const kind of ['bl','labels'])$('receipt-download-'+kind).hidden=false;}for(const id of selected)if(!r.plan?.rows.some(row=>row.id===id&&(selectable(row)||exportable(row))))selected.delete(id);$('receipt-message').textContent=r.state==='reading'&&r.progress?.message?r.progress.message:analysisTitle(r);$('receipt-results').hidden=!r.plan;
  if(r.state==='reading'&&Date.now()-Date.parse(r.progress?.startedAt||r.updatedAt)>120000)$('receipt-message').textContent='Attente serveur anormalement longue. Résultat non confirmé ; aucune nouvelle préparation à relancer.';
  $('receipt-resume').hidden=!!r.selection||!['failed','ready'].includes(r.state)||r.state==='ready'&&r.plan?.coverage?.complete!==false;outcome(r);
  $('receipt-direct-note').textContent=r.plan?.rows.some(r=>r.documentsComplete&&exportable(r))?'Un clic prépare le fichier s’il ne l’est pas encore, puis lance le téléchargement.':'Aucune commande avec BL et toutes les étiquettes disponibles pour ce lot.';if(r.error)error(Error(r.error));if(!r.plan){selection();return;}
  $('receipt-title').textContent='Réception '+r.plan.receipts.map(x=>x.label).join(', ');$('receipt-date').textContent='Stock vérifié le '+date(r.plan.checkedAt)+' · '+r.plan.coverage.orders+' commandes indexées · '+(r.plan.coverage.bcs||0)+' BC relus';
  $('receipt-metrics').replaceChildren(...[['matched','Commandes retrouvées'],['eligible','À débloquer'],['blocked','Non finalisées'],['documents','BL et étiquettes complets']].map(([k,t])=>{const e=node('div',undefined,'metric');e.append(node('strong',String(k==='eligible'?r.plan.rows.filter(selectable).length:k==='blocked'?(r.outcome?.unfinished.length??r.plan.rows.filter(row=>row.work==='blocked').length):k==='documents'?(r.outcome?r.outcome.finalized.length+r.outcome.existing.length:r.plan.rows.filter(row=>row.work==='available').length):r.plan.counts[k])),node('span',t));return e;}));
  const ul=node('ul');for(const l of r.plan.received)ul.append(node('li',l.sku+' · '+l.quantity+' unités · '+l.location));$('receipt-products').replaceChildren(ul);
  const canSelect=r.state==='ready'&&r.plan.coverage.complete&&['admin','manager'].includes(user?.role),canExport=['admin','manager'].includes(user?.role),cards=[],blockedCards=[],availableCards=[];let historyCount=0;
  for(const row of r.plan.rows){
   if(row.work==='history'){historyCount++;continue;}
   const card=node('article',undefined,'order'),heading=node('div',undefined,'order-heading'),label=node('label'),check=node('input');check.type='checkbox';check.setAttribute('aria-label','Sélectionner '+row.reference);check.disabled=!(canSelect&&selectable(row)||r.state==='ready'&&canExport&&row.action==='label'||canExport&&exportable(row));check.checked=selected.has(row.id);check.addEventListener('change',()=>{check.checked?selected.add(row.id):selected.delete(row.id);selection();});label.append(check,node('strong',row.reference));const state=row.work==='available'?'available':row.item?.state==='complete'?'blocked':row.item?.state||(row.status==='documents'&&!row.currentBl?.id?'blocked':row.status);heading.append(label,node('span',states[state]||state,'badge '+state));card.append(heading,node('p',row.channel.toUpperCase()+' · BC '+(row.bc||'absent')+(row.currentBl?' · BL '+row.currentBl.label+' ('+row.currentBl.status+')':''),'order-meta'));
   const reason=row.item?.error||row.item?.job?.error||row.reason;if(reason)card.append(node('p',reason,'reason'));
   if(row.labelError)card.append(node('p','TEMU : '+row.labelError,'reason'));
   card.append(node('div',(row.needs||[]).map(l=>l.sku+' × '+l.quantity+' · lieu '+l.locationId+(l.tracked?' · disponible '+l.available+' / réservé au BC '+l.reserved:' · stock non suivi')).join(' ; '),'products'));
   if(row.labels?.length){const links=node('div',undefined,'downloads');for(const pdf of row.labels){const a=node('a',pdf.name);a.href=pdf.url;a.target='_blank';a.rel='noopener';links.append(a);}card.append(links);}else if(state==='label_action_required')card.append(node('p','Ouvrez le parcours TEMU dans V3 pour traiter cette étiquette.','muted'));
   if(row.channel==='temu'&&row.canLabel&&!row.labels?.length&&['admin','manager'].includes(user?.role)){const b=node('button','Obtenir l’étiquette TEMU');b.type='button';b.className='receipt-temu-action';b.disabled=busy;b.addEventListener('click',()=>completeTemu(row));card.append(b);}
   if(row.work==='available'&&!row.item)availableCards.push(card);else if(row.work==='blocked'&&!row.item)blockedCards.push(card);else cards.push(card);
  }
  $('receipt-orders').replaceChildren(...cards);$('receipt-blocked').replaceChildren(...blockedCards);$('receipt-available').replaceChildren(...availableCards);$('receipt-blocked-title').textContent=blockedCards.length+' commande(s) avec blocage à examiner';$('receipt-available-title').textContent=availableCards.length+' commande(s) avec BL et étiquettes complets · inclure dans le lot si nécessaire';$('receipt-history-count').textContent=historyCount?historyCount+' commande(s) déjà expédiée(s), livrée(s) ou annulée(s) exclue(s) du lot.':'';$('receipt-empty').hidden=cards.length!==0;$('receipt-select-all').checked=selected.size>0&&selected.size===r.plan.rows.filter(selectable).length;
  $('receipt-execution-note').textContent=r.plan.coverage.complete?(r.plan.rows.some(selectable)?'Les quantités sont réparties par priorité puis par ancienneté. Les documents existants sont réutilisés.':'Aucune nouvelle préparation automatique proposée. Des blocages ou des étiquettes manquantes peuvent rester ; les documents disponibles sont dans la section ci-dessous.'):'Lecture incomplète : '+r.plan.coverage.errors+' commande(s) non vérifiée(s). Relancez l’analyse avant tout traitement.';
  selection();
 }
 async function load(id){if(busy)return;busy=true;try{$('receipt-error').hidden=true;render(await api('/api/receipts/recovery/status?id='+encodeURIComponent(id)));}catch(e){error(e);}finally{busy=false;selection();clearTimeout(timer);if(current&&['queued','reading','applying'].includes(current.state))timer=setTimeout(()=>load(current.id),2500);}}
 async function history(){const h=await api('/api/receipts/recovery');$('receipt-history').replaceChildren(...h.rows.map(r=>{const b=node('button',r.number+' · '+analysisTitle(r)+' · '+date(r.created_at));b.type='button';b.addEventListener('click',()=>load(r.id));return b;}));if(!h.rows.length)$('receipt-history').append(node('p','Aucune analyse enregistrée.','muted'));}
 $('receipt-form').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;$('receipt-analyze').disabled=true;$('receipt-error').hidden=true;try{const number=$('receipt-number').value.trim();if(previewRequest?.number!==number||previewRequest.completed)previewRequest={number,requestId:crypto.randomUUID()};const r=await api('/api/receipts/recovery/preview',previewRequest);previewRequest.completed=true;current=null;busy=false;await load(r.id);await history();}catch(e){error(e);}finally{busy=false;$('receipt-analyze').disabled=false;selection();}});
 $('receipt-refresh').addEventListener('click',()=>current&&load(current.id));
 $('receipt-resume').addEventListener('click',async()=>{if(busy||!current)return;busy=true;$('receipt-resume').disabled=true;try{await api('/api/receipts/recovery/resume',{id:current.id});busy=false;await load(current.id);await history();}catch(e){error(e);}finally{busy=false;$('receipt-resume').disabled=false;selection();}});
 $('receipt-copy-summary').addEventListener('click',async()=>{try{const links=[...$('receipt-export-links').querySelectorAll('a')].map(a=>a.textContent+' : '+a.href).join('\n');await navigator.clipboard.writeText('Réception '+current.number+'\n'+$('receipt-outcome-note').textContent+'\n'+$('receipt-outcome').innerText+'\n'+links);$('receipt-copy-status').textContent='Bilan copié.';}catch{$('receipt-copy-status').textContent='Copie indisponible : sélectionnez le texte du bilan.';}});
 $('receipt-select-complete').addEventListener('click',()=>{if(busy||!['admin','manager'].includes(user?.role))return;selected=new Set([...(current?.outcome?.finalized||[]),...(current?.outcome?.existing||[])].map(r=>r.id));render(current);});
 $('receipt-select-all').addEventListener('change',()=>{selected=$('receipt-select-all').checked?new Set(current.plan.rows.filter(selectable).map(r=>r.id)):new Set();render(current);});
 $('receipt-execute').addEventListener('click',async()=>{if(busy||!selected.size)return;busy=true;selection();try{await api('/api/receipts/recovery/execute',{id:current.id,ids:[...selected].filter(id=>current.plan.rows.some(r=>r.id===id&&selectable(r)))});busy=false;await load(current.id);await history();}catch(e){error(e);}finally{busy=false;selection();}});
 async function completeTemu(row){
  if(busy)return;busy=true;selection();
  try{const quote=await api('/api/receipts/recovery/temu/quote',{id:current.id,orderId:row.id});
   if(!window.confirm('Acheter l’étiquette TEMU pour '+row.reference+' : '+quote.amount+' '+quote.currency+' ?'))return;
   const result=await api('/api/receipts/recovery/temu/buy',{id:current.id,orderId:row.id,planId:quote.planId,amount:quote.amount,confirmPurchase:true});
   if(result?.status!=='complete')$('receipt-message').textContent='Étiquette demandée à TEMU. Récupération du PDF en cours, sans nouvel achat.';
   busy=false;await load(current.id);
   if(result?.status!=='complete')recoverTemu(row.reference,current.id,0);
  }catch(e){error(e);}finally{busy=false;selection();}
 }
 async function recoverTemu(reference,id,attempt){
  if(current?.id!==id||attempt>=12)return;
  try{const result=await api('/api/temu/recover',{reference});if(result.documents)void window.V3Margins?.refreshOrder(reference);if(result.status==='complete'){await load(id);return;}if(['uncertain','shipment_error','document_unavailable'].includes(result.status)){error(Error(result.error||'Résultat TEMU à vérifier ; aucun nouvel achat relancé.'));return;}setTimeout(()=>recoverTemu(reference,id,attempt+1),5000);}catch(e){error(e);}
 }
 async function exportStatus(id,runId=current?.id,revision=exportRevision){
  try{
   const e=await api('/api/receipts/recovery/warehouse/status?id='+encodeURIComponent(id));if(current?.id!==runId||revision!==exportRevision)return;
   $('receipt-export-status').textContent=e.error?displayErrorMessage(e.error):[e.stage||'Préparation des PDF en attente',...(e.observations||[])].join(' · ');
   const links=[];for(const [kind,ready,text] of [['bl',e.bl_ready,'Télécharger les BL combinés'],['labels',e.labels_ready,'Télécharger les étiquettes combinées']]){
    $('receipt-download-'+kind).hidden=directExport?.id===id&&!!ready;
    if(ready){const a=node('a',text);a.href='/api/receipts/recovery/warehouse/pdf?id='+encodeURIComponent(id)+'&kind='+kind;links.push(a);}
   }
   $('receipt-export-links').replaceChildren(...links);
   if(pendingDownload?.id===id&&pendingDownload.runId===runId){
    const kind=pendingDownload.kind;
    if(kind==='bl'?e.bl_ready:e.labels_ready){pendingDownload=null;const a=node('a');a.href='/api/receipts/recovery/warehouse/pdf?id='+encodeURIComponent(id)+'&kind='+kind;a.download=current.number+'-'+(kind==='bl'?'BL':'etiquettes')+'-combines.pdf';document.body.append(a);a.click();a.remove();}
    else if(!['queued','generating','waiting'].includes(e.state)){pendingDownload=null;error(Error(e.error||'Ce PDF n’est pas encore disponible. Les autres documents restent téléchargeables.'));}
   }
   clearTimeout(exportTimer);if(['queued','generating','waiting'].includes(e.state))exportTimer=setTimeout(()=>exportStatus(id,runId,revision),2500);
  }catch(e){if(current?.id===runId&&revision===exportRevision){pendingDownload=null;error(e);}}finally{selection();}
 }
 async function directDownload(kind){
  if(busy||pendingDownload||!current)return;busy=true;selection();const runId=current.id,revision=++exportRevision;clearTimeout(exportTimer);
  try{
   const ids=directIds();if(!ids.length)throw Error('Aucun lot complet à télécharger.');if(ids.length>100)throw Error('Ce lot dépasse 100 commandes : choisissez plusieurs lots dans les options de documents. Aucune commande n’a été retirée automatiquement.');
   const key=JSON.stringify(ids);let id=directExport?.runId===runId&&directExport.key===key?directExport.id:null;
   if(!id){$('receipt-export-links').replaceChildren();const e=await api('/api/receipts/recovery/warehouse',{id:runId,ids});if(current?.id!==runId||revision!==exportRevision)return;if(key!==JSON.stringify(directIds())){$('receipt-export-status').textContent='Le lot a changé : relancez le téléchargement pour inclure toutes les commandes complètes.';return;}id=e.id;directExport={runId,key,id};}
   pendingDownload={runId,id,kind};await exportStatus(id,runId,revision);
  }catch(e){error(e);}finally{busy=false;selection();}
 }
 for(const kind of ['bl','labels'])$('receipt-download-'+kind).addEventListener('click',()=>directDownload(kind));
 $('receipt-export-select-all').addEventListener('click',()=>{selected=new Set(current.plan.rows.filter(exportable).map(r=>r.id));render(current);});
 $('receipt-export-start').addEventListener('click',async()=>{if(busy||pendingDownload)return;busy=true;const runId=current.id,revision=++exportRevision;directExport=null;clearTimeout(exportTimer);selection();try{const ids=[...selected].filter(id=>current.plan.rows.some(r=>r.id===id&&exportable(r)));const e=await api('/api/receipts/recovery/warehouse',{id:runId,ids});await exportStatus(e.id,runId,revision);}catch(e){error(e);}finally{busy=false;selection();}});
 api('/api/me').then(async u=>{user=u;await history();}).catch(error);
 window.addEventListener('pagehide',()=>{clearTimeout(timer);clearTimeout(exportTimer);});
})();
