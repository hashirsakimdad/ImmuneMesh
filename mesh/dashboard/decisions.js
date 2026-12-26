// Display-only copy of the extension catalog. Parity is checked by the JS suite.
export const guidance = Object.freeze({
  "IM-001": ["Page uses unencrypted HTTP","Use HTTPS for pages that handle sensitive data."],
  "IM-002": ["Password form can use an HTTP destination","Require HTTPS for password form destinations."],
  "IM-003": ["Password form can use GET","Use POST over HTTPS and keep credentials out of URLs."],
  "IM-004": ["Password form points outside the page origin","Review the destination against your expected identity provider."],
  "IM-005": ["Mixed active resource references","Replace HTTP resource references with HTTPS or remove them."],
  "IM-006": ["Mixed media resource references","Use HTTPS media URLs; review browser behavior."],
  "IM-007": ["Cross-origin scripts without integrity metadata","Review third-party scripts and consider Subresource Integrity for stable assets."],
  "IM-008": ["Password submission path could not be determined","Manually verify the intended submission behavior."],
  "IM-009": ["Unusual document base reference","Review the page base URL and relative references."],
  "IM-010": ["Observation was capped","Treat the report as partial; manually review remaining elements."],
  "IM-H001": ["No complete enforced CSP script policy in supplied headers","Review the application and introduce an enforced Content Security Policy, including script-src or default-src, suitable for it."],
  "IM-H002": ["No positive HSTS max-age in supplied HTTPS headers","Review HTTPS readiness and enable an appropriate HSTS policy for eligible domain names."],
  "IM-H003": ["No nosniff header in supplied headers","Review MIME types and set X-Content-Type-Options to nosniff where appropriate."],
  "IM-H004": ["No restrictive framing policy identified","Specify an appropriate frame-ancestors policy or compatible X-Frame-Options after reviewing embedding requirements."],
  "IM-H005": ["Explicit permissive referrer policy","Review the referrer policy and choose a less revealing policy if application requirements allow."],
  "IM-H006": ["Complex CSP requires manual interpretation","Review the effective intersection and precedence of all enforced policies."],
  "IM-H007": ["CSP script policy contains unsafe-inline without nonce or hash","Review inline script requirements and adopt a nonce/hash-based policy where feasible."],
  "IM-H008": ["CSP script policy includes unsafe-eval","Review dynamic evaluation requirements and remove unsafe-eval where feasible."],
  "IM-H009": ["CSP script sources include a broad expression","Review the supplied script source expressions and narrow them where appropriate."],
  "IM-H010": ["CSP is report-only in supplied headers","Review reports and plan an enforced policy after testing."],
  "IM-C001": ["Sampled sensitive cookie lacks Secure","Review the cookie configuration and use Secure for sensitive cookies over HTTPS."],
  "IM-C002": ["Sampled sensitive cookie lacks HttpOnly","Use HttpOnly for sensitive cookies that do not require script access."],
  "IM-C003": ["Sampled sensitive cookie has no explicit SameSite","Review the application flow and explicitly choose an appropriate SameSite setting."],
  "IM-C004": ["Sampled SameSite=None cookie lacks Secure","Review cookie compatibility and set Secure when using SameSite=None."],
  "IM-T001": ["Supplied TLS metadata indicates a legacy protocol","Review the server configuration; use TLS 1.3 or TLS 1.2 where compatibility requires."],
  "IM-T002": ["Supplied TLS metadata indicates invalid certificate","Review certificate validity and the trust chain using an authorized diagnostic source."],
  "IM-T003": ["TLS protocol or certificate status is unknown","Obtain verified transport metadata from an authorized diagnostic source."],
});

