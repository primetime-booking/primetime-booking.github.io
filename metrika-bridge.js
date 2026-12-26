(function () {
  'use strict';

  if (window.parent === window) return;

  const CHANNEL = 'minuta-yandex-metrika-bridge-v1';
  const COUNTER_ID = 115828368;
  const TAG_URLS = [
    'https://mc.yandex.ru/metrika/tag.js',
    'https://mc.yandex.com/metrika/tag.js',
  ];
  const GOALS = [
    'page_opened',
    'service_selected',
    'slots_viewed',
    'details_started',
    'booking_created',
  ];
  const SEGMENTS = ['qr', 'social', 'search', 'campaign', 'referral', 'direct'];
  const SAFE_INIT = {
    defer: true,
    clickmap: false,
    trackLinks: false,
    accurateTrackBounce: false,
    webvisor: false,
    ecommerce: false,
    trackHash: false,
    childIframe: false,
    sendTitle: false,
    triggerEvent: true,
    disableYtm: true,
  };

  let port = null;
  let started = false;
  let initDone = false;
  let failed = false;
  let queued = [];
  let scriptEl = null;
  let timer = null;

  function bridgeOrigin() {
    try {
      const origin = new URL(window.location.href).origin;
      return origin && origin !== 'null' ? origin : '';
    } catch {
      return '';
    }
  }

  if (window.location.search || window.location.hash) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {}
  }

  function send(message) {
    try {
      if (port) port.postMessage(Object.assign({ channel: CHANNEL }, message));
    } catch {}
  }

  function clearTimerSafe() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function callGoal(goal, segment) {
    try {
      if (typeof window.ym !== 'function') return false;
      window.ym(COUNTER_ID, 'reachGoal', goal, { segment: segment });
      return true;
    } catch {
      return false;
    }
  }

  function removeScript(el) {
    try {
      if (!el) return;
      el.onload = null;
      el.onerror = null;
      if (el.parentNode) el.parentNode.removeChild(el);
    } catch {}
  }

  function cleanupResources() {
    clearTimerSafe();
    queued = [];
    removeScript(scriptEl);
    scriptEl = null;
  }

  function fail() {
    if (failed || initDone) return;
    failed = true;
    cleanupResources();
    send({ type: 'bridge-unavailable' });
    try {
      if (port) port.close();
    } catch {}
    port = null;
  }

  function onLoad() {
    clearTimerSafe();
    if (failed) return;
    try {
      if (typeof window.ym !== 'function') {
        fail();
        return;
      }
      if (!initDone) {
        window.ym(COUNTER_ID, 'init', Object.assign({}, SAFE_INIT));
        const cleanOrigin = bridgeOrigin();
        if (cleanOrigin) {
          window.ym(COUNTER_ID, 'hit', cleanOrigin + '/metrika-bridge.html');
        }
      }
      initDone = true;
      const items = queued.slice();
      queued = [];
      for (let i = 0; i < items.length; i += 1) {
        if (failed) break;
        callGoal(items[i].goal, items[i].segment);
      }
      send({ type: 'bridge-ready' });
    } catch {
      initDone = false;
      fail();
    }
  }

  function loadTag(index) {
    if (failed) return;
    try {
      if (typeof window.ym !== 'function') {
        window.ym = function (...args) {
          (window.ym.a = window.ym.a || []).push(args);
        };
        window.ym.l = Date.now();
      }
      const script = document.createElement('script');
      script.src = TAG_URLS[index];
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      script.setAttribute('data-yandex-metrika-tag', '1');
      script.onload = onLoad;
      script.onerror = function () {
        removeScript(script);
        if (scriptEl === script) scriptEl = null;
        if (failed || initDone) return;
        if (index + 1 < TAG_URLS.length) loadTag(index + 1);
        else fail();
      };
      scriptEl = script;
      if (index === 0) timer = setTimeout(fail, 15000);
      (document.head || document.documentElement).appendChild(script);
    } catch {
      fail();
    }
  }

  function onPortMessage(event) {
    try {
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      if (data.channel !== CHANNEL || data.type !== 'goal') return;
      if (Object.keys(data).sort().join(',') !== 'channel,goal,segment,type')
        return;
      if (
        GOALS.indexOf(data.goal) === -1 ||
        SEGMENTS.indexOf(data.segment) === -1
      )
        return;
      if (initDone) {
        callGoal(data.goal, data.segment);
      } else if (started && !failed && queued.length < 32) {
        const duplicate = queued.some(function (item) {
          return item.goal === data.goal && item.segment === data.segment;
        });
        if (!duplicate) queued.push({ goal: data.goal, segment: data.segment });
      }
    } catch {}
  }

  function onWindowHandshake(event) {
    try {
      if (started || event.source !== window.parent) return;
      const expectedOrigin = bridgeOrigin();
      if (
        !expectedOrigin ||
        !event.origin ||
        event.origin === 'null' ||
        event.origin !== expectedOrigin
      )
        return;
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      if (data.channel !== CHANNEL || data.type !== 'init') return;
      if (Object.keys(data).sort().join(',') !== 'channel,counterId,type')
        return;
      if (data.counterId !== COUNTER_ID) return;
      if (!event.ports || event.ports.length !== 1) return;
      const candidate = event.ports[0];
      started = true;
      window.removeEventListener('message', onWindowHandshake);
      port = candidate;
      port.onmessage = onPortMessage;
      if (typeof port.start === 'function') port.start();
      send({ type: 'port-ready' });
      loadTag(0);
    } catch {}
  }

  window.addEventListener('message', onWindowHandshake);
  window.addEventListener('pagehide', function () {
    cleanupResources();
    try {
      if (port) port.close();
    } catch {}
    port = null;
  });

  window.parent.postMessage({ channel: CHANNEL, type: 'bridge-hello' }, '*');
})();
