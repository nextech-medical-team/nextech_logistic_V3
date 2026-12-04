import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import vm from 'node:vm';
const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');const fn=source.match(/function amazonDeliveryHtml\(o\)\{[\s\S]*?\n\}/)[0];const context=vm.createContext({esc:v=>String(v??'')});vm.runInContext(fn,context);
test('GOFO 48h configured destinations have a green Amazon instruction without claiming Amazon confirmation',()=>{
 const base={received_at:'2026-12-04T19:00:13Z',channel:'amazon',carrier:'gofo',delivery_estimate:{carrier:'gofo',state:'configured',workDays:2,originPostal:'77540',department:'62'}};
 const html=context.amazonDeliveryHtml(base);assert.match(html,/Zone GOFO 48 h/);assert.match(html,/à renseigner dans Amazon/);assert.match(html,/#065f46/);assert.doesNotMatch(html,/48h indicatives/);
 for(const o of [{...base,received_at:'2026-12-04T19:00:12Z'},{...base,received_at:null},{...base,received_at:'not-a-date'},{...base,carrier:'gls',delivery_estimate:{...base.delivery_estimate,carrier:'gls'}},{...base,delivery_estimate:{...base.delivery_estimate,state:'unconfigured'}},{...base,delivery_estimate:{...base.delivery_estimate,workDays:1}}])assert.doesNotMatch(context.amazonDeliveryHtml(o),/Zone GOFO 48 h|#065f46/);
 assert.equal(context.amazonDeliveryHtml({...base,channel:'temu'}),'');
});
