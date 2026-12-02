// Keep old website-design arrivals separate from tech support requests.
const legacyFragments = new Set(['#request', '#examples', '#package', '#faq', '#contact']);
const conceptNames = new Set(['landscape', 'salon', 'auto-repair', 'restaurant', 'dental', 'contractor', 'real-estate']);
const serviceIcons = {
  help: 'message-circle', wifi: 'wifi', workspace: 'device-desktop',
  computer: 'device-laptop', printer: 'printer', mobile: 'device-mobile', 'smart-home': 'smart-home'
};
function routeArrival() {
  if (location.pathname !== '/' && location.pathname !== '/index.html') return false;
  const query = new URLSearchParams(location.search);
  if (legacyFragments.has(location.hash) || conceptNames.has(query.get('concept'))) {
    const target = new URL('/web-design', location.origin);
    if (conceptNames.has(query.get('concept'))) target.searchParams.set('concept', query.get('concept'));
    if (/^[A-Za-z0-9_-]{32}$/.test(query.get('ref') || '')) target.searchParams.set('ref', query.get('ref'));
    target.hash = location.hash || '#request';
    location.replace(target.href);
    return true;
  }
  if (/^#(?:services|book|device|fit|contact|time|checkout|done|detail|pricing|process|about|tech-faq)(?:\/|$)/.test(location.hash)) {
    location.replace('/local' + location.search + location.hash);
    return true;
  }
  const service = location.hash.slice(1);
  if (Object.hasOwn(serviceIcons, service) || service === 'tech-help') {
    const target = new URL('/request-help', location.origin);
    if (service !== 'tech-help' && service !== 'help') target.searchParams.set('service', service);
    location.replace(target.href);
    return true;
  }
  return false;
}
routeArrival();
window.addEventListener('hashchange', routeArrival);
if (document.getElementById('tech-help-form')) initializeTechHelp();

