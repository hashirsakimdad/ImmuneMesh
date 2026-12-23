import {readFile,stat} from 'node:fs/promises';
import {synthesize,createSynthesisAdvisor} from '../reasoning/grounded-rag.mjs';
try{
 const args=process.argv.slice(2);
 if(![1,3].includes(args.length)||(args.length===3&&args[1]!=='--local-model'))throw Error('Usage: npm run rag -- report.json [--local-model installed-name]');
 const info=await stat(args[0]);if(!info.isFile()||info.size>131072)throw Error('Invalid file');
 const bytes=await readFile(args[0]);if(bytes.length>131072)throw Error('Invalid file');
 const advisor=args.length===3?createSynthesisAdvisor({model:args[2]}):null;
 const result=await synthesize(JSON.parse(bytes.toString('utf8')),{advisor,authorized:!!advisor});
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
}catch(e){console.error(e.message?.startsWith('Usage:')?e.message:'Unable to synthesize a valid fingerprinted audit.');process.exitCode=1;}
