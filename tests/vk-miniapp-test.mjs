import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(root, file), 'utf8');

const vkSource = read('vk-miniapp.js');
const standHtml = read('vk-miniapp-test.html');
const standSource = read('vk-miniapp-test.js');
const extractName = 'vk-miniapp-app-extract.js';
const workflow = read('.github/workflows/pages.yml');
const app = read('app.js').replace(/\r\n/g, '\n');

const ORG = 'trial';
const ORG_ID = '00000000-0000-4000-8000-000000000001';
const LOCATION_ID = '00000000-0000-4000-8000-000000000002';
const SERVICE_ID = '11111111-1111-4111-8111-111111111111';
const VK_SIGN = 'imitation-only-not-a-real-vk-signature';
const EXPECTED_PATH = 'index.html?org=trial&utm_source=vk&utm_medium=social&utm_campaign=mini_app';

// --- Generated extract of the real submitBooking from app.js ----------------

function extract(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Фрагмент app.js не найден: ${start}`);
  return source.slice(from, to);
}

function buildExtractFile(appSource) {
  const extracted = [
    extract(appSource, 'function createRequestId()', 'function firstVisitorSource('),
    extract(appSource, 'function loadBookingAttempt()', 'function restoreBookingRequest()'),
    extract(appSource, 'function restoreBookingRequest()', 'function bookingReplyIsValid(').split('\n}')[0] + '\n}',
    extract(appSource, 'function bookingReplyIsValid(', 'function saveClientContact('),
    extract(appSource, 'async function submitBooking(event)', 'function resetFlow()')
  ].join('\n');
  return [
    '// Generated from app.js — do not edit by hand.',
    '// Recreate after app.js changes: node tests/vk-miniapp-test.mjs --write',
    '(function () {',
    '  function install(scope) {',
    '    with (scope) {',
    extracted,
    '      return { submitBooking, loadBookingAttempt };',
    '    }',
    '  }',
    '  window.MinutaStandBookingApi = Object.freeze({ install });',
    '})();',
    ''
  ].join('\n');
}

const expectedExtract = buildExtractFile(app);
if (process.argv.includes('--write')) writeFileSync(join(root, extractName), expectedExtract);
assert.ok(existsSync(join(root, extractName)), `Нет файла ${extractName}: создайте его через node tests/vk-miniapp-test.mjs --write`);
const extractSource = read(extractName).replace(/\r\n/g, '\n');
assert.equal(extractSource, expectedExtract, `${extractName} устарел: пересоздайте через node tests/vk-miniapp-test.mjs --write`);

// --- Static contract -------------------------------------------------------

assert.doesNotMatch(vkSource, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|https?:\/\//i, 'vk-miniapp.js не должен обращаться к сети');
assert.doesNotMatch(vkSource, /vk_user_id/, 'vk-miniapp.js не должен читать идентификатор пользователя VK');
assert.doesNotMatch(vkSource, /vkBridge\s*=/, 'Модуль только читает существующий мост и не создаёт его сам');
assert.match(vkSource, /target\.send\('VKWebAppInit'\)/, 'Модуль должен вызывать VKWebAppInit через мост');

const networkFree = { 'vk-miniapp-test.js': standSource, [extractName]: extractSource, 'vk-miniapp-test.html': standHtml };
for (const [name, source] of Object.entries(networkFree)) {
  assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|https?:\/\//i, `${name} не должен обращаться к сети`);
  assert.doesNotMatch(source, /\beval\s*\(|new Function\b/, `${name} не должен использовать eval или new Function`);
}
assert.doesNotMatch(standSource, /\.get\(\s*['"](vk_user_id|sign|vk_app_id|vk_language|vk_platform)['"]/, 'Стенд не разбирает параметры запуска сам — это делает vk-miniapp.js');
assert.doesNotMatch(standSource, /window\.vkBridge\s*=|\.vkBridge\s*=/, 'Стенд не подменяет глобальный мост VK');
assert.doesNotMatch(standSource, /MinutaExternalAnalytics/, 'Стенд не подключает внешнюю аналитику');
assert.match(standSource, /window\.MinutaStandBookingApi\.install\(scope\)/, 'Стенд должен запускать сверенный фрагмент app.js через install');
assert.match(extractSource, /with \(scope\) \{/, 'Фрагмент app.js подключается к стенду через scope');
assert.match(extractSource, /async function submitBooking\(event\) \{/, 'Фрагмент должен содержать настоящую submitBooking');

assert.match(standHtml, /Content-Security-Policy" content="default-src 'self'/, 'Стенд должен быть изолирован CSP');
assert.match(standHtml, /<script src="vk-miniapp\.js\?v=813" defer><\/script>\s*<script src="vk-miniapp-app-extract\.js\?v=813" defer><\/script>\s*<script src="vk-miniapp-test\.js\?v=813" defer><\/script>/, 'Стенд не подключает модуль, фрагмент app.js и имитацию в нужном порядке');
for (const id of ['vkStand', 'vkLaunchState', 'vkLaunchSim', 'vkBridgeMode', 'vkInit', 'vkInitState', 'vkLinkState', 'vkLink',
  'vkService', 'vkDate', 'vkTime', 'vkReplyMode', 'bookingFlow', 'clientName', 'clientPhone', 'bookingBenefitCode',
  'dataConsent', 'formError', 'submitBooking', 'success', 'successTitle', 'successDetails', 'manageBooking',
  'telegramConnect', 'vkReload', 'vkReset', 'vkJournalSummary', 'vkJournalResult', 'vkJournalRows', 'vkRpcLog', 'vkEventLog']) {
  assert.match(standHtml, new RegExp(`id="${id}"`), `На стенде нет элемента #${id}`);
}
for (const match of standHtml.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const asset = match[1].split('#')[0].split('?')[0];
  if (!asset) continue;
  assert.ok(existsSync(join(root, asset)), `vk-miniapp-test.html ссылается на отсутствующий ${asset}`);
}

