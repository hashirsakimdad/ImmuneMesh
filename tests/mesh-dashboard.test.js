/** Event/state tests for console JS with a small DOM/fetch double.
 * These do not replace real Chromium acceptance or visual inspection.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../mesh/dashboard/dashboard.js', import.meta.url), 'utf8');
const token = 'x'.repeat(32);
class Element {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.events = {};
    this.textContent = ''; this.value = ''; this.hidden = true;
    this.disabled = false; this.checked = false; this.open = false;
    this.returnValue = ''; this.className = ''; this.attrs = {};
    const classes = new Set();
    this.classList = {
      add: k => classes.add(k), remove: k => classes.delete(k),
      contains: k => classes.has(k),
      toggle: (k, enabled) => enabled ? classes.add(k) : classes.delete(k),
    };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, handler) { this.events[name] = handler; }
  fire(name) { return this.events[name]?.({preventDefault(){}}); }
  setAttribute(name, value) { this.attrs[name] = value; }
  querySelectorAll(tag) { return this.children.flatMap(e => [
    ...(e.tag === tag ? [e] : []), ...e.querySelectorAll(tag),
  ]); }
  showModal() { this.open = true; }
  close(value) { this.open = false; this.returnValue = value; return this.fire('close'); }
}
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
function harness() {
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
  vm.runInNewContext(source, {document:{getElementById:$,createElement:tag=>new Element(tag)},
    fetch, setTimeout,clearTimeout,AbortController, setInterval:handler=>{tick=handler}, console});
  return {
    $,calls,tick:()=>tick(),setResponse:s=>{response=s},fail:value=>{fail=value},pending:fn=>{pending=fn},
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
  assert.equal(h.calls[1].url,'/console/api/trust');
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
