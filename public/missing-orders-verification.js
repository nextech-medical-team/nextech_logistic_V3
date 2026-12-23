(()=>{
 const button=document.createElement('button');button.dataset.view='missing-orders';button.textContent='Commandes manquantes';
 const settings=[...document.querySelectorAll('nav .nav-group')].find(el=>el.querySelector('summary')?.textContent==='Paramètres');
 (settings?.querySelector('div')||document.querySelector('nav')).append(button);
 addView('missing-orders',`<div class="panel padded"><h2>Vérification des commandes manquantes</h2><p>Shopify et toutes les boutiques TEMU configurées · 60 derniers jours, y compris les dernières 24 heures. Aucune commande n’est ajoutée.</p><button id="missing-run" type="button">Actualiser</button><p id="missing-state" role="status" aria-live="polite"></p><p id="missing-errors" role="alert"></p><div class="table-wrap"><table><thead><tr><th>Plateforme</th><th>Boutique</th><th>Commande</th><th>Date de création</th><th>Pays</th><th>Statut de commande (source)</th><th>V3</th></tr></thead><tbody id="missing-rows"></tbody></table></div></div>`);
 const statusNames={UNFULFILLED:'Non traitée',FULFILLED:'Traitée',PARTIALLY_FULFILLED:'Partiellement traitée',IN_PROGRESS:'En cours',ON_HOLD:'En attente',SCHEDULED:'Planifiée',CANCELLED:'Annulée',CANCELED:'Annulée'};
 const temuStatusNames={'1':'En attente','2':'À expédier','3':'Annulée','4':'Expédiée','5':'Reçue','41':'Partiellement expédiée','51':'Partiellement reçue'};
 const regionNames=new Intl.DisplayNames(['fr'],{type:'region'});
 const englishRegions=new Intl.DisplayNames(['en'],{type:'region'});
 const countryCodes=new Map();
 for(let a=65;a<=90;a++)for(let b=65;b<=90;b++){
  const code=String.fromCharCode(a,b),name=englishRegions.of(code);
  if(name!==code){countryCodes.set(name.toLowerCase(),code);countryCodes.set(regionNames.of(code).toLowerCase(),code);}
 }
 function countryName(value){
  const country=String(value||'').trim();
  if(!country||['—','--','__'].includes(country))return 'Pays non communiqué';
  const code=/^[a-z]{2}$/i.test(country)?country.toUpperCase():countryCodes.get(country.toLowerCase());
  return code?regionNames.of(code):country;
 }
 function sourceStatus(row){
  if(row.channel==='shopify')return statusNames[row.status]||row.status||'Non communiqué';
  const status=String(row.status??'');
  return status?(temuStatusNames[status]||'Statut non reconnu')+' (TEMU '+status+')':'Non communiqué';
 }
 function emptyRows(message){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=7;td.className='missing-empty';td.textContent=message;tr.append(td);$('missing-rows').replaceChildren(tr);}
 const filterLabel=document.createElement('label');filterLabel.htmlFor='missing-status';filterLabel.textContent='Statut de commande';
 const statusFilter=document.createElement('select');statusFilter.id='missing-status';filterLabel.append(statusFilter);
 const filterCount=document.createElement('p');filterCount.className='missing-filter-count';filterCount.setAttribute('role','status');filterCount.setAttribute('aria-live','polite');
 const filters=document.createElement('div');filters.className='missing-filters';filters.append(filterLabel,filterCount);
 $('missing-rows').closest('.table-wrap').before(filters);
 let report=null;
 function refreshStatuses(){
  const selected=statusFilter.value;statusFilter.replaceChildren(new Option('Tous les statuts',''));
  for(const status of [...new Set((report?.rows||[]).map(sourceStatus))].sort((a,b)=>a.localeCompare(b,'fr')))statusFilter.add(new Option(status,status));
  if([...statusFilter.options].some(option=>option.value===selected))statusFilter.value=selected;
  statusFilter.disabled=!report?.rows.length;
 }
 function renderReport(){
  if(!report)return;
  const rows=report.rows.filter(row=>!statusFilter.value||sourceStatus(row)===statusFilter.value);
  $('missing-rows').replaceChildren();
  for(const row of rows){const tr=document.createElement('tr');for(const value of [row.channel.toUpperCase(),row.shop,row.reference,new Date(row.date).toLocaleString('fr-FR'),countryName(row.country),sourceStatus(row),'Absente de V3']){const td=document.createElement('td');td.textContent=value;tr.append(td);}$('missing-rows').append(tr);}
  if(!rows.length)emptyRows(report.rows.length?'Aucune commande pour ce statut.':report.done?(report.complete?'Aucune commande manquante sur la période sélectionnée.':'Aucune commande manquante détectée dans les résultats disponibles. La vérification est incomplète.'):'Recherche des commandes manquantes en cours…');
  filterCount.textContent=`${rows.length} commande(s) affichée(s) sur ${report.rows.length} absente(s) de V3`;
 }
 statusFilter.onchange=renderReport;refreshStatuses();
 let running=false;
 async function verify(){
  if(running)return;
  running=true;
  const control=$('missing-run');
  control.disabled=true;
  statusFilter.value='';
  report=null;refreshStatuses();filterCount.textContent='';
  emptyRows('Recherche des commandes manquantes en cours…');
  $('missing-errors').textContent='';
  $('missing-state').textContent='Lecture des API en cours…';
  try{
   let result=await api('/api/missing-orders/verify',{platform:'all',includeRecent:true});
   while(!result.done){
    result=await api('/api/missing-orders/verify',{runId:result.runId});
    report=result;refreshStatuses();renderReport();
    $('missing-errors').textContent=result.errors.map(e=>displayErrorMessage(e)).join(' · ');
    $('missing-state').textContent=`${result.done?(result.complete?'Vérification terminée':'Vérification incomplète'):'Lecture en cours'} · ${result.checked} commandes lues · ${result.rows.length} absentes de V3 · du ${new Date(result.start).toLocaleString('fr-FR')} au ${new Date(result.end).toLocaleString('fr-FR')} (heure locale).`;
   }
  }catch(e){$('missing-errors').textContent='Vérification interrompue : '+displayErrorMessage(e);$('missing-state').textContent='Résultats incomplets. Relancez la vérification.';if(!$('missing-rows').querySelector('tr:not(:has(.missing-empty))'))emptyRows('Lecture interrompue. Relancez la vérification.');}
  finally{running=false;control.disabled=false;}
 }
 $('missing-run').onclick=verify;
 button.addEventListener('click',()=>{show('missing-orders');verify();});
 const view=$('view-missing-orders');
 function onOpen(){
  if(view.hidden)return;
  $('title').textContent='Vérification des commandes';
  verify();
 }
 new MutationObserver(onOpen).observe(view,{attributes:true,attributeFilter:['hidden']});
 onOpen();
})();
