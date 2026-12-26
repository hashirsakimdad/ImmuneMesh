// Confirm that only the opt-in build can contact the local incident desk.
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {resolve} from 'node:path';
const path=resolve('artifacts/connected-extension');
const manifest=dir=>JSON.parse(readFileSync(resolve(dir,'manifest.json'),'utf8'));
const original=manifest('extension'),local=manifest(path);
assert.deepEqual(local.permissions,original.permissions);
assert.deepEqual(local.permissions,['activeTab','scripting']);
for(const key of ['host_permissions','optional_host_permissions','background','content_scripts','externally_connectable']){
  assert.equal(local[key],undefined);
}
const before=original.content_security_policy.extension_pages;
assert.match(before,/connect-src 'none'/);
assert.equal(local.content_security_policy.extension_pages,before.replace("connect-src 'none'",'connect-src ws://127.0.0.1:8767'));
const read=name=>readFileSync(resolve(path,name),'utf8');
assert.match(read('popup.js'),/attachHandoff\(report,audit\)/);
assert.doesNotMatch(readFileSync('extension/popup.js','utf8'),/attachHandoff/);
const visited=new Set();
function checkModule(name){
  if(visited.has(name))return;
  visited.add(name);
  assert.ok(existsSync(resolve(path,name)));
  for(const match of read(name).matchAll(/from ['"]\.\/([^'"]+)['"]/g))checkModule(match[1]);
}
checkModule('popup.js');
assert.ok(visited.has('handoff.js'));
const {browserCodes}=await import('../artifacts/connected-extension/handoff.js');
const {buildAudit}=await import('../artifacts/connected-extension/audit-report.js');
const {inspectActiveTab}=await import('../artifacts/connected-extension/browser-adapter.js');
const tab={id:7,url:'https://example.test/?private'};
const snapshot={version:1,scheme:'https:',baseUnusual:false,truncated:false,counts:{
  forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:0,passwordCrossOriginAction:0,passwordUnknownAction:0,
  mixedActiveResources:0,mixedPassiveResources:0,externalScripts:0,inlineScripts:0,iframes:0,unprotectedCrossOriginScripts:0
}};
const api={tabs:{query:async()=>[tab],get:async()=>tab},
  scripting:{executeScript:async()=>[{result:snapshot}]}};
const result=await inspectActiveTab(api,{userInitiated:true});
assert.equal(result.status,'complete');
const audit=buildAudit(result.report);
assert.deepEqual(browserCodes(audit),['IM-003']);
assert.doesNotMatch(JSON.stringify(audit),/example.test|private/);
console.log('PASS: packaged browser adapter, redaction, handoff codes and loopback policy using a tab double.');
