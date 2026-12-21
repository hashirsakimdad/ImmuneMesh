import { runBenchmark } from '../benchmark/evaluate.js';
import { createLocalModelAdvisor } from '../reasoning/ollama.mjs';
const args=process.argv.slice(2);
try{
  if(args.length!==0&&(args.length!==2||args[0]!=='--local-model'))throw Error('Usage: npm run benchmark [-- --local-model installed-local-name]');
  const advisor=args.length?createLocalModelAdvisor({model:args[1]}):null;
  const output=await runBenchmark({advisor,localModelAuthorized:!!advisor});
  console.log(JSON.stringify(output,null,2));
  if(output.exactMatches!==output.cases||output.validPlans!==output.cases||output.matchedFingerprints!==output.cases)process.exitCode=1;
}catch(err){
  console.error(err.message?.startsWith('Usage:')?err.message:'Benchmark unavailable; check the configured fixture corpus and optional trusted local model.');
  process.exitCode=1;
}
