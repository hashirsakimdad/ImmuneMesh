import assert from 'node:assert/strict';
import {test} from 'node:test';
import {auditBins,auditCSV} from '../mesh/dashboard/audit.js';

test('audit chart uses half-open five-minute intervals and ignores future records',()=>{
  const asOf=5000;
  const events=[0,299,300,3599,3600,-1].map(age=>({kind:'rejected',at:asOf-age}));
  events.push({kind:'accepted',at:asOf},{kind:'other',at:asOf});
  const bars=auditBins({asOf,events});
  assert.deepEqual(bars[11],{accepted:1,rejected:2});
  assert.equal(bars[10].rejected,1);
  assert.equal(bars[0].rejected,1);
  assert.equal(bars.reduce((n,b)=>n+b.rejected,0),4);
});

test('audit CSV escapes spreadsheet prefixes and exports only selected events',()=>{
  const report={asOf:1000,historyLimit:200,atCapacity:true,events:[{subject:'excluded'}]};
  const csv=auditCSV(report,[{at:960,subject:'sample.user',actor:'@terminal',event:'created',kind:'other'}]);
  assert.match(csv,/"'@terminal"/);
  assert.match(csv,/"200","true"\r\n$/);
  assert.ok(!csv.includes('excluded'));
});