assert.match(workflow, /node --check vk-miniapp\.js/, 'CI не проверяет синтаксис vk-miniapp.js');
assert.match(workflow, /node --check vendor\/vk-bridge-3\.1\.0\.min\.js/, 'CI не проверяет синтаксис вендорного VK Bridge');
assert.match(workflow, /node --check vk-miniapp-app-extract\.js/, 'CI не проверяет синтаксис vk-miniapp-app-extract.js');
assert.match(workflow, /node --check vk-miniapp-test\.js/, 'CI не проверяет синтаксис vk-miniapp-test.js');
assert.match(workflow, /node tests\/vk-miniapp-test\.mjs/, 'CI не запускает vk-miniapp-test.mjs');

// --- Real page wiring: vendored VK Bridge, attribution and init before app.js ---------

const indexHtml = read('index.html');
const worker = read('sw.js');
const vendorName = 'vendor/vk-bridge-3.1.0.min.js';
const vendorSource = read(vendorName);
const vendorIntegrity = 'sha384-' + createHash('sha384').update(readFileSync(join(root, vendorName))).digest('base64');

assert.match(vendorSource, /window\.vkBridge=window\.vkConnect=S/, 'VK Bridge 3.1.0 должен публиковать глобальный vkBridge');
assert.match(vendorSource, /\}\("3\.1\.0"\)/, 'Вендорный файл должен быть VK Bridge 3.1.0');
assert.doesNotMatch(vendorSource, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/, 'VK Bridge не должен сам обращаться к сети');
assert.match(read('vendor/vk-bridge-3.1.0.LICENSE'), /MIT License/, 'Рядом с VK Bridge должна лежать лицензия');
assert.match(indexHtml, /script-src 'self' https:\/\/telegram\.org;/, 'CSP страницы записи не расширяется внешними скриптами');
const indexScripts = `<script src="vendor/vk-bridge-3.1.0.min.js" integrity="${vendorIntegrity}" defer></script><script src="vk-miniapp.js?v=813" defer></script><script src="yandex-metrika-client.js?v=1" defer></script><script src="external-analytics.js?v=814" defer></script><script src="app.js?v=5" defer></script>`;
assert.ok(indexHtml.includes(indexScripts), 'index.html должен подключать VK Bridge с верным SRI и vk-miniapp.js перед external-analytics и app.js');
assert.match(worker, /'\.\/vendor\/vk-bridge-3\.1\.0\.min\.js',[\s\S]*?'\.\/vk-miniapp\.js\?v=813',[\s\S]*?'\.\/external-analytics\.js\?v=814'/, 'sw.js не кэширует VK Bridge и vk-miniapp.js');

