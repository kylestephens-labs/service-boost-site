import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const navigationSource = readFileSync(new URL('./site-ui.js', import.meta.url), 'utf8');

function portfolioLink(currentUrl, destination) {
  const location = new URL(currentUrl);
  const link = { href: destination, getAttribute: () => destination };
  vm.runInNewContext(navigationSource, {
    URL, URLSearchParams, location,
    window: { addEventListener() {} },
    document: {
      querySelector: () => null,
      querySelectorAll: selector => selector === '[data-preserve-ref]' ? [link] : [],
    },
  });
  return new URL(link.href, currentUrl);
}

function page({ ref = 'a'.repeat(32), visible = true, blocked = false, storage = new Map(), fetchFail = false, address = 'example.com', quoteStatus = 200, quoteThrows = false, service, quoteResponse } = {}) {
  const handlers = {}, calls = [];
  const button = {}, status = {}, error = {};
  const website = { value: address, required: true, addEventListener() {}, setCustomValidity() {}, removeAttribute() {}, setAttribute() {}, focus() {} };
  const problem = { value: 'Please fix my booking form.', focus() {} };
  const serviceHandlers = {};
  const serviceControl = service === undefined ? null : { value: service, disabled: false,
    addEventListener: (name, callback) => serviceHandlers[name] = callback, focus() {} };
  const form = { elements: { name: { value: 'Test Visitor' }, email: { value: 'private@example.com' }, company: { value: '' } }, addEventListener: (n, f) => handlers[n] = f, querySelector: () => button, querySelectorAll: () => [], reset() { this.resetCalled = true; } };
  const nodes = { '#request-form': form, '#website': website, '#problem': problem, '#form-status': status, '#website-error': error, '#website-label': {} };
  Object.assign(nodes, { '#request-service': serviceControl, '#intake-heading': {}, '#problem-label': {}, '#service-reassurance': {} });
  const document = { visibilityState: visible ? 'visible' : 'hidden', querySelector: s => nodes[s], querySelectorAll: () => [], addEventListener: (n, f) => handlers[n] = f, removeEventListener: n => delete handlers[n] };
  vm.runInNewContext(source, {
    document, location: { search: '?ref=' + ref }, navigator: {},
    window: { SERVICE_BOOST_QUOTE_ENDPOINT: 'https://quotes.serviceboost.co/quote' },
    URL, URLSearchParams, AbortSignal, crypto: { randomUUID: () => '12345678-1234-1234-1234-123456789abc' },
    sessionStorage: { getItem(k) { if (blocked) throw Error(); return storage.get(k); }, setItem(k,v) { storage.set(k,v); } },
    fetch: async (url, options) => { calls.push({ url: String(url), data: JSON.parse(options.body) }); if (String(url).endsWith('/events')) { if (fetchFail) throw Error(); return { ok: true }; } if (quoteThrows) throw Error(); return quoteResponse || { ok: quoteStatus === 200, status: quoteStatus }; },
  });
  return { calls, handlers, form, status, document, website, error, button, problem, nodes, serviceControl, serviceHandlers };
}

test('service changes update the modal copy without losing visitor details', () => {
  const p = page({ ref: '', service: 'redesign' });
  assert.equal(p.nodes['#intake-heading'].textContent, 'Start your redesign');
  assert.equal(p.button.textContent, 'Start my redesign');
  p.serviceControl.value = 'updates';
  p.serviceHandlers.change();
  assert.equal(p.nodes['#intake-heading'].textContent, 'Request an update');
  assert.equal(p.button.textContent, 'Request my update');
  assert.equal(p.nodes['#problem-label'].textContent, 'What needs updating?');
  assert.match(p.problem.placeholder, /updates or fixes/);
  assert.equal(p.problem.value, 'Please fix my booking form.');
  assert.equal(p.form.elements.name.value, 'Test Visitor');
  assert.equal(p.form.elements.email.value, 'private@example.com');
  assert.equal(p.website.value, 'example.com');
  p.serviceControl.value = 'redesign';
  p.serviceHandlers.change();
  assert.equal(p.nodes['#intake-heading'].textContent, 'Start your redesign');
  assert.equal(p.button.textContent, 'Start my redesign');
  assert.match(p.problem.placeholder, /redesign to achieve/);
});

