import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');

function createWorker(caches, fetch) {
  const handlers = {};
  const state = { claimed: false, skipped: false };
  const self = {
    location: { origin: 'https://primetime-booking.github.io' },
    addEventListener(type, callback) { handlers[type] = callback; },
    async skipWaiting() { state.skipped = true; },
    clients: {
      async claim() { state.claimed = true; },
      async matchAll() { return []; },
    },
  };
  const context = { self, caches, fetch, Request, Response, URL, Promise };
  runInNewContext(source, context);
  return { context, handlers, state };
}

async function lifecycle(handler) {
  let work = Promise.resolve();
  handler({ waitUntil(promise) { work = Promise.resolve(promise); } });
  await work;
}

const unavailable = new Error('CacheStorage unavailable');
const brokenCache = {
  async open() { throw unavailable; },
  async match() { throw unavailable; },
  async keys() { throw unavailable; },
  async delete() { throw unavailable; },
};
const online = createWorker(brokenCache, async () => new Response('NETWORK'));
await lifecycle(online.handlers.install);
await lifecycle(online.handlers.activate);
assert.equal(online.state.skipped, true);
assert.equal(online.state.claimed, true);
online.context.request = new Request('https://primetime-booking.github.io/');
assert.equal(await (await runInNewContext('networkFirstNavigation(request)', online.context)).text(), 'NETWORK');
assert.equal(await (await runInNewContext('cacheFirstAsset(request)', online.context)).text(), 'NETWORK');

const deleted = [];
const incomplete = createWorker({
  async open() { return { async addAll() { throw new Error('precache failed'); } }; },
  async delete(name) { deleted.push(name); return true; },
  async keys() { return ['primetime-client-v6']; },
  async match(request) {
    if (request === './offline.html') return new Response('OLD OFFLINE');
    return undefined;
  },
}, async () => { throw new Error('offline'); });
await lifecycle(incomplete.handlers.install);
await lifecycle(incomplete.handlers.activate);
assert.equal(incomplete.state.skipped, true);
assert.equal(incomplete.state.claimed, true);
assert.deepEqual(deleted, ['primetime-client-v12']);
incomplete.context.request = new Request('https://primetime-booking.github.io/');
assert.equal(await (await runInNewContext('networkFirstNavigation(request)', incomplete.context)).text(), 'OLD OFFLINE');

console.log('Pages SW cache failures: PASS');

// Bridge page and bridge script always bypass Service Worker fetch handling (no respondWith).
{
  const okCaches = {
    async open() { return { async addAll() {}, async add() {}, async put() {} }; },
    async match() { return undefined; },
    async keys() { return []; },
    async delete() { return true; },
  };
  const bridgeSw = createWorker(okCaches, async () => new Response('BRIDGE-NET'));
  await lifecycle(bridgeSw.handlers.install);
  await lifecycle(bridgeSw.handlers.activate);
  for (const [url, mode] of [
    ['https://primetime-booking.github.io/metrika-bridge.html?x=1', 'navigate'],
    ['https://primetime-booking.github.io/metrika-bridge.js?v=1', 'no-cors'],
  ]) {
    let responded = false;
    bridgeSw.handlers.fetch({ request: { method: 'GET', url, mode }, respondWith() { responded = true; } });
    assert.equal(responded, false, `${url} не должен перехватываться SW`);
  }
  let assetResponded = false;
  bridgeSw.handlers.fetch({ request: { method: 'GET', url: 'https://primetime-booking.github.io/styles.css?v=811', mode: 'no-cors' }, respondWith() { assetResponded = true; } });
  assert.equal(assetResponded, true, 'Обычный статический ресурс обрабатывается SW');
}
