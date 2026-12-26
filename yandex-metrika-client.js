(function (global) {
  'use strict';

  const COUNTER_ID = 115828368;
  const BRIDGE_PATH = '/metrika-bridge.html';
  const CHANNEL = 'minuta-yandex-metrika-bridge-v1';
  const MAX_PENDING = 32;
  const ACK_TIMEOUT_MS = 20000;
  const ATTEMPT_ID = /^[A-Za-z0-9_-]{8,64}$/;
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
  const inFlightByAttempt = new Map();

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

  function makeAttemptId() {
    try {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID().replace(/-/g, '');
    } catch { /* Fall through. */ }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  function settleAttempt(entry, delivered) {
    if (!inFlightByAttempt.has(entry.attemptId)) return;
    inFlightByAttempt.delete(entry.attemptId);
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    if (delivered && isAllowed()) {
      entry.resolve(true);
      return;
    }
    entry.resolve(false);
  }

  function failAllInFlight() {
    for (const entry of Array.from(inFlightByAttempt.values())) settleAttempt(entry, false);
  }

  function unmount() {
    failAllInFlight();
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
      portRef.postMessage({ channel: CHANNEL, type: 'goal', goal: item.goal, segment: item.segment, attemptId: item.attemptId });
      return true;
    } catch { return false; }
  }

  function handleBridgePortMessage(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const keys = Object.keys(data).sort().join(',');
    if (data.channel !== CHANNEL) return;
    if (keys === 'attemptId,channel,goal,segment,type' && (data.type === 'goal-sent' || data.type === 'goal-failed')) {
      if (!GOALS.includes(data.goal) || !SEGMENTS.includes(data.segment) || typeof data.attemptId !== 'string' || !ATTEMPT_ID.test(data.attemptId)) return;
      const entry = inFlightByAttempt.get(data.attemptId);
      if (!entry || entry.goal !== data.goal || entry.segment !== data.segment) return;
      settleAttempt(entry, data.type === 'goal-sent');
      return;
    }
    if (keys !== 'channel,type') return;
    if (data.type === 'bridge-ready') {
      if (!isAllowed()) return;
      frameReady = true;
      const items = pendingQueue.splice(0);
      for (let index = 0; index < items.length; index += 1) {
        if (!isAllowed() || !postGoalToFrame(items[index])) {
          const entry = inFlightByAttempt.get(items[index].attemptId);
          if (entry) settleAttempt(entry, false);
        }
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

  async function sendGoal(goal, segment) {
    if (!isAllowed() || !GOALS.includes(goal) || !SEGMENTS.includes(segment)) return false;
    return await new Promise(resolve => {
      const attemptId = makeAttemptId();
      const entry = { attemptId, goal, segment, resolve, timer: null };
      entry.timer = setTimeout(() => settleAttempt(entry, false), ACK_TIMEOUT_MS);
      inFlightByAttempt.set(attemptId, entry);
      const item = { goal, segment, attemptId };
      if (portRef && frameReady) {
        if (!postGoalToFrame(item)) settleAttempt(entry, false);
        return;
      }
      sync();
      if (!iframeRef || pendingQueue.length >= MAX_PENDING) {
        settleAttempt(entry, false);
        return;
      }
      pendingQueue.push(item);
    });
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
