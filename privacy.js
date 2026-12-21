const VISITOR_PRESENCE_OPT_OUT_KEY = 'minuta-visitor-presence-opt-out-v1';
const visitorPresenceToggle = document.querySelector('#visitorPresenceToggle');
const visitorPresenceState = document.querySelector('#visitorPresenceState');
const externalAnalyticsToggle = document.querySelector('#externalAnalyticsToggle');
const externalAnalyticsState = document.querySelector('#externalAnalyticsState');

function visitorPresenceDisabled() {
  try { return localStorage.getItem(VISITOR_PRESENCE_OPT_OUT_KEY) === '1'; }
  catch { return false; }
}

function renderVisitorPresenceChoice() {
  const disabled = visitorPresenceDisabled();
  visitorPresenceToggle.textContent = disabled ? 'Разрешить учёт посещений' : 'Отключить учёт посещений';
  visitorPresenceToggle.setAttribute('aria-pressed', String(disabled));
  visitorPresenceState.textContent = disabled
    ? 'Учёт посещений отключён в этом браузере.'
    : 'Учёт посещений разрешён в этом браузере.';
}

visitorPresenceToggle?.addEventListener('click', () => {
  try {
    if (visitorPresenceDisabled()) localStorage.removeItem(VISITOR_PRESENCE_OPT_OUT_KEY);
    else {
      localStorage.setItem(VISITOR_PRESENCE_OPT_OUT_KEY, '1');
      Object.keys(localStorage).filter(key => key.startsWith('minuta-visitor-first-source-v1:')).forEach(key => localStorage.removeItem(key));
      Object.keys(sessionStorage).filter(key => key.startsWith('minuta-visitor-presence-v1:') || key.startsWith('minuta-visitor-source-v1:')).forEach(key => sessionStorage.removeItem(key));
    }
  } catch {}
  renderVisitorPresenceChoice();
});

function externalAnalyticsBridge() {
  return window.MinutaExternalAnalytics || null;
}

function renderExternalAnalyticsChoice() {
  if (!externalAnalyticsToggle || !externalAnalyticsState) return;
  const granted = Boolean(externalAnalyticsBridge()?.consentGranted?.());
  externalAnalyticsToggle.textContent = granted ? 'Отозвать согласие' : 'Разрешить внешнюю аналитику';
  externalAnalyticsToggle.setAttribute('aria-pressed', String(granted));
  externalAnalyticsState.textContent = granted
    ? 'Внешняя аналитика разрешена в этом браузере.'
    : 'Внешняя аналитика отключена в этом браузере.';
}

externalAnalyticsToggle?.addEventListener('click', () => {
  const bridge = externalAnalyticsBridge();
  if (!bridge) return;
  if (bridge.consentGranted()) bridge.withdrawConsent();
  else bridge.grantConsent();
  renderExternalAnalyticsChoice();
});

if (visitorPresenceToggle && visitorPresenceState) renderVisitorPresenceChoice();
if (externalAnalyticsToggle && externalAnalyticsState) renderExternalAnalyticsChoice();
