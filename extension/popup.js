import { sealAudit } from './audit-integrity.js';
import { runReasoningPipeline } from './reasoning.js';
import { inspectActiveTab } from './browser-adapter.js';
import { renderReport } from './report-view.js';
import { assessSupplementalEvidence } from './evidence.js';
import { readEvidenceFile } from './evidence-file.js';
import { buildAudit } from './audit-report.js';
import { BUNDLED_PACKS } from './bundled-packs.js';

const button = document.querySelector('#inspect');
const pack = document.querySelector('#rule-pack');
const consent = document.querySelector('#consent');
const evidenceConsent = document.querySelector('#evidence-consent');
const evidenceFile = document.querySelector('#evidence-file');
const status = document.querySelector('#status');
const report = document.querySelector('#report');
const stages = { authorize: 'Checking scope…', observe: 'Reading page structure…', assess: 'Assessing indicators…', report: 'Preparing report…' };
let busy = false;
pack.addEventListener('change', () => {
  if (busy) return;
  report.replaceChildren();
  consent.checked = false;
  evidenceConsent.checked = false;
  evidenceFile.value = '';
  button.disabled = true;
  status.textContent = 'Profile changed. Confirm authorization to inspect again.';
});
consent.addEventListener('change', () => { button.disabled = busy || !consent.checked; });
button.addEventListener('click', async () => {
  if (busy || !consent.checked) return;
  busy = true;
  button.disabled = true;
  consent.disabled = true;
  pack.disabled = true;
  evidenceConsent.disabled = true;
  evidenceFile.disabled = true;
  report.replaceChildren();
  try {
    const result = await inspectActiveTab(chrome, {
      userInitiated: consent.checked,
      rulePack: Object.hasOwn(BUNDLED_PACKS, pack.value) ? BUNDLED_PACKS[pack.value] : null,
      onStage: stage => { status.textContent = stages[stage]; }
    });
    if (result.status === 'blocked') { status.textContent = result.reason; return; }
    // Bind the DOM inspection to the user's click before awaiting file I/O.
    const supplied = evidenceConsent.checked
      ? await readEvidenceFile(evidenceFile.files[0], true) : null;
    const supplemental = evidenceConsent.checked
      ? assessSupplementalEvidence(supplied, {userAuthorized:true,scheme:result.report.snapshot.scheme}) : null;
    const audit=await sealAudit(buildAudit(result.report,supplemental));
    const reasoning=await runReasoningPipeline(audit);
    renderReport(report,Object.freeze({...audit,reasoning}));
    status.textContent = 'Inspection complete.';
  } catch (error) {
    if (evidenceConsent.checked && error instanceof TypeError) { status.textContent = 'Invalid redacted evidence. No combined report was generated.'; return; }
    if (error?.name === 'RulePackError') { status.textContent = 'Rule pack verification failed. No inspection performed.'; return; }
    status.textContent = 'Inspection unavailable. Open a regular authorized HTTP(S) page and try again.';
  } finally {
    busy = false;
    consent.checked = false;
    consent.disabled = false;
    pack.disabled = false;
    evidenceConsent.checked = false;
    evidenceConsent.disabled = false;
    evidenceFile.value = '';
    evidenceFile.disabled = false;
    button.disabled = true;
  }
});