// --- VK module in isolated context -----------------------------------------

function runVk(extra = {}) {
  const context = { URL, URLSearchParams, setTimeout, clearTimeout, Promise, ...extra };
  context.window = context;
  runInNewContext(vkSource, context);
  return { context, vk: context.MinutaVkMiniApp };
}

{
  const { vk } = runVk();
  assert.deepEqual(Object.keys(vk).sort(), ['attributedHref', 'bookingPath', 'bookingUrl', 'detectLaunch', 'initVkApp', 'startFromVk']);
  assert.ok(Object.isFrozen(vk));

  const empty = vk.detectLaunch('');
  assert.deepEqual({ ...empty }, { inVk: false, signed: false, appId: '', lang: '', platform: '' });
  assert.ok(Object.isFrozen(empty));

  const launch = vk.detectLaunch(`?vk_app_id=0&vk_user_id=0&vk_language=ru&vk_platform=desktop_web&sign=${VK_SIGN}`);
  assert.deepEqual({ ...launch }, { inVk: true, signed: true, appId: '0', lang: 'ru', platform: 'desktop_web' });
  assert.equal(Object.keys(launch).includes('vk_user_id'), false, 'Результат не содержит идентификатор пользователя');
  assert.equal(JSON.stringify(launch).includes('imitation-only'), false, 'Подпись не возвращается и не сохраняется');

  assert.equal(vk.detectLaunch(`?vk_app_id=abc&sign=${VK_SIGN}`).inVk, false, 'Нечисловой vk_app_id не подтверждает запуск');
  assert.equal(vk.detectLaunch('?vk_app_id=123456').signed, false);
  assert.equal(vk.detectLaunch('?vk_app_id=123456').inVk, false, 'Без подписи запуск из VK не подтверждён');
  assert.equal(vk.detectLaunch('?vk_app_id=123&sign=short').signed, false, 'Слишком короткая подпись не считается');
  assert.equal(vk.detectLaunch('?vk_app_id=123&sign=<script>alert(1)</script>').signed, false, 'Мусорная подпись не считается');
  const junk = vk.detectLaunch('?vk_language=ru<script>&vk_platform=DESKTOP%20WEB');
  assert.equal(junk.lang, '');
  assert.equal(junk.platform, '');
  const fromParams = vk.detectLaunch(new URLSearchParams('vk_language=EN&vk_platform=ios'));
  assert.deepEqual({ ...fromParams }, { inVk: false, signed: false, appId: '', lang: 'en', platform: 'ios' });

  assert.equal(vk.bookingPath('trial'), EXPECTED_PATH);
  assert.equal(vk.bookingPath('  trial  '), EXPECTED_PATH);
  assert.equal(vk.bookingPath('a'.repeat(63)), `index.html?org=${'a'.repeat(63)}&utm_source=vk&utm_medium=social&utm_campaign=mini_app`);
  for (const bad of ['', 'ab', 'Bad', 'Trial', 'bad&x=1', 'trial/../', 'a'.repeat(64), null, 7]) {
    assert.throws(() => vk.bookingPath(bad), /invalid_org_slug/, `Невалидный slug должен отклоняться: ${String(bad)}`);
  }

  const url = vk.bookingUrl('trial', 'https://primetime-booking.github.io/');
  assert.equal(url.href, `https://primetime-booking.github.io/${EXPECTED_PATH}`);
  assert.deepEqual([...url.searchParams.keys()], ['org', 'utm_source', 'utm_medium', 'utm_campaign']);
  const fromVk = vk.bookingUrl('trial', `https://primetime-booking.github.io/index.html?vk_app_id=1&vk_user_id=2&sign=${VK_SIGN}&theme=dark#fragment`);
  assert.equal(fromVk.href, `https://primetime-booking.github.io/${EXPECTED_PATH}`, 'Параметры запуска VK не переносятся в ссылку записи');
}

