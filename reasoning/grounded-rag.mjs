import {groundRecommendations,PLAYBOOK} from '../extension/knowledge.js';
import {catalogEntry} from '../extension/audit-report.js';
import {verifyAuditIntegrity} from '../extension/audit-integrity.js';
import {postOllama,validateLocalModelName} from './ollama.mjs';
const FOCUS=Object.freeze({
 'verify-evidence':'Verify the available evidence with the authorized owner before drawing conclusions.',
 'review-configuration':'Review the intended configuration with the authorized owner before proposing changes.',
 'retest-after-change':'If the authorized owner changes the configuration, retest and record the result.'
});
function allowed(row){
  return row.evidenceStatus==='supplied-unverified'||row.findingId==='IM-010'?['verify-evidence']:Object.keys(FOCUS);
}
function defaultSelection(row){return {findingId:row.findingId,knowledgeId:row.references[0].knowledgeId,
  focus:allowed(row).includes('review-configuration')?'review-configuration':'verify-evidence'};}
export function validateSynthesis(proposal,entries){
  if(!proposal||Object.keys(proposal).sort().join(',')!=='selections'||!Array.isArray(proposal.selections)||proposal.selections.length!==entries.length)throw new TypeError('Invalid synthesis selection.');
  const byId=new Map(entries.map(e=>[e.findingId,e])),seen=new Set();
  for(const selection of proposal.selections){
    if(!selection||Object.keys(selection).sort().join(',')!=='findingId,focus,knowledgeId')throw new TypeError('Invalid selection fields.');
    const row=byId.get(selection.findingId);
    if(!row||seen.has(selection.findingId)||!row.references.some(r=>r.knowledgeId===selection.knowledgeId)||!allowed(row).includes(selection.focus))
      throw new TypeError('Ungrounded synthesis selection.');
    seen.add(selection.findingId);
  }
  return new Map(proposal.selections.map(s=>[s.findingId,s.focus]));
}
export async function synthesize(audit,{advisor=null,authorized=false}={}){
  if(advisor!==null&&(authorized!==true||typeof advisor!=='function'))throw new Error('Explicit local model authorization required.');
  const snapshot=structuredClone(audit);
  const integrity=await verifyAuditIntegrity(snapshot);
  if(integrity.status!=='matched')throw new TypeError('A matching audit fingerprint is required.');
  const grounded=groundRecommendations(snapshot),entries=grounded.entries;
  const packet=Object.freeze(entries.map(e=>Object.freeze({findingId:e.findingId,severity:e.severity,evidenceStatus:e.evidenceStatus,
    references:e.references,allowedFocus:Object.freeze(allowed(e))})));
  let decisions=validateSynthesis({selections:entries.map(defaultSelection)},entries),mode='deterministic-grounded';
  if(advisor&&entries.length){
    try{decisions=validateSynthesis(await advisor(packet),entries);mode='local-model-assisted';}
    catch{mode='deterministic-fallback';}
  }
  return {auditDigest:integrity.digest,mode,knowledgeVersion:grounded.knowledgeVersion,
    entries:entries.map(e=>({...e,reviewFocus:decisions.get(e.findingId),focusGuidance:FOCUS[decisions.get(e.findingId)]})),
    notice:'Local playbook references are advisory. Model choices do not verify findings or authorize actions.'};
}
export function createSynthesisAdvisor({model,transport=postOllama}={}){
  validateLocalModelName(model);
  return async packet=>{
    if(!Array.isArray(packet)||packet.length<1||packet.length>27)throw new TypeError('Invalid synthesis packet.');
    const safe=packet.map(item=>{
      const f=catalogEntry(item?.findingId);
      if(!f)throw new TypeError('Unknown finding.');
      const evidenceStatus=f.source==='dom'?'aggregate-consistent':'supplied-unverified';
      return {findingId:f.id,severity:f.severity,evidenceStatus,
        references:PLAYBOOK.filter(c=>c.indicatorIds.includes(f.id)).map(c=>({knowledgeId:c.id,title:c.title,source:c.source,guidance:c.guidance})),
        allowedFocus:allowed({findingId:f.id,evidenceStatus})};
    });
    if(new Set(safe.map(s=>s.findingId)).size!==safe.length)throw new TypeError('Duplicate finding.');
    const response=await transport(JSON.stringify({model,stream:false,format:{type:'object',additionalProperties:false,required:['selections'],
      properties:{selections:{type:'array',minItems:packet.length,maxItems:packet.length,items:{type:'object',additionalProperties:false,
        required:['findingId','knowledgeId','focus'],properties:{findingId:{type:'string'},knowledgeId:{type:'string'},focus:{type:'string',enum:Object.keys(FOCUS)}}}}}},
      messages:[{role:'system',content:'Select one review focus per supplied finding, only from its allowedFocus values. Cite one of its supplied knowledge IDs. Return only the requested JSON selections. Do not add finding IDs, text, tools, or commands.'},
        {role:'user',content:JSON.stringify(safe)}],options:{temperature:0,num_predict:2048}}));
    const m=response?.message;
    if(!m||typeof m.content!=='string'||m.content.length>8192||m.tool_calls?.length)throw new TypeError('Invalid model output.');
    return JSON.parse(m.content);
  };
}