test('both selections reach the existing delivery contract within its length limit', async () => {
  for (const [service, label, action] of [
    ['redesign', 'Website redesign', 'Start my redesign'],
    ['updates', 'Website updates and small fixes', 'Request my update'],
  ]) {
    const p = page({ service });
    p.problem.value = 'x'.repeat(3950);
    // Native reset returns selects to the first option; keep the submitted service.
    p.form.reset = () => { p.serviceControl.value = 'redesign'; p.problem.value = ''; };
    await p.handlers.submit({ preventDefault() {} });
    const payload = p.calls.at(-1).data;
    assert.equal(payload.project_type, 'improve');
    assert.equal(payload.problem, `Service: ${label}\n\n${'x'.repeat(3950)}`);
    assert.ok(payload.problem.length <= 4000);
    assert.equal(payload.ref, 'a'.repeat(32));
    assert.equal(p.serviceControl.value, service);
    assert.equal(p.serviceControl.disabled, false);
    assert.equal(p.button.textContent, action);
    assert.match(p.status.textContent, /Your request has been sent/);
  }
});

test('invalid service and short or oversized descriptions never send', async () => {
  const invalid = page({ ref: '', service: 'unknown' });
  await invalid.handlers.submit({ preventDefault() {} });
  assert.equal(invalid.calls.length, 0);
  assert.match(invalid.status.textContent, /Choose a service/);
  for (const description of ['short', ' '.repeat(12), 'x'.repeat(4000)]) {
    const p = page({ ref: '', service: 'updates' });
    p.problem.value = description;
    await p.handlers.submit({ preventDefault() {} });
    assert.equal(p.calls.length, 0);
    assert.equal(p.problem.value, description);
  }
});

test('hourly failure and retry preserve selection, details and event identity', async () => {
  const p = page({ service: 'updates', quoteStatus: 502 });
  await p.handlers.submit({ preventDefault() {} });
  assert.equal(p.serviceControl.value, 'updates');
  assert.equal(p.serviceControl.disabled, false);
  assert.equal(p.problem.value, 'Please fix my booking form.');
  assert.equal(p.button.textContent, 'Request my update');
  assert.equal(p.form.resetCalled, undefined);
  assert.match(p.status.textContent, /Delivery could not be confirmed/);
  await p.handlers.submit({ preventDefault() {} });
  assert.deepEqual(p.calls[1].data, p.calls[2].data);
});

test('pending delivery locks the service and blocks duplicate submits', async () => {
  let resolve;
  const response = new Promise(done => { resolve = done; });
  const p = page({ ref: '', service: 'updates', quoteResponse: response });
  const pending = p.handlers.submit({ preventDefault() {} });
  assert.equal(p.serviceControl.disabled, true);
  assert.equal(p.button.textContent, 'Sending…');
  await p.handlers.submit({ preventDefault() {} });
  assert.equal(p.calls.length, 1);
  resolve({ ok: false, status: 502 });
  await pending;
  assert.equal(p.serviceControl.disabled, false);
  assert.equal(p.button.disabled, false);
  assert.equal(p.button.textContent, 'Request my update');
});

test('service entry buttons open a native modal and cannot switch an in-flight request', () => {
  const clicks = {}, changes = [];
  const selection = { value: 'redesign', disabled: false, dispatchEvent: event => changes.push(event.type) };
  const dialog = { open: false, showModal() { this.open = true; } };
  const buttons = ['redesign', 'updates'].map(service => ({ dataset: { quoteService: service }, addEventListener: (_, callback) => clicks[service] = callback }));
  vm.runInNewContext(navigationSource, {
    URL, URLSearchParams, Event, location: new URL('https://www.serviceboost.co/'),
    window: { addEventListener() {} },
    document: {
      querySelector: selector => ({ '#request': dialog, '#request-service': selection })[selector] || null,
      querySelectorAll: selector => selector === '[data-open-quote]' ? buttons : [],
    },
  });
  clicks.updates();
  assert.equal(selection.value, 'updates');
  assert.equal(dialog.open, true);
  assert.deepEqual(changes, ['change']);
  dialog.open = false;
  selection.disabled = true;
  clicks.redesign();
  assert.equal(selection.value, 'updates');
  assert.equal(dialog.open, true);
  selection.disabled = false;
  dialog.open = false;
  clicks.redesign();
  assert.equal(selection.value, 'redesign');
  assert.equal(dialog.open, true);
});

