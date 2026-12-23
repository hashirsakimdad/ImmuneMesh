// Supplemental evidence is explicitly provided, never obtained by webRequest,
// cookies APIs or fetching a target. Only static findings leave this module.
const HEADER_NAMES = Object.freeze([
  'content-security-policy','content-security-policy-report-only','strict-transport-security',
  'x-content-type-options','x-frame-options','referrer-policy'
]);
const TLS_PROTOCOLS = ['TLS 1.0','TLS 1.1','TLS 1.2','TLS 1.3','SSL 2.0','SSL 3.0','unknown'];
const own = (obj,k) => Object.hasOwn(obj,k);
const plain = x => !!x && typeof x === 'object' && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const fields = (obj, allowed, required = []) => {
  if (!plain(obj) || Object.keys(obj).some(k=>!allowed.includes(k)) || required.some(k=>!own(obj,k))) {
    throw new TypeError('Unexpected or missing evidence fields. Supply only the redacted schema.');
  }
};
const bool = x => typeof x === 'boolean';
const rule=(id,severity,title,recommendation,category)=>Object.freeze({id,severity,title,recommendation,category});
export const EVIDENCE_RULES = Object.freeze([
  rule('IM-H001','medium','No complete enforced CSP script policy in supplied headers','Review the application and introduce an enforced Content Security Policy, including script-src or default-src, suitable for it.','headers'),
  rule('IM-H002','low','No positive HSTS max-age in supplied HTTPS headers','Review HTTPS readiness and enable an appropriate HSTS policy for eligible domain names.','headers'),
  rule('IM-H003','low','No nosniff header in supplied headers','Review MIME types and set X-Content-Type-Options to nosniff where appropriate.','headers'),
  rule('IM-H004','medium','No restrictive framing policy identified','Specify an appropriate frame-ancestors policy or compatible X-Frame-Options after reviewing embedding requirements.','headers'),
  rule('IM-H005','low','Explicit permissive referrer policy','Review the referrer policy and choose a less revealing policy if application requirements allow.','headers'),
  rule('IM-H006','info','Complex CSP requires manual interpretation','Review the effective intersection and precedence of all enforced policies.','headers'),
  rule('IM-H007','low','CSP script policy contains unsafe-inline without nonce or hash','Review inline script requirements and adopt a nonce/hash-based policy where feasible.','headers'),
  rule('IM-H008','medium','CSP script policy includes unsafe-eval','Review dynamic evaluation requirements and remove unsafe-eval where feasible.','headers'),
  rule('IM-H009','low','CSP script sources include a broad expression','Review the supplied script source expressions and narrow them where appropriate.','headers'),
  rule('IM-H010','info','CSP is report-only in supplied headers','Review reports and plan an enforced policy after testing.','headers'),
  rule('IM-C001','medium','Sampled sensitive cookie lacks Secure','Review the cookie configuration and use Secure for sensitive cookies over HTTPS.','cookies'),
  rule('IM-C002','medium','Sampled sensitive cookie lacks HttpOnly','Use HttpOnly for sensitive cookies that do not require script access.','cookies'),
  rule('IM-C003','low','Sampled sensitive cookie has no explicit SameSite','Review the application flow and explicitly choose an appropriate SameSite setting.','cookies'),
  rule('IM-C004','medium','Sampled SameSite=None cookie lacks Secure','Review cookie compatibility and set Secure when using SameSite=None.','cookies'),
  rule('IM-T001','high','Supplied TLS metadata indicates a legacy protocol','Review the server configuration; use TLS 1.3 or TLS 1.2 where compatibility requires.','tls'),
  rule('IM-T002','high','Supplied TLS metadata indicates invalid certificate','Review certificate validity and the trust chain using an authorized diagnostic source.','tls'),
  rule('IM-T003','info','TLS protocol or certificate status is unknown','Obtain verified transport metadata from an authorized diagnostic source.','tls')
]);
const byId = new Map(EVIDENCE_RULES.map(r=>[r.id,r]));
const SEVERITY = {high:0,medium:1,low:2,info:3};

