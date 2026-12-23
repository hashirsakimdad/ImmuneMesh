import test from 'node:test';
import assert from 'node:assert/strict';
import { assessSupplementalEvidence, EVIDENCE_RULES } from '../extension/evidence.js';
import { EVIDENCE_FIXTURES } from '../demo/evidence-fixtures.js';
import { readEvidenceFile } from '../extension/evidence-file.js';
import { buildAudit, exportJSON, exportHTML, indicatorScore } from '../extension/audit-report.js';
import { assess } from '../extension/agent.js';
import { makeSnapshot } from './support/corpus.js';

const options={userAuthorized:true,scheme:'https:',provenance:'synthetic-lab'};
const ids=r=>r.findings.map(f=>f.id).sort();
const inspect=raw=>assessSupplementalEvidence(raw,options);
const header=values=>inspect({version:1,headers:values});
test('complete healthy fixture has zero supplemental indicators',()=>{
  const out=inspect(EVIDENCE_FIXTURES.healthy);
  assert.deepEqual(out.findings,[]);
  assert.deepEqual(out.coverage,{headers:'supplied',cookies:'sampled',tls:'supplied',cookieSamples:1});
});
test('risky fixture produces explicit header, cookie and transport indicators',()=>{
  const out=inspect(EVIDENCE_FIXTURES.risky);
  assert.deepEqual(ids(out),['IM-C001','IM-C002','IM-C004','IM-H002','IM-H003','IM-H004','IM-H005','IM-H007','IM-H008','IM-H009','IM-T001','IM-T002'].sort());
  assert.ok(out.findings.every(f=>f.provenance==='synthetic-lab'));
});
test('omitted evidence categories stay unassessed, not absent',()=>{
  const out=inspect({version:1,cookies:[]});
  assert.deepEqual(out.coverage,{headers:'not-assessed',cookies:'sampled',tls:'not-assessed',cookieSamples:0});
  assert.deepEqual(ids(out),[]);
});
test('separate consent is required before reading evidence',()=>{
  const trap={get version(){throw Error('accessed');}};
  assert.throws(()=>assessSupplementalEvidence(trap,{userAuthorized:false,scheme:'https:'}),/authorization/);
});
test('HTTP context skips HSTS and disallows supplied TLS metadata',()=>{
  const out=assessSupplementalEvidence({version:1,headers:{}},{...options,scheme:'http:'});
  assert.ok(!ids(out).includes('IM-H002'));
  assert.throws(()=>assessSupplementalEvidence({version:1,tls:{protocol:'TLS 1.3',certificateValid:true}},{...options,scheme:'http:'}),/HTTPS/);
});
test('report-only policy does not count as enforced CSP',()=>{
  const out=header({'content-security-policy-report-only':"default-src 'self'"});
  assert.ok(ids(out).includes('IM-H001')&&ids(out).includes('IM-H010'));
});
test('multiple or duplicate CSP policies are diagnostic, not a permissiveness verdict',()=>{
  for(const csp of [ ["default-src * 'unsafe-inline'","default-src 'none'"], "script-src *; script-src 'none'"]) {
    const out=header({'content-security-policy':csp});
    assert.ok(ids(out).includes('IM-H006'));
    for(const id of ['IM-H004','IM-H007','IM-H008','IM-H009']) assert.ok(!ids(out).includes(id));
  }
});
test('CSP nonce suppresses simplistic unsafe-inline heuristic and frame-ancestors wins',()=>{
  const out=header({'content-security-policy':"script-src 'nonce-FAKE_SECRET' 'unsafe-inline'; frame-ancestors *",'x-frame-options':'DENY'});
  assert.ok(!ids(out).includes('IM-H007'));
  assert.ok(ids(out).includes('IM-H004'));
  assert.doesNotMatch(JSON.stringify(out),/FAKE_SECRET/);
});
test('last recognized referrer policy determines heuristic',()=>{
  assert.ok(!ids(header({'referrer-policy':'unsafe-url, no-referrer'})).includes('IM-H005'));
  assert.ok(ids(header({'referrer-policy':'strict-origin, unsafe-url, unknown'})).includes('IM-H005'));
});
test('strictly reject raw cookie names, values, raw secret headers, unknown fields and invalid types',()=>{
  for(const bad of [
    {version:1,headers:{authorization:'FAKE_SECRET'}},
    {version:1,headers:{'set-cookie':'FAKE_SECRET'}},
    {version:1,headers:{'content-security-policy':'a\nb'}},
    {version:1,cookies:[{sensitive:true,secure:false,httpOnly:false,sameSite:'none',name:'x'}]},
    {version:1,cookies:[{sensitive:true,secure:false,httpOnly:false,sameSite:'none',value:'FAKE_SECRET'}]},
    {version:1,tls:{protocol:'unknown',certificateValid:'yes'}},
    {version:2,headers:{}},{version:1},{version:1,headers:null},{version:1,cookies:[{}]}
  ]) assert.throws(()=>inspect(bad),TypeError);
});
test('unknown TLS status receives only an informational diagnostic',()=>{
  const out=inspect({version:1,tls:{protocol:'unknown',certificateValid:null}});
  assert.deepEqual(ids(out),['IM-T003']);
});
test('cookie indicators are scoped to sampled attributes and sensitive attestation',()=>{
  const out=inspect({version:1,cookies:[
    {sensitive:false,secure:false,httpOnly:false,sameSite:'unspecified'},
    {sensitive:true,secure:true,httpOnly:true,sameSite:'unspecified'}
  ]});
  assert.deepEqual(ids(out),['IM-C003']);
});
test('readEvidenceFile bounds files and checks authorization before access',async()=>{
  const trap={size:20,text:()=>{throw Error('accessed');}};
  await assert.rejects(()=>readEvidenceFile(trap,false),/authorization/);
  await assert.rejects(()=>readEvidenceFile({size:16385,text:()=>''},true),/16 KiB/);
  await assert.rejects(()=>readEvidenceFile({size:4,text:async()=>'{bad'},true),/Invalid/);
  assert.deepEqual(await readEvidenceFile({size:13,text:async()=>'{"version":1}'},true),{version:1});
});
test('audit triage aggregates distinct known indicators and keeps provenance',()=>{
  const dom=assess(makeSnapshot({scheme:'https:',counts:{forms:1,passwordForms:1,passwordGetForms:1}}));
  const extra=inspect({version:1,tls:{protocol:'TLS 1.0',certificateValid:false}});
  const audit=buildAudit(dom,extra);
  assert.deepEqual(audit.summary,{high:3,medium:0,low:0,info:0});
  assert.equal(audit.triage.score,45);
  assert.equal(audit.coverage.tls,'supplied');
  assert.equal(audit.findings.length,3);
  assert.equal(indicatorScore([...audit.findings,...audit.findings]),45);
  assert.equal(indicatorScore(EVIDENCE_RULES),96);
  assert.equal(indicatorScore([...EVIDENCE_RULES,{id:'IM-002'}]),100);
});
test('redacted report exports contain no input header tokens, URLs or cookies and HTML is escaped',()=>{
  const extra=header({'content-security-policy':"script-src 'nonce-FAKE_SECRET' https://private.example/path?secret=FAKE_SECRET; frame-ancestors 'none'"});
  const audit=buildAudit(assess(makeSnapshot()),extra);
  const json=exportJSON(audit),html=exportHTML(audit);
  assert.doesNotMatch(json+html,/FAKE_SECRET|private\.example/);
  assert.match(html,/default-src 'none'/);
  assert.deepEqual(JSON.parse(json).coverage,audit.coverage);
  const fake={...audit,findings:[{...audit.findings[0],title:'<script>alert(1)</script>'}]};
  assert.doesNotMatch(exportHTML(fake),/<script>/);
});
const healthy={'strict-transport-security':'max-age=86400','x-content-type-options':'nosniff','x-frame-options':'DENY'};
const csp=(policy,extra={})=>ids(header({...healthy,'content-security-policy':policy,...extra}));
test('CSP without a script or default directive is incomplete',()=>{
  for(const policy of ['upgrade-insecure-requests',"frame-ancestors 'none'","script-src-elem 'self'"]) assert.deepEqual(csp(policy),['IM-H001'],policy);
  assert.deepEqual(csp("default-src 'self'"),[]);
});
test('CSP keywords are case-insensitive and element/attribute directives are considered',()=>{
  assert.deepEqual(csp("script-src 'self' 'UNSAFE-INLINE' 'Unsafe-Eval'"),['IM-H007','IM-H008']);
  assert.deepEqual(csp("default-src 'self'; script-src-elem * 'unsafe-inline'"),['IM-H007','IM-H009']);
  assert.deepEqual(csp("default-src 'self'; script-src-attr 'unsafe-inline'"),['IM-H007']);
  assert.deepEqual(csp("script-src 'unsafe-inline'; script-src-elem 'self'; script-src-attr 'none'"),[]);
});
test('strict-dynamic policy with legacy fallbacks is not flagged',()=>{
  assert.deepEqual(csp("script-src 'nonce-abc123==' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'; base-uri 'none'"),[]);
  assert.deepEqual(csp("script-src 'nonce-abc' https:"),['IM-H009']);
});
test('broad source expressions include schemes and wildcard hosts, not subdomain wildcards',()=>{
  for(const source of ['*','HTTPS:','http://*','https://*:443','*.com']) {
    assert.deepEqual(csp('script-src '+source),['IM-H009'],source);
    assert.deepEqual(csp("script-src 'self'; frame-ancestors "+source),['IM-H004'],source);
  }
  for(const source of ['https://cdn.example.test','*.example.test','https://*.example.test/js/']) assert.deepEqual(csp('script-src '+source),[],source);
});
test('HSTS accepts a quoted max-age and still rejects zero or malformed values',()=>{
  const hsts=v=>csp("default-src 'self'",{'strict-transport-security':v});
  assert.deepEqual(hsts('max-age="31536000"; includeSubDomains'),[]);
  for(const bad of ['max-age="0"','max-age=0','max-age="1','max-age=','max-age=1; max-age=2']) assert.deepEqual(hsts(bad),['IM-H002'],bad);
});
