import {hybridSearch} from '../reasoning/vector-search.mjs';
import {createLocalEmbedding} from '../reasoning/ollama.mjs';
try{
 const args=process.argv.slice(2);
 if(![1,3].includes(args.length)||(args.length===3&&args[1]!=='--embedding-model'))throw Error('Usage: npm run knowledge:search -- "non-sensitive query" [--embedding-model installed-name]');
 const embed=args.length===3?createLocalEmbedding({model:args[2]}):null;
 const result=await hybridSearch(args[0],{embed,authorized:!!embed});
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
}catch(e){console.error(e.message?.startsWith('Usage:')?e.message:'Unable to run bounded knowledge search.');process.exitCode=1;}
