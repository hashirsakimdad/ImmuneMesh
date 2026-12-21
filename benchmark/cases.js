// Hand-labelled, controlled synthetic scenarios, intentionally distinct from
// the original 16-case regression corpus. Labels describe configured indicator
// matches; these are not independent field or vulnerability ground truth.
const baseline={version:1,scheme:'https:',baseUnusual:false,truncated:false,
  counts:{forms:0,passwordForms:0,passwordGetForms:0,passwordInsecureAction:0,
    passwordCrossOriginAction:0,passwordUnknownAction:0,mixedActiveResources:0,
    mixedPassiveResources:0,externalScripts:0,inlineScripts:0,iframes:0,unprotectedCrossOriginScripts:0}};
const secureHeaders={
  'content-security-policy':"default-src 'self'; frame-ancestors 'none'",
  'strict-transport-security':'max-age=86400',
  'x-content-type-options':'nosniff',
  'referrer-policy':'strict-origin-when-cross-origin'
};
const fixture=(id,description,{scheme='https:',counts={},baseUnusual=false,truncated=false,profile='standard',extra=null,expected=[]}={})=>({
  id,description,profile,snapshot:{...baseline,scheme,baseUnusual,truncated,counts:{...baseline.counts,...counts}},extra,expected
});
export const BENCHMARK_CASES=Object.freeze([
  fixture('B01','HTTPS with restricted supplied policies and secure sampled attributes',{
    counts:{forms:1,passwordForms:1},extra:{version:1,headers:secureHeaders,cookies:[{sensitive:true,secure:true,httpOnly:true,sameSite:'strict'}],tls:{protocol:'TLS 1.3',certificateValid:true}}}),
  fixture('B02','HTTP context with a GET submission and absent sampled headers',{
    scheme:'http:',counts:{forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1},extra:{version:1,headers:{}},
    expected:['IM-001','IM-002','IM-003','IM-H001','IM-H003','IM-H004']}),
  fixture('B03','Authentication profile does not infer excluded resource indicators',{
    profile:'authentication',counts:{forms:1,passwordForms:1,passwordGetForms:1,mixedActiveResources:2,externalScripts:1,unprotectedCrossOriginScripts:1},expected:['IM-003']}),
  fixture('B04','Resource profile does not infer excluded authentication indicators',{
    profile:'resources',counts:{forms:2,passwordForms:1,passwordGetForms:1,mixedActiveResources:1,externalScripts:1,unprotectedCrossOriginScripts:1},expected:['IM-005','IM-007']}),
  fixture('B05','Authorized external identity-provider destination remains a review signal',{
    counts:{forms:1,passwordForms:1,passwordCrossOriginAction:1},extra:{version:1,headers:secureHeaders},expected:['IM-004']}),
  fixture('B06','Report-only CSP with separate framing header',{
    extra:{version:1,headers:{'content-security-policy-report-only':"default-src 'none'",'x-frame-options':'DENY','strict-transport-security':'max-age=86400','x-content-type-options':'nosniff'}},
    expected:['IM-H001','IM-H010']}),
  fixture('B07','Multiple enforced policies require manual interpretation',{
    extra:{version:1,headers:{...secureHeaders,'content-security-policy':["script-src *","script-src 'none'; frame-ancestors 'none'"]}},expected:['IM-H006']}),
  fixture('B08','Nonce heuristic does not suppress eval or unrestricted framing indicator',{
    extra:{version:1,headers:{...secureHeaders,'content-security-policy':"script-src 'nonce-SYNTHETIC' 'unsafe-inline' 'unsafe-eval'; frame-ancestors *",'x-frame-options':'DENY'}},expected:['IM-H004','IM-H008']}),
  fixture('B09','Supplied empty HTTPS header sample is not a claim about real server absence',{
    extra:{version:1,headers:{}},expected:['IM-H001','IM-H002','IM-H003','IM-H004']}),
  fixture('B10','TLS metadata has unknown fields',{extra:{version:1,tls:{protocol:'unknown',certificateValid:null}},expected:['IM-T003']}),
  fixture('B11','Legacy protocol and supplied invalid certificate state',{extra:{version:1,tls:{protocol:'SSL 3.0',certificateValid:false}},expected:['IM-T001','IM-T002']}),
  fixture('B12','Two sampled cookie records with distinct attribute review signals',{
    extra:{version:1,cookies:[
      {sensitive:true,secure:false,httpOnly:false,sameSite:'unspecified'},
      {sensitive:false,secure:false,httpOnly:false,sameSite:'none'}
    ]},expected:['IM-C001','IM-C002','IM-C003','IM-C004']}),
  fixture('B13','Empty cookie sample and no other supplemental sources',{extra:{version:1,cookies:[]}}),
  fixture('B14','Focused scope preserves mandatory partial coverage diagnostics',{
    profile:'resources',truncated:true,baseUnusual:true,expected:['IM-009','IM-010']}),
  fixture('B15','Unusual submission and cross-origin script reference',{
    counts:{forms:2,passwordForms:2,passwordUnknownAction:1,externalScripts:2,unprotectedCrossOriginScripts:1},expected:['IM-007','IM-008']}),
  fixture('B16','Last recognized referrer policy is restrictive',{
    extra:{version:1,headers:{...secureHeaders,'referrer-policy':['unsafe-url','strict-origin','unknown']}}}),
  fixture('B17','Last recognized referrer policy is permissive',{
    extra:{version:1,headers:{...secureHeaders,'referrer-policy':'strict-origin, no-referrer-when-downgrade'}},expected:['IM-H005']}),
  fixture('B18','Broad script policy and media reference with valid modern TLS',{
    counts:{mixedPassiveResources:4},extra:{version:1,headers:{...secureHeaders,'content-security-policy':"default-src https: 'unsafe-inline'; frame-ancestors 'self'"},tls:{protocol:'TLS 1.2',certificateValid:true}},
    expected:['IM-006','IM-H007','IM-H009']}),
  fixture('B19','Positive HSTS, guarded frame policy, supplied non-sensitive cookie',{
    extra:{version:1,headers:{...secureHeaders,'strict-transport-security':'max-age=0001'},cookies:[{sensitive:false,secure:false,httpOnly:false,sameSite:'unspecified'}]}}),
  fixture('B20','Unknown CSP syntax combined with mixed source and explicit unknown certificate',{
    counts:{mixedActiveResources:1,mixedPassiveResources:1},extra:{version:1,headers:{...secureHeaders,'content-security-policy':"script-src *; script-src 'none'"},tls:{protocol:'TLS 1.3',certificateValid:null}},expected:['IM-005','IM-006','IM-H006','IM-T003']})
]);
