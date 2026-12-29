(function () {
  'use strict';

  const vk = window.MinutaVkMiniApp;
  const $ = selector => document.querySelector(selector);

  const VISITOR_PRESENCE_KEY = 'minuta-visitor-presence-v1';
  const VISITOR_SOURCE_KEY = 'minuta-visitor-source-v1';
  const VISITOR_PRESENCE_OPT_OUT_KEY = 'minuta-visitor-presence-opt-out-v1';
  const BOOKING_ATTEMPT_KEY = 'minuta-booking-attempt-v1';
  const JOURNAL_KEY = 'minuta-vk-stand-journal-v1';
  const RPC_LOG_KEY = 'minuta-vk-stand-rpc-v1';
  const EVENTS_KEY = 'minuta-vk-stand-events-v1';
  const ORG = 'trial';
  const VK_LAUNCH = '?vk_app_id=0&vk_user_id=0&vk_language=ru&vk_platform=desktop_web&sign=imitation-only-not-a-real-vk-signature';
  const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001';
  const LOCATION_ID = '00000000-0000-4000-8000-000000000002';
  const SERVICES = Object.freeze([
    Object.freeze({ id: '11111111-1111-4111-8111-111111111111', name: 'Стрижка', minutes: 60 }),
    Object.freeze({ id: '22222222-2222-4222-8222-222222222222', name: 'Окрашивание', minutes: 120 }),
    Object.freeze({ id: '33333333-3333-4333-8333-333333333333', name: 'Уход', minutes: 45 })
  ]);
  const DATES = Object.freeze(['2030-01-15', '2030-01-16']);
  const TIMES = Object.freeze(['10:00', '12:30', '15:00']);

  function readList(key) {
    try {
      const value = JSON.parse(sessionStorage.getItem(key) || '[]');
      return Array.isArray(value) ? value : [];
    } catch { return []; }
  }
  function writeList(key, list) {
    try { sessionStorage.setItem(key, JSON.stringify(list)); } catch {}
  }
  const journal = readList(JOURNAL_KEY);
  const rpcLog = readList(RPC_LOG_KEY);
  const events = readList(EVENTS_KEY);

  const state = {
    teamMode: true,
    organization: { id: ORGANIZATION_ID },
    locations: [{ id: LOCATION_ID, name: 'Синтетический филиал', address: 'ул. Синтетическая, 1' }],
    locationId: LOCATION_ID,
    serviceId: SERVICES[0].id,
    date: DATES[0],
    time: TIMES[0]
  };
  const selectedService = () => SERVICES.find(item => item.id === state.serviceId) || null;
  const form = $('#bookingFlow');
  const formError = $('#formError');
  const submitButton = $('#submitBooking');
  const journalResult = $('#vkJournalResult');
  let scope = null;

  function restoreSelectionFromAttempt() {
    try {
      const attempt = JSON.parse(sessionStorage.getItem(BOOKING_ATTEMPT_KEY) || 'null');
      if (!attempt || !/^[0-9a-f-]{36}$/i.test(attempt.requestId) || typeof attempt.scope !== 'string') return;
      const [slug, teamMode, organizationId, serviceId, locationId, date, time] = JSON.parse(attempt.scope);
      if (slug !== ORG || teamMode !== state.teamMode || organizationId !== ORGANIZATION_ID || locationId !== LOCATION_ID) return;
      if (SERVICES.some(item => item.id === serviceId)) state.serviceId = serviceId;
      if (DATES.includes(date)) state.date = date;
      if (TIMES.includes(time)) state.time = time;
    } catch {}
  }
  function syncControlsFromState() {
    if ($('#vkService') && SERVICES.some(item => item.id === state.serviceId)) $('#vkService').value = state.serviceId;
    if ($('#vkDate') && DATES.includes(state.date)) $('#vkDate').value = state.date;
    if ($('#vkTime') && TIMES.includes(state.time)) $('#vkTime').value = state.time;
  }
  restoreSelectionFromAttempt();
  syncControlsFromState();

  function shortId(id) { return String(id || '').slice(0, 8); }
  function serviceName(id) { return (SERVICES.find(item => item.id === id) || {}).name || 'Услуга'; }
  function fillList(selector, items, format) {
    const list = $(selector);
    if (!list) return;
    list.textContent = '';
    for (const item of items) {
      const entry = document.createElement('li');
      entry.textContent = format(item);
      list.append(entry);
    }
  }
  function renderJournal() {
    const bookCalls = rpcLog.filter(call => call.method === 'book_minuta_appointment');
    const summary = $('#vkJournalSummary');
    if (summary) summary.textContent = `Записей в журнале: ${journal.length}. Вызовов book_minuta_appointment: ${bookCalls.length}.`;
    fillList('#vkJournalRows', journal, row => `${shortId(row.request_id)} · ${serviceName(row.service_id)} · ${row.date} ${row.time} · ${row.status}`);
    fillList('#vkRpcLog', rpcLog, call => call.method === 'track_public_booking_funnel_event'
      ? `track_public_booking_funnel_event · ${call.event}`
      : `${call.method}${call.requestId ? ' · ' + shortId(call.requestId) : ''} · ${call.outcome}`);
    fillList('#vkEventLog', events, event => `${event.p_event} · ${event.p_source_kind} · ${event.p_utm_source}/${event.p_utm_medium}/${event.p_utm_campaign}${event.p_service ? ' · услуга ' + shortId(event.p_service) : ''}`);
  }

  // Synthetic server: journal rows survive reloads through sessionStorage of this tab only.
  const db = {
    async rpc(method, args = {}) {
      if (method === 'book_minuta_appointment' || method === 'book_appointment') {
        const requestId = String(args.p_request_id || '');
        let row = journal.find(item => item.request_id === requestId);
        const created = !row;
        if (created) {
          row = {
            request_id: requestId,
            manage_token: crypto.randomUUID(),
            booking_code: 'vk-' + shortId(requestId),
            service_id: args.p_service,
            date: args.p_date,
            time: String(args.p_time || '').slice(0, 5),
            status: 'confirmed'
          };
          journal.push(row);
          writeList(JOURNAL_KEY, journal);
        }
        const lost = created && $('#vkReplyMode')?.value === 'lost';
        rpcLog.push({ method, requestId, outcome: created ? (lost ? 'создана запись, ответ потерян' : 'создана запись') : 'возвращена существующая запись' });
        writeList(RPC_LOG_KEY, rpcLog);
        renderJournal();
        if (journalResult) journalResult.textContent = lost
          ? `Сервер создал запись ${shortId(requestId)}, но ответ потерян — повторите проверку.`
          : created ? `Создана запись ${shortId(requestId)}.` : `Повтор с тем же requestId ${shortId(requestId)} вернул существующую запись — дубль не создан.`;
        if (lost) throw new Error('synthetic reply lost');
        return { data: [{ booking_code: row.booking_code, manage_token: row.manage_token }] };
      }
      if (method === 'get_booking_management') {
        const row = journal.find(item => item.manage_token === args.p_token);
        rpcLog.push({ method, outcome: row ? 'статус подтверждён' : 'запись не найдена' });
        writeList(RPC_LOG_KEY, rpcLog);
        renderJournal();
        if (!row) return { data: null, error: { message: 'not_found' } };
        const service = SERVICES.find(item => item.id === row.service_id);
        return { data: [{
          booking_code: row.booking_code,
          status: row.status,
          booking_date: row.date,
          booking_time: `${row.time}:00`,
          service_name: service?.name || 'Услуга',
          performer_name: 'Синтетический мастер',
          duration_minutes: service?.minutes || 60
        }] };
      }
      if (method === 'record_minuta_booking_legal_acceptance_v110') {
        rpcLog.push({ method, outcome: 'принятие записано' });
        writeList(RPC_LOG_KEY, rpcLog);
        renderJournal();
        return { error: null };
      }
      if (method === 'track_public_booking_funnel_event') {
        events.push({
          p_event: args.p_event,
          p_source_kind: args.p_source_kind,
          p_utm_source: args.p_utm_source,
          p_utm_medium: args.p_utm_medium,
          p_utm_campaign: args.p_utm_campaign,
          p_service: args.p_service || ''
        });
        writeList(EVENTS_KEY, events);
        rpcLog.push({ method, outcome: 'событие воронки', event: args.p_event });
        writeList(RPC_LOG_KEY, rpcLog);
        renderJournal();
        return { data: true };
      }
      rpcLog.push({ method, outcome: 'неизвестный вызов' });
      writeList(RPC_LOG_KEY, rpcLog);
      renderJournal();
      throw new Error('unexpected RPC: ' + method);
    }
  };

  function showError(message) {
    if (formError) { formError.textContent = message; formError.hidden = false; }
  }
  function setSubmitLabel(text) { if (submitButton) submitButton.textContent = text; }
  function updateSubmitAvailability() {
    if (submitButton) submitButton.disabled = Boolean(scope && scope.bookingSubmissionPending);
  }

  function boot() {
    scope = {
      VISITOR_PRESENCE_KEY,
      VISITOR_SOURCE_KEY,
      VISITOR_PRESENCE_OPT_OUT_KEY,
      BOOKING_ATTEMPT_KEY,
      requestedOrganizationSlug: ORG,
      bookingQuery: new URLSearchParams(`org=${ORG}&utm_source=vk&utm_medium=social&utm_campaign=mini_app`),
      state,
      selectedService,
      db,
      bookingAttempt: null,
      bookingResultUncertain: false,
      bookingSubmissionPending: false,
      bookingFormRevision: 1,
      selectionValidationBlocked: false,
      selectionValidationPending: false,
      currentSuccessCalendarEvent: null,
      $: selector => selector === '.booking-card' ? $('#vkStand') : $(selector),
      showError,
      setSubmitLabel,
      updateSubmitAvailability,
      buildSuccessCalendarEvent: fields => ({ uid: fields.uid, date: fields.date, time: String(fields.time || '').slice(0, 5) }),
      money: value => String(value)+' ₽',
      saveClientContact: () => {},
      successDetailsMarkup: (service, performer, dateLabel, range) => `${service} · ${performer} · ${dateLabel} · ${range}`,
      timeRange: (time, duration) => {
        const [hours, minutes] = String(time).split(':').map(Number);
        const end = hours * 60 + minutes + Number(duration || 0);
        return `${time}–${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
      },
      prepareTelegramAuthorization: () => Promise.resolve(),
      bootstrapClientAccess: async () => {},
      getPaymentCapability: async () => null,
      renderSuccessPayment: () => {},
      notifyTelegramEvent: () => {}
    };
    const api = window.MinutaStandBookingApi.install(scope);
    scope.bookingAttempt = api.loadBookingAttempt();
    setSubmitLabel(scope.bookingResultUncertain ? 'Проверить результат' : 'Подтвердить запись');
    updateSubmitAvailability();
    renderJournal();

    form?.addEventListener('submit', async event => {
      event.preventDefault();
      if (!scope) return;
      if (formError) formError.hidden = true;
      try { await api.submitBooking(event); }
      catch (error) { showError('Сбой на стенде: ' + (error?.message || error)); }
      const success = $('#success');
      if (success && !success.hidden && journalResult) {
        journalResult.textContent = `Запись подтверждена: «${$('#successTitle')?.textContent || ''}». Код: ${journal.at(-1)?.booking_code || ''}.`;
      }
      renderJournal();
    });
  }

  function renderLaunch() {
    const launchState = $('#vkLaunchState');
    if (!launchState) return;
    const launch = vk.detectLaunch(location.search);
    launchState.textContent = launch.inVk
      ? `Запуск из VK (имитация): приложение ${launch.appId} · язык ${launch.lang || '—'} · платформа ${launch.platform || '—'} · подпись есть (имитация).`
      : launch.appId
        ? 'Есть vk_app_id без подписи — запуск из VK не подтверждён.'
        : 'Параметры запуска VK не обнаружены. Нажмите «Имитировать запуск из VK».';
  }

  function simulatedBridge(mode) {
    if (mode === 'missing') return null;
    return {
      send(action) {
        if (mode === 'reject') return Promise.reject(new Error('synthetic bridge failure: ' + action));
        if (mode === 'decline') return Promise.resolve({ result: false });
        return Promise.resolve({ result: true });
      }
    };
  }

  $('#vkLaunchSim')?.addEventListener('click', () => {
    history.replaceState(null, '', VK_LAUNCH);
    renderLaunch();
  });

  let initPending = false;
  $('#vkInit')?.addEventListener('click', async () => {
    if (initPending) return;
    initPending = true;
    const initState = $('#vkInitState');
    const linkState = $('#vkLinkState');
    const mode = $('#vkBridgeMode')?.value || 'accept';
    if (linkState) linkState.hidden = true;
    if (initState) initState.textContent = 'Ждём ответ моста VK Bridge…';
    try {
      const result = await vk.initVkApp({ bridge: simulatedBridge(mode), timeoutMs: 3000 });
      if (result.ok) {
        if (initState) initState.textContent = 'Мост принял VKWebAppInit — приложение инициализировано (имитация).';
        if (linkState) linkState.hidden = false;
        if ($('#vkLink')) $('#vkLink').textContent = vk.bookingPath(ORG);
      } else {
        const reason = {
          declined: 'Мост отклонил VKWebAppInit (result: false). Запись не открыта.',
          bridge_error: 'Мост вернул ошибку. Запись не открыта.',
          bridge_unavailable: 'Мост VK недоступен. Запись не открыта.',
          timeout: 'Мост не ответил вовремя. Запись не открыта.'
        }[result.reason] || 'Инициализация не прошла.';
        if (initState) initState.textContent = reason;
      }
    } finally {
      initPending = false;
    }
  });

  for (const [selector, field] of [['#vkService', 'serviceId'], ['#vkDate', 'date'], ['#vkTime', 'time']]) {
    $(selector)?.addEventListener('change', event => {
      state[field] = event.target.value;
      if (scope) scope.bookingFormRevision += 1;
    });
  }

  $('#vkReload')?.addEventListener('click', () => location.reload());

  $('#vkReset')?.addEventListener('click', () => {
    for (const key of [BOOKING_ATTEMPT_KEY, JOURNAL_KEY, RPC_LOG_KEY, EVENTS_KEY, `${VISITOR_SOURCE_KEY}:${ORG}`, `${VISITOR_PRESENCE_KEY}:${ORG}`]) {
      try { sessionStorage.removeItem(key); } catch {}
    }
    location.reload();
  });

  renderLaunch();
  try { boot(); }
  catch (error) { showError('Стенд не запустился: ' + (error?.message || error)); }
})();
