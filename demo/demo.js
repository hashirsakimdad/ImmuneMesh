import { renderFeedbackPanel } from './feedback-panel.js';
import { sealAudit } from '../extension/audit-integrity.js';
import { runReasoningPipeline } from '../extension/reasoning.js';
import { runAgent } from '../extension/agent.js';
import { observeDocument } from '../extension/observe.js';
import { renderReport } from '../extension/report-view.js';
import { BUNDLED_PACKS } from '../extension/bundled-packs.js';
import { assessSupplementalEvidence } from '../extension/evidence.js';
import { buildAudit } from '../extension/audit-report.js';
import { EVIDENCE_FIXTURES } from './evidence-fixtures.js';
import { FIXTURES } from './fixtures.js';

const select = document.querySelector('#fixture');
const pack = document.querySelector('#rule-pack');
const includeEvidence = document.querySelector('#include-evidence');
const button = document.querySelector('#run');
const status = document.querySelector('#status');
const output = document.querySelector('#report');
const description = document.querySelector('#fixture-description');
const steps = [...document.querySelectorAll('#steps li')];
const describe = () => { description.textContent = FIXTURES[select.value].description; };
describe();
const reset = () => {
  describe();
  steps.forEach(li => li.className = '');
  status.textContent = 'Ready.';
  const placeholder = document.createElement('p');
  placeholder.className = 'placeholder';
  placeholder.textContent = 'Run an inspection to see the report and suggested remediation.';
  output.replaceChildren(placeholder);
};
select.addEventListener('change', reset);
pack.addEventListener('change', reset);
includeEvidence.addEventListener('change', reset);
button.addEventListener('click', async () => {
  button.disabled = true;
  select.disabled = true;
  pack.disabled = true;
  includeEvidence.disabled = true;
  output.replaceChildren();
  steps.forEach(li => li.className = '');
  try {
    const fixture = FIXTURES[select.value];
    const result = await runAgent({
      pageUrl: fixture.url,
      userInitiated: true,
      rulePack: Object.hasOwn(BUNDLED_PACKS, pack.value) ? BUNDLED_PACKS[pack.value] : null,
      onStage: stage => {
        const index = steps.findIndex(li => li.dataset.stage === stage);
        steps.forEach((li, i) => li.className = i < index ? 'done' : i === index ? 'current' : '');
      },
      observe: () => {
        const template = document.createElement('template');
        template.innerHTML = fixture.html;
        return observeDocument(template.content, fixture.url);
      }
    });
    if (result.status !== 'complete') { status.textContent = result.reason; return; }
    steps.forEach(li => li.className = 'done');
    const extra=includeEvidence.checked
      ? assessSupplementalEvidence(EVIDENCE_FIXTURES[select.value],{userAuthorized:true,scheme:result.report.snapshot.scheme,provenance:'synthetic-lab'}) : null;
    const audit=await sealAudit(buildAudit(result.report,extra));
    const reasoning=await runReasoningPipeline(audit);
    renderReport(output,Object.freeze({...audit,reasoning}));
    renderFeedbackPanel(output,audit);
    status.textContent = 'Inspection complete.';
  } catch (error) {
    status.textContent = error?.name === 'RulePackError' ? 'Rule pack verification failed. No inspection performed.' : 'Inspection failed. Please try again.';
  } finally {
    button.disabled = false;
    select.disabled = false;
    pack.disabled = false;
    includeEvidence.disabled = false;
  }
});
