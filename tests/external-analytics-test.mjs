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
const transportSource = read('yandex-metrika-client.js');
const iframeBridgeSource = read('metrika-bridge.js');
const iframeBridgeHtml = read('metrika-bridge.html');
const standHtml = read('external-analytics-test.html');
const standSource = read('external-analytics-test.js');

const CONSENT_KEY = 'minuta-yandex-metrika-consent-v1';
const SENT_KEY = 'minuta-yandex-metrika-sent-v1';
const WITHDRAW_KEY = 'minuta-yandex-metrika-withdraw-v1';
const GRANT_SESSION_KEY = 'minuta-yandex-metrika-grant-session-v1';
const BLOCK_SESSION_KEY = 'minuta-yandex-metrika-block-session-v1';
const LEGACY_CONSENT_KEY = 'minuta-external-analytics-consent-v1';
const TAB_BLOCK_MARKER = '[minuta-yandex-metrika-blocked]';
const GRANT_TAB_MARKER = '[minuta-yandex-metrika-granted]';
const CHANNEL = 'minuta-yandex-metrika-bridge-v1';
const COUNTER = 115828368;
const GOALS = ['page_opened', 'service_selected', 'slots_viewed', 'details_started', 'booking_created'];

const flush = async (ms = 0) => {
  await new Promise(resolve => setTimeout(resolve, ms));
  await Promise.resolve();
};

// --- 1. Static contract ---
assert.match(index, /frame-src 'self' https:\/\/oauth\.telegram\.org;/, 'index.html CSP must allow same-origin sandbox iframe');
assert.match(index, /<script src="external-analytics\.js\?v=815" defer><\/script><script src="app\.js\?v=4" defer><\/script>/, 'index.html loads external-analytics?v=814 before app.js?v=4');
assert.match(index, /<script src="yandex-metrika-client\.js\?v=2" defer><\/script><script src="external-analytics\.js\?v=815" defer><\/script>/, 'transport loads before consent module');
assert.match(privacyHtml, /<script src="yandex-metrika-client\.js\?v=2" defer><\/script><script src="external-analytics\.js\?v=815" defer><\/script><script src="privacy\.js\?v=814" defer><\/script>/, 'privacy.html loads transport, consent module and privacy.js');
assert.doesNotMatch(privacyHtml, /(?<![а-яё])мост(?![а-яё])/iu, 'user-facing privacy text must not use technical term "мост"');
assert.match(privacyHtml, /Яндекс\.Метрика/u);
assert.match(privacyHtml, /IP-адрес/u);
assert.match(privacyHtml, /в этой вкладке/u);
assert.match(privacyHtml, /Повтор/u);
assert.doesNotMatch(privacyJs, /мост/iu);
assert.match(worker, /CACHE = `\$\{CACHE_PREFIX\}v9`/);
assert.match(worker, /CACHE_READY = '\.\/\.precache-ready-v9'/);
assert.match(worker, /'\.\/yandex-metrika-client\.js\?v=2',[\s\S]*?'\.\/external-analytics\.js\?v=815'/);
assert.match(worker, /'\.\/privacy\.js\?v=814'/);
assert.match(worker, /url\.pathname === '\/metrika-bridge\.html' \|\| url\.pathname === '\/metrika-bridge\.js'/);
assert.ok(!worker.includes("'./metrika-bridge.html'"), 'bridge HTML must not be precached');
assert.match(workflow, /node tests\/external-analytics-test\.mjs/);
assert.match(workflow, /node --check yandex-metrika-client\.js/);
assert.match(workflow, /node --check metrika-bridge\.js/);
assert.match(app, /bridge\.track\(eventName, \{ segment: detectVisitorSource\(\)\.kind, flow: visitorSessionId\(\) \}\)/);

