const labels = { high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderReport(container, report) {
  container.replaceChildren();
  const metrics = element('div', 'metrics');
  for (const key of Object.keys(labels)) {
    const tile = element('div', 'metric ' + key);
    tile.append(element('strong', null, String(report.summary[key])), element('span', null, labels[key]));
    metrics.append(tile);
  }
  container.append(metrics, element('p', 'muted', `${report.snapshot.counts.forms} forms inspected · ${report.snapshot.counts.externalScripts} cross-origin scripts · ${report.snapshot.counts.iframes} frames`));
  if (report.rulePack) {
    const pack = report.rulePack;
    container.append(element('p', 'pack-provenance', `Verified rule pack: ${pack.packId} v${pack.version} · ${pack.enabledRules}/${pack.totalRules} rules enabled`));
  }
  if (!report.findings.length) container.append(element('p', 'empty', 'No configured indicators found. This does not establish that a page is secure.'));
  for (const finding of report.findings) {
    const card = element('article', 'finding');
    const heading = element('div', 'finding-heading');
    heading.append(element('span', 'severity ' + finding.severity, labels[finding.severity]), element('code', 'muted', finding.id));
    card.append(heading, element('h3', null, finding.title), element('p', 'evidence', finding.evidence),
      element('p', 'recommendation', finding.recommendation));
    container.append(card);
  }
  container.append(element('p', 'muted disclaimer', report.disclaimer));
}
