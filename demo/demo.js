import { runAgent } from '../extension/agent.js';
import { observeDocument } from '../extension/observe.js';
import { renderReport } from '../extension/report-view.js';
import { FIXTURES } from './fixtures.js';

const select = document.querySelector('#fixture');
const button = document.querySelector('#run');
const status = document.querySelector('#status');
const output = document.querySelector('#report');
const description = document.querySelector('#fixture-description');
const steps = [...document.querySelectorAll('#steps li')];
const describe = () => { description.textContent = FIXTURES[select.value].description; };
describe();
select.addEventListener('change', () => {
  describe();
  steps.forEach(li => li.className = '');
  status.textContent = 'Ready.';
  const placeholder = document.createElement('p');
  placeholder.className = 'placeholder';
  placeholder.textContent = 'Run an inspection to see the report and suggested remediation.';
  output.replaceChildren(placeholder);
});
button.addEventListener('click', async () => {
  button.disabled = true;
  select.disabled = true;
  output.replaceChildren();
  steps.forEach(li => li.className = '');
  try {
    const fixture = FIXTURES[select.value];
    const result = await runAgent({
      pageUrl: fixture.url,
      userInitiated: true,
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
    renderReport(output, result.report);
    status.textContent = 'Inspection complete.';
  } catch {
    status.textContent = 'Inspection failed. Please try again.';
  } finally {
    button.disabled = false;
    select.disabled = false;
  }
});
