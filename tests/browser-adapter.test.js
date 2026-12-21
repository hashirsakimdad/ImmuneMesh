import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectActiveTab } from '../extension/browser-adapter.js';
import { observeDocument } from '../extension/observe.js';

function browser({url = 'https://example.test/page?opaque=PRIVATE', changed = false, result = true} = {}) {
  const calls = [];
  const snapshot = {version:1,scheme:'https:',baseUnusual:false,truncated:false,counts:{
    forms:0,passwordForms:0,passwordGetForms:0,passwordInsecureAction:0,passwordCrossOriginAction:0,passwordUnknownAction:0,
    mixedActiveResources:0,mixedPassiveResources:0,externalScripts:0,inlineScripts:0,iframes:0,unprotectedCrossOriginScripts:0
  }};
  const api = {
    tabs:{
      query: async args => {calls.push(['query',args]); return [{id:42,url}]},
      get: async id => {calls.push(['get',id]); return {id,url:changed ? 'https://different.test' : url}}
    },
    scripting:{executeScript:async args=>{calls.push(['execute',args]);return [{result:result ? snapshot : undefined}]}}
  };
  return {api,calls,url};
}
test('no affirmative gesture means no Chrome API calls',async()=>{
  const {api,calls}=browser();
  assert.equal((await inspectActiveTab(api)).status,'blocked');
  assert.deepEqual(calls,[]);
});
test('ineligible active tab never receives injected code',async()=>{
  const {api,calls}=browser({url:'chrome://settings/'});
  assert.equal((await inspectActiveTab(api,{userInitiated:true})).status,'blocked');
  assert.deepEqual(calls.map(x=>x[0]),['query']);
});
test('active-tab adapter injects one isolated top-level read and redacts the report',async()=>{
  const {api,calls,url}=browser();
  const output=await inspectActiveTab(api,{userInitiated:true});
  assert.equal(output.status,'complete');
  assert.deepEqual(calls.map(x=>x[0]),['query','execute','get']);
  assert.deepEqual(calls[0][1],{active:true,currentWindow:true});
  assert.deepEqual(calls[1][1],{target:{tabId:42},func:observeDocument,args:[null,null,url],world:'ISOLATED'});
  assert.doesNotMatch(JSON.stringify(output),/PRIVATE|example\.test/);
});
test('navigation or missing injection result prevents report',async()=>{
  await assert.rejects(()=>inspectActiveTab(browser({changed:true}).api,{userInitiated:true}),/changed/);
  await assert.rejects(()=>inspectActiveTab(browser({result:false}).api,{userInitiated:true}),/unavailable/);
});
test('observer rejects a changed expected URL before DOM access',()=>{
  const forbidden={querySelector(){throw Error('DOM accessed');}};
  assert.throws(()=>observeDocument(forbidden,'https://changed.test/','https://original.test/'),/Page changed/);
});
