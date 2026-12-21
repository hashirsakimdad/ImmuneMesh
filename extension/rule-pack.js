import { TRUSTED_KEYS } from './bundled-packs.js';

const FIELDS = ['formatVersion', 'packId', 'version', 'keyId', 'ruleIds', 'signature'].sort();
const REQUIRED_DIAGNOSTICS = ['IM-009', 'IM-010'];
const slug = /^[a-z0-9][a-z0-9-]{0,63}$/;
const base64 = /^[A-Za-z0-9+/]+={0,2}$/;
const decoder = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

export class RulePackError extends Error {
  constructor(message) { super(message); this.name = 'RulePackError'; }
}

/** Fixed-position, UTF-8 JSON tuple; array order is part of the signed payload. */
export function canonicalRulePack(pack) {
  return new TextEncoder().encode(JSON.stringify([
    pack.formatVersion, pack.packId, pack.version, pack.keyId, pack.ruleIds
  ]));
}

function parse(raw, knownRuleIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).sort().join(',') !== FIELDS.join(',')) throw new RulePackError('Invalid rule pack fields.');
  if (raw.formatVersion !== 1 || !Number.isSafeInteger(raw.version) || raw.version < 1 ||
      raw.version > 1_000_000 || typeof raw.packId !== 'string' || !slug.test(raw.packId) ||
      typeof raw.keyId !== 'string' || !slug.test(raw.keyId)) throw new RulePackError('Invalid rule pack metadata.');
  if (!Array.isArray(raw.ruleIds) || raw.ruleIds.length < 1 || raw.ruleIds.length > knownRuleIds.length ||
      [...raw.ruleIds].some(id => typeof id !== 'string' || !knownRuleIds.includes(id)) ||
      new Set(raw.ruleIds).size !== raw.ruleIds.length) throw new RulePackError('Invalid or unknown rule IDs.');
  if (!REQUIRED_DIAGNOSTICS.every(id => raw.ruleIds.includes(id))) throw new RulePackError('Mandatory diagnostics cannot be disabled.');
  if (!Object.hasOwn(TRUSTED_KEYS, raw.keyId)) throw new RulePackError('Untrusted rule-pack signing key.');
  if (typeof raw.signature !== 'string' || raw.signature.length !== 88 || !base64.test(raw.signature)) throw new RulePackError('Invalid rule-pack signature encoding.');

  // Copy the authenticated fields before asynchronous crypto work to prevent a
  // caller changing the rule list after validation but before assessment.
  return Object.freeze({
    formatVersion: raw.formatVersion, packId: raw.packId, version: raw.version,
    keyId: raw.keyId, ruleIds: Object.freeze([...raw.ruleIds]), signature: raw.signature
  });
}

/** Validate and verify a declarative pack using a pinned public trust anchor.
 * Never evaluate executable code or accept keys supplied by the pack.
 */
export async function verifyRulePack(raw, knownRuleIds) {
  const pack = parse(raw, knownRuleIds);
  try {
    const signature = decoder(pack.signature);
    if (signature.byteLength !== 64) throw new RulePackError('Invalid Ed25519 signature length.');
    const key = await crypto.subtle.importKey(
      'spki', decoder(TRUSTED_KEYS[pack.keyId]), 'Ed25519', false, ['verify']
    );
    if (!await crypto.subtle.verify('Ed25519', key, signature, canonicalRulePack(pack))) {
      throw new RulePackError('Rule-pack signature verification failed.');
    }
    return pack;
  } catch (error) {
    if (error instanceof RulePackError) throw error;
    throw new RulePackError('Rule-pack verification unavailable; inspection blocked.');
  }
}
