import {discover, executeGraph} from './runtime.js';
import {inspectExample} from './site-actions.js';

const $ = id => document.getElementById(id);
const create = (tag, text) => {
  const node=document.createElement(tag);
  if (text!==undefined) node.textContent=text;
  return node;
};
const caller=new URL('./',import.meta.url).href;
const titles={coordinator:'Review coordinator', evidence_review:'Evidence review', guidance_review:'Guidance review'};
const descriptions={coordinator:'Routes the review', evidence_review:'Checks coverage and severity', guidance_review:'Connects findings to playbooks'};
let site, review, busy=false;
const nodes=new Map();
const approve=(url,purpose)=>window.confirm(purpose+'\n'+url+'\n\nAllow this request?');
function status(message,error=false,target='status') {
  $(target).className=error?'error':'';
  $(target).textContent=message;
}
function lock(value) {
  busy=value;
  $('scope').disabled=value || !site;
  for (const id of ['router','model','key','forget','peer']) $(id).disabled=value;
  for (const id of ['visit','compare','export']) $(id).disabled=value || !review;
  $('compare').disabled ||= review?.id==='healthy';
}
function reset() {
  review=null;
  $('log').replaceChildren();
  $('calls').textContent='';
  for(const node of nodes.values()) node.classList.remove('done');
  $('empty').hidden=false;
  $('report').hidden=$('difference').hidden=$('commentary').hidden=true;
  $('answer').textContent='';
  $('filter').value='all';
  status('Ready to review the selected example.');
  status('',false,'peer-status');
  lock(false);
}
function renderQueue() {
  const list=$('findings');
  list.replaceChildren();
  const rows=review.team.queue.filter(r=>$('filter').value==='all'||r.severity===$('filter').value);
  if (!rows.length) list.append(create('p',review.team.queue.length?'No findings match this filter.':'No indicators appeared in the selected checks.'));
  for (const row of rows) {
    const detail=create('details'), heading=create('summary'),severity=create('span',row.severity);
    severity.dataset.level=row.severity;
    heading.append(severity,create('b',row.title));
    const finding=review.audit.findings.find(f=>f.id===row.findingId);
    const guidance=review.guidance.entries.find(g=>g.findingId===row.findingId);
    detail.append(heading,create('p',finding.evidence),create('p',row.recommendation),
      create('small',[finding.id, ...guidance.references.map(ref=>ref.knowledgeId+' · '+ref.title)].join('  /  ')));
    detail.open=list.childElementCount===0;
    list.append(detail);
  }
}
function renderReport() {
  $('report').hidden=true;
  $('empty').hidden=true;
  $('metrics').replaceChildren();
  for(const [level,count] of Object.entries(review.audit.summary)){
    const item=create('div');
    item.dataset.level=level;
    item.append(create('strong',String(count)),create('span',level[0].toUpperCase()+level.slice(1)));
    $('metrics').append(item);
  }
  renderQueue();
  $('report').hidden=false;
}
function options(peer=false) {
  const live=$('router').value==='live';
  if(live && (!$('key').value || !$('model').value.trim())) throw Error('Provider settings missing');
  return {
    key:live?$('key').value:'', model:live?$('model').value.trim():'', approve,
    onStep:({kind,name})=>{
      if(!peer && kind==='agent') nodes.get(name)?.classList.add('done');
      $('log').append(create('li',(peer?'Peer · ':'')+kind+' · '+name));
    }
  };
}
async function run() {
  if (busy) return;
  reset();lock(true);
  status('Checking the signed profile and running the network…');
  try {
    const id=document.querySelector('input[name=scenario]:checked').value;
    review=await inspectExample(id,$('extra').checked);
    renderReport();
    const result=await executeGraph(site,review,options());
    const agents=new Set(result.steps.filter(s=>s.kind==='agent').map(s=>s.name));
    const reads=result.steps.filter(s=>s.name==='website_read_review').length;
    $('calls').textContent=agents.size+' agents invoked · '+reads+' site reads';
    showAnswer(result);
    status('Review complete · '+review.team.queue.length+' indicators · '+(review.extra?'Sample metadata included':'Page structure only'));
  } catch {
    status(review?'The inspection results are available. Agent execution stopped. Check the provider settings or run in browser mock mode.':'Review failed. Use a current browser with Web Crypto over HTTPS or localhost.',true);
  } finally {lock(false);}
}
function showAnswer(result) {
  $('commentary').hidden=result.mode!=='provider';
  $('answer').textContent=result.mode==='provider'?result.answer:'';
}
$('run').onclick=run;
$('scope').onchange=reset;
$('filter').onchange=renderQueue;
$('router').onchange=()=>{
  const live=$('router').value==='live';
  $('credentials').hidden=!live;
  if(!live) $('key').value='';
  $('mode').textContent=live?'OpenAI API · approval per request':'Browser mock · no key required';
  if(site) reset();
};
$('forget').onclick=()=>{$('key').value='';status('Provider key cleared.');};
$('compare').onclick=async()=>{
  if (busy || !review) return;
  lock(true);
  try{
    const baseline=await inspectExample('healthy',review.extra);
    const other=new Set(baseline.audit.findings.map(f=>f.id));
    const absent=review.audit.findings.filter(f=>!other.has(f.id));
    $('difference').textContent=absent.length+' of '+review.team.queue.length+' current indicators are absent in the HTTPS POST example. That example has '+other.size+' indicators with the same scope.';
    $('difference').hidden=false;
  } catch {status('Unable to compute the comparison.',true);}
  finally {lock(false);}
};
$('export').onclick=()=>{
  const blob=new Blob([JSON.stringify(review,null,2)],{type:'application/json'});
  const link=create('a');
  link.download='immunemesh-'+review.id+'.json';
  link.href=URL.createObjectURL(blob);link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
$('visit').onclick=async()=>{
  if (busy||!review) return;
  lock(true);
  status('Checking the peer network…',false,'peer-status');
  $('commentary').hidden=true;
  try {
    const settings=options(true);
    const peer=await discover($('peer').value,{caller,approve});
    if (!peer.peer) throw Error('Select a second site');
    const result=await executeGraph(peer,review,settings);
    const n=result.steps.filter(s=>s.kind==='agent').length;
    showAnswer(result);
    status(peer.network.name+' · '+n+' agent calls in this tab. '+(result.mode==='browser-mock'?'Mock run only. No model assessment.':'See model commentary.'),false,'peer-status');
  } catch(error) {
    const known=['Peer contact declined','No unique exact network match','Composition cycle','Composition depth exceeded','Step budget exceeded','Model call budget exceeded','Select a second site','Model contact declined','Provider settings missing'];
    status(known.includes(error.message)?error.message:'Peer unavailable. Check the exact network URL, CORS, graph and execution limits.',true,'peer-status');
  } finally {lock(false);}
};
try {
  site=await discover(new URL('immunemesh',caller),{caller});
  for (const agent of site.network.config.tools) {
    const node=create('li');
    node.append(create('b',titles[agent.name]||agent.name),create('small',descriptions[agent.name]||agent.function.description));
    nodes.set(agent.name,node);
    $('graph').append(node);
  }
  $('count').textContent=nodes.size+' agents';
  reset();
} catch {
  status('Network unavailable. Serve the complete static build over HTTPS or localhost and check the manifest.',true);
}
