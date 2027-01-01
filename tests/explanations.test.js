import test from 'node:test';
import assert from 'node:assert/strict';
import {explainFindings} from '../extension/explanations.js';
import {RULES} from '../extension/agent.js';
import {EVIDENCE_RULES} from '../extension/evidence.js';
import {explainVote,investigate} from '../mesh/dashboard/incidents.js';
import {guidance} from '../mesh/dashboard/decisions.js';

test('every catalog ID has an independent reason and a verification step',()=>{
  const all=[...RULES,...EVIDENCE_RULES];
  assert.equal(all.length,27);
  for(const rule of all){
    const [entry]=explainFindings([rule.id]);
    assert.equal(entry.id,rule.id);
    assert.ok(entry.why.length>30 && entry.verify.length>30);
    assert.notEqual(entry.verify,rule.recommendation);
    assert.equal(entry.context,null);
    assert.equal(entry.basis.includes('unverified'),!RULES.includes(rule));
  }
  assert.deepEqual(explainFindings([]),[]);
});

test('only recorded code combinations can support combined recommendations',()=>{
  const ids=Object.freeze(['IM-004','IM-003','IM-002','IM-006']);
  const results=explainFindings(ids);
  assert.deepEqual(results.map(e=>e.id),ids);
  assert.deepEqual(results[0].context.codes,['IM-002','IM-003','IM-004']);
  assert.equal(results[3].context,null);
  assert.match(explainFindings(['IM-002','IM-003'])[0].context.advice,/POST alone/);
  assert.ok(explainFindings([...ids,'IM-010']).every(e=>e.partial&&!e.context));
  results[0].context.codes.pop();
  assert.equal(explainFindings(ids)[0].context.codes.length,3);
});

test('every supported browser report subset stays grounded, independent of input order',()=>{
  for(let mask=0;mask<2**RULES.length;mask++){
    const codes=RULES.filter((_,i)=>mask&(1<<i)).map(rule=>rule.id);
    const notes=explainFindings(codes);
    assert.deepEqual(notes,explainFindings([...codes].reverse()).reverse());
    for(const note of notes){
      if(!note.context)continue;
      assert.ok(note.context.codes.includes(note.id));
      assert.ok(note.context.codes.every(code=>codes.includes(code)));
      assert.ok(!codes.includes('IM-010'));
    }
  }
});

test('unknown, repeated, malformed and oversized inputs fail closed',()=>{
  for(const bad of [null,{},'IM-001',['IM-001','IM-001'],['__proto__'],['IM-999'],['<script>'],
    new Array(2),new Array(28).fill('IM-003'),[{id:'IM-002'}]]){
    assert.throws(()=>explainFindings(bad),TypeError);
  }
});

test('vote explanation recomputes the fifth seat and distinguishes abstention from stability',()=>{
  const item={id:'target',codes:['IM-005']};
  const rows=Array.from({length:6},(_,i)=>({id:String(i),codes:item.codes,created:10-i,
    priority:{label:i>=4?'routine':'urgent'}}));
  const explain=history=>explainVote(investigate(item,history,guidance));
  assert.match(explain([]),/too few/);
  assert.match(explain(rows.slice(0,3)),/3 of 3/);
  assert.match(explain(rows.slice(0,4)),/holds/);
  assert.match(explain(rows),/4 of 5/);
  assert.match(explainVote(investigate({...item,codes:['IM-010']},rows,guidance)),/partial/);
  assert.match(explainVote(investigate({...item,codes:['IM-003']},rows,guidance)),/priority over/);
});
