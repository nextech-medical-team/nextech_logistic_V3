import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {preserveSubstitutionLabels} from '../src/preserve-substitution-labels.mjs';
import {skuDocuments} from '../src/label-sku-routes.mjs';
import {tenderGlsAddress} from '../src/tender-label-fields.mjs';

async function fixture(){
 const doc=await PDFDocument.create();doc.addPage();
 const pdf=Buffer.from(await doc.save());
 const parcel={packageSn:'PK-1',shippingLabelStatus:1,trackingNumber:'T',orderSendInfoList:[{parentOrderSn:'PO-1',orderSn:'L',quantity:2}]};
 const job={status:'complete',packages:['PK-1'],result:{packageInfoResultList:[parcel]}};
 const order={id:'O',channel:'temu',reference:'PO-1',erp_live:{equivalentRefreshedAt:'now',equivalentOriginalLines:[{source_line:'L',quantity:2}]}};
 const saved=[];
 const db={async query(sql,args){
  if(sql.includes('INSERT INTO label_sku_copies'))saved.push(args);
  const rows=sql.startsWith('SELECT * FROM orders')?[order]:sql.includes('AS context')?[{context:{}}]:
   sql.includes('FROM temu_label_documents')?[{package:'PK-1',pdf}]:
   sql.includes('FROM temu_label_jobs')?[job]:sql.includes('SELECT o.*,j.result')?[{...order,label_result:job.result}]:[];
  return {rows};
 }};
 return {db,parcel,job,pdf,saved};
}
test('archive before BL preserves carrier bytes while printing stays blocked',async()=>{
 const {db,pdf,saved}=await fixture();
 await preserveSubstitutionLabels(db,'O');
 assert.equal(saved.length,1);
 assert.deepEqual(saved[0][6],pdf);
 await assert.rejects(skuDocuments(db,'O'),/mise à jour du BL/);
});
test('archive rejects uncertain, grouped, or changed parcels',async()=>{
 for(const edit of [(p,j)=>j.status='pending',p=>p.orderSendInfoList[0].quantity=3,p=>p.orderSendInfoList.push({parentOrderSn:'PO-2'}),p=>p.trackingNumber='']){
  const {db,parcel,job,saved}=await fixture();edit(parcel,job);
  await assert.rejects(preserveSubstitutionLabels(db,'O'));
  assert.equal(saved.length,0);
 }
});
test('GLS retains separated building and department without changing the source',()=>{
 for(const [street,extra,raw] of [['boulevard Stéphane Moreau','Les Oudairies','Les Oudairies - boulevard Stéphane Moreau'],['8 RUE DE LA CORDERIE','SERVICE PHARMACIE QUINTIN','8 RUE DE LA CORDERIE - SERVICE PHARMACIE QUINTIN'],['74 ROUTE DU RHIN','SERVICE UNIVERSITAIRE DE PHARMACIE','74 ROUTE DU RHIN, SERVICE UNIVERSITAIRE DE PHARMACIE']]){
  const o={reference:'A',erplain_label_customer:{label:'CH'},address:{country:'FR',name:'Site',street:raw,postal:'75001'}};
  const a=tenderGlsAddress(o);assert.equal(a.Street,street);assert.ok([a.Name1,a.Name2,a.Name3].join(' ').includes(extra));assert.equal(o.address.street,raw);
 }
});
test('GLS does not move an ambiguous street number into the recipient',()=>{
 for(const street of ['rue du centre hospitalier départemental, 23','rue du centre hospitalier départemental - 23']){
  assert.throws(()=>tenderGlsAddress({reference:'A',erplain_label_customer:{label:'CH'},address:{country:'FR',name:'Site',street,postal:'75001'}}),/40 caractères/);
 }
});