{
  const calls = [];
  const { vk } = runVk({ vkBridge: { send: async action => { calls.push(action); return { result: true }; } } });
  const accepted = await vk.initVkApp();
  assert.deepEqual({ ...accepted }, { ok: true });
  assert.deepEqual(calls, ['VKWebAppInit'], 'Глобальный мост вызывается один раз с VKWebAppInit');
  assert.ok(Object.isFrozen(accepted));
}

{
  const { vk } = runVk();
  const seen = [];
  const bridge = response => ({ send(action) { seen.push(action); return response(); } });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => Promise.resolve({ result: true })) })) }, { ok: true });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => Promise.resolve({})) })) }, { ok: true });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => Promise.resolve({ result: false })) })) }, { ok: false, reason: 'declined' });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => Promise.resolve({ error: { message: 'nope' } })) })) }, { ok: false, reason: 'declined' });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => Promise.reject(new Error('drop'))) })) }, { ok: false, reason: 'bridge_error' });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => { throw new Error('sync'); }) })) }, { ok: false, reason: 'bridge_error' });
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: null })) }, { ok: false, reason: 'bridge_unavailable' });
  const started = Date.now();
  assert.deepEqual({ ...(await vk.initVkApp({ bridge: bridge(() => new Promise(() => {})), timeoutMs: 25 })) }, { ok: false, reason: 'timeout' });
  assert.ok(Date.now() - started < 1000);
  assert.ok(seen.every(action => action === 'VKWebAppInit'), 'Каждый вызов моста — только VKWebAppInit');
  assert.equal(seen.length, 7);
}

// --- Attribution on VK launch and bootstrap ordering ---------------------------------

{
  const { vk } = runVk();
  assert.equal(vk.attributedHref('https://primetime-booking.github.io/?org=trial'),
    'https://primetime-booking.github.io/?org=trial&utm_source=vk&utm_medium=social&utm_campaign=mini_app');
  assert.equal(vk.attributedHref(`https://primetime-booking.github.io/?org=trial&vk_app_id=123&sign=${VK_SIGN}#top`),
    `https://primetime-booking.github.io/?org=trial&vk_app_id=123&sign=${VK_SIGN}&utm_source=vk&utm_medium=social&utm_campaign=mini_app#top`);
  const marked = 'https://primetime-booking.github.io/?org=trial&utm_source=qrcode&utm_medium=offline&utm_campaign=poster';
  assert.equal(vk.attributedHref(marked), marked, 'Явные метки ссылки не перезаписываются');
  const freeSlots = 'https://primetime-booking.github.io/?org=trial&service=11111111-1111-4111-8111-111111111111&utm_campaign=free_slots';
  assert.equal(vk.attributedHref(freeSlots), freeSlots, 'Ссылка со своими метками не получает чужих');
  assert.throws(() => vk.attributedHref('not a url'));
}

