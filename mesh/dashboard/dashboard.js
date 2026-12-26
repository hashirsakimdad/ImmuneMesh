import { createAudit } from './audit.js';
import { createReports } from './reports.js';
import { createDesk } from './incidents.js';
import { createDecisionInspector, guidance } from './decisions.js';
/** Same-origin operator console. Tokens and data are held only in this tab's memory. */
const $ = id => document.getElementById(id);
let stream = null;
let lastFrame = 0;
function startStream() {
  if (typeof WebSocket === 'undefined' || stream || !token) return;
  const socket = new WebSocket('ws://' + location.host + '/console/stream');
  stream = socket;
  lastFrame = Date.now();
  socket.onopen = () => {
    if (stream === socket && token) socket.send(JSON.stringify({token}));
  };
  socket.onmessage = event => {
    if (socket !== stream || !token) return;
    lastFrame = Date.now();
    if (busy) { lastFrame = 0; return; }
    if (online) {
      render(JSON.parse(event.data));
      $('updated').textContent = 'Live · WebSocket · ' + formatTime(snapshot.serverTime);
    }
  };
  socket.onclose = event => {
    if (stream !== socket) return;
    stream = null;
    if (event.code === 1008) lock('Stream authorization expired.', true);
    else $('updated').textContent = 'Reconnecting · HTTP fallback';
  };
}
function stopStream() {
  const old = stream;
  stream = null;
  old?.close();
}
let token = null;
let snapshot = null;
let trustReport = null;
let memoryReport = null;
let generation = 0;
let busy = false;
let online = false;
let revokeId = null;
let requestController = null;
const formatTime = seconds => seconds == null ? "—" : new Date(seconds * 1000).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});

