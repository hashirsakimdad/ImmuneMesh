// Run exported model plans through the same grounding logic as the browser.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {makeSnapshot} from '../tests/support/corpus.js';
import {inspectExample} from '../challenge/site-actions.js';
import {answerQuestion,reconcile,validatePlan} from '../challenge/studio.js';

const input=JSON.parse(readFileSync(process.argv[2]||0,'utf8'));
assert.ok(input.results.length>0);
const sample=await inspectExample('risky',false,()=>makeSnapshot({counts:{
  forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1,
  passwordCrossOriginAction:1,mixedActiveResources:1,mixedPassiveResources:1,
  externalScripts:1,unprotectedCrossOriginScripts:1}}));
const run=reconcile(sample,{steps:[],mode:'browser-mock'});
let raw=0,final=0,guide=0;
for(const row of input.results){
  const plan=validatePlan({intent:row.intent,also:row.also});
  const result=answerQuestion(run,row.question,'IM-003',plan);
  raw+=Number(plan.intent===row.expected);
  final+=Number(result.intent===row.expected);
  guide+=Number(result.source!=='Local model');
  for(const id of result.text.match(/IM-[A-Z0-9]+/g)||[])
    assert.ok(run.cards.some(c=>c.id===id),'Unsupported citation');
  if(result.ref)assert.ok(result.text.includes(result.ref));
}
console.log(JSON.stringify({engine:input.engine,questions:input.results.length,
  rawIntentMatches:raw,browserOverrides:guide,finalIntentMatches:final,unsupportedFindingIds:0}));