{
  const { vk } = runVk();
  const seen = [];
  const bridge = { send(action) { seen.push(action); return Promise.resolve({ result: true }); } };
  const idle = await vk.startFromVk({
    search: '?org=trial',
    href: 'https://primetime-booking.github.io/?org=trial',
    replace: next => seen.push('replace:' + next),
    bridge
  });
  assert.deepEqual({ ...idle }, { inVk: false, attributed: false, init: null });
  assert.deepEqual(seen, [], 'Вне запуска из VK ничего не меняется и мост не вызывается');
  assert.equal(Object.isFrozen(idle), true);

  let current = `https://primetime-booking.github.io/?org=trial&vk_app_id=123&sign=${VK_SIGN}&theme=dark#fragment`;
  const ordering = [];
  const launched = await vk.startFromVk({
    search: `?org=trial&vk_app_id=123&sign=${VK_SIGN}&theme=dark`,
    href: current,
    replace: next => { ordering.push('replace'); current = next; },
    bridge: { send(action) { ordering.push('send:' + action); return Promise.resolve({ result: true }); } }
  });
  assert.equal(launched.inVk, true);
  assert.equal(launched.attributed, true);
  assert.deepEqual({ ...launched.init }, { ok: true });
  assert.deepEqual(ordering, ['replace', 'send:VKWebAppInit'], 'Метки применяются синхронно до вызова моста');
  assert.ok(current.endsWith(`&vk_app_id=123&sign=${VK_SIGN}&theme=dark&utm_source=vk&utm_medium=social&utm_campaign=mini_app#fragment`));
  assert.ok(Object.isFrozen(launched));

  let replaced = 0;
  const markedHref = `https://primetime-booking.github.io/?org=trial&vk_app_id=123&sign=${VK_SIGN}&utm_source=vk&utm_medium=social&utm_campaign=mini_app`;
  const repeated = await vk.startFromVk({
    search: `?org=trial&vk_app_id=123&sign=${VK_SIGN}&utm_source=vk&utm_medium=social&utm_campaign=mini_app`,
    href: markedHref,
    replace: () => { replaced += 1; },
    bridge: { send: () => Promise.resolve({ result: true }) }
  });
  assert.deepEqual({ ...repeated, init: { ...repeated.init } }, { inVk: true, attributed: false, init: { ok: true } });
  assert.equal(replaced, 0, 'Повторный replaceState не нужен');

  const noBridge = await vk.startFromVk({
    search: `?vk_app_id=123&sign=${VK_SIGN}`,
    href: 'https://primetime-booking.github.io/?org=trial',
    replace: () => {}
  });
  assert.equal(noBridge.inVk, true);
  assert.equal(noBridge.attributed, true);
  assert.deepEqual({ ...noBridge.init }, { ok: false, reason: 'bridge_unavailable' });
}

{
  const calls = [];
  const pageContext = {
    URL, URLSearchParams, setTimeout, clearTimeout, Promise,
    document: {},
    location: {
      search: `?org=trial&vk_app_id=123&sign=${VK_SIGN}`,
      href: `https://primetime-booking.github.io/?org=trial&vk_app_id=123&sign=${VK_SIGN}`
    },
    history: { state: null, replaceState: (state, title, next) => calls.push('replace:' + next) },
    vkBridge: { send: action => { calls.push('send:' + action); return Promise.resolve({ result: true }); } }
  };
  pageContext.window = pageContext;
  runInNewContext(vkSource, pageContext);
  assert.equal(calls.length, 1, 'На странице метки применяются сразу при загрузке модуля');
  assert.ok(calls[0].startsWith('replace:') && calls[0].endsWith('&utm_source=vk&utm_medium=social&utm_campaign=mini_app'), 'Метки VK добавлены до app.js');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls.slice(1), ['send:VKWebAppInit'], 'После меток вызывается VKWebAppInit через глобальный мост');
}

// --- Real submitBooking with simulated VK bridge and RPC journal ------------

function memoryStorage(initial = {}) {
  const api = Object.create({
    getItem(key) { return Object.prototype.hasOwnProperty.call(this, key) ? this[key] : null; },
    setItem(key, value) { this[key] = String(value); },
    removeItem(key) { delete this[key]; }
  });
  return Object.assign(api, initial);
}

function shortId(id) { return String(id || '').slice(0, 8); }