function verifyHeaderValue(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x08\x0A-\x1F\x7F]/.test(value)) throw new TypeError('Invalid header value.');
  return value.trim();
}
function parseHeaders(raw) {
  fields(raw,HEADER_NAMES);
  const parsed = Object.create(null);
  for (const name of Object.keys(raw)) {
    const vals = Array.isArray(raw[name]) ? raw[name] : [raw[name]];
    if (!vals.length || vals.length > 8) throw new TypeError('Invalid header field count.');
    parsed[name] = vals.map(verifyHeaderValue);
  }
  return parsed;
}
function parseCookieSample(raw) {
  if (!Array.isArray(raw) || raw.length > 100) throw new TypeError('Invalid attribute sample.');
  return raw.map(c => {
    fields(c,['sensitive','secure','httpOnly','sameSite'],['sensitive','secure','httpOnly','sameSite']);
    if (![c.sensitive,c.secure,c.httpOnly].every(bool) ||
        !['strict','lax','none','unspecified','unknown'].includes(c.sameSite)) throw new TypeError('Invalid cookie-attribute metadata.');
    // No names, values, identifiers, domain, path, or raw Cookie/Set-Cookie headers.
    return {sensitive:c.sensitive,secure:c.secure,httpOnly:c.httpOnly,sameSite:c.sameSite};
  });
}
function parseTLS(raw) {
  fields(raw,['protocol','certificateValid'],['protocol','certificateValid']);
  if (!TLS_PROTOCOLS.includes(raw.protocol) || (raw.certificateValid !== null && !bool(raw.certificateValid))) throw new TypeError('Invalid TLS metadata.');
  return {protocol:raw.protocol,certificateValid:raw.certificateValid};
}
// Keywords, schemes and hosts in CSP source lists are ASCII case-insensitive.
const hasToken = (list,token) => list.some(v=>v.toLowerCase()===token);
const hasNonceOrHash = list => list.some(v=>/^'(?:nonce-|sha(?:256|384|512)-)[a-z0-9+/_-]+={0,2}'$/i.test(v));
// Browsers ignore unsafe-inline when the same list has a nonce, hash or strict-dynamic.
const allowsInline = list => hasToken(list,"'unsafe-inline'") && !hasNonceOrHash(list) && !hasToken(list,"'strict-dynamic'");
// Any host, a whole scheme, or a wildcard directly below a top-level domain.
const isBroadSource = v => /^(?:https?:|data:|(?:[a-z][a-z0-9+.-]*:\/\/)?\*(?:\.[a-z0-9-]+)?(?::(?:\d+|\*))?(?:\/.*)?)$/i.test(v);

function parseCSP(text) {
  const directives = Object.create(null);
  let complex = text.includes(',');
  for (const segment of text.split(';')) {
    const [head,...tokens] = segment.trim().split(/\s+/);
    if (!head) continue;
    const name = head.toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(name) || own(directives,name)) { complex = true; continue; }
    directives[name] = tokens;
  }
  return {directives,complex:complex || Object.keys(directives).length === 0};
}

