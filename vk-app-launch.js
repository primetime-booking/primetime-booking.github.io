(function launchVkMiniApp() {
  'use strict';

  // VK shows «Приложение недоступно» unless the iframe answers VKWebAppInit.
  // The catalog client does not load VK Bridge yet, so this page initializes the
  // VK app and hands the iframe over to the catalog with the usual VK marks.
  const CATALOG_URL = 'https://primetime-booking.primetime-booking-ru.workers.dev/r/ramil';
  const ATTRIBUTION = 'utm_source=vk&utm_medium=social&utm_campaign=mini_app';
  const APP_ID = /^\d{1,12}$/;
  const SIGN = /^[A-Za-z0-9_\-+/=]{16,256}$/;
  const INIT_TIMEOUT_MS = 4000;

  const query = new URLSearchParams(window.location.search);
  const appId = String(query.get('vk_app_id') || '').trim();
  const sign = String(query.get('sign') || '').trim();
  const inVk = APP_ID.test(appId) && SIGN.test(sign);

  let redirected = false;
  function openCatalog(attributed) {
    if (redirected) return;
    redirected = true;
    window.location.replace(attributed ? `${CATALOG_URL}?${ATTRIBUTION}` : CATALOG_URL);
  }

  if (!inVk) { openCatalog(false); return; }

  const bridge = window.vkBridge;
  if (!bridge || typeof bridge.send !== 'function') { openCatalog(true); return; }

  let timer = null;
  const done = () => { if (timer) clearTimeout(timer); openCatalog(true); };
  timer = setTimeout(done, INIT_TIMEOUT_MS);
  Promise.resolve()
    .then(() => bridge.send('VKWebAppInit'))
    .then(done, done);
})();
