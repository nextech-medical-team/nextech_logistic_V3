import test from 'node:test';
import assert from 'node:assert/strict';
import {trackingSyncClients} from '../src/tracking-sync-clients.mjs';
test('tracking selects verified mall, shares lookups and refreshes credentials',async()=>{
 let n=0,t=0;
 const api={read:async()=>({mallId:42})};
 const c=trackingSyncClients('.', {clock:()=>t,connect:async()=>{n++;return {clients:new Map([['42',api],['41',api]])}}});
 assert.equal(await c.temuFor({mallId:42}),api);
 await assert.rejects(c.temuFor({mallId:41}),/incohérente/);
 await assert.rejects(c.temuFor({mallId:99}),/manquant/);
 assert.equal(n,1);t=1000000;await c.temuFor({mallId:42});assert.equal(n,2);
});
