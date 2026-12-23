// Offline concept vectors plus optional explicitly authorized local embeddings.
import {PLAYBOOK,searchPlaybook} from '../extension/knowledge.js';
const terms=text=>new Set(text.toLowerCase().match(/[a-z0-9]+/g)??[]);
// Authored synonym groups, not trained embeddings. Transparent offline baseline.
const CONCEPTS=[
 'password login credential credentials authentication sign-in submission',
 'script scripts media resource resources integrity sri asset assets',
 'truncated cap limits incomplete partial coverage observation',
 'csp nonce hash inline eval policy script',
 'hsts https max age strict transport',
 'mime nosniff framing frame ancestors embedding clickjacking iframe',
 'referrer navigation privacy referral',
 'cookie cookies httponly samesite session sessions',
 'tls ssl certificate certificates protocol encryption handshake legacy outdated'
].map(terms);
export function conceptVector(text){
  const words=terms(text);
  return CONCEPTS.map(group=>[...words].filter(w=>group.has(w)).length);
}
function normalized(v,dimension){
  if(!Array.isArray(v)||v.length!==dimension||dimension<1||dimension>4096||
     v.some(n=>typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>1e6))throw new TypeError('Invalid embedding vector.');
  const norm=Math.hypot(...v);
  return norm===0?null:v.map(n=>n/norm);
}
export function cosine(a,b){
  if(!Array.isArray(a)||!Array.isArray(b))throw new TypeError('Invalid vectors.');
  const x=normalized(a,a.length),y=normalized(b,a.length);
  return x&&y?Math.max(-1,Math.min(1,x.reduce((sum,n,i)=>sum+n*y[i],0))):0;
}
const documents=PLAYBOOK.map(c=>c.title+' '+c.keywords);
function checkQuery(query,limit){
  if(typeof query!=='string'||query.length>160||!Number.isInteger(limit)||limit<1||limit>3)
    throw new TypeError('Invalid bounded knowledge query.');
}
function score(query,vectors,{limit,threshold,mode}){
  if(!Array.isArray(vectors)||vectors.length!==documents.length+1||!Array.isArray(vectors[0]))
    throw new TypeError('Invalid embedding batch.');
  const dim=vectors[0].length;
  const normalizedVectors=vectors.map(v=>normalized(v,dim));
  if(mode==='local-embedding'&&normalizedVectors.some(v=>v===null))throw new TypeError('Zero local embedding.');
  const q=normalizedVectors.at(-1),words=terms(query);
  const hits=PLAYBOOK.map((card,i)=>{
    const lexical=[...words].filter(w=>terms(documents[i]).has(w)).length/Math.max(1,words.size);
    const v=normalizedVectors[i];
    const semantic=q&&v?Math.max(-1,Math.min(1,q.reduce((sum,n,j)=>sum+n*v[j],0))):0;
    return {knowledgeId:card.id,title:card.title,source:card.source,guidance:card.guidance,
      lexical,semantic,score:.45*lexical+.55*Math.max(0,semantic)};
  }).filter(r=>r.lexical>0||r.semantic>=threshold)
    .sort((a,b)=>b.score-a.score||a.knowledgeId.localeCompare(b.knowledgeId)).slice(0,limit);
  return {mode,hits};
}
export async function hybridSearch(query,{limit=3,embed=null,authorized=false}={}){
  checkQuery(query,limit);
  if(embed!==null&&(authorized!==true||typeof embed!=='function'))throw new Error('Explicit local embedding authorization required.');
  if(!query.trim())return {mode:'offline-concepts',hits:[]};
  if(embed){
    try{return score(query,await embed([...documents,query]),{limit,threshold:.55,mode:'local-embedding'});}
    catch{return {...score(query,[...documents,query].map(conceptVector),{limit,threshold:.5,mode:'offline-fallback'}),warning:'Local embedding request failed or returned invalid vectors.'};}
  }
  return score(query,[...documents,query].map(conceptVector),{limit,threshold:.5,mode:'offline-concepts'});
}
export function lexicalBaseline(query){return searchPlaybook(query);}
