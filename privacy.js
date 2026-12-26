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

let externalAnalyticsError = '';

function externalAnalyticsUiState() {
  const bridge = externalAnalyticsBridge();
  if (!bridge) return 'denied';
  if (typeof bridge.consentState === 'function') return bridge.consentState();
  return bridge.consentGranted() ? 'granted' : 'denied';
}

function renderExternalAnalyticsChoice() {
  if (!externalAnalyticsToggle || !externalAnalyticsState) return;
  const state = externalAnalyticsUiState();
  externalAnalyticsToggle.setAttribute('aria-pressed', String(state === 'granted'));
  externalAnalyticsToggle.setAttribute('data-external-analytics-consent', state);
  if (state === 'granted') externalAnalyticsToggle.textContent = 'Отозвать согласие на Яндекс.Метрику';
  else if (state === 'uncertain') externalAnalyticsToggle.textContent = 'Повторить отзыв';
  else if (state === 'cleanup_failed') externalAnalyticsToggle.textContent = 'Повторить очистку';
  else externalAnalyticsToggle.textContent = 'Разрешить Яндекс.Метрику';

  if (state === 'granted') {
    externalAnalyticsState.textContent = 'Яндекс.Метрика разрешена только в этой вкладке до закрытия вкладки или браузера.';
  } else if (state === 'uncertain') {
    externalAnalyticsState.textContent = 'Не удалось полностью снять согласие. Запросы к Метрике заблокированы; нажмите «Повторить отзыв».';
  } else if (state === 'cleanup_failed') {
    externalAnalyticsState.textContent = 'Согласие снято, но локальные данные очистились не полностью. Запросы заблокированы; нажмите «Повторить очистку».';
  } else {
    externalAnalyticsState.textContent = 'Яндекс.Метрика отключена. Запросы к ней не отправляются.';
  }

  if (externalAnalyticsError) externalAnalyticsState.setAttribute('data-external-analytics-error', externalAnalyticsError);
  else externalAnalyticsState.removeAttribute('data-external-analytics-error');
}

externalAnalyticsToggle?.addEventListener('click', () => {
  const bridge = externalAnalyticsBridge();
  if (!bridge) return;
  externalAnalyticsError = '';
  const previous = externalAnalyticsUiState();
  const ok = previous !== 'denied' ? bridge.withdrawConsent() : bridge.grantConsent();
  if (!ok) {
    externalAnalyticsError = previous !== 'denied'
      ? 'Отзыв выполнен не полностью. Отправка уже заблокирована, но настройки браузера нужно очистить повторным нажатием.'
      : 'Браузер не позволил сохранить согласие. Изменения не применены — попробуйте ещё раз.';
  }
  renderExternalAnalyticsChoice();
});

if (visitorPresenceToggle && visitorPresenceState) renderVisitorPresenceChoice();
if (externalAnalyticsToggle && externalAnalyticsState) {
  renderExternalAnalyticsChoice();
  const bridge = externalAnalyticsBridge();
  if (bridge && typeof bridge.subscribe === 'function') bridge.subscribe(renderExternalAnalyticsChoice);
}
