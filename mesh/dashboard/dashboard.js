/** Same-origin operator console. Tokens and data are held only in this tab's memory. */
const $ = id => document.getElementById(id);
let token = null;
let snapshot = null;
let trustReport = null;
let generation = 0;
let busy = false;
let online = false;
let revokeId = null;
let requestController = null;
const formatTime = seconds => seconds == null ? "—" : new Date(seconds * 1000).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});

function notice(message, error=false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
}
function controls() {
  $('unlock-btn').disabled = busy;
  $('refresh').disabled = busy;
  $('run-trust').disabled = busy || !online;
  $('seed').disabled = busy || !online || !$('authorize-demo').checked || !snapshot || snapshot.registeredAgents > snapshot.maxAgents - 3;
  for (const btn of $('agent-rows').querySelectorAll('button')) btn.disabled = busy || !online;
}
function cell(row, value, cls) {
  const td = document.createElement('td');
  if (cls) td.className = cls;
  td.textContent = value;
  row.append(td);
  return td;
}
function render(s) {
  snapshot = s;
  $('mesh-id').textContent = 'Mesh ' + s.meshId.slice(0,12);
  $('mesh-id').title = s.meshId;
  $('updated').textContent = 'Updated ' + formatTime(s.serverTime) + ' · Refreshes every 5s';
  $('metric-registered').textContent = s.registeredAgents;
  $('metric-capacity').textContent = s.registeredAgents + ' / ' + s.maxAgents + ' registry slots used';
  $('metric-publishing').textContent = s.activePublishingAgents;
  $('metric-consented').textContent = s.consentedAgents;
  $('metric-revoked').textContent = s.revokedAgents;
  $('storage-label').textContent = s.storage === 'sqlite' ? 'SQLite registry' : 'In-memory registry';
  $('agent-rows').replaceChildren();
  $('agents-empty').hidden = s.agents.length > 0;
  for (const a of s.agents) {
    const tr = document.createElement('tr');
    const id = cell(tr, a.agentId.slice(0,14) + '…' + a.agentId.slice(-5), 'identity');
    id.title = a.agentId;
    const status = document.createElement('span');
    status.className = 'state' + (a.revoked ? ' revoked' : a.publishConsent || a.readConsent ? ' active' : '');
    status.textContent = a.revoked ? 'Revoked' : a.publishConsent || a.readConsent ? 'Consented' : 'No active grant';
    cell(tr, '').append(status);
    cell(tr, [a.publishConsent && 'Publish', a.readConsent && 'Read'].filter(Boolean).join(' + ') || '—');
    cell(tr, formatTime(a.consentUntil));
    cell(tr, a.publishing ? 'Until ' + formatTime(a.publicationUntil) : 'None');
    cell(tr, String(a.lastSequence));
    const action = cell(tr, '');
    if (!a.revoked) {
      const button = document.createElement('button');
      button.textContent = 'Revoke';
      button.type = 'button';
      button.className = 'danger';
      button.setAttribute('aria-label', 'Revoke identity ' + a.agentId.slice(0,14));
      button.addEventListener('click', () => {
        revokeId = a.agentId;
        $('revoke-description').textContent = a.agentId;
        $('revoke-dialog').returnValue = '';
        $('revoke-dialog').showModal();
      });
      action.append(button);
    } else action.textContent = '—';
    $('agent-rows').append(tr);
  }
  $('indicator-list').replaceChildren();
  $('indicators-empty').hidden = s.indicators.length > 0;
  for (const i of s.indicators) {
    const row = document.createElement('div');
    row.className = 'indicator-row';
    const label = document.createElement('span');
    label.textContent = i.indicatorId;
    const bar = document.createElement('progress');
    bar.max = Math.max(1, s.activePublishingAgents);
    bar.value = i.agents;
    bar.setAttribute('aria-label', i.indicatorId + ': ' + i.agents + ' reporting identities');
    const count = document.createElement('span');
    count.className = 'indicator-count';
    count.textContent = i.agents + (i.agents === 1 ? ' identity' : ' identities');
    row.append(label, bar, count);
    $('indicator-list').append(row);
  }
  controls();
}

