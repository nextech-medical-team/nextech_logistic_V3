Object.assign(labels,{erplain:'Erplain LIVE',live_created:'BC et BL vérifiés dans LIVE',live_review:'Erplain LIVE à contrôler'});
function multi(id){const el=$(id);el.multiple=true;el.size=3;el.title='Plusieurs choix possibles (Ctrl + clic). Aucun choix = tous.';for(const o of [...el.options])if(!o.value)o.remove();el.selectedIndex=-1;}
for(const id of ['channel','status'])multi(id);
// Account-manager filters use the real BC representative; Erplain is the import source.
const amazonOption=$('channel').querySelector('option[value="amazon"]');if(amazonOption){amazonOption.textContent='Amazon · Tous';for(const [value,label] of [['amazon_business','Amazon Business'],['amazon_standard','Amazon Standard'],['amazon_prime','Amazon Prime'],['amazon_priority','Amazon Priority']])amazonOption.before(new Option(label,value));}
const filters=document.querySelector('#view-orders .filters');
filters.insertAdjacentHTML('beforeend',`<label>Transporteurs<select multiple size="3" id="carrier">${['gofo','gls','gls_pharma','gls_shop','temu'].map(c=>`<option value="${c}">${c}</option>`).join('')}</select></label><label>Pays<select multiple size="3" id="country">${['FR','BE','DE','ES','IT','CH','GB','NL','PT','AT','LU','IE','PL','SE','DK','FI','CZ','SK','SI','HR','HU','RO','BG','GR','CY','LT','LV','EE'].map(c=>`<option value="${c}">${c}</option>`).join('')}</select></label><label>Suivi<select multiple size="3" id="tracking-filter"><option value="not_shipped">Non expédiée</option><option value="delivered_simulated">Livraison simulée</option></select></label><label>Reçue depuis<input type="date" id="from"></label><label>Jusqu’au<input type="date" id="to"></label><button id="clear-filters">Effacer les filtres</button>`);
$('from').closest('label').insertAdjacentHTML('beforebegin',`<label>Période<select id="orders-period"><option value="recent">30 jours et commandes ouvertes</option><option value="all">Tout l’historique</option></select></label>`);
const resetFilters=()=>{for(const id of ['channel','status','carrier','country','tracking-filter'])$(id).selectedIndex=-1;for(const id of ['search','from','to'])$(id).value='';$('orders-period').value='recent';page=1;selected.clear();};
$('clear-filters').onclick=()=>{resetFilters();compactFilters.forEach(x=>x.sync());show('orders');};
for(const id of ['carrier','country','tracking-filter','from','to','orders-period'])$(id).onchange=()=>{page=1;selected.clear();show('orders');};
const sortKeys=['','reference','date','bc','bl','recipient','products','','carrier','label','tracking'];
document.querySelectorAll('#view-orders thead th').forEach((th,i)=>{if(!sortKeys[i])return;const text=th.textContent;th.innerHTML=`<button class="sort-button" aria-label="Trier par ${esc(text)}">${esc(text)} ↕</button>`;th.firstElementChild.onclick=()=>{orderDirection=orderSort===sortKeys[i]&&orderDirection==='asc'?'desc':'asc';orderSort=sortKeys[i];page=1;show('orders');};});
document.querySelectorAll('.metrics article').forEach((el,i)=>{el.tabIndex=0;el.setAttribute('role','button');const action=()=>{resetFilters();const states=[[],['blocked','waiting_catalog'],['sandbox_ready'],[]][i];for(const opt of $('status').options)opt.selected=states.includes(opt.value);if(i===3)$('tracking-filter').value='delivered_simulated';show('orders');};el.onclick=action;el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();action();}};});
nav.querySelector('[data-view="orders"]').onclick=()=>{resetFilters();show('orders');};
nav.querySelectorAll('[data-channel]').forEach(el=>el.onclick=()=>{resetFilters();$('channel').value=el.dataset.channel;show('orders');});
const excelBar=document.createElement('div');excelBar.className='batch';excelBar.innerHTML='<button id="mapping-import" class="primary">Importer un mapping Excel</button><a href="/api/mappings/export">Exporter tous les mappings Excel</a><small>Colonnes : Gestionnaire, SKU Gestionnaire, SKU Erplain, Quantité Gestionnaire, Quantité Erplain, Notes.</small>';$('view-mappings').querySelector('.panel').prepend(excelBar);
$('mapping-import').onclick=()=>{$('import-kind').value='mapping';show('imports');};
const erpButton=document.createElement('button');erpButton.id='erp-create';erpButton.textContent='Créer BC puis BL dans Erplain LIVE';batch.append(erpButton);
erpButton.onclick=async()=>{try{const r=await api('/api/erplain/live/queue',{ids:[...selected]});flash(`${r.queued} commandes ajoutées à la file Erplain LIVE. Suivi dans « BC / BL LIVE ».`);}catch(e){flash(e,true);}};
const selectionBeforeErp=selection;selection=()=>{selectionBeforeErp();erpButton.disabled=!selected.size||!['admin','manager'].includes(user?.role);};
for(const [id,title] of [['stocks','Stocks Erplain'],['routing','Règles transporteurs'],['erp-live','BC / BL LIVE'],['temu-shipping','Préparation TEMU']]){const b=document.createElement('button');b.dataset.view=id;b.textContent=title;nav.insertBefore(b,nav.querySelector('[data-view="coverage"]'));b.onclick=()=>show(id);}
addView('stocks',`<div class="panel padded"><h2>Stocks Erplain NEXTECH · lecture seule</h2><p>Quantités en stock et disponibles issues de l’API. Ce cache est informatif et ne bloque pas les étiquettes. Les stocks du compte Erplain LIVE sont distincts.</p><div class="filters"><input id="stock-search" placeholder="SKU ou produit"><button id="stock-reload">Actualiser la liste</button><button id="stock-sync" class="primary">Récupérer les stocks par API</button></div><p id="stock-state"></p><div class="table-wrap"><table><thead><tr><th>SKU</th><th>Produit</th><th>En stock</th><th>Disponible</th><th>Actif</th><th>Dernière lecture</th></tr></thead><tbody id="stock-rows"></tbody></table></div><div class="pagination"><button id="stock-prev">Précédent</button><span id="stock-count"></span><button id="stock-next">Suivant</button></div></div>`);
let stockPage=1,stockPages=1;
async function stocksView(){const r=await api('/api/stocks?'+new URLSearchParams({page:stockPage,search:$('stock-search').value}));stockPages=r.pages;$('stock-state').textContent=r.sync.running?`Lecture en cours : ${r.sync.done} / ${r.sync.total}`:r.sync.error||'Cache local disponible. Aucune écriture dans Erplain NEXTECH.';$('stock-sync').disabled=r.sync.running||!['admin','manager'].includes(user.role);$('stock-count').textContent=`${r.total} références · ${r.page} / ${r.pages}`;$('stock-rows').innerHTML=r.rows.map(x=>`<tr>${[x.sku,x.label,x.on_hand??'Non fourni',x.available??'Non fourni',x.active?'Oui':'Non',new Date(x.updated_at).toLocaleString('fr-FR')].map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('');}
$('stock-reload').onclick=()=>stocksView().catch(e=>flash(e,true));$('stock-sync').onclick=async()=>{try{await api('/api/stocks/sync',{});await stocksView();}catch(e){flash(e,true);}};$('stock-search').oninput=()=>{stockPage=1;stocksView().catch(e=>flash(e,true));};$('stock-prev').onclick=()=>{stockPage=Math.max(1,stockPage-1);stocksView();};$('stock-next').onclick=()=>{stockPage=Math.min(stockPages,stockPage+1);stocksView();};
addView('routing',`<div class="panel padded"><h2>Choix des transporteurs</h2><p>Les règles s’appliquent aux prochaines préparations d’étiquettes. Les étiquettes déjà demandées sont conservées. Hors France : GLS international. Amazon : les départements exclus de GOFO basculent vers GLS. Les refus explicites de destination GOFO conservent leur bascule GLS.</p><form id="routing-form"><label>Poids maximal d’un colis GLS (kg)<input id="routing-max" type="number" min="0.1" max="30" step="0.1" required></label><div class="table-wrap"><table><thead><tr><th>Gestionnaire de compte</th><th>Règle</th><th>Seuil kg</th><th>≤ seuil</th><th>&gt; seuil</th><th>Fixe</th><th></th></tr></thead><tbody id="routing-rows"></tbody></table></div><button type="button" id="routing-add">Ajouter une règle</button><button class="primary">Enregistrer les règles</button></form><p>TEMU via achat marketplace : 0,25 kg et 10 × 8 × 0,5 cm. Le choix « TEMU » conserve ce circuit distinct.</p></div>`);
function routingRow(r={channel:'',type:'fixed',fixed:'gls'}){const tr=document.createElement('tr');const choices=(name,value)=>`<select name="${name}">${['gls','gls_pharma','gls_shop','gofo','temu'].map(v=>`<option value="${v}" ${v===value?'selected':''}>${v}</option>`).join('')}</select>`;tr.innerHTML=`<td><input name="channel" value="${esc(r.channel)}" required></td><td><select name="type"><option value="fixed" ${r.type==='fixed'?'selected':''}>Fixe</option><option value="threshold" ${r.type==='threshold'?'selected':''}>Seuil de poids</option></select></td><td><input name="threshold" type="number" min="0.01" step="0.01" value="${r.threshold||3}"></td><td>${choices('below',r.below)}</td><td>${choices('above',r.above)}</td><td>${choices('fixed',r.fixed)}</td><td><button type="button">Supprimer</button></td>`;tr.querySelector('button').onclick=()=>tr.remove();$('routing-rows').append(tr);}
async function routingView(){const c=await api('/api/routing');$('routing-max').value=c.maxParcelKg;$('routing-int-flex').checked=c.international?.flexDelivery!==false;$('routing-int-incoterm').value=c.international?.incoterm||'';$('routing-rows').replaceChildren();c.rules.forEach(routingRow);if(typeof renderAmazonDeliverySettings==='function')renderAmazonDeliverySettings(c);$('routing-form').querySelectorAll('input,select,textarea,button').forEach(e=>e.disabled=!['admin','manager'].includes(user.role));}
$('routing-add').onclick=()=>routingRow();$('routing-form').onsubmit=async e=>{e.preventDefault();try{const rules=[...$('routing-rows').children].map(tr=>Object.fromEntries([...tr.querySelectorAll('[name]')].map(el=>[el.name,el.value])));await api('/api/routing',{...(typeof readAmazonDeliverySettings==='function'?readAmazonDeliverySettings():{}),shopifyServices:readShopifyServices(),maxParcelKg:Number($('routing-max').value),international:{product:'PARCEL',flexDelivery:$('routing-int-flex').checked,incoterm:$('routing-int-incoterm').value},rules});flash('Règles enregistrées pour les prochaines préparations.');}catch(e){flash(e,true);}};
addView('erp-live','<div class="panel padded"><h2>BC et BL · Erplain LIVE uniquement</h2><p>Chaque commande conserve ses identifiants BC et BL. Une réponse incertaine demande un contrôle avant reprise. Aucun document n’est envoyé aux clients.</p><button id="erp-reload">Actualiser</button><table><thead><tr><th>Commande</th><th>État</th><th>BC LIVE</th><th>BL LIVE</th><th>Message</th></tr></thead><tbody id="erp-rows"></tbody></table></div>');
async function erpView(){const r=await api('/api/erplain/live/jobs');$('erp-rows').innerHTML=r.rows.map(x=>`<tr>${[x.reference,x.status,x.erp_live.bc?.label||'—',x.erp_live.bl?.label||'—',(x.error?displayErrorMessage(x.error):'')||''].map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('');}$('erp-reload').onclick=()=>erpView().catch(e=>flash(e,true));
addView('temu-shipping',`<div class="panel padded"><h2>Préparation des étiquettes TEMU</h2><p>Accès API attendus. La collecte internationale, les services proposés et les tarifs seront lus pour chaque boutique/pays.</p><div class="form-grid"><label>Pays<select><option>Tous les pays connectés</option></select></label><label>Date de collecte<input type="date"></label><label>Poids par colis (kg)<input value="0,25" readonly></label><label>Dimensions (cm)<input value="10 × 8 × 0,5" readonly></label></div><table><thead><tr><th>Commande</th><th>Pays / boutique</th><th>Échéance</th><th>Colis</th><th>Services disponibles</th><th>Tarif</th><th>Étiquette</th></tr></thead><tbody><tr><td colspan="7">La préparation connectée sera testée à réception des accès. Aucun tarif ni achat fictif n’est affiché.</td></tr></tbody></table><button disabled>Consulter les services et tarifs TEMU</button><button disabled>Acheter et récupérer les étiquettes</button><p>L’achat TEMU est une écriture payante en production. Il reste désactivé dans cet environnement en lecture seule.</p></div>`);
const showBeforeReview=show;show=async function(view){if(['stocks','routing','erp-live','temu-shipping'].includes(view)){currentView=view;document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!=='view-'+view);$('title').textContent={stocks:'Stocks Erplain',routing:'Règles transporteurs','erp-live':'BC / BL LIVE','temu-shipping':'Préparation TEMU'}[view];try{if(view==='stocks')await stocksView();if(view==='routing')await routingView();if(view==='erp-live')await erpView();}catch(e){flash(e,true);}return;}return showBeforeReview(view);};
setInterval(()=>{if(user&&!document.hidden){if(currentView==='stocks')stocksView().catch(()=>{});if(currentView==='erp-live')erpView().catch(()=>{});}},5000);

const auditBox=document.createElement('div');auditBox.className='panel padded';auditBox.innerHTML='<h2>Audit des sources de l’ancienne plateforme</h2><p id="parity-summary"></p><p>Cette comparaison recense les sections et les routes. Elle ne valide pas automatiquement chaque condition métier. Les fonctions encore absentes restent indiquées ci-dessus.</p><details><summary>Voir les fichiers d’écrans et routes inventoriés</summary><div id="parity-files"></div></details><h3>Pourquoi Commandes et Expéditions sont séparées</h3><p>Commandes regroupe la demande commerciale : origine, destinataire, lignes, correspondances SKU et liens BC/BL. Expéditions regroupe les colis : transporteur, étiquettes, numéros de suivi et événements de livraison. Une commande peut nécessiter plusieurs colis ou plusieurs expéditions. Un écran unique est possible avec les expéditions détaillées sous chaque commande, tout en conservant ces deux objets distincts dans les données. Les sections restent séparées pour votre validation.</p>';$('view-coverage').append(auditBox);
fetch('/parity-audit.json').then(r=>r.json()).then(r=>{$('parity-summary').textContent=r.screens.length+' fichiers d’écrans et '+r.routes.length+' déclarations de routes relevés dans l’archive, sans la modifier.';$('parity-files').innerHTML='<h3>Écrans</h3>'+r.screens.map(x=>'<p>'+esc(x.file)+'</p>').join('')+'<h3>Routes</h3><table><thead><tr><th>Méthode</th><th>Route / expression</th><th>Source</th></tr></thead><tbody>'+r.routes.map(x=>'<tr><td>'+esc(x.method)+'</td><td>'+esc(x.routeExpression)+'</td><td>'+esc(x.file)+':'+x.line+'</td></tr>').join('')+'</tbody></table>';}).catch(()=>{});

for(const [value,text] of [['failed','Erreur transporteur'],['review','À vérifier'],['creating','Création en cours'],['awaiting_pdf','PDF attendu']])$('status').add(new Option(text,value));
multi('shipment-carrier');const sf=$('shipment-carrier').parentElement;sf.insertAdjacentHTML('beforeend','<label>État<select id="shipment-status" multiple size="3"><option value="pending">En attente</option><option value="creating">Création en cours</option><option value="awaiting_pdf">PDF attendu</option><option value="ready">Étiquette disponible</option><option value="failed">Erreur</option><option value="review">À contrôler</option></select></label>');
for(const id of ['shipment-carrier','shipment-search'])$(id)[id==='shipment-search'?'oninput':'onchange']=()=>{shipmentPage=1;shipments().catch(e=>flash(e,true));};
$('shipment-status').onchange=()=>{shipmentPage=1;shipments().catch(e=>flash(e,true));};
const sp=document.createElement('div');sp.className='pagination';sp.innerHTML='<button id="ship-prev">Précédent</button><button id="ship-next">Suivant</button>';$('view-shipments').querySelector('.panel').append(sp);$('ship-prev').onclick=()=>{shipmentPage=Math.max(1,shipmentPage-1);shipments();};$('ship-next').onclick=()=>{shipmentPage=Math.min(shipmentPages,shipmentPage+1);shipments();};
const shipSorts=['reference','date','recipient','city','carrier','status','','tracking','weight',''];document.querySelectorAll('#view-shipments thead th').forEach((th,i)=>{if(!shipSorts[i])return;const title=th.textContent;th.innerHTML='<button class="sort-button">'+esc(title)+' ↕</button>';th.firstElementChild.onclick=()=>{shipmentDirection=shipmentSort===shipSorts[i]&&shipmentDirection==='asc'?'desc':'asc';shipmentSort=shipSorts[i];shipmentPage=1;shipments();};});
nav.querySelectorAll('[data-carrier]').forEach(b=>b.onclick=()=>{shipmentPage=1;$('shipment-search').value='';$('shipment-status').selectedIndex=-1;$('shipment-carrier').value=b.dataset.carrier;show('shipments');});

// Compact, keyboard-accessible checkbox filters; keep the native select as the data model.
Object.assign(labels,{simulated:'Étiquette de test à générer'});
const carrierNames={gls:'GLS domicile · FlexDelivery',gls_pharma:'GLS Pharma',gls_shop:'GLS point relais',gofo:'GOFO',temu:'TEMU'};
for(const id of ['carrier','shipment-carrier'])for(const option of $(id).options){const value=option.value;option.value=value;option.textContent=carrierNames[value]||option.textContent;}
for(const option of $('status').options)if(option.value==='simulated')option.textContent='Étiquette de test à générer';
const compactFilters=[];
function closeOutsideFilters(event){for(const box of document.querySelectorAll('details.compact-filter[open]'))if(!box.contains(event.target))box.open=false;}
for(const eventName of ['pointerdown','mousedown','click'])document.addEventListener(eventName,closeOutsideFilters,true);
document.addEventListener('keydown',event=>{if(event.key==='Escape')for(const box of document.querySelectorAll('details.compact-filter[open]'))box.open=false;},true);

function compactFilter(id,title){const select=$(id);select.hidden=true;const box=document.createElement('details');box.className='compact-filter';box.innerHTML='<summary></summary><div class="filter-options"><input type="search" placeholder="Rechercher…" aria-label="Rechercher dans '+esc(title)+'"><div></div><footer class="filter-actions"><button type="button" data-filter-all>Tout sélectionner</button><button type="button" data-filter-clear>Tout effacer</button></footer></div>';select.after(box);const summary=box.querySelector('summary'),list=box.querySelector('.filter-options div');
 const sync=()=>{const chosen=[...select.selectedOptions];summary.textContent=title+' · '+(chosen.length?chosen.length+' sélection(s)':'Tous');};
 const groups=id==='channel'?{amazon:['amazon_business','amazon_standard','amazon_prime','amazon_priority'],shopify:['shopify_boutique','shopify_relay']}:{};
 const find=value=>[...select.options].find(o=>o.value===value);
 const applySearch=()=>{const q=box.querySelector('input[type=search]').value.toLowerCase();for(const label of list.children){const parent=label.dataset.groupParent||label.dataset.group;const related=parent?[parent,...(groups[parent]||[])].map(v=>find(v)?.textContent||'').join(' '):label.textContent;label.hidden=!related.toLowerCase().includes(q);}};
 const render=()=>{list.replaceChildren();const used=new Set();
 const add=(option,parent,children)=>{if(!option)return;used.add(option.value);const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=option.selected;
 if(children){label.className='manager-filter-parent';label.dataset.group=option.value;const n=children.filter(o=>o.selected).length;check.checked=option.selected||n===children.length;check.indeterminate=!option.selected&&n>0&&n<children.length;}
 if(parent){label.className='manager-filter-child';label.dataset.groupParent=parent;}
 check.onchange=()=>{option.selected=check.checked;if(children)for(const child of children)child.selected=check.checked;if(parent){const p=find(parent);p.selected=groups[parent].every(v=>find(v)?.selected);}select.dispatchEvent(new Event('change'));render();sync();};label.append(check,document.createTextNode(option.textContent));list.append(label);};
 for(const [parent,values] of Object.entries(groups)){const option=find(parent),children=values.map(find).filter(Boolean);if(!option||!children.length)continue;if(option.selected)for(const child of children)child.selected=true;add(option,null,children);for(const child of children)add(child,parent);}
 for(const option of select.options)if(!used.has(option.value))add(option);applySearch();};
 box.addEventListener('toggle',()=>{if(box.open){for(const x of compactFilters)if(x.box!==box)x.box.open=false;render();}});box.querySelector('input[type=search]').oninput=applySearch;box.querySelector('[data-filter-all]').onclick=()=>{for(const option of select.options)option.selected=true;select.dispatchEvent(new Event('change'));render();sync();};box.querySelector('[data-filter-clear]').onclick=()=>{select.selectedIndex=-1;select.dispatchEvent(new Event('change'));render();sync();};select.addEventListener('change',sync);compactFilters.push({box,sync});sync();
}
for(const [id,title] of [['channel','Gestionnaire de compte'],['status','Étiquette'],['carrier','Transporteur'],['country','Pays'],['tracking-filter','Suivi'],['shipment-carrier','Transporteur'],['shipment-status','État']])compactFilter(id,title);
const compactShow=show;show=async function(view){await compactShow(view);if(view==='routing'&&['admin','manager'].includes(user.role))for(const el of $('routing-rows').querySelectorAll('[name=type]'))el.dispatchEvent(new Event('change'));compactFilters.forEach(x=>x.sync());};
const priorRoutingRow=routingRow;routingRow=function(r){priorRoutingRow(r);const tr=$('routing-rows').lastElementChild;for(const sel of tr.querySelectorAll('select'))for(const opt of sel.options)if(carrierNames[opt.value])opt.textContent=carrierNames[opt.value];const type=tr.querySelector('[name=type]');const refresh=()=>{for(const name of ['threshold','below','above','fixed']){const el=tr.querySelector('[name='+name+']');el.closest('td').style.opacity=(type.value==='fixed'?name!=='fixed':name==='fixed')?'.35':'1';el.disabled=type.value==='fixed'?name!=='fixed':name==='fixed';}};type.onchange=refresh;refresh();};
$('routing-form').insertAdjacentHTML('beforeend','<p class="hint-box"><strong>Services GLS envoyés à l’API</strong><br>GLS Pharma : produit PHARMA, sans FlexDelivery. Poids déclaré sur chaque étiquette : 0,25 kg ; le poids Erplain détermine le transporteur et le nombre de colis ; le poids produit Erplain reste conservé.<br>GLS domicile : produit PARCEL avec service_flexdelivery activé automatiquement.<br>Les colonnes grisées ne participent pas à la règle sélectionnée.</p>');

const estimatesNav=document.createElement('button');estimatesNav.textContent='Devis Erplain LIVE';estimatesNav.dataset.view='live-estimates';nav.insertBefore(estimatesNav,nav.querySelector('[data-view="coverage"]'));estimatesNav.onclick=()=>show('live-estimates');
addView('live-estimates','<div class="panel padded"><h2>Devis ERPLAIN LIVE</h2><p>ERPLAIN LIVE est connecté en lecture seule. Les écritures et la reprise des documents restent suspendues jusqu’au GO.</p><p id="estimate-count"></p><table><thead><tr><th>Devis source</th><th>Devis LIVE</th><th>Contrôle des lignes et du total</th></tr></thead><tbody id="estimate-rows"></tbody></table></div>');
const estimatesShow=show;show=async function(view){if(view!=='live-estimates')return estimatesShow(view);currentView=view;document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!=='view-'+view);$('title').textContent='Devis Erplain LIVE';try{const r=await api('/api/live-estimates');$('estimate-count').textContent=r.rows.filter(x=>x.verified).length+' / '+r.rows.length+' devis vérifiés';$('estimate-rows').innerHTML=r.rows.map(x=>'<tr><td>'+esc(x.source)+'</td><td>'+esc(x.target||'—')+'</td><td>'+esc(x.verified?'Vérifié':(x.error?displayErrorMessage(x.error):'')||'En attente')+'</td></tr>').join('');}catch(e){flash(e,true);}};


