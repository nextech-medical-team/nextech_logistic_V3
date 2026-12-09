import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const render=source.match(/function amazonDeliveryHtml\(o\)\{[\s\S]*?\n\}/)[0];
const context=vm.createContext({esc:value=>String(value??'')});
vm.runInContext(render,context);
const order={channel:'amazon',carrier:'gofo',received_at:'2026-12-04T18:53:56.266Z',delivery_estimate:{carrier:'gofo',state:'configured',workDays:2,originPostal:'77540',department:'62'}};

test('GOFO 48h has no green badge and still shows an applicable shipping message',()=>{
 assert.equal(context.amazonDeliveryHtml(order),'');
 const message='Amazon Standard · livraison confirmée · self delivery';
 const html=context.amazonDeliveryHtml({...order,amazon_shipping_instruction:{message}});
 assert.equal(html,'<small class="amazon-shipping-instruction">'+message+'</small>');
 assert.equal(context.amazonDeliveryHtml({...order,channel:'temu'}),'');
});

test('other estimates and department exclusions still render',()=>{
 const gls={...order,carrier:'gls',delivery_estimate:{...order.delivery_estimate,carrier:'gls',department:'75'},amazon_department_routing:{department:'75'}};
 assert.match(context.amazonDeliveryHtml(gls),/Département 75 exclu de GOFO → GLS/);
 assert.match(context.amazonDeliveryHtml(gls),/2 jours ouvrés · 48h indicatives/);
 assert.match(context.amazonDeliveryHtml({...order,received_at:'2026-12-03'}),/2 jours ouvrés · 48h indicatives/);
 const fast={...order,delivery_estimate:{...order.delivery_estimate,workDays:1}};
 assert.match(context.amazonDeliveryHtml(fast),/Zone rapide · Livraison estimée : 1 jour ouvré/);
});