function notice(message, error=false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
}
function controls() {
  const role=snapshot?.role||'admin';
  const admin=role==='admin';
  $('access-panel').hidden=!snapshot || !admin;
  $('audit-panel').hidden=snapshot?.role!=='admin';
  if($('audit-panel').hidden && $('audit-panel').open){
    $('audit-panel').open=false;
    clearAudit();
  }
  $('issue-token').disabled=$('revoke-token').disabled=$('access-role').disabled=busy||!online||!admin;
  $('demo').hidden=!admin;
  $('purge').hidden=!admin;
  $('purge').disabled=!admin || busy || !online || !snapshot?.revokedAgents;
  $('pair').hidden=!admin;
  desk.controls(Boolean(snapshot && online && !busy && role!=='viewer'));
  inspector.controls(Boolean(snapshot && online && !busy && role!=='viewer'));
  $('login-btn').disabled=$('unlock-btn').disabled=busy;
  $('operator-submit').disabled=$('load-operators').disabled=busy||!online||!admin;
  $('terminal-grants').hidden=Boolean(signedIn);
  $('security-panel').hidden=!snapshot||!signedIn;
  $('reset-submit').disabled=busy;
  for(const id of ['change-submit','load-sessions','end-others','factor-action','factor-disable','factor-enable','factor-cancel'])$(id).disabled=busy||!online||!signedIn;
  $('recovery-user').disabled=busy||!online;
  $('recovery-issue').disabled=$('recovery-cancel').disabled=busy||!online||!$('recovery-user').value;
  for (const id of ['refresh','new-group']) $(id).hidden = !snapshot;
  $('new-group').hidden=!snapshot||!admin;
  if (!online && members.length) run(false);
  $('refresh').disabled = busy;
  $('run-trust').disabled = busy || !online;
  $('run-memory').disabled = busy || !online;
  $('seed').disabled = !admin || busy || !online || !$('authorize-demo').checked || !snapshot || snapshot.registeredAgents > snapshot.maxAgents - 3;
  for (const btn of $('agent-rows').querySelectorAll('button')) btn.disabled = busy || !online || !admin;
}
function cell(row, value, cls) {
  const td = document.createElement('td');
  if (cls) td.className = cls;
  td.textContent = value;
  row.append(td);
  return td;
}
const paths={
  publish:'M13.7 12a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 1 1 3.4 0M8 8a5.7 5.7 0 0 0 0 8m8 0a5.7 5.7 0 0 0 0-8M5 5a10 10 0 0 0 0 14m14 0a10 10 0 0 0 0-14',
  moon:'M21 14A9.4 9.4 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  eye:'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
};
function icon(name,size=19){
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>'
}
function logo(id,size){
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 64 64">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2=".87" y2=".85"><stop stop-color="#43f5ee"/><stop offset=".48" stop-color="#619cff"/><stop offset="1" stop-color="#a17aff"/></linearGradient></defs>
  <path fill="url(#${id})" d="M32 1 59 12v18Q58 50 32 63 6 50 5 30V12Z"/>
  <path fill="#171c46" d="M32 8 53 16v14q-1 16-21 26Q12 46 11 30V16Z"/>
  <path d="M19 36V21l13 12 13-12v15L32 47Z" stroke="url(#${id})" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <g fill="#77f3ff"><circle cx="19" cy="21" r="3.6"/><circle cx="45" cy="21" r="3.6"/></g><circle cx="32" cy="33" r="4" fill="white"/>
  </svg>`;
}
// One timeline drives the graph and the playback controls. No network traffic.
const cycle=7200, steps=[0,.4,.62];
let design='signal', nightMode=false;
const schemes={
  signal:['#ffce78','#56ebc1','#63caff','#71eed4','#0a171d','#10292e','#13463f','#0d282c','#112b30','#edfffb','#64e6cd','#83d3cd'],
  canvas:['#a55211','#007e70','#2763ce','#6154dc','#f8faff','#eef2fc','#e5e7ff','#ffffff','#ffffff','#182745','#8476ea','#7485b8'],
  orbit:['#c6a1ff','#42ecd5','#59bbff','#ada0ff','#101735','#18234a','#333076','#202256','#122344','#f6f8ff','#9e9aff','#a1b6ff']
};
function sceneColors(){
  if(nightMode)return design==='signal'?schemes.signal:schemes.orbit;
  const c=schemes.canvas.slice();
  if(design==='signal'){c[3]='#007861';c[4]='#f4fffc';c[5]='#eafff9';c[6]='#ccf6ec';c[10]='#229688'}
  return c;
}
function phaseAt(u){return u<steps[1]?0:u<steps[2]?1:2}
function layoutFor(compact){
  return compact
    ?{w:360,h:382,points:[[180,300],[74,55],[286,55],[180,167]]}
    :{w:720,h:310,points:[[610,143],[110,68],[110,221],[360,143]]};
}
function makeScene(group,compact){
  const {w,h,points}=layoutFor(compact),[cx,cy]=points[3];
  const tones=sceneColors(),palette=tones.slice(0,4);
  const all=[...group,{alias:'ImmuneMesh'}];
  const gradient=(id,c)=>'<radialGradient id="'+id+'"><stop stop-color="'+c+'" stop-opacity=".42"/><stop offset="1" stop-color="'+c+'" stop-opacity="0"/></radialGradient>';
  let rings='',routes='',nodes='',dots='';
  for(let i=0;i<(design==="orbit"?36:0);i++){
    const x=(17+137*i)%w,y=(33+59*i)%h;
    dots+='<circle cx="'+x+'" cy="'+y+'" r="'+(i%3===0?1.55:.9)+'" fill="'+tones[11]+'"  opacity="'+(.2+.1*(i%4))+'"/>';
  }
  const size=compact ? .82 : 1;
  for(let i=0;i<4;i++){
    const r=(65+i*32)*size;
    rings+='<circle r="'+r+'" fill="none" stroke="'+tones[11]+'"  stroke-opacity="'+(.22-i*.04)+'" stroke-dasharray="'+(i%2?'2 6':'none')+'"/>';
  }
  for(const [i,a] of all.entries()){
    if(!a)continue;
    const core=i===3,c=palette[i],r=core?43:27;
    const label=a.alias;
    if(!core){
      routes+=`<g id="link${i}" fill="none" stroke-linecap="round">
        <path id="haze${i}" stroke="${c}" stroke-width="9" opacity=".055"/>
        <path id="line${i}" stroke="${c}" stroke-width="1.6" opacity=".45"/>
        <path id="guides${i}" stroke="${c}" stroke-width="2.2" stroke-dasharray="1 11" opacity=".75"/>
        <g id="beam${i}"><path id="trail${i}" stroke="${c}" stroke-width="3"/>
        <g id="packet${i}"><circle r="22" fill="url(#glow${i})"/><circle r="6.7" fill="${c}" opacity=".66"/><circle r="4" fill="white"/></g></g></g>`;
    }
    nodes+=`<g id="node${i}" role="button" tabindex="0" aria-pressed="false" aria-label="Inspect ${label}" class="peer">
      <circle r="${core?102:60}" fill="url(#glow${i})" opacity=".68" pointer-events="none"/>
      <circle id="pulse${i}" r="${r+6}" fill="none" stroke="${c}" stroke-width="1.3" pointer-events="none"/>
      <circle class="outline" r="${r+7}" stroke="${c}" stroke-opacity=".35" fill="${c}" fill-opacity=".09" stroke-width="1.25"/>
      <circle class="disc" r="${r}" fill="${core?tones[7]:tones[8]}" stroke="${c}" stroke-width="1.75"/>
      ${core?'<g transform="translate(-29 -29)">'+logo('hub',58)+'</g>':'<g transform="translate(-13 -13)">'+icon(a.publishing?'publish':'eye',26).replace('currentColor',c)+'</g><circle cx="20" cy="-19" r="5.5" fill="'+c+'" stroke="'+tones[4]+'"  stroke-width="2"/>'}
      <text y="${core?80:r+26}" text-anchor="middle" fill="${tones[9]}" font-size="${compact?13:15}" font-family="Inter,Arial,sans-serif" font-weight="600">${label}</text>
      </g>`;
  }
  return `<svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" aria-label="Select a node to inspect it" role="group">
  <defs>${palette.map((c,i)=>gradient('glow'+i,c)).join('')}
  <pattern id="sky-grid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".95" fill="${tones[11]}" opacity=".19"/></pattern>
  <radialGradient id="space"><stop stop-color="${tones[6]}"/><stop offset=".62" stop-color="${tones[5]}"/><stop offset="1" stop-color="${tones[4]}"/></radialGradient></defs>
  <rect width="${w}" height="${h}" fill="url(#space)"/><rect width="${w}" height="${h}" fill="url(#sky-grid)"/>${dots}
  <g transform="translate(${cx} ${cy})">${rings}
  <g id="rotor"><circle r="55" fill="none" stroke="${tones[10]}" stroke-width="2" stroke-dasharray="49 24 4 96" opacity=".86"/>
  <circle cx="55" r="3" fill="#e0dfff"/><circle cx="-55" r="3" fill="#8ce9ff"/></g></g>
  ${routes}${nodes}</svg>`;
}
function frame(group,compact,u,selected,put,cue=null){
  const {points}=layoutFor(compact);
  const angle=u*2*Math.PI;
  const hasData=group.some(a=>a?.publishing), read=hasData&&group[0]?.readConsent;
  const stage=phaseAt(u);
  put('rotor','transform','rotate('+((cue ? 0 : u)*360)+')');
  const pts=points.map(([x,y],i)=>{
    if(i!==3&&!group[i])return [x,y];
    const swing=cue||i===3?0:(compact?3:6);
    const pos=[x+swing*Math.cos(angle+i),y+swing*Math.sin(2*angle+i)];
    put('node'+i,'transform','translate('+pos.join(' ')+')');
    put('node'+i,'aria-pressed',String(selected===i));
    const on=cue ? i===cue.slot : i===3?(stage===1&&hasData):i===0?(read&&stage===2):(group[i].publishing&&stage===0);
    const f=cue ? u : (u*4+i*.15)%1;
    put('pulse'+i,'r',(i===3?50:33)+f*19);
    put('pulse'+i,'opacity',on?(1-f)*.8:0);
    return pos;
  });
  group.forEach((a,i)=>{
    if(!a)return;
    const transfer=cue && cue.slot===i && ['publish','read'].includes(cue.kind);
    const connected=transfer || (!a.temporary && (i===0?read:a.publishing));
    put('link'+i,'opacity',connected?(selected===3||selected===i?1:.28):0);
    if(!connected)return;
    const [x,y]=pts[i===0?3:i],[ex,ey]=pts[i===0?0:3];
    const dx=ex-x,dy=ey-y;
    const p1=compact?[x+(i===0?104:dx*.85),y+dy*.05]:[x+dx*.53,y];
    const p2=compact?[ex+(i===0?104:0),ey-dy*.5]:[ex-dx*.53,ey];
    const at=t=>{
      const k=1-t;
      return [k*k*k*x+3*k*k*t*p1[0]+3*k*t*t*p2[0]+t*t*t*ex,k*k*k*y+3*k*k*t*p1[1]+3*k*t*t*p2[1]+t*t*t*ey];
    };
    const path='M'+[x,y]+' C'+p1+' '+p2+' '+[ex,ey];
    for(const name of ['line','haze','guides'])put(name+i,'d',path);
    put('guides'+i,'stroke-dashoffset',cue && !transfer ? 0 : -u*96);
    const t=cue ? u : i===0?(u-.62)/.38:(u-(i===2 ? .045 : 0))/.355;
    const active=cue ? transfer && u<1 : t>=0&&t<=1;
    put('beam'+i,'opacity',active?1:0);
    if(!active)return;
    const v=.08+t*.84;
    put('packet'+i,'transform','translate('+at(v).join(' ')+')');
    put('trail'+i,'d',Array.from({length:9},(_,j)=>(j?'L':'M')+at(Math.max(0,v-.018*(8-j)))).join(' '));
  });
}
function topic(id) {
  const color = id.startsWith('IM-C') ? 'aqua' : id.startsWith('IM-H') ? 'orange' : 'violet';
  return [guidance[id]?.[0] || 'Synthetic indicator',color];
}
const reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
const narrow=window.matchMedia('(max-width: 580px)');
let members=[],selected=3,elapsed=0,speed=1,playing=false;
let ticket=0,previous=null,phaseKey='',cache={},inView=true;
// Live and replay share the operator's ordered event records. The optional
// Guide is the only mode that generates a looping illustrative exchange.
const kinds = {
  register:['Registered','access','blue'], consent:['Consent updated','access','violet'],
  publish:['Published','data','aqua'], read:['Summary read','data','blue'],
  subscribe:['Subscribed','stream','aqua'], disconnect:['Disconnected','stream','orange'],
  revoke:['Revoked','access','rose'], 'publication-expired':['Publication expired','data','orange'],
  'consent-expired':['Consent expired','access','orange'],
};
let mode = 'live', recent = [], queue = [], index = 0, highWater = 0, session = null;
let gap = false, focusSlot = -1, highlighted = null, baseMembers = [];
const currentEvent = () => queue[index];
const duration = e => ['read','publish'].includes(e?.kind) ? 1350 : 650;
const agentStatus = a => a.revoked ? 'revoked' :
  snapshot.agentStatus?.[a.agentId] || (a.publishing ? 'active' : 'idle');
const shortId = id => id.slice(0,8)+'…'+id.slice(-4);

function filteredEvents() {
  const type = $('event-filter').value || 'all';
  return recent.filter(e => type === 'all' || kinds[e.kind][1] === type);
}
function highlight(id) {
  if (highlighted?.dataset.event === String(id)) return;
  if (highlighted) highlighted.setAttribute('aria-current','false');
  highlighted = null;
  if (!id) return;
  for (const li of $('event-list').children) {
    const button = li.children[0];
    if (button.dataset.event === String(id)) {
      highlighted = button;
      button.setAttribute('aria-current','true');
      break;
    }
  }
}
function renderEvents() {
  const entries = filteredEvents();
  $('event-count').textContent = entries.length;
  $('replay-all').disabled = !online || !entries.length;
  $('events-empty').hidden = entries.length > 0;
  $('events-empty').textContent = recent.length ? 'No matching events.' : 'No activity yet.';
  $('history-note').textContent = (gap ? 'Some events were missed. ' : '') +
    'Latest 128 session events. Select a row to pause on that event.';
  const list = $('event-list');
  highlighted = null;
  list.replaceChildren();
  for (const e of entries.reverse()) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const [label,,color] = kinds[e.kind];
    button.dataset.event = String(e.id);
    button.className = color;
    button.title = e.agentId;
    for (const [tag, text] of [['code','#'+e.id],['time',formatTime(e.at)],
      ['b',label],['code',shortId(e.agentId)],['span','Inspect ↗']]) {
      const el = document.createElement(tag);
      el.textContent = text;
      button.append(el);
    }
    button.onclick = () => {
      replay(filteredEvents(),e.id);
      inspector.showEvent(e.id);
      $('decision').scrollIntoView({block:'nearest'});
    };
    item.append(button);
    list.append(item);
  }
  highlight(currentEvent()?.id);
  inspector.markRows();
}
function ingestEvents(s) {
  const first = session !== s.meshId;
  if (first) {
    clearFlow();
    session = s.meshId;
    mode = Array.isArray(s.events) ? 'live' : 'guide';
  }
  const records = (s.events || []).slice(-128).filter(e =>
    Object.hasOwn(kinds,e.kind) && Number.isSafeInteger(e.id) && e.id > 0);
  const added = records.filter(e => e.id > highWater);
  if (!first && !added.length) return;
  if (added.length && !first && added[0].id > highWater + 1) gap = true;
  highWater = records.at(-1)?.id || 0;
  recent = records;
  // Snapshot heartbeats and unlocking never animate old records as new.
  if (mode === 'live' && !first && !reduceMotion.matches && !document.hidden) {
    queue = queue.slice(index).concat(added);
    index = 0;
    if (queue.length > 12) {
      queue = queue.slice(-12);
      elapsed = 0;
    }
  }
  renderEvents();
}

// Keep current role assignments underneath playback. Add a temporary node
// for a former participant or an identity on another page, without changing
// the registry, permissions or mesh counts.
function syncScene() {
  if (!baseMembers.length) return;
  const e = currentEvent();
  const next = baseMembers.slice();
  focusSlot = -1;
  if (e) {
    const outbound = ['read','subscribe','disconnect'].includes(e.kind);
    focusSlot = next.findIndex((a,i) => a?.agentId === e.agentId &&
      (e.kind === 'publish' ? i > 0 : outbound ? i === 0 : true));
    if (focusSlot < 0) {
      focusSlot = outbound ? 0 : !next[1] ? 1 : 2;
      const n = snapshot.agents.findIndex(a => a.agentId === e.agentId) + 1;
      next[focusSlot] = {agentId:e.agentId,alias:n ? 'Agent '+n : 'Agent',
        readConsent:outbound,publishing:e.kind==='publish',temporary:true};
    }
  }
  const key = JSON.stringify(next);
  if (key !== topologyKey) {
    if (!members[selected] || members[selected].agentId !== next[selected]?.agentId) selected = 3;
    members = next;
    topologyKey = key;
    if (mode === 'guide') elapsed = 0;
    buildScene();
  } else {
    phaseKey = '';
    inspect(selected);
  }
}
function setMode(next) {
  run(false);
  mode = next;
  queue = [];
  index = elapsed = 0;
  pausedByUser = false;
  syncScene();
  run(mode === 'guide' && !reduceMotion.matches);
}
function replay(records, id) {
  if (!records.length || !online) return;
  run(false);
  mode = 'replay';
  queue = records.slice();
  index = Math.max(0,queue.findIndex(e => e.id === id));
  elapsed = id ? duration(currentEvent()) / 2 : 0;
  syncScene();
  run(!id);
}
$('event-filter').onchange = renderEvents;
$('live-mode').onclick = () => setMode('live');
$('guide-mode').onclick = () => setMode('guide');
$('replay-mode').onclick = () => replay(recent);
$('replay-all').onclick = () => {
  replay(filteredEvents());
  $('flow').scrollIntoView();
};
function canFlow() {
  return online && (mode === 'guide' ? members.some(a=>a?.publishing) : !!currentEvent());
}
function eventControls() {
  for (const name of ['live','replay','guide']) {
    $(name+'-mode').setAttribute('aria-pressed',String(mode === name));
  }
  $('stages').hidden = mode !== 'guide';
  $('event-strip').hidden = mode === 'guide';
  $('player').hidden = mode === 'live';
  $('replay-mode').disabled = !online || !recent.length;
  $('replay-all').disabled = !online || !filteredEvents().length;
  const e = currentEvent(), detail = e || recent.at(-1);
  $('event-kind').textContent = e ? kinds[e.kind][0] : detail ? 'Latest event' : 'Monitoring';
  $('event-label').textContent = detail ? '#'+detail.id+' · '+(e ? formatTime(detail.at) : kinds[detail.kind][0])+' · '+shortId(detail.agentId) : '';
  highlight(e?.id);
}
function advance(delta) {
  elapsed += delta;
  if (mode === 'guide') elapsed %= cycle;
  else if (elapsed >= duration(currentEvent())) {
    if (index + 1 < queue.length) {
      elapsed -= duration(currentEvent());
      index++;
      syncScene();
    } else if (mode === 'live') setMode('live');
    else {
      elapsed = duration(currentEvent());
      run(false);
    }
  }
}
// Coordinates are stored as fractions of the original SVG viewport so the
// same bounded zoom works on the compact and landscape layouts.
const diagram = $('diagram');
let zoom = 1, panX = 0, panY = 0, drag = null;
function viewport(scale=zoom, x=panX, y=panY) {
  zoom = Math.max(1,Math.min(3,scale));
  const edge = (1-1/zoom)/2;
  panX = Math.min(edge,Math.max(-edge,x));
  panY = Math.min(edge,Math.max(-edge,y));
  const {w,h} = layoutFor(narrow.matches);
  diagram.firstElementChild?.setAttribute('viewBox',
    [w*(edge+panX), h*(edge+panY), w/zoom, h/zoom].join(' '));
  diagram.classList.toggle('zoomed',zoom>1);
  $('zoom-fit').textContent = Math.round(100*zoom)+'%';
  $('zoom-out').disabled = zoom === 1;
  $('zoom-in').disabled = zoom === 3;
}
$('zoom-in').onclick = () => viewport(zoom+.25);
$('zoom-out').onclick = () => viewport(zoom-.25);
$('zoom-fit').onclick = () => viewport(1,0,0);
diagram.onkeydown = event => {
  const keys = {
    '+': $('zoom-in').onclick, '=': $('zoom-in').onclick, '-': $('zoom-out').onclick,
    Home: $('zoom-fit').onclick,
    ArrowUp: () => viewport(zoom,panX,panY-.06),
    ArrowDown: () => viewport(zoom,panX,panY+.06),
    ArrowLeft: () => viewport(zoom,panX-.06,panY),
    ArrowRight: () => viewport(zoom,panX+.06,panY)
  };
  if (!Object.hasOwn(keys,event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  keys[event.key]();
};
diagram.onpointerdown = event => {
  if (zoom===1 || event.button!==0 || event.target.closest('.peer') || drag) return;
  const box = diagram.firstElementChild.getBoundingClientRect();
  const {w,h} = layoutFor(narrow.matches);
  const unit = Math.min(box.width/w,box.height/h)*zoom;
  if (!unit) return;
  drag = {id:event.pointerId,x:event.clientX,y:event.clientY,panX,panY,w:w*unit,h:h*unit};
  diagram.setPointerCapture(drag.id);
  diagram.classList.add('panning');
};
diagram.onpointermove = event => {
  if (event.pointerId !== drag?.id) return;
  viewport(zoom,drag.panX-(event.clientX-drag.x)/drag.w,drag.panY-(event.clientY-drag.y)/drag.h);
};
diagram.onpointerup = diagram.onpointercancel = diagram.onlostpointercapture = event => {
  if (drag?.id !== event.pointerId) return;
  drag = null;
  diagram.classList.remove('panning');
};

function put(name,key,value){
  const el=cache[name]||(cache[name]=$(name));
  if(el)el.setAttribute(key,value);
}
function describe() {
  if (!online) return 'Playback stopped. Refresh the snapshot to reconnect.';
  if (mode === 'replay') return 'Replay · '+(index+1)+' of '+queue.length+' · Registry and totals remain current.';
  if (mode === 'live') {
    if (currentEvent()) return 'Live · Showing activity in event order.';
    if (!recent.length) return 'Waiting for activity. Add demo agents to begin.';
    return 'Last event at '+formatTime(recent.at(-1).at)+' · Waiting for new activity.';
  }
  if (!canFlow()) return 'Guide · Add publishers to illustrate an exchange.';
  const stage = phaseAt(elapsed/cycle);
  if (stage === 0) return 'Publishers send synthetic indicators to the mesh.';
  if (stage === 1) return 'The mesh combines active reports across identities.';
  return members[0] ? 'An observer can read the combined summary.' : 'No current read grant.';
}
function paint(){
  if(!members.length)return;
  const e=currentEvent(), guide=mode==='guide';
  const u=guide ? elapsed/cycle : e ? Math.min(1,elapsed/duration(e)) : 0;
  const stage=phaseAt(u);
  frame(members,narrow.matches,u,selected,put,guide ? null : {slot:focusSlot,kind:e?.kind});
  const progress=guide ? u : e ? (index+u)/queue.length : 0;
  $('scrub').value=String(guide ? Math.floor(elapsed) : Math.min(cycle-1,Math.round(progress*cycle)));
  $('scrub').style.setProperty('--played',progress*100+'%');
  const key=[mode,guide?stage:e?.id,playing,canFlow(),online,highWater].join('-');
  if(key===phaseKey)return;
  phaseKey=key;
  eventControls();
  const msg=(guide?'Illustration · ':'')+describe();
  $('scrub').setAttribute('aria-label',guide?'Guide timeline':'Event replay timeline');
  $('status-line').textContent=msg;
  $('scrub').setAttribute('aria-valuetext',msg);
  $('play').disabled=$('scrub').disabled=$('restart').disabled=$('speed').disabled=!canFlow();
  $('play').innerHTML=playing?'<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><rect x="4" y="3" width="3.5" height="12" rx="1"/><rect x="11" y="3" width="3.5" height="12" rx="1"/></svg>':'<svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><path d="M4 2 16 9 4 16Z"/></svg>';
  $('play').title=playing?'Pause animation':'Play animation';
  $('play').setAttribute('aria-label',$('play').title);
  $('run-state').textContent=!online?'Stale':mode==='live'?'Live':canFlow()?playing?(guide?'Playing':'Replay'):'Paused':'Idle';
  $('run-state').className=(playing||mode==='live')&&online?'running':'';
  steps.forEach((_,i)=>{
    $('step'+i).setAttribute('aria-pressed',String(stage===i&&canFlow()));
    $('step'+i).disabled=!canFlow();
  });
}
function schedule(){
  if(playing&&inView&&!document.hidden&&!ticket)ticket=requestAnimationFrame(tick);
}
function tick(now){
  ticket=0;
  if(!playing||!inView||document.hidden){previous=null;return}
  if(previous!==null)advance(Math.min(100,now-previous)*(mode==='live'?1:speed));
  if(!playing)return;
  previous=now;
  paint();schedule();
}
function run(value){
  playing=value&&canFlow();
  if(ticket)cancelAnimationFrame(ticket);
  ticket=0;previous=null;
  paint();schedule();
}
function jump(i){
  pausedByUser=true;
  elapsed=Math.round(((steps[i+1]||1)+steps[i])*cycle/2);
  run(false);
}
$('play').onclick=()=>{
  if (!playing && mode==='replay' && elapsed>=duration(currentEvent())) {
    index=elapsed=0;
    syncScene();
  }
  pausedByUser=playing;
  run(!playing);
};
$('restart').onclick=()=>{
  pausedByUser=false;
  index=elapsed=0;
  syncScene();
  run(true);
};
$('scrub').oninput=()=>{
  pausedByUser=true;
  const v=Number($('scrub').value);
  if (mode==='guide') elapsed=v;
  else if (queue.length) {
    const position=v*queue.length/cycle;
    index=Math.min(queue.length-1,Math.floor(position));
    elapsed=(position-index)*duration(currentEvent());
    syncScene();
  }
  run(false);
};
$('speed').onchange=()=>{speed=Number($('speed').value)};
steps.forEach((_,i)=>$('step'+i).onclick=()=>jump(i));
// The operator API discloses role flags and mesh totals only. These views
// illustrate role direction, never a packet trace or a pairing of identities.
function roleViews(agents) {
  const publishers = [], readers = [];
  for (const a of agents) {
    if (a.revoked) continue;
    if (a.publishing) publishers.push({agentId:a.agentId, publishing:true, alias:'Publisher '+(publishers.length+1)});
    if (a.readConsent) readers.push({agentId:a.agentId, readConsent:true, alias:'Observer '+(readers.length+1)});
  }
  const pairs = Math.ceil(publishers.length / 2);
  return Array.from({length:Math.max(1, pairs, readers.length)}, (_, n) => {
    const offset = 2 * (n % (pairs || 1));
    return [readers[n % (readers.length || 1)], publishers[offset], publishers[offset+1]];
  });
}

function inspect(i) {
  if (!snapshot || (i !== 3 && !members[i])) return;
  selected = i;
  const a = members[i];
  const hub = i === 3;
  $('picked').textContent = hub ? 'ImmuneMesh' : a.alias;
  const row = !hub && snapshot.agents.find(r => r.agentId === a.agentId);
  const role = a?.temporary ? 'Event participant' : a?.readConsent ? 'Read access' : 'Publication';
  $('node-role').textContent = hub ? 'Mesh summary' : role + (row ? ' · '+agentStatus(row) : '');
  $('pick-icon').innerHTML = hub ? logo('detail-logo',36) : icon(a.readConsent?'eye':'publish',23);
  $('pick-icon').className = hub ? 'hub' : a.readConsent ? 'violet' : 'aqua';
  $('back-hub').hidden = $('to-agent').hidden = hub;
  $('node-info').textContent = hub
    ? (snapshot.registeredAgents ? 'Select a node to find its registry entry.' : 'Use Add agents to start a synthetic exchange.')
    : a.agentId.slice(0,14)+'…'+a.agentId.slice(-5)+' · Indicators below are mesh totals.';
  $('picked-codes').replaceChildren();
  for (const entry of snapshot.indicators.slice(0,3)) {
    const item = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = entry.indicatorId;
    const label = document.createElement('span');
    label.textContent = topic(entry.indicatorId)[0];
    item.append(code,label);
    $('picked-codes').append(item);
  }
  const more = snapshot.indicators.length - 3;
  $('no-codes').hidden = snapshot.indicators.length > 0 && more <= 0;
  $('no-codes').textContent = more > 0 ? more + ' more in Indicator distribution' : 'No active publications';
  paint();
}
$('to-agent').onclick = () => {
  const a = members[selected];
  if (a) showRegistry('all', a.agentId);
};
$('back-hub').onclick = () => inspect(3);

function buildScene() {
  if (!members.length) return;
  cache = {};
  phaseKey = '';
  // The SVG contains only local artwork and role labels generated by roleViews.
  $('diagram').innerHTML = makeScene(members, narrow.matches);
  viewport();
  for (let i=0; i<4; i++) {
    const node = $('node'+i);
    if (!node) continue;
    node.onclick = () => inspect(i);
    node.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        inspect(i);
      }
    };
  }
  inspect(selected);
}

let topologyKey = '', pausedByUser = false;
function syncFlow() {
  if (!snapshot) return;
  const pages = roleViews(snapshot.agents);
  const picker = $('group');
  const page = Math.min(Number(picker.value) || 0, pages.length - 1);
  if (picker.children.length !== pages.length) {
    picker.replaceChildren();
    pages.forEach((_, n) => {
      const option = document.createElement('option');
      option.value = String(n);
      option.textContent = 'View '+(n+1)+' / '+pages.length;
      picker.append(option);
    });
    picker.value = String(page);
  }
  picker.hidden = pages.length === 1;
  $('mesh-id').hidden = !picker.hidden;
  baseMembers = pages[page];
  syncScene();
  if (playing && !canFlow()) run(false);
  else if (mode !== 'replay' && !playing && canFlow() && !pausedByUser && !reduceMotion.matches) run(true);
}
$('group').onchange = syncFlow;
function clearFlow() {
  run(false);
  inspector.clear();
  mode = 'live';
  recent = []; queue = []; baseMembers = [];
  index = highWater = 0;
  session = highlighted = drag = null;
  focusSlot = -1;
  gap = false;
  diagram.classList.remove('panning');
  viewport(1,0,0);
  $('event-filter').value = 'all';
  $('group').value = '0';
  $('event-list').replaceChildren();
  for (const id of ['event-label','event-kind','event-count']) $(id).textContent = '';
  cache = {};
  members = [];
  selected = 3;
  elapsed = 0;
  speed = 1;
  pausedByUser = false;
  topologyKey = phaseKey = '';
  $('speed').value = '1';
  $('scrub').value = '0';
  $('scrub').setAttribute('aria-valuetext','');
  $('mesh-id').title = '';
  $('revoke-description').textContent = '';
  for (const id of ['diagram','group','pick-icon','picked-codes']) $(id).replaceChildren();
  for (const id of ['node-info','picked','node-role','status-line','no-codes','visible-count','capacity']) $(id).textContent = '';
  $('find').value = '';
  $('filter').value = 'all';
}
narrow.addEventListener('change', buildScene);
reduceMotion.addEventListener('change', () => {
  if (reduceMotion.matches) {
    if (mode === 'live') setMode('live');
    else run(false);
  }
});
document.addEventListener('visibilitychange', () => { previous = null; schedule(); });
if ('IntersectionObserver' in window) {
  new IntersectionObserver(entries => {
    inView = entries[0].isIntersecting;
    previous = null;
    schedule();
  }).observe($('diagram'));
}

function applyTheme(dark) {
  nightMode = dark;
  document.documentElement.classList.toggle('night',dark);
  $('theme').title = dark ? 'Use light theme' : 'Use dark theme';
  $('theme').setAttribute('aria-label',$('theme').title);
  $('theme').innerHTML = icon(dark?'sun':'moon');
  buildScene();
}
$('theme').onclick = () => applyTheme(!nightMode);
$('layout').onchange = () => {
  design = $('layout').value;
  document.documentElement.dataset.mode = design;
  applyTheme(design !== 'canvas');
};
applyTheme(true);

function activeSection() {
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === (location.hash || '#overview')) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', activeSection);
activeSection();

function renderRegistry() {
  if (!snapshot) return;
  $('agent-rows').replaceChildren();
  const q = $('find').value.trim().toLowerCase();
  const filter = $('filter').value || 'all';
  const rows = snapshot.agents.filter(a => {
    const match = {all:true, publishing:a.publishing, revoked:a.revoked, consented:a.publishConsent || a.readConsent};
    return (match[filter] || filter===agentStatus(a)) && a.agentId.toLowerCase().includes(q);
  });
  $('agents-empty').hidden = rows.length > 0;
  $('visible-count').textContent = rows.length;
  for (const a of rows) {
    const tr = document.createElement('tr');
    const id = cell(tr, a.agentId.slice(0,14) + '…' + a.agentId.slice(-5), 'identity');
    id.title = a.agentId;
    const status = document.createElement('span');
    const state = agentStatus(a);
    status.className = 'state '+state;
    status.textContent = state[0].toUpperCase()+state.slice(1);
    cell(tr, '').append(status);
    cell(tr, [a.publishConsent && 'Publish', a.readConsent && 'Read'].filter(Boolean).join(' + ') || '—');
    cell(tr, formatTime(a.consentUntil));
    cell(tr, a.publishing ? 'Until ' + formatTime(a.publicationUntil) : 'None');
    cell(tr, String(a.lastSequence));
    const action = cell(tr, '');
    if (!a.revoked && (snapshot.role||'admin')==='admin') {
      const button = document.createElement('button');
      button.textContent = 'Revoke';
      button.type = 'button';
      button.className = 'danger';
      button.setAttribute('aria-label', 'Revoke identity ' + a.agentId.slice(0,14));
      button.addEventListener('click', () => {
        revokeId = a.agentId;
        $('revoke-description').textContent = a.agentId;
        $('revoke-dialog').returnValue = '';
        $('revoke-dialog').showModal();
      });
      action.append(button);
    } else action.textContent = '—';
    $('agent-rows').append(tr);
  }
  controls();
}
function showRegistry(filter, id='') {
  $('filter').value = filter;
  $('find').value = id;
  renderRegistry();
  location.hash = 'registry';
  $('registry').scrollIntoView();
}
$('find').oninput = $('filter').onchange = renderRegistry;
$('clear').onclick = () => showRegistry('all');
for (const metric of document.querySelectorAll('.metric')) {
  metric.onclick = () => showRegistry(metric.dataset.filter);
}

function render(s) {
  ingestEvents(s);
  snapshot = s;
  desk.render(s);
  reports.render(s);
  $('role-label').textContent='Local · '+(s.role||'admin');
  inspector.snapshot({...s,events:recent});
  $('mesh-id').textContent = 'Mesh ' + s.meshId.slice(0,12);
  $('mesh-id').title = s.meshId;
  $('updated').textContent = 'Updated ' + formatTime(s.serverTime) + ' · Snapshot';
  $('metric-registered').textContent = s.registeredAgents;
  $('metric-capacity').textContent = s.registeredAgents + ' / ' + s.maxAgents + ' registry slots used';
  $('metric-publishing').textContent = s.activePublishingAgents;
  $('metric-consented').textContent = s.consentedAgents;
  $('metric-revoked').textContent = s.revokedAgents;
  $('storage-label').textContent = s.storage === 'postgresql' ? 'PostgreSQL registry' : s.storage === 'sqlite' ? 'SQLite registry' : 'In-memory registry';
  $('capacity').textContent = $('metric-capacity').textContent;
  renderRegistry();
  syncFlow();
  $('indicator-list').replaceChildren();
  $('indicators-empty').hidden=!!s.indicators.length;
  for(const i of s.indicators){
    const [title,color]=topic(i.indicatorId);
    const row=document.createElement('div');
    row.className='indicator-row indicator '+color;
    const text=document.createElement('span');
    text.textContent=title;
    const code=document.createElement('small');
    code.textContent=i.indicatorId;
    const count=document.createElement('b');
    count.textContent=i.agents+' / '+s.activePublishingAgents;
    const bar=document.createElement('progress');
    bar.max=s.activePublishingAgents;
    bar.value=i.agents;
    bar.setAttribute('aria-label',title+' reporting agents');
    row.append(text,code,count,bar);
    $('indicator-list').append(row);
  }
}

const reasonLabels = {
  'insufficient-history':'Too few observations',
  'insufficient-class-coverage':'Too few labels in either class',
  'conflicting-history':'Conflicting calibration claims',
  'below-score-threshold':'Score below threshold',
};
function percent(n) { return n == null ? 'Not measured' : (n * 100).toFixed(1) + '%'; }
function renderTrustScenario() {
  if (!trustReport) return;
  const s = trustReport.scenarios.find(s => s.scenarioId === $('trust-scenario').value);
  if (!s) return;
  $('trust-description').textContent = s.description;
  const p = trustReport.policy;
  $('trust-policy').textContent = 'Calibration: ' + s.calibrationCases + ' cases · ' + s.eligibleIdentities + ' / ' + s.identities + ' eligible identities · Minimum ' + p.minimumObservations + ' observations, ' + p.minimumPerClass + ' per class, score ≥ ' + p.scoreThresholdPercent + ' · At least ' + p.minimumVotingIdentities + ' eligible voters';
  for (const [id, m] of [['raw',s.baseline],['weighted',s.weighted]]) {
    $('trust-' + id + '-score').textContent = m.correct + ' / ' + m.total + ' correct';
    const bar = $('trust-' + id + '-bar');
    bar.max = m.total; bar.value = m.correct;
    $('trust-' + id + '-detail').textContent = m.incorrect + ' incorrect · ' + m.abstained + ' abstained · ' + percent(m.coverage) + ' coverage · Decided accuracy: ' + percent(m.accuracyOnDecided);
  }
  $('trust-takeaway').textContent = s.takeaway;
  $('trust-diagnostics').textContent = 'Calibration duplicates ignored: ' + s.calibrationDiagnostics.duplicateClaims + ' · Conflicting slots excluded: ' + s.calibrationDiagnostics.conflictingCases + ' · Held-out duplicates ignored: ' + s.heldoutDiagnostics.duplicateClaims + ' · Held-out conflicting slots excluded: ' + s.heldoutDiagnostics.conflictingCases;
  $('trust-rows').replaceChildren();
  for (const a of s.scores) {
    const tr = document.createElement('tr');
    cell(tr, a.agentId, 'identity');
    const scoreCell = cell(tr,'');
    const meter = document.createElement('progress');
    meter.max = 100;
    meter.value = a.scorePercent;
    meter.className = a.eligible ? '' : 'excluded';
    meter.setAttribute('aria-label',a.agentId+' calibration score');
    const text = document.createElement('span');
    text.textContent = a.scorePercent.toFixed(1)+'%';
    scoreCell.title = (a.correct+1)+' / '+(a.observations+2)+' with prior';
    scoreCell.append(meter,text);
    cell(tr,'');
    cell(tr,'');
    cell(tr, String(a.observations));
    cell(tr, String(a.correct));
    cell(tr, a.falsePositive + ' / ' + a.falseNegative);
    const state = document.createElement('span');
    state.className = 'state' + (a.eligible ? ' active' : '');
    state.textContent = a.eligible ? 'Eligible' : a.exclusionReasons.map(r => reasonLabels[r] || r).join('; ');
    cell(tr,'').append(state);
    $('trust-rows').append(tr);
  }
  inspector.loadCases(s,p);
  $('trust-limitations').textContent = trustReport.limitations;
}
function renderTrust(report) {
  trustReport = report;
  $('trust-scenario').replaceChildren();
  for (const s of report.scenarios) {
    const option = document.createElement('option');
    option.value = s.scenarioId;
    option.textContent = s.title;
    $('trust-scenario').append(option);
  }
  $('trust-scenario').value = report.scenarios[0].scenarioId;
  renderTrustScenario();
  $('trust-empty').hidden = true;
  $('trust-results').hidden = false;
}

const memoryReasons = {
  'insufficient-recent-history':'Insufficient recent history',
  'insufficient-effective-evidence':'Insufficient effective evidence',
  'recent-conflicting-claims':'Recent conflicting claims',
  'recent-error-alert':'Recent error alert',
  ...reasonLabels,
};
function fillMemoryScenario() {
  if (!memoryReport) return;
  const s = memoryReport.scenarios.find(s => s.scenarioId === $('memory-scenario').value);
  if (!s) return;
  const p = memoryReport.policy;
  $('memory-description').textContent = s.description;
  $('memory-policy').textContent = 'Decay ' + p.decay + ' per round · Recent history ' + p.recentRounds + ' rounds · Score ≥ ' + p.scoreThresholdPercent + ' · Alert: ' + p.driftErrors + ' errors in ' + p.driftWindow + ' rounds · Recovery: ' + p.recoverySuccesses + ' consecutive correct feedback slots';
  for (const [id,m] of [['frozen',s.frozen],['adaptive',s.adaptive]]) {
    $('memory-' + id + '-score').textContent = m.correct + ' / ' + m.total + ' correct';
    const bar = $('memory-' + id + '-bar');
    bar.max = m.total; bar.value = m.correct;
    $('memory-' + id + '-detail').textContent = m.incorrect + ' incorrect · ' + m.abstained + ' abstained · ' + percent(m.coverage) + ' coverage · Decided accuracy: ' + percent(m.accuracyOnDecided);
  }
  $('memory-alerts').textContent = s.feedbackRounds + ' / ' + s.streamCases + ' adjudicated rounds · ' + s.driftAlerts + (s.driftAlerts === 1 ? ' error alert · ' : ' error alerts · ') + s.recoveries + (s.recoveries === 1 ? ' recovery event · First alert: ' : ' recovery events · First alert: ') + (s.firstAlertRound == null ? 'none' : 'round ' + s.firstAlertRound);
  $('memory-takeaway').textContent = s.takeaway;
  $('memory-rounds').replaceChildren();
  for (const entry of s.timeline) {
    const tr = document.createElement('tr');
    cell(tr, String(entry.round));
    cell(tr, entry.feedbackAvailable ? 'Revealed after vote' : 'Unavailable');
    cell(tr, entry.frozenOutcome, 'memory-outcome-' + entry.frozenOutcome);
    cell(tr, entry.adaptiveOutcome, 'memory-outcome-' + entry.adaptiveOutcome);
    cell(tr, String(entry.eligibleBefore));
    const events = cell(tr, entry.alerts.length + ' / ' + entry.recoveries.length);
    events.title = 'Alerts: ' + (entry.alerts.join(', ') || 'none') + ' · Recoveries: ' + (entry.recoveries.join(', ') || 'none');
    $('memory-rounds').append(tr);
  }
  $('memory-agents').replaceChildren();
  for (const entry of s.agents) {
    const tr = document.createElement('tr');
    cell(tr, entry.agentId, 'identity');
    cell(tr, entry.initialScorePercent.toFixed(1) + ' / ' + entry.scorePercent.toFixed(1));
    cell(tr, String(entry.recentObservations));
    cell(tr, entry.alerts + ' / ' + entry.recoveries);
    const state = document.createElement('span');
    state.className = 'state' + (entry.eligible ? ' active' : '');
    state.textContent = entry.eligible ? 'Eligible' : entry.exclusionReasons.map(r => memoryReasons[r] || r).join('; ');
    cell(tr,'').append(state);
    $('memory-agents').append(tr);
  }
  $('memory-indicators').replaceChildren();
  $('memory-no-indicators').hidden = s.indicatorMemory.length > 0;
  for (const item of s.indicatorMemory) {
    const tr = document.createElement('tr');
    cell(tr, item.indicatorId, 'identity');
    cell(tr, String(item.present));
    cell(tr, String(item.absent));
    cell(tr, item.lastFeedbackRound <= 0 ? 'Calibration' : 'Round ' + item.lastFeedbackRound);
    cell(tr, item.remembered ? 'Yes' : 'No');
    $('memory-indicators').append(tr);
  }
  $('memory-limitations').textContent = memoryReport.limitations;
}
function renderMemory(report) {
  memoryReport = report;
  $('memory-scenario').replaceChildren();
  for (const s of report.scenarios) {
    const option = document.createElement('option');
    option.value = s.scenarioId; option.textContent = s.title;
    $('memory-scenario').append(option);
  }
  $('memory-scenario').value = report.scenarios[0].scenarioId;
  fillMemoryScenario();
  $('memory-empty').hidden = true;
  $('memory-results').hidden = false;
}

const desk = createDesk(document,{guidance,operate});
const reports = createReports(document,{guidance,openIncident:desk.openIncident});
const inspector = createDecisionInspector(document, {
  clock:formatTime, kinds, saveReview,
  findAgent: id => showRegistry('all',id),
  onMap: id => { replay(recent,id); $('flow').scrollIntoView(); }
});
$('explain-map').onclick = () => inspector.showEvent(currentEvent()?.id ?? null);

function saveReview(data) {
  return operate('/console/api/reviews', 'POST', data);
}

let signedIn = '', lastTouch = 0;
function sessionEvent(action) {
  const session = token;
  return fetch('/console/api/'+action,{method:'POST',headers:{'X-Admin-Token':session},
    cache:'no-store',redirect:'error',credentials:'omit',keepalive:true})
    .then(r=>{if(r.status===403 && session===token && action==='activity')lock('Session expired.',true);})
    .catch(()=>{ /* The server also enforces session expiry. */ });
}
let auditWrite=null;
async function changeAudit(resource,payload){
  if(!token||snapshot?.role!=='admin'||!$('audit-panel').open||auditWrite)return;
  const controller=new AbortController();
  auditWrite=controller;
  auditRequest?.abort();
  auditRequest=null;
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch('/console/api/audit/'+resource,{method:'POST',
      headers:{'X-Admin-Token':token,'Content-Type':'application/json'},body:JSON.stringify(payload),
      credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
    if(controller!==auditWrite)return;
    if(response.status===403||response.status===401){lock('Access expired. Sign in again.',true);return;}
    if(!response.ok)return {message:response.status===409?'This record changed or is unavailable. Refresh and review it.':
      'Could not save. Check your selections and retry.'};
    return {ok:true,value:await response.json()};
  }catch{
    return {message:'Could not confirm the change. Check the current record before retrying.'};
  }finally{
    clearTimeout(timer);
    if(controller===auditWrite){
      auditWrite=null;
      refreshAudit();
    }
  }
}
const auditView=createAudit(document,{submit:changeAudit});
let auditRequest=null;
function clearAudit(){
  auditWrite?.abort();
  auditWrite=null;
  auditRequest?.abort();
  auditRequest=null;
  auditView.clear();
  $('audit-refresh').disabled=false;
}
async function refreshAudit(){
  if(!token || snapshot?.role!=='admin' || !$('audit-panel').open || auditRequest || auditWrite)return;
  const controller=new AbortController();
  auditRequest=controller;
  $('audit-refresh').disabled=true;
  if($('audit-content').hidden)$('audit-status').textContent='Loading account activity…';
  const timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch('/console/api/audit',{headers:{'X-Admin-Token':token},
      credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
    if(controller!==auditRequest)return;
    if(response.status===403||response.status===401){
      lock('Access expired. Sign in again.',true);
      return;
    }
    if(!response.ok)throw Error('Audit unavailable');
    const report=await response.json();
    if(controller===auditRequest && $('audit-panel').open)auditView.render(report);
  }catch{
    if(controller===auditRequest){
      auditView.clear();
      $('audit-status').textContent='Activity unavailable. Retrying automatically.';
    }
  }finally{
    clearTimeout(timeout);
    if(controller===auditRequest){
      auditRequest=null;
      $('audit-refresh').disabled=false;
    }
  }
}
$('audit-panel').addEventListener('toggle',()=>$('audit-panel').open?refreshAudit():clearAudit());
$('audit-refresh').onclick=refreshAudit;

let recoveryTimer;
const recoveryFields=['reset-code','reset-password','reset-confirm'];
const changeFields=['current-password','next-password','confirm-password'];
function wipe(ids) {
  for(const id of ids)$(id).value='';
}
function clearRecovery(){
  clearTimeout(recoveryTimer);
  $('recovery-code').value='';
  $('recovery-code').hidden=true;
  $('recovery-status').textContent='';
}
let factorTimer;
function clearFactor(){
  clearTimeout(factorTimer);
  wipe(['factor-password','factor-code','factor-otp']);
  $('factor-setup').hidden=$('factor-backups').hidden=true;
  $('factor-form').hidden=false;
  $('factor-qr').width=0;
  $('factor-secret').textContent=$('factor-status').textContent='';
  $('factor-codes').replaceChildren();
}
function factorState(mfa){
  $('factor-panel').hidden=!mfa;
  if(!mfa)return;
  $('factor-state').textContent=mfa.enabled?'On · '+mfa.remaining+' backup codes left':'Off';
  $('factor-state').classList.toggle('enabled',mfa.enabled);
  $('factor-proof').hidden=$('factor-code').disabled=$('factor-disable').hidden=!mfa.enabled;
  $('factor-action').textContent=mfa.enabled?'Replace backup codes':'Set up authenticator';
  $('factor-form').hidden=!mfa.available||!$('factor-setup').hidden||!$('factor-backups').hidden;
  $('factor-hint').textContent=!mfa.available?'Ask your operator to configure a private MFA key file.':
    mfa.enabled?'Use a fresh authenticator code to replace all backup codes. To disable, use an authenticator or backup code. Both actions sign out other sessions.':
    'Add a six-digit code to your password at sign-in. Enabling it signs out other sessions.';
}
function factorResult(result){
  clearFactor();
  if(!$('security-panel').open)return;
  if(result.security)renderSecurity(result.security);
  if(result.secret){
    $('factor-secret').textContent=result.secret;
    const qr=$('factor-qr');
    qr.width=qr.height=result.matrix.length*5;
    const ctx=qr.getContext('2d');
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,qr.width,qr.height);
    ctx.fillStyle='#000';
    result.matrix.forEach((row,y)=>[...row].forEach((bit,x)=>{
      if(bit==='1')ctx.fillRect(x*5,y*5,5,5);
    }));
    $('factor-setup').hidden=false;
    $('factor-otp').focus();
  }else if(result.codes?.length){
    $('factor-codes').replaceChildren(...result.codes.map(value=>{
      const el=document.createElement('code');
      el.textContent=value;
      return el;
    }));
    $('factor-backups').hidden=false;
    $('factor-done').focus();
  }else{
    if(result.security)$('factor-status').textContent='Two-factor authentication disabled.';
    return;
  }
  $('factor-form').hidden=true;
  factorTimer=setTimeout(clearFactor,300000);
}
$('factor-form').addEventListener('submit',event=>{
  event.preventDefault();
  const data={action:'begin',password:$('factor-password').value};
  if(!$('factor-code').disabled){
    data.action=event.submitter===$('factor-disable')?'disable':'renew';
    data.code=$('factor-code').value.trim();
  }
  wipe(['factor-password','factor-code']);
  return operate('/console/api/mfa','POST',data);
});
$('factor-confirm').addEventListener('submit',event=>{
  event.preventDefault();
  const code=$('factor-otp').value;
  wipe(['factor-otp']);
  return operate('/console/api/mfa','POST',{action:'confirm',code});
});
$('factor-cancel').onclick=()=>{
  clearFactor();
  return operate('/console/api/mfa','POST',{action:'cancel'});
};
$('factor-done').onclick=clearFactor;
function clearSecurity(){
  clearFactor();
  $('factor-panel').hidden=true;
  $('factor-state').textContent=$('factor-hint').textContent=$('login-code').value='';
  clearRecovery();
  wipe([...recoveryFields,...changeFields,'reset-name']);
  $('keep-others').checked=false;
  for(const id of ['security-panel','reset-panel','history-panel'])$(id).open=false;
  for(const id of ['security-sessions','security-history','recovery-user'])$(id).replaceChildren();
  for(const id of ['security-name','security-status','reset-status'])$(id).textContent='';
}
const localDate=seconds=>new Date(seconds*1000).toLocaleString();
function renderSecurity(info){
  factorState(info.mfa);
  const element=(tag,text,cls='')=>{
    const el=document.createElement(tag);
    el.textContent=text;
    el.className=cls;
    return el;
  };
  $('security-name').textContent=info.name+' · '+info.role;
  $('security-sessions').replaceChildren(...info.sessions.map(session=>{
    const row=element('div','','login-session');
    const details=element('div','');
    details.append(element('strong',session.current?'This session':'Session '+session.id.slice(-6)),
      element('p','Signed in '+localDate(session.started)),
      element('p','Last active '+localDate(session.lastActive)+' · Expires '+localDate(session.expires)));
    row.append(details);
    if(session.current)row.append(element('span','Current','state active'));
    else {
      const end=element('button','Sign out','secondary');
      end.setAttribute('aria-label','Sign out session '+session.id.slice(-6));
      end.onclick=()=>operate('/console/api/security','POST',{end:session.id});
      row.append(end);
    }
    return row;
  }));
  $('security-history').replaceChildren(...info.events.map(event=>
    element('li',localDate(event.at)+' · '+event.event.replaceAll('_',' '))));
  $('end-others').hidden=info.sessions.length<2;
  $('security-status').textContent=info.sessions.length+' / 4 active sessions · Updated '+new Date().toLocaleTimeString();
}
$('load-sessions').onclick=()=>operate('/console/api/security');
$('end-others').onclick=()=>operate('/console/api/security','POST',{end:'others'});
$('security-panel').addEventListener('toggle',()=>{
  if($('security-panel').open && signedIn && online && !busy)operate('/console/api/security');
  else if(!$('security-panel').open){clearFactor();wipe(changeFields);}
});
$('change-form').addEventListener('submit',event=>{
  event.preventDefault();
  if(busy||!signedIn||!online)return;
  const current=$('current-password').value,password=$('next-password').value;
  const matches=password===$('confirm-password').value;
  wipe(changeFields);
  if(!matches || password===current){
    $('security-status').textContent=matches?'Choose a different password.':'The new passwords did not match.';
    return;
  }
  return operate('/console/api/change-password','POST',{current,password});
});
$('recovery-code').onclick=()=>$('recovery-code').select();
$('recovery-user').onchange=()=>{clearRecovery();controls();};
$('access-panel').addEventListener('toggle',()=>{
  if(!$('access-panel').open)clearRecovery();
});
for(const action of ['issue','cancel']){
  $('recovery-'+action).onclick=()=>{
    const name=$('recovery-user').value;
    clearRecovery();
    if(name)return operate('/console/api/recovery','POST',{action,name});
  };
}
$('reset-panel').addEventListener('toggle',()=>{
  if(!$('reset-panel').open)wipe(recoveryFields);
});
$('reset-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(token||busy)return;
  const data={name:$('reset-name').value,code:$('reset-code').value.trim(),password:$('reset-password').value};
  const matches=data.password===$('reset-confirm').value;
  wipe(recoveryFields);
  if(!matches){
    $('reset-status').textContent='The new passwords did not match.';
    return;
  }
  const current=generation;
  const controller=new AbortController();
  requestController=controller;
  busy=true;
  controls();
  const timeout=setTimeout(()=>controller.abort(),10000);
  try {
    const response=await fetch('/console/api/reset-password',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data),cache:'no-store',redirect:'error',credentials:'omit',signal:controller.signal});
    if(current!==generation)return;
    if(!response.ok){
      $('reset-status').textContent=response.status===429?'Too many attempts. Wait a minute and request a new code.':
        'Reset failed. Check the username and code and choose a different password of 12–128 characters.';
      return;
    }
    clearSecurity();
    $('login-name').value=data.name;
    $('login-password').value='';
    notice('Password reset. All sessions ended. Sign in with your new password.');
  } catch {
    if(current===generation)$('reset-status').textContent='Reset unconfirmed. Try signing in before requesting a new code.';
  } finally {
    clearTimeout(timeout);
    if(current===generation){busy=false;requestController=null;controls();}
  }
});

function renderAccounts(data) {
  const line = (tag,text) => {
    const el=document.createElement(tag);
    el.textContent=text;
    return el;
  };
  clearRecovery();
  $('recovery-user').replaceChildren();
  const placeholder=line('option','Select an account');
  placeholder.value='';
  $('recovery-user').append(placeholder);
  $('operator-list').replaceChildren();
  for (const user of data.users) {
    const row = document.createElement('div');
    if(user.enabled && !signedIn){
      const option=line('option',user.name+' · '+user.role);
      option.value=user.name;
      $('recovery-user').append(option);
    }
    const state = !user.enabled?'Disabled':user.active?(user.sessions||1)+' active':'Offline';
    row.append(line('strong',user.name+' · '+user.role+' · '+state));
    if(user.name!==data.actor) {
      for(const action of [user.enabled?'disable':'enable',...(user.active?['revoke']:[])]) {
        const button=line('button',action==='revoke'?'End all sessions':action==='disable'?'Disable':'Enable');
        button.className='secondary';
        button.onclick=()=>operate('/console/api/operators','POST',{name:user.name,action});
        row.append(button);
      }
    }
    $('operator-list').append(row);
  }
  $('operator-events').replaceChildren(...data.events.map(e=>line('li',
    new Date(e.at*1000).toLocaleString()+' · '+e.actor+' · '+e.event+' · '+e.subject)));
  $('operator-status').textContent=data.users.length+' / 64 accounts · Updated '+new Date().toLocaleTimeString();
}
$('login-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(busy||token)return;
  const data={name:$('login-name').value,password:$('login-password').value,keepOthers:$('keep-others').checked};
  if($('login-code').value)data.code=$('login-code').value.trim();
  clearSecurity();
  $('login-password').value=$('token').value='';
  const current=generation;
  const controller=new AbortController();
  requestController=controller;
  busy=true;
  controls();
  const timeout=setTimeout(()=>controller.abort(),8000);
  try {
    const response=await fetch('/console/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data),cache:'no-store',redirect:'error',credentials:'omit',signal:controller.signal});
    if(current!==generation)return;
    if(!response.ok){
      notice(response.status===429?'Too many attempts. Wait a minute before trying again.':
        response.status===401?'Enter your password and a fresh authenticator or backup code.':
        response.status===409?'Four sessions are open. Leave “Keep my other sessions open” unchecked to replace them.':
        'Sign-in failed. Check your username, password and any two-factor code.',true);
      return;
    }
    const result=await response.json();
    if(current!==generation)return;
    token=result.token;
    signedIn=result.name;
    $('login-name').value='';
    lastInteraction=lastTouch=Date.now();
  } catch {
    if(current===generation)notice('Could not reach the local service.',true);
    return;
  } finally {
    clearTimeout(timeout);
    if(current===generation){busy=false;requestController=null;controls();}
  }
  await operate('/console/api/snapshot','GET',undefined,'Signed in as '+signedIn+'.');
});
$('load-operators').onclick=()=>operate('/console/api/operators');
$('create-operator').addEventListener('submit',event=>{
  event.preventDefault();
  const name=$('operator-name').value,password=$('operator-password').value,role=$('operator-role').value;
  $('operator-password').value='';
  return operate('/console/api/operators','POST',{action:'create',name,password,role});
});

function lock(message='Console locked.', error=false) {
  if(signedIn && token)sessionEvent('logout');
  signedIn='';
  clearSecurity();
  for(const id of ['operator-name','operator-password','login-name','login-password'])$(id).value='';
  $('operator-role').value='viewer';
  $('operator-events').replaceChildren();
  $('operator-list').replaceChildren();
  $('operator-status').textContent='';
  $('access-panel').open=false;
  $('audit-panel').open=false;
  clearAudit();
  generation++;
  desk.clear();
  reports.clear();
  clearIssued();
  $('role-label').textContent='Loopback service';
  stopStream();
  requestController?.abort();
  requestController = null;
  token = null; snapshot = null; trustReport = null; memoryReport = null; busy = false; online = false; revokeId = null;
  $('token').value = '';
  $('workspace').hidden = true;
  clearFlow();
  $('agent-rows').replaceChildren();
  $('indicator-list').replaceChildren();
  $('trust-rows').replaceChildren();
  $('trust-scenario').replaceChildren();
  $('trust-results').hidden = true;
  $('trust-empty').hidden = false;
  for (const id of ['trust-description','trust-policy','trust-raw-score','trust-raw-detail','trust-weighted-score','trust-weighted-detail','trust-takeaway','trust-diagnostics','trust-limitations']) $(id).textContent = '';
  $('trust-raw-bar').value = 0; $('trust-weighted-bar').value = 0;
  for (const id of ['memory-scenario','memory-rounds','memory-agents','memory-indicators']) $(id).replaceChildren();
  for (const id of ['memory-description','memory-policy','memory-frozen-score','memory-frozen-detail','memory-adaptive-score','memory-adaptive-detail','memory-alerts','memory-takeaway','memory-limitations']) $(id).textContent = '';
  $('memory-frozen-bar').value = 0; $('memory-adaptive-bar').value = 0;
  $('memory-results').hidden = true;
  $('memory-empty').hidden = false;

  for (const id of ['metric-registered','metric-publishing','metric-consented','metric-revoked','mesh-id','updated','metric-capacity','storage-label']) $(id).textContent = '—';
  $('updated').textContent = 'Local mesh · Stage 10 RC1';
  $('authorize-demo').checked = false;
  if ($('revoke-dialog').open) $('revoke-dialog').close('cancel');
  if ($('purge-dialog').open) $('purge-dialog').close('cancel');
  $('unlock').hidden = false;
  $('lock-btn').hidden = true;
  $('sidebar-status').textContent = 'Locked';
  $('sidebar-dot').classList.remove('on');
  notice(message, error);
  controls();
}

async function operate(path, method='GET', data, success='') {
  if (!token || busy || (method !== 'GET' && !online)) return false;
  const current = generation;
  busy = true; controls();
  const controller = new AbortController();
  requestController = controller;
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const headers = {'X-Admin-Token':token};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {method, headers, body:data === undefined ? undefined : JSON.stringify(data),
      credentials:'omit', redirect:'error', cache:'no-store', signal:controller.signal});
    if (generation !== current) return false;
    if (response.status === 401 || response.status === 403) {
      lock('Access denied. Check the local operator token and try again.', true);
      return false;
    }
    if(!response.ok && path==='/console/api/mfa'){
      if(response.status===409)clearFactor();
      $('factor-status').textContent=response.status===429?'Wait one minute before trying again.':
        response.status===409?'Setup expired or account changed. Refresh sessions and try again.':
        response.status===503?'The key file is unavailable. Check server configuration.':
        'Check your password and use a fresh code. Wait for the next code if you just signed in.';
      return false;
    }
    if(!response.ok && (path==='/console/api/security'||path==='/console/api/change-password')){
      $('security-status').textContent=response.status===429?'Wait one minute before trying again.':
        path==='/console/api/security'?'Session unavailable. Refresh the list.':
        'Change failed. Check the current password and choose a different password of 12–128 characters.';
      return false;
    }
    if(!response.ok && path==='/console/api/recovery'){
      $('recovery-status').textContent='Recovery request failed. Reload accounts and retry.';
      return false;
    }
    if (path === '/console/api/pair' && response.status === 409) {
      notice('The incident desk is full. Resolve a retained incident before pairing again.', true);
      return false;
    }
    if (['/console/api/incidents','/console/api/priority'].includes(path) && [400,409].includes(response.status)) {
      notice('The incident changed. Refresh before trying again.', true);
      return false;
    }
    if (path === '/console/api/reviews' && response.status === 409) {
      notice('This review target has expired. Refresh the console to view the current records.', true);
      return false;
    }
    if(path==='/console/api/notify' && !response.ok){
      $('message-text').textContent=response.status===429?'Wait a minute and preview again.':
        response.status===502?'Delivery unconfirmed. Check the destination before retrying.':'Refresh and preview the current incident again.';
      return false;
    }
    if(path==='/console/api/operators' && !response.ok){
      $('operator-status').textContent=response.status===409?'Name unavailable, account limit reached or action disallowed.':'Account request failed. Check the fields and reload accounts.';
      return false;
    }
    if (!response.ok) {
      if (!snapshot) lock('Could not unlock the local console. Try again.', true);
      else {
        online = false;
        $('sidebar-status').textContent = 'Refresh required';
        $('sidebar-dot').classList.remove('on');
        $('updated').textContent = 'Snapshot is stale · Refresh to reconnect';
        notice('Request failed (' + response.status + '). Refresh to check registry state before retrying.', true);
      }
      return false;
    }
    const s = await response.json();
    if (generation !== current) return false;
    if(path==='/console/api/mfa'){factorResult(s);return true;}
    if(path==='/console/api/change-password'){
      signedIn='';
      lock('Password changed. All sessions ended. Sign in with your new password.');
      return true;
    }
    if(path==='/console/api/security'){
      renderSecurity(s);
      return true;
    }
    if(path==='/console/api/recovery'){
      clearRecovery();
      if(!$('access-panel').open || $('recovery-user').value!==s.name)return true;
      $('recovery-code').hidden=!s.code;
      $('recovery-code').value=s.code||'';
      $('recovery-status').textContent=s.code?s.name+' · Expires '+formatTime(s.expires)+' · Copy now. This field clears in 60 seconds.':'Recovery code cancelled.';
      if(s.code)recoveryTimer=setTimeout(clearRecovery,60000);
      return true;
    }
    if(path==='/console/api/notify'){
      desk.notification(data,s);
      return true;
    }
    if(path==='/console/api/operators'){
      renderAccounts(s);
      if(data?.action==='create'){$('operator-name').value='';$('operator-role').value='viewer';}
      return true;
    }
    if (path === '/console/api/access') {
      clearIssued();
      $('issued-token').hidden=!s.token;
      $('issued-token').value=s.token||'';
      $('access-result').textContent=s.token?s.role+' · expires '+formatTime(s.expires)+' · Copy now. This field clears in 60 seconds.':s.role+' access revoked.';
      if(s.token)keyTimer=setTimeout(clearIssued,60000);
      return true;
    }
    if (path === '/console/api/pair') {
      desk.pairing(s);
      return true;
    }
    if (path === '/console/api/memory') {
      renderMemory(s);
      if (success) notice(success);
      return true;
    }
    if (path === '/console/api/trust?explain=1') {
      renderTrust(s);
      if (success) notice(success);
      return true;
    }
    online = true;
    render(s);
    startStream();
    $('unlock').hidden = true;
    $('workspace').hidden = false;
    $('lock-btn').hidden = false;
    $('sidebar-status').textContent = 'Connected';
    $('sidebar-dot').classList.add('on');
    if (success) notice(success);
    else if ($('notice').classList.contains('error')) notice('');
    return true;
  } catch {
    if (generation === current) {
      if (!snapshot) lock('Could not connect to the local service. Is it running?', true);
      else {
        online = false;
        $('sidebar-status').textContent = 'Connection lost';
        $('sidebar-dot').classList.remove('on');
        $('updated').textContent = 'Snapshot is stale · Refresh to reconnect';
        notice('Connection interrupted. The displayed data may be stale; check the registry before retrying.', true);
      }
    }
    return false;
  } finally {
    clearTimeout(timeout);
    if (generation === current) { busy = false; requestController = null; controls(); }
  }
}

let keyTimer, lastInteraction=Date.now();
function clearIssued(){
  clearTimeout(keyTimer);
  $('issued-token').hidden=true;
  $('issued-token').value='';
  $('access-result').textContent='';
}
$('access-role').onchange=clearIssued;
$('issued-token').onclick=()=>$('issued-token').select();
for(const action of ['issue','revoke']){
  $(action+'-token').onclick=()=>operate('/console/api/access','POST',{role:$('access-role').value,action});
}
for(const event of ['pointerdown','keydown','wheel','touchstart']){
  document.addEventListener(event,()=>{
    if(token && Date.now()-lastInteraction>=900000){lock('Session expired.');return;}
    lastInteraction=Date.now();
    if(signedIn && token && lastInteraction-lastTouch>=30000){
      lastTouch=lastInteraction;
      sessionEvent('activity');
    }
  },{passive:true});
}
window.addEventListener('pagehide',()=>{if(token||busy)lock();});
$('unlock-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const input = $('token').value;
  $('token').value = '';
  if (input.length < 32 || input.length > 256 || !/^[\x21-\x7e]+$/.test(input)) {
    notice('Enter the ASCII operator token shown in the terminal.', true); return;
  }
  lastInteraction=Date.now();
  $('login-password').value='';
  clearSecurity();
  token = input;
  await operate('/console/api/snapshot', 'GET', undefined, 'Console unlocked.');
});
$('lock-btn').addEventListener('click', () => lock());
$('refresh').addEventListener('click', () => operate('/console/api/snapshot'));
$('run-trust').addEventListener('click', () => {
  if (!token || !online || busy) return;
  return operate('/console/api/trust?explain=1', 'GET', undefined, 'Synthetic trust evaluation complete.');
});
$('trust-scenario').addEventListener('change', renderTrustScenario);
$('run-memory').addEventListener('click', () => {
  if (!token || !online || busy) return;
  return operate('/console/api/memory', 'GET', undefined, 'Synthetic memory evaluation complete.');
});
$('memory-scenario').addEventListener('change', fillMemoryScenario);
$('authorize-demo').addEventListener('change', controls);
$('seed').addEventListener('click', async () => {
  if (!$('authorize-demo').checked || busy || !online) return;
  $('authorize-demo').checked = false;
  if (await operate('/console/api/demo', 'POST', {userAuthorized:true}, 'Three synthetic identities registered.')) {
    $('flow').scrollIntoView();
  }
});
$('cancel-revoke').addEventListener('click', () => $('revoke-dialog').close('cancel'));
$('confirm-revoke').addEventListener('click', () => $('revoke-dialog').close('confirm'));
$('revoke-dialog').addEventListener('close', async () => {
  const id = revokeId; revokeId = null;
  if ($('revoke-dialog').returnValue === 'confirm' && id && token && !busy && online) {
    await operate('/console/api/agents/' + encodeURIComponent(id), 'DELETE', undefined, 'Identity revoked.');
  }
});
$('purge').addEventListener('click', () => {
  if (busy || !online || !snapshot?.revokedAgents) return;
  $('purge-dialog').returnValue = '';
  $('purge-dialog').showModal();
});
$('cancel-purge').addEventListener('click', () => $('purge-dialog').close('cancel'));
$('confirm-purge').addEventListener('click', () => $('purge-dialog').close('confirm'));
$('purge-dialog').addEventListener('close', async () => {
  if ($('purge-dialog').returnValue === 'confirm' && token && !busy && online) {
    await operate('/console/api/purge-revoked', 'POST', {userAuthorized:true}, 'Revoked identities removed.');
  }
});
setInterval(() => {
  if(token && Date.now()-lastInteraction>=900000){lock('Locked after 15 minutes of inactivity.');return;}
  if(!document.hidden)refreshAudit();
  if (!token || !snapshot || busy || $('revoke-dialog').open || $('purge-dialog').open) return;
  if (stream && Date.now() - lastFrame > 15000) stopStream();
  if (!stream || !online) operate('/console/api/snapshot');
}, 5000);
