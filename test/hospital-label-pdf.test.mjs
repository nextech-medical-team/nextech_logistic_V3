import test from 'node:test';import assert from 'node:assert/strict';import {PDFDocument,PDFRawStream,decodePDFRawStream} from 'pdf-lib';import {hospitalRecipientPdf} from '../src/hospital-label-pdf.mjs';
test('red hospital recipient preserves page dimensions and the original carrier barcode drawing',async()=>{
 const doc=await PDFDocument.create();const page=doc.addPage([283.465,425.197]);page.drawRectangle({x:30,y:40,width:150,height:55});const original=Buffer.from(await doc.save());
 assert.deepEqual(await hospitalRecipientPdf(original,{recipient:'Jean',address:{city:'Nantes'}},'gls'),original);
 for(const recipient of ['CH MONTLUCON','CHU DE NANTES','CHI Caux Vallée de Seine','CH STRASBOURG']){
  const result=await hospitalRecipientPdf(original,{recipient},'gls_pharma',2,3);const pdf=await PDFDocument.load(result);assert.equal(pdf.getPageCount(),1);assert.equal(pdf.getPage(0).getWidth(),283.465);assert.equal(pdf.getPage(0).getHeight(),425.197);
  const streams=pdf.context.enumerateIndirectObjects().map(([,o])=>o).filter(o=>o instanceof PDFRawStream).map(o=>{try{return Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')}catch{return ''}}).join(' ');
  assert.match(streams,/0\.8 0 0 rg/);assert.match(streams,/30 40/);assert.match(streams,/150/);
 }
 assert.deepEqual(await hospitalRecipientPdf(original,{recipient:'CH NANTES'},'temu'),original);
});
