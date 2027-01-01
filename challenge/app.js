import {mountStudio} from './walkthrough.js';
import {discover, executeGraph} from './runtime.js';
import {inspectExample, describeExample} from './site-actions.js';
import {drawOrbit, drawPatchGlobe, drawCloseUp, drawRoad, followPointer} from './globe.js';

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
const words=['No','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten'];
const patched=new Set();
const studio=mountStudio(openEye,patched);
let open=null, page=null, lastPatched=null;
function scene(name,focus=true) {
  $('stage').dataset.scene=name;
  for(const node of document.querySelectorAll('.scene')) node.hidden=node.dataset.for!==name;
  if(!focus) return;
  document.querySelector('.scene:not([hidden]) h1').focus({preventScroll:true});
  const top=$('stage').getBoundingClientRect().top;
  if(top<0 || top>innerHeight/3) $('stage').scrollIntoView();
}
const requestLine=p=>p.method+' '+p.action+(p.method==='GET'?'?password=••••••••':'');
const currentPage=()=>describeExample(document.querySelector('input[name=scenario]:checked').value);
const says={
  'IM-001':'This whole page reaches me in plain text.','IM-002':'No lock on this road. I can read everything.',
  'IM-003':'A password could end up in the address bar.','IM-004':'Are you sure that server is yours?',
  'IM-005':'I can swap this script on its way in.','IM-006':'I can swap this picture on its way in.',
  'IM-007':'If this script changes, nobody will notice.'
};
const voice=id=>says[id]||(id.startsWith('IM-H')?'The headers left a gap for me.':id.startsWith('IM-C')?'That cookie looks easy to take.':
  id.startsWith('IM-T')?'This connection has a weak spot.':'I found a way to look in.');
