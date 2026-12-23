import { BUNDLED_PACKS } from './bundled-packs.js';
import { verifyRulePack } from './rule-pack.js';

const COUNT_KEYS = Object.freeze([
  'forms', 'passwordForms', 'passwordGetForms', 'passwordInsecureAction',
  'passwordCrossOriginAction', 'passwordUnknownAction', 'mixedActiveResources',
  'mixedPassiveResources', 'externalScripts', 'inlineScripts', 'iframes',
  'unprotectedCrossOriginScripts'
]);
// Added after the first exports. Absent in older audits, and left absent so that
// their fingerprints still verify.
const OPTIONAL_COUNT_KEYS = Object.freeze(['passwordImplicitGetForms', 'passwordInputsOutsideForms']);
const SEVERITY_ORDER = { high: 0, medium: 1, low: 2, info: 3 };
export const RULES = Object.freeze([
  { id: 'IM-001', severity: 'medium', title: 'Page uses unencrypted HTTP', when: s => s.scheme === 'http:', evidence: () => 'The page URL uses HTTP.', recommendation: 'Use HTTPS for pages that handle sensitive data.' },
  { id: 'IM-002', severity: 'high', title: 'Password form can use an HTTP destination', when: s => s.counts.passwordInsecureAction > 0, evidence: s => `${s.counts.passwordInsecureAction} password form(s) have an HTTP action.`, recommendation: 'Require HTTPS for password form destinations.' },
  { id: 'IM-003', severity: 'high', title: 'Password form can use GET', when: s => s.counts.passwordGetForms > 0, evidence: s => `${s.counts.passwordGetForms} password form(s) have a GET submission path.${s.counts.passwordImplicitGetForms ? ` ${s.counts.passwordImplicitGetForms} declare no method, so GET applies unless page script handles the submission.` : ''}`, recommendation: 'Use POST over HTTPS and keep credentials out of URLs.' },
  { id: 'IM-004', severity: 'medium', title: 'Password form points outside the page origin', when: s => s.counts.passwordCrossOriginAction > 0, evidence: s => `${s.counts.passwordCrossOriginAction} password form(s) have a different-origin action.`, recommendation: 'Review the destination against your expected identity provider.' },
  { id: 'IM-005', severity: 'medium', title: 'Mixed active resource references', when: s => s.counts.mixedActiveResources > 0, evidence: s => `${s.counts.mixedActiveResources} active HTTP resource reference(s) on an HTTPS page.`, recommendation: 'Replace HTTP resource references with HTTPS or remove them.' },
  { id: 'IM-006', severity: 'low', title: 'Mixed media resource references', when: s => s.counts.mixedPassiveResources > 0, evidence: s => `${s.counts.mixedPassiveResources} media HTTP resource reference(s) on an HTTPS page.`, recommendation: 'Use HTTPS media URLs; review browser behavior.' },
  { id: 'IM-007', severity: 'low', title: 'Cross-origin scripts without integrity metadata', when: s => s.counts.unprotectedCrossOriginScripts > 0, evidence: s => `${s.counts.unprotectedCrossOriginScripts} cross-origin script(s) lack an integrity attribute.`, recommendation: 'Review third-party scripts and consider Subresource Integrity for stable assets.' },
  { id: 'IM-008', severity: 'info', title: 'Password submission path could not be determined', when: s => s.counts.passwordUnknownAction > 0 || s.counts.passwordInputsOutsideForms > 0, evidence: s => [
    s.counts.passwordUnknownAction > 0 && `${s.counts.passwordUnknownAction} password form(s) have a non-HTTP(S) or unparseable action.`,
    s.counts.passwordInputsOutsideForms > 0 && `${s.counts.passwordInputsOutsideForms} password field(s) are outside any form; page script decides how they are sent.`
  ].filter(Boolean).join(' '), recommendation: 'Manually verify the intended submission behavior.' },
  { id: 'IM-009', severity: 'info', title: 'Unusual document base reference', when: s => s.baseUnusual, evidence: () => 'A document base reference could not be resolved as HTTP(S).', recommendation: 'Review the page base URL and relative references.' },
  { id: 'IM-010', severity: 'info', title: 'Observation was capped', when: s => s.truncated, evidence: () => 'At least one element group exceeded the observation limit.', recommendation: 'Treat the report as partial; manually review remaining elements.' }
].map(Object.freeze));

