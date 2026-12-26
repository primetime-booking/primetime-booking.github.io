(function () {
  'use strict';

  const bridge = window.MinutaExternalAnalytics;
  const counterCalls = [];
  let transportGate = null;

  // Local imitation of the bridge transport for the isolated stand only.
  // No iframe, external script or network request is created here.
  window.MinutaYandexMetrikaTransport = {
    setGate(fn) { transportGate = typeof fn === 'function' ? fn : null; },
    sync() {},
    sendGoal(goal, segment) {
      if (transportGate && transportGate()) counterCalls.push({ goal, segment });
      return true;
    }
  };

  const $ = selector => document.querySelector(selector);
  const consentState = $('#standConsentState');
  const summary = $('#standSummary');
  const result = $('#standResult');
  const log = $('#standCounterLog');
  const segmentSelect = $('#standSegment');
  const flowInput = $('#standFlow');
  let rendered = 0;

  function render() {
    if (consentState) {
      const state = bridge.consentState();
      consentState.textContent = state === 'granted'
        ? 'Согласие дано в этой вкладке до её закрытия. События уходят только в локальную имитацию.'
        : state === 'uncertain' || state === 'cleanup_failed'
          ? 'Согласие не снято полностью. Отправка заблокирована, нажмите «Отозвать согласие» повторно.'
          : 'Согласие не дано. Внешние события не отправляются.';
    }
    if (summary) summary.textContent = `Вызовов счётчика: ${counterCalls.length}.`;
    if (log) {
      while (rendered < counterCalls.length) {
        const call = counterCalls[rendered++];
        const item = document.createElement('li');
        item.textContent = `${call.goal} · ${call.segment}`;
        log.append(item);
      }
    }
  }

  async function send(goal) {
    const accepted = await bridge.track(goal, {
      segment: segmentSelect?.value || 'direct',
      flow: flowInput?.value || 'control-1'
    });
    render();
    return accepted;
  }

  $('#standGrant')?.addEventListener('click', () => {
    bridge.grantConsent();
    if (result) result.textContent = '';
    render();
  });

  $('#standWithdraw')?.addEventListener('click', () => {
    const ok = bridge.withdrawConsent();
    if (result) result.textContent = ok
      ? 'Согласие отозвано, список учтённых целей очищен.'
      : 'Отзыв не завершён: отправка заблокирована, нажмите отзыв повторно.';
    render();
  });

  $('#standReset')?.addEventListener('click', () => {
    const ok = bridge.withdrawConsent();
    if (ok) counterCalls.length = 0;
    rendered = counterCalls.length;
    if (log) {
      log.textContent = '';
      for (const call of counterCalls) {
        const item = document.createElement('li');
        item.textContent = `${call.goal} · ${call.segment}`;
        log.append(item);
      }
    }
    if (result) result.textContent = ok
      ? 'Стенд сброшен: согласие, дедупликация и журнал пусты.'
      : 'Не удалось полностью снять согласие в браузере. Повторите отзыв.';
    render();
  });

  $('#standControl')?.addEventListener('click', async () => {
    let sent = 0;
    for (const goal of bridge.GOALS) if (await send(goal)) sent += 1;
    const duplicate = await send('booking_created');
    if (result) {
      result.textContent = duplicate
        ? 'Повтор booking_created неожиданно прошёл.'
        : `Отправлено ${sent} из 6 вызовов контрольного перехода, повтор booking_created подавлен.`;
    }
    render();
  });

  for (const button of document.querySelectorAll('[data-stand-goal]')) {
    button.addEventListener('click', async () => {
      const accepted = await send(button.dataset.standGoal);
      if (result) result.textContent = accepted ? `Цель ${button.dataset.standGoal} отправлена.` : `Цель ${button.dataset.standGoal} не отправлена: нет согласия или это дубль.`;
    });
  }

  render();
})();