const networkFree = { 'external-analytics.js': bridgeSource, 'privacy.js': privacyJs, 'external-analytics-test.js': standSource };
for (const [name, src] of Object.entries(networkFree)) {
  assert.doesNotMatch(src, /https?:\/\//i, `${name} must not contain URLs`);
  assert.doesNotMatch(src, /\b(fetch|XMLHttpRequest|sendBeacon)\b/u, `${name} must not use network APIs`);
}
assert.doesNotMatch(bridgeSource, /mc\.yandex|tag\.js|allow-same-origin/u);
assert.doesNotMatch(bridgeSource, new RegExp(LEGACY_CONSENT_KEY, 'u'), 'legacy external analytics key is never used');
assert.doesNotMatch(transportSource, /mc\.yandex|tag\.js|allow-same-origin/u);
assert.doesNotMatch(transportSource, /\b(fetch|XMLHttpRequest|sendBeacon)\b/u);
assert.match(transportSource, /iframe\.setAttribute\('sandbox', 'allow-scripts'\)/);
assert.doesNotMatch(iframeBridgeHtml, /tag\.js/u);
assert.match(iframeBridgeHtml, /name="referrer" content="no-referrer"/u);
assert.match(iframeBridgeHtml, /default-src 'none'/u);
assert.doesNotMatch(iframeBridgeSource, /parent\.document|parent\.location/u);
assert.match(iframeBridgeSource, /disableYtm: true/u);
assert.match(iframeBridgeSource, /defer: true/u);
assert.match(iframeBridgeSource, /event\.origin !== expectedOrigin/u);
assert.match(iframeBridgeSource, /https:\/\/mc\.yandex\.com\/metrika\/tag\.js/u);

assert.match(standHtml, /<script src="external-analytics\.js\?v=815" defer><\/script><script src="external-analytics-test\.js\?v=814" defer><\/script>/);
for (const match of standHtml.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const target = match[1];
  if (/^(?:https?:|#|data:)/.test(target)) continue;
  const asset = target.split('#')[0].split('?')[0];
  if (asset) assert.ok(existsSync(join(root, asset)), `stand references missing ${asset}`);
}

// --- 2. VM harness helpers ---
function makeStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  const flags = { failGet: false, failSet: false, failRemove: null };
  const api = {
    get length() { return map.size; },
    key(index) { return Array.from(map.keys())[index] ?? null; },
    getItem(key) { if (flags.failGet) throw new Error('get denied'); return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { if (flags.failSet) throw new Error('set denied'); map.set(String(key), String(value)); },
    removeItem(key) {
      const fail = typeof flags.failRemove === 'function' ? flags.failRemove(key) : Boolean(flags.failRemove);
      if (fail) throw new Error('remove denied');
      map.delete(key);
    },
  };
  return { api, flags, map };
}

function makeLocks() {
  const chains = new Map();
  return {
    request(name, options, callback) {
      const fn = typeof options === 'function' ? options : callback;
      const prev = chains.get(name) || Promise.resolve();
      const run = prev.then(() => fn());
      chains.set(name, run.catch(() => {}));
      return run;
    },
  };
}

function makeBusUnused() {
  const instances = new Set();
  class FakeBroadcastChannel {
    constructor(name) { this.name = name; this.onmessage = null; this.closed = false; instances.add(this); }
    postMessage(data) {
      const copy = structuredClone(data);
      for (const other of Array.from(instances)) {
        if (other === this || other.closed || other.name !== this.name) continue;
        queueMicrotask(() => {
          if (!other.closed && typeof other.onmessage === 'function') other.onmessage({ data: structuredClone(copy) });
        });
      }
    }
    close() { this.closed = true; instances.delete(this); }
  }
  return FakeBroadcastChannel;
}

function makeFakeMessageChannel(channels) {
  return class FakeMessageChannel {
    constructor() {
      const makePort = () => ({
        posts: [], received: [], onmessage: null, closed: false, started: false, other: null,
        start() { this.started = true; },
        postMessage(data) {
          this.posts.push(structuredClone(data));
          const target = this.other;
          if (this.closed || !target || target.closed) return;
          const copy = structuredClone(data);
          queueMicrotask(() => {
            if (this.closed || target.closed || typeof target.onmessage !== 'function') return;
            target.received.push(copy);
            target.onmessage({ data: structuredClone(copy) });
          });
        },
        close() { this.closed = true; this.onmessage = null; },
      });
      const port1 = makePort();
      const port2 = makePort();
      port1.other = port2;
      port2.other = port1;
      this.port1 = port1;
      this.port2 = port2;
      channels.push({ port1, port2 });
    }
  };
}

function makeBrowser({ localStore = makeStore(), sessionStore = makeStore(), bus, locks = makeLocks(), withLocks = true, name = '', withDom = true, channels = [] } = {}) {
  const listeners = new Map();
  const iframes = [];
  const BroadcastChannel = bus ? makeBusOrShared(bus) : undefined;

  function makeBusOrShared(busInstance) {
    // A BroadcastChannel constructor per browser window bound to shared bus registry.
    if (typeof busInstance === 'function') return busInstance;
    return undefined;
  }

  const win = {
    name,
    localStorage: localStore.api,
    sessionStorage: sessionStore.api,
    navigator: withLocks ? { onLine: true, locks: locks && locks.request ? locks : undefined } : { onLine: true },
    BroadcastChannel,
    MessageChannel: makeFakeMessageChannel(channels),
    crypto: globalThis.crypto,
    URL,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(item => item !== fn));
    },
    dispatchWindow(type, event) {
      for (const fn of (listeners.get(type) || []).slice()) fn(event);
    },
  };
  win.window = win;
  win.globalThis = win;

  if (withDom) {
    const body = {
      children: [],
      appendChild(el) { el.parentNode = body; body.children.push(el); return el; },
      removeChild(el) { const i = body.children.indexOf(el); if (i >= 0) body.children.splice(i, 1); el.parentNode = null; },
    };
    win.document = {
      cookie: '',
      body,
      documentElement: body,
      createElement(tag) {
        assert.equal(tag, 'iframe');
        const attrs = new Map();
        const elListeners = {};
        const iframe = {
          style: {}, src: '', referrerPolicy: '', tabIndex: 0, title: '', parentNode: null,
          contentWindow: {
            posts: [],
            postMessage(data, targetOrigin, transfer) { this.posts.push({ data, targetOrigin, transfer: transfer || [] }); },
          },
          setAttribute(k, v) { attrs.set(k, String(v)); },
          getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
          addEventListener(type, fn) { (elListeners[type] ||= []).push(fn); },
          dispatch(type) { for (const fn of elListeners[type] || []) fn({}); },
          remove() {
            const i = body.children.indexOf(iframe);
            if (i >= 0) body.children.splice(i, 1);
            iframe.parentNode = null;
          },
        };
        iframes.push(iframe);
        return iframe;
      },
      querySelectorAll() {
        return body.children.filter(el => el.getAttribute && el.getAttribute('data-yandex-metrika-bridge') === '1');
      },
    };
  }
  return { win, localStore, sessionStore, locks, iframes, channels };
}

function loadScript(browser, source) {
  runInNewContext(source, browser.win);
  return browser.win;
}

function makeSharedEnv() {
  const busChannels = new Set();
  const BroadcastChannelImpl = (() => {
    class BC {
      constructor(name) { this.name = name; this.onmessage = null; this.closed = false; busChannels.add(this); }
      postMessage(data) {
        const copy = structuredClone(data);
        for (const other of Array.from(busChannels)) {
          if (other === this || other.closed || other.name !== this.name) continue;
          queueMicrotask(() => { if (!other.closed && typeof other.onmessage === 'function') other.onmessage({ data: structuredClone(copy) }); });
        }
      }
      close() { this.closed = true; busChannels.delete(this); }
    }
    return BC;
  })();
  const sharedLocal = makeStore();
  const sharedLocks = makeLocks();
  return {
    BroadcastChannelImpl,
    makeTab(options = {}) {
      const b = makeBrowser({
        localStore: options.localStore || sharedLocal,
        sessionStore: options.sessionStore || makeStore(),
        withLocks: options.withLocks !== undefined ? options.withLocks : true,
        locks: options.locks || sharedLocks,
        name: options.name || '',
        withDom: options.withDom !== undefined ? options.withDom : true,
      });
      b.win.BroadcastChannel = BroadcastChannelImpl;
      b.sharedLocal = sharedLocal;
      b.sharedLocks = sharedLocks;
      return b;
    },
  };
}

// --- 3. Consent boundary: session + tab, no cross-tab grant, legacy key ignored ---
{
  const env = makeSharedEnv();
  const a = env.makeTab();
  const stubSentA = [];
  let gateA = () => false;
  a.win.MinutaYandexMetrikaTransport = { setGate(fn) { gateA = fn; }, sync() {}, sendGoal(g, s) { if (!gateA()) return false; stubSentA.push({ g, s }); return true; } };
  loadScript(a, bridgeSource);
  const bridgeA = a.win.MinutaExternalAnalytics;
  assert.equal(bridgeA.consentState(), 'denied');
  assert.equal(bridgeA.consentGranted(), false);

  // Legacy generic external analytics consent never grants Metrika.
  a.localStore.map.set(LEGACY_CONSENT_KEY, 'granted');
  assert.equal(bridgeA.consentState(), 'denied', 'legacy external analytics key must not grant Metrika');
  a.localStore.map.delete(LEGACY_CONSENT_KEY);

  // Even a stale localStorage 'granted' without session/tab witness never starts.
  a.localStore.map.set(CONSENT_KEY, 'granted');
  assert.equal(bridgeA.consentState(), 'denied', 'localStorage granted without session/tab witness must not grant');
  a.localStore.map.delete(CONSENT_KEY);

  assert.equal(bridgeA.grantConsent(), true);
  assert.equal(bridgeA.consentState(), 'granted');
  assert.equal(a.win.name.startsWith(GRANT_TAB_MARKER), true);
  assert.equal(gateA(), true, 'transport gate open after grant');

  // Tab B on the same browser profile is NOT granted by tab A's grant (neither by storage nor BroadcastChannel 'changed').
  const bTab = env.makeTab();
  bTab.win.MinutaYandexMetrikaTransport = { setGate() {}, sync() {}, sendGoal() { throw new Error('tab B must never send'); } };
  loadScript(bTab, bridgeSource);
  await flush();
  assert.equal(bTab.win.MinutaExternalAnalytics.consentState(), 'denied', 'second tab must not inherit grant');
  assert.equal(await bTab.win.MinutaExternalAnalytics.track('page_opened'), false);

  // Same-tab reload keeps session witness + window.name -> granted; browser restart (fresh sessionStorage, empty name) -> denied.
  const reloadedSession = a.sessionStore;
  const reloadA = env.makeTab({ sessionStore: reloadedSession, name: a.win.name });
  loadScript(reloadA, bridgeSource);
  assert.equal(reloadA.win.MinutaExternalAnalytics.consentState(), 'granted', 'same-tab reload preserves consent');

  const restarted = env.makeTab();
  loadScript(restarted, bridgeSource);
  assert.equal(restarted.win.MinutaExternalAnalytics.consentState(), 'denied', 'browser restart drops session witness and window.name');

  // Clean withdraw in tab A removes consent everywhere and stops tab B even if tab B had explicitly granted itself earlier.
  assert.equal(bTab.win.MinutaExternalAnalytics.grantConsent(), true);
  assert.equal(bTab.win.MinutaExternalAnalytics.consentState(), 'granted');
  assert.equal(bridgeA.withdrawConsent(), true);
  await flush();
  assert.equal(bridgeA.consentState(), 'denied');
  assert.equal(bTab.win.MinutaExternalAnalytics.consentState(), 'denied', 'cross-tab withdraw revokes other tab');
  assert.equal(a.localStore.map.get(SENT_KEY) ?? null, null);
}

// --- 4. Storage failure on withdraw: never false success, survives restart, explicit retry ---
{
  // 4a. removeItem throws while setItem works: WITHDRAW_KEY='revoking' stays durable.
  const env = makeSharedEnv();
  const tab = env.makeTab();
  loadScript(tab, bridgeSource);
  const bridge = tab.win.MinutaExternalAnalytics;
  assert.equal(bridge.grantConsent(), true);
  tab.localStore.flags.failRemove = key => key === CONSENT_KEY || key === SENT_KEY || key === WITHDRAW_KEY;
  assert.equal(bridge.withdrawConsent(), false, 'withdraw must return false when removeItem fails');
  assert.notEqual(bridge.consentState(), 'granted');
  assert.equal(bridge.consentState(), 'uncertain');

  // Simulate full browser restart: shared localStorage still holds old CONSENT_KEY='granted' plus WITHDRAW_KEY='revoking'.
  const afterRestart = env.makeTab({ sessionStore: makeStore(), name: '' });
  loadScript(afterRestart, bridgeSource);
  assert.equal(afterRestart.localStore.map.get(CONSENT_KEY), 'granted', 'precondition: old granted row remained');
  assert.equal(afterRestart.win.MinutaExternalAnalytics.consentState(), 'uncertain', 'durable revoking marker blocks revival after restart');
  assert.equal(afterRestart.win.MinutaExternalAnalytics.grantConsent(), false, 'grant is refused while withdrawal is uncertain');
  assert.equal(await afterRestart.win.MinutaExternalAnalytics.track('page_opened'), false);

  // Recovery + retry clears everything and returns true.
  afterRestart.localStore.flags.failRemove = null;
  assert.equal(afterRestart.win.MinutaExternalAnalytics.withdrawConsent(), true, 'retry after storage recovery succeeds');
  assert.equal(afterRestart.win.MinutaExternalAnalytics.consentState(), 'denied');
  assert.equal(afterRestart.localStore.map.get(CONSENT_KEY) ?? null, null);
  assert.equal(afterRestart.localStore.map.get(WITHDRAW_KEY) ?? null, null);

  // 4b. Both setItem and removeItem fail: sessionStorage block and window.name block survive same-tab reload, and cross-tab failure blocks sibling.
  const tab2 = env.makeTab();
  loadScript(tab2, bridgeSource);
  assert.equal(tab2.win.MinutaExternalAnalytics.grantConsent(), true);
  tab2.localStore.flags.failSet = true;
  tab2.localStore.flags.failRemove = true;
  assert.equal(tab2.win.MinutaExternalAnalytics.withdrawConsent(), false);
  assert.equal(tab2.win.name.startsWith(TAB_BLOCK_MARKER), true, 'window.name block marker set when storage writes fail');

  // New tab created during broken storage also gets blocked (broadcast fallback persisted durable or session/tab).
  const sibling = env.makeTab();
  loadScript(sibling, bridgeSource);
  assert.notEqual(sibling.win.MinutaExternalAnalytics.consentState(), 'granted');

  tab2.localStore.flags.failSet = true;
  tab2.localStore.flags.failRemove = true;
  const sameTabReload = env.makeTab({ sessionStore: tab2.sessionStore, name: tab2.win.name });
  loadScript(sameTabReload, bridgeSource);
  assert.notEqual(sameTabReload.win.MinutaExternalAnalytics.consentState(), 'granted', 'same-tab reload stays blocked without storage');
  assert.equal(sameTabReload.win.MinutaExternalAnalytics.withdrawConsent(), false);
  tab2.localStore.flags.failSet = false;
  tab2.localStore.flags.failRemove = false;
  assert.equal(sameTabReload.win.MinutaExternalAnalytics.withdrawConsent(), true);
  assert.equal(sameTabReload.win.MinutaExternalAnalytics.consentState(), 'denied');

  // 4c. cleanup_failed state when SENT_KEY removal fails and withdraw key already cleared.
  const t3 = env.makeTab({ localStore: makeStore(), sessionStore: makeStore() });
  loadScript(t3, bridgeSource);
  assert.equal(t3.win.MinutaExternalAnalytics.grantConsent(), true);
  t3.localStore.flags.failRemove = key => key === SENT_KEY || key === CONSENT_KEY || key === WITHDRAW_KEY;
  assert.equal(t3.win.MinutaExternalAnalytics.withdrawConsent(), false);
  assert.notEqual(t3.win.MinutaExternalAnalytics.consentState(), 'granted');
}

// --- 5. Web Locks requirement, race dedup across tabs, corrupt storage & offline ---
{
  const env = makeSharedEnv();
  // Without navigator.locks track must refuse rather than risk a cross-tab duplicate.
  const noLocks = env.makeTab({ withLocks: false });
  const sentNoLocks = [];
  noLocks.win.MinutaYandexMetrikaTransport = { setGate() {}, sync() {}, sendGoal(g, s) { sentNoLocks.push({ g, s }); return true; } };
  loadScript(noLocks, bridgeSource);
  assert.equal(noLocks.win.MinutaExternalAnalytics.grantConsent(), true);
  assert.equal(await noLocks.win.MinutaExternalAnalytics.track('page_opened'), false);
  assert.equal(sentNoLocks.length, 0);
  assert.equal(noLocks.localStore.map.get(SENT_KEY) ?? null, null, 'no reservation written without Web Locks');

  // Two granted tabs race the same goal for the same flow -> exactly one delivery.
  const sharedTransportSent = [];
  const tA = env.makeTab();
  const tB = env.makeTab({ sessionStore: makeStore(), name: '' });
  for (const t of [tA, tB]) {
    t.win.MinutaYandexMetrikaTransport = { setGate() {}, sync() {}, sendGoal(g, s) { sharedTransportSent.push({ g, s }); return true; } };
    loadScript(t, bridgeSource);
    assert.equal(t.win.MinutaExternalAnalytics.grantConsent(), true);
  }
  const results = await Promise.all([
    tA.win.MinutaExternalAnalytics.track('service_selected', { flow: 'race-flow', segment: 'search' }),
    tB.win.MinutaExternalAnalytics.track('service_selected', { flow: 'race-flow', segment: 'search' }),
  ]);
  assert.deepEqual(results.filter(Boolean).length, 1, 'exactly one racer wins the Web Lock reservation');
  assert.equal(sharedTransportSent.length, 1);
  assert.deepEqual(sharedTransportSent[0], { g: 'service_selected', s: 'search' });

  // Different goal in same flow and same goal in a new flow are separate keys.
  assert.equal(await tA.win.MinutaExternalAnalytics.track('slots_viewed', { flow: 'race-flow' }), true);
  assert.equal(await tA.win.MinutaExternalAnalytics.track('service_selected', { flow: 'race-flow-2' }), true);
  assert.equal(await tA.win.MinutaExternalAnalytics.track('slots_viewed', { flow: 'race-flow' }), false, 'same flow duplicate suppressed');
  assert.equal(await tA.win.MinutaExternalAnalytics.track('unknown_goal', { flow: 'race-flow' }), false);
  assert.ok(sharedTransportSent.every(item => Object.keys(item).length === 2 && item.s !== 'race-flow'), 'flow id and invalid values never leak into transport payload');
}

// Check goal segment normalization separately with valid flow characters.
{
  const env = makeSharedEnv();
  const t = env.makeTab();
  const sent = [];
  t.win.MinutaYandexMetrikaTransport = { setGate() {}, sync() {}, sendGoal(g, s) { sent.push({ g, s }); return true; } };
  loadScript(t, bridgeSource);
  t.win.MinutaExternalAnalytics.grantConsent();
  assert.equal(await t.win.MinutaExternalAnalytics.track('details_started', { flow: 'clean-flow-1', segment: 'https://evil.test/phone=7900' }), true);
  assert.deepEqual(sent[0], { g: 'details_started', s: 'direct' }, 'unknown segment collapses to direct');

  // Corrupt SENT_KEY -> refuse without overwriting; offline -> refuse.
  t.localStore.map.set(SENT_KEY, '{broken');
  assert.equal(await t.win.MinutaExternalAnalytics.track('slots_viewed', { flow: 'clean-flow-2' }), false);
  assert.equal(t.localStore.map.get(SENT_KEY), '{broken');
  t.localStore.map.delete(SENT_KEY);
  t.win.navigator.onLine = false;
  assert.equal(await t.win.MinutaExternalAnalytics.track('slots_viewed', { flow: 'clean-flow-2' }), false);
  assert.equal(t.localStore.map.get(SENT_KEY) ?? null, null);
}

// --- 6. Real Pages transport (yandex-metrika-client.js) + external-analytics.js integration ---
{
  const env = makeSharedEnv();
  const b = env.makeTab();
  loadScript(b, transportSource);
  loadScript(b, bridgeSource);
  const bridge = b.win.MinutaExternalAnalytics;
  const transport = b.win.MinutaYandexMetrikaTransport;
  assert.equal(transport.status().mounted, false, 'no iframe before consent');

  bridge.grantConsent();
  assert.equal(b.iframes.length, 1);
  const iframe = b.iframes[0];
  assert.equal(iframe.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(iframe.getAttribute('sandbox').includes('allow-same-origin'), false);
  assert.equal(iframe.referrerPolicy, 'no-referrer');
  assert.equal(iframe.src, '/metrika-bridge.html');

  // Wrong origin/source bridge-hello does not transfer port.
  b.win.dispatchWindow('message', { source: { fake: true }, origin: 'null', data: { channel: CHANNEL, type: 'bridge-hello' } });
  b.win.dispatchWindow('message', { source: iframe.contentWindow, origin: 'https://primetime-booking.github.io', data: { channel: CHANNEL, type: 'bridge-hello' } });
  assert.equal(iframe.contentWindow.posts.length, 0);

  b.win.dispatchWindow('message', { source: iframe.contentWindow, origin: 'null', data: { channel: CHANNEL, type: 'bridge-hello' } });
  assert.equal(iframe.contentWindow.posts.length, 1, 'port2 transferred exactly once');
  const initMsg = iframe.contentWindow.posts[0];
  assert.equal(initMsg.data.channel, CHANNEL);
  assert.equal(initMsg.data.type, 'init');
  assert.equal(initMsg.data.counterId, COUNTER);
  assert.equal(Object.keys(initMsg.data).sort().join(','), 'channel,counterId,type');
  assert.equal(initMsg.transfer.length, 1);

  // Send a goal while tag is still loading: stays in parent queue (not posted to port yet).
  const pendingTrack = bridge.track('page_opened', { flow: 'integration-flow', segment: 'social' });
  await flush();
  const port1 = b.channels[0].port1;
  const port2 = b.channels[0].port2;
  assert.equal(port1.posts.length, 0, 'goal queued in parent until bridge-ready');
  assert.equal(transport.status().pending, 1);
  assert.equal((b.localStore.map.get(SENT_KEY) || '').includes('page_opened|integration-flow'), false, 'SENT_KEY not written before ack');

  // Bridge signals bridge-ready on the port -> parent flushes queued goal over port with exact schema.
  port2.postMessage({ channel: CHANNEL, type: 'bridge-ready' });
  await flush();
  assert.equal(port1.posts.length, 1);
  assert.deepEqual(Object.keys(port1.posts[0]).sort(), ['attemptId', 'channel', 'goal', 'segment', 'type']);
  assert.equal(port1.posts[0].channel, CHANNEL);
  assert.equal(port1.posts[0].type, 'goal');
  assert.equal(port1.posts[0].goal, 'page_opened');
  assert.equal(port1.posts[0].segment, 'social');
  assert.match(port1.posts[0].attemptId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal((b.localStore.map.get(SENT_KEY) || '').includes('page_opened|integration-flow'), false, 'SENT_KEY still unwritten after post without ack');

  port2.postMessage({ channel: CHANNEL, type: 'goal-sent', goal: 'page_opened', segment: 'social', attemptId: 'wrong-attempt-9999' });
  port2.postMessage({ channel: CHANNEL, type: 'goal-sent', goal: 'page_opened', segment: 'social', attemptId: port1.posts[0].attemptId, extra: 1 });
  await flush();
  assert.equal((b.localStore.map.get(SENT_KEY) || '').includes('page_opened|integration-flow'), false);
  port2.postMessage({ channel: CHANNEL, type: 'goal-sent', goal: 'page_opened', segment: 'social', attemptId: port1.posts[0].attemptId });
  assert.equal(await pendingTrack, true);
  assert.ok(JSON.parse(b.localStore.map.get(SENT_KEY)).includes('page_opened|integration-flow'));

  // Malformed port messages from bridge are ignored by parent.
  port2.postMessage({ channel: CHANNEL, type: 'bridge-unavailable', extra: true });
  assert.equal(transport.status().mounted, true, 'extra-key bridge-unavailable ignored');

  // Uncertain delivery: bridge-unavailable resolves track(false) and never writes SENT_KEY.
  const uncertainP = bridge.track('details_started', { flow: 'integration-unc-1', segment: 'direct' });
  await flush();
  assert.equal(port1.posts.length, 2);
  assert.equal((b.localStore.map.get(SENT_KEY) || '').includes('details_started|integration-unc-1'), false);
  port2.postMessage({ channel: CHANNEL, type: 'bridge-unavailable' });
  assert.equal(await uncertainP, false, 'uncertain delivery resolves false');
  assert.equal((b.localStore.map.get(SENT_KEY) || '').includes('details_started|integration-unc-1'), false, 'uncertain delivery never persisted');
  assert.equal(transport.status().mounted, false);
  assert.equal(bridge.withdrawConsent(), true);
  assert.equal(port1.closed, true);
  const postsAfterWithdraw = port1.posts.length;
  assert.equal(await bridge.track('booking_created', { flow: 'integration-flow-2' }), false);
  port2.postMessage({ channel: CHANNEL, type: 'bridge-ready' });
  await flush();
  assert.equal(port1.posts.length, postsAfterWithdraw, 'late messages on closed old port never reach bridge');
  assert.equal(b.iframes.length, 1);

  // Bridge unavailable triggers cooldown and removes iframe without breaking page script.
  const b2 = env.makeTab({ sessionStore: makeStore() });
  loadScript(b2, transportSource);
  loadScript(b2, bridgeSource);
  b2.win.MinutaExternalAnalytics.grantConsent();
  const iframe2 = b2.iframes[0];
  assert.ok(iframe2);
  // Grab port2 from init transfer or simulate timeout path via window bridge-hello:
  b2.win.dispatchWindow('message', { source: iframe2.contentWindow, origin: 'null', data: { channel: CHANNEL, type: 'bridge-hello' } });
  const pair2Port2 = b2.channels[b2.channels.length - 1].port2;
  pair2Port2.postMessage({ channel: CHANNEL, type: 'bridge-unavailable' });
  await flush();
  assert.equal(b2.win.MinutaYandexMetrikaTransport.status().mounted, false);
  b2.win.MinutaYandexMetrikaTransport.sync();
  assert.equal(b2.win.MinutaYandexMetrikaTransport.status().mounted, false, 'cooldown prevents immediate remount loop when tag fails');

  assert.equal(typeof window, 'undefined', 'test runner window untouched');
}

// --- 7. Bridge script metrika-bridge.js unit tests (origin gate, CDN fallback, schema, SAFE_INIT) ---
{
  function runBridgeScript({ href = 'https://primetime-booking.github.io/metrika-bridge.html', topLevel = false } = {}) {
    const winListeners = new Map();
    const parentMessages = [];
    const appendedScripts = [];
    const removedScripts = [];
    const timeouts = [];
    const fakeParent = topLevel ? null : { postMessage(data, origin) { parentMessages.push({ data: structuredClone(data), origin }); } };
    const port = {
      posts: [], onmessage: null, closed: false,
      start() {},
      postMessage(data) { this.posts.push(structuredClone(data)); },
      close() { this.closed = true; },
    };
    const head = {
      appendChild(el) { appendedScripts.push(el); el.parentNode = head; },
      removeChild(el) { removedScripts.push(el); el.parentNode = null; },
    };
    const document = {
      head, documentElement: head,
      createElement() { return { setAttribute() {}, parentNode: null }; },
    };
    const win = {
      location: { href, origin: new URL(href).origin, search: new URL(href).search, hash: '', pathname: '/metrika-bridge.html' },
      parent: topLevel ? null : fakeParent,
      history: { replaceState(_s, _t, url) { const next = new URL(url, win.location.href); win.location.href = next.href; win.location.pathname = next.pathname; win.location.search = next.search; win.location.hash = next.hash; win.location.origin = next.origin; } },
      addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); },
      removeEventListener(type, fn) { winListeners.set(type, (winListeners.get(type) || []).filter(f => f !== fn)); },
    };
    if (topLevel) win.parent = win;
    runInNewContext(iframeBridgeSource, {
      window: win, document, setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; }, clearTimeout() {},
      URL, Array, Object,
    });
    return { win, winListeners, parentMessages, appendedScripts, removedScripts, port, timeouts };
  }

  // Top-level visit never loads tag.
  const top = runBridgeScript({ topLevel: true });
  assert.equal(top.winListeners.size, 0);
  assert.equal(top.appendedScripts.length, 0);

  const s = runBridgeScript();
  assert.equal(s.parentMessages.length, 1);
  assert.deepEqual(s.parentMessages[0], { data: { channel: CHANNEL, type: 'bridge-hello' }, origin: '*' });

  const emit = (ev) => { for (const fn of (s.winListeners.get('message') || []).slice()) fn(ev); };
  const goodMsg = (extra = {}) => ({ channel: CHANNEL, type: 'init', counterId: COUNTER, ...extra });
  const expectedOrigin = 'https://primetime-booking.github.io';

  // Foreign origins (including real foreign parent origin in browser test) must not start tag even with real window.parent source.
  for (const origin of ['https://evil.example', 'https://sub.primetime-booking.github.io', 'https://primetime-booking.github.io:8443', '', 'null', undefined]) {
    emit({ source: s.win.parent, origin, data: goodMsg(), ports: [s.port] });
  }
  emit({ source: { other: true }, origin: expectedOrigin, data: goodMsg(), ports: [s.port] });
  emit({ source: s.win.parent, origin: expectedOrigin, data: goodMsg({ counterId: 999 }), ports: [s.port] });
  emit({ source: s.win.parent, origin: expectedOrigin, data: goodMsg({ extra: 1 }), ports: [s.port] });
  assert.equal(s.appendedScripts.length, 0);

  emit({ source: s.win.parent, origin: expectedOrigin, data: goodMsg(), ports: [s.port] });
  assert.equal(s.appendedScripts.length, 1);
  assert.equal(s.appendedScripts[0].src, 'https://mc.yandex.ru/metrika/tag.js');
  assert.equal(s.appendedScripts[0].referrerPolicy, 'no-referrer');

  const sendPort = data => s.port.onmessage({ data });
  sendPort({ channel: CHANNEL, type: 'goal', goal: 'page_opened', segment: 'qr' });
  sendPort({ channel: CHANNEL, type: 'goal', goal: 'page_opened', segment: 'qr' }); // duplicate while queued
  sendPort({ channel: CHANNEL, type: 'goal', goal: 'page_opened', segment: 'qr', phone: '7900' });
  sendPort({ channel: CHANNEL, type: 'goal', goal: 'unknown', segment: 'qr' });

  const ymCalls = [];
  const rawYmArgs = [];
  s.win.ym = (...args) => { rawYmArgs.push(args); ymCalls.push(args.map(a => typeof a === 'function' ? a : structuredClone(a))); };
  s.appendedScripts[0].onload();
  const inits = ymCalls.filter(c => c[1] === 'init');
  assert.equal(inits.length, 1);
  assert.equal(inits[0][0], COUNTER);
  assert.equal(inits[0][2].disableYtm, true);
  assert.equal(inits[0][2].defer, true);
  for (const flag of ['webvisor', 'clickmap', 'trackLinks', 'accurateTrackBounce', 'ecommerce', 'trackHash', 'childIframe', 'sendTitle']) assert.equal(inits[0][2][flag], false);
  assert.deepEqual(ymCalls.filter(c => c[1] === 'hit'), [[COUNTER, 'hit', 'https://primetime-booking.github.io/metrika-bridge.html']]);
  assert.ok(ymCalls.findIndex(c => c[1] === 'init') < ymCalls.findIndex(c => c[1] === 'hit') && ymCalls.findIndex(c => c[1] === 'hit') < ymCalls.findIndex(c => c[1] === 'reachGoal'));
  assert.deepEqual(ymCalls.filter(c => c[1] === 'reachGoal'), [[COUNTER, 'reachGoal', 'page_opened', { segment: 'qr' }]]);

  const rawBefore = rawYmArgs.length;
  for (const badAttempt of ['short', 'bad id with spaces 123', 'x'.repeat(65), 123456789]) {
    sendPort({ channel: CHANNEL, type: 'goal', goal: 'slots_viewed', segment: 'qr', attemptId: badAttempt });
  }
  assert.equal(rawYmArgs.length, rawBefore, 'malformed attemptId rejected on Pages bridge too');

  const sentBefore = s.port.posts.filter(p => p.type === 'goal-sent').length;
  sendPort({ channel: CHANNEL, type: 'goal', goal: 'slots_viewed', segment: 'qr', attemptId: 'pages-attempt-0001' });
  const reachCall = rawYmArgs[rawYmArgs.length - 1];
  assert.equal(reachCall.length, 5);
  assert.equal(typeof reachCall[4], 'function');
  assert.equal(s.port.posts.filter(p => p.type === 'goal-sent').length, sentBefore);
  reachCall[4]();
  reachCall[4]();
  const sentPosts = s.port.posts.filter(p => p.type === 'goal-sent');
  assert.equal(sentPosts.length, sentBefore + 1);
  assert.deepEqual(Object.keys(sentPosts[0]).sort(), ['attemptId', 'channel', 'goal', 'segment', 'type']);
  assert.equal(sentPosts[0].attemptId, 'pages-attempt-0001');
  assert.equal(sentPosts[0].goal, 'slots_viewed');
  assert.equal(sentPosts[0].segment, 'qr');

  s.win.ym = () => { throw new Error('tag failure'); };
  sendPort({ channel: CHANNEL, type: 'goal', goal: 'slots_viewed', segment: 'qr', attemptId: 'pages-fail-00001' });
  assert.ok(s.port.posts.some(p => p.type === 'goal-failed' && p.attemptId === 'pages-fail-00001'));

  // Official documented fallback mc.yandex.com on error of mc.yandex.ru; failure of both emits bridge-unavailable and closes port.
  const f = runBridgeScript({ href: 'https://primetime-booking.primetime-booking-ru.workers.dev/metrika-bridge.html?foo=bar' });
  assert.equal(f.win.location.href, 'https://primetime-booking.primetime-booking-ru.workers.dev/metrika-bridge.html', 'bridge strips query from its own URL');
  emitOn(f, { source: f.win.parent, origin: 'https://primetime-booking.primetime-booking-ru.workers.dev', data: goodMsg(), ports: [f.port] });
  assert.equal(f.appendedScripts.length, 1, 'correct origin accepted for workers.dev bridge even with stripped query');
  f.appendedScripts[0].onerror();
  assert.equal(f.appendedScripts.length, 2);
  assert.equal(f.appendedScripts[1].src, 'https://mc.yandex.com/metrika/tag.js');
  assert.equal(f.port.closed, false);
  f.appendedScripts[1].onerror();
  assert.equal(f.port.closed, true);
  assert.ok(f.port.posts.some(m => m.type === 'bridge-unavailable'));

  function emitOn(target, ev) { for (const fn of (target.winListeners.get('message') || []).slice()) fn(ev); }
}

