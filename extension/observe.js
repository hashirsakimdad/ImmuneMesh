/** Self-contained when serialized by chrome.scripting.executeScript.
 * Read structural attributes only. Never capture text, field values, URLs,
 * cookies, storage, credentials, content from frames, or network responses.
 */
export function observeDocument(root = null, pageUrl = null, expectedUrl = null) {
  root ??= document;
  pageUrl ??= location.href;
  if (expectedUrl !== null && pageUrl !== expectedUrl) throw new Error('Page changed before observation.');
  const MAX_ELEMENTS = 1500;
  const url = new URL(pageUrl);
  const scheme = url.protocol;
  if (!['http:', 'https:'].includes(scheme) || url.username || url.password) {
    throw new Error('Only HTTP(S) pages are eligible.');
  }
  const baseAttr = root.querySelector('base[href]')?.getAttribute('href');
  let base = url;
  let baseUnusual = false;
  if (baseAttr) {
    try {
      const resolved = new URL(baseAttr, url);
      if (['http:', 'https:'].includes(resolved.protocol)) base = resolved;
      else baseUnusual = true;
    } catch { baseUnusual = true; }
  }
  const counts = {
    forms: 0, passwordForms: 0, passwordGetForms: 0,
    passwordImplicitGetForms: 0, passwordInputsOutsideForms: 0,
    passwordInsecureAction: 0, passwordCrossOriginAction: 0,
    passwordUnknownAction: 0, mixedActiveResources: 0,
    mixedPassiveResources: 0, externalScripts: 0, inlineScripts: 0,
    iframes: 0, unprotectedCrossOriginScripts: 0
  };
  let truncated = false;
  const take = (selector) => {
    const nodes = root.querySelectorAll(selector);
    if (nodes.length > MAX_ELEMENTS) truncated = true;
    return Array.prototype.slice.call(nodes, 0, MAX_ELEMENTS);
  };
  const resolve = (raw, fallback = null) => {
    if (raw == null || raw.trim() === '') return fallback;
    try { return new URL(raw, base); } catch { return null; }
  };
  const formAction = (raw) => resolve(raw, url);
  // Form.action and formmethod overrides on submit controls can differ.
  // The report counts affected forms once, not the number of controls.
  for (const form of take('form')) {
    counts.forms++;
    // Native getter avoids named controls shadowing form.elements.
    const nativeElements = typeof HTMLFormElement !== 'undefined' && form instanceof HTMLFormElement
      ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form)
      : form.elements;
    const namedControls = nativeElements ?? form.querySelectorAll('input, button');
    if (namedControls.length > MAX_ELEMENTS) truncated = true;
    const controls = Array.prototype.slice.call(namedControls, 0, MAX_ELEMENTS);
    // Include password inputs regardless of names or disabled state; this is a signal.
    const hasPassword = controls.some(el => el.tagName.toLowerCase() === 'input' &&
      (el.getAttribute('type') || '').toLowerCase() === 'password');
    if (!hasPassword) continue;
    counts.passwordForms++;
    const method = (form.getAttribute('method') || 'get').toLowerCase();
    const normalizeMethod = (m) => ['post', 'dialog'].includes(m) ? m : 'get';
    const submissions = [{ url: formAction(form.getAttribute('action')), method: normalizeMethod(method) }];
    for (const el of controls) {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || (tag === 'button' ? 'submit' : 'text')).toLowerCase();
      if (!((tag === 'button' && !['button','reset'].includes(type)) || (tag === 'input' && ['submit','image'].includes(type)))) continue;
      if (!el.hasAttribute('formaction') && !el.hasAttribute('formmethod')) continue;
      submissions.push({
        url: el.hasAttribute('formaction') ? formAction(el.getAttribute('formaction')) : submissions[0].url,
        method: el.hasAttribute('formmethod') ? normalizeMethod((el.getAttribute('formmethod') || 'get').toLowerCase()) : submissions[0].method
      });
    }
    const networkSubmissions = submissions.filter(s => s.method !== 'dialog');
    if (networkSubmissions.some(s => s.method === 'get')) {
      counts.passwordGetForms++;
      // GET only because nothing declares a method; page script may intercept it.
      if (!form.getAttribute('method')?.trim() &&
          !controls.some(el => el.hasAttribute('formmethod'))) counts.passwordImplicitGetForms++;
    }
    if (networkSubmissions.some(s => s.url?.protocol === 'http:')) counts.passwordInsecureAction++;
    if (networkSubmissions.some(s => s.url && ['http:', 'https:'].includes(s.url.protocol) && s.url.origin !== url.origin)) counts.passwordCrossOriginAction++;
    if (networkSubmissions.some(s => !s.url || !['http:', 'https:'].includes(s.url.protocol))) counts.passwordUnknownAction++;
  }
  // Without an owning form, no submission path is visible in the DOM. The form
  // property also resolves the form="id" attribute.
  for (const el of take('input[type="password" i]')) {
    if (!el.form) counts.passwordInputsOutsideForms++;
  }
  const active = take('script[src], iframe[src], link[rel~="stylesheet"][href], object[data], embed[src]');
  const passive = take('img[src], audio[src], video[src], source[src]');
  for (const el of active) {
    const raw = el.getAttribute('src') ?? el.getAttribute('href') ?? el.getAttribute('data');
    const target = resolve(raw);
    if (scheme === 'https:' && target?.protocol === 'http:') counts.mixedActiveResources++;
  }
  for (const el of passive) {
    if (scheme === 'https:' && resolve(el.getAttribute('src'))?.protocol === 'http:') counts.mixedPassiveResources++;
  }
  for (const el of take('script')) {
    if (!el.hasAttribute('src')) { counts.inlineScripts++; continue; }
    const target = resolve(el.getAttribute('src'));
    if (target && ['http:', 'https:'].includes(target.protocol) && target.origin !== url.origin) {
      counts.externalScripts++;
      if (!el.getAttribute('integrity')?.trim()) counts.unprotectedCrossOriginScripts++;
    }
  }
  counts.iframes = take('iframe').length;
  return { version: 1, scheme, baseUnusual, truncated, counts };
}
