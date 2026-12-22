import {readFile} from 'node:fs/promises';
import {evaluateFeedback} from '../reasoning/feedback.mjs';
import {createLocalModelAdvisor} from '../reasoning/ollama.mjs';
const args=process.argv.slice(2);
try{
  if(args.length!==0&&(args.length!==2||args[0]!=='--local-model'))throw Error('Usage: npm run feedback:benchmark [-- --local-model installed-name]');
  const advisor=args.length?createLocalModelAdvisor({model:args[1]}):null;
  const fixtures=JSON.parse(await readFile(new URL('../benchmark/feedback/synthetic.json',import.meta.url),'utf8'));
  const results=[];
  for(const {id,train,test} of fixtures.scenarios)results.push({id,...await evaluateFeedback(train,test,{advisor,authorized:!!advisor})});
  process.stdout.write(JSON.stringify({scope:'Scripted usefulness preferences, not human or real-world security labels.',results},null,2)+'\n');
}catch{console.error('Unable to run bounded feedback benchmark.');process.exitCode=1;}
