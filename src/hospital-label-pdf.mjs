import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {hospitalAttention} from './amazon-delivery-policy.mjs';
import {parcelRecipient} from './label-text.mjs';
// The original carrier document stays stored unchanged. Only the known recipient
// name field in the downloaded GLS layout is restyled; barcode areas are untouched.
export async function hospitalRecipientPdf(bytes,order,carrier,index=1,total=1){
 if(!hospitalAttention(order)||!String(carrier).startsWith('gls'))return Buffer.from(bytes);
 const pdf=await PDFDocument.load(bytes),font=await pdf.embedFont(StandardFonts.HelveticaBold);
 for(const p of pdf.getPages()){
  const {width,height}=p.getSize();if(Math.abs(width-283.465)>1||Math.abs(height-425.197)>1)continue;
  const text=parcelRecipient(order,index,total,35),x=5.7,y=height-157.2;
  if(!text)continue;
  p.drawRectangle({x,y:y-1,width:258,height:15,color:rgb(1,1,1)});
  p.drawCircle({x:x+3,y:y+6,size:2.5,color:rgb(0.8,0,0)});
  p.drawText(text,{x:x+10,y:y+2,size:Math.min(10,248/Math.max(1,font.widthOfTextAtSize(text,1))),font,color:rgb(0.8,0,0)});
 }
 return Buffer.from(await pdf.save());
}