test('tagged arrival records only allowlisted metadata; reload reuses ID', () => {
  const storage = new Map(), a = page({ storage }), b = page({ storage });
  assert.equal(a.calls[0].url, 'https://quotes.serviceboost.co/events');
  assert.deepEqual(Object.keys(a.calls[0].data).sort(), ['event_id','ref','type']);
  assert.equal(a.calls[0].data.event_id, b.calls[0].data.event_id);
});
test('untagged and malformed links do not track; hidden tabs wait', () => {
  assert.equal(page({ ref: '' }).calls.length, 0);
  assert.equal(page({ ref: 'email@example.com' }).calls.length, 0);
  const p = page({ visible: false });
  assert.equal(p.calls.length, 0);
  p.document.visibilityState = 'visible'; p.handlers.visibilitychange();
  assert.equal(p.calls.length, 1);
});
test('tracking network/storage failures do not prevent attributed quote', async () => {
  const p = page({ blocked: true, fetchFail: true });
  await p.handlers.submit({ preventDefault() {} });
  assert.equal(p.calls[1].data.ref, 'a'.repeat(32));
  assert.equal(p.calls[1].data.email, 'private@example.com');
  assert.equal(p.form.resetCalled, true);
});
test('ordinary quote remains backward compatible', async () => {
  const p = page({ ref: '' });
  await p.handlers.submit({ preventDefault() {} });
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].data.ref, undefined);
  assert.equal(p.form.resetCalled, true);
});
test('redesign without project controls sends existing improvement contract', async () => {
  const p = page({ ref: '', address: 'example.com' });
  await p.handlers.submit({ preventDefault() {} });
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].data.website, 'example.com');
  assert.equal(p.calls[0].data.name, 'Test Visitor');
  assert.equal(p.calls[0].data.project_type, 'improve');
  assert.equal(p.form.resetCalled, true);
  assert.equal(p.website.required, true);
  assert.equal(p.button.textContent, 'Send my request');
  assert.match(p.status.textContent, /Your request has been sent/);
});
test('redesign requires a website and rejects unsafe or malformed addresses', async () => {
  for (const address of ['', '   ', 'javascript:alert(1)', 'bad site.com', 'https://user:pass@example.com']) {
    const p = page({ ref: '', address });
    await p.handlers.submit({ preventDefault() {} });
    assert.equal(p.calls.length, 0);
    assert.match(p.error.textContent, /Enter a website/);
    assert.equal(p.form.resetCalled, undefined);
  }
});
test('failed delivery preserves input, restores button and does not claim success', async () => {
  for (const options of [{ quoteStatus: 429 }, { quoteStatus: 502 }, { quoteThrows: true }]) {
    const p = page({ ref: '', ...options });
    await p.handlers.submit({ preventDefault() {} });
    assert.equal(p.form.resetCalled, undefined);
    assert.equal(p.form.elements.name.value, 'Test Visitor');
    assert.equal(p.button.disabled, false);
    assert.match(p.status.textContent, /Too many requests|Delivery could not be confirmed/);
    assert.equal(p.button.textContent, 'Send my request');
  }
});

test('portfolio round trips preserve only a validated ref in the subsequent quote', async () => {
  const ref = 'a'.repeat(32);
  for (const route of ['/landscape', '/salon', '/auto-repair', '/auto-repair/services', '/auto-repair/about', '/auto-repair/contact', '/restaurant', '/dental', '/contractor', '/real-estate']) {
    const concept = portfolioLink(`https://www.serviceboost.co/?ref=${ref}&unrelated=private`, route);
    const home = portfolioLink(concept.href, '/');
    assert.equal(concept.search, `?ref=${ref}`);
    assert.equal(home.search, `?ref=${ref}`);
    const p = page({ ref: home.searchParams.get('ref') });
    await p.handlers.submit({ preventDefault() {} });
    assert.equal(p.calls.at(-1).data.ref, ref);
    assert.equal(p.calls.at(-1).data.event_id, '12345678-1234-1234-1234-123456789abc');
  }
});

