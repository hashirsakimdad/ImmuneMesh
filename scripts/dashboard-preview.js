// Synthetic data for the disconnected preview. No credentials or network access.
const $ = id => document.getElementById(id);
let snapshot=null, trustReport=null, memoryReport=null, revokeId=null;
const online=true;
const agents=[], log=[];
let serial=0;
const reviews={}, decisionEvidence={};
const incidents=[];
function simulate(codes,age=0){
  const created=Math.floor(Date.now()/1000)-age;
  incidents.unshift({codes,created,revision:1,status:'open',id:'demo-'+String(incidents.length+1).padStart(6,'0'),
    history:[{role:'browser',status:'open',at:created}]});
}
function resetDesk(){
  desk.clear();
  reports.clear();
  incidents.length=0;
  for(const days of [6,5,5,4,4,4,2,1,1]){
    simulate([days%2?'IM-003':'IM-005'],days*86400);
    const row=incidents[0];
    row.history.push({at:row.created+420,role:'analyst',status:'investigating'});
    if(days!==2)row.history.push({at:row.created+days*900,role:'analyst',status:'resolved'});
    row.priority={label:days%2?'urgent':'routine',at:row.created+420,role:'analyst',version:1};
    row.status=row.history.at(-1).status;
    row.revision=row.history.length;
  }
  simulate(['IM-005'],7200);
  simulate(['IM-003','IM-002'],1800);
}
function operate(path,method,data){
  if(path==='demo-add'){
    if(incidents.length>=128)return;
    simulate([incidents.length%2?'IM-001':'IM-007']);
  }else{
    const row=incidents.find(r=>r.id===data.id);
    if(!row||data.revision!==row.revision)return;
    if(path==='demo-preview'){
      const label=row.priority?.label;
      const priority=label && label!=='clear'?label:'unassigned';
      desk.notification(data,{message:'ImmuneMesh case #'+row.id.slice(-6)+' · '+row.status+' · '+priority+' · '+row.codes.length+' indicator(s)'});
      return;
    }
    if(path==='demo-priority'){
      if((row.priority?.version||0)!==data.version)return;
      row.priority={label:data.label,at:Math.floor(Date.now()/1000),role:'admin',version:data.version+1};
      draw();
      return;
    }
    row.revision++;
    row.status=data.status;
    row.history.push({at:Math.floor(Date.now()/1000),role:'admin',status:data.status});
    row.history=row.history.slice(-16);
  }
  draw();
}
function saveReview({target,status}) {
  if (status === 'clear') delete reviews[target];
  else reviews[target]=status;
  draw();
}
function record(agent,kind,at=Math.floor(Date.now()/1000)) {
  log.push({agentId:agent.agentId,kind,at,id:++serial});
  const meta = {authority:'demo'};
  if (kind==='register') meta.sequence=1;
  if (kind==='consent') Object.assign(meta,{sequence:2,read:agent.readConsent,publish:agent.publishConsent,until:agent.consentUntil});
  if (kind==='read'||kind==='publish') Object.assign(meta,{sequence:3,grant:2,until:agent.consentUntil});
  if (kind==='publish') meta.expires=agent.publicationUntil;
  decisionEvidence[serial]=meta;
  if(log.length>128){
    const old=log.shift();
    delete decisionEvidence[old.id];
    delete reviews['event:'+old.id];
  }
}
const formatTime = seconds => seconds == null ? "—" : new Date(seconds * 1000).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});
function controls() {
  desk.controls(true);
  inspector.controls(true);
  $('seed').disabled = !$('authorize-demo').checked || agents.length > 61;
  $('run-trust').disabled = $('run-memory').disabled = false;
}
function addGroup() {
  if (agents.length > 61) return;
  const now = Math.floor(Date.now()/1000);
  for (let index = 0; index<3; index++) {
    const publishing = index!==2;
    agents.push({
      agentId:'demo-'+String(agents.length+1).padStart(2,'0')+'-local-'+(publishing?'publisher':'observer')+'-'+(agents.length+1),
      revoked:false, lastSequence:3, consentUntil:now+300, publishConsent:publishing, readConsent:!publishing,
      publishing, publicationUntil:publishing ? now+120 : null,
      categories:publishing ? ['IM-003',index ? 'IM-C001':'IM-H003'] : [],
    });
    const added = agents.at(-1);
    for(const kind of ['register','consent',publishing?'publish':'read']) record(added,kind,now);
  }
  $('authorize-demo').checked=false;
  $('find').value=''; $('filter').value='all';
  draw();
}
function draw() {
  const active=agents.filter(a=>a.publishing);
  const indicators=['IM-003','IM-C001','IM-H003'].map(indicatorId=>({
    indicatorId, agents:active.filter(a=>a.categories.includes(indicatorId)).length,
  })).filter(i=>i.agents);
  render({simulated:true,role:'admin',incidents:incidents.map(r=>({...r})),reviews:{...reviews},decisionEvidence:{...decisionEvidence},events:log.slice(),meshId:'offline-demo',maxAgents:64,agents,indicators,serverTime:Date.now()/1000,
    registeredAgents:agents.length,activePublishingAgents:active.length,
    consentedAgents:agents.filter(a=>a.readConsent||a.publishConsent).length,
    revokedAgents:agents.filter(a=>a.revoked).length});
  $('updated').textContent='Offline preview · Synthetic data only';
}
function removeGrants(a) {
  Object.assign(a,{publishConsent:false,readConsent:false,publishing:false,publicationUntil:null,consentUntil:null});
}
setInterval(()=>{
  const now = Date.now()/1000;
  let changed = false;
  for(const a of agents) {
    if (a.publishing && a.publicationUntil<=now) {
      record(a,'publication-expired',a.publicationUntil);
      a.publishing=false; a.publicationUntil=null; changed=true;
    }
    if (a.consentUntil && a.consentUntil<=now) {
      record(a,'consent-expired',a.consentUntil);
      removeGrants(a); changed=true;
    }
  }
  if (changed) draw();
},1000);

// INSERT CONSOLE UI

const auditPreview=createAudit(document,{demo:true});
$('audit-refresh').onclick=()=>{
  auditPreview.clear();
  auditPreview.render(sample.audit);
};
auditPreview.render(sample.audit);

$('authorize-demo').onchange=controls;
$('seed').onclick=()=>{if(!$('seed').disabled){addGroup();$('flow').scrollIntoView()}};
$('cancel-revoke').onclick=()=>$('revoke-dialog').close('cancel');
$('confirm-revoke').onclick=()=>$('revoke-dialog').close('confirm');
$('revoke-dialog').onclose=()=>{
  if ($('revoke-dialog').returnValue==='confirm') {
    const a=agents.find(a=>a.agentId===revokeId);
    if(a) {a.revoked=true;removeGrants(a);record(a,'revoke');draw()}
  }
  revokeId=null;
};
$('run-trust').onclick=()=>renderTrust(sample.trust);
$('run-memory').onclick=()=>renderMemory(sample.memory);
$('trust-scenario').onchange=renderTrustScenario;
$('memory-scenario').onchange=fillMemoryScenario;
$('refresh').onclick=()=>{
  clearFlow();
  $('audit-refresh').onclick();
  resetDesk();
  agents.length=log.length=serial=0;
  for (const part of [reviews,decisionEvidence]) for (const key of Object.keys(part)) delete part[key];
  draw();
  addGroup();
  for(const lab of ['trust','memory']){$(lab+'-results').hidden=true;$(lab+'-empty').hidden=false}
};
resetDesk();
draw();
addGroup();
