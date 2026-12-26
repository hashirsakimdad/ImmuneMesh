import assert from 'node:assert/strict';
import test from 'node:test';
import { investigate } from '../mesh/dashboard/incidents.js';
import { guidance } from '../mesh/dashboard/decisions.js';

const row=(id,label='urgent',codes=['IM-005'])=>({id,created:id,codes,priority:{label}});
test('local model excludes self, cleared, capped and unrelated cases and abstains on sparse evidence',()=>{
  const current=row(1);
  const rows=[current,row(2,'clear'),row(3,'urgent',['IM-010','IM-005']),row(4,'routine',['IM-006']),row(5),row(6)];
  const {vote,recommendation}=investigate(current,rows,guidance);
  assert.equal(vote.label,null);
  assert.deepEqual(vote.voters.map(v=>v.id),[6,5]);
  assert.equal(recommendation,'Manual review needed');
});
test('review changes recompute the weighted nearest-neighbor vote without mutating cases',()=>{
  const rows=[row(1),row(2),row(3),row(4),row(5),row(6,'routine')];
  const before=JSON.stringify(rows);
  const result=investigate(row(0),rows,guidance);
  assert.equal(result.vote.label,'urgent');
  assert.equal(result.vote.voters.length,5);
  assert.equal(before,JSON.stringify(rows));
  rows[1]=row(2,'routine');
  assert.equal(investigate(row(0),rows,guidance).vote.label,null);
  rows[2]=row(3,'routine');
  rows[3]=row(4,'routine');
  assert.equal(investigate(row(0),rows,guidance).vote.label,'routine');
});
test('manual coverage and credential checks take precedence over learned suggestions',()=>{
  const rows=[1,2,3].map(i=>row(i,'routine'));
  const current=row(4,'clear',['IM-005','IM-003']);
  const result=investigate(current,rows,guidance);
  assert.equal(result.vote.label,'routine');
  assert.equal(result.related[0].similarity,0.5);
  assert.match(result.recommendation,/credential/);
  assert.match(investigate(row(5,'clear',['IM-005','IM-010']),rows,guidance).recommendation,/Partial/);
});
