(function (global) {
  'use strict';

  const COUNTER_ID = 115828368;
  const BRIDGE_PATH = '/metrika-bridge.html';
  const CHANNEL = 'minuta-yandex-metrika-bridge-v1';
  const MAX_PENDING = 32;
  const GOALS = ['page_opened', 'service_selected', 'slots_viewed', 'details_started', 'booking_created'];
  const SEGMENTS = ['qr', 'social', 'search', 'campaign', 'referral', 'direct'];

  let gate = null;
  let iframeRef = null;
  let portRef = null;
  let frameGen = 0;
  let frameReady = false;
  let portSentToFrame = false;
  let transferPortFn = null;
  let nextMountAfter = 0;
  const pendingQueue = [];

  function isAllowed() {
    try { return typeof gate === 'function' && gate() === true; } catch { return false; }
  }

  function removeIframeNode(node) {
    try {
      if (!node) return;
      if (typeof node.remove === 'function') node.remove();
      else if (node.parentNode) node.parentNode.removeChild(node);
    } catch { /* Best-effort DOM cleanup. */ }
  }

  function unmount() {
    frameGen += 1;
    frameReady = false;
    portSentToFrame = false;
    transferPortFn = null;
    pendingQueue.length = 0;
    const oldPort = portRef;
    portRef = null;
    const current = iframeRef;
    iframeRef = null;
    if (oldPort) {
      try { oldPort.onmessage = null; oldPort.close(); } catch { /* Ignore closed port. */ }
    }
    removeIframeNode(current);
    try {
      const doc = global.document;
      const stray = doc && typeof doc.querySelectorAll === 'function'
        ? doc.querySelectorAll('iframe[data-yandex-metrika-bridge="1"]')
        : [];
      for (let index = 0; index < stray.length; index += 1) removeIframeNode(stray[index]);
    } catch { /* Ignore stray cleanup failures. */ }
  }

  function postGoalToFrame(item) {
    if (!portRef || !frameReady || !isAllowed()) return false;
    try {
      portRef.postMessage({ channel: CHANNEL, type: 'goal', goal: item.goal, segment: item.segment });
      return true;
    } catch { return false; }
  }

  function handleBridgePortMessage(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    if (Object.keys(data).sort().join(',') !== 'channel,type') return;
    if (data.channel !== CHANNEL) return;
    if (data.type === 'bridge-ready') {
      if (!isAllowed()) return;
      frameReady = true;
      const items = pendingQueue.splice(0);
      for (let index = 0; index < items.length; index += 1) {
        if (!isAllowed()) break;
        postGoalToFrame(items[index]);
      }
      return;
    }
    if (data.type === 'bridge-unavailable') {
      nextMountAfter = Date.now() + 30000;
      unmount();
    }
  }

  function mountBridgeIframe() {
    if (iframeRef || !isAllowed()) return;
    if (Date.now() < nextMountAfter) return;
    const doc = global.document;
    if (!doc || typeof doc.createElement !== 'function' || typeof global.MessageChannel !== 'function') return;
    try {
      const iframe = doc.createElement('iframe');
      iframe.src = BRIDGE_PATH;
      iframe.referrerPolicy = 'no-referrer';
      iframe.title = 'Yandex Metrika';
      iframe.tabIndex = -1;
      iframe.setAttribute('data-yandex-metrika-bridge', '1');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      iframe.style.border = '0';
      iframe.style.pointerEvents = 'none';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.zIndex = '-1';

      const pair = new global.MessageChannel();
      const port1 = pair.port1;
      const myGen = ++frameGen;
      const transferPort = () => {
        if (frameGen !== myGen || portSentToFrame || iframeRef !== iframe || !iframe.contentWindow || !isAllowed()) return;
        try {
          iframe.contentWindow.postMessage({ channel: CHANNEL, type: 'init', counterId: COUNTER_ID }, '*', [pair.port2]);
          portSentToFrame = true;
        } catch { /* Frame load or bridge-hello retries before transfer. */ }
      };

      port1.onmessage = event => {
        if (frameGen !== myGen || portRef !== port1) return;
        handleBridgePortMessage(event && event.data);
      };
      if (typeof port1.start === 'function') port1.start();
      portRef = port1;
      iframeRef = iframe;
      frameReady = false;
      portSentToFrame = false;
      transferPortFn = transferPort;
      if (typeof iframe.addEventListener === 'function') iframe.addEventListener('load', transferPort);

      const parent = doc.body || doc.documentElement;
      if (!parent) {
        unmount();
        return;
      }
      parent.appendChild(iframe);
    } catch {
      unmount();
    }
  }

  function sync() {
    if (isAllowed()) mountBridgeIframe();
    else unmount();
  }

  function sendGoal(goal, segment) {
    if (!isAllowed() || !GOALS.includes(goal) || !SEGMENTS.includes(segment)) return false;
    if (portRef && frameReady) return postGoalToFrame({ goal, segment });
    sync();
    if (!iframeRef) return false;
    const duplicate = pendingQueue.some(item => item.goal === goal && item.segment === segment);
    if (!duplicate && pendingQueue.length < MAX_PENDING) pendingQueue.push({ goal, segment });
    return true;
  }

  function setGate(fn) {
    gate = typeof fn === 'function' ? fn : null;
    sync();
  }

  function status() {
    return { mounted: Boolean(iframeRef), ready: frameReady, pending: pendingQueue.length };
  }

  if (typeof global.addEventListener === 'function') {
    global.addEventListener('message', event => {
      try {
        if (!iframeRef || event.source !== iframeRef.contentWindow || event.origin !== 'null') return;
        const data = event.data;
        if (!data || typeof data !== 'object' || Array.isArray(data)) return;
        if (data.channel !== CHANNEL || data.type !== 'bridge-hello' || Object.keys(data).sort().join(',') !== 'channel,type') return;
        if (transferPortFn) transferPortFn();
      } catch { /* Handshake errors never escape. */ }
    });
  }

  global.MinutaYandexMetrikaTransport = Object.freeze({ setGate, sync, sendGoal, status });
})(typeof window !== 'undefined' ? window : globalThis);
