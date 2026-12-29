// Generated from app.js — do not edit by hand.
// Recreate after app.js changes: node tests/vk-miniapp-test.mjs --write
(function () {
  function install(scope) {
    with (scope) {
function createRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function cleanVisitorSource(value, limit = 80) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function visitorSessionId() {
  const storageKey = `${VISITOR_PRESENCE_KEY}:${requestedOrganizationSlug || 'default'}`;
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (/^[0-9a-f-]{36}$/i.test(saved || '')) return saved;
    const created = createRequestId();
    sessionStorage.setItem(storageKey, created);
    return created;
  } catch { return createRequestId(); }
}

function visitorPresenceAllowed() {
  try { return localStorage.getItem(VISITOR_PRESENCE_OPT_OUT_KEY) !== '1'; }
  catch { return true; }
}

function sourceTitle(value) {
  const key = cleanVisitorSource(value, 32).toLowerCase();
  return ({ telegram:'Telegram', whatsapp:'WhatsApp', vk:'ВКонтакте', yandex:'Яндекс', google:'Google', qr:'QR-код', master:'Ссылка мастера', direct:'Прямой переход' })[key] || cleanVisitorSource(value) || 'Источник скрыт';
}

function detectVisitorSource() {
  const storageKey = `${VISITOR_SOURCE_KEY}:${requestedOrganizationSlug || 'default'}`;
  const queryAttribution = {
    utmSource: cleanVisitorSource(bookingQuery.get('utm_source'), 80).toLowerCase(),
    utmMedium: cleanVisitorSource(bookingQuery.get('utm_medium'), 80).toLowerCase(),
    utmCampaign: cleanVisitorSource(bookingQuery.get('utm_campaign'), 120),
    utmContent: cleanVisitorSource(bookingQuery.get('utm_content'), 120),
    utmTerm: cleanVisitorSource(bookingQuery.get('utm_term'), 120)
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (saved?.label && saved?.kind && !queryAttribution.utmSource) return saved;
  } catch {}
  const source = queryAttribution.utmSource;
  const medium = queryAttribution.utmMedium;
  const campaign = queryAttribution.utmCampaign;
  let result;
  if (source) {
    const kind = source === 'qr' || medium === 'offline' ? 'qr' : ['telegram','whatsapp'].includes(source) || medium === 'messenger' ? 'social' : source === 'vk' || medium === 'social' ? 'social' : ['yandex','google'].includes(source) || medium === 'search' ? 'search' : 'campaign';
    result = { kind, label:`${sourceTitle(source)}${campaign ? ` · ${campaign}` : ''}`, ...queryAttribution, referrerHost:'' };
  } else {
    let referrer = null;
    try { referrer = document.referrer ? new URL(document.referrer) : null; } catch {}
    if (referrer && referrer.hostname !== location.hostname) {
      const host = referrer.hostname.replace(/^www\./, '').slice(0, 80);
      const search = /(^|\.)(yandex\.|google\.)/i.test(host);
      const social = /(^|\.)(t\.me|telegram\.|vk\.|wa\.me|whatsapp\.)/i.test(host);
      result = { kind:search ? 'search' : social ? 'social' : 'referral', label:sourceTitle(search ? (/yandex/i.test(host) ? 'yandex' : 'google') : social ? (/vk/i.test(host) ? 'vk' : /whatsapp|wa\.me/i.test(host) ? 'whatsapp' : 'telegram') : host), ...queryAttribution, referrerHost:host };
    } else result = { kind:'direct', label:'Прямой переход или источник скрыт', ...queryAttribution, referrerHost:'' };
  }
  try { sessionStorage.setItem(storageKey, JSON.stringify(result)); } catch {}
  return result;
}

function trackExternalAnalyticsEvent(eventName) {
  const bridge = window.MinutaExternalAnalytics;
  if (!bridge || typeof bridge.track !== 'function' || !bridge.consentGranted() || !navigator.onLine) return;
  bridge.track(eventName, { segment: detectVisitorSource().kind, flow: visitorSessionId() });
}

const funnelEventRequests = new Map();
function trackBookingFunnelEvent(eventName, { serviceId = '', manageToken = '' } = {}) {
  const allowed = ['page_opened','service_selected','slots_viewed','details_started','booking_created'];
  if (!allowed.includes(eventName)) return Promise.resolve(false);
  const requestKey = `${eventName}:${serviceId}:${manageToken}`;
  if (!funnelEventRequests.has(requestKey)) trackExternalAnalyticsEvent(eventName);
  if (!requestedOrganizationSlug || !visitorPresenceAllowed() || !navigator.onLine) return Promise.resolve(false);
  if (funnelEventRequests.has(requestKey)) return funnelEventRequests.get(requestKey);
  const source = detectVisitorSource();
  const request = db.rpc('track_public_booking_funnel_event', {
    p_slug:requestedOrganizationSlug,
    p_session:visitorSessionId(),
    p_event:eventName,
    p_service:/^[0-9a-f-]{36}$/i.test(serviceId || '') ? serviceId : null,
    p_manage_token:/^[0-9a-f-]{36}$/i.test(manageToken || '') ? manageToken : null,
    p_source_kind:source.kind,
    p_utm_source:source.utmSource || null,
    p_utm_medium:source.utmMedium || null,
    p_utm_campaign:source.utmCampaign || null,
    p_utm_content:source.utmContent || null,
    p_utm_term:source.utmTerm || null,
    p_referrer_host:source.referrerHost || null
  }).then(result => !result.error && result.data === true).catch(() => false);
  funnelEventRequests.set(requestKey, request);
  return request;
}


function loadBookingAttempt() {
  try {
    const attempt = JSON.parse(sessionStorage.getItem(BOOKING_ATTEMPT_KEY) || 'null');
    if (/^[0-9a-f-]{36}$/i.test(attempt?.requestId) && /^[0-9a-f]{64}$/i.test(attempt?.fingerprint)) {
      bookingResultUncertain = true;
      return { requestId:attempt.requestId, fingerprint:attempt.fingerprint, scope:typeof attempt.scope === 'string' ? attempt.scope : undefined };
    }
  } catch {}
  return null;
}

function saveBookingAttempt(attempt) {
  // Persist identity only: never contacts, management tokens or full RPC parameters.
  try { sessionStorage.setItem(BOOKING_ATTEMPT_KEY, JSON.stringify({ requestId:attempt.requestId, fingerprint:attempt.fingerprint, scope:attempt.scope })); } catch {}
}

function bookingScopeKey() {
  return JSON.stringify([requestedOrganizationSlug, state.teamMode, state.organization?.id || '', state.serviceId, state.locationId, state.date, state.time]);
}
function lockBookingContacts(locked) {
  for (const selector of ['#clientName', '#clientPhone', '#bookingBenefitCode']) { const field = $(selector); if (field) field.readOnly = locked; }
}

function restoreBookingRequest() {
  const request = bookingAttempt?.request;
  if (!request || bookingAttempt.detached) return;
  $('#clientName').value = request.p_client_name;
  $('#clientPhone').value = request.p_client_phone;
  $('#bookingBenefitCode').value = request.p_benefit_code || '';
  if (request.p_benefit_code) $('.booking-benefit').open = true;
  state.serviceId = request.p_service;
  state.date = request.p_date;
  state.time = request.p_time.slice(0, 5);
  if (request.p_location) state.locationId = request.p_location;
}
function bookingReplyIsValid(data) {
  return Array.isArray(data) && data.length === 1 && typeof data[0]?.booking_code === 'string' && data[0].booking_code.length > 0
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data[0].manage_token || '');
}
function bookingDefiniteRejection(error) {
  return error?.code === 'P0001' && ['request_id_required', 'invalid_booking_data', 'invalid_client_data',
    'service_unavailable', 'organization_unavailable', 'location_unavailable', 'slot_unavailable',
    'resource_unavailable', 'booking_buffer_conflict', 'invalid_benefit_code', 'benefits_disabled',
    'benefit_code_not_found', 'benefit_client_mismatch', 'benefit_not_available',
    'insufficient_certificate_balance', 'package_service_exhausted', 'visit_pass_not_applicable',
    'booking_already_has_benefit', 'booking_payment_already_started', 'benefit_request_conflict',
    'client_online_booking_blocked'].includes(error.message);
}

async function bookingFingerprint(service, name, phone, benefitCode) {
  const value = JSON.stringify([service.id, state.teamMode ? state.locationId : '', state.date, state.time, name.trim(), phone.replace(/\D/g, ''), String(benefitCode || '').trim().toUpperCase()]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function currentBookingAttempt(service, name, phone, benefitCode) {
  const scope = bookingScopeKey();
  const fingerprint = await bookingFingerprint(service, name, phone, benefitCode);
  if (scope !== bookingScopeKey()) throw new Error('stale_booking_selection');
  if (bookingAttempt && (bookingAttempt.fingerprint !== fingerprint || (bookingAttempt.scope && bookingAttempt.scope !== scope))) {
    throw new Error('booking_attempt_unresolved');
  }
  if (!bookingAttempt) {
    bookingAttempt = { requestId: createRequestId(), fingerprint, scope };
    saveBookingAttempt(bookingAttempt);
  }
  bookingAttempt.detached = false;
  return bookingAttempt;
}

function clearBookingAttempt() {
  bookingAttempt = null;
  bookingResultUncertain = false;
  lockBookingContacts(false);
  try { sessionStorage.removeItem(BOOKING_ATTEMPT_KEY); } catch {}
}


async function submitBooking(event) {
  event.preventDefault();
  if (bookingSubmissionPending) return;
  restoreBookingRequest();
  if (selectionValidationPending && !bookingAttempt) { showError('Подождите, пока выбранное время будет перепроверено.'); return; }
  if (selectionValidationBlocked && !bookingAttempt) { showError('Сначала обновите расписание и перепроверьте выбранное время.'); return; }
  const name = $('#clientName').value.trim();
  const phone = $('#clientPhone').value;
  const benefitCode = ($('#bookingBenefitCode')?.value || '').trim();
  const service = selectedService();
  if (name.length < 2 || phone.replace(/\D/g, '').length !== 11) { showError('Укажите имя и полный номер телефона.'); return; }
  if (!$('#dataConsent').checked) { showError('Подтвердите согласие на обработку данных.'); return; }
  if (!service || !state.time) { showError('Выберите услугу и свободное время.'); return; }
  if (state.teamMode && !state.locations.length) { showError('Запись в филиал пока не активирована. Запись не создана — обновите страницу позже или свяжитесь со специалистом.'); return; }
  if (state.teamMode && !state.locationId) { showError('Выберите филиал для записи.'); return; }
  if (benefitCode && !state.teamMode) { showError('Сертификаты и абонементы доступны только на странице организации. Уберите код или откройте ссылку организации.'); return; }
  if (!navigator.onLine) { showError(bookingAttempt ? 'Нет соединения. Исходный результат ещё не подтверждён — подключитесь к сети для проверки.' : 'Нет соединения с интернетом. Запись не создана — подключитесь к сети и повторите попытку.'); return; }
  const scope = bookingScopeKey(), revision = bookingFormRevision;
  const isCurrent = () => revision === bookingFormRevision && scope === bookingScopeKey();
  const wasUncertain = bookingResultUncertain;
  bookingSubmissionPending = true;
  lockBookingContacts(true);
  updateSubmitAvailability();
  try {
  const attempt = await currentBookingAttempt(service, name, phone, benefitCode);
  if (!isCurrent()) return;
  if (!attempt.request) {
    attempt.rpc = benefitCode ? 'book_minuta_appointment_with_benefit_v115' : (state.teamMode ? 'book_minuta_appointment' : 'book_appointment');
    attempt.request = Object.freeze({ p_request_id: attempt.requestId, p_service:service.id, p_date:state.date, p_time:`${state.time}:00`,
      p_client_name:name, p_client_phone:phone, ...(state.teamMode ? { p_slug:requestedOrganizationSlug, p_location:state.locationId } : {}),
      ...(benefitCode ? { p_benefit_code:benefitCode } : {}) });
  }
  bookingResultUncertain = true;
  const submit = $('#submitBooking');
  submit.disabled = true;
  setSubmitLabel(bookingResultUncertain ? 'Проверяем…' : 'Сохраняем…');
  $('#formError').hidden = true;
  const bookingResult = await db.rpc(attempt.rpc, attempt.request);
  if (!isCurrent()) { bookingResultUncertain = true; return; }
  if (!bookingResult || typeof bookingResult !== 'object') throw new Error('invalid_booking_response');
  const { data, error } = bookingResult;
  setSubmitLabel(bookingResultUncertain ? 'Проверить результат' : 'Подтвердить запись');
  updateSubmitAvailability();
  if (error) {
    const missingTeamBookingRpc = state.teamMode && ['PGRST202', '42883'].includes(error.code) && isMissingRpc(error, attempt.rpc);
    const benefitRejected = ['invalid_benefit_code', 'benefits_disabled', 'benefit_code_not_found', 'benefit_client_mismatch', 'benefit_not_available', 'insufficient_certificate_balance', 'package_service_exhausted', 'visit_pass_not_applicable', 'booking_already_has_benefit', 'booking_payment_already_started', 'benefit_request_conflict'].includes(error.message);
    if (!wasUncertain && missingTeamBookingRpc) {
      clearBookingAttempt();
      showError(benefitCode ? 'Применение сертификата или абонемента пока не активировано. Запись не создана — уберите код или повторите позже.' : 'Запись в филиал пока не активирована. Запись не создана — обновите страницу позже или свяжитесь со специалистом.');
    } else if (!wasUncertain && error.message === 'client_online_booking_blocked') {
      clearBookingAttempt();
      showError('Онлайн-запись для этого номера недоступна. Свяжитесь с организацией — сотрудник сможет записать вас вручную.');
    } else if (benefitCode && bookingDefiniteRejection(error) && benefitRejected) {
      clearBookingAttempt();
      showError('Сертификат или абонемент не подходит: сервер проверил владельца, срок, услугу, оплату и остаток. Проверьте код; если нужна предоплата, обратитесь в организацию или запишитесь без кода.');
    } else if (!wasUncertain && bookingDefiniteRejection(error)) {
      clearBookingAttempt();
      const slotRejected = ['slot_unavailable', 'resource_unavailable', 'booking_buffer_conflict'].includes(error.message);
      showError(slotRejected ? 'Это время больше недоступно. Выберите другое.' : 'Сервер отклонил заявку. Проверьте услугу, филиал и контактные данные.');
      if (slotRejected) await showStep(2);
    } else {
      bookingResultUncertain = true;
      setSubmitLabel('Проверить результат');
      updateSubmitAvailability();
      showError('Сервер не подтвердил результат. Нажмите «Проверить результат»: повторный запрос безопасно вернёт уже созданную запись и не создаст дубль.');
    }
    return;
  }
  const manageToken = data?.[0]?.manage_token;
  if (!bookingReplyIsValid(data)) throw new Error('invalid_booking_response');
  const { data: management, error: managementError } = await db.rpc('get_booking_management', { p_token:manageToken });
  if (!isCurrent()) { bookingResultUncertain = true; return; }
  const current = management?.[0];
  if (managementError || !current || current.booking_code !== data[0].booking_code
    || !['new', 'confirmed', 'cancelled'].includes(current.status)
    || typeof current.booking_date !== 'string' || typeof current.booking_time !== 'string'
    || typeof current.service_name !== 'string') throw new Error('booking_status_unconfirmed');
  if (manageToken) void db.rpc('record_minuta_booking_legal_acceptance_v110', { p_token:manageToken, p_privacy_version:'2026-09-05', p_terms_version:'2026-09-05' }).then(({ error }) => { if (error) console.warn('Legal acceptance was not recorded:', error.message); }).catch(() => {});
  void trackBookingFunnelEvent('booking_created', { serviceId:service.id, manageToken });
  const bookedLocation = state.teamMode ? state.locations.find(item => item.id === state.locationId) : null;
  const currentDate = new Date(`${current.booking_date}T00:00:00`);
  const currentDateLabel = currentDate.toLocaleDateString('ru-RU', { weekday:'short', day:'numeric', month:'long' });
  const cancelled = current.status === 'cancelled';
  const pending = current.status === 'new';
  currentSuccessCalendarEvent = cancelled ? null : buildSuccessCalendarEvent({ service:current.service_name, performer:current.performer_name || 'Мастер', location:bookedLocation?.address || bookedLocation?.name || '', date:current.booking_date, time:current.booking_time, duration:current.duration_minutes, uid:current.booking_code });
  saveClientContact(name, phone);
  clearBookingAttempt();
  $('#bookingFlow').hidden = true;
  $('#success').hidden = false;
  $('#success > small').textContent = cancelled ? 'Статус записи' : pending ? 'Заявка отправлена' : 'Запись подтверждена';
  $('#successTitle').textContent = cancelled ? 'Эта запись уже отменена' : pending ? 'Ожидает подтверждения' : 'До встречи, ' + name.split(/\s+/)[0] + '!';
  $('#success .success-mark').hidden = cancelled || pending;
  $('#saveSuccessCalendar').hidden = cancelled;
  $('#success .telegram-connect-skip').hidden = cancelled || pending;
  const facts = ['Код ' + current.booking_code, bookedLocation?.name];
  if (current.price_rub != null && Number.isFinite(Number(current.price_rub))) facts.push(money(current.price_rub));
  $('#success .success-appointment .local-note').hidden = true;
  $('#successDetails').innerHTML = successDetailsMarkup(current.service_name, current.performer_name || 'Мастер', currentDateLabel, timeRange(current.booking_time.slice(0, 5), current.duration_minutes));
  const receipt = document.createElement('b');
  receipt.textContent = facts.filter(Boolean).join(' · ');
  $('#successDetails').append(receipt);
  if (manageToken) {
    const manageUrl = new URL('booking.html', location.href);
    manageUrl.hash = `token=${encodeURIComponent(manageToken)}`;
    $('#manageBooking').href = manageUrl.href;
    $('#manageBooking').hidden = false;
    $('#telegramConnect').hidden = cancelled;
    if (!cancelled) void Promise.resolve(prepareTelegramAuthorization(manageToken)).catch(() => {});
    await bootstrapClientAccess(manageToken, phone, isCurrent);
    if (!isCurrent()) return;
    if (cancelled) $('#successPayment').hidden = true;
    else {
      const paymentCapability = await getPaymentCapability(manageToken);
      if (!isCurrent()) return;
      renderSuccessPayment(current, paymentCapability, manageToken);
      notifyTelegramEvent('confirmation', manageToken);
    }
  }
  $('.booking-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    if (!isCurrent()) return;
    if (!bookingAttempt && !$('#success').hidden) { showError('Запись найдена, но дополнительные данные не загрузились. Откройте страницу управления записью.'); return; }
    bookingResultUncertain = Boolean(bookingAttempt);
    showError(error?.message === 'booking_attempt_unresolved'
      ? 'Сначала проверьте исходную запись: восстановите ту же услугу, дату, время и контакты. Новая заявка не отправлена. Если данные не помните, уточните результат у специалиста.'
      : 'Не удалось подтвердить результат. Повторите проверку исходной записи; её параметры и номер запроса сохранены.');
  } finally {
    bookingSubmissionPending = false;
    if (isCurrent()) {
      setSubmitLabel(bookingResultUncertain ? 'Проверить результат' : 'Подтвердить запись');
    }
    lockBookingContacts(Boolean(bookingAttempt?.request && !bookingAttempt.detached));
    updateSubmitAvailability();
  }
}


      return { submitBooking, loadBookingAttempt };
    }
  }
  window.MinutaStandBookingApi = Object.freeze({ install });
})();