// Starting points for the bundled samples. null means the advice has no single code change.
function codeFix(id) {
  const secure=url=>url?.replace(/^http:/,'https:');
  const script=page.script&&'<script src="'+page.script+'"></'+'script>';
  return ({
    'IM-001':[page.url,secure(page.url)],
    'IM-002':[page.action,secure(page.action)],
    'IM-003':['<form method="get" …>','<form method="post" …>'],
    'IM-004':['action="'+page.action+'"','action="'+new URL(page.action).pathname+'"'],
    'IM-005':script&&[script,script.replace('"http:','"https:')],
    'IM-006':page.image&&['<img src="'+page.image+'">','<img src="'+secure(page.image)+'">'],
    'IM-007':script&&[script,'<script src="'+secure(page.script)+'" integrity="sha384-…" crossorigin="anonymous"></'+'script>'],
    'IM-H002':[null,'Strict-Transport-Security: max-age=31536000'],
    'IM-H003':[null,'X-Content-Type-Options: nosniff'],
    'IM-H004':[null,"Content-Security-Policy: frame-ancestors 'none'"],
    'IM-H005':[null,'Referrer-Policy: strict-origin-when-cross-origin'],
    'IM-C001':[null,'Set-Cookie: …; Secure'],'IM-C002':[null,'Set-Cookie: …; HttpOnly'],
    'IM-C003':[null,'Set-Cookie: …; SameSite=Lax'],'IM-C004':[null,'Set-Cookie: …; SameSite=None; Secure']
  })[id]||null;
}
function renderGlobe() {
  const queue=review.team.queue, left=queue.length-patched.size;
  $('watching').textContent=(words[left]??left)+(left===1?' eye watching':' eyes watching');
  $('note-title').textContent=lastPatched?'Patched':'Tap an eye';
  $('note-text').textContent=lastPatched?lastPatched.title+'. '+(left?'Pick the next one.':''):'Each eye found a hole in this sample page. Open one to see the problem and its fix.';
  $('request').textContent=requestLine(page);
  const speech=!left?['Finally,','some privacy!']:left<=queue.length/2?['Getting','better…']:['Who left','these open?'];
  const spots=drawPatchGlobe($('globe').querySelector('svg'),queue.length,i=>patched.has(queue[i].findingId),speech);
  $('eyes').replaceChildren(...spots.map((spot,i)=>{
    const row=queue[i], button=create('button');
    button.type='button';
    button.setAttribute('aria-label',row.title+', '+row.severity+(patched.has(row.findingId)?', patched':'')+'. Open the fix');
    button.style.left=spot.x/7.2+'%';button.style.top=spot.y/7.2+'%';
    button.onclick=()=>openEye(row.findingId);
    return button;
  }));
}
function openEye(id) {
  studio.focus(id);
  open=id;
  const queue=review.team.queue, index=queue.findIndex(r=>r.findingId===id), row=queue[index];
  const finding=review.audit.findings.find(f=>f.id===id), code=codeFix(id);
  const refs=review.guidance.entries.find(g=>g.findingId===id).references;
  $('eye-says').textContent=voice(id);
  $('fix-level').textContent=row.severity;$('fix-level').dataset.level=row.severity;
  $('fix-count').textContent='Eye '+(index+1)+' of '+queue.length;
  $('fix-title').textContent=row.title;
  $('fix-evidence').textContent=finding.evidence
    .replace(/^1 password form\(s\) have /,'One password form has ');
  $('fix-advice').textContent=row.recommendation;
  const note=review.explanations.find(entry=>entry.id===id);
  $('fix-coach').open=false;
  $('fix-why').textContent=note.why;
  $('fix-verify').textContent=note.verify;
  $('fix-linked').hidden=!note.context;
  $('fix-context').textContent=note.context?.advice??'';
  $('fix-links').textContent=note.context?.codes.join(' · ')??'';
  $('fix-source').textContent=[id,note.basis,...refs.map(ref=>ref.knowledgeId+' '+ref.title)].join(' · ');
  $('fix-before').hidden=!code?.[0];$('fix-after').hidden=$('copy').hidden=!code;
  if(code) {
    $('fix-before').querySelector('pre').textContent=code[0]??'';
    $('fix-after').querySelector('pre').textContent=code[1];
  }
  $('fix-after').querySelector('h2').textContent=code?.[0]?'To this':'Add this';
  $('copy').textContent='Copy the fix';
  $('patch').disabled=patched.has(id);
  $('patch').textContent=patched.has(id)?'Already patched':'Patch this hole';
  scene('fix');
}
function markPatched(id) {
  patched.add(id);
  lastPatched=review.team.queue.find(r=>r.findingId===id);
  renderQueue();
}
function finish() {
  const count=review.team.queue.length;
  $('done-title').textContent=count?'Same road. Now it has a shield.':'No holes in this one.';
  $('done-text').textContent=count
    ?'You marked every sample finding as patched. Review the suggested changes in your own test build and check each one before release.'
    :'These checks found no indicators in this sample. That does not prove a real site is secure.';
  $('request-after').textContent=requestLine(describeExample('healthy'));
  scene('done');
}
function backToGlobe() {
  if(patched.size===review.team.queue.length) return finish();
  renderGlobe();scene('patch');
}
function reset() {
  studio.reset();
  review=null;open=lastPatched=null;patched.clear();
  page=currentPage();
  scene('start',false);
  $('log').replaceChildren();
  $('findings').replaceChildren();
  $('fix-coach').open=false;
  for(const id of ['fix-why','fix-verify','fix-context','fix-links']) $(id).textContent='';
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
    const detail=create('details'), body=create('div'), heading=create('summary'),severity=create('span',row.severity);
    severity.dataset.level=row.severity;
    heading.append(severity,create('b',row.title));
    const finding=review.audit.findings.find(f=>f.id===row.findingId);
    const guidance=review.guidance.entries.find(g=>g.findingId===row.findingId);
    body.className='detail';
    const fix=create('p');
    fix.append(create('strong','Suggested fix · '),row.recommendation);
    const note=review.explanations.find(entry=>entry.id===finding.id);
    const verify=create('p');
    verify.append(create('strong','Check · '),note.verify);
    body.append(create('p',finding.evidence),create('p',note.why),fix,verify,
      create('small',[finding.id, ...guidance.references.map(ref=>ref.knowledgeId+' '+ref.title)].join(', ')));
    detail.append(heading,body);
    detail.dataset.finding=finding.id;
    if(patched.has(finding.id)) heading.append(create('em','Patched'));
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
    if(!count) item.className='zero';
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
    backToGlobe();
    const result=await executeGraph(site,review,options());
    const agents=new Set(result.steps.filter(s=>s.kind==='agent').map(s=>s.name));
    const reads=result.steps.filter(s=>s.name==='website_read_review').length;
    $('calls').textContent=agents.size+' agents invoked · '+reads+' site reads';
    studio.present(review,result);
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
  $('mode').textContent=live?'OpenAI API, approval per request':'Browser mock, no key required';
  if(site) reset();
};
$('next-eye').onclick=()=>openEye(review.team.queue.find(r=>!patched.has(r.findingId)).findingId);
$('patch-all').onclick=()=>{for(const row of review.team.queue) patched.add(row.findingId);renderQueue();finish();};
$('patch').onclick=()=>{markPatched(open);backToGlobe();};
$('back').onclick=backToGlobe;
$('again').onclick=()=>{reset();$('run').focus();};
$('copy').onclick=async()=>{
  try {await navigator.clipboard.writeText($('fix-after').querySelector('pre').textContent);$('copy').textContent='Copied';}
  catch {$('copy').textContent='Select the text to copy';}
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
drawOrbit($('orbit'));drawCloseUp($('closeup'));drawRoad($('road'));
followPointer($('stage'));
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
