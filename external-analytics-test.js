(function () {
  'use strict';

  const bridge = window.MinutaExternalAnalytics;
  const counterCalls = [];

  // Local imitation of a counter reachGoal call for the isolated stand only.
  // No external script is loaded, requested or referenced here.
  window.MINUTA_ANALYTICS_COUNTER_ID = 'test';
  window.ym = function (id, method, goal, params) {
    if (method !== 'reachGoal') return;
    counterCalls.push({ id, method, goal, segment: params && params.segment });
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
      consentState.textContent = bridge.consentGranted()
        ? 'Согласие дано. События уходят в имитацию счётчика.'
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

  function send(goal) {
    const accepted = bridge.track(goal, {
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
    bridge.withdrawConsent();
    if (result) result.textContent = 'Согласие отозвано, список учтённых целей очищен.';
    render();
  });

  $('#standReset')?.addEventListener('click', () => {
    bridge.withdrawConsent();
    counterCalls.length = 0;
    rendered = 0;
    if (log) log.textContent = '';
    if (result) result.textContent = 'Стенд сброшен: согласие, дедупликация и журнал пусты.';
    render();
  });

  $('#standControl')?.addEventListener('click', () => {
    let sent = 0;
    for (const goal of bridge.GOALS) if (send(goal)) sent += 1;
    const duplicate = send('booking_created'); // repeated goal in the same flow must be suppressed
    if (result) {
      result.textContent = duplicate
        ? 'Повтор booking_created неожиданно прошёл.'
        : `Отправлено ${sent} из 6 вызовов контрольного перехода, повтор booking_created подавлен.`;
    }
    render();
  });

  for (const button of document.querySelectorAll('[data-stand-goal]')) {
    button.addEventListener('click', () => {
      const accepted = send(button.dataset.standGoal);
      if (result) result.textContent = accepted ? `Цель ${button.dataset.standGoal} отправлена.` : `Цель ${button.dataset.standGoal} не отправлена: нет согласия или это дубль.`;
    });
  }

  render();
})();
