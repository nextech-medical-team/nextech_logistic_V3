import {test,expect} from '@playwright/test';
test('Simuler les Custom Labels depuis le menu Paramètres',async({page})=>{
 const requests=[];
 await page.route('**/api/shopify/custom-labels',r=>{
  requests.push(r.request().postDataJSON());
  return r.fulfill({json:{rows:[{reference:'001',status:'would_update'}],totalReferences:1,counts:{would_update:1},preview:'ok'}});
 });
 await page.goto('/');
 await expect(page.locator('#app')).toBeVisible();
 const button=page.locator('[data-view="shopify-labels"]');
 const settings=page.locator('nav details').filter({has:button});
 if(!await settings.evaluate(el=>el.open))await settings.locator('summary').click();
 await button.click();
 await page.locator('#labels-form [name=sku]').fill('001');
 const label=page.locator('#labels-form [name=label3]');
 await label.fill('Promo');
 await page.locator('#labels-form [type=submit]').click();
 await expect(page.locator('#labels-apply')).toBeEnabled();
 await label.fill('Autre');
 await expect(page.locator('#labels-apply')).toBeDisabled();
 expect(requests.map(r=>r.execute)).toEqual([false]);
});