const reasonLabels = {
  'insufficient-history':'Too few observations',
  'insufficient-class-coverage':'Too few labels in either class',
  'conflicting-history':'Conflicting calibration claims',
  'below-score-threshold':'Score below threshold',
};
function percent(n) { return n == null ? 'Not measured' : (n * 100).toFixed(1) + '%'; }
function renderTrustScenario() {
  if (!trustReport) return;
  const s = trustReport.scenarios.find(s => s.scenarioId === $('trust-scenario').value);
  if (!s) return;
  $('trust-description').textContent = s.description;
  const p = trustReport.policy;
  $('trust-policy').textContent = 'Calibration: ' + s.calibrationCases + ' cases · ' + s.eligibleIdentities + ' / ' + s.identities + ' eligible identities · Minimum ' + p.minimumObservations + ' observations, ' + p.minimumPerClass + ' per class, score ≥ ' + p.scoreThresholdPercent + ' · At least ' + p.minimumVotingIdentities + ' eligible voters';
  for (const [id, m] of [['raw',s.baseline],['weighted',s.weighted]]) {
    $('trust-' + id + '-score').textContent = m.correct + ' / ' + m.total + ' correct';
    const bar = $('trust-' + id + '-bar');
    bar.max = m.total; bar.value = m.correct;
    $('trust-' + id + '-detail').textContent = m.incorrect + ' incorrect · ' + m.abstained + ' abstained · ' + percent(m.coverage) + ' coverage · Decided accuracy: ' + percent(m.accuracyOnDecided);
  }
  $('trust-takeaway').textContent = s.takeaway;
  $('trust-diagnostics').textContent = 'Calibration duplicates ignored: ' + s.calibrationDiagnostics.duplicateClaims + ' · Conflicting slots excluded: ' + s.calibrationDiagnostics.conflictingCases + ' · Held-out duplicates ignored: ' + s.heldoutDiagnostics.duplicateClaims + ' · Held-out conflicting slots excluded: ' + s.heldoutDiagnostics.conflictingCases;
  $('trust-rows').replaceChildren();
  for (const a of s.scores) {
    const tr = document.createElement('tr');
    cell(tr, a.agentId, 'identity');
    cell(tr, a.scorePercent.toFixed(1));
    cell(tr, String(a.observations));
    cell(tr, String(a.correct));
    cell(tr, a.falsePositive + ' / ' + a.falseNegative);
    const state = document.createElement('span');
    state.className = 'state' + (a.eligible ? ' active' : '');
    state.textContent = a.eligible ? 'Eligible' : a.exclusionReasons.map(r => reasonLabels[r] || r).join('; ');
    cell(tr,'').append(state);
    $('trust-rows').append(tr);
  }
  $('trust-limitations').textContent = trustReport.limitations;
}
function renderTrust(report) {
  trustReport = report;
  $('trust-scenario').replaceChildren();
  for (const s of report.scenarios) {
    const option = document.createElement('option');
    option.value = s.scenarioId;
    option.textContent = s.title;
    $('trust-scenario').append(option);
  }
  $('trust-scenario').value = report.scenarios[0].scenarioId;
  renderTrustScenario();
  $('trust-empty').hidden = true;
  $('trust-results').hidden = false;
}

function lock(message='Console locked.', error=false) {
  generation++;
  requestController?.abort();
  requestController = null;
  token = null; snapshot = null; trustReport = null; busy = false; online = false; revokeId = null;
  $('token').value = '';
  $('workspace').hidden = true;
  $('agent-rows').replaceChildren();
  $('indicator-list').replaceChildren();
  $('trust-rows').replaceChildren();
  $('trust-scenario').replaceChildren();
  $('trust-results').hidden = true;
  $('trust-empty').hidden = false;
  for (const id of ['trust-description','trust-policy','trust-raw-score','trust-raw-detail','trust-weighted-score','trust-weighted-detail','trust-takeaway','trust-diagnostics','trust-limitations']) $(id).textContent = '';
  $('trust-raw-bar').value = 0; $('trust-weighted-bar').value = 0;
  for (const id of ['metric-registered','metric-publishing','metric-consented','metric-revoked','mesh-id','updated','metric-capacity','storage-label']) $(id).textContent = '—';
  $('authorize-demo').checked = false;
  if ($('revoke-dialog').open) $('revoke-dialog').close('cancel');
  $('unlock').hidden = false;
  $('lock-btn').hidden = true;
  $('sidebar-status').textContent = 'Locked';
  $('sidebar-dot').classList.remove('on');
  notice(message, error);
  controls();
}

