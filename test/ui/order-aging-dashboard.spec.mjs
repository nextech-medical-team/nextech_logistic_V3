import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import {projectOrderAging,selectOrderAging} from '../../src/order-aging-dashboard.mjs';
const now=Date.parse('2026-12-30T12:00:00Z'),since=hours=>new Date(now-hours*3600000).toISOString();
const orders=Array.from({length:62},(_,i)=>({id:'age-'+i,reference:i?'AGING-'+String(i).padStart(3,'0'):'<img src=x onerror=alert(1)>',channel:i%2?'amazon':'temu',recipient:'Client fictif',source_date:since(100),erp_live:{bc:{label:'C-AGING',status:'active'},bl:{id:'bl-'+i,label:'SHO-'+i,status:i%3?'in_preparation':'ready_to_ship',created_at:since(65+i)}}}));
const snapshot=projectOrderAging(orders,{now});
for(const [name,viewport] of [['desktop',{width:1440,height:1000}],['mobile',{width:390,height:844}]])test('48h dashboard categories, search, CSV and read-only navigation '+name,async({page})=>{
 await page.setViewportSize(viewport);const errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route(/\/api\/dashboard\/aging(?:\?|$)/,async route=>{calls.push(route.request().method());await route.fulfill({json:selectOrderAging(snapshot,new URL(route.request().url()).searchParams)});});
 await page.goto('/');await expect(page.locator('#identity')).toContainText('isolated');await page.getByRole('button',{name:'Commandes en attente · 48 h',exact:true}).click();
 await expect(page.locator('#view-aging-dashboard')).toBeVisible();await expect(page.locator('#aging-updated')).toContainText('Données V3');
 await expect(page.locator('[data-aging-category="preparation"] strong')).toHaveText('41');await expect(page.locator('#aging-count')).toContainText('41 ligne');
 await page.locator('[data-aging-category="ready"]').click();await expect(page.locator('#aging-count')).toContainText('21 ligne');await expect(page.locator('#aging-rows')).toContainText('Prêt à livrer');await expect(page.locator('#aging-rows img')).toHaveCount(0);
 await page.locator('[data-aging-category="amazon"]').click();await expect(page.locator('#aging-count')).toContainText('31 ligne');
 await page.locator('#aging-search').fill('AGING-061');await expect(page.locator('#aging-count')).toContainText('1 ligne');await expect(page.locator('#aging-rows')).toContainText('AGING-061');await expect(page.locator('#aging-export')).toHaveAttribute('href',/category=amazon&search=AGING-061/);
 await page.evaluate(()=>{window.orderDetail=id=>{window.agingOpened=id;};});await page.getByRole('button',{name:'Ouvrir la commande',exact:true}).click();expect(await page.evaluate(()=>window.agingOpened)).toBe('age-61');
 await page.locator('#aging-search').fill('');await expect(page.locator('#aging-count')).toContainText('31 ligne');
 await page.getByText('Comment le délai est-il calculé ?', {exact:true}).click();await expect(page.locator('.aging-method')).toContainText('délai est estimé');
 fs.mkdirSync('proofs',{recursive:true});await page.screenshot({path:'proofs/dashboard-48h-'+name+'.png',fullPage:true});
 const fits=await page.locator('#view-aging-dashboard').evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth+1);expect(fits).toBe(true);expect(calls.every(m=>m==='GET')).toBe(true);expect(errors).toEqual([]);
});
test('dashboard read failure is visible and CSV is disabled',async({page})=>{
 await page.route(/\/api\/dashboard\/aging(?:\?|$)/,r=>r.fulfill({status:503,json:{error:'Lecture interrompue'}}));
 await page.goto('/');await expect(page.locator('#identity')).toContainText('isolated');await page.evaluate(()=>show('aging-dashboard'));await expect(page.locator('#aging-error')).toContainText('Lecture interrompue');await expect(page.locator('#aging-export')).not.toHaveAttribute('href',/.+/);
});
