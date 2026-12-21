import { inspectActiveTab } from './browser-adapter.js';
import { renderReport } from './report-view.js';

const button = document.querySelector('#inspect');
const consent = document.querySelector('#consent');
const status = document.querySelector('#status');
const report = document.querySelector('#report');
const stages = { authorize: 'Checking scope…', observe: 'Reading page structure…', assess: 'Assessing indicators…', report: 'Preparing report…' };
let busy = false;
consent.addEventListener('change', () => { button.disabled = busy || !consent.checked; });
button.addEventListener('click', async () => {
  if (busy || !consent.checked) return;
  busy = true;
  button.disabled = true;
  consent.disabled = true;
  report.replaceChildren();
  try {
    const result = await inspectActiveTab(chrome, {
      userInitiated: consent.checked,
      onStage: stage => { status.textContent = stages[stage]; }
    });
    if (result.status === 'blocked') { status.textContent = result.reason; return; }
    renderReport(report, result.report);
    status.textContent = 'Inspection complete.';
  } catch {
    status.textContent = 'Inspection unavailable. Open a regular authorized HTTP(S) page and try again.';
  } finally {
    busy = false;
    consent.checked = false;
    consent.disabled = false;
    button.disabled = true;
  }
});
