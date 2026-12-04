import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import vm from 'node:vm';
const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');const fn=source.match(/function amazonDeliveryHtml\(o\)\{[\s\S]*?\n\}/)[0];const context=vm.createContext({esc:v=>String(v??'')});vm.runInContext(fn,context);
test('GOFO 48h configured destinations have a green Amazon instruction without claiming Amazon confirmation',()=>{
 const base={received_at:new Date('2026-12-04T18:53:56.266Z'),channel:'amazon',carrier:'gofo',delivery_estimate:{carrier:'gofo',state:'configured',workDays:2,originPostal:'77540',department:'62'}};
 const html=context.amazonDeliveryHtml(base);assert.match(html,/GOFO 48 h/);assert.match(html,/À confirmer dans Amazon/);assert.match(html,/amazon-gofo48/);assert.doesNotMatch(html,/48h indicatives/);
 for(const o of [{...base,received_at:'2026-12-04T18:53:56.265Z'},{...base,received_at:null},{...base,received_at:'not-a-date'},{...base,carrier:'gls',delivery_estimate:{...base.delivery_estimate,carrier:'gls'}},{...base,delivery_estimate:{...base.delivery_estimate,state:'unconfigured'}},{...base,delivery_estimate:{...base.delivery_estimate,workDays:1}}])assert.doesNotMatch(context.amazonDeliveryHtml(o),/GOFO 48 h|amazon-gofo48/);
 assert.equal(context.amazonDeliveryHtml({...base,channel:'temu'}),'');
});

test('historical Business orders have no new red mandatory-routing badge',()=>{
 const o={channel:'amazon',amazon_business:true,received_at:'2026-12-03T11:16:43Z',carrier:'gls'};assert.doesNotMatch(context.amazonDeliveryHtml(o),/GLS obligatoire/);assert.match(context.amazonDeliveryHtml({...o,received_at:'2026-12-04T18:53:56.266Z'}),/GLS obligatoire/);
});

test('badge styles are in a self-hosted stylesheet allowed by the production CSP',async()=>{const css=await readFile(new URL('../public/amazon-delivery-badges.css',import.meta.url),'utf8');assert.match(css,/\.amazon-delivery-estimate\.amazon-gofo48/);assert.match(css,/#065f46/);const index=await readFile(new URL('../public/index.html',import.meta.url),'utf8');assert.match(index,/href="\/amazon-delivery-badges\.css/);assert.doesNotMatch(context.amazonDeliveryHtml({channel:'amazon',received_at:'2026-12-04T18:53:56.266Z',carrier:'gofo',delivery_estimate:{carrier:'gofo',state:'configured',workDays:2}}),/style=/);});