export function authorize({ userInitiated, pageUrl } = {}) {
  if (userInitiated !== true) return { allowed: false, reason: 'A direct user request is required.' };
  try {
    const url = new URL(pageUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
    return { allowed: true };
  } catch { return { allowed: false, reason: 'Only ordinary HTTP(S) pages are eligible.' }; }
}

export function validateSnapshot(raw) {
  if (!raw || raw.version !== 1 || !['http:', 'https:'].includes(raw.scheme) ||
      typeof raw.truncated !== 'boolean' || typeof raw.baseUnusual !== 'boolean' ||
      !raw.counts || typeof raw.counts !== 'object') throw new TypeError('Invalid observation.');
  const counts = {};
  for (const key of [...COUNT_KEYS, ...OPTIONAL_COUNT_KEYS.filter(k => Object.hasOwn(raw.counts, k))]) {
    const value = raw.counts[key];
    if (!Number.isSafeInteger(value) || value < 0 || value > 1500) throw new TypeError(`Invalid count: ${key}`);
    counts[key] = value;
  }
  if (counts.passwordForms > counts.forms || ['passwordGetForms','passwordInsecureAction','passwordCrossOriginAction','passwordUnknownAction'].some(k => counts[k] > counts.passwordForms) || counts.passwordImplicitGetForms > counts.passwordGetForms || counts.unprotectedCrossOriginScripts > counts.externalScripts) throw new TypeError('Inconsistent observation.');
  // Deliberately drop unknown fields; page data is never treated as instructions.
  return Object.freeze({ version: 1, scheme: raw.scheme, truncated: raw.truncated,
    baseUnusual: raw.baseUnusual, counts: Object.freeze(counts) });
}

// Only the signed agent path passes a filtered list. The legacy direct
// assess() API remains useful for deterministic rule testing.
function assessWithRules(raw, rules, rulePack = null) {
  const snapshot = validateSnapshot(raw);
  const findings = rules.filter(rule => rule.when(snapshot))
    .map(rule => Object.freeze({ id: rule.id, severity: rule.severity, title: rule.title,
      evidence: rule.evidence(snapshot), recommendation: rule.recommendation }))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.id.localeCompare(b.id));
  const summary = { high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of findings) summary[finding.severity]++;
  return Object.freeze({ schemaVersion: 1, mode: 'passive', snapshot,
    ...(rulePack ? { rulePack: Object.freeze({ packId: rulePack.packId, version: rulePack.version,
      keyId: rulePack.keyId, verified: true, enabledRules: rulePack.ruleIds.length,
      totalRules: RULES.length }) } : {}),
    summary: Object.freeze(summary), findings: Object.freeze(findings),
    disclaimer: 'DOM-based indicators only; not proof of exploitability or a security certification.' });
}

export function assess(raw) { return assessWithRules(raw, RULES); }

/** Bounded deterministic agent: authorize → verify signed scope → observe → assess → report. */
export async function runAgent({ pageUrl, userInitiated, observe, rulePack = BUNDLED_PACKS.standard, onStage = () => {} } = {}) {
  onStage('authorize');
  const permission = authorize({ userInitiated, pageUrl });
  if (!permission.allowed) return { status: 'blocked', reason: permission.reason };
  if (typeof observe !== 'function') throw new TypeError('An observation adapter is required.');
  // Verification fails closed before any browser injection.
  const verifiedPack = await verifyRulePack(rulePack, RULES.map(rule => rule.id));
  const enabledRules = RULES.filter(rule => verifiedPack.ruleIds.includes(rule.id));
  onStage('observe');
  const snapshot = await observe();
  onStage('assess');
  const report = assessWithRules(snapshot, enabledRules, verifiedPack);
  if (report.snapshot.scheme !== new URL(pageUrl).protocol) throw new Error('Page scheme changed during observation.');
  onStage('report');
  return { status: 'complete', report };
}
