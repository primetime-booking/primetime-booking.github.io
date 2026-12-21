(function () {
  'use strict';

  const global = typeof window !== 'undefined' ? window : globalThis;
  const ORG_SLUG = /^[a-z0-9][a-z0-9-]{2,62}$/;
  const APP_ID = /^\d{1,12}$/;
  const SIGN = /^[A-Za-z0-9_\-+/=]{16,256}$/;
  const LANGUAGE = /^[a-z]{2,3}$/i;
  const PLATFORM = /^[a-z0-9_]{1,24}$/;
  const UTM = Object.freeze({ utm_source: 'vk', utm_medium: 'social', utm_campaign: 'mini_app' });
  const UTM_KEYS = Object.keys(UTM);

  function clean(value, pattern, limit) {
    const text = String(value || '').trim();
    return pattern.test(text) ? text.slice(0, limit) : '';
  }

  // Only non-identifying launch fields are read; user ids, signature and other VK params never leave the query.
  function detectLaunch(search = '') {
    const query = search instanceof URLSearchParams ? search : new URLSearchParams(String(search || ''));
    const appId = clean(query.get('vk_app_id'), APP_ID, 12);
    const signed = Boolean(String(query.get('sign') || '').trim()) && SIGN.test(String(query.get('sign') || '').trim());
    const lang = clean(query.get('vk_language'), LANGUAGE, 3).toLowerCase();
    const platform = clean(query.get('vk_platform'), PLATFORM, 24);
    return Object.freeze({ inVk: Boolean(appId && signed), signed, appId, lang, platform });
  }

  function bookingPath(org) {
    const slug = typeof org === 'string' ? org.trim() : '';
    if (!ORG_SLUG.test(slug)) throw new Error('invalid_org_slug');
    return `index.html?org=${encodeURIComponent(slug)}&utm_source=${UTM.utm_source}&utm_medium=${UTM.utm_medium}&utm_campaign=${UTM.utm_campaign}`;
  }

  function bookingUrl(org, base = (typeof location !== 'undefined' ? location.href : '')) {
    return new URL(bookingPath(org), base);
  }

  // Bare links opened from VK get the VK marks; explicit UTM marks of the link stay untouched.
  function attributedHref(href) {
    const url = new URL(String(href || ''));
    if (UTM_KEYS.some(key => url.searchParams.has(key))) return url.href;
    for (const key of UTM_KEYS) url.searchParams.set(key, UTM[key]);
    return url.href;
  }

  async function initVkApp({ bridge = null, timeoutMs = 5000 } = {}) {
    const target = bridge || global.vkBridge || null;
    if (!target || typeof target.send !== 'function') return Object.freeze({ ok: false, reason: 'bridge_unavailable' });
    let timer = null;
    try {
      const call = Promise.resolve().then(() => target.send('VKWebAppInit'));
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('vk_init_timeout'), { code: 'timeout' })), Math.max(1, Number(timeoutMs) || 5000));
      });
      const result = await Promise.race([call, timeout]);
      if (result && (result.result === false || result.error)) return Object.freeze({ ok: false, reason: 'declined' });
      return Object.freeze({ ok: true });
    } catch (error) {
      return Object.freeze({ ok: false, reason: error && error.code === 'timeout' ? 'timeout' : 'bridge_error' });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Attribution is applied before the first await so app.js (a later deferred script) reads the marks.
  async function startFromVk({
    search = typeof location !== 'undefined' ? location.search : '',
    href = typeof location !== 'undefined' ? location.href : '',
    replace = null,
    bridge = null,
    timeoutMs = 5000
  } = {}) {
    const launch = detectLaunch(search);
    if (!launch.inVk) return Object.freeze({ inVk: false, attributed: false, init: null });
    let attributed = false;
    const apply = replace || (typeof history !== 'undefined' && typeof history.replaceState === 'function'
      ? next => history.replaceState(history.state, '', next)
      : null);
    if (apply && href) {
      try {
        const next = attributedHref(href);
        if (next !== href) { apply(next); attributed = true; }
      } catch { attributed = false; }
    }
    const init = await initVkApp({ bridge, timeoutMs });
    return Object.freeze({ inVk: true, attributed, init });
  }

  global.MinutaVkMiniApp = Object.freeze({ attributedHref, bookingPath, bookingUrl, detectLaunch, initVkApp, startFromVk });

  if (typeof document !== 'undefined' && typeof location !== 'undefined' && typeof history !== 'undefined') {
    void startFromVk();
  }
})();
