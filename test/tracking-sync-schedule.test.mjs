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
test('22h Paris continues after midnight and follows daylight saving',()=>{
 for(const [day,utc] of [['2026-12-23','21'],['2026-07-05','20'],['2027-03-28','20'],['2027-10-31','21']]){
  const t=new Date(day+'T'+utc+':00:00Z');
  for(const delta of [0,5*3600000])assert.deepEqual(dailyTrackingWindow(new Date(+t+delta),22),{due:true,cutoff:t.toISOString()});
  assert.notEqual(dailyTrackingWindow(new Date(+t-1),22).cutoff,t.toISOString());
 }
});
test('22h Paris retains the previous evening cutoff across the clock change',()=>{
 for(const [now,cutoff] of [
  ['2027-03-28T19:59:59Z','2027-03-27T21:00:00.000Z'],
  ['2027-10-31T20:59:59Z','2027-10-30T20:00:00.000Z']
 ])assert.deepEqual(dailyTrackingWindow(new Date(now),22),{due:true,cutoff});
});
