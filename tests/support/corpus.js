// Hand-labelled synthetic observation corpus. Labels describe expected
// configured indicators, not real-world vulnerabilities.
export function makeSnapshot({counts = {}, ...overrides} = {}) {
  return {
    version:1, scheme:'https:', baseUnusual:false, truncated:false, ...overrides,
    counts:{forms:0,passwordForms:0,passwordGetForms:0,passwordInsecureAction:0,
      passwordCrossOriginAction:0,passwordUnknownAction:0,mixedActiveResources:0,
      mixedPassiveResources:0,externalScripts:0,inlineScripts:0,iframes:0,
      unprotectedCrossOriginScripts:0,...counts}
  };
}

const entry=(id,description,overrides,expected)=>({id,description,snapshot:makeSnapshot(overrides),expected});
const password={forms:1,passwordForms:1};
export const CORPUS=[
  entry('C01','Empty HTTPS page',{},[]),
  entry('C02','Same-origin HTTPS POST password form',{counts:password},[]),
  entry('C03','HTTP page without password form',{scheme:'http:'},['IM-001']),
  entry('C04','HTTP password action on an otherwise HTTPS page',{counts:{...password,passwordInsecureAction:1}},['IM-002']),
  entry('C05','GET password submission',{counts:{...password,passwordGetForms:1}},['IM-003']),
  entry('C06','Legitimate external identity provider, review indicator only',{counts:{...password,passwordCrossOriginAction:1}},['IM-004']),
  entry('C07','Mixed active references',{counts:{mixedActiveResources:2}},['IM-005']),
  entry('C08','Mixed media references',{counts:{mixedPassiveResources:3}},['IM-006']),
  entry('C09','Cross-origin script without integrity metadata',{counts:{externalScripts:1,unprotectedCrossOriginScripts:1}},['IM-007']),
  entry('C10','Cross-origin script with integrity metadata',{counts:{externalScripts:1}},[]),
  entry('C11','Unusual password submission action',{counts:{...password,passwordUnknownAction:1}},['IM-008']),
  entry('C12','Unusual base reference',{baseUnusual:true},['IM-009']),
  entry('C13','Capped partial observation',{truncated:true},['IM-010']),
  entry('C14','Multiple overlapping indicators',{scheme:'http:',counts:{...password,passwordGetForms:1,passwordInsecureAction:1,passwordCrossOriginAction:1}},['IM-001','IM-002','IM-003','IM-004']),
  entry('C15','Inline scripts and iframe counts without a matching indicator',{counts:{inlineScripts:2,iframes:1}},[]),
  entry('C16','Other form without password field',{counts:{forms:5}},[])
];
