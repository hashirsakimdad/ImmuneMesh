import {readFile,stat} from 'node:fs/promises';
import {runCollaboration} from '../extension/collaboration.js';
import {createLocalModelAdvisor} from '../reasoning/ollama.mjs';

const args=process.argv.slice(2);
try{
  if(![1,3].includes(args.length)||(args.length===3&&args[1]!=='--local-model'))
    throw Error('Usage: npm run collaborate -- report.json [--local-model installed-local-name]');
  const info=await stat(args[0]);
  if(!info.isFile()||info.size>131072)throw Error('Invalid audit file');
  const bytes=await readFile(args[0]);
  if(bytes.length>131072)throw Error('Invalid audit file');
  const audit=JSON.parse(bytes.toString('utf8'));
  const model=args.length===3?createLocalModelAdvisor({model:args[2]}):null;
  const report=await runCollaboration(audit,{proposeOrder:model,localModelAuthorized:args.length===3});
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
}catch(error){
  console.error(error.message?.startsWith('Usage:')?error.message:'Collaboration requires a valid fingerprinted redacted ImmuneMesh audit and optional installed local model.');
  process.exitCode=1;
}
