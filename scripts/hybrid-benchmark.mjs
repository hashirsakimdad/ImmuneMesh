import {readFile} from 'node:fs/promises';
import {hybridSearch,lexicalBaseline} from '../reasoning/vector-search.mjs';
import {createLocalEmbedding} from '../reasoning/ollama.mjs';
const previous=JSON.parse(await readFile(new URL('../docs/benchmarks/v1.1.0-alpha.3-knowledge.json',import.meta.url),'utf8')).results.map(({query,expected})=>({query,expected}));
const probes=[...previous,
 {query:'framing iframe embedding',expected:'KB-06'},
 {query:'legacy ssl handshake',expected:'KB-09'},
 {query:'session credentials',expected:'KB-08'},
 {query:'untrusted font assets',expected:'KB-02'},
 {query:'browser policy',expected:'KB-04'},
 {query:'gardening roses soil',expected:null},
 {query:'cookie recipe chocolate',expected:null},
 {query:'antique painting frame',expected:null}];
const args=process.argv.slice(2);
try{
 if(args.length!==0&&(args.length!==2||args[0]!=='--embedding-model'))throw Error('Invalid args');
 const embed=args.length?createLocalEmbedding({model:args[1]}):null;
 const results=[];
 for(const p of probes){
  const baseline=lexicalBaseline(p.query).map(x=>x.knowledgeId);
  const hybrid=await hybridSearch(p.query,{embed,authorized:!!embed});
  const hits=hybrid.hits.map(x=>x.knowledgeId);
  const correct=(ids,k)=>p.expected===null?ids.length===0:ids.slice(0,k).includes(p.expected);
  results.push({...p,mode:hybrid.mode,baseline,hits,lexicalTop1:correct(baseline,1),lexicalTop3:correct(baseline,3),hybridTop1:correct(hits,1),hybridTop3:correct(hits,3)});
 }
 const counts=keys=>Object.fromEntries(keys.map(k=>[k,results.filter(r=>r[k]).length]));
 process.stdout.write(JSON.stringify({scope:'Authored probes including prior development examples, not independent relevance judgments.',
   cases:results.length, ...counts(['lexicalTop1','lexicalTop3','hybridTop1','hybridTop3']),
   localEmbeddingCases:results.filter(r=>r.mode==='local-embedding').length,fallbackCases:results.filter(r=>r.mode==='offline-fallback').length,results},null,2)+'\n');
}catch{console.error('Unable to run hybrid retrieval benchmark.');process.exitCode=1;}