// Negative stocks view is part of the existing workspace bundle.
(()=>{
 const main=document.querySelector('#app main');if(!main||document.getElementById('view-negative-stocks'))return;
 const nav=document.querySelector('#app nav');
 if(nav){
  const navigation=nav.querySelector('[data-view="negative-stocks"]')||document.createElement('button');
  navigation.type='button';navigation.dataset.view='negative-stocks';navigation.textContent='Stocks négatifs';
  navigation.onclick=()=>show('negative-stocks');
  const stocks=nav.querySelector('[data-view="stocks"]');
  if(stocks)stocks.after(navigation);
  else{
   const settings=[...nav.querySelectorAll('.nav-group')].find(group=>group.querySelector('summary')?.textContent==='Paramètres');
   (settings?.querySelector('div')||nav).append(navigation);
  }
 }
 const panel=document.createElement('section');panel.id='view-negative-stocks';panel.className='view panel padded';panel.hidden=true;
 panel.innerHTML='<h2>Stocks négatifs</h2><p>Commandes ERP avec BL contenant des produits dont le stock disponible actuel est négatif, dans l’emplacement ERPLAIN configuré.</p><button type="button" id="negative-stocks-load">Afficher les stocks négatifs</button><p role="status" aria-live="polite"></p><div class="table-wrap"><table hidden><thead><tr><th>BC ERP</th><th aria-sort="descending"><button type="button" id="negative-stock-sort-date" title="Trier par date du BC ERP">Date BC ↓</button></th><th>BL associés</th><th>SKU</th><th>Produit</th><th>Fournisseur</th><th>Quantité commandée</th><th>Disponible actuel</th><th>Physique actuel</th><th>Emplacement</th></tr></thead><tbody></tbody></table></div>';
 const history=document.createElement('section');
 history.innerHTML='<label for="negative-stock-reports" style="display:block;margin-bottom:6px">Rapports récents</label><select id="negative-stock-reports" style="width:420px;max-width:100%;min-height:44px"><option value="">Rapports récents...</option></select><p role="status" aria-live="polite"></p>';
 panel.append(history);
 main.append(panel);
 const button=panel.querySelector('button'),status=panel.querySelector('[role="status"]'),table=panel.querySelector('table'),body=panel.querySelector('tbody');
 const historyStatus=history.querySelector('p'),reportSelect=history.querySelector('select');
 const toolbar=document.createElement('div');toolbar.className='negative-stock-toolbar';
 const action=document.createElement('div');action.className='negative-stock-action';
 const actionLabel=document.createElement('span');actionLabel.textContent='Lecture ERPLAIN';action.append(actionLabel,button);
 toolbar.append(action,history);status.before(toolbar);
 const searchBox=document.createElement('div');searchBox.className='negative-stock-search';
 searchBox.innerHTML='<label for="negative-stock-search">SKU ou nom de produit</label><input id="negative-stock-search" type="search" placeholder="Rechercher un SKU ou un produit…"><small role="status" aria-live="polite"></small>';
 toolbar.prepend(searchBox);
 const searchInput=searchBox.querySelector('input'),searchCount=searchBox.querySelector('small');let displayedRows=null;
 const normalizeSearch=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr-FR');
 const exportButton=document.createElement('button');exportButton.type='button';exportButton.textContent='Exporter Excel';exportButton.disabled=true;
 const exportBar=document.createElement('div');exportBar.className='negative-stock-export';exportBar.append(exportButton);table.parentElement.before(exportBar);
 let exportRows=[];
 exportButton.onclick=async()=>{
  exportButton.disabled=true;
  try{
   const response=await fetch('/api/stocks/negative/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rows:exportRows})});
   if(!response.ok){const error=await response.json();throw Error(error.error||'Export indisponible');}
   const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download='stocks-negatifs-'+new Date().toISOString().slice(0,10)+'.xlsx';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(error){status.textContent='Export Excel indisponible : '+displayErrorMessage(error);}
  finally{exportButton.disabled=displayedRows===null;}
 };
 searchInput.addEventListener('input',()=>{if(displayedRows!==null)renderRows(displayedRows);});

 const verifyButtonLabel='Lancer la vérification';
 button.textContent=verifyButtonLabel;
 function emptyRow(target,text,columns){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=columns;cell.textContent=text;row.append(cell);target.replaceChildren(row);}
 table.hidden=false;emptyRow(body,'Cliquez sur « Lancer la vérification » pour rechercher les commandes ERP avec BL et disponible négatif.',10);
 // Date sorting helpers: missing dates stay last in either direction.
 function negativeStockDate(value){
  if(typeof value!=='string'||!value.trim())return null;
  const stamp=Date.parse(value);return Number.isFinite(stamp)?stamp:null;
 }
 function formatNegativeStockDate(value){const stamp=negativeStockDate(value);return stamp===null?'Non renseigné':new Date(stamp).toLocaleDateString('fr-FR',{timeZone:'UTC'});}
 function compareNegativeStockDates(a,b,direction){
  const left=negativeStockDate(a.bcDate),right=negativeStockDate(b.bcDate);
  if(left===null&&right!==null)return 1;if(right===null&&left!==null)return -1;
  return (left!==null&&right!==null?(left-right)*direction:0)||(a.bcLabel||'').localeCompare(b.bcLabel||'','fr')||a.sku.localeCompare(b.sku,'fr');
 }
 // End date sorting helpers.
 let dateSortDirection=-1;
 const dateSortButton=panel.querySelector('#negative-stock-sort-date');
 dateSortButton.onclick=()=>{
  dateSortDirection*=-1;dateSortButton.textContent='Date BC '+(dateSortDirection===1?'↑':'↓');
  dateSortButton.closest('th').setAttribute('aria-sort',dateSortDirection===1?'ascending':'descending');
  if(displayedRows!==null)renderRows(displayedRows);
 };
 function renderRows(rows){
  displayedRows=rows;
  const query=normalizeSearch(searchInput.value.trim());
  const filtered=rows.filter(row=>normalizeSearch(row.sku).includes(query)||normalizeSearch(row.label).includes(query));
  exportRows=[...filtered].sort((a,b)=>compareNegativeStockDates(a,b,dateSortDirection));exportButton.disabled=false;
  searchCount.textContent=filtered.length+' ligne(s) de commande affichée(s) sur '+rows.length;
  body.replaceChildren();
  for(const row of exportRows){const tr=document.createElement('tr');for(const value of [row.bcLabel||'Non renseigné',formatNegativeStockDate(row.bcDate),row.blLabel||'Aucun BL',row.sku,row.label,row.supplier||'Non renseigné',row.orderQuantity??null,row.available,row.onHand,row.locationLabel||'Non renseigné']){const td=document.createElement('td');td.textContent=value===null?'Non vérifié':typeof value==='number'?value.toLocaleString('fr-FR'):value;tr.append(td);}body.append(tr);}
  table.hidden=false;if(!filtered.length)emptyRow(body,rows.length?'Aucun produit ne correspond à votre recherche.':'Aucune commande ERP contenant un produit à stock disponible négatif.',10);
 }
 async function loadHistory(){
  const selected=reportSelect.value;reportSelect.disabled=true;historyStatus.textContent='';
  try{
   const data=await api('/api/stocks/negative/history');
   reportSelect.replaceChildren(new Option('Rapports récents...',''));
   for(const entry of data.rows){reportSelect.append(new Option(new Date(entry.completed_at).toLocaleString('fr-FR')+' · '+entry.product_count+' ligne(s) de commande · emplacement '+entry.location_id,entry.id));}
   if([...reportSelect.options].some(option=>option.value===selected))reportSelect.value=selected;
   if(!data.rows.length)historyStatus.textContent='Aucun rapport enregistré.';
  }catch(error){historyStatus.textContent=error.message.includes('Route inexistante')?'Les rapports seront disponibles après activation du service.':'Chargement des rapports impossible. Réessayez en actualisant les stocks.';}
  finally{reportSelect.disabled=false;}
 }
 reportSelect.onchange=async()=>{
  const id=reportSelect.value;if(!id||button.disabled)return;
  reportSelect.disabled=true;button.disabled=true;
  try{const saved=await api('/api/stocks/negative/history/detail?'+new URLSearchParams({id}));renderRows(saved.snapshot.rows);status.textContent='Rapport du '+new Date(saved.completed_at).toLocaleString('fr-FR')+' · emplacement '+saved.snapshot.locationId+(saved.snapshot.unverified?' · '+saved.snapshot.unverified+' élément(s) non vérifié(s).':'.');}
  catch(error){status.textContent='Rapport indisponible : '+displayErrorMessage(error);}
  finally{reportSelect.disabled=false;button.disabled=false;}
 };
 // Verify only on explicit request; opening the module reads saved reports only.
 new MutationObserver(()=>{if(!panel.hidden)loadHistory();}).observe(panel,{attributes:true,attributeFilter:['hidden']});
 button.onclick=async()=>{
  if(button.disabled)return;
  displayedRows=null;exportRows=[];exportButton.disabled=true;searchCount.textContent='';
  button.disabled=true;button.textContent='Vérification en cours…';panel.setAttribute('aria-busy','true');table.hidden=false;emptyRow(body,'Lecture des commandes ERP avec BL en cours…',10);loadHistory();
  try{
   let page=1,lastPage=1,locationId=null,unverified=0,runId=null;const rows=[];
   do{
    status.textContent=`Lecture des commandes ERP : page ${page} / ${lastPage}…`;
    const data=await api('/api/stocks/negative/scan',{page,runId},{timeoutMs:60000});
    runId=data.runId;
    if(!Array.isArray(data.rows)||data.page!==page||!Number.isInteger(data.lastPage)||data.lastPage<page)throw Error('Réponse stock incomplète');
    if(locationId!==null&&locationId!==data.locationId)throw Error('Emplacement modifié pendant la lecture. Relancez la recherche.');
    locationId=data.locationId;lastPage=data.lastPage;unverified+=data.unverified;rows.push(...data.rows);page++;
   }while(page<=lastPage);
   renderRows(rows);
   status.textContent=`${new Set(rows.map(row=>row.bcId)).size} BC ERP · ${rows.length} ligne(s) à stock disponible négatif · emplacement ${locationId} · lecture terminée à ${new Date().toLocaleTimeString('fr-FR')}.`+(unverified?` ${unverified} élément(s) non vérifié(s) : résultat potentiellement incomplet.`:'');
   await loadHistory();
  }catch(error){status.textContent=displayErrorMessage(error).includes('Route inexistante')?'Le service de stocks négatifs n’est pas encore actif. Redémarrez le serveur pour charger les stocks et les rapports.':'Lecture interrompue : '+displayErrorMessage(error);emptyRow(body,'Aucun résultat à afficher pour le moment.',10);}
  finally{button.disabled=false;button.textContent=verifyButtonLabel;panel.setAttribute('aria-busy','false');}
 };
})();
