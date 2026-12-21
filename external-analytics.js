(function (global) {
  'use strict';

  const CONSENT_KEY = 'minuta-external-analytics-consent-v1';
  const SENT_KEY = 'minuta-external-analytics-sent-v1';
  const GOALS = ['page_opened', 'service_selected', 'slots_viewed', 'details_started', 'booking_created'];
  const SEGMENTS = ['qr', 'social', 'search', 'campaign', 'referral', 'direct'];
  const MAX_SENT = 400;
  const memorySent = new Set();

  function storage() {
    try { return global.localStorage || null; } catch { return null; }
  }

  function counterId() {
    const value = global.MINUTA_ANALYTICS_COUNTER_ID;
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
    if (typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(value)) return value;
    return null;
  }

  function consentGranted() {
    try { return storage()?.getItem(CONSENT_KEY) === 'granted'; } catch { return false; }
  }

  function readSent() {
    const list = new Set(memorySent);
    try {
      const saved = JSON.parse(storage()?.getItem(SENT_KEY) || '[]');
      if (Array.isArray(saved)) saved.forEach(key => { if (typeof key === 'string') list.add(key); });
    } catch {}
    return list;
  }

  function writeSent(list) {
    const trimmed = [...list].slice(-MAX_SENT);
    memorySent.clear();
    trimmed.forEach(key => memorySent.add(key));
    try { storage()?.setItem(SENT_KEY, JSON.stringify(trimmed)); } catch {}
  }

  function clearSent() {
    memorySent.clear();
    try { storage()?.removeItem(SENT_KEY); } catch {}
  }

  function grantConsent() {
    try { storage()?.setItem(CONSENT_KEY, 'granted'); } catch {}
    return consentGranted();
  }

  function withdrawConsent() {
    try { storage()?.removeItem(CONSENT_KEY); } catch {}
    clearSent();
    return false;
  }

  function normalizeSegment(value) {
    const key = String(value || '').trim().toLowerCase();
    return SEGMENTS.includes(key) ? key : 'direct';
  }

  function normalizeFlow(value) {
    const flow = String(value || '').trim();
    return /^[a-z0-9-]{1,64}$/i.test(flow) ? flow : 'visit';
  }

  // The counter receives only a goal name and a source category: no URL, contacts, tokens,
  // UTM values or identifiers. No external script is loaded here; the counter must already
  // be present (the isolated stand adds a local imitation of ym, regular pages stay without one).
  function track(goal, options = {}) {
    if (!consentGranted()) return false;
    if (!GOALS.includes(goal)) return false;
    const id = counterId();
    const counter = typeof global.ym === 'function' ? global.ym : null;
    if (id === null || !counter) return false;
    if (global.navigator && global.navigator.onLine === false) return false;
    const segment = normalizeSegment(options.segment);
    const key = `${goal}|${normalizeFlow(options.flow)}`;
    const sent = readSent();
    if (sent.has(key)) return false;
    try { counter(id, 'reachGoal', goal, { segment }); } catch { return false; }
    sent.add(key);
    writeSent(sent);
    return true;
  }

  global.MinutaExternalAnalytics = Object.freeze({
    CONSENT_KEY, SENT_KEY, GOALS, SEGMENTS,
    consentGranted, grantConsent, withdrawConsent, clearSent, normalizeSegment, track
  });
})(typeof window !== 'undefined' ? window : globalThis);