// Each explanation describes a recorded operation and the policy that allowed it.
// Registry status is deliberately excluded: it may have changed since the event.
const policy = {
  register: ['Accepted','The identity met registration requirements and had an unused registry slot.',
    'Verify that this identity was expected before granting access.'],
  consent: ['Updated','The identity changed its consent. This replaces any earlier grant and clears its previous publication.',
    'Check that the new scope and duration match the intended task.'],
  publish: ['Accepted','The command referenced a current grant with publish access. The mesh accepted a synthetic batch.',
    'Review the aggregate indicators below. The event does not identify which categories this agent reported.'],
  read: ['Allowed','The identity referenced an active read grant. The service produced an aggregate summary.',
    'Confirm this reader still needs access. This event does not establish that a person saw the summary.'],
  subscribe: ['Allowed','The service authorized the reader stream using the current consent grant.',
    'Verify the reader and its expiry. Revoke access if the subscription is unexpected.'],
  disconnect: ['Closed','The last authenticated reader stream for this identity closed.',
    'Check whether the reader intentionally stopped. The cause of disconnection is unknown.'],
  revoke: ['Revoked','An authorized operator revoked the identity. Its grants and publication no longer count.',
    'Check the registry for the revoked status. The reason the operator chose revocation was not recorded.'],
  'publication-expired': ['Expired','The publication reached its deadline and stopped contributing to aggregate counts.',
    'If reporting is still needed, confirm consent before requesting a fresh publication.'],
  'consent-expired': ['Expired','The consent deadline passed. The previous grant no longer authorizes operations.',
    'Obtain fresh consent before resuming access.']
};
const verdict = v => v == null ? 'Abstained' : v ? 'Present' : 'Absent';
const reviewNames = {reviewed:'Reviewed',flagged:'Flagged'};
const actions = ['reviewed','flagged','clear'];