function createServer() {
  const server = { journal: [], bookCalls: [], rpcMethods: [], events: [], mode: 'normal' };
  server.rpc = async (method, args = {}) => {
    server.rpcMethods.push(method);
    if (method === 'book_minuta_appointment' || method === 'book_appointment') {
      server.bookCalls.push({ ...args });
      let row = server.journal.find(item => item.request_id === args.p_request_id);
      const created = !row;
      if (created) {
        row = {
          request_id: args.p_request_id,
          manage_token: crypto.randomUUID(),
          booking_code: 'vk-' + shortId(args.p_request_id),
          service_id: args.p_service,
          date: args.p_date,
          time: String(args.p_time || '').slice(0, 5),
          status: 'confirmed'
        };
        server.journal.push(row);
      }
      if (created && server.mode === 'lost') throw new Error('synthetic reply lost');
      return { data: [{ booking_code: row.booking_code, manage_token: row.manage_token }] };
    }
    if (method === 'get_booking_management') {
      const row = server.journal.find(item => item.manage_token === args.p_token);
      if (!row) return { data: null, error: { message: 'not_found' } };
      return { data: [{
        booking_code: row.booking_code,
        status: row.status,
        booking_date: row.date,
        booking_time: `${row.time}:00`,
        service_name: 'Стрижка',
        performer_name: 'Синтетический мастер',
        duration_minutes: 60
      }] };
    }
    if (method === 'record_minuta_booking_legal_acceptance_v110') return { error: null };
    if (method === 'track_public_booking_funnel_event') {
      server.events.push({ ...args });
      return { data: true };
    }
    throw new Error('unexpected RPC: ' + method);
  };
  return server;
}

function createPage({ sessionStorage, localStorage, server, serviceId = SERVICE_ID, time = '10:00', consent = true }) {
  const elements = {
    '#clientName': { value: 'Синтетический клиент' },
    '#clientPhone': { value: '+7 000 000-00-00' },
    '#bookingBenefitCode': { value: '' },
    '#dataConsent': { checked: consent },
    '#formError': { hidden: true, textContent: '' },
    '#submitBooking': { disabled: false, textContent: 'Подтвердить запись' },
    '#bookingFlow': { hidden: false },
    '#success': { hidden: true },
    '#successTitle': { textContent: '' },
    '#successDetails': { innerHTML: '', append() {} },
    '#success > small': {},
    '#success .success-mark': {},
    '#success .telegram-connect-skip': {},
    '#success .success-appointment .local-note': {},
    '#saveSuccessCalendar': {},
    '#successPayment': {},
    '#manageBooking': { hidden: true, href: '' },
    '#telegramConnect': { hidden: true },
    '.booking-card': { scrollIntoView() {} }
  };
  const errors = [];
  const scope = {
    VISITOR_PRESENCE_KEY: 'minuta-visitor-presence-v1',
    VISITOR_SOURCE_KEY: 'minuta-visitor-source-v1',
    VISITOR_PRESENCE_OPT_OUT_KEY: 'minuta-visitor-presence-opt-out-v1',
    BOOKING_ATTEMPT_KEY: 'minuta-booking-attempt-v1',
    requestedOrganizationSlug: ORG,
    bookingQuery: new URLSearchParams('org=trial&utm_source=vk&utm_medium=social&utm_campaign=mini_app'),
    state: {
      teamMode: true,
      organization: { id: ORG_ID },
      locations: [{ id: LOCATION_ID, name: 'Синтетический филиал', address: 'ул. Синтетическая, 1' }],
      locationId: LOCATION_ID,
      serviceId,
      date: '2030-01-15',
      time
    },
    selectedService: () => ({ id: scope.state.serviceId, name: 'Стрижка', minutes: 60 }),
    db: { rpc: server.rpc },
    bookingAttempt: null,
    bookingResultUncertain: false,
    bookingSubmissionPending: false,
    bookingFormRevision: 1,
    selectionValidationBlocked: false,
    selectionValidationPending: false,
    currentSuccessCalendarEvent: null,
    $: selector => elements[selector] || null,
    showError: message => {
      errors.push(message);
      elements['#formError'].textContent = message;
      elements['#formError'].hidden = false;
    },
    setSubmitLabel: text => { elements['#submitBooking'].textContent = text; },
    updateSubmitAvailability: () => { elements['#submitBooking'].disabled = Boolean(scope.bookingSubmissionPending); },
    buildSuccessCalendarEvent: fields => fields,
    money: value => String(value)+' ₽',
    saveClientContact: () => {},
    successDetailsMarkup: (service, performer, dateLabel, range) => `${service} · ${performer} · ${dateLabel} · ${range}`,
    timeRange: (value, duration) => `${value}–${String(duration)}`,
    prepareTelegramAuthorization: () => Promise.resolve(),
    bootstrapClientAccess: async () => {},
    getPaymentCapability: async () => null,
    renderSuccessPayment: () => {},
    notifyTelegramEvent: () => {}
  };
  const context = {
    crypto,
    TextEncoder,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
    sessionStorage,
    localStorage,
    navigator: { onLine: true },
    document: { referrer: '', createElement() { return {}; } },
    location: { href: 'https://primetime-booking.github.io/vk-miniapp-test.html?org=trial', hostname: 'primetime-booking.github.io', search: '' }
  };
  context.window = context;
  runInNewContext(extractSource, context);
  const api = context.MinutaStandBookingApi.install(scope);
  scope.bookingAttempt = api.loadBookingAttempt();
  return { scope, api, elements, errors };
}

