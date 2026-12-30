(()=>{
 const nav=document.createElement('button');nav.type='button';nav.dataset.view='aging-dashboard';nav.textContent='Commandes en attente · 48 h';document.querySelector('[data-view="orders"]').after(nav);
 addView('aging-dashboard',`<div class="aging-heading"><div><h2>Commandes en attente · 48 h et plus</h2><p>Repérez les commandes en attente et ouvrez leur fiche pour intervenir.</p></div><button type="button" id="aging-refresh">Actualiser</button></div>
 <div class="aging-cards" id="aging-cards" aria-label="Catégories de commandes en attente">
 <button type="button" data-aging-category="preparation" aria-pressed="true"><span>En préparation</span><strong>—</strong><span>48 h et plus</span><small></small></button>
 <button type="button" data-aging-category="ready" aria-pressed="false"><span>Prêtes à livrer</span><strong>—</strong><span>48 h et plus</span><small></small></button>
 <button type="button" data-aging-category="amazon" aria-pressed="false"><span>Amazon non expédiées</span><strong>—</strong><span>Commandes de 48 h et plus</span><small></small></button></div>
 <div class="panel padded"><div class="aging-toolbar"><label>Rechercher<input id="aging-search" type="search" placeholder="Commande, client, BC ou BL…"></label><a id="aging-export" aria-disabled="true">Exporter la sélection en CSV</a></div>
 <p id="aging-updated" role="status" aria-live="polite">Chargement…</p><p id="aging-error" role="alert" hidden></p>
 <details class="aging-method"><summary>Comment le délai est-il calculé ?</summary><p>Le seuil est de 48 heures calendaires. Pour la préparation et les BL prêts à livrer, V3 utilise le premier changement de statut observé dans V3. Lorsque cet historique manque, le délai est estimé à partir de la création du BL, de la date de commande ou de sa réception dans V3 : la base utilisée figure sur chaque ligne. Les dates sans heure sont interprétées à minuit, heure de Paris.</p><p>Amazon regroupe les commandes de plus de 48 heures qui restent à expédier, y compris celles sans BL. Les compteurs affichent des commandes distinctes ; une commande peut figurer dans plusieurs catégories et comporter plusieurs BL. Les commandes archivées, annulées et les simulations sont exclues. Cette vue lit les données enregistrées dans V3 ; le suivi direct des plateformes reste disponible dans les fiches.</p></details>
 <div class="table-wrap"><table><thead><tr><th>Commande / gestionnaire</th><th>Client / pays</th><th>BC / BL</th><th>Statut</th><th>Ancienneté</th><th>Date et base du délai</th><th>À traiter</th></tr></thead><tbody id="aging-rows"><tr><td colspan="7">Chargement…</td></tr></tbody></table></div>
 <div class="aging-pager"><button type="button" id="aging-prev">Précédent</button><span id="aging-count"></span><button type="button" id="aging-next">Suivant</button></div></div>`);
 let category='preparation',page=1,pages=1,sequence=0,timer,searchTimer,controller;
 const labels={in_preparation:'En préparation',ready_to_ship:'Prêt à livrer',without_bl:'Sans BL',pending:'En attente',make_the_shipment:'À expédier'};
 const date=value=>new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris'});
 const age=hours=>Math.floor(hours/24)+' j '+hours%24+' h';
 function stop(){clearTimeout(timer);controller?.abort();sequence++;}
 async function load(){
  clearTimeout(timer);controller?.abort();controller=new AbortController();const token=++sequence;
  $('aging-refresh').disabled=true;$('aging-error').hidden=true;
  const query=new URLSearchParams({category,page:String(page),search:$('aging-search').value});
  try{
   const d=await api('/api/dashboard/aging?'+query,undefined,{signal:controller.signal});if(token!==sequence||currentView!=='aging-dashboard')return;
   page=d.page;pages=d.pages;
   document.querySelectorAll('[data-aging-category]').forEach(button=>{const selected=button.dataset.agingCategory===category,summary=d.summary[button.dataset.agingCategory];button.setAttribute('aria-pressed',String(selected));button.querySelector('strong').textContent=summary.count.toLocaleString('fr-FR');button.querySelector('small').textContent=summary.unknownDate?summary.unknownDate+' dossiers sans date exploitable':'';});
   const stats=d.summary[category];$('aging-updated').textContent='Données V3 · '+date(d.checkedAt)+' (heure de Paris) · '+(stats.estimated?stats.estimated+' ligne(s) avec une ancienneté estimée.':'Dates de référence indiquées ci-dessous.');
   $('aging-rows').innerHTML=d.rows.map(r=>`<tr><td><button type="button" class="link-button" data-aging-order="${esc(r.orderId)}">${esc(r.reference)}</button><small>${esc(r.manager)}</small></td><td>${esc(r.recipient)}<small>${esc(r.country)}</small></td><td>${esc(r.bc||'BC non créé')}<small>${esc(r.bl||'BL non créé')}</small></td><td>${esc(labels[r.status]||r.status)}</td><td><strong class="${r.ageHours>=96?'aging-urgent':''}">${esc(age(r.ageHours))}</strong>${r.estimated?'<small class="aging-estimated">Délai estimé</small>':''}</td><td>${esc(date(r.since))}<small>${esc(r.basis)}</small></td><td>${r.suspended?'<span>Commande suspendue</span><br>':''}${esc(r.blocker||'Consulter la fiche commande')}<br><button type="button" data-aging-order="${esc(r.orderId)}">Ouvrir la commande</button></td></tr>`).join('')||'<tr><td colspan="7">Aucune commande de 48 h et plus pour ces critères.</td></tr>';
   $('aging-rows').querySelectorAll('[data-aging-order]').forEach(button=>button.onclick=()=>orderDetail(button.dataset.agingOrder));
   $('aging-count').textContent=d.total+' ligne(s) · page '+page+' / '+pages;$('aging-prev').disabled=page<=1;$('aging-next').disabled=page>=pages;
   $('aging-export').href='/api/dashboard/aging/export?'+new URLSearchParams({category,search:$('aging-search').value});$('aging-export').setAttribute('aria-disabled','false');
  }catch(e){if(token===sequence&&e.name!=='AbortError'){$('aging-error').hidden=false;$('aging-error').textContent='Actualisation impossible : '+(e.message||e)+'. Les dernières données affichées peuvent être anciennes.';$('aging-export').removeAttribute('href');$('aging-export').setAttribute('aria-disabled','true');}}
  finally{if(token===sequence){$('aging-refresh').disabled=false;if(currentView==='aging-dashboard')timer=setTimeout(()=>{if(document.visibilityState==='visible')load();},60000);}}
 }
 const previous=show;show=async function(view){stop();if(view!=='aging-dashboard')return previous(view);currentView=view;document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!=='view-aging-dashboard');document.querySelectorAll('[data-view]').forEach(el=>el.classList.toggle('active',el.dataset.view===view));$('title').textContent='Commandes en attente · 48 h';await load();};
 nav.onclick=()=>show('aging-dashboard');$('aging-refresh').onclick=load;
 document.querySelectorAll('[data-aging-category]').forEach(button=>button.onclick=()=>{category=button.dataset.agingCategory;page=1;load();});
 $('aging-search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;if(currentView==='aging-dashboard')load();},250);};
 $('aging-prev').onclick=()=>{page--;load();};$('aging-next').onclick=()=>{page++;load();};
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&currentView==='aging-dashboard')load();});
})();