async function operate(path, method='GET', data, success='') {
  if (!token || busy || (method !== 'GET' && !online)) return false;
  const current = generation;
  busy = true; controls();
  const controller = new AbortController();
  requestController = controller;
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const headers = {'X-Admin-Token':token};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {method, headers, body:data === undefined ? undefined : JSON.stringify(data),
      credentials:'omit', redirect:'error', cache:'no-store', signal:controller.signal});
    if (generation !== current) return false;
    if (response.status === 401 || response.status === 403) {
      lock('Access denied. Check the local operator token and try again.', true);
      return false;
    }
    if (!response.ok) {
      if (!snapshot) lock('Could not unlock the local console. Try again.', true);
      else {
        online = false;
        $('sidebar-status').textContent = 'Refresh required';
        $('sidebar-dot').classList.remove('on');
        $('updated').textContent = 'Snapshot is stale · Refresh to reconnect';
        notice('Request failed (' + response.status + '). Refresh to check registry state before retrying.', true);
      }
      return false;
    }
    const s = await response.json();
    if (generation !== current) return false;
    if (path === '/console/api/trust') {
      renderTrust(s);
      if (success) notice(success);
      return true;
    }
    online = true;
    render(s);
    $('unlock').hidden = true;
    $('workspace').hidden = false;
    $('lock-btn').hidden = false;
    $('sidebar-status').textContent = 'Connected';
    $('sidebar-dot').classList.add('on');
    if (success) notice(success);
    else if ($('notice').classList.contains('error')) notice('');
    return true;
  } catch {
    if (generation === current) {
      if (!snapshot) lock('Could not connect to the local service. Is it running?', true);
      else {
        online = false;
        $('sidebar-status').textContent = 'Connection lost';
        $('sidebar-dot').classList.remove('on');
        $('updated').textContent = 'Snapshot is stale · Refresh to reconnect';
        notice('Connection interrupted. The displayed data may be stale; check the registry before retrying.', true);
      }
    }
    return false;
  } finally {
    clearTimeout(timeout);
    if (generation === current) { busy = false; requestController = null; controls(); }
  }
}

$('unlock-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const input = $('token').value;
  $('token').value = '';
  if (input.length < 32 || input.length > 256 || !/^[\x21-\x7e]+$/.test(input)) {
    notice('Enter the ASCII operator token shown in the terminal.', true); return;
  }
  token = input;
  await operate('/console/api/snapshot', 'GET', undefined, 'Console unlocked.');
});
$('lock-btn').addEventListener('click', () => lock());
$('refresh').addEventListener('click', () => operate('/console/api/snapshot'));
$('run-trust').addEventListener('click', () => {
  if (!token || !online || busy) return;
  return operate('/console/api/trust', 'GET', undefined, 'Synthetic trust evaluation complete.');
});
$('trust-scenario').addEventListener('change', renderTrustScenario);
$('authorize-demo').addEventListener('change', controls);
$('seed').addEventListener('click', async () => {
  if (!$('authorize-demo').checked || busy || !online) return;
  $('authorize-demo').checked = false;
  await operate('/console/api/demo', 'POST', {userAuthorized:true}, 'Three synthetic identities registered.');
});
$('cancel-revoke').addEventListener('click', () => $('revoke-dialog').close('cancel'));
$('confirm-revoke').addEventListener('click', () => $('revoke-dialog').close('confirm'));
$('revoke-dialog').addEventListener('close', async () => {
  const id = revokeId; revokeId = null;
  if ($('revoke-dialog').returnValue === 'confirm' && id && token && !busy && online) {
    await operate('/console/api/agents/' + encodeURIComponent(id), 'DELETE', undefined, 'Identity revoked.');
  }
});
setInterval(() => { if (token && snapshot && !busy && !$('revoke-dialog').open) operate('/console/api/snapshot'); }, 5000);