// --- 8. privacy.js four-state UI, explicit retry on failure, cross-tab re-render ---
function makePrivacyDom() {
  const makeEl = () => {
    const attrs = new Map();
    const handlers = [];
    return {
      textContent: '', attrs,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(type, fn) { if (type === 'click') handlers.push(fn); },
      async click() { for (const fn of handlers) await fn({}); },
      get _clickCount() { return handlers.length; },
    };
  };
  const els = {
    '#visitorPresenceToggle': makeEl(), '#visitorPresenceState': makeEl(),
    '#externalAnalyticsToggle': makeEl(), '#externalAnalyticsState': makeEl(),
  };
  return { els, document: { querySelector: sel => els[sel] || null } };
}

{
  const localStore = makeStore();
  const b = makeBrowser({ localStore, withDom: false });
  const dom = makePrivacyDom();
  b.win.document = dom.document;
  loadScript(b, bridgeSource);
  runInNewContext(privacyJs, b.win);
  const btn = dom.els['#externalAnalyticsToggle'];
  const state = dom.els['#externalAnalyticsState'];

  assert.equal(btn.textContent, 'Разрешить Яндекс.Метрику');
  assert.equal(btn.getAttribute('data-external-analytics-consent'), 'denied');

  await btn.click();
  assert.equal(btn.textContent, 'Отозвать согласие на Яндекс.Метрику');
  assert.equal(btn.getAttribute('data-external-analytics-consent'), 'granted');

  // Simulate removeItem failure: UI must show incomplete withdrawal + retry, never a false success.
  localStore.flags.failRemove = true;
  await btn.click();
  assert.notEqual(btn.getAttribute('data-external-analytics-consent'), 'denied');
  assert.ok(['uncertain', 'cleanup_failed'].includes(btn.getAttribute('data-external-analytics-consent')));
  assert.ok(['Повторить отзыв', 'Повторить очистку'].includes(btn.textContent));
  assert.ok(state.getAttribute('data-external-analytics-error'));

  // Re-rendered after restart with same localStorage: still retry state.
  const bRestart = makeBrowser({ localStore, withDom: false });
  const domRestart = makePrivacyDom();
  bRestart.win.document = domRestart.document;
  loadScript(bRestart, bridgeSource);
  runInNewContext(privacyJs, bRestart.win);
  assert.ok(['uncertain', 'cleanup_failed'].includes(domRestart.els['#externalAnalyticsToggle'].getAttribute('data-external-analytics-consent')));

  localStore.flags.failRemove = false;
  await btn.click();
  assert.equal(btn.getAttribute('data-external-analytics-consent'), 'denied');
  assert.equal(btn.textContent, 'Разрешить Яндекс.Метрику');
  assert.equal(state.getAttribute('data-external-analytics-error'), null);
  assert.match(privacyHtml, /Яндекс\.Метрика отключена/u);
}