test('auto service enquiry retains the selected service and only allowlisted query values', () => {
  const ref = 'a'.repeat(32);
  const selected = portfolioLink(`https://www.serviceboost.co/auto-repair/services?ref=${ref}`, '/auto-repair/contact?service=diagnostics&unrelated=private');
  assert.equal(selected.searchParams.get('service'), 'diagnostics');
  assert.equal(selected.searchParams.get('ref'), ref);
  assert.equal(selected.searchParams.has('unrelated'), false);
  const back = portfolioLink(selected.href, '/#examples');
  assert.equal(back.search, `?ref=${ref}`);
  assert.equal(back.hash, '#examples');
});

test('portfolio navigation preserves explicit opt-out and rejects malformed refs', async () => {
  for (const suffix of ['', '?ref=email%40example.com', '?ref=' + 'a'.repeat(33)]) {
    const concept = portfolioLink('https://www.serviceboost.co/' + suffix, '/salon');
    const home = portfolioLink(concept.href, '/');
    assert.equal(home.search, '');
    const p = page({ ref: home.searchParams.get('ref') || '' });
    await p.handlers.submit({ preventDefault() {} });
    assert.equal(p.calls.length, 1);
    assert.equal(p.calls[0].data.ref, undefined);
  }
  const removed = portfolioLink('https://www.serviceboost.co/salon', '/');
  assert.equal(removed.search, '');
  assert.equal(portfolioLink('https://www.serviceboost.co/?ref=' + 'a'.repeat(32), 'https://example.com/').search, '');
});

test('real intake links retain only known concept context and validated attribution', () => {
  const ref = 'a'.repeat(32);
  const link = portfolioLink('https://www.serviceboost.co/salon?ref=' + ref,
    '/web-design?concept=salon&demo_email=private@example.com#request');
  assert.equal(link.pathname, '/web-design');
  assert.equal(link.searchParams.get('concept'), 'salon');
  assert.equal(link.searchParams.get('ref'), ref);
  assert.equal(link.searchParams.has('demo_email'), false);
  assert.equal(link.hash, '#request');
  const unknown = portfolioLink('https://www.serviceboost.co/salon?ref=' + ref, '/web-design?concept=unknown#request');
  assert.equal(unknown.searchParams.has('concept'), false);
  const optedOut = portfolioLink('https://www.serviceboost.co/salon', '/web-design?concept=salon#request');
  assert.equal(optedOut.searchParams.has('ref'), false);
  assert.equal(optedOut.searchParams.get('concept'), 'salon');
});

test('legacy homepage arrivals keep website intake and discard unsafe query data', () => {
  const techSource = readFileSync(new URL('./tech-support.js', import.meta.url), 'utf8');
  function arrival(suffix) {
    const location = new URL('https://www.serviceboost.co/' + suffix);
    let destination = null;
    location.replace = href => { destination = new URL(href, location); };
    vm.runInNewContext(techSource, {
      URL, URLSearchParams, location, HTMLDialogElement: class {},
      window: { addEventListener() {} },
      document: { querySelectorAll: () => [], getElementById: () => null },
    });
    return destination;
  }
  const ref = 'a'.repeat(32);
  const link = arrival('?ref=' + ref + '&concept=salon&email=private@example.com#request');
  assert.equal(link.pathname, '/web-design');
  assert.equal(link.hash, '#request');
  assert.equal(link.search, '?concept=salon&ref=' + ref);
  for (const hash of ['request', 'examples', 'package', 'faq', 'contact']) {
    const legacy = arrival('?ref=bad&concept=unknown#' + hash);
    assert.equal(legacy.pathname, '/web-design');
    assert.equal(legacy.hash, '#' + hash);
    assert.equal(legacy.search, '');
  }
  assert.equal(arrival('?concept=salon').hash, '#request');
  for (const suffix of ['', '?concept=unknown']) {
    assert.equal(arrival(suffix), null);
  }
  for (const service of ['wifi', 'workspace', 'computer', 'printer', 'mobile', 'smart-home']) {
    const target = arrival('?email=private@example.com&ref=' + ref + '#' + service);
    assert.equal(target.pathname, '/request-help');
    assert.equal(target.search, '?service=' + service);
    assert.equal(target.hash, '');
  }
  for (const hash of ['#services', '#book/2/0', '#device/1/1']) {
    const local = arrival('?utm_source=yelp' + hash);
    assert.equal(local.pathname, '/local');
    assert.equal(local.search, '?utm_source=yelp');
    assert.equal(local.hash, hash);
  }
  assert.equal(arrival('#tech-help').pathname, '/request-help');
});
