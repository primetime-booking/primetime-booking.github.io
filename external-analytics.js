(function (global) {
  'use strict';

  const CONSENT_KEY = 'minuta-yandex-metrika-consent-v1';
  const SENT_KEY = 'minuta-yandex-metrika-sent-v1';
  const WITHDRAW_KEY = 'minuta-yandex-metrika-withdraw-v1';
  const GRANT_SESSION_KEY = 'minuta-yandex-metrika-grant-session-v1';
  const BLOCK_SESSION_KEY = 'minuta-yandex-metrika-block-session-v1';
  const FLOW_KEY = 'minuta-yandex-metrika-flow-v1';
  const CONSENT_CHANNEL = 'minuta-yandex-metrika-consent-v1';
  const SENT_LOCK = 'minuta-yandex-metrika-sent-v1';
  const TAB_BLOCK_MARKER = '[minuta-yandex-metrika-blocked]';
  const GRANT_TAB_MARKER = '[minuta-yandex-metrika-granted]';
  const REVOKING = 'revoking';
  const CLEANUP = 'cleanup';
  const WITHDRAWN = 'withdrawn';
  const ACTIVE = 'active';
  const BLOCKED = 'blocked';
  const MAX_SENT = 400;
  const FLOW = /^[a-z0-9][a-z0-9-]{1,63}$/i;
  const GOALS = ['page_opened', 'service_selected', 'slots_viewed', 'details_started', 'booking_created'];
  const SEGMENTS = ['qr', 'social', 'search', 'campaign', 'referral', 'direct'];
  const tabInstanceId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

  const memorySent = new Set();
  const consentListeners = new Set();
  let volatileBlock = '';
  let consentChannel;

  function readKey(key) {
    try { return { ok: true, value: global.localStorage.getItem(key) }; }
    catch { return { ok: false, value: null }; }
  }

  function writeVerified(key, value) {
    try { global.localStorage.setItem(key, value); } catch { return false; }
    const check = readKey(key);
    return check.ok && check.value === value;
  }

  function removeKey(key) {
    try { global.localStorage.removeItem(key); return true; } catch { return false; }
  }

  function readSessionKey(key) {
    try { return { ok: true, value: global.sessionStorage.getItem(key) }; }
    catch { return { ok: false, value: null }; }
  }

  function writeSessionVerified(key, value) {
    try { global.sessionStorage.setItem(key, value); } catch { return false; }
    const check = readSessionKey(key);
    return check.ok && check.value === value;
  }

  function removeSessionKey(key) {
    try { global.sessionStorage.removeItem(key); return true; } catch { return false; }
  }

  function tabName() {
    try { return { ok: true, value: String(global.name || '') }; }
    catch { return { ok: false, value: '' }; }
  }

  function stripTabMarkers(value) {
    let result = value;
    for (;;) {
      if (result.startsWith(TAB_BLOCK_MARKER)) { result = result.slice(TAB_BLOCK_MARKER.length); continue; }
      if (result.startsWith(GRANT_TAB_MARKER)) { result = result.slice(GRANT_TAB_MARKER.length); continue; }
      return result;
    }
  }

  function tabBlocked() {
    const name = tabName();
    return !name.ok || name.value.startsWith(TAB_BLOCK_MARKER);
  }

  function tabGranted() {
    const name = tabName();
    return name.ok && !name.value.startsWith(TAB_BLOCK_MARKER) && name.value.startsWith(GRANT_TAB_MARKER);
  }

  function setTabName(value) {
    try { global.name = value; return true; } catch { return false; }
  }

  function markTabBlocked() {
    const current = tabName();
    if (!current.ok) return false;
    return setTabName(`${TAB_BLOCK_MARKER}${stripTabMarkers(current.value)}`);
  }

  function markTabGranted() {
    const current = tabName();
    if (!current.ok) return false;
    return setTabName(`${GRANT_TAB_MARKER}${stripTabMarkers(current.value)}`);
  }

  function clearTabBlocked() {
    const current = tabName();
    if (!current.ok) return false;
    const cleaned = stripTabMarkers(current.value);
    if (cleaned === current.value) return true;
    return setTabName(cleaned);
  }

  function clearMetrikaBrowserData() {
    memorySent.clear();
    try {
      const store = global.localStorage;
      const keys = [];
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key && key.startsWith('_ym')) keys.push(key);
      }
      for (const key of keys) {
        try { store.removeItem(key); } catch { /* Best-effort. */ }
      }
    } catch { /* Storage enumeration is best-effort. */ }
    try {
      const doc = global.document;
      if (!doc) return;
      const cookies = String(doc.cookie || '').split(';');
      for (const part of cookies) {
        const name = part.split('=')[0] && part.split('=')[0].trim();
        if (name && name.startsWith('_ym')) doc.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
      }
    } catch { /* Cookie cleanup is best-effort. */ }
  }

  function syncTransport() {
    try {
      const transport = global.MinutaYandexMetrikaTransport;
      if (!transport) return;
      if (typeof transport.setGate === 'function') transport.setGate(consentGranted);
      else if (typeof transport.sync === 'function') transport.sync();
    } catch { /* Bridge sync never breaks consent state. */ }
  }

  function emitConsentChange() {
    syncTransport();
    for (const listener of Array.from(consentListeners)) {
      try { listener(); } catch { /* UI listener isolation. */ }
    }
  }

  function applyRemoteWithdrawal() {
    const witnessRemoved = removeSessionKey(GRANT_SESSION_KEY);
    const blockSaved = writeSessionVerified(BLOCK_SESSION_KEY, BLOCKED);
    markTabBlocked();
    if (!witnessRemoved || !blockSaved) volatileBlock = 'uncertain';
    clearMetrikaBrowserData();
    emitConsentChange();
  }

  function persistRemoteWithdrawal() {
    const witnessRemoved = removeSessionKey(GRANT_SESSION_KEY);
    const blockSaved = writeSessionVerified(BLOCK_SESSION_KEY, BLOCKED);
    let durableMarker = false;
    const marker = readKey(WITHDRAW_KEY);
    if (marker.ok && marker.value !== null) durableMarker = true;
    else if (marker.ok && marker.value === null) durableMarker = writeVerified(WITHDRAW_KEY, REVOKING);
    if (durableMarker) {
      removeSessionKey(BLOCK_SESSION_KEY);
      clearTabBlocked();
    } else {
      markTabBlocked();
      if (!witnessRemoved || !blockSaved) volatileBlock = 'uncertain';
    }
    clearMetrikaBrowserData();
    emitConsentChange();
  }

  function handleConsentSignal(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (raw.source === tabInstanceId) return;
    if (raw.type === 'withdraw') { applyRemoteWithdrawal(); return; }
    if (raw.type === 'withdraw_fallback') { persistRemoteWithdrawal(); return; }
    if (raw.type === 'withdrawn') {
      clearTabBlocked();
      removeSessionKey(GRANT_SESSION_KEY);
      removeSessionKey(BLOCK_SESSION_KEY);
      if (volatileBlock === 'uncertain' || volatileBlock === 'cleanup') volatileBlock = '';
      clearMetrikaBrowserData();
      emitConsentChange();
      return;
    }
    if (raw.type === 'changed') emitConsentChange();
  }

  function ensureChannel() {
    if (consentChannel !== undefined) return consentChannel;
    consentChannel = null;
    try {
      if (typeof global.BroadcastChannel === 'function') {
        const channel = new global.BroadcastChannel(CONSENT_CHANNEL);
        channel.onmessage = event => handleConsentSignal(event && event.data);
        consentChannel = channel;
      }
    } catch { consentChannel = null; }
    return consentChannel;
  }

  function postConsentSignal(type) {
    try { ensureChannel() && ensureChannel().postMessage({ type, source: tabInstanceId }); } catch { /* Open tabs re-read storage. */ }
  }

  function metrikaConsentState() {
    if (volatileBlock === 'uncertain') return 'uncertain';
    if (volatileBlock === 'cleanup') return 'cleanup_failed';
    if (tabBlocked()) return 'uncertain';
    const marker = readKey(WITHDRAW_KEY);
    if (!marker.ok) return 'uncertain';
    if (marker.value === CLEANUP) return 'cleanup_failed';
    if (marker.value !== null) return 'uncertain';
    const block = readSessionKey(BLOCK_SESSION_KEY);
    if (!block.ok) return 'uncertain';
    if (block.value === CLEANUP) return 'cleanup_failed';
    if (block.value !== null) return 'uncertain';
    const consent = readKey(CONSENT_KEY);
    if (!consent.ok) return 'uncertain';
    if (consent.value === null) return 'denied';
    if (consent.value === WITHDRAWN) return 'cleanup_failed';
    if (consent.value !== 'granted') return 'uncertain';
    const witness = readSessionKey(GRANT_SESSION_KEY);
    if (!witness.ok) return 'uncertain';
    return witness.value === ACTIVE && tabGranted() ? 'granted' : 'denied';
  }

  function consentGranted() {
    return metrikaConsentState() === 'granted';
  }

  function grantConsent() {
    const state = metrikaConsentState();
    if (state === 'uncertain' || state === 'cleanup_failed') return false;
    if (!writeVerified(CONSENT_KEY, 'granted')) { removeKey(CONSENT_KEY); return false; }
    if (!writeSessionVerified(GRANT_SESSION_KEY, ACTIVE)) {
      removeKey(CONSENT_KEY);
      removeSessionKey(GRANT_SESSION_KEY);
      return false;
    }
    clearTabBlocked();
    if (!markTabGranted()) {
      removeKey(CONSENT_KEY);
      removeSessionKey(GRANT_SESSION_KEY);
      return false;
    }
    removeSessionKey(BLOCK_SESSION_KEY);
    if (metrikaConsentState() !== 'granted') {
      removeKey(CONSENT_KEY);
      removeSessionKey(GRANT_SESSION_KEY);
      clearTabBlocked();
      return false;
    }
    postConsentSignal('changed');
    emitConsentChange();
    return true;
  }

  function markCleanupPending(markerPersisted) {
    if (!markerPersisted || !writeVerified(WITHDRAW_KEY, CLEANUP)) {
      volatileBlock = 'cleanup';
      const saved = writeSessionVerified(BLOCK_SESSION_KEY, CLEANUP);
      if (saved) clearTabBlocked(); else markTabBlocked();
    }
  }

  function withdrawConsent() {
    memorySent.clear();
    let cleanupPhase = false;
    let markerPersisted = false;
    let consent = null;
    try {
      ensureChannel();
      postConsentSignal('withdraw');
      removeSessionKey(GRANT_SESSION_KEY);
      const sessionBlockSaved = writeSessionVerified(BLOCK_SESSION_KEY, BLOCKED);
      markTabBlocked();
      if (!sessionBlockSaved) volatileBlock = 'uncertain';
      const marker = readKey(WITHDRAW_KEY);
      if (marker.ok && marker.value === CLEANUP) { markerPersisted = true; cleanupPhase = true; }
      else if (marker.ok && marker.value === REVOKING) markerPersisted = true;
      else if (writeVerified(WITHDRAW_KEY, REVOKING)) markerPersisted = true;
      else volatileBlock = 'uncertain';

      if (!cleanupPhase) {
        removeKey(CONSENT_KEY);
        consent = readKey(CONSENT_KEY);
        if (!consent.ok || consent.value === 'granted') {
          if (!markerPersisted && consent.ok) {
            writeVerified(CONSENT_KEY, WITHDRAWN);
            consent = readKey(CONSENT_KEY);
          }
          if (!consent.ok || consent.value === 'granted') {
            volatileBlock = markerPersisted ? '' : 'uncertain';
            if (markerPersisted) { removeSessionKey(BLOCK_SESSION_KEY); clearTabBlocked(); }
            postConsentSignal('withdraw_fallback');
            emitConsentChange();
            return false;
          }
        }
      }
      cleanupPhase = true;

      if (markerPersisted || (consent && consent.value === WITHDRAWN)) {
        removeSessionKey(BLOCK_SESSION_KEY);
        clearTabBlocked();
      }

      if (markerPersisted) {
        if (!writeVerified(WITHDRAW_KEY, CLEANUP)) {
          const markerNow = readKey(WITHDRAW_KEY);
          if (!markerNow.ok || (markerNow.value !== CLEANUP && markerNow.value !== REVOKING)) {
            volatileBlock = 'cleanup';
            postConsentSignal('withdraw_fallback');
            return false;
          }
        }
      } else {
        volatileBlock = 'cleanup';
        if (!consent || consent.value !== WITHDRAWN) {
          const saved = writeSessionVerified(BLOCK_SESSION_KEY, CLEANUP);
          if (saved) clearTabBlocked(); else markTabBlocked();
        }
      }

      removeKey(SENT_KEY);
      const sent = readKey(SENT_KEY);
      if (!sent.ok || sent.value !== null) {
        markCleanupPending(markerPersisted);
        postConsentSignal('withdraw_fallback');
        return false;
      }

      removeKey(CONSENT_KEY);
      const consentFinal = readKey(CONSENT_KEY);
      if (!consentFinal.ok || consentFinal.value !== null) {
        markCleanupPending(markerPersisted);
        postConsentSignal('withdraw_fallback');
        return false;
      }

      removeKey(WITHDRAW_KEY);
      const markerFinal = readKey(WITHDRAW_KEY);
      if (!markerFinal.ok || markerFinal.value !== null) {
        if (!markerFinal.ok) {
          markCleanupPending(markerPersisted);
          postConsentSignal('withdraw_fallback');
        }
        return false;
      }

      clearMetrikaBrowserData();
      volatileBlock = '';
      removeSessionKey(BLOCK_SESSION_KEY);
      clearTabBlocked();
      postConsentSignal('withdrawn');
      emitConsentChange();
      return true;
    } catch {
      volatileBlock = cleanupPhase ? 'cleanup' : 'uncertain';
      const saved = writeSessionVerified(BLOCK_SESSION_KEY, cleanupPhase ? CLEANUP : BLOCKED);
      if (!saved) markTabBlocked();
      postConsentSignal('withdraw_fallback');
      emitConsentChange();
      return false;
    }
  }

  function clearSent() {
    memorySent.clear();
    removeKey(SENT_KEY);
  }

  function normalizeSegment(value) {
    return typeof value === 'string' && SEGMENTS.includes(value) ? value : 'direct';
  }

  function flowId() {
    try {
      const existing = global.sessionStorage.getItem(FLOW_KEY);
      if (existing && FLOW.test(existing)) return existing;
      const created = global.crypto && typeof global.crypto.randomUUID === 'function'
        ? global.crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      global.sessionStorage.setItem(FLOW_KEY, created);
      return created;
    } catch { return 'tab'; }
  }

  function normalizeFlow(value) {
    const flow = String(value || '').trim();
    return FLOW.test(flow) ? flow : flowId();
  }

  function readSentStrict() {
    try {
      const raw = global.localStorage.getItem(SENT_KEY);
      if (raw === null) return { ok: true, sent: [] };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { ok: false };
      const sent = parsed.filter(item => typeof item === 'string' && item.length <= 160 && item.includes('|'));
      if (sent.length !== parsed.length) return { ok: false };
      return { ok: true, sent };
    } catch { return { ok: false }; }
  }

  function writeSentStrict(sent, key) {
    try { global.localStorage.setItem(SENT_KEY, JSON.stringify(sent.slice(-MAX_SENT))); } catch { return false; }
    const check = readSentStrict();
    return check.ok && check.sent.includes(key);
  }

  async function commitGoal(goal, segment, key) {
    if (!consentGranted()) return false;
    if (global.navigator && global.navigator.onLine === false) return false;
    const transport = global.MinutaYandexMetrikaTransport;
    if (!transport || typeof transport.sendGoal !== 'function') return false;
    const sentRead = readSentStrict();
    if (!sentRead.ok) return false;
    if (memorySent.has(key) || sentRead.sent.includes(key)) return false;
    let delivered = false;
    try { delivered = (await transport.sendGoal(goal, segment)) === true; } catch { delivered = false; }
    if (!delivered || !consentGranted()) return false;
    const afterRead = readSentStrict();
    if (!afterRead.ok) return false;
    if (afterRead.sent.includes(key)) return true;
    const next = afterRead.sent.concat([key]).slice(-MAX_SENT);
    if (!writeSentStrict(next, key)) return false;
    memorySent.add(key);
    while (memorySent.size > MAX_SENT) {
      const oldest = memorySent.values().next().value;
      if (oldest === undefined) break;
      memorySent.delete(oldest);
    }
    return true;
  }

  async function track(goal, options = {}) {
    try {
      if (!GOALS.includes(goal)) return false;
      if (!consentGranted()) return false;
      if (global.navigator && global.navigator.onLine === false) return false;
      const segment = options && options.segment ? normalizeSegment(options.segment) : 'direct';
      const flow = options && options.flow !== undefined ? normalizeFlow(options.flow) : flowId();
      const key = `${goal}|${flow}`;
      const locks = global.navigator && global.navigator.locks && typeof global.navigator.locks.request === 'function'
        ? global.navigator.locks
        : null;
      if (!locks) return false;
      return await locks.request(SENT_LOCK, { mode: 'exclusive' }, () => commitGoal(goal, segment, key));
    } catch { return false; }
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    consentListeners.add(listener);
    ensureChannel();
    return () => { consentListeners.delete(listener); };
  }

  ensureChannel();
  if (typeof global.addEventListener === 'function') {
    global.addEventListener('storage', event => {
      if (!event || event.key === null || event.key === CONSENT_KEY || event.key === WITHDRAW_KEY) emitConsentChange();
    });
  }
  syncTransport();

  global.MinutaExternalAnalytics = Object.freeze({
    CONSENT_KEY, SENT_KEY, WITHDRAW_KEY, GOALS, SEGMENTS,
    consentGranted, consentState: metrikaConsentState, metrikaConsentState,
    grantConsent, withdrawConsent, clearSent, normalizeSegment, track, subscribe
  });
})(typeof window !== 'undefined' ? window : globalThis);