// --- 9. Isolated stand behavior with local fake transport ---
function makeStandDom() {
  const elements = new Map();
  function makeEl(tag = 'div') {
    const listeners = {};
    let text = '';
    const children = [];
    return {
      tag, value: '', dataset: {}, children, attrs: {},
      set textContent(v) { text = String(v); children.length = 0; },
      get textContent() { return text + children.map(c => c.textContent).join(''); },
      set text(v) { text = String(v); },
      append(child) { children.push(child); },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      async click() { for (const fn of listeners.click || []) await fn({}); },
    };
  }
  for (const id of ['standConsentState', 'standSummary', 'standResult', 'standCounterLog', 'standSegment', 'standFlow', 'standGrant', 'standWithdraw', 'standReset', 'standControl']) {
    elements.set(`#${id}`, makeEl());
  }
  elements.get('#standFlow').value = 'control-1';
  elements.get('#standSegment').value = 'search';
  const goalButtons = GOALS.map(goal => { const el = makeEl('button'); el.dataset.standGoal = goal; return el; });
  return {
    querySelector: sel => elements.get(sel) || null,
    querySelectorAll: sel => (sel === '[data-stand-goal]' ? goalButtons : []),
    createElement: tag => makeEl(tag),
    byId: id => elements.get(`#${id}`),
    goalButtons,
  };
}

