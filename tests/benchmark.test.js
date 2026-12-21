import test from 'node:test';
import assert from 'node:assert/strict';
import { BENCHMARK_CASES } from '../benchmark/cases.js';
import { runBenchmark } from '../benchmark/evaluate.js';

test('combined synthetic benchmark matches all labels and produces valid plans',async()=>{
  const r=await runBenchmark();
  assert.equal(r.cases,20);
  assert.equal(r.exactMatches,20);
  assert.equal(r.validPlans,20);
  assert.equal(r.matchedFingerprints,20);
  assert.equal(r.tp,38);
  assert.equal(r.fp,0);assert.equal(r.fn,0);assert.equal(r.tn,301);
  assert.equal(r.precision,1);assert.equal(r.recall,1);assert.equal(r.f1,1);
  assert.equal(r.falsePositiveRate,0);
  assert.deepEqual(r.modes,{deterministic:20,'local-model-assisted':0,'deterministic-fallback':0});
  assert.ok(r.timingMs.p50>=0&&r.timingMs.p95>=r.timingMs.p50);
});
test('benchmark measures disagreements rather than forcing perfect metrics',async()=>{
  const clean=BENCHMARK_CASES[0],risky=BENCHMARK_CASES[1];
  const wrong=[{...clean,expected:['IM-002']},{...risky,expected:risky.expected.slice(1)}];
  const r=await runBenchmark({cases:wrong});
  assert.equal(r.fn,1);assert.equal(r.fp,1);
  assert.equal(r.exactMatches,0);
  assert.ok(r.precision<1&&r.recall<1&&r.f1<1&&r.falsePositiveRate>0);
});
test('benchmark rejects labels outside configured rule coverage',async()=>{
  const c=BENCHMARK_CASES.find(x=>x.profile==='authentication');
  await assert.rejects(()=>runBenchmark({cases:[{...c,expected:['IM-005']}]}),/Invalid benchmark case labels/);
});
test('advisory benchmark tracks invalid model output as deterministic fallback',async()=>{
  const r=await runBenchmark({cases:[BENCHMARK_CASES[1]],advisor:()=>({orderedIds:['IM-999']}),localModelAuthorized:true});
  assert.equal(r.modes['deterministic-fallback'],1);
  assert.equal(r.exactMatches,1);assert.equal(r.validPlans,1);
});
