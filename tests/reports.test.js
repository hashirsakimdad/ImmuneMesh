import test from 'node:test';
import assert from 'node:assert/strict';
import {summarize,incidentCSV} from '../mesh/dashboard/reports.js';

const now=Date.UTC(2026,11,26,12)/1000;
const make=(age,spent=null)=>({id:'a0123456789abcde',created:now-age,
    status:spent==null?'open':'resolved',revision:spent==null?1:3,
    history:[{at:now-age+(spent||0),role:'PRIVATE'}],codes:['IM-003','IM-005']});
test('reporting honors UTC midnight, the current instant and current resolution state',()=>{
  const s={serverTime:now,incidents:[make(6.5*86400),make(6.5*86400+1),make(-1),
    make(100,10),make(200,20),make(50),make(86400)]};
  const r=summarize(s,7);
  assert.equal(r.total,5);
  assert.equal(r.daily[0].count,1);
  assert.equal(r.daily.at(-1).count,3);
  assert.equal(r.counts.open,3);
  assert.equal(r.activeOver24h,2);
  assert.equal(r.medianSeconds,15);
  assert.equal(r.categories['IM-003'],5);
  assert.equal(summarize(s,30).total,6);
  assert.equal(summarize({serverTime:now},7).medianSeconds,null);
});
test('exports project only report fields and identify simulated data',()=>{
  const s={simulated:true,serverTime:now,role:'PRIVATE',meshId:'PRIVATE',
    incidents:[{...make(50,30),metadata:'PRIVATE',id:'=formula'}]};
  const r=summarize(s,7);
  assert.equal(r.basis,'simulated');
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));
  const csv=incidentCSV(r);
  assert.match(csv,/"simulated","'=formula"/);
  assert.ok(!csv.includes('PRIVATE'));
  assert.equal(csv.trim().split('\r\n').length,2);
});
