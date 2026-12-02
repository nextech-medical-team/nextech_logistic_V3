import {PDFDocument} from 'pdf-lib';
import {currentTemuPdf} from './temu-label-pdf.mjs';

export const originalLabelWarning='Étiquette originale du transporteur : les mentions de préparation et le numéro de BL n’ont pas pu être ajoutés. Vérifiez le contenu du colis dans V3.';
const annotationFailure=/^(Article du colis TEMU absent de la commande|Remplacement TEMU : contenu du colis incomplet ou différent de la commande|Référence du pied d’étiquette différente du BL|Articles TEMU du colis groupé à actualiser)/;

// Download recovery only. Preparation, substitutions and SKU editing keep their
// strict checks. Never buy, change a shipment, or rewrite the retained document.
export async function temuPdfDownload(db,bytes,reference,packageSn,{render=currentTemuPdf}={}){
 if(!/^PO-\d+-\d+$/.test(reference||'')||!/^PK-\d+$/.test(packageSn||''))throw Error('Référence ou colis TEMU invalide');
 try{return {pdf:await render(db,bytes,reference,packageSn),original:false};}
 catch(error){
  if(!annotationFailure.test(error.message||''))throw error;
  const job=(await db.query('SELECT result FROM temu_label_jobs WHERE reference=$1',[reference])).rows[0];
  const parcels=(job?.result?.packageInfoResultList||[]).filter(p=>p.packageSn===packageSn);
  if(parcels.length!==1||!parcels[0].trackingNumber||!parcels[0].orderSendInfoList?.some(l=>l.parentOrderSn===reference))throw error;
  const pdf=Buffer.from(bytes);
  if(pdf.subarray(0,5).toString()!=='%PDF-')throw error;
  const doc=await PDFDocument.load(pdf);
  if(!doc.getPageCount()||/NEXTECH/i.test([doc.getSubject(),doc.getTitle(),doc.getProducer()].filter(Boolean).join(' ')))throw error;
  return {pdf,original:true,warning:originalLabelWarning,annotationError:error.message};
 }
}
