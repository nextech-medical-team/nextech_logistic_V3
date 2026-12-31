(()=>{
 const nav=document.createElement('button');nav.type='button';nav.dataset.view='aging-dashboard';nav.textContent='Commandes non expédiées';document.querySelector('[data-view="orders"]').after(nav);
 addView('aging-dashboard',`<div class="aging-heading"><div><h2 id="aging-title">Commandes non expédiées depuis 48 h</h2><p>Repérez les BL en attente dans Erplain et ouvrez les documents pour intervenir.</p></div><button type="button" id="aging-refresh">Actualiser</button></div>
 <form id="aging-filter" class="aging-filter"><label for="aging-days">En attente depuis au moins</label><input id="aging-days" name="days" type="number" min="1" max="3650" step="1" inputmode="numeric" value="2" required aria-describedby="aging-days-hint"><span id="aging-days-unit">jours</span><small id="aging-days-hint">Au moins 48 h d’ancienneté. Les commandes de moins de 48 h sont exclues des trois catégories.</small></form>
 <div class="aging-cards" id="aging-cards" aria-label="Catégories de commandes en attente">
 <button type="button" data-aging-category="preparation" aria-pressed="true"><span>BL en préparation</span><strong>—</strong><span data-aging-threshold>2 jours et plus · 48 h minimum</span><small></small></button>
 <button type="button" data-aging-category="ready" aria-pressed="false"><span>BL prêts à livrer</span><strong>—</strong><span data-aging-threshold>2 jours et plus · 48 h minimum</span><small></small></button>
 <button type="button" data-aging-category="amazon" aria-pressed="false"><span>Amazon non expédiées</span><strong>—</strong><span data-aging-threshold>2 jours et plus · 48 h minimum</span><span>Commandes à partir du 01/10/2026</span><small></small></button></div>
 <div class="panel padded"><div class="aging-toolbar"><label>Rechercher<input id="aging-search" type="search" placeholder="Commande, client, BC ou BL…"></label><a id="aging-export" aria-disabled="true">Exporter la sélection en CSV</a></div>
 <p id="aging-updated" role="status" aria-live="polite">Chargement…</p><p id="aging-error" role="alert" hidden></p>
 <details class="aging-method"><summary>Comment le délai est-il calculé ?</summary><p>Les BL en préparation et prêts à livrer sont lus directement dans Erplain, sur toutes les pages, même sans fiche V3. Le seuil choisi correspond à une ancienneté minimale : 2 jours = 48 h et plus, 3 jours = 72 h et plus. Les documents plus récents que ce seuil sont exclus, y compris des compteurs et de l’export. L’ancienneté correspond à l’âge du BL depuis sa création dans Erplain. Une simple lecture ne remet jamais son ancienneté à zéro.</p><p>Les deux premiers compteurs comptent les BL. Amazon compte les BC Amazon restant à expédier dans Erplain, datés du 1er octobre 2026 ou après, y compris ceux sans BL ; le seuil utilise la date de commande Erplain. Une même commande peut figurer dans plusieurs catégories.</p><p>La date affichée correspond à la dernière lecture complète d’Erplain. Les résultats sont conservés au maximum une minute avant nouvelle lecture. Une lecture en échec conserve les derniers résultats avec une alerte ; elle n’affiche pas un faux zéro.</p></details>
 <div class="table-wrap"><table><thead><tr><th>Commande / gestionnaire</th><th>Client / pays</th><th>BC / BL</th><th>Statut</th><th>Ancienneté</th><th>Date et base du délai</th><th>À traiter</th></tr></thead><tbody id="aging-rows"><tr><td colspan="7">Chargement…</td></tr></tbody></table></div>
 <div class="aging-pager"><button type="button" id="aging-prev">Précédent</button><span id="aging-count"></span><button type="button" id="aging-next">Suivant</button></div></div>`);
 let category='preparation',days=2,page=1,pages=1,sequence=0,timer,searchTimer,daysTimer,controller;
 const labels={in_preparation:'En préparation',ready_to_ship:'Prêt à livrer',without_bl:'Sans BL',pending:'En attente',make_the_shipment:'À expédier'};
 const date=value=>new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris'});
 const age=hours=>Math.floor(hours/24)+' j '+hours%24+' h';
 function stop(){clearTimeout(timer);clearTimeout(daysTimer);controller?.abort();sequence++;}
 async function load(){
  clearTimeout(timer);controller?.abort();controller=new AbortController();const token=++sequence;
  $('aging-refresh').disabled=true;$('aging-error').hidden=true;
  const query=new URLSearchParams({category,days:String(days),page:String(page),search:$('aging-search').value});
  try{
   const d=await api('/api/dashboard/aging?'+query,undefined,{signal:controller.signal});if(token!==sequence||currentView!=='aging-dashboard')return;
   page=d.page;pages=d.pages;
   const threshold=d.thresholdDays+' '+(d.thresholdDays===1?'jour':'jours')+' et plus';
   $('aging-days-unit').textContent=d.thresholdDays===1?'jour':'jours';
   $('aging-days-hint').textContent='Au moins '+d.thresholdHours+' h d’ancienneté. Les commandes de moins de '+d.thresholdHours+' h sont exclues des trois catégories.';
   $('aging-title').textContent='Commandes non expédiées depuis '+d.thresholdHours+' h';$('title').textContent=$('aging-title').textContent;
   document.querySelectorAll('[data-aging-threshold]').forEach(el=>el.textContent=threshold+' · '+d.thresholdHours+' h minimum');
   document.querySelectorAll('[data-aging-category]').forEach(button=>{const selected=button.dataset.agingCategory===category,summary=d.summary[button.dataset.agingCategory];button.setAttribute('aria-pressed',String(selected));button.querySelector('strong').textContent=summary.count.toLocaleString('fr-FR');button.querySelector('small').textContent=summary.unknownDate?summary.unknownDate+' dossiers sans date exploitable':'';});
   const stats=d.summary[category];$('aging-updated').textContent=(d.source==='erplain'?'Statuts Erplain · ':'Données V3 · ')+date(d.checkedAt)+' (heure de Paris) · '+(stats.estimated?stats.estimated+' ligne(s) avec une ancienneté estimée.':'Dates de référence indiquées ci-dessous.')+(d.sourceTotals?' · '+d.sourceTotals.bls+' BL parcourus dans Erplain.':'');
   $('aging-rows').innerHTML=d.rows.map(r=>`<tr><td>${r.orderId?`<button type="button" class="link-button" data-aging-order="${esc(r.orderId)}">${esc(r.reference)}</button>`:`<strong>${esc(r.reference)}</strong>`}<small>${esc(r.manager)}</small></td><td>${esc(r.recipient)}<small>${esc(r.country)}</small></td><td>${esc(r.bc||'BC non créé')}<small>${esc(r.bl||'BL non créé')}</small></td><td>${esc(labels[r.status]||r.status)}</td><td><strong class="${r.ageHours>=96?'aging-urgent':''}">${esc(age(r.ageHours))}</strong>${r.estimated?'<small class="aging-estimated">Délai estimé</small>':''}</td><td>${esc(date(r.since))}<small>${esc(r.basis)}</small></td><td>${r.suspended?'<span>Commande suspendue</span><br>':''}${esc(r.blocker||(r.orderId?'Consulter la fiche commande':'Fiche V3 non rattachée'))}<br>${r.orderId?`<button type="button" data-aging-order="${esc(r.orderId)}">Ouvrir la commande</button>`:''}${r.erplainUrl?` <a href="${esc(r.erplainUrl)}" target="_blank" rel="noopener">Ouvrir dans Erplain ↗</a>`:''}</td></tr>`).join('')||'<tr><td colspan="7">Aucune commande en attente depuis '+esc(threshold)+' pour ces critères.</td></tr>';
   $('aging-rows').querySelectorAll('[data-aging-order]').forEach(button=>button.onclick=()=>orderDetail(button.dataset.agingOrder));
   $('aging-count').textContent=d.total+' ligne(s) · page '+page+' / '+pages;$('aging-prev').disabled=page<=1;$('aging-next').disabled=page>=pages;
   $('aging-export').href='/api/dashboard/aging/export?'+new URLSearchParams({category,days:String(days),search:$('aging-search').value});$('aging-export').setAttribute('aria-disabled','false');if(d.stale){$('aging-error').hidden=false;$('aging-error').textContent=(d.warning||'Actualisation Erplain impossible')+'. Dernière lecture complète : '+date(d.checkedAt)+'.';$('aging-export').removeAttribute('href');$('aging-export').setAttribute('aria-disabled','true');}
  }catch(e){if(token===sequence&&e.name!=='AbortError'){$('aging-error').hidden=false;$('aging-error').textContent='Actualisation impossible : '+(e.message||e)+'. Les dernières données affichées peuvent être anciennes.';$('aging-export').removeAttribute('href');$('aging-export').setAttribute('aria-disabled','true');}}
  finally{if(token===sequence){$('aging-refresh').disabled=false;if(currentView==='aging-dashboard')timer=setTimeout(()=>{if(document.visibilityState==='visible')load();},60000);}}
 }
 const previous=show;show=async function(view){stop();if(view!=='aging-dashboard')return previous(view);currentView=view;document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!=='view-aging-dashboard');document.querySelectorAll('[data-view]').forEach(el=>el.classList.toggle('active',el.dataset.view===view));$('title').textContent='Commandes non expédiées';await load();};
 nav.onclick=()=>show('aging-dashboard');$('aging-refresh').onclick=load;
 function applyDays(){clearTimeout(daysTimer);const input=$('aging-days');if(!input.checkValidity())return;const next=Number(input.value);if(days===next)return;days=next;page=1;if(currentView==='aging-dashboard')load();}
 $('aging-days').oninput=()=>{clearTimeout(daysTimer);daysTimer=setTimeout(applyDays,350);};$('aging-days').onchange=applyDays;
 $('aging-filter').onsubmit=e=>{e.preventDefault();applyDays();};
 document.querySelectorAll('[data-aging-category]').forEach(button=>button.onclick=()=>{category=button.dataset.agingCategory;page=1;load();});
 $('aging-search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;if(currentView==='aging-dashboard')load();},250);};
 $('aging-prev').onclick=()=>{page--;load();};$('aging-next').onclick=()=>{page++;load();};
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&currentView==='aging-dashboard')load();});
})();
