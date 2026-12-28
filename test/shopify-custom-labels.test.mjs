import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {shopifyLabelsRequest as request,SHOPIFY_METAFIELD_EXECUTION_CONFIRMATION as confirmation} from '../src/shopify-custom-labels.mjs';
const env={SHOPIFY_STORE_DOMAIN:'test.myshopify.com',SHOPIFY_CLIENT_ID:'test',SHOPIFY_CLIENT_SECRET:'test'};
const run=(data)=>request(data,{email:'admin@example.invalid'},async()=>{},env);
const input={sku:'001',values:{0:'Promo',4:'Test'}};
function setup(t){
 const calls=[],variant={id:'v1',sku:'001',product:{title:'A',status:'ACTIVE'},customLabel0:{value:'Promo',type:'single_line_text_field',compareDigest:'one'}};
 const nodes=[variant];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const {query,variables}=JSON.parse(options.body);
  if(!query)return Response.json({access_token:'test'});
  if(query.includes('currentAppInstallation'))return Response.json({data:{currentAppInstallation:{accessScopes:[{handle:'write_products'}]},metafieldDefinitions:{nodes:[0,1,2,3,4].map(i=>({key:'custom_label_'+i,type:{name:'single_line_text_field'}}))}}});
  if(query.includes('productVariants'))return Response.json({data:{productVariants:{nodes,pageInfo:{hasNextPage:false}}}});
  calls.push(variables.metafields);
  return Response.json({data:{metafieldsSet:{userErrors:[]}}});
 });
 return {calls,nodes,variant};
}
test('Simulation et confirmation explicite, valeurs inchangées conservées',async t=>{
 const {calls}=setup(t);
 const {preview}=await run(input);
 assert.ok(preview);assert.equal(calls.length,0);
 await assert.rejects(run({...input,execute:true,preview}),/Confirmation/);
 await run({...input,execute:true,preview,confirmation});
 assert.deepEqual(calls.flat().map(v=>v.key),['custom_label_4']);
});
test('Référence ambiguë ou modifiée après simulation',async t=>{
 const {calls,nodes,variant}=setup(t);
 const {preview}=await run(input);
 variant.customLabel4={value:'Autre',compareDigest:'2'};
 await assert.rejects(run({...input,execute:true,preview,confirmation}),/Simulation/);
 nodes.push({...variant,id:'v2'});
 assert.equal((await run(input)).preview,null);
 assert.equal(calls.length,0);
});
test('Import Excel avec doublon et zéros initiaux',async t=>{
 setup(t);
 const book=new ExcelJS.Workbook();
 book.addWorksheet().addRows([['SKU'],['001'],['001']]);
 const file=Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
 const r=await run({file,values:input.values});
 assert.equal(r.counts.would_update,1);assert.equal(r.rows[0].reference,'001');
});

test('Compte produit distinct, même boutique obligatoire',async t=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {productLabelConfig}=await import('../src/shopify-custom-labels.mjs');
 const dir=await mkdtemp(tmpdir()+'/labels-');
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const orders=domain=>writeFile(dir+'/shopify-readonly.json',JSON.stringify({SHOPIFY_STORE_DOMAIN:domain}));
 await writeFile(dir+'/shopify-products.json',JSON.stringify(env));
 await orders('other.myshopify.com');
 await assert.rejects(productLabelConfig(dir),/ne correspond pas/);
 await orders(env.SHOPIFY_STORE_DOMAIN);
 assert.deepEqual(await productLabelConfig(dir),env);
});
