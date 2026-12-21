import test from 'node:test';
import assert from 'node:assert/strict';
import { CORPUS } from './support/corpus.js';
import { BUNDLED_PACKS } from '../extension/bundled-packs.js';
import { runAgent } from '../extension/agent.js';
for (const entry of CORPUS) {
  test(`corpus ${entry.id}: ${entry.description}`,async()=>{
    const {report}=await runAgent({pageUrl:entry.snapshot.scheme+'//example.test/',userInitiated:true,
      rulePack:BUNDLED_PACKS.standard,observe:()=>entry.snapshot});
    assert.deepEqual(report.findings.map(f=>f.id).sort(),[...entry.expected].sort());
  });
}
