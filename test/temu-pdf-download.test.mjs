import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {temuPdfDownload,originalLabelWarning} from '../src/temu-pdf-download.mjs';
import {temuRoutes} from '../src/temu-routes.mjs';
import {buildLabelDownload} from '../src/label-downloads.mjs';
const reference='PO-069-123',packageSn='PK-456';
const annotationError=()=>Error('Article du colis TEMU absent de la commande');
async function original(){const p=await PDFDocument.create();p.addPage([283,425]);return Buffer.from(await p.save());}
function database(overrides={}){return {async query(sql,args){assert.match(sql,/^SELECT result FROM temu_label_jobs/);assert.deepEqual(args,[reference]);return {rows:[{result:{packageInfoResultList:[{packageSn,trackingNumber:'XR123',orderSendInfoList:[{parentOrderSn:reference}],...overrides}]}}]};}};}
test('successful annotation keeps the normal download without fallback reads',async()=>{const bytes=await original();const result=await temuPdfDownload({query(){assert.fail('Unexpected query');}},bytes,reference,packageSn,{render:async()=>bytes});assert.deepEqual(result,{pdf:bytes,original:false});});
for(const message of ['Article du colis TEMU absent de la commande','Remplacement TEMU : contenu du colis incomplet ou différent de la commande','Référence du pied d’étiquette différente du BL : rapprocher cette copie avant impression'])test('recover original without modifying it: '+message,async()=>{const bytes=await original();const result=await temuPdfDownload(database(),bytes,reference,packageSn,{render:async()=>{throw Error(message);}});assert.equal(result.original,true);assert.equal(result.warning,originalLabelWarning);assert.deepEqual(result.pdf,bytes);});
test('a shared package may be downloaded by an allocated order',async()=>{const bytes=await original();const result=await temuPdfDownload(database({orderSendInfoList:[{parentOrderSn:'PO-069-999'},{parentOrderSn:reference}]}),bytes,reference,packageSn,{render:async()=>{throw annotationError();}});assert.equal(result.original,true);});
test('never fall back for another order, another package or missing tracking',async()=>{for(const value of [{orderSendInfoList:[{parentOrderSn:'PO-069-999'}]},{packageSn:'PK-789'},{trackingNumber:''}])await assert.rejects(temuPdfDownload(database(value),await original(),reference,packageSn,{render:async()=>{throw annotationError();}}),/Article du colis/);});
test('do not mask database failures or other identity failures',async()=>{await assert.rejects(temuPdfDownload({query(){assert.fail('Fallback must not run');}},await original(),reference,packageSn,{render:async()=>{throw Error('Colis TEMU d’une autre commande');}}),/autre commande/);});
test('never serve an invalid PDF or an already annotated document as original',async()=>{await assert.rejects(temuPdfDownload(database(),Buffer.from('{}'),reference,packageSn,{render:async()=>{throw annotationError();}}));const p=await PDFDocument.load(await original());p.setSubject('NEXTECH TEMU BL v2:other');await assert.rejects(temuPdfDownload(database(),Buffer.from(await p.save()),reference,packageSn,{render:async()=>{throw annotationError();}}),/Article du colis/);});
async function incompleteImport(){const bytes=await original(),result={packageInfoResultList:[{packageSn,trackingNumber:'XR123',orderSendInfoList:[{parentOrderSn:reference,orderSn:'line-1',quantity:1},{parentOrderSn:reference,orderSn:'line-2',quantity:1}]}]},order={id:'test-order',reference,channel:'temu',source_payload:{},erp_live:{bl:{id:1,label:'SHO00000001',status:'ready_to_ship'}},label_result:result};return {bytes,db:{async query(sql){assert.match(sql,/^SELECT/);if(sql.includes('FROM orders'))return {rows:[order]};if(sql.includes('FROM temu_label_jobs'))return {rows:[{result}]};if(sql.includes('FROM temu_label_documents'))return {rows:[{pdf:bytes,package:packageSn}]};if(sql.includes('FROM lines l'))return {rows:[{order_id:order.id,source_line:'line-1',source_sku:'SKU',quantity:1,target_sku:'SKU',target_quantity:1}]};return {rows:[]};}}};}
test('real PDF route returns the retained PDF and a visible-warning header for an incomplete import',async()=>{const {bytes,db}=await incompleteImport(),headers={};let body;await temuRoutes({p:'/api/temu/pdf',req:{method:'GET'},url:new URL('http://test/api/temu/pdf?reference='+reference+'&package='+packageSn),db,res:{setHeader:(k,v)=>headers[k]=v,end:b=>body=b},json(){assert.fail('No JSON download');}});assert.equal(headers['Content-Type'],'application/pdf');assert.equal(headers['X-Nextech-Label-Variant'],'carrier-original');assert.match(headers['Content-Disposition'],/originale_transporteur.*\.pdf/);assert.deepEqual(body,bytes);});
test('merged label download includes the original and reports missing preparation notes',async()=>{const {bytes,db}=await incompleteImport(),before=Buffer.from(bytes),job={};await buildLabelDownload(db,{temuReferences:[reference]},job);assert.equal(job.labels,1);assert.equal(job.pages,1);assert.match(job.items[0].problems.join(' '),/Étiquette originale du transporteur/);assert.deepEqual(bytes,before);});

test('single TEMU equivalent uses the confirmed BC and BL quantity only in the PDF',async()=>{
 const {temuPreparationLines}=await import('../src/temu-label-pdf.mjs');
 const variant={sku:'EQUIV',id:9};
 const bc={id:1,external_reference:reference,status:'active',line_items:[{variant,quantity:10},{variant:null,quantity:1}]};
 const bl={id:2,external_reference:reference,label:'SHO001',status:'ready_to_ship',line_items:[{variant,quantity:10}]};
 const order={reference,erp_live:{bc,bl,equivalentOriginalLines:[{source_line:'x',quantity:100}]}};
 const lines=[{target_sku:variant.sku,target_quantity:100}];
 const parcel={packageSn,orderSendInfoList:[{parentOrderSn:reference,orderSn:'x',quantity:100}]};
 const result={packageInfoResultList:[parcel]};
 const units=()=>temuPreparationLines(order,lines,result,packageSn).items[0].quantity;
 assert.equal(units(),10);
 assert.equal(lines[0].target_quantity,100);
 order.partial_mode=true;assert.equal(units(),100);order.partial_mode=false;
 bl.line_items[0].quantity=9;assert.equal(units(),100);bl.line_items[0].quantity=10;
 bl.external_reference='another';assert.equal(units(),100);bl.external_reference=reference;
 parcel.orderSendInfoList.push({parentOrderSn:'another',orderSn:'y',quantity:5});assert.equal(units(),100);
});
