// Check the response before creating a download: an API error is not a PDF.
(()=>{
 function message(text,error=false){
  let box=document.getElementById('temu-download-message');
  if(!box){box=document.createElement('div');box.id='temu-download-message';box.setAttribute('role','alert');box.style.cssText='position:fixed;bottom:20px;left:20px;right:20px;z-index:10000;padding:16px;background:#fff4d8;color:#493400;border:1px solid #b88217;border-radius:8px';document.body.append(box);}
  box.replaceChildren();const content=document.createElement('span');content.textContent=text;box.append(content);
  const close=document.createElement('button');close.type='button';close.textContent='Fermer';close.style.marginLeft='16px';close.onclick=()=>box.remove();box.append(close);box.dataset.error=String(error);
 }
 document.addEventListener('click',async event=>{
  const link=event.target.closest?.('a[href]');if(!link)return;
  const url=new URL(link.href,location.href);if(url.origin!==location.origin||url.pathname!=='/api/temu/pdf')return;
  event.preventDefault();event.stopPropagation();if(link.dataset.pdfLoading)return;
  link.dataset.pdfLoading='true';link.setAttribute('aria-busy','true');
  try{
   const response=await fetch(url.href,{credentials:'same-origin',cache:'no-store'});
   if(!response.ok){let detail;try{detail=(await response.json()).error;}catch{}throw Error(detail||'Le téléchargement a échoué. Réessayez ou reconnectez-vous à V3.');}
   if(!/^application\/pdf\b/i.test(response.headers.get('content-type')||''))throw Error('V3 n’a pas renvoyé de PDF. Reconnectez-vous puis réessayez.');
   const pdf=await response.blob();if(await pdf.slice(0,5).text()!=='%PDF-')throw Error('Le document reçu n’est pas un PDF valide. Aucun fichier téléchargé.');
   const disposition=response.headers.get('content-disposition')||'';
   const filename=(/filename="([^"]+)"/i.exec(disposition)?.[1]||'Etiquette-TEMU.pdf').replace(/[\\/\x00-\x1f]/g,'-');
   const objectUrl=URL.createObjectURL(pdf),download=document.createElement('a');download.href=objectUrl;download.download=filename;document.body.append(download);download.click();download.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),60000);
   const warning=response.headers.get('x-nextech-label-warning');if(warning){let text=warning;try{text=decodeURIComponent(warning);}catch{}message(text);}
  }catch(error){message(error.message,true);}
  finally{delete link.dataset.pdfLoading;link.removeAttribute('aria-busy');}
 },true);
})();
