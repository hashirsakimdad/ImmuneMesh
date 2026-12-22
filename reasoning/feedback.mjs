// Offline, explicitly supplied usefulness labels. No automatic learning,
// network, severity changes, incident claims, or raw site information.
import {catalogEntry} from '../extension/audit-report.js';
import {validateProposedOrder} from '../extension/reasoning.js';
import {runCollaboration} from '../extension/collaboration.js';

const SEVERITY={high:0,medium:1,low:2,info:3};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
export function validateFeedback(raw){
  if(!exact(raw,'basis,cases,schemaVersion')||raw.schemaVersion!==1||
    !['synthetic-lab','owner-labelled'].includes(raw.basis)||!Array.isArray(raw.cases)||
    raw.cases.length<1||raw.cases.length>128)throw new TypeError('Invalid feedback dataset.');
  const seen=new Set();
  const cases=raw.cases.map(c=>{
    if(!exact(c,'caseId,labels')||typeof c.caseId!=='string'||!/^C-[0-9]{3,6}$/.test(c.caseId)||
      seen.has(c.caseId)||!Array.isArray(c.labels)||c.labels.length<1||c.labels.length>27)throw new TypeError('Invalid feedback case.');
    seen.add(c.caseId);
    const ids=new Set();
    const labels=c.labels.map(l=>{
      if(!exact(l,'findingId,useful')||typeof l.findingId!=='string'||!catalogEntry(l.findingId)||
         ids.has(l.findingId)||typeof l.useful!=='boolean')throw new TypeError('Invalid usefulness label.');
      ids.add(l.findingId);
      return Object.freeze({findingId:l.findingId,useful:l.useful});
    });
    return Object.freeze({caseId:c.caseId,labels:Object.freeze(labels)});
  });
  return Object.freeze({schemaVersion:1,basis:raw.basis,cases:Object.freeze(cases)});
}

export function trainFeedback(raw){
  const data=validateFeedback(raw),counts=new Map();
  for(const c of data.cases)for(const l of c.labels){
    const n=counts.get(l.findingId)??{samples:0,useful:0};
    n.samples++;n.useful+=Number(l.useful);counts.set(l.findingId,n);
  }
  // Beta(1,1) smoothing. Scores below three cases remain neutral.
  function estimate(id){
    const n=counts.get(id)??{samples:0,useful:0};
    return Object.freeze({samples:n.samples,eligible:n.samples>=3,
      score:n.samples>=3?(n.useful+1)/(n.samples+2):0.5});
  }
  function proposeOrder(packet){
    if(!Array.isArray(packet?.findings)||packet.findings.length>27)throw new TypeError('Invalid findings.');
    const candidates=packet.findings.map(f=>catalogEntry(f?.id));
    if(candidates.some(f=>!f)||new Set(candidates.map(f=>f.id)).size!==candidates.length)throw new TypeError('Invalid findings.');
    return {orderedIds:candidates.sort((a,b)=>SEVERITY[a.severity]-SEVERITY[b.severity]||
      estimate(b.id).score-estimate(a.id).score||a.id.localeCompare(b.id)).map(f=>f.id)};
  }
  return Object.freeze({basis:data.basis,trainingCases:data.cases.length,estimate,proposeOrder});
}

export async function rankWithFeedback(audit,feedback,{authorized=false}={}){
  if(authorized!==true)throw new Error('Explicit feedback authorization required.');
  const model=trainFeedback(feedback);
  const report=await runCollaboration(audit);
  const candidates=report.queue.map(a=>catalogEntry(a.findingId));
  const ordered=validateProposedOrder(model.proposeOrder({findings:candidates}),candidates);
  const actions=new Map(report.queue.map(a=>[a.findingId,a]));
  return Object.freeze({...report,mode:'feedback-assisted',
    feedbackBasis:model.basis,trainingCases:model.trainingCases,
    queue:Object.freeze(ordered.map((f,i)=>Object.freeze({...actions.get(f.id),rank:i+1,feedback:model.estimate(f.id)}))),
    warnings:Object.freeze([...report.warnings,'Usefulness estimates are local review preferences, not vulnerability probabilities or evidence of risk.'])});
}

function pairCounts(order,labels){
  const pos=new Map(order.map((f,i)=>[f.id,i]));
  let correct=0,total=0;
  for(const a of labels)for(const b of labels){
    if(!a.useful||b.useful||catalogEntry(a.findingId).severity!==catalogEntry(b.findingId).severity)continue;
    total++;correct+=Number(pos.get(a.findingId)<pos.get(b.findingId));
  }
  return {correct,total};
}
const summarize=counts=>({correctPairs:counts.correct,comparablePairs:counts.total,agreement:counts.total?counts.correct/counts.total:null});
export async function evaluateFeedback(train,test,{advisor=null,authorized=false}={}){
  const training=validateFeedback(train),heldout=validateFeedback(test);
  if(training.basis!==heldout.basis)throw new TypeError('Mismatched data basis.');
  const used=new Set(training.cases.map(c=>c.caseId));
  if(heldout.cases.some(c=>used.has(c.caseId)))throw new TypeError('Training and held-out case IDs overlap.');
  if(advisor!==null&&(authorized!==true||typeof advisor!=='function'||heldout.cases.length>8))throw new Error('Explicit bounded local model authorization required.');
  const model=trainFeedback(training);
  const base={correct:0,total:0},learned={correct:0,total:0},llm={correct:0,total:0},rolling={correct:0,total:0};
  let history=training.cases.slice(-4);
  const rounds=[];
  let validModelCases=0,fallbackCases=0;
  const increment=(target,result)=>{target.correct+=result.correct;target.total+=result.total;};
  for(const c of heldout.cases){
    const candidates=c.labels.map(l=>catalogEntry(l.findingId))
      .sort((a,b)=>SEVERITY[a.severity]-SEVERITY[b.severity]||a.id.localeCompare(b.id));
    const packet=Object.freeze({findings:Object.freeze(candidates)});
    const predicted=validateProposedOrder(model.proposeOrder(packet),candidates);
    increment(base,pairCounts(candidates,c.labels));increment(learned,pairCounts(predicted,c.labels));
    // Separate prequential experiment. Predict from past labels only; update
    // after scoring the current case. Frozen held-out model remains untouched.
    const current=trainFeedback({schemaVersion:1,basis:training.basis,cases:history});
    const rollingOrder=validateProposedOrder(current.proposeOrder(packet),candidates);
    const result=pairCounts(rollingOrder,c.labels);
    increment(rolling,result);rounds.push({caseId:c.caseId,orderedIds:rollingOrder.map(f=>f.id),...summarize(result)});
    history=[...history,c].slice(-4);
    if(advisor){
      let ordered=candidates;
      try{ordered=validateProposedOrder(await advisor(packet),candidates);validModelCases++;}
      catch{fallbackCases++;}
      increment(llm,pairCounts(ordered,c.labels));
    }
  }
  return {basis:training.basis,trainingCases:training.cases.length,heldoutCases:heldout.cases.length,
    deterministic:summarize(base),feedback:summarize(learned),
    rollingFeedback:{...summarize(rolling),windowCases:4,feedbackTiming:'after-each-prediction',rounds},
    ...(advisor?{localModelWithFallback:{...summarize(llm),validModelCases,fallbackCases}}:{})};
}
