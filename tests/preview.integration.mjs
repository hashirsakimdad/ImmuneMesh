// Run our own just-built offline UI against a DOM double, with no network APIs.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { Element } from './support/console-dom.js';

const html=readFileSync('artifacts/ImmuneMesh-12.html','utf8');
const src=html.split('<script>')[1].split('</script>')[0];
assert.doesNotMatch(html,/fetch\(|WebSocket|X-Admin-Token|\/console\//);
assert.match(html,/data-mode="signal"/);
assert.doesNotMatch(html,/id="(?:layout|theme)"|applyTheme|nightMode|data-mode=orbit/);
const ids=new Set(Array.from(html.split('<script>')[0].matchAll(/ id="([^"]+)"/g),x=>x[1]));
const elements=new Map();
const $=id=>{
 if(!ids.has(id)&&!/^((node|pulse|link|haze|line|guides|beam|packet|trail)\d|rotor)$/.test(id))throw Error('Unbound ID '+id);
 if(!elements.has(id))elements.set(id,new Element());
 return elements.get(id);
};
const window={addEventListener(){},matchMedia:()=>({matches:false,addEventListener(){}})};
const document={documentElement:new Element('html'),getElementById:$,createElement:t=>new Element(t),querySelectorAll:()=>[],addEventListener(){}};
const frames=new Map();let serial=0;
const frame=now=>{for(const [id,fn] of [...frames]){frames.delete(id);fn(now)}};
const context=vm.createContext({document,window,location:{hash:''},setInterval(){},cancelAnimationFrame:i=>frames.delete(i),requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial},console,assert});
vm.runInContext(src,context);
for(let ms=0;ms<10000;ms+=16)frame(ms);
assert.equal(frames.size,0);
vm.runInContext(`
assert.equal(snapshot.registeredAgents,3);
assert.equal($('audit-total').textContent,1);
assert.equal($('audit-bars').children.length,12);
$('audit-kind').value='rejected';$('audit-kind').onchange();
assert.equal($('audit-events').children.length,6);
$('audit-refresh').onclick();
assert.equal($('audit-events').children.length,14);
$('audit-case').value='000000000000002a';$('audit-case').onchange();
assert.equal($('audit-history').children.length,2);
assert.equal($('audit-resolve').hidden,true);
const initialIncidents=snapshot.incidents.length;
assert.equal($('incident-evidence').querySelectorAll('details').length,2);
assert.match($('assist-basis').textContent,/priority over/);
$('desk-search').value='IM-002';$('desk-search').oninput();
assert.equal($('incident-list').children.length,1);
$('desk-priority').value='routine';$('desk-priority').onchange();
assert.equal($('incident-detail').hidden,true);
assert.equal($('incident-evidence').children.length,0);
assert.equal($('assist-basis').textContent,'');
assert.equal($('advance').disabled,true);
$('desk-reset').onclick();
$('desk-order').value='review';$('desk-order').onchange();
assert.equal($('incident-list').children[0].children.at(-1).textContent,'Credential handling');
$('desk-reset').onclick();
assert.equal($('incident-list').children.length,initialIncidents);
$("preview-message").onclick();
assert.match($("message-text").textContent,/Preview only/);
assert.equal($("send-message").hidden,true);
assert.match($("assist-title").textContent,/credential/);
assert.ok($("assist-related").children.length>=3);
$("label-urgent").onclick();
assert.equal(snapshot.incidents[0].priority.label,"urgent");
const urgent=$("review-matrix").querySelectorAll("button")[0];
assert.equal(urgent.textContent,"1");urgent.onclick();
assert.equal($("matrix-results").children.length,1);
$("matrix-results").children[0].onclick();
$("label-clear").onclick();
assert.equal(snapshot.incidents[0].priority.label,"clear");
$('pair').onclick();
assert.equal(snapshot.incidents.length,initialIncidents+1);
assert.equal($('desk-alert').hidden,false);
$('desk-alert').onclick();
assert.equal($('advance').textContent,'Investigate');
$('advance').onclick();
assert.equal($('advance').textContent,'Resolve');
$('advance').onclick();
assert.equal($('advance').textContent,'Reopen');
assert.equal($('incident-history').children.length,3);
assert.equal($('incident-path').children[2].attrs['aria-current'],'step');
$('period').value='30';$('period').onchange();
assert.equal($('daily-bars').children.length,30);
assert.equal($('received').textContent,initialIncidents+1);
$('refresh').onclick();
assert.equal(snapshot.incidents.length,initialIncidents);
assert.equal(snapshot.activePublishingAgents,2);
assert.equal($('event-list').children.length,9);
{
 for(const mobile of [false,true]){
  assert.doesNotMatch(makeScene(members,mobile),/NaN|undefined|Infinity/);
  for(let i=0;i<144;i++)frame(members,mobile,i/144,3,(id,k,v)=>assert(!/NaN|undefined|Infinity/.test(v)));
 }
}
$('event-list').children[0].children[0].onclick();
assert.equal($('event-kind').textContent,'Summary read');
assert.equal($('run-state').textContent,'Paused');
$('live-mode').onclick();
$('node1').onclick();$('to-agent').onclick();
assert.equal($('agent-rows').children.length,1);
$('agent-rows').querySelectorAll('button')[0].fire('click');
$('confirm-revoke').onclick();$('revoke-dialog').onclose();
assert.equal(snapshot.activePublishingAgents,1);
assert.equal(recent.at(-1).kind,'revoke');
$('refresh').onclick();
assert.equal(recent.length,9);
$('authorize-demo').checked=true;$('authorize-demo').onchange();$('seed').onclick();
assert.equal(snapshot.registeredAgents,6);
$('group').value='1';$('group').onchange();
$('live-mode').onclick();
assert.match($('diagram').innerHTML,/Publisher 3/);
$('run-memory').onclick();$('run-trust').onclick();
assert.equal($('case-verdict').textContent,'Absent');
assert.ok($('case-steps').children[2].textContent.includes('17/9'));
$('event-flagged').onclick();
assert.equal($('event-review-status').textContent,'Flagged');
$('case-reviewed').onclick();
assert.equal($('case-review-status').textContent,'Reviewed');
let nChecked=0, nVoters=0;
for(const s of sample.trust.scenarios){
 $('trust-scenario').value=s.scenarioId;
 $('trust-scenario').onchange();
 for(const d of s.decisions){
  $('case-select').value=d.caseId;
  $('case-select').onchange();
  assert.equal($('case-verdict').textContent, d.weighted==null?'Abstained':d.weighted?'Present':'Absent');
  nChecked++;
  for(const a of s.scores){
   $('voter-select').value=a.agentId;
   $('voter-select').onchange();
   assert.ok($('voter-contribution').textContent.includes('weight')||$('voter-contribution').textContent.includes('Excluded'));
   nVoters++;
  }
 }
}
assert.equal(nChecked,36);
console.log(nChecked,'case traces and',nVoters,'voter explanations validated');
$('trust-scenario').value=sample.trust.scenarios[0].scenarioId;
$('trust-scenario').onchange();
assert.equal($('case-review-status').textContent,'Reviewed');
$('refresh').onclick();
assert.equal($('event-review-status').textContent,'Unreviewed');
assert.equal($('case-review-status').textContent,'Unreviewed');
assert.equal($('memory-rounds').children.length,24);assert.equal($('trust-rows').children.length,11);
console.log('Offline HTML: 288 frames, Signal desktop and mobile, live, replay, filtering, revoke, reset, seeding, trust and memory passed');
`,context);
