import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyTrackingWindow} from '../src/tracking-sync-schedule.mjs';
test('daily starts at 07:00 Paris with daylight saving changes',()=>{
 for(const [day,utc] of [['2026-12-05','06'],['2026-07-05','05'],['2027-03-28','05'],['2027-10-31','06']]){
  const start=new Date(`${day}T${utc}:00:00Z`);
  assert.deepEqual(dailyTrackingWindow(start),{due:true,cutoff:start.toISOString()});
  assert.equal(dailyTrackingWindow(new Date(start.getTime()-1)).due,false);
  assert.equal(dailyTrackingWindow(new Date(start.getTime()+3600000)).cutoff,start.toISOString());
 }
});