{
  const store = makeStore();
  const session = makeStore();
  const b = makeBrowser({ localStore: store, sessionStore: session, withDom: false });
  const dom = makeStandDom();
  b.win.document = dom;
  b.win.window = b.win;
  loadScript(b, bridgeSource);
  runInNewContext(standSource, b.win);
  const bridge = b.win.MinutaExternalAnalytics;
  const byId = id => dom.byId(id);
  const logTexts = () => byId('standCounterLog').children.map(el => el.textContent);

  await byId('standControl').click();
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 0.', 'stand without consent never records goals');

  await byId('standGrant').click();
  assert.equal(bridge.consentGranted(), true);
  await byId('standControl').click();
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 5.', 'control sends exactly 5 goals once');
  assert.equal(logTexts().length, 5);
  assert.deepEqual(logTexts().slice().sort(), GOALS.map(g => `${g} · search`).sort());

  await byId('standWithdraw').click();
  assert.equal(bridge.consentGranted(), false);
  await byId('standControl').click();
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 5.');

  await byId('standGrant').click();
  await dom.goalButtons[1].click();
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 6.', 'withdraw cleared SENT_KEY so same flow can fire in new consent period');

  await byId('standReset').click();
  assert.equal(bridge.consentGranted(), false);
  assert.equal(byId('standSummary').textContent, 'Вызовов счётчика: 0.');
  assert.equal(logTexts().length, 0);
}

console.log('external analytics (Yandex Metrika) Pages tests: OK — static/CSP/SW versions, PR116 session+tab consent, storage-failure withdraw persistence & retry, Web Locks race dedup, MessageChannel transport, origin-checked iframe bridge with official CDN fallback, privacy UI 4-state retry, stand');
