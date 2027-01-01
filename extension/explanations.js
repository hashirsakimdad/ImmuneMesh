// Local explanations for already reported IDs. No access to the page, credentials,
// free-form input, network or storage. The catalog remains the source of fixes.
const notes = new Map([
  ['IM-001', 'An HTTP page can change in transit, even when the form points to HTTPS.',
    'Open the test sign-in page over HTTPS and confirm it stays on HTTPS through sign-in.'],
  ['IM-002', 'An HTTP form destination can send the password without transport encryption.',
    'With dummy data, confirm the first submission and every redirect use HTTPS.'],
  ['IM-003', 'GET can put a password in the address, where browser history and logs may retain it. Scripted forms can behave differently.',
    'Use dummy data in a test build. Confirm the request uses POST over HTTPS and no password appears in the address.'],
  ['IM-004', 'Another origin may be an intended identity provider. Confirm who should receive the form before changing its destination.',
    'Compare the exact destination with the approved sign-in configuration and test the return flow.'],
  ['IM-005', 'A browser can block an HTTP script or stylesheet on an HTTPS page, leaving part of sign-in unusable.',
    'Reload the test page and confirm required scripts and styles load over HTTPS.'],
  ['IM-006', 'Browsers can upgrade or block HTTP images and media, so the page may look different across browsers.',
    'Check that every required media asset renders over HTTPS in the supported browsers.'],
  ['IM-007', 'Without an integrity value, the browser has no pinned digest for this script. Some providers intentionally change their files.',
    'For a fixed version, verify the published digest and confirm the approved script loads in a test build.'],
  ['IM-008', 'The markup does not identify a definite submission route. A script may handle the form.',
    'Check the intended handler with the application owner and confirm its destination using dummy data.'],
  ['IM-009', 'The document base affects where relative links and form actions lead.',
    'Compare resolved relative destinations in the test build with the intended routes.'],
  ['IM-010', 'The observation stopped at a size limit. Some elements were outside the review.',
    'Record which parts were covered and arrange an authorized review of the remaining elements.'],
  ['IM-H001', 'The supplied headers do not establish a complete enforced limit on script sources.',
    'Check a fresh header sample for the intended enforced policy and confirm required scripts still run.'],
  ['IM-H002', 'Without a positive HSTS lifetime, this sample gives no new instruction to keep future visits on HTTPS.',
    'Confirm HTTPS readiness, then check the intended lifetime in fresh HTTPS response headers.'],
  ['IM-H003', 'Browsers may interpret some resources differently from their declared content type.',
    'Verify the declared types and nosniff header on a test response, then check scripts and styles still load.'],
  ['IM-H004', 'The supplied headers leave uncertainty about which other sites may embed this page.',
    'Check the intended embedding policy with the owner and confirm that approved integrations still work.'],
  ['IM-H005', 'The referrer setting may share more of the current address than a destination needs.',
    'In a test flow, confirm cross-site navigation shares only the intended origin information or less.'],
  ['IM-H006', 'Several policy directives can apply at once. A single directive cannot explain their combined effect.',
    'Have the policy owner review the complete set together and test required application behavior.'],
  ['IM-H007', 'This policy may allow more inline script than the application requires.',
    'Confirm the intended scripts have an approved nonce or hash and still run under the revised policy.'],
  ['IM-H008', 'Allowing runtime evaluation permits scripts to turn strings into executable code.',
    'Run the application tests under the narrower policy and confirm critical flows still work.'],
  ['IM-H009', 'A broad source expression can include more script origins than intended.',
    'Compare the new policy with the approved source list and exercise required integrations.'],
  ['IM-H010', 'A report-only policy records violations without enforcing those restrictions.',
    'After testing, confirm the intended policy is present in an enforcing response header.'],
  ['IM-C001', 'A cookie without Secure may travel over an unencrypted connection.',
    'Check a redacted test response for Secure on sensitive cookies and confirm HTTPS sign-in works.'],
  ['IM-C002', 'Page scripts can read a cookie without HttpOnly. Some application cookies require script access.',
    'Confirm the session cookie has HttpOnly where appropriate and test session renewal.'],
  ['IM-C003', 'Without an explicit SameSite choice, cross-site behavior depends on browser defaults.',
    'Review the redacted attribute list and test the expected sign-in and return paths.'],
  ['IM-C004', 'Browsers may reject a SameSite=None cookie that lacks Secure, interrupting sign-in.',
    'Check that any required SameSite=None cookie also uses Secure and works over HTTPS.'],
  ['IM-T001', 'The supplied protocol version may fall below the service’s transport requirements.',
    'Request fresh protocol metadata from the owner and check it against the supported versions.'],
  ['IM-T002', 'The supplied certificate result raises a question about server identity. The sample alone cannot establish its cause.',
    'Have the owner confirm the hostname, validity period and trust chain using fresh metadata.'],
  ['IM-T003', 'The sample has too little information to establish the transport or certificate status.',
    'Ask the owner for current protocol and certificate status before drawing a conclusion.']
].map(([id,why,verify])=>[id,Object.freeze({why,verify})]));

// Rank authored examples by set overlap. Every cited code must be present.
// Co-occurrence is report-wide and cannot establish a shared form or resource.
const examples = [
  [['IM-002','IM-003','IM-004'], 'Confirm the approved recipient first. Then check HTTPS and POST separately for each password form.'],
  [['IM-002','IM-003'], 'Check both method and transport. POST alone does not encrypt a request, and HTTPS alone does not keep a query out of history.'],
  [['IM-001','IM-002'], 'Protect both steps. Serve the page over HTTPS and use HTTPS for its submission destination.'],
  [['IM-003','IM-008'], 'Confirm how each form actually submits before relying on its declared method.'],
  [['IM-005','IM-007'], 'Move required resources to HTTPS first. Then pin the digest of any stable third-party script.'],
  [['IM-005','IM-006'], 'Review active resources first, then check images and media for rendering problems.'],
  [['IM-H001','IM-H010'], 'Review the report-only results before introducing a separate enforced policy.'],
  [['IM-C001','IM-C004'], 'Check Secure on sensitive cookies, starting with those that require cross-site use.'],
  [['IM-C001','IM-C002'], 'Review transport and script access separately. Secure and HttpOnly protect different boundaries.']
];

export function explainFindings(codes) {
  if(!Array.isArray(codes) || codes.length>notes.size)throw new TypeError('Invalid indicator list');
  const observed=new Set(codes);
  if(observed.size!==codes.length || [...observed].some(id=>!notes.has(id))){
    throw new TypeError('Expected unique catalog IDs');
  }
  const partial=observed.has('IM-010');
  const matches=partial?[]:examples.filter(([ids])=>ids.every(id=>observed.has(id)));
  return codes.map(id=>{
    const candidates=matches.filter(([ids])=>ids.includes(id));
    // For a subset of a fixed observation, Jaccard similarity is |subset| / |observation|.
    const closest=candidates.sort(([a],[b])=>b.length-a.length)[0];
    const context=closest?{codes:[...closest[0]],advice:closest[1]}:null;
    return {id,...notes.get(id),context,partial,
      basis:/^IM-\d/.test(id)?'Page structure':'Supplied metadata · unverified'};
  });
}