const click = { preventDefault() {} };
const attemptKey = 'minuta-booking-attempt-v1';

// A. Double click: one RPC, one journal row, one funnel event with VK attribution
{
  const server = createServer();
  const sessionStorage = memoryStorage();
  const page = createPage({ sessionStorage, localStorage: memoryStorage(), server });
  await Promise.all([page.api.submitBooking(click), page.api.submitBooking(click)]);
  assert.equal(server.bookCalls.length, 1, 'Двойной клик отправляет ровно один book_minuta_appointment');
  assert.equal(server.journal.length, 1, 'В журнале одна запись');
  assert.equal(page.elements['#success'].hidden, false, 'Экран успеха показан');
  assert.equal(page.elements['#formError'].hidden, true);
  assert.equal(sessionStorage.getItem(attemptKey), null, 'После успеха попытка очищена');
  const call = server.bookCalls[0];
  assert.equal(call.p_slug, 'trial');
  assert.equal(call.p_location, LOCATION_ID);
  assert.equal(call.p_time, '10:00:00');
  assert.match(call.p_request_id, /^[0-9a-f-]{36}$/i);
  assert.equal(server.rpcMethods.filter(m => m === 'book_minuta_appointment').length, 1);
  assert.equal(server.rpcMethods.filter(m => m === 'track_public_booking_funnel_event').length, 1, 'Событие воронки отправлено один раз');
  assert.equal(server.events.length, 1);
  const event = server.events[0];
  assert.equal(event.p_event, 'booking_created');
  assert.equal(event.p_slug, 'trial');
  assert.equal(event.p_source_kind, 'social');
  assert.equal(event.p_utm_source, 'vk');
  assert.equal(event.p_utm_medium, 'social');
  assert.equal(event.p_utm_campaign, 'mini_app');
  assert.equal(event.p_service, SERVICE_ID);
  assert.equal(JSON.stringify(server.events).includes('Синтетический'), false, 'Событие не содержит имя клиента');
  assert.equal(JSON.stringify(server.events).includes('000-00-00'), false, 'Событие не содержит телефон клиента');
  assert.match(page.elements['#successTitle'].textContent, /^До встречи, Синтетический!/);
  assert.match(page.elements['#successDetails'].innerHTML, /Стрижка · Синтетический мастер/);
  assert.ok(page.elements['#manageBooking'].href.startsWith('https://primetime-booking.github.io/booking.html#token='));
  assert.equal(page.elements['#manageBooking'].hidden, false);
  assert.equal(page.elements['#bookingFlow'].hidden, true);
}

