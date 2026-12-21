import { verifyAuditIntegrity } from '../extension/audit-integrity.js';
import { validateReview } from '../extension/review.js';
import { readFile,stat } from 'node:fs/promises';
import { runReasoningPipeline } from '../extension/reasoning.js';
import { createLocalModelAdvisor } from '../reasoning/ollama.mjs';

const args=process.argv.slice(2);
try{
  if(![1,3].includes(args.length)||(args.length===3&&args[1]!=='--local-model'))throw Error('Usage: npm run reason -- report.json [--local-model installed-local-name]');
  const info=await stat(args[0]);
  if(!info.isFile()||info.size>131072)throw Error('Select a redacted audit JSON file up to 128 KiB.');
  const bytes=await readFile(args[0]);
  if(bytes.length>131072)throw Error('Audit file exceeds size limit.');
  const audit=JSON.parse(bytes.toString('utf8'));
  const integrity=await verifyAuditIntegrity(audit);
  if(integrity.status==='mismatch') throw Error('Structured audit fingerprint mismatch.');
  const review=Object.hasOwn(audit,'review')?validateReview(audit,audit.review):null;
  const model=args.length===3?createLocalModelAdvisor({model:args[2]}):null;
  const plan=await runReasoningPipeline(audit,{proposeOrder:model,localModelAuthorized:args.length===3});
  process.stdout.write(JSON.stringify({...plan,auditIntegrity:integrity.status,...(review?{humanReview:review}: {})},null,2)+'\n');
}catch(error){
  // Never echo raw JSON or model responses on failure.
  console.error(error.message?.startsWith('Usage:')?error.message:'Unable to reason over this audit. Use a valid redacted ImmuneMesh audit and installed local model.');
  process.exitCode=1;
}