export function assessSupplementalEvidence(raw, { userAuthorized, scheme, provenance = 'user-provided' } = {}) {
  if (userAuthorized !== true) throw new Error('Separate evidence authorization required.');
  if (!['http:','https:'].includes(scheme) || !['user-provided','synthetic-lab'].includes(provenance)) throw new TypeError('Invalid evidence context.');
  fields(raw,['version','headers','cookies','tls'],['version']);
  if (raw.version !== 1 || !['headers','cookies','tls'].some(k=>own(raw,k))) throw new TypeError('Supply at least one evidence category.');
  // A category absent from supplied evidence is unknown, rather than missing or safe.
  const headers = own(raw,'headers') ? parseHeaders(raw.headers) : null;
  const cookies = own(raw,'cookies') ? parseCookieSample(raw.cookies) : null;
  const tls = own(raw,'tls') ? parseTLS(raw.tls) : null;
  if (tls && scheme !== 'https:') throw new TypeError('TLS metadata requires an HTTPS page context.');
  const findings = [];
  function add(id,evidence) {
    const {category,...r} = byId.get(id);
    findings.push(Object.freeze({...r,source:category,provenance,evidence}));
  }
  if (headers) {
    const enforced = (headers['content-security-policy'] ?? []).filter(Boolean);
    const reportOnly = (headers['content-security-policy-report-only'] ?? []).some(Boolean);
    if (enforced.length === 0) {
      add('IM-H001','No nonempty enforced CSP supplied.');
      if (reportOnly) add('IM-H010','A nonempty report-only policy was supplied, but no enforced policy.');
    }
    if (scheme === 'https:') {
      const hsts = headers['strict-transport-security'] ?? [];
      const parts = hsts.length === 1 ? hsts[0].split(';').map(x=>x.trim()) : [];
      const ages = parts.filter(x=>/^max-age\s*=/i.test(x));
      // RFC 6797 allows the value as a token or as a quoted string.
      const age = ages.length === 1 ? /^max-age\s*=\s*(?:"([0-9]+)"|([0-9]+))$/i.exec(ages[0]) : null;
      if (!age || !/[1-9]/.test(age[1] ?? age[2])) add('IM-H002','A single positive HSTS max-age could not be identified in the supplied HTTPS header set.');
    }
    if (!headers['x-content-type-options']?.some(v=>v.toLowerCase()==='nosniff')) add('IM-H003','The supplied set does not contain a nosniff value.');
    const xfo = headers['x-frame-options'] ?? [];
    const validXfo = xfo.length === 1 && ['deny','sameorigin'].includes(xfo[0].toLowerCase());
    if (enforced.length > 1) {
      add('IM-H006','Multiple enforced policies were supplied. Effective framing/script restrictions were not inferred.');
    } else if (enforced.length === 1) {
      const {directives:d,complex} = parseCSP(enforced[0]);
      if (complex) add('IM-H006','The supplied CSP appears empty, duplicate, or complex. Effective restrictions were not inferred.');
      else {
        const frame = d['frame-ancestors'];
        if (frame ? frame.length===0 || frame.some(isBroadSource) : !validXfo) add('IM-H004','No restrictive framing directive or compatible X-Frame-Options was identified in this supplied set.');
        // Elements and inline handlers have their own directives, which fall back
        // to script-src and then default-src. Eval only uses script-src/default-src.
        const script = d['script-src'] ?? d['default-src'];
        const elements = d['script-src-elem'] ?? script;
        const handlers = d['script-src-attr'] ?? script;
        if (!script) add('IM-H001','The supplied enforced CSP has no script-src or default-src directive, so it does not fully restrict scripts.');
        if ([elements,handlers].some(list=>list && allowsInline(list))) add('IM-H007','A supplied script/default source list includes the unsafe-inline token without an evident nonce or hash.');
        if (script && hasToken(script,"'unsafe-eval'")) add('IM-H008','A supplied script/default source list includes the unsafe-eval token.');
        // strict-dynamic makes browsers ignore host and scheme expressions.
        if (elements && !hasToken(elements,"'strict-dynamic'") && elements.some(isBroadSource)) add('IM-H009','A supplied script/default source list includes a broad source expression.');
      }
    } else if (!validXfo) add('IM-H004','Neither an enforced CSP nor a recognized X-Frame-Options value was supplied.');
    // Referrer-Policy supports comma-separated fallback values. Only flag when
    // the last recognized policy is explicitly permissive, never infer a missing header.
    const recognized = new Set(['no-referrer','no-referrer-when-downgrade','origin','origin-when-cross-origin','same-origin','strict-origin','strict-origin-when-cross-origin','unsafe-url']);
    const referrer=(headers['referrer-policy']??[]).flatMap(v=>v.toLowerCase().split(',').map(x=>x.trim())).filter(v=>recognized.has(v)).at(-1);
    if (['unsafe-url','no-referrer-when-downgrade'].includes(referrer)) add('IM-H005','The last recognized supplied policy is explicitly permissive.');
  }
  if (cookies) {
    const count = (id,predicate,label) => {
      const n=cookies.filter(predicate).length;
      if (n) add(id,`${n} of ${cookies.length} supplied attribute samples ${label}.`);
    };
    count('IM-C001',c=>c.sensitive&&!c.secure,'are marked sensitive and lack Secure');
    count('IM-C002',c=>c.sensitive&&!c.httpOnly,'are marked sensitive and lack HttpOnly');
    count('IM-C003',c=>c.sensitive&&c.sameSite==='unspecified','are marked sensitive with unspecified SameSite');
    count('IM-C004',c=>c.sameSite==='none'&&!c.secure,'have SameSite=None without Secure');
  }
  if (tls) {
    if (['SSL 2.0','SSL 3.0','TLS 1.0','TLS 1.1'].includes(tls.protocol)) add('IM-T001','Supplied protocol metadata indicates a legacy protocol.');
    if (tls.certificateValid===false) add('IM-T002','The supplied certificate validity flag is false.');
    if (tls.protocol==='unknown'||tls.certificateValid===null) add('IM-T003','One or more supplied transport fields are unknown.');
  }
  findings.sort((a,b)=>SEVERITY[a.severity]-SEVERITY[b.severity]||a.id.localeCompare(b.id));
  return Object.freeze({
    schemaVersion:1,provenance,
    coverage:Object.freeze({headers:headers?'supplied':'not-assessed',cookies:cookies?'sampled':'not-assessed',tls:tls?'supplied':'not-assessed',cookieSamples:cookies?.length??0}),
    findings:Object.freeze(findings),
    disclaimer:'Supplemental evidence is supplied, not independently collected or verified. Absence in supplied metadata is not proof of absence on the page.'
  });
}
