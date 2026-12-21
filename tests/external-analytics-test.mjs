import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(root, file), 'utf8');

const app = read('app.js');
const index = read('index.html');
const privacyHtml = read('privacy.html');
const privacyJs = read('privacy.js');
const worker = read('sw.js');
const workflow = read('.github/workflows/pages.yml');
const bridgeSource = read('external-analytics.js');
const standHtml = read('external-analytics-test.html');
const standSource = read('external-analytics-test.js');

const GOALS = ['page_opened', 'service_selected', 'slots_viewed', 'details_started', 'booking_created'];
const SEGMENTS = ['qr', 'social', 'search', 'campaign', 'referral', 'direct'];

// --- Static contract -------------------------------------------------------

for (const goal of GOALS) {
  const calls = [...app.matchAll(new RegExp(`trackBookingFunnelEvent\\('${goal}'`, 'g'))];
  assert.equal(calls.length, 1, `app.js должен вызывать trackBookingFunnelEvent('${goal}') ровно один раз`);
}
assert.match(app, /function trackExternalAnalyticsEvent\(eventName\) \{[\s\S]*?bridge\.consentGranted\(\)[\s\S]*?bridge\.track\(eventName, \{ segment: detectVisitorSource\(\)\.kind, flow: visitorSessionId\(\) \}\)/, 'Внешний трек должен требовать согласие и передавать только сегмент и поток');
assert.equal([...app.matchAll(/trackExternalAnalyticsEvent\(/g)].length, 2, 'Внешний трек вызывается только из воронки');
assert.match(app, /if \(!funnelEventRequests\.has\(requestKey\)\) trackExternalAnalyticsEvent\(eventName\);[\s\S]*?if \(!requestedOrganizationSlug \|\| !visitorPresenceAllowed\(\) \|\| !navigator\.onLine\) return Promise\.resolve\(false\);[\s\S]*?funnelEventRequests\.set\(requestKey, request\)/, 'Внешний трек не должен зависеть от внутреннего opt-out и дублей');

assert.match(index, /<script src="external-analytics\.js\?v=812" defer><\/script><script src="app\.js\?v=4" defer><\/script>/, 'index.html не подключает внешнюю аналитику перед app.js?v=4');
assert.match(privacyHtml, /id="externalAnalyticsToggle"[\s\S]*Внешняя аналитика/, 'privacy.html без отдельного согласия на внешнюю аналитику');
assert.match(privacyHtml, /<script src="external-analytics\.js\?v=812" defer><\/script><script src="privacy\.js\?v=812" defer><\/script>/, 'privacy.html не подключает модуль согласия');
assert.match(privacyHtml, /http-equiv="Content-Security-Policy" content="default-src 'self'/, 'privacy.html должен оставаться с CSP без внешних источников');
assert.match(worker, /'\.\/external-analytics\.js\?v=812',[\s\S]*?'\.\/app\.js\?v=4'/, 'sw.js не кэширует новый app.js и модуль аналитики');
assert.match(worker, /'\.\/privacy\.js\?v=812'/, 'sw.js не кэширует новый privacy.js');
assert.match(workflow, /node tests\/external-analytics-test\.mjs/, 'CI не запускает external-analytics-test.mjs');

assert.match(standHtml, /Content-Security-Policy" content="default-src 'self'/, 'Стенд должен быть изолирован CSP');
assert.match(standHtml, /<script src="external-analytics\.js\?v=812" defer><\/script>\s*<script src="external-analytics-test\.js\?v=812" defer><\/script>/, 'Стенд не подключает модуль и имитацию счётчика');
for (const id of ['standConsentState', 'standGrant', 'standWithdraw', 'standReset', 'standSegment', 'standFlow', 'standControl', 'standSummary', 'standResult', 'standCounterLog']) {
  assert.match(standHtml, new RegExp(`id="${id}"`), `На стенде нет элемента #${id}`);
}
for (const match of standHtml.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const asset = match[1].split('#')[0].split('?')[0];
  assert.ok(existsSync(join(root, asset)), `external-analytics-test.html ссылается на отсутствующий ${asset}`);
}

const networkFree = { 'external-analytics.js': bridgeSource, 'external-analytics-test.js': standSource, 'external-analytics-test.html': standHtml, 'privacy.js': privacyJs };
for (const [name, source] of Object.entries(networkFree)) {
  assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|https?:\/\//i, `${name} не должен обращаться к сети`);
  assert.doesNotMatch(source, /metrika|mc\.yandex/i, `${name} не должен упоминать или подключать внешний счётчик`);
}
for (const [name, source] of Object.entries({ 'index.html': index, 'privacy.html': privacyHtml, 'app.js': app, 'sw.js': worker })) {
  assert.doesNotMatch(source, /metrika|mc\.yandex|MINUTA_ANALYTICS_COUNTER_ID|window\.ym\b/i, `${name} не должен подключать реальный счётчик`);
}
assert.doesNotMatch(bridgeSource, /metrika|mc\.yandex/i, 'external-analytics.js не должен упоминать внешний счётчик');
assert.doesNotMatch(bridgeSource, /MINUTA_ANALYTICS_COUNTER_ID\s*=(?!=)|\.ym\s*=(?!=)|createElement\(['"]script|document\.write/i, 'Модуль только читает уже подключённый счётчик и не задаёт его сам');
assert.match(standSource, /window\.MINUTA_ANALYTICS_COUNTER_ID = 'test'/, 'Имитация счётчика должна задавать только тестовый идентификатор');
assert.equal([...standSource.matchAll(/window\.ym = function/g)].length, 1, 'Имитация ym должна быть только на стенде');

// --- Helpers ---------------------------------------------------------------

function memoryStorage(initial = {}) {
  const api = Object.create({
    getItem(key) { return Object.prototype.hasOwnProperty.call(this, key) ? this[key] : null; },
    setItem(key, value) { this[key] = String(value); },
    removeItem(key) { delete this[key]; }
  });
  return Object.assign(api, initial);
}

function runBridge({ localStorage = memoryStorage(), sessionStorage = memoryStorage(), online = true, counterId = 'test', ym } = {}) {
  const calls = [];
  const context = { localStorage, sessionStorage, navigator: { onLine: online } };
  if (counterId !== null) context.MINUTA_ANALYTICS_COUNTER_ID = counterId;
  context.ym = ym === undefined ? ((...args) => { calls.push(args); }) : ym;
  context.window = context;
  runInNewContext(bridgeSource, context);
  return { context, calls, localStorage, sessionStorage, bridge: context.MinutaExternalAnalytics };
}

function plainCalls(calls) {
  return calls.map(args => ({ id: args[0], method: args[1], goal: args[2], params: { ...args[3] } }));
}

function fakeNode(initial = {}) {
  return Object.assign({
    textContent: '',
    attributes: {},
    listeners: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    click() { for (const handler of this.listeners.click || []) handler(); }
  }, initial);
}

function assertNoSensitiveData(calls, extra = []) {
  const serialized = JSON.stringify(calls);
  for (const forbidden of ['http', 'www.', 'utm_', 'name', 'phone', 'token', 'session', 'slug', 'serviceId', 'manageToken', ...extra]) {
    assert.equal(serialized.toLowerCase().includes(forbidden.toLowerCase()), false, `Счётчику не должны уходить данные (${forbidden})`);
  }
}

// --- A. Consent, allowlist, segment, flow ----------------------------------

{
  const { context, calls, bridge } = runBridge({ localStorage: memoryStorage({ 'minuta-visitor-presence-opt-out-v1': '1' }) });
  assert.equal(bridge.consentGranted(), false, 'Без согласия внешняя аналитика выключена');
  for (const goal of GOALS) assert.equal(bridge.track(goal, { segment: 'social', flow: 'visit-1' }), false, 'До согласия цели не отправляются');
  assert.equal(calls.length, 0, 'Отказ от внутренней статистики не заменяет отдельное согласие');
  assert.equal(context.localStorage.getItem('minuta-external-analytics-consent-v1'), null);

  assert.equal(bridge.grantConsent(), true);
  assert.equal(context.localStorage.getItem('minuta-external-analytics-consent-v1'), 'granted');

  for (const goal of GOALS) {
    assert.equal(bridge.track(goal, { segment: 'social', flow: 'visit-1' }), true, `${goal} должна отправиться один раз`);
    assert.equal(bridge.track(goal, { segment: 'social', flow: 'visit-1' }), false, `Повтор ${goal} в том же потоке подавляется`);
  }
  assert.deepEqual(plainCalls(calls), GOALS.map(goal => ({ id: 'test', method: 'reachGoal', goal, params: { segment: 'social' } })));
  for (const call of calls) assert.deepEqual(Object.keys(call[3]), ['segment'], 'Счётчику передаётся только категория источника');
  assertNoSensitiveData(calls, ['visit-1']);

  assert.equal(bridge.track('purchase', { segment: 'social', flow: 'visit-1' }), false, 'Цель вне списка не отправляется');
  assert.equal(calls.length, 5);

  assert.equal(bridge.normalizeSegment('VK'), 'direct');
  assert.equal(bridge.normalizeSegment('https://evil.example/x'), 'direct');
  assert.equal(bridge.normalizeSegment(''), 'direct');
  for (const segment of SEGMENTS) assert.equal(bridge.normalizeSegment(segment), segment);
  assert.equal(bridge.track('page_opened', { segment: 'https://evil.example', flow: 'visit-2' }), true, 'Неизвестный сегмент сводится к direct');
  assert.deepEqual(plainCalls(calls).at(-1), { id: 'test', method: 'reachGoal', goal: 'page_opened', params: { segment: 'direct' } });
  assert.deepEqual(plainCalls(calls).map(call => call.params.segment), ['social', 'social', 'social', 'social', 'social', 'direct']);
}

// --- B. Reload and second tab share the same browser storage ----------------

{
  const localStorage = memoryStorage();
  const first = runBridge({ localStorage });
  assert.equal(first.bridge.grantConsent(), true);
  assert.equal(first.bridge.track('booking_created', { segment: 'search', flow: 'visit-9' }), true);
  assert.equal(first.calls.length, 1);

  const reloaded = runBridge({ localStorage });
  assert.equal(reloaded.bridge.consentGranted(), true, 'Согласие сохраняется после перезагрузки');
  assert.equal(reloaded.bridge.track('booking_created', { segment: 'search', flow: 'visit-9' }), false, 'После перезагрузки дубль подавляется');
  assert.equal(reloaded.calls.length, 0);
  assert.equal(reloaded.bridge.track('booking_created', { segment: 'search', flow: 'visit-10' }), true, 'Новый поток считается отдельно');

  const secondTab = runBridge({ localStorage });
  assert.equal(secondTab.bridge.track('booking_created', { segment: 'search', flow: 'visit-9' }), false, 'Соседняя вкладка того же браузера дубль не отправляет');
  assert.equal(secondTab.bridge.track('details_started', { segment: 'search', flow: 'visit-9' }), true);
  assert.equal(secondTab.calls.length, 1);
}

// --- C. Withdraw clears consent and dedup memory ----------------------------

{
  const { context, calls, bridge } = runBridge();
  bridge.grantConsent();
  assert.equal(bridge.track('page_opened', { segment: 'qr', flow: 'visit-3' }), true);
  assert.equal(bridge.withdrawConsent(), false);
  assert.equal(context.localStorage.getItem('minuta-external-analytics-consent-v1'), null);
  assert.equal(context.localStorage.getItem('minuta-external-analytics-sent-v1'), null, 'Отзыв очищает список учтённых целей');
  assert.equal(bridge.track('slots_viewed', { segment: 'qr', flow: 'visit-3' }), false);
  assert.equal(calls.length, 1);

  bridge.grantConsent();
  assert.equal(bridge.track('page_opened', { segment: 'qr', flow: 'visit-3' }), true, 'После нового согласия цель снова отправляется');
  assert.equal(bridge.track('page_opened', { segment: 'qr', flow: 'visit-3' }), false);
  assert.equal(calls.length, 2);
}

// --- D. Missing counter or identifier does not poison dedup ------------------

{
  const missingCounter = runBridge({ counterId: null });
  missingCounter.bridge.grantConsent();
  assert.equal(missingCounter.bridge.track('page_opened', { segment: 'direct', flow: 'visit-4' }), false);
  assert.equal(missingCounter.context.localStorage.getItem('minuta-external-analytics-sent-v1'), null, 'Без счётчика цель не помечается отправленной');
  missingCounter.context.MINUTA_ANALYTICS_COUNTER_ID = 'test';
  assert.equal(missingCounter.bridge.track('page_opened', { segment: 'direct', flow: 'visit-4' }), true);

  const noYm = runBridge({ ym: null });
  noYm.bridge.grantConsent();
  assert.equal(noYm.bridge.track('page_opened', { segment: 'direct', flow: 'visit-5' }), false);

  const onlineOff = runBridge({ online: false });
  onlineOff.bridge.grantConsent();
  assert.equal(onlineOff.bridge.track('page_opened', { segment: 'direct', flow: 'visit-6' }), false);
  assert.equal(onlineOff.calls.length, 0);
}

// --- E. Counter failure is not remembered as sent ---------------------------

{
  let failed = false;
  const calls = [];
  const { bridge, context } = runBridge({
    ym: (...args) => {
      if (!failed) { failed = true; throw new Error('counter_failed'); }
      calls.push(args);
    }
  });
  bridge.grantConsent();
  assert.equal(bridge.track('details_started', { segment: 'referral', flow: 'visit-7' }), false);
  assert.equal(context.localStorage.getItem('minuta-external-analytics-sent-v1'), null);
  assert.equal(bridge.track('details_started', { segment: 'referral', flow: 'visit-7' }), true);
  assert.equal(calls.length, 1);
}

// --- F. Real app.js funnel functions with the bridge in one window ----------

const appLf = app.replace(/\r\n/g, '\n');
const helperSource = appLf.match(/function trackExternalAnalyticsEvent\(eventName\) \{[\s\S]*?\n\}(?=\n\nconst funnelEventRequests = new Map\(\);)/)?.[0] || '';
const funnelSource = appLf.match(/const funnelEventRequests = new Map\(\);\nfunction trackBookingFunnelEvent\(eventName, \{ serviceId = '', manageToken = '' \} = \{\}\) \{[\s\S]*?\n\}(?=\n\nfunction firstVisitorSource)/)?.[0] || '';
assert.ok(helperSource && funnelSource, 'Не удалось извлечь функции воронки из app.js');

function runFunnel({ presence = true, online = true, slug = 'trial-org' } = {}) {
  const counterCalls = [];
  const rpcCalls = [];
  let sourceCalls = 0;
  const state = { org: slug, presence, online, kind: 'social', flow: '11111111-1111-4111-8111-111111111111' };
  const context = {
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
    navigator: { get onLine() { return state.online; } },
    requestedOrganizationSlug: slug,
    visitorPresenceAllowed: () => state.presence,
    detectVisitorSource: () => { sourceCalls += 1; return { kind: state.kind, utmSource: 'campaign-value', utmMedium: 'cpc', utmCampaign: 'spring', utmContent: 'banner', utmTerm: 'keyword', referrerHost: 'partner.example' }; },
    visitorSessionId: () => state.flow,
    db: { rpc: (name, params) => { rpcCalls.push({ name, params: { ...params } }); return Promise.resolve({ data: true, error: null }); } },
    MINUTA_ANALYTICS_COUNTER_ID: 'test',
    ym: (...args) => { counterCalls.push(args); }
  };
  context.window = context;
  runInNewContext(bridgeSource, context);
  runInNewContext(`${helperSource}\n${funnelSource}`, context);
  return { context, state, counterCalls, rpcCalls, bridge: context.MinutaExternalAnalytics, track: context.trackBookingFunnelEvent, sourceCalls: () => sourceCalls };
}

{
  const funnel = runFunnel();
  assert.equal(await funnel.track('page_opened'), true, 'Внутренний учёт работает без согласия на внешнюю аналитику');
  assert.equal(funnel.rpcCalls.length, 1);
  assert.deepEqual(funnel.rpcCalls[0], {
    name: 'track_public_booking_funnel_event',
    params: {
      p_slug: 'trial-org', p_session: funnel.state.flow, p_event: 'page_opened', p_service: null, p_manage_token: null,
      p_source_kind: 'social', p_utm_source: 'campaign-value', p_utm_medium: 'cpc', p_utm_campaign: 'spring', p_utm_content: 'banner', p_utm_term: 'keyword', p_referrer_host: 'partner.example'
    }
  });
  assert.equal(await funnel.track('page_opened'), true, 'Повтор внутри продукта не создаёт новый запрос');
  assert.equal(funnel.rpcCalls.length, 1, 'Внутренний запрос дедуплицируется');
  assert.equal(funnel.counterCalls.length, 0, 'Без внешнего согласия счётчик молчит');

  assert.equal(funnel.bridge.grantConsent(), true);
  assert.equal(await funnel.track('page_opened'), true);
  assert.equal(funnel.rpcCalls.length, 1, 'Повтор page_opened не создаёт новый внутренний запрос');
  assert.equal(funnel.counterCalls.length, 0, 'Событие, показанное до согласия, не отправляется задним числом');
  const serviceId = '22222222-2222-4222-8222-222222222222';
  const otherServiceId = '33333333-3333-4333-8333-333333333333';
  const manageToken = '44444444-4444-4444-8444-444444444444';
  assert.equal(await funnel.track('service_selected', { serviceId }), true);
  assert.equal(await funnel.track('slots_viewed', { serviceId }), true);
  assert.equal(await funnel.track('details_started', { serviceId }), true);
  assert.equal(await funnel.track('booking_created', { serviceId, manageToken }), true);
  const rpcBeforeDuplicates = funnel.rpcCalls.length;
  assert.equal(await funnel.track('service_selected', { serviceId }), true);
  assert.equal(await funnel.track('slots_viewed', { serviceId: otherServiceId }), true, 'Другой сервис — отдельный внутренний запрос');
  assert.equal(await funnel.track('booking_created', { serviceId, manageToken }), true);
  assert.equal(funnel.rpcCalls.length, rpcBeforeDuplicates + 1, 'Внутренний запрос по другому сервису проходит один раз');
  assert.deepEqual(plainCalls(funnel.counterCalls), GOALS.slice(1).map(goal => ({ id: 'test', method: 'reachGoal', goal, params: { segment: 'social' } })), 'Счётчик получает только новые цели без дублей');
  for (const call of funnel.counterCalls) assert.deepEqual(Object.keys(call[3]), ['segment']);
  assertNoSensitiveData(funnel.counterCalls, ['trial-org', '11111111', '22222222', '33333333', '44444444', 'campaign-value', 'partner.example', 'spring']);

  funnel.state.kind = 'search';
  assert.equal(funnel.bridge.withdrawConsent(), false);
  assert.equal(await funnel.track('details_started', { serviceId: otherServiceId }), true);
  assert.equal(funnel.rpcCalls.at(-1).params.p_source_kind, 'search', 'Внутренний учёт продолжает работать после отзыва');
  assert.equal(funnel.counterCalls.length, 4, 'После отзыва счётчик не получает событий');
}

{
  const funnel = runFunnel();
  assert.equal(funnel.bridge.grantConsent(), true);
  const serviceId = '22222222-2222-4222-8222-222222222222';
  const manageToken = '44444444-4444-4444-8444-444444444444';
  const options = { service_selected: { serviceId }, slots_viewed: { serviceId }, details_started: { serviceId }, booking_created: { serviceId, manageToken } };
  for (const goal of GOALS) {
    assert.equal(await funnel.track(goal, options[goal] || {}), true, `${goal} должна пройти`);
    assert.equal(await funnel.track(goal, options[goal] || {}), true, `Повтор ${goal} возвращает прежний результат`);
  }
  assert.equal(funnel.rpcCalls.length, 5, 'Внутри продукта пять запросов — по одному на цель');
  assert.deepEqual(plainCalls(funnel.counterCalls), GOALS.map(goal => ({ id: 'test', method: 'reachGoal', goal, params: { segment: 'social' } })), 'Пять целей — ровно пять вызовов счётчика без дублей');
  for (const call of funnel.counterCalls) assert.deepEqual(Object.keys(call[3]), ['segment']);
  assertNoSensitiveData(funnel.counterCalls, ['trial-org', '11111111', '22222222', '44444444', 'campaign-value', 'partner.example', 'spring']);
}

{
  const funnel = runFunnel({ presence: false });
  funnel.bridge.grantConsent();
  assert.equal(await funnel.track('page_opened'), false, 'При отказе от внутреннего учёта RPC не вызывается');
  assert.equal(funnel.rpcCalls.length, 0);
  assert.equal(funnel.sourceCalls(), 1, 'Категория источника определяется только ради разрешённой внешней аналитики');
  assert.equal(funnel.counterCalls.length, 1);
  assert.equal(funnel.counterCalls[0][2], 'page_opened');
  assert.deepEqual(Object.keys(funnel.counterCalls[0][3]), ['segment']);
}

{
  const funnel = runFunnel({ presence: false });
  assert.equal(await funnel.track('page_opened'), false);
  assert.equal(funnel.rpcCalls.length, 0);
  assert.equal(funnel.sourceCalls(), 0, 'Без внешнего согласия источник не определяется');
  assert.equal(funnel.counterCalls.length, 0);
}

{
  const funnel = runFunnel();
  funnel.bridge.grantConsent();
  funnel.state.online = false;
  assert.equal(await funnel.track('page_opened'), false);
  assert.equal(funnel.counterCalls.length, 0, 'Без сети внешние события не отправляются');
  assert.equal(funnel.rpcCalls.length, 0);
}

{
  const funnel = runFunnel();
  funnel.bridge.grantConsent();
  assert.equal(await funnel.track('page_opened'), true);
  assert.equal(await funnel.track('unknown_event'), false, 'Неизвестная цель не уходит никуда');
  assert.equal(funnel.counterCalls.length, 1);
  assert.equal(funnel.rpcCalls.length, 1);
}

// --- G. privacy.html toggle: separate consent and internal opt-out ----------

{
  const storage = memoryStorage();
  const session = memoryStorage();
  const calls = [];
  const context = { localStorage: storage, sessionStorage: session, navigator: { onLine: true }, MINUTA_ANALYTICS_COUNTER_ID: 'test', ym: (...args) => { calls.push(args); } };
  context.window = context;
  runInNewContext(bridgeSource, context);
  const nodes = {
    '#visitorPresenceToggle': fakeNode(), '#visitorPresenceState': fakeNode(),
    '#externalAnalyticsToggle': fakeNode(), '#externalAnalyticsState': fakeNode()
  };
  context.document = { querySelector: selector => nodes[selector] || null };
  runInNewContext(privacyJs, context);
  const bridge = context.MinutaExternalAnalytics;
  const presence = nodes['#visitorPresenceToggle'];
  const presenceState = nodes['#visitorPresenceState'];
  const external = nodes['#externalAnalyticsToggle'];
  const externalState = nodes['#externalAnalyticsState'];

  assert.equal(externalState.textContent, 'Внешняя аналитика отключена в этом браузере.');
  assert.equal(external.textContent, 'Разрешить внешнюю аналитику');
  assert.equal(external.attributes['aria-pressed'], 'false');
  assert.equal(presenceState.textContent, 'Учёт посещений разрешён в этом браузере.');
  assert.equal(presence.textContent, 'Отключить учёт посещений');

  presence.click();
  assert.equal(storage.getItem('minuta-visitor-presence-opt-out-v1'), '1');
  assert.equal(bridge.consentGranted(), false, 'Отказ от внутреннего учёта не даёт согласие на внешнюю аналитику');
  assert.equal(external.textContent, 'Разрешить внешнюю аналитику');
  assert.equal(externalState.textContent, 'Внешняя аналитика отключена в этом браузере.');
  assert.equal(bridge.track('page_opened', { segment: 'direct', flow: 'visit-1' }), false);
  assert.equal(calls.length, 0);
  presence.click();
  assert.equal(storage.getItem('minuta-visitor-presence-opt-out-v1'), null);

  external.click();
  assert.equal(storage.getItem('minuta-external-analytics-consent-v1'), 'granted');
  assert.equal(bridge.consentGranted(), true);
  assert.equal(external.textContent, 'Отозвать согласие');
  assert.equal(external.attributes['aria-pressed'], 'true');
  assert.equal(externalState.textContent, 'Внешняя аналитика разрешена в этом браузере.');
  assert.equal(presenceState.textContent, 'Учёт посещений разрешён в этом браузере.', 'Внешнее согласие не меняет внутренний учёт');
  assert.equal(storage.getItem('minuta-visitor-presence-opt-out-v1'), null);
  assert.equal(bridge.track('page_opened', { segment: 'social', flow: 'visit-2' }), true);
  assert.equal(calls.length, 1);

  external.click();
  assert.equal(storage.getItem('minuta-external-analytics-consent-v1'), null);
  assert.equal(storage.getItem('minuta-external-analytics-sent-v1'), null);
  assert.equal(external.textContent, 'Разрешить внешнюю аналитику');
  assert.equal(external.attributes['aria-pressed'], 'false');
  assert.equal(externalState.textContent, 'Внешняя аналитика отключена в этом браузере.');
  assert.equal(bridge.track('slots_viewed', { segment: 'social', flow: 'visit-2' }), false);
  assert.equal(calls.length, 1);
  assert.equal(presenceState.textContent, 'Учёт посещений разрешён в этом браузере.');
  assert.equal(storage.getItem('minuta-visitor-presence-opt-out-v1'), null);

  external.click();
  assert.equal(bridge.track('page_opened', { segment: 'social', flow: 'visit-2' }), true, 'После повторного согласия список целей чист');
  assert.equal(calls.length, 2);
}

// --- H. Isolated stand: five goals, duplicate, withdraw, reset --------------

{
  const context = { localStorage: memoryStorage(), sessionStorage: memoryStorage(), navigator: { onLine: true } };
  context.window = context;
  runInNewContext(bridgeSource, context);
  const counters = new Map();
  for (const id of ['standConsentState', 'standGrant', 'standWithdraw', 'standReset', 'standControl', 'standSummary', 'standResult']) counters.set(`#${id}`, fakeNode());
  counters.set('#standSegment', { value: 'search' });
  counters.set('#standFlow', { value: 'control-1' });
  const log = {
    _text: '',
    children: [],
    get textContent() { return this._text; },
    set textContent(value) { this._text = value; if (!value) this.children = []; },
    append(child) { this.children.push(child); }
  };
  counters.set('#standCounterLog', log);
  const goalButtons = GOALS.map(goal => fakeNode({ dataset: { standGoal: goal } }));
  context.document = {
    querySelector: selector => counters.get(selector) || null,
    querySelectorAll: selector => selector === '[data-stand-goal]' ? goalButtons : [],
    createElement: tag => ({ tagName: tag.toUpperCase(), textContent: '' })
  };
  runInNewContext(standSource, context);

  const standYm = context.ym;
  assert.equal(typeof standYm, 'function', 'Стенд подставляет локальную имитацию счётчика');
  const seen = [];
  context.ym = (...args) => { seen.push(args); return standYm(...args); };

  const byId = id => counters.get(`#${id}`);
  const logTexts = () => log.children.map(child => child.textContent);
  const bridge = context.MinutaExternalAnalytics;

  assert.equal(byId('standConsentState').textContent, 'Согласие не дано. Внешние события не отправляются.');
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 0.');

  byId('standControl').click();
  assert.equal(seen.length, 0, 'Без согласия контрольный переход не шлёт события');
  assert.equal(byId('standResult').textContent, 'Отправлено 0 из 6 вызовов контрольного перехода, повтор booking_created подавлен.');
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 0.');

  byId('standGrant').click();
  assert.equal(byId('standConsentState').textContent, 'Согласие дано. События уходят в имитацию счётчика.');
  assert.equal(bridge.consentGranted(), true);
  byId('standControl').click();
  assert.equal(seen.length, 5, 'Контрольный переход даёт ровно пять вызовов, повтор подавлен');
  assert.equal(byId('standResult').textContent, 'Отправлено 5 из 6 вызовов контрольного перехода, повтор booking_created подавлен.');
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 5.');
  assert.deepEqual(logTexts(), GOALS.map(goal => `${goal} · search`));
  assert.deepEqual(plainCalls(seen), GOALS.map(goal => ({ id: 'test', method: 'reachGoal', goal, params: { segment: 'search' } })), 'Имитация получает только цель и категорию источника');

  byId('standControl').click();
  assert.equal(seen.length, 5, 'Повтор контрольного перехода в том же потоке ничего не добавляет');
  assert.equal(byId('standResult').textContent, 'Отправлено 0 из 6 вызовов контрольного перехода, повтор booking_created подавлен.');
  assert.equal(logTexts().length, 5);

  counters.get('#standFlow').value = 'control-2';
  byId('standControl').click();
  assert.equal(seen.length, 10, 'Новый поток считается отдельно');
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 10.');

  byId('standWithdraw').click();
  assert.equal(byId('standResult').textContent, 'Согласие отозвано, список учтённых целей очищен.');
  assert.equal(byId('standConsentState').textContent, 'Согласие не дано. Внешние события не отправляются.');
  assert.equal(context.localStorage.getItem('minuta-external-analytics-consent-v1'), null);
  assert.equal(context.localStorage.getItem('minuta-external-analytics-sent-v1'), null);
  byId('standControl').click();
  assert.equal(seen.length, 10, 'После отзыва новые события не уходят');
  assert.equal(byId('standResult').textContent, 'Отправлено 0 из 6 вызовов контрольного перехода, повтор booking_created подавлен.');

  byId('standGrant').click();
  counters.get('#standFlow').value = 'control-1';
  byId('standControl').click();
  assert.equal(seen.length, 15, 'После нового согласия тот же поток снова принимается один раз');
  assert.equal(byId('standResult').textContent, 'Отправлено 5 из 6 вызовов контрольного перехода, повтор booking_created подавлен.');

  byId('standReset').click();
  seen.length = 0;
  assert.equal(byId('standResult').textContent, 'Стенд сброшен: согласие, дедупликация и журнал пусты.');
  assert.equal(byId('standConsentState').textContent, 'Согласие не дано. Внешние события не отправляются.');
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 0.');
  assert.equal(logTexts().length, 0);
  assert.equal(bridge.consentGranted(), false);

  byId('standGrant').click();
  goalButtons[1].click();
  assert.equal(byId('standResult').textContent, 'Цель service_selected отправлена.');
  assert.deepEqual(logTexts(), ['service_selected · search']);
  goalButtons[1].click();
  assert.equal(byId('standResult').textContent, 'Цель service_selected не отправлена: нет согласия или это дубль.');
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 1.');
}

console.log('external analytics test: OK');
