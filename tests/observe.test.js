import test from 'node:test';
import assert from 'node:assert/strict';
import { observeDocument } from '../extension/observe.js';
import { assess } from '../extension/agent.js';

const activeSelector = 'script[src], iframe[src], link[rel~="stylesheet"][href], object[data], embed[src]';
const passiveSelector = 'img[src], audio[src], video[src], source[src]';
function el(tag, attrs = {}) {
  return { tagName: tag.toUpperCase(),
    getAttribute: k => Object.hasOwn(attrs,k) ? attrs[k] : null,
    hasAttribute: k => Object.hasOwn(attrs,k),
    get value() { throw Error('Should not get value'); },
    get textContent() { throw Error('Should not read text'); } };
}
function root({ forms = [], scripts = [], active = [], passive = [], iframes = [], passwords = [], base = null } = {}) {
  const map = { form: forms, script: scripts, [activeSelector]: active, [passiveSelector]: passive, iframe: iframes,
    'input[type="password" i]': passwords };
  return { querySelector: selector => selector === 'base[href]' ? base : null,
    querySelectorAll: selector => map[selector] ?? [] };
}
function form(attrs, controls) { const node = el('form', attrs); node.elements = controls; return node; }
const password = el('input', { type:'password', value:'PRIVATE' });

test('reads only structural attributes and constructs aggregate counts', () => {
  const scripts = [el('script', { src: 'http://cdn.example.test/a.js?secret=FAKE_SECRET' }), el('script')];
  const s = observeDocument(root({forms:[form({method:'get',action:'http://identity.example.test/login?password=FAKE_SECRET'},[password])],
    scripts, active:[scripts[0]], passive:[el('img',{src:'http://cdn.example.test/a.png'})]}), 'https://example.test/login?secret=FAKE_SECRET');
  assert.equal(s.counts.passwordForms, 1);
  assert.equal(s.counts.passwordGetForms, 1);
  assert.equal(s.counts.passwordInsecureAction, 1);
  assert.equal(s.counts.passwordCrossOriginAction, 1);
  assert.equal(s.counts.mixedActiveResources, 1);
  assert.equal(s.counts.mixedPassiveResources, 1);
  assert.equal(s.counts.externalScripts, 1);
  assert.equal(s.counts.inlineScripts, 1);
  assert.doesNotMatch(JSON.stringify(assess(s)), /FAKE_SECRET|PRIVATE|example\.test/);
});
test('same-origin HTTPS POST plus integrity metadata does not create indicators', () => {
  const scripts = [el('script',{src:'https://cdn.example.test/a.js', integrity:'sha384-example'})];
  const s = observeDocument(root({ forms:[form({method:'POST',action:'/signin'},[password])],scripts,active:scripts }), 'https://example.test/signin');
  assert.deepEqual(assess(s).findings, []);
});
test('default GET and missing form action are handled', () => {
  const s = observeDocument(root({forms:[form({},[password])]}),'http://example.test/login');
  assert.deepEqual(assess(s).findings.map(f=>f.id), ['IM-002','IM-003','IM-001']);
});
test('base and submit-control overrides affect the possible destination', () => {
  const s = observeDocument(root({base:el('base',{href:'https://identity.example.test/'}),forms:[
    form({method:'post',action:'login'}, [password,el('button',{formmethod:'get',formaction:'http://example.test/login'})])
  ]}),'https://example.test/login');
  assert.equal(s.counts.passwordCrossOriginAction, 1);
  assert.equal(s.counts.passwordGetForms, 1);
  assert.equal(s.counts.passwordInsecureAction, 1);
});
test('dialog-only submission does not generate network submission findings', () => {
  const s = observeDocument(root({forms:[form({method:'dialog',action:'http://example.test/'},[password])]}),'https://example.test/');
  assert.deepEqual(assess(s).findings, []);
});
test('non-HTTP action is diagnostic; page scheme is restricted', () => {
  const s = observeDocument(root({forms:[form({method:'post',action:'mailto:help@example.test'},[password])]}),'https://example.test/');
  assert.equal(s.counts.passwordUnknownAction,1);
  assert.throws(()=>observeDocument(root(),'file:///private.txt'),/HTTP/);
});
test('large observations are capped and explicitly identified', () => {
  const s = observeDocument(root({ forms: Array.from({length:1501},()=>form({},[])) }), 'https://example.test/');
  assert.equal(s.counts.forms,1500);
  assert.equal(s.truncated,true);
  assert.ok(assess(s).findings.some(f=>f.id==='IM-010'));
});
test('password fields without an owning form are reported as an undetermined path', () => {
  const owned = Object.assign(el('input',{type:'password'}), { form: {} });
  const s = observeDocument(root({passwords:[password,owned]}),'https://example.test/');
  assert.equal(s.counts.passwordInputsOutsideForms,1);
  const [finding] = assess(s).findings;
  assert.equal(finding.id,'IM-008');
  assert.match(finding.evidence,/^1 password field\(s\) are outside any form/);
});
test('evidence separates an undeclared method from an explicit GET', () => {
  const evidence = attrs => assess(observeDocument(root({forms:[form(attrs,[password])]}),'https://example.test/'))
    .findings.find(f=>f.id==='IM-003').evidence;
  assert.match(evidence({}),/declare no method/);
  assert.doesNotMatch(evidence({method:'get'}),/declare no method/);
});
