import {readFile,stat} from 'node:fs/promises';
import {rankWithFeedback} from '../reasoning/feedback.mjs';
async function load(path){
  const info=await stat(path);
  if(!info.isFile()||info.size>131072)throw Error('Invalid file');
  const bytes=await readFile(path);
  if(bytes.length>131072)throw Error('Invalid file');
  return JSON.parse(bytes.toString('utf8'));
}
try{
  const args=process.argv.slice(2);
  if(args.length!==3||args[2]!=='--authorize-feedback')throw Error('Usage: npm run feedback:rank -- audit.json labels.json --authorize-feedback');
  const result=await rankWithFeedback(await load(args[0]),await load(args[1]),{authorized:true});
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
}catch(error){
  console.error(error.message?.startsWith('Usage:')?error.message:'Invalid audit or bounded feedback dataset; no learned queue generated.');
  process.exitCode=1;
}
