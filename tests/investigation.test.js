import assert from 'node:assert/strict';
import test from 'node:test';
import { investigate, reviewQueue } from '../mesh/dashboard/incidents.js';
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

test('queue combines status, priority and literal local search without changing stored data',()=>{
  const rows=[{...row('a19','clear',['IM-003']),status:'open'},
    {...row('b21','urgent',['IM-003']),status:'resolved'}];
  const before=JSON.stringify(rows);
  const ids=options=>reviewQueue(rows,guidance,options).map(entry=>entry.row.id);
  assert.deepEqual(ids({query:'  Password FORM ',status:'open',priority:'unassigned'}),['a19']);
  assert.deepEqual(ids({query:'#B21'}),['b21']);
  assert.deepEqual(ids({query:'im-003',priority:'urgent'}),['b21']);
  assert.deepEqual(ids({query:'.*'}),[]);
  assert.equal(JSON.stringify(rows),before);
});

test('review order preserves reviewer labels, uses full context and explains ties',()=>{
  const rows=[{...row(4,'clear'),status:'open'}, {...row(2,'urgent'),status:'open'},
    {...row(1,'urgent'),status:'open'}, {...row(3,'urgent'),status:'resolved'},
    {...row(5,'routine',['IM-003']),status:'open'}, {...row(6,'clear',['IM-010']),status:'open'}];
  const queue=reviewQueue(rows,guidance,{order:'review'});
  assert.deepEqual(queue.map(x=>x.row.id),[1,2,6,5,4,3]);
  const isolated=reviewQueue(rows,guidance,{order:'review',query:'4'});
  assert.equal(isolated[0].reason,'Similar cases suggest urgent review');
  assert.equal(queue[4].reason,isolated[0].reason);
  assert.equal(rows[0].priority.label,'clear');
});
