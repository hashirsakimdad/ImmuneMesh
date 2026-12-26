/** Event/state tests for console JS with a small DOM/fetch double.
 * These do not replace real Chromium acceptance or visual inspection.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {Element} from './support/console-dom.js';
import vm from 'node:vm';
import { createDesk } from '../mesh/dashboard/incidents.js';
import { createAudit } from '../mesh/dashboard/audit.js';
import { createReports } from '../mesh/dashboard/reports.js';
import {createDecisionInspector, guidance} from '../mesh/dashboard/decisions.js';

const source = readFileSync(new URL('../mesh/dashboard/dashboard.js', import.meta.url), 'utf8')
  .replace("import { createAudit } from './audit.js';",'')
  .replace("import { createReports } from './reports.js';",'')
  .replace("import { createDesk } from './incidents.js';",'')
  .replace("import { createDecisionInspector, guidance } from './decisions.js';",'');
const token = 'x'.repeat(32);
const row = {
  agentId: 'a-' + '1'.repeat(64), revoked:false, publishConsent:true, readConsent:false,
  consentUntil:1800000300, publishing:true, publicationUntil:1800000120, lastSequence:3,
};
const empty = {
  meshId:'f'.repeat(32), serverTime:1800000000, storage:'sqlite', registeredAgents:0, maxAgents:64,
  activePublishingAgents:0, consentedAgents:0, revokedAgents:0, agents:[], indicators:[],
};
const seeded = {
  ...empty, registeredAgents:3, activePublishingAgents:2, consentedAgents:3,
  agents:[row, {...row,agentId:'a-'+'2'.repeat(64)}, {...row,agentId:'a-'+'3'.repeat(64),publishing:false,publishConsent:false,readConsent:true}],
  indicators:[{indicatorId:'IM-003',agents:2}],
};
function harness({reduced=false,mobile=false} = {}) {
  const nodes = new Map(), calls = [];
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id,new Element());
    return nodes.get(id);
  };
  let response = empty, fail = false, pending = null, tick;
  $('unlock').hidden = false;
  const fetch = (url, options) => {
    calls.push({url,options});
    if (pending) return pending();
    if (fail) return Promise.reject(new Error('offline'));
    return Promise.resolve({status: options.headers['X-Admin-Token'] === token ? 200 : 403,
      ok:options.headers['X-Admin-Token'] === token, json:async()=>response});
  };
  const frames = new Map();
  let ticket = 0;
  const metrics = ['all','publishing','consented','revoked'].map(filter => ({dataset:{filter}}));
  const root = new Element('html');
  const window = {
    matchMedia: query => ({matches:query.includes('motion') ? reduced : mobile,addEventListener(){}}),
    addEventListener(){},
  };
  vm.runInNewContext(source, {
    window, createAudit, createReports, createDesk, createDecisionInspector, guidance, location:{hash:''},
    requestAnimationFrame:fn => { frames.set(++ticket,fn); return ticket; },
    cancelAnimationFrame:id => frames.delete(id),
    document:{getElementById:$,createElement:tag=>new Element(tag),documentElement:root,
      addEventListener(){},querySelectorAll:selector => selector === '.metric' ? metrics : []},
    fetch, setTimeout,clearTimeout,AbortController, setInterval:handler=>{tick=handler}, console});
  return {
    $,calls,root,metrics,frames,
    frame:now=>{for (const [id,fn] of [...frames]) {frames.delete(id); fn(now);}},
    tick:()=>tick(),setResponse:s=>{response=s},fail:value=>{fail=value},pending:fn=>{pending=fn},
    unlock:async value=>{$('token').value=value; await $('unlock-form').fire('submit');},
  };
}
const settled = () => new Promise(resolve => setImmediate(resolve));

test('console starts locked; wrong token stays locked; locking clears token and view', async () => {
  const h=harness();
  h.tick(); assert.equal(h.calls.length,0);
  await h.unlock('y'.repeat(32));
  assert.equal(h.$('workspace').hidden,true);
  assert.match(h.$('notice').textContent,/denied/i);
  await h.unlock(token);
  assert.equal(h.$('workspace').hidden,false);
  assert.equal(h.$('token').value,'');
  assert.equal(h.$('metric-registered').textContent,0);
  h.$('lock-btn').fire('click');
  assert.equal(h.$('workspace').hidden,true);
  assert.equal(h.$('metric-registered').textContent,'—');
  const count=h.calls.length; h.tick(); assert.equal(h.calls.length,count);
});

test('explicit confirmation gates demo and renders resulting snapshot', async () => {
  const h=harness(); await h.unlock(token);
  assert.equal(h.$('seed').disabled,true);
  await h.$('seed').fire('click');
  assert.equal(h.calls.length,1);
  h.$('authorize-demo').checked=true; h.$('authorize-demo').fire('change');
  assert.equal(h.$('seed').disabled,false);
  h.setResponse(seeded); await h.$('seed').fire('click');
  assert.equal(h.calls[1].url,'/console/api/demo');
  assert.equal(h.calls[1].options.credentials,'omit');
  assert.deepEqual(JSON.parse(h.calls[1].options.body),{userAuthorized:true});
  assert.equal(h.$('metric-publishing').textContent,2);
  assert.equal(h.$('agent-rows').children.length,3);
  assert.equal(h.$('indicator-list').children.length,1);
  assert.equal(h.$('authorize-demo').checked,false);
});

test('revocation requires dialog confirmation; cancel sends no request', async () => {
  const h=harness(); h.setResponse(seeded); await h.unlock(token);
  h.$('agent-rows').querySelectorAll('button')[0].fire('click');
  assert.equal(h.$('revoke-dialog').open,true);
  h.$('cancel-revoke').fire('click');
  await settled(); assert.equal(h.calls.length,1);
  h.$('agent-rows').querySelectorAll('button')[0].fire('click');
  h.setResponse({...seeded,revokedAgents:1,activePublishingAgents:1});
  h.$('confirm-revoke').fire('click'); await settled();
  assert.equal(h.calls[1].options.method,'DELETE');
  assert.equal(h.calls[1].url,'/console/api/agents/'+row.agentId);
  assert.equal(h.$('metric-revoked').textContent,1);
});

test('failed refresh disables mutations until a fresh snapshot', async () => {
  const h=harness(); h.setResponse(seeded); await h.unlock(token);
  h.$('authorize-demo').checked=true; h.$('authorize-demo').fire('change');
  h.fail(true); await h.$('refresh').fire('click');
  assert.match(h.$('updated').textContent,/stale/);
  assert.equal(h.$('seed').disabled,true);
  assert.equal(h.$('agent-rows').querySelectorAll('button')[0].disabled,true);
  h.fail(false); await h.$('refresh').fire('click');
  assert.equal(h.$('seed').disabled,false);
});

test('late refresh response cannot reopen a locked console', async () => {
  const h=harness(); await h.unlock(token);
  let finish;
  h.pending(()=>new Promise(resolve=>{finish=resolve}));
  const req=h.$('refresh').fire('click');
  h.$('lock-btn').fire('click');
  finish({status:200,ok:true,json:async()=>seeded});
  await req;
  assert.equal(h.$('workspace').hidden,true);
  assert.equal(h.$('agent-rows').children.length,0);
});

const trustReport = JSON.parse(readFileSync(new URL('../docs/benchmarks/v0.8.0-trust.json', import.meta.url),'utf8'));

test('trust experiment is explicit, independent of registry view, and shows negative controls', async () => {
  const h=harness(); h.setResponse(seeded);
  h.$('run-trust').fire('click');
  assert.equal(h.calls.length,0);
  await h.unlock(token);
  assert.equal(h.$('metric-registered').textContent,3);
  h.setResponse(trustReport);
  await h.$('run-trust').fire('click');
  assert.equal(h.calls[1].url,'/console/api/trust?explain=1');
  assert.equal(h.calls[1].options.method,'GET');
  assert.equal(h.$('trust-results').hidden,false);
  assert.equal(h.$('trust-weighted-score').textContent,'12 / 12 correct');
  assert.equal(h.$('trust-raw-score').textContent,'1 / 12 correct');
  assert.equal(h.$('trust-rows').children.length,11);
  assert.equal(h.$('metric-registered').textContent,3);
  h.$('trust-scenario').value='behavior-shift';
  h.$('trust-scenario').fire('change');
  assert.equal(h.$('trust-weighted-score').textContent,'0 / 12 correct');
  assert.match(h.$('trust-weighted-detail').textContent,/12 incorrect/);
  h.$('trust-scenario').value='sparse-history';
  h.$('trust-scenario').fire('change');
  assert.match(h.$('trust-weighted-detail').textContent,/12 abstained/);
  assert.match(h.$('trust-weighted-detail').textContent,/Not measured/);
  h.$('lock-btn').fire('click');
  assert.equal(h.$('trust-results').hidden,true);
  assert.equal(h.$('trust-rows').children.length,0);
  assert.equal(h.$('trust-weighted-score').textContent,'');
});

test('late trust result cannot reopen locked console', async () => {
  const h=harness(); await h.unlock(token);
  let finish;
  h.pending(()=>new Promise(resolve=>{finish=resolve}));
  const req=h.$('run-trust').fire('click');
  h.$('lock-btn').fire('click');
  finish({status:200,ok:true,json:async()=>trustReport});
  await req;
  assert.equal(h.$('workspace').hidden,true);
  assert.equal(h.$('trust-results').hidden,true);
  assert.equal(h.$('trust-rows').children.length,0);
});

test('trust endpoint failure does not overwrite registry snapshot', async () => {
  const h=harness(); h.setResponse(seeded); await h.unlock(token);
  h.fail(true); await h.$('run-trust').fire('click');
  assert.equal(h.$('metric-registered').textContent,3);
  assert.equal(h.$('run-trust').disabled,true);
  assert.match(h.$('updated').textContent,/stale/);
});

const memoryReport = JSON.parse(readFileSync(new URL('../docs/benchmarks/v0.9.0-memory.json', import.meta.url),'utf8'));

test('adaptive memory panel shows temporal results, missing feedback and noise without altering registry', async () => {
  const h=harness(); h.setResponse(seeded);
  h.$('run-memory').fire('click');
  assert.equal(h.calls.length,0);
  await h.unlock(token);
  h.setResponse(memoryReport);
  await h.$('run-memory').fire('click');
  assert.equal(h.calls[1].url,'/console/api/memory');
  assert.equal(h.calls[1].options.method,'GET');
  assert.equal(h.$('memory-results').hidden,false);
  assert.equal(h.$('memory-frozen-score').textContent,'16 / 24 correct');
  assert.equal(h.$('memory-adaptive-score').textContent,'21 / 24 correct');
  assert.match(h.$('memory-alerts').textContent,/4 error alerts/);
  assert.equal(h.$('memory-rounds').children.length,24);
  assert.equal(h.$('metric-registered').textContent,3);
  h.$('memory-scenario').value='feedback-gap';
  h.$('memory-scenario').fire('change');
  assert.match(h.$('memory-adaptive-detail').textContent,/15 abstained/);
  assert.equal(h.$('memory-no-indicators').hidden,false);
  h.$('memory-scenario').value='noisy-stable';
  h.$('memory-scenario').fire('change');
  assert.match(h.$('memory-alerts').textContent,/1 error alert/);
  h.$('memory-scenario').value='cold-start';
  h.$('memory-scenario').fire('change');
  assert.equal(h.$('memory-adaptive-score').textContent,'16 / 24 correct');
  h.$('lock-btn').fire('click');
  assert.equal(h.$('memory-results').hidden,true);
  assert.equal(h.$('memory-rounds').children.length,0);
  assert.equal(h.$('memory-indicators').children.length,0);
  assert.equal(h.$('memory-adaptive-score').textContent,'');
});

test('late adaptive memory response cannot reopen locked console', async () => {
  const h=harness(); await h.unlock(token);
  let finish;
  h.pending(()=>new Promise(resolve=>{finish=resolve}));
  const req=h.$('run-memory').fire('click');
  h.$('lock-btn').fire('click');
  finish({status:200,ok:true,json:async()=>memoryReport});
  await req;
  assert.equal(h.$('workspace').hidden,true);
  assert.equal(h.$('memory-results').hidden,true);
  assert.equal(h.$('memory-rounds').children.length,0);
});

test('memory endpoint failure preserves registry snapshot and disables actions', async () => {
  const h=harness();h.setResponse(seeded);await h.unlock(token);
  h.fail(true);await h.$('run-memory').fire('click');
  assert.equal(h.$('metric-registered').textContent,3);
  assert.equal(h.$('run-memory').disabled,true);
  assert.match(h.$('updated').textContent,/stale/);
});

test('Signal maps current roles, keeps selection and playback on refresh, and clears on lock', async () => {
  const h = harness();
  await h.unlock(token);
  assert.equal(h.$('run-state').textContent, 'Idle');
  assert.doesNotMatch(h.$('diagram').innerHTML, /Publisher|Observer/);
  h.setResponse(seeded);
  await h.$('refresh').fire('click');
  assert.match(h.$('diagram').innerHTML, /Publisher 2/);
  assert.match(h.$('diagram').innerHTML, /Observer 1/);
  assert.equal(h.$('run-state').textContent, 'Playing');
  h.frame(0); h.frame(50);
  assert.equal(h.$('scrub').value, '50');
  h.$('node1').onkeydown({key:'Enter', preventDefault(){}});
  assert.equal(h.$('picked').textContent, 'Publisher 1');
  h.$('step1').onclick();
  assert.equal(h.$('step1').attrs['aria-pressed'], 'true');
  assert.equal(h.frames.size, 0);
  const position = h.$('scrub').value;
  for (const layout of ['canvas','orbit','signal']) {
    h.$('layout').value = layout;
    h.$('layout').onchange();
    assert.equal(h.root.dataset.mode, layout);
    assert.equal(h.root.classList.contains('night'), layout !== 'canvas');
    h.$('theme').onclick();
    assert.equal(h.root.classList.contains('night'), layout === 'canvas');
  }
  await h.$('refresh').fire('click');
  assert.equal(h.$('picked').textContent, 'Publisher 1');
  assert.equal(h.$('scrub').value, position);
  assert.equal(h.$('run-state').textContent, 'Paused');
  h.$('to-agent').onclick();
  assert.equal(h.$('find').value, row.agentId);
  assert.equal(h.$('agent-rows').children.length, 1);
  h.$('play').onclick();
  assert.equal(h.frames.size, 1);
  h.$('lock-btn').fire('click');
  assert.equal(h.frames.size, 0);
  assert.equal(h.$('diagram').innerHTML, '');
  assert.equal(h.$('find').value, '');
  assert.equal(h.$('mesh-id').title, '');
  assert.equal(h.$('node-info').textContent, '');
  assert.equal(h.$('picked-codes').children.length, 0);
});

test('filters survive refresh and never enable revocation on a stale snapshot', async () => {
  const h = harness();
  h.setResponse(seeded); await h.unlock(token);
  h.metrics[1].onclick();
  assert.equal(h.$('visible-count').textContent,2);
  h.fail(true); await h.$('refresh').fire('click');
  assert.equal(h.frames.size,0);
  h.$('find').value = row.agentId;
  h.$('find').oninput();
  assert.equal(h.$('agent-rows').querySelectorAll('button')[0].disabled,true);
  h.fail(false); await h.$('refresh').fire('click');
  assert.equal(h.$('visible-count').textContent,1);
  assert.equal(h.$('agent-rows').querySelectorAll('button')[0].disabled,false);
  h.metrics[3].onclick();
  assert.equal(h.$('agents-empty').hidden,false);
  h.$('clear').onclick();
  assert.equal(h.$('visible-count').textContent,3);
});

test('mobile and reduced motion support role paging, missing grants, expiry and revocation', async () => {
  const h = harness({mobile:true,reduced:true});
  const extra = {...row,agentId:'a-'+'4'.repeat(64)};
  h.setResponse({...seeded, agents:[...seeded.agents,extra], registeredAgents:4, activePublishingAgents:3});
  await h.unlock(token);
  assert.equal(h.frames.size,0);
  assert.match(h.$('diagram').innerHTML,/viewBox="0 0 360 382"/);
  assert.equal(h.$('group').children.length,2);
  h.$('group').value = '1';
  h.$('group').onchange();
  assert.match(h.$('diagram').innerHTML,/Publisher 3/);
  h.$('node1').onclick();
  h.$('to-agent').onclick();
  assert.equal(h.$('find').value,extra.agentId);
  h.$('restart').onclick();
  h.$('speed').value='2'; h.$('speed').onchange();
  h.frame(0); h.frame(50);
  assert.equal(h.$('scrub').value,'100');
  h.setResponse({...seeded, agents:[row,{...extra,revoked:true}], activePublishingAgents:1});
  await h.$('refresh').fire('click');
  assert.equal(h.$('group').hidden,true);
  assert.doesNotMatch(h.$('diagram').innerHTML,/Observer|Publisher 2|Publisher 3/);
  assert.equal(h.$('picked').textContent,'ImmuneMesh');
  h.$('step2').onclick();
  assert.match(h.$('status-line').textContent,/No current read grant/);
  h.setResponse({...empty, agents:[{...row,publishing:false}],registeredAgents:1});
  await h.$('refresh').fire('click');
  assert.equal(h.$('run-state').textContent,'Idle');
  assert.equal(h.$('play').disabled,true);
  assert.equal(h.frames.size,0);
});

test('untrusted registry fields stay outside SVG markup', async () => {
  const h = harness();
  const literal = '<b>unexpected</b>';
  h.setResponse({...seeded, agents:[{...row, agentId:literal}], indicators:[{indicatorId:literal, agents:1}]});
  await h.unlock(token);
  assert.ok(!h.$('diagram').innerHTML.includes(literal));
  assert.equal(h.$('picked-codes').children[0].children[0].textContent,literal);
});

const operation = (id,kind,agentId=row.agentId) => ({id,kind,agentId,at:1800000000});
test('live mode consumes new events once and keeps the idle map still on heartbeats', async () => {
  const h = harness();
  h.setResponse({...empty,events:[]});
  await h.unlock(token);
  assert.equal(h.$('run-state').textContent,'Live');
  assert.equal(h.frames.size,0);
  h.setResponse({...seeded,events:[operation(1,'publish')]});
  await h.$('refresh').fire('click');
  assert.equal(h.$('event-kind').textContent,'Published');
  assert.equal(h.$('beam1').attrs.opacity,1);
  assert.equal(h.$('beam2').attrs.opacity,0);
  assert.equal(h.$('beam0').attrs.opacity,0);
  assert.equal(h.frames.size,1);
  for (let ms=0;ms<=1500;ms+=50) h.frame(ms);
  assert.equal(h.frames.size,0);
  await h.$('refresh').fire('click');
  assert.equal(h.frames.size,0);
  assert.equal(h.$('event-list').children.length,1);
  h.setResponse({...seeded,events:[operation(1,'publish'),operation(2,'read',seeded.agents[2].agentId)]});
  await h.$('refresh').fire('click');
  assert.equal(h.$('beam0').attrs.opacity,1);
  assert.equal(h.$('beam1').attrs.opacity,0);
  assert.equal(h.$('event-count').textContent,2);
});

test('event inspection preserves the replay selection across incoming events and lock clears history', async () => {
  const h = harness();
  const events = [operation(1,'register'),operation(2,'publish')];
  h.setResponse({...seeded,events});
  await h.unlock(token);
  assert.equal(h.frames.size,0);
  h.$('event-list').children[0].children[0].onclick();
  assert.equal(h.$('run-state').textContent,'Paused');
  assert.equal(h.$('event-kind').textContent,'Published');
  const at = h.$('scrub').value;
  h.setResponse({...empty,events:[...events,operation(3,'revoke')],revokedAgents:1,
    agents:[{...row,revoked:true,publishing:false,publishConsent:false}]});
  await h.$('refresh').fire('click');
  assert.equal(h.$('scrub').value,at);
  assert.equal(h.$('event-kind').textContent,'Published');
  assert.equal(h.$('metric-revoked').textContent,1);
  assert.match(h.$('diagram').innerHTML,/Agent 1/);
  h.$('event-filter').value='access'; h.$('event-filter').onchange();
  assert.equal(h.$('event-count').textContent,2);
  h.$('replay-all').onclick();
  assert.equal(h.$('event-kind').textContent,'Registered');
  h.$('scrub').value='5900'; h.$('scrub').oninput();
  assert.equal(h.$('event-kind').textContent,'Revoked');
  h.$('play').onclick();
  for (let ms=0;ms<1000;ms+=50) h.frame(ms);
  assert.equal(h.frames.size,0);
  h.$('live-mode').onclick();
  assert.doesNotMatch(h.$('diagram').innerHTML,/Agent 1/);
  assert.equal(h.calls.length,2);
  h.$('lock-btn').fire('click');
  assert.equal(h.$('event-list').children.length,0);
  assert.equal(h.$('event-label').textContent,'');
});

test('reduced motion, zoom bounds, drag and status filtering work independently of the event stream', async () => {
  const h = harness({reduced:true,mobile:true});
  const svg = new Element();
  svg.getBoundingClientRect=()=>({width:360,height:382});
  const graph = h.$('diagram');
  graph.firstElementChild=svg;
  graph.setPointerCapture=()=>{};
  h.setResponse({...empty,events:[]}); await h.unlock(token);
  h.setResponse({...seeded,events:[operation(1,'disconnect')],agentStatus:{[row.agentId]:'disconnected'}});
  await h.$('refresh').fire('click');
  assert.equal(h.frames.size,0);
  h.$('filter').value='disconnected';h.$('filter').onchange();
  assert.equal(h.$('visible-count').textContent,1);
  for(let i=0;i<20;i++) h.$('zoom-in').onclick();
  assert.equal(h.$('zoom-fit').textContent,'300%');
  const centered=svg.attrs.viewBox;
  graph.onpointerdown({button:0,target:{closest:()=>false},clientX:10,clientY:20,pointerId:7});
  graph.onpointermove({clientX:90,clientY:90,pointerId:7});
  assert.notEqual(svg.attrs.viewBox,centered);
  graph.onpointerup({pointerId:7});
  graph.onkeydown({key:'Home',preventDefault(){}});
  assert.equal(svg.attrs.viewBox,'0 0 360 382');
  h.$('guide-mode').onclick();
  assert.equal(h.$('stages').hidden,false);
  h.$('live-mode').onclick();
  assert.equal(h.$('stages').hidden,true);
});

test('decision catalog matches all extension indicator titles and remediation',async()=>{
  const {RULES}=await import('../extension/agent.js');
  const {EVIDENCE_RULES}=await import('../extension/evidence.js');
  const expected=Object.fromEntries([...RULES,...EVIDENCE_RULES].map(r=>[r.id,[r.title,r.recommendation]]));
  assert.deepEqual(guidance,expected);
});

test('decision inspector pins event-time evidence, saves scoped review and clears on lock',async()=>{
  const h=harness();
  const events=[operation(1,'register'),operation(2,'consent'),operation(3,'publish')];
  const snapshot={...seeded, events, reviews:{}, decisionEvidence:{
    1:{authority:'signed',sequence:1},2:{authority:'signed',sequence:2,read:false,publish:true,until:1800000300},
    3:{authority:'signed',sequence:3,grant:2,until:1800000300,expires:1800000120}}};
  h.setResponse(snapshot);await h.unlock(token);
  assert.equal(h.$('decision-title').textContent,'Published');
  assert.equal(h.$('decision-steps').children.length,3);
  assert.equal(h.$('decision-evidence').children[2].textContent,'Consent #2');
  assert.match(h.$('guidance-text').textContent,/POST over HTTPS/);
  h.$('decision-steps').children[1].children[0].onclick();
  assert.equal(h.$('decision-title').textContent,'Consent updated');
  h.setResponse({...snapshot,events:[...events,operation(4,'revoke')],reviews:{'event:2':'flagged'}});
  await h.$('event-flagged').onclick();
  assert.equal(h.calls[1].url,'/console/api/reviews');
  assert.deepEqual(JSON.parse(h.calls[1].options.body),{meshId:snapshot.meshId,target:'event:2',status:'flagged'});
  assert.equal(h.$('event-review-status').textContent,'Flagged');
  assert.equal(h.$('decision-title').textContent,'Consent updated');
  h.$('latest-decision').onclick();
  assert.equal(h.$('decision-title').textContent,'Revoked');
  h.$('lock-btn').fire('click');
  assert.equal(h.$('decision-meta').title,'');
  assert.equal(h.$('decision-steps').children.length,0);
  assert.equal(h.$('decision-evidence').children.length,0);
  assert.equal(h.$('event-reviewed').disabled,true);
});

test('case evidence handles exclusions and abstention and does not carry a review into a new case',async()=>{
  const h=harness();
  h.setResponse(seeded);await h.unlock(token);
  const report=structuredClone(trustReport);
  const scenario=report.scenarios.find(s=>s.scenarioId==='sparse-history');
  for(const d of scenario.decisions){
    d.trace={majority:{yes:'0',no:'5',support:5},weighted:{yes:'0',no:'17/18',support:1,reason:'insufficient-support'},
      votes:scenario.scores.map(a=>({agentId:a.agentId,verdict:d.label,weight:a.eligible?'17/18':null}))};
  }
  h.setResponse(report);await h.$('run-trust').fire('click');
  h.$('trust-scenario').value='sparse-history';h.$('trust-scenario').fire('change');
  assert.equal(h.$('case-verdict').textContent,'Abstained');
  assert.match(h.$('case-steps').children[2].textContent,/Too few eligible voters/);
  h.$('voter-select').value='sim-limited-1';h.$('voter-select').onchange();
  assert.match(h.$('voter-contribution').textContent,/too few observations/);
  h.setResponse({...seeded,reviews:{'case:sparse-history:H01':'reviewed'}});
  await h.$('case-reviewed').onclick();
  assert.equal(JSON.parse(h.calls[2].options.body).target,'case:sparse-history:H01');
  assert.equal(h.$('case-review-status').textContent,'Reviewed');
  h.$('case-select').value='H02';h.$('case-select').onchange();
  assert.equal(h.$('case-review-status').textContent,'Unreviewed');
  h.$('lock-btn').fire('click');
  assert.equal(h.$('case-steps').children.length,0);
  assert.equal(h.$('voter-contribution').textContent,'');
});

test('stale data disables both review buttons and late review cannot reopen a locked console',async()=>{
  const h=harness();
  h.setResponse({...seeded,events:[operation(1,'publish')]});
  await h.unlock(token);
  h.fail(true);await h.$('refresh').fire('click');
  assert.equal(h.$('event-flagged').disabled,true);
  h.fail(false);await h.$('refresh').fire('click');
  let finish;
  h.pending(()=>new Promise(resolve=>{finish=resolve}));
  const request=h.$('event-flagged').onclick();
  h.$('lock-btn').fire('click');
  finish({status:200,ok:true,json:async()=>({...seeded,reviews:{'event:1':'flagged'}})});
  await request;
  assert.equal(h.$('workspace').hidden,true);
  assert.equal(h.$('review-count').textContent,'');
});

test('incident desk handles new reports, revisions, pairing and lock',async()=>{
  const h=harness();
  await h.unlock(token);
  const item={id:'1234567890abcdef',status:'open',created:1800000000,codes:['IM-003'],history:[],revision:1};
  h.setResponse({...empty,incidents:[item]});
  await h.$('refresh').fire('click');
  assert.equal(h.$('desk-alert').hidden,false);
  assert.equal(h.$('advance').textContent,'Investigate');
  h.setResponse({...empty,incidents:[{...item,revision:2,status:'investigating'}]});
  await h.$('advance').onclick();
  assert.deepEqual(JSON.parse(h.calls.at(-1).options.body),{id:item.id,status:'investigating',revision:1});
  assert.equal(h.$('advance').textContent,'Resolve');
  h.setResponse({code:'x'.repeat(32),expires:1800000120});
  await h.$('pair').onclick();
  assert.equal(h.$('pair-box').hidden,false);
  h.$('lock-btn').fire('click');
  assert.equal(h.$('pair-code').value,'');
  assert.equal(h.$('incident-list').children.length,0);
});

test('read-only console keeps demo, role and revocation actions unavailable',async()=>{
  const h=harness();
  h.setResponse({...seeded,role:'viewer'});
  await h.unlock(token);
  assert.equal(h.$('demo').hidden,true);
  assert.equal(h.$('access-panel').hidden,true);
  assert.equal(h.$('pair').hidden,true);
  assert.equal(h.$('agent-rows').querySelectorAll('button').length,0);
  assert.equal(h.$('run-trust').disabled,false);
});

test('locking immediately clears temporary credentials and timers',async()=>{
  const h=harness();
  await h.unlock(token);
  h.$('access-role').value='viewer';
  h.setResponse({token:'abc',role:'viewer',expires:1800000100});
  await h.$('issue-token').onclick();
  assert.equal(h.$('issued-token').value,'abc');
  h.$('lock-btn').fire('click');
  assert.equal(h.$('issued-token').value,'');
  assert.equal(h.$('access-panel').hidden,true);
});

test('trend chart drills into a retained incident and clears on lock',async()=>{
  const h=harness();
  h.setResponse({...empty,incidents:[{id:'1234567890abcdef',status:'open',created:empty.serverTime,
    codes:['IM-003'],history:[],revision:1}]});
  await h.unlock(token);
  assert.equal(h.$('received').textContent,1);
  h.$('period').value='30';h.$('period').onchange();
  assert.equal(h.$('daily-bars').children.length,30);
  h.$('daily-bars').children.at(-1).onclick();
  h.$('day-list').children[0].onclick();
  assert.ok(h.$('incidents').scrolled);
  h.$('lock-btn').fire('click');
  assert.equal(h.$('daily-bars').children.length,0);
  assert.equal(h.$('day-list').children.length,0);
});

test('named login keeps password out of snapshots and locks the server session', async()=>{
  const h=harness(), $=h.$;
  $('login-name').value='operator';
  $('login-password').value='local-only password';
  h.pending(async()=>{
    h.pending(null);
    return {ok:true,status:200,json:async()=>({name:'operator',token})};
  });
  await $('login-form').fire('submit');
  assert.equal($('login-password').value,'');
  assert.equal(h.calls[0].url,'/console/api/login');
  assert.equal(h.calls[1].options.body,undefined);
  assert.equal($('workspace').hidden,false);
  assert.equal($('terminal-grants').hidden,true);
  h.setResponse({users:[{name:'visitor',role:'viewer',enabled:true,active:true}],events:[{actor:'visitor',subject:'visitor',at:100,event:'login'}]});
  await $('load-operators').onclick();
  assert.equal($('operator-events').children.length,1);
  assert.equal($('operator-list').querySelectorAll('button').length,2);
  $('lock-btn').fire('click');
  assert.equal(h.calls.at(-1).url,'/console/api/logout');
  assert.equal($('operator-list').children.length,0);
  assert.equal($('operator-events').children.length,0);
});

test('session list uses opaque references, scoped sign out, and clears on lock', async()=>{
  const h=harness(), $=h.$;
  h.pending(async()=>{
    h.pending(null);
    return {ok:true,status:200,json:async()=>({name:'viewer01',token})};
  });
  $('login-name').value='viewer01';
  $('login-password').value='test credential only';
  $('keep-others').checked=true;
  await $('login-form').fire('submit');
  assert.equal(JSON.parse(h.calls[0].options.body).keepOthers,true);
  assert.equal($('security-panel').hidden,false);
  const sess={started:100,lastActive:200,expires:1100};
  const security={name:'viewer01',role:'viewer',events:[{at:100,event:'login'}],
    sessions:[{...sess,id:'a'.repeat(24),current:true},{...sess,id:'b'.repeat(24),current:false}]};
  h.setResponse(security);
  await $('load-sessions').onclick();
  assert.equal($('security-sessions').children.length,2);
  h.setResponse({...security,sessions:security.sessions.slice(0,1)});
  await $('security-sessions').querySelectorAll('button')[0].onclick();
  assert.deepEqual(JSON.parse(h.calls.at(-1).options.body),{end:'b'.repeat(24)});
  assert.equal($('end-others').hidden,true);
  $('current-password').value='sensitive password';
  $('lock-btn').fire('click');
  assert.equal($('security-sessions').children.length,0);
  assert.equal($('security-history').children.length,0);
  assert.equal($('current-password').value,'');
});

test('recovery code is cleared on lock and never submitted in a URL',async()=>{
  const h=harness(), $=h.$;
  await h.unlock(token);
  $('access-panel').open=true;
  $('recovery-user').value='alex';
  h.setResponse({name:'alex',code:'a'.repeat(64),expires:1800000600});
  await $('recovery-issue').onclick();
  assert.equal($('recovery-code').value,'a'.repeat(64));
  $('lock-btn').fire('click');
  assert.equal($('recovery-code').value,'');
  $('reset-name').value='alex';
  $('reset-code').value='a'.repeat(64);
  $('reset-password').value=$('reset-confirm').value='updated credential';
  h.pending(async()=>({ok:true,status:200}));
  await $('reset-form').fire('submit');
  const call=h.calls.at(-1);
  assert.equal(call.url,'/console/api/reset-password');
  assert.equal(call.options.method,'POST');
  assert.equal(call.options.headers['X-Admin-Token'],undefined);
  assert.equal($('reset-code').value,'');
  assert.equal($('reset-password').value,'');
  assert.equal($('login-name').value,'alex');
  assert.equal($('workspace').hidden,true);
});

test('audit request stays separate from ordinary snapshots and cannot repopulate a locked tab',async()=>{
  const h=harness(), $=h.$;
  h.setResponse({...empty,role:'admin'});
  await h.unlock(token);
  assert.equal($('audit-panel').hidden,false);
  let finish;
  h.pending(()=>new Promise(resolve=>{finish=resolve;}));
  $('audit-panel').open=true;
  const pending=$('audit-panel').fire('toggle');
  const request=h.calls.at(-1);
  assert.equal(request.url,'/console/api/audit');
  assert.equal(request.options.cache,'no-store');
  $('lock-btn').fire('click');
  assert.ok(request.options.signal.aborted);
  finish({ok:true,status:200,json:async()=>{throw Error('must ignore');}});
  await pending;
  assert.equal($('audit-panel').hidden,true);
  assert.equal($('audit-status').textContent,'');
  assert.equal($('audit-json').disabled,true);
});

test('audit view clears private rows on failure and permits a fresh poll',async()=>{
  const h=harness(), $=h.$;
  h.setResponse({...empty,role:'admin'});
  await h.unlock(token);
  const report={asOf:100,historyLimit:200,accounts:[],sessions:[],events:[],alerts:[],
    summary:{accepted:0,rejected:0,enabled:0,protected:0}};
  h.setResponse(report);
  $('audit-panel').open=true;
  await $('audit-panel').fire('toggle');
  assert.equal($('audit-content').hidden,false);
  h.fail(true);
  await $('audit-refresh').onclick();
  assert.equal($('audit-content').hidden,true);
  assert.equal($('audit-json').disabled,true);
  assert.equal($('audit-bars').children.length,0);
  assert.equal($('workspace').hidden,false);
  h.fail(false);
  await $('audit-refresh').onclick();
  assert.equal($('audit-content').hidden,false);
});
