import { validateReasoningInput } from './reasoning.js';
import { validateSnapshot } from './agent.js';

// An unkeyed digest of the redacted STRUCTURED audit core, not a signature,
// source attestation, page identifier, or authenticity proof. Display prose,
// model output, review decisions, and any unknown input fields are excluded.
const SCOPE='structured-audit-core-v1';
export function canonicalAuditCore(audit) {
  const checked=validateReasoningInput(audit);
  const snapshot=validateSnapshot(audit.snapshot);
  const pack=audit.rulePack;
  const c=audit.coverage;
  return JSON.stringify([
    1, audit.schemaVersion, audit.mode,
    [snapshot.version,snapshot.scheme,snapshot.truncated,snapshot.baseUnusual,
      Object.keys(snapshot.counts).sort().map(k=>[k,snapshot.counts[k]])],
    pack===null?null:[pack.packId,pack.version,pack.keyId,pack.verified,pack.enabledRules,pack.totalRules],
    [c.dom,c.headers,c.cookies,c.tls,c.cookieSamples,c.supplementalProvenance],
    [checked.summary.high,checked.summary.medium,checked.summary.low,checked.summary.info,audit.triage.score],
    [...checked.candidates].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
      .map(({id,severity,source,provenance})=>[id,severity,source,provenance])
  ]);
}
export async function createAuditIntegrity(audit) {
  const bytes=new TextEncoder().encode(canonicalAuditCore(audit));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Object.freeze({schemaVersion:1,algorithm:'SHA-256',scope:SCOPE,
    digest:Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')});
}
export async function sealAudit(audit) {
  if(Object.hasOwn(audit,'integrity')||Object.hasOwn(audit,'review')) throw new TypeError('Only a fresh audit can be fingerprinted.');
  const integrity=await createAuditIntegrity(audit);
  return Object.freeze({...audit,integrity});
}
export async function verifyAuditIntegrity(audit) {
  // Integrity verification is only useful if structural validation also passes.
  const expected=await createAuditIntegrity(audit);
  if(!Object.hasOwn(audit,'integrity')) return Object.freeze({status:'unsealed',digest:null});
  const actual=audit.integrity;
  if(!actual||Object.keys(actual).sort().join(',')!=='algorithm,digest,schemaVersion,scope'||
    actual.schemaVersion!==1||actual.algorithm!=='SHA-256'||actual.scope!==SCOPE||
    typeof actual.digest!=='string'||!/^[a-f0-9]{64}$/.test(actual.digest)||actual.digest!==expected.digest)
    return Object.freeze({status:'mismatch',digest:null});
  return Object.freeze({status:'matched',digest:expected.digest});
}