function initializeTechHelp() {
  const form = document.getElementById('tech-help-form');
  const fields = document.getElementById('help-fields');
  const service = document.getElementById('help-service');
  const status = document.getElementById('help-status');
  const submit = document.getElementById('help-submit');
  const retry = document.getElementById('retry-availability');
  const picker = document.getElementById('service-picker');
  const change = document.getElementById('change-service');
  const serviceIds = new Set(Array.from(service.options, option => option.value));
  const installationRequests = {
    'doorbell-installation': ['Video Doorbell Installation', 'Device make/model, battery-powered or wired, mounting location, and existing Wi-Fi.'],
    'thermostat-installation': ['Smart Thermostat Installation & Setup', 'New and existing thermostat models, whether the current thermostat works, and existing Wi-Fi.'],
    'garage-installation': ['Smart Garage Controller Installation', 'Controller and opener models, whether the opener works, and existing Wi-Fi.'],
  };
  const networkRequests = {
    coverage: ['Wi-Fi Coverage & Connection Help', 'Where is Wi-Fi weak or dropping?', 'Share the affected rooms or devices, when it happens, and your router or mesh equipment.'],
    connectivity: ['Wi-Fi Coverage & Connection Help', 'What connection issue are you seeing?', 'Share which devices are affected, when it happens, and whether other devices can connect.'],
    extension: ['Wi-Fi Coverage & Connection Help', 'Where is Wi-Fi weak?', 'List the affected rooms, your router model, and any extender or mesh equipment you have.'],
    cabling: ['In-Wall Cable Running', 'Where does the network cable need to go?', 'Share the start and end points, access to walls or ceilings, and any materials you already have.'],
  };
  const query = new URLSearchParams(location.search);
  const requested = query.get('service');
  const installationId = query.get('installation');
  const networkId = query.get('network');
  let inquiry;
  if (requested === 'smart-home' && Object.hasOwn(installationRequests, installationId)) {
    const [name, placeholder] = installationRequests[installationId];
    inquiry = {name, placeholder, prompt: 'What model and setup do you have?', type: 'Installation inquiry'};
  }
  if (requested === 'wifi' && Object.hasOwn(networkRequests, networkId)) {
    const [name, prompt, placeholder] = networkRequests[networkId];
    inquiry = {name, placeholder, prompt, type: 'Network inquiry'};
  }
  const problem = document.getElementById('help-problem');
  const selectedInquiry = () => service.value === requested ? inquiry : undefined;
  const inquiryPrefix = () => selectedInquiry() ? inquiry.type + ': ' + inquiry.name + '\n\n' : '';
  let sending = false;
  let ready = false;
  let checking = false;
  let completed = false;

  function updateService() {
    const selected = Array.from(service.options).find(option => option.value === service.value);
    const details = selectedInquiry();
    document.getElementById('selected-name').textContent = details?.name ?? selected.textContent;
    document.getElementById('selected-icon').src = 'assets/icons/' + serviceIcons[service.value] + '.svg';
    document.getElementById('help-problem-label').textContent = details?.prompt ?? 'What’s happening?';
    problem.placeholder = details?.placeholder ?? '';
    problem.maxLength = 4000 - inquiryPrefix().length;
  }
  async function checkAvailability() {
    if (ready || sending || checking || completed) return;
    checking = true;
    retry.hidden = true;
    submit.disabled = true;
    status.textContent = 'Checking form availability…';
    try {
      const endpoint = new URL(window.SERVICE_BOOST_QUOTE_ENDPOINT);
      endpoint.pathname = '/tech-help-ready';
      endpoint.search = '';
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000), credentials: 'omit' });
      const data = await response.json();
      ready = response.ok && data.message === 'tech_support_v1';
    } catch { ready = false; }
    checking = false;
    submit.disabled = !ready;
    retry.hidden = ready;
    status.textContent = ready ? '' : 'The request form is unavailable right now. Please call or text Kyle, or check availability again.';
  }
  change.addEventListener('click', () => {
    picker.hidden = !picker.hidden;
    change.setAttribute('aria-expanded', String(!picker.hidden));
    if (!picker.hidden) service.focus();
  });
  service.addEventListener('change', updateService);
  retry.addEventListener('click', checkAvailability);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (completed || sending || !ready || !form.reportValidity()) return;
    const payload = Object.fromEntries(new FormData(form));
    payload.project_type = 'tech_support';
    payload.reply_method = 'email';
    payload.problem = inquiryPrefix() + payload.problem;
    if (payload.problem.length > 4000) {
      status.textContent = 'Please shorten your description to ' + problem.maxLength + ' characters or fewer.';
      return;
    }
    sending = true;
    fields.disabled = true;
    status.textContent = 'Sending your request…';
    try {
      const response = await fetch(window.SERVICE_BOOST_QUOTE_ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000)
      });
      if (!response.ok) {
        status.textContent = response.status === 400
          ? 'Please check your email address and describe the issue in at least 10 characters.'
          : response.status === 429
            ? 'Too many requests. Please call or text Kyle, or try again later.'
            : 'We could not confirm delivery. Your details are still here. Please call or text Kyle before retrying.';
        return;
      }
      const selected = service.value;
      form.reset();
      service.value = selected;
      updateService();
      completed = true;
      status.textContent = '';
      document.getElementById('request-form').hidden = true;
      document.getElementById('request-confirmation').hidden = false;
      document.body.classList.add('request-complete');
      document.title = 'Request sent | Service Boost';
      document.getElementById('confirmation-title').focus();
      window.scrollTo(0, 0);
    } catch {
      status.textContent = 'We could not confirm delivery. Your details are still here. Please call or text Kyle before retrying.';
    } finally {
      sending = false;
      fields.disabled = completed;
    }
  });
  service.value = serviceIds.has(requested) ? requested : 'help';
  updateService();
  document.getElementById('service-summary').hidden = false;
  picker.hidden = true;
  fields.disabled = false;
  checkAvailability();
}
