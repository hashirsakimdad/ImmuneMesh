// Read-only site action. The caller selects an inert bundled example in the UI.
import {explainFindings} from '../extension/explanations.js';
import {runAgent} from '../extension/agent.js';
import {observeDocument} from '../extension/observe.js';
import {buildAudit} from '../extension/audit-report.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {runCollaboration} from '../extension/collaboration.js';
import {groundRecommendations} from '../extension/knowledge.js';
import {assessSupplementalEvidence} from '../extension/evidence.js';
import {FIXTURES} from '../demo/fixtures.js';
import {EVIDENCE_FIXTURES} from '../demo/evidence-fixtures.js';

function observeFixture(fixture) {
  const template = document.createElement('template');
  template.innerHTML = fixture.html;
  return observeDocument(template.content, fixture.url);
}

// Derived from the same inert fixture that the agents assess, for display only.
export function describeExample(id) {
  if (!Object.hasOwn(FIXTURES, id)) throw Error('Unknown example');
  const {url, html} = FIXTURES[id];
  const template = document.createElement('template');
  template.innerHTML = html;
  const form = template.content.querySelector('form');
  const source = tag => template.content.querySelector(tag+'[src]')?.getAttribute('src') ?? null;
  return {url, method:(form.getAttribute('method')||'get').toUpperCase(),
    action:new URL(form.getAttribute('action')||url, url).href, script:source('script'), image:source('img')};
}

export async function inspectExample(id, extra, observe = observeFixture) {
  if (!Object.hasOwn(FIXTURES, id) || typeof extra !== 'boolean') throw Error('Unknown example');
  const fixture = FIXTURES[id];
  const run = await runAgent({userInitiated:true, pageUrl:fixture.url, observe:()=>observe(fixture)});
  if (run.status !== 'complete') throw Error('Inspection blocked');
  const evidence = extra ? assessSupplementalEvidence(EVIDENCE_FIXTURES[id], {
    scheme:run.report.snapshot.scheme, userAuthorized:true, provenance:'synthetic-lab'
  }) : null;
  const audit = await sealAudit(buildAudit(run.report, evidence));
  const team = await runCollaboration(audit);
  const guidance = groundRecommendations(audit);
  const explanations = explainFindings(team.queue.map(row=>row.findingId));
  return {id, extra, audit, team, guidance, explanations};
}

export function publicSummary(review) {
  const {id, extra, audit, team, guidance} = review;
  return {scenario:id, synthetic:true, supplemental:extra, counts:audit.summary,
    indicators:team.queue.map(row=>row.findingId),
    priorities:team.queue.slice(0,3).map(({findingId,severity,recommendation})=>({
      findingId,severity,recommendation,
      references:guidance.entries.find(entry=>entry.findingId===findingId).references.map(x=>x.knowledgeId)
    }))};
}

export function registerActions(actions, review) {
  actions.register({
    name:'read_review', description:'Read the selected synthetic example, counts and top review recommendations.',
    effect:'read', inputSchema:{type:'object',properties:{},additionalProperties:false},
    execute:()=>{
      if (!review) throw Error('Run a synthetic review on the site first.');
      return publicSummary(review);
    }
  });
}