// B. Lost reply, reload, retry: the same requestId returns the existing row
{
  const server = createServer();
  server.mode = 'lost';
  const sessionStorage = memoryStorage();
  const localStorage = memoryStorage();
  const first = createPage({ sessionStorage, localStorage, server });
  assert.equal(first.scope.bookingResultUncertain, false);
  await first.api.submitBooking(click);
  assert.equal(server.bookCalls.length, 1);
  assert.equal(server.journal.length, 1, 'Сервер создал запись, хотя ответ потерян');
  assert.equal(first.elements['#success'].hidden, true, 'Без подтверждения экран успеха не показан');
  assert.match(first.errors.at(-1), /Не удалось подтвердить результат/);
  assert.equal(first.elements['#submitBooking'].textContent, 'Проверить результат');
  assert.equal(first.elements['#clientName'].readOnly, true, 'Контакты заблокированы до выяснения результата');
  assert.equal(server.events.length, 0, 'booking_created не отправляется, пока запись не подтверждена');
  const requestId = server.bookCalls[0].p_request_id;
  const attempt = JSON.parse(sessionStorage.getItem(attemptKey) || 'null');
  assert.ok(attempt, 'Попытка сохранена в sessionStorage');
  assert.equal(attempt.requestId, requestId);
  assert.deepEqual(Object.keys(attempt).sort(), ['fingerprint', 'requestId', 'scope'], 'Сохраняется только идентичность попытки');
  assert.equal(JSON.stringify(attempt).includes('Синтетический'), false, 'Контакты не сохраняются в попытке');
  assert.equal(JSON.stringify(attempt).includes('000-00-00'), false, 'Телефон не сохраняется в попытке');
  assert.equal(attempt.scope, JSON.stringify(['trial', true, ORG_ID, SERVICE_ID, LOCATION_ID, '2030-01-15', '10:00']));

  // "Reload": new page instance with the same tab storages and the same server.
  server.mode = 'normal';
  const second = createPage({ sessionStorage, localStorage, server });
  assert.equal(second.scope.bookingResultUncertain, true, 'После перезагрузки результат считается неподтверждённым');
  assert.equal(second.scope.bookingAttempt.requestId, requestId);
  await second.api.submitBooking(click);
  assert.equal(server.bookCalls.length, 2, 'Повтор ушёл на сервер');
  assert.equal(server.bookCalls[1].p_request_id, requestId, 'Повтор использует тот же requestId');
  assert.equal(server.journal.length, 1, 'Дубль не создан');
  assert.equal(second.elements['#success'].hidden, false, 'Существующая запись подтверждена');
  assert.equal(second.elements['#formError'].hidden, true);
  assert.equal(sessionStorage.getItem(attemptKey), null, 'После подтверждения попытка очищена');
  assert.equal(server.events.length, 1);
  assert.equal(server.events[0].p_event, 'booking_created');
  assert.equal(server.events[0].p_source_kind, 'social');
  assert.equal(server.events[0].p_utm_source, 'vk');
  assert.deepEqual(server.rpcMethods, ['book_minuta_appointment', 'book_minuta_appointment', 'get_booking_management', 'record_minuta_booking_legal_acceptance_v110', 'track_public_booking_funnel_event']);
}

// C. Changed selection after a lost reply must not create a second booking
{
  const server = createServer();
  server.mode = 'lost';
  const sessionStorage = memoryStorage();
  const localStorage = memoryStorage();
  const first = createPage({ sessionStorage, localStorage, server });
  await first.api.submitBooking(click);
  assert.equal(server.journal.length, 1);

  server.mode = 'normal';
  const changed = createPage({ sessionStorage, localStorage, server, time: '12:30' });
  await changed.api.submitBooking(click);
  assert.equal(server.bookCalls.length, 1, 'С изменённым временем новая заявка не отправляется');
  assert.match(changed.errors.at(-1), /Сначала проверьте исходную запись/);
  assert.equal(server.journal.length, 1);
  assert.equal(changed.elements['#success'].hidden, true);
  assert.ok(sessionStorage.getItem(attemptKey), 'Исходная попытка остаётся для проверки');
}

// D. Real submitBooking validation runs before any RPC
{
  const server = createServer();
  const sessionStorage = memoryStorage();
  const page = createPage({ sessionStorage, localStorage: memoryStorage(), server, consent: false });
  await page.api.submitBooking(click);
  assert.equal(server.bookCalls.length, 0);
  assert.match(page.errors.at(-1), /Подтвердите согласие/);
  assert.equal(sessionStorage.getItem(attemptKey), null);
}

console.log('vk miniapp test: OK');