export function createDecisionInspector(doc, {saveReview, onMap, findAgent, clock, kinds}) {
  const $ = id => doc.getElementById(id);
  const node = (tag, text) => {
    const el = doc.createElement(tag);
    el.textContent = text;
    return el;
  };
  let snap, pinned, scenario, trustPolicy;
  let enabled = false;
  const targets = {event:null, case:null};
  const entries = () => snap?.events || [];
  const selected = () => pinned == null ? entries().at(-1) : entries().find(e=>e.id===pinned);
  const review = key => snap?.reviews?.[key] || '';

  function controls(ready) {
    enabled = ready;
    for (const scope of ['event','case']) {
      const key = targets[scope];
      const value = review(key);
      const label = $(scope+'-review-status');
      label.textContent = reviewNames[value] || 'Unreviewed';
      label.dataset.value = value;
      for (const action of actions) {
        const button = $(scope+'-'+action);
        button.disabled = !enabled || !key || action === value;
        if (action==='clear') button.hidden = !value;
        else button.setAttribute('aria-pressed',String(action === value));
      }
    }
  }
  for (const scope of ['event','case']) {
    for (const status of actions) {
      $(scope+'-'+status).onclick = () => {
        const target = targets[scope];
        if (enabled && target && !$(scope+'-'+status).disabled) {
          if (scope === 'event') showEvent(selected().id);
          return saveReview({meshId:snap.meshId, target, status});
        }
      };
    }
  }

  function markRows() {
    let reviewed=0, flagged=0;
    for (const e of entries()) {
      const status = review('event:'+e.id);
      if (status==='flagged') flagged++;
      if (status==='reviewed') reviewed++;
    }
    $('review-count').textContent = reviewed+' reviewed · '+flagged+' flagged';
    const id = selected()?.id;
    for (const li of $('event-list').children) {
      const row = li.children[0];
      const value = review('event:'+row.dataset.event);
      row.dataset.review = value;
      row.dataset.chosen = String(row.dataset.event===String(id));
      row.children[4].textContent = value === 'flagged' ? 'Flagged' : value === 'reviewed' ? '✓' : '↗';
      row.children[4].setAttribute('aria-label',reviewNames[value] || 'Inspect');
    }
  }

  function showEvent(id) {
    pinned = id;
    const e = selected();
    targets.event = e ? 'event:'+e.id : null;
    $('decision-empty').hidden = !!e;
    $('decision-body').hidden = !e;
    $('latest-decision').hidden = id==null;
    $('explain-map').hidden = !entries().length;
    controls(enabled);
    markRows();
    if (!e) {
      $('decision-meta').title = '';
      $('decision-steps').replaceChildren();
      $('decision-evidence').replaceChildren();
      for (const name of ['title','meta','outcome','reason','action']) $('decision-'+name).textContent = '';
      $('decision-empty').textContent = id==null ? 'Create demo agents to inspect an operation.' :
        'The selected event has left the retained history. Choose a different event.';
      return;
    }
    const meta = snap.decisionEvidence?.[e.id] || {};
    const [outcome,rule,next] = policy[e.kind];
    const simulated = meta.authority==='demo';
    $('decision-title').textContent = kinds[e.kind][0];
    $('decision-outcome').textContent = simulated ? 'Demo · '+outcome : outcome;
    $('decision-outcome').className = 'state '+(e.kind==='revoke'?'revoked':outcome==='Expired'?'disconnected':'active');
    $('decision-meta').textContent = '#'+e.id+' · '+clock(e.at)+' · '+e.agentId.slice(0,10)+'…'+e.agentId.slice(-6);
    $('decision-meta').title = e.agentId;
    $('decision-reason').textContent = (simulated?'Simulated example. ':'')+rule;
    $('decision-action').textContent = next;
    const facts = [];
    if (meta.authority==='signed') facts.push('Signature verified');
    if (meta.authority==='operator') facts.push('Operator authorized');
    if (simulated) facts.push('Simulated data');
    if (meta.sequence != null) facts.push('Command #'+meta.sequence);
    if (meta.grant != null) facts.push('Consent #'+meta.grant);
    if (e.kind==='consent' && meta.read!=null) {
      facts.push([meta.read && 'Read', meta.publish && 'Publish'].filter(Boolean).join(' + ') || 'Access withdrawn');
    }
    if (meta.until && meta.until>e.at) facts.push('Grant until '+clock(meta.until));
    if (meta.expires) facts.push('Batch until '+clock(meta.expires));
    if (e.kind.endsWith('-expired')) facts.push('Deadline '+clock(e.at));
    if (!facts.length) facts.push('Recorded event #'+e.id);
    $('decision-evidence').replaceChildren(...facts.map(f=>node('span',f)));

    const steps = entries().filter(x=>x.agentId===e.agentId && x.id<=e.id).slice(-4);
    $('decision-steps').replaceChildren();
    for (const step of steps) {
      const li = doc.createElement('li');
      const button = node('button','#'+step.id+' '+kinds[step.kind][0]);
      button.className = 'secondary';
      button.title = clock(step.at);
      button.setAttribute('aria-current',String(step.id===e.id));
      button.onclick = () => showEvent(step.id);
      li.append(button);
      $('decision-steps').append(li);
    }
  }
  $('latest-decision').onclick = () => showEvent(null);
  $('decision-registry').onclick = () => { if (selected()) findAgent(selected().agentId); };
  $('decision-replay').onclick = () => { if (selected()) onMap(selected().id); };

  function renderGuidance() {
    const id = $('guidance-code').value;
    const [title,action] = guidance[id] || ['Synthetic indicator','Validate the reported category before acting.'];
    $('guidance-heading').textContent = title;
    $('guidance-text').textContent = 'If confirmed on an authorized system, '+action[0].toLowerCase()+action.slice(1);
  }
  $('guidance-code').onchange = renderGuidance;
  function snapshot(value) {
    const old = snap;
    snap = value;
    const changed = old?.meshId!==value.meshId || old?.events?.at(-1)?.id !== value.events?.at(-1)?.id;
    if (changed || !old) showEvent(pinned);
    else { markRows(); controls(enabled); }
    const ids = value.indicators.map(i=>i.indicatorId);
    if (!old || ids.join()!==old.indicators.map(i=>i.indicatorId).join()) {
      const select = $('guidance-code');
      const previous = select.value;
      select.replaceChildren();
      $('guidance-panel').hidden = !ids.length;
      for (const id of ids) {
        const option = node('option',id);
        option.value = id;
        select.append(option);
      }
      select.value = ids.includes(previous) ? previous : ids[0] || '';
      if (ids.length) renderGuidance();
    }
  }

  function renderVoter() {
    const a = scenario?.scores.find(row=>row.agentId===$('voter-select').value);
    if (!a) return;
    const c = scenario.decisions.find(d=>d.caseId===$('case-select').value);
    const vote = c?.trace?.votes.find(v=>v.agentId===a.agentId);
    const problems = [];
    if (a.observations<trustPolicy.minimumObservations) problems.push('too few observations');
    if (Math.min(a.truePositive+a.falseNegative,a.trueNegative+a.falsePositive)<trustPolicy.minimumPerClass)
      problems.push('too few examples of one or both classes');
    if (a.conflictingCases) problems.push('conflicting calibration claims');
    if (a.exclusionReasons.includes('below-score-threshold')) problems.push('score below '+trustPolicy.scoreThresholdPercent+'%');
    $('voter-policy').textContent = a.sourcePolicy || 'Scripted calibration history.';
    $('voter-score').textContent = a.correct+' correct out of '+a.observations+' scored examples. With the prior, '+
      (a.correct+1)+' / '+(a.observations+2)+' = '+a.scorePercent.toFixed(1)+'%.';
    const decision = vote?.verdict==null ? 'No valid vote' : 'Voted '+verdict(vote.verdict).toLowerCase();
    $('voter-contribution').textContent = !vote ? 'Per-vote evidence is unavailable.' :
      decision+(vote.weight ? ' with weight '+vote.weight+'.' :
      '. Excluded because of '+(problems.join(', ') || 'a missing or conflicting vote')+'.');
  }
  $('voter-select').onchange = renderVoter;

  function renderCase() {
    const c = scenario?.decisions.find(d=>d.caseId===$('case-select').value);
    $('case-panel').hidden = !c;
    targets.case = c ? 'case:'+scenario.scenarioId+':'+c.caseId : null;
    controls(enabled);
    if (!c) return;
    const match = c.weighted===c.label;
    $('case-verdict').textContent = verdict(c.weighted);
    $('case-compare').textContent = (c.majority==null?'Majority abstained':'Majority voted '+verdict(c.majority).toLowerCase())+' · Test label '+verdict(c.label).toLowerCase();
    $('case-check').textContent = c.weighted==null?'No verdict':match?'Matches label':'Disagrees with label';
    $('case-check').className = 'state '+(c.weighted==null?'disconnected':match?'active':'revoked');
    const w = c.trace?.weighted, raw = c.trace?.majority;
    const steps = [];
    if (w && raw) {
      steps.push(raw.support+' valid votes after removing duplicates and conflicts. '+raw.yes+' present, '+raw.no+' absent.');
      steps.push(w.support+(w.support===1?' eligible vote':' eligible votes')+' counted. The minimum is '+trustPolicy.minimumVotingIdentities+'.');
      steps.push(w.reason==='insufficient-support' ? 'Too few eligible voters. The vote was inconclusive.' :
        w.reason==='tie' ? 'The weights tied. The vote was inconclusive.' :
        'Present weight '+w.yes+' · Absent weight '+w.no+'. The larger total wins.');
    } else steps.push('This saved benchmark has no per-vote trace.');
    $('case-steps').replaceChildren(...steps.map(text=>node('li',text)));
    const action = guidance[c.indicatorId]?.[1] || 'Review the source evidence.';
    $('case-action').textContent = c.weighted==null ? 'Request independent evidence before deciding. Check which identities lacked sufficient history.' :
      !match ? 'Review the disagreement before relying on this verdict. Compare recent observations with calibration history.' :
      c.label ? 'If this finding is confirmed in an authorized review, '+action[0].toLowerCase()+action.slice(1) :
      'The example has a negative label. No remediation follows from this example alone.';
    renderVoter();
    const votes = new Map((c.trace?.votes || []).map(v=>[v.agentId,v]));
    for (const [i,a] of scenario.scores.entries()) {
      const row = $('trust-rows').children[i];
      const v = votes.get(a.agentId);
      row.children[2].textContent = !v ? 'Unavailable' : v.verdict==null?'No valid vote':verdict(v.verdict);
      row.children[3].textContent = v?.weight ?? '—';
    }
  }
  $('case-select').onchange = renderCase;
  function loadCases(s,p) {
    scenario = s;
    trustPolicy = p;
    const select = $('case-select');
    select.replaceChildren();
    for (const c of s.decisions) {
      const option = node('option',c.caseId+' · '+c.indicatorId+' · '+(guidance[c.indicatorId]?.[0] || 'Indicator'));
      option.value = c.caseId;
      select.append(option);
    }
    select.value = s.decisions[0]?.caseId || '';
    const voters = $('voter-select');
    voters.replaceChildren();
    for (const a of s.scores) {
      const option = node('option',a.agentId);
      option.value = a.agentId;
      voters.append(option);
    }
    voters.value = s.scores.find(a=>a.eligible)?.agentId || s.scores[0]?.agentId || '';
    renderCase();
  }
  function clear() {
    snap = pinned = scenario = trustPolicy = null;
    targets.event = targets.case = null;
    controls(false);
    $('decision-body').hidden = $('case-panel').hidden = $('guidance-panel').hidden = true;
    $('decision-meta').title = '';
    for (const id of ['decision-evidence','decision-steps','case-steps','case-select','voter-select','guidance-code']) $(id).replaceChildren();
    for (const id of ['decision-title','decision-meta','decision-reason','decision-action','decision-outcome',
      'voter-policy','voter-score','voter-contribution','case-action','case-verdict','case-check','case-compare','guidance-heading','guidance-text','review-count']) $(id).textContent = '';
  }
  return {snapshot,showEvent,markRows,loadCases,controls,clear};
}
