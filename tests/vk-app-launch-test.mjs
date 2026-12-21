import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(root, file), 'utf8');

const html = read('vk-app.html');
const source = read('vk-app-launch.js');
const workflow = read('.github/workflows/pages.yml');

const CATALOG = 'https://primetime-booking.primetime-booking-ru.workers.dev/r/ramil';
const ATTRIBUTED = `${CATALOG}?utm_source=vk&utm_medium=social&utm_campaign=mini_app`;
const SIGN = 'imitation-only-not-a-real-vk-signature';

// --- Static wiring -----------------------------------------------------------

const vendorName = 'vendor/vk-bridge-3.1.0.min.js';
const vendorIntegrity = 'sha384-' + createHash('sha384').update(readFileSync(join(root, vendorName))).digest('base64');

assert.match(html, /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'self'; script-src 'self';/, 'CSP страницы запуска не должна разрешать внешние или инлайновые скрипты');
assert.match(html, /<meta name="robots" content="noindex,nofollow">/, 'Служебная страница запуска не индексируется');
assert.ok(
  html.includes(`<script src="${vendorName}" integrity="${vendorIntegrity}"></script>`),
  'vk-app.html подключает вендорный VK Bridge с верным SRI до скрипта запуска'
);
assert.ok(html.includes('<script src="vk-app-launch.js?v=1"></script>'), 'vk-app.html подключает vk-app-launch.js');
assert.ok(
  html.indexOf(vendorName) < html.indexOf('vk-app-launch.js'),
  'VK Bridge должен загружаться раньше vk-app-launch.js'
);
assert.ok(source.includes(CATALOG), 'Скрипт запуска ведёт на каталог нового клиента');
assert.equal(source.split('https://').length - 1, 1, 'В скрипте запуска ровно один внешний адрес — каталог');
assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/, 'vk-app-launch.js не обращается к сети');
assert.doesNotMatch(source, /vk_user_id/, 'vk-app-launch.js не читает идентификатор пользователя VK');
assert.doesNotMatch(html, /catalog-router\.js/, 'vk-app.html не подключает редирект-роутер — он увёл бы iframe до VKWebAppInit');
assert.match(workflow, /node --check vk-app-launch\.js/, 'CI не проверяет синтаксис vk-app-launch.js');
assert.match(workflow, /node tests\/vk-app-launch-test\.mjs/, 'CI не запускает vk-app-launch-test.mjs');

// --- Launch behaviour in an isolated context ---------------------------------

async function run(search, bridge, settleMs = 40) {
  const replaced = [];
  const sent = [];
  const context = {
    URLSearchParams,
    Promise,
    clearTimeout,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(Number(ms) || 0, 10)),
    window: {
      location: { search, replace: value => { replaced.push(value); } },
      vkBridge: bridge
    }
  };
  runInNewContext(source, context);
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return { replaced, sent };
}

const resolvingBridge = () => ({
  send(method) {
    resolvingBridge.calls.push(method);
    return Promise.resolve({ result: true });
  }
});
resolvingBridge.calls = [];

{
  const { replaced } = await run('', resolvingBridge());
  assert.deepEqual(replaced, [CATALOG], 'Без параметров запуска VK — сразу в каталог без VK-меток');
  assert.deepEqual(resolvingBridge.calls, [], 'Без запуска из VK мост не вызывается');
}

{
  const { replaced } = await run('?vk_app_id=54983142&sign=short', resolvingBridge());
  assert.deepEqual(replaced, [CATALOG], 'Неполная подпись запуска не считается запуском из VK');
}

{
  resolvingBridge.calls.length = 0;
  const { replaced } = await run(`?vk_app_id=54983142&vk_platform=desktop_web&sign=${SIGN}`, resolvingBridge());
  assert.deepEqual(resolvingBridge.calls, ['VKWebAppInit'], 'В iframe VK отправляется VKWebAppInit');
  assert.deepEqual(replaced, [ATTRIBUTED], 'После VKWebAppInit iframe переходит на каталог с VK-метками');
}

{
  const { replaced, sent } = await run(`?vk_app_id=54983142&sign=${SIGN}`, undefined);
  assert.deepEqual(replaced, [ATTRIBUTED], 'Без моста iframe всё равно переходит на каталог');
  assert.deepEqual(sent, []);
}

{
  const failing = { send: () => Promise.reject(new Error('bridge_error')) };
  const { replaced } = await run(`?vk_app_id=54983142&sign=${SIGN}`, failing);
  assert.deepEqual(replaced, [ATTRIBUTED], 'Ошибка моста не блокирует переход на каталог');
}

{
  const hung = { send: () => new Promise(() => {}) };
  const { replaced } = await run(`?vk_app_id=54983142&sign=${SIGN}`, hung);
  assert.deepEqual(replaced, [ATTRIBUTED], 'Зависший VKWebAppInit отпускает iframe по таймауту');
}

console.log('vk app launch test: OK');
