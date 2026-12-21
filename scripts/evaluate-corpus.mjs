import { CORPUS } from '../tests/support/corpus.js';
import { BUNDLED_PACKS } from '../extension/bundled-packs.js';
import { runAgent } from '../extension/agent.js';

const outcomes = [];
let tp=0, fp=0, fn=0;
for (const entry of CORPUS) {
  const {report}=await runAgent({pageUrl:entry.snapshot.scheme+'//example.test/',userInitiated:true,
    rulePack:BUNDLED_PACKS.standard,observe:()=>entry.snapshot});
  const actual=report.findings.map(f=>f.id);
  const missing=entry.expected.filter(id=>!actual.includes(id));
  const unexpected=actual.filter(id=>!entry.expected.includes(id));
  tp+=actual.filter(id=>entry.expected.includes(id)).length;
  fp+=unexpected.length;
  fn+=missing.length;
  outcomes.push({id:entry.id,passed:missing.length===0&&unexpected.length===0,missing,unexpected});
}
const precision=tp+fp ? tp/(tp+fp) : null;
const recall=tp+fn ? tp/(tp+fn) : null;
const result={scope:'Synthetic configured-indicator agreement only; not real-world detection accuracy.',
  cases:outcomes.length,passed:outcomes.filter(x=>x.passed).length,tp,fp,fn,precision,recall,outcomes};
console.log(JSON.stringify(result,null,2));
if (fp || fn) process.exitCode=1;
