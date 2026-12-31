import {test,expect} from '@playwright/test';
import fs from 'node:fs';

for(const [device,viewport] of [['desktop',{width:1440,height:1000}],['mobile',{width:390,height:844}]]){
 test('recovered TEMU BL selects its service, confirms once and returns to filtered orders '+device,async({page})=>{
  await page.setViewportSize(viewport);const errors=[],writes=[];page.on('pageerror',error=>errors.push(error.message));
  const bl={id:'50',label:'SHO00000050',status:'ready_to_ship',created_at:'2026-12-31T10:00:00Z',line_items:[{quantity:30,variant:{id:'20',sku:'SKU'}}]};
  const order={id:'recovered',reference:'PO-100-200',channel:'temu',recipient:'Client fictif',address:{country:'FR'},source_payload:{},source_date:'2026-12-31',sku_lines:[{sku:'SKU',quantity:100}],label_status:'pending',erp_status:'live_created',tracking_status:'not_shipped',document_count:0,erp_live:{bc:{id:'40',label:'BC40',status:'active'},documentSource:{shippingOrders:[bl]}}};
  let registered=false,bought=false,channelId=11;
  const plan=()=>({id:'plan-'+channelId,channelId,amount:channelId===11?2.4:3.7,currency:'EUR',carrier:channelId===11?'First carrier':'Second carrier',expiresAt:Date.now()+600000,offers:[{channelId:11,carrier:'First carrier',amount:2.4,currency:'EUR'},{channelId:12,carrier:'Second carrier',amount:3.7,currency:'EUR'}]});
  const delivery=()=>({id:'delivery',order_id:order.id,reference:order.reference,channel:'temu',recipient:order.recipient,address:order.address,erp_live:order.erp_live,created_at:bl.created_at,status:bought?'ready':'temu_confirm',stage:'temu_label',recovered_existing_bl:true,label_choice:'bl_only_temu',carrier:'temu',bl,selection:[{sku:'SKU',quantity:30}],tracking:bought?['TRACK']:[],documents:bought?1:0,environment:'production',temu_label:{plan:bought?null:plan()}});
  await page.route(/\/api\/orders(?:\?|$)/,route=>route.fulfill({json:{rows:[order],total:1,page:1,pages:1,summary:{},transportStats:[]}}));
  await page.route('**/api/orders/processing',route=>route.fulfill({json:{rows:[]}}));
  await page.route('**/api/partial/visible',route=>route.fulfill({json:{rows:registered?[delivery()]:[]}}));
  await page.route('**/api/partial/list?*',route=>route.fulfill({json:{rows:registered?[delivery()]:[]}}));
  await page.route('**/api/erplain/bl/label',route=>{writes.push({path:'register',body:route.request().postDataJSON()});registered=true;return route.fulfill({status:202,json:{id:'delivery',channel:'temu',status:'bl_only'}});});
  await page.route('**/api/partial/temu/refresh',route=>{const body=route.request().postDataJSON();writes.push({path:'quote',body});if(body.channelId)channelId=body.channelId;return route.fulfill({json:{status:'temu_confirm',plan:plan()}});});
  await page.route('**/api/partial/temu/buy',route=>{const body=route.request().postDataJSON();writes.push({path:'buy',body});bought=true;return route.fulfill({json:{status:'ready'}});});
  await page.goto('/');await page.locator('#search').fill('PO-100-200');
  const action=page.locator('.delivery-row [data-recovered-bl-shipping]').first();await expect(action).toBeVisible();await action.click();
  const modal=page.locator('#recovered-bl-label-dialog');await expect(modal).toBeVisible();await expect(modal).toContainText('SHO00000050');
  await expect(modal.locator('[data-recovered-service]')).toBeEnabled();await modal.locator('[data-recovered-service]').selectOption('12');
  await expect(modal).toContainText('3.7 EUR');await expect(modal.locator('[data-recovered-service]')).toBeEnabled();
  expect(writes.filter(write=>write.path==='buy')).toHaveLength(0);fs.mkdirSync('proofs',{recursive:true});await modal.screenshot({path:'proofs/recovered-bl-service-'+device+'.png'});
  await modal.getByRole('button',{name:'Retour aux commandes',exact:true}).click();await expect(modal).not.toBeVisible();await expect(page.locator('#search')).toHaveValue('PO-100-200');
  await page.locator('.delivery-row [data-recovered-bl-shipping]').first().click();await expect(modal.locator('[data-recovered-confirm]')).toBeEnabled();
  await expect(modal.locator('[data-recovered-buy]')).toBeDisabled();await modal.locator('[data-recovered-confirm]').check();await modal.locator('[data-recovered-buy]').click();
  await expect(modal.getByRole('link',{name:'PDF 1 ↗',exact:true})).toHaveAttribute('href','/api/partial/documents/delivery/0');
  expect(writes.filter(write=>write.path==='register')).toEqual([{path:'register',body:{id:'recovered',blId:'50'}}]);
  expect(writes.filter(write=>write.path==='buy')).toEqual([{path:'buy',body:{id:'delivery',planId:'plan-12',amount:3.7,confirmPurchase:true}}]);
  expect(errors).toEqual([]);
 });
}
