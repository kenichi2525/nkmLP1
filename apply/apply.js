/**
 * ふらっとなかめ 独立申込フォーム ロジック
 * - GAS doGet / doPost 連携（未設定時はダミーデータ＆モック送信）
 * - リピーター向け localStorage 自動復元（日程・同意は保存しない）
 * - UTMパラメータ取得・セッション保持・送信payload連携
 * - GA4 カスタムイベント発火ラッパー（window.gtag 存在時のみ安全に実行）
 */

// =========================================================================
// 設定エリア（デプロイ後にここを差し替えてください）
// =========================================================================
const GAS_ENDPOINT_URL = 'https://script.google.com/macros/s/AKfycbwDgd02hvTHh2SUdNkxBltdWVUxA777Tabd8L8HB6ilsjO4NTPtchjbnrR5uHyGjzZATA/exec';

const STORAGE_KEY_PROFILE = 'furatto_nakame_apply_profile_v1';
const STORAGE_KEY_UTM = 'furatto_nakame_utm_v1';
const STORAGE_KEY_EVENTS = 'furatto_nakame_events_cache_v1';
const EVENTS_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7日
const PLACEHOLDER_URL = 'ここにGASのWebアプリURLを貼る';

// GAS URL未設定時の動作テスト用ダミー日程（残席3パターン網羅）
const DUMMY_EVENTS = [
  {
    eventId: 'EVT-2026-01A',
    dateLabel: '2026年1月18日（日）',
    time: '14:00〜16:00',
    venue: '中目黒 カフェスペース（駅徒歩5分）',
    capacity: 10,
    remaining: 6,
  },
  {
    eventId: 'EVT-2026-01B',
    dateLabel: '2026年1月25日（日）',
    time: '14:00〜16:00',
    venue: '中目黒 ラウンジA',
    capacity: 8,
    remaining: 2,
  },
  {
    eventId: 'EVT-2026-02A',
    dateLabel: '2026年2月8日（日）',
    time: '14:00〜16:00',
    venue: '中目黒 カフェスペース（駅徒歩5分）',
    capacity: 8,
    remaining: 0,
  },
];

// =========================================================================
// 状態管理
// =========================================================================
const isMockMode =
  !GAS_ENDPOINT_URL ||
  GAS_ENDPOINT_URL.trim() === '' ||
  GAS_ENDPOINT_URL.trim() === PLACEHOLDER_URL;

let eventsData = [];
let hasFormStarted = false;
let isRepeatUser = false;
let currentUtm = { utm_source: '', utm_content: '', utm_medium: '' };

// =========================================================================
// GA4 安全ラッパー
// =========================================================================
function trackEvent(eventName, params = {}) {
  try {
    if (typeof window.gtag === 'function') {
      window.gtag('event', eventName, params);
    } else {
      // gtag未設定環境（開発・検証時）の確認用ログ
      console.info('[GA4 event (gtag not loaded)]', eventName, params);
    }
  } catch (err) {
    console.warn('GA4 tracking error:', err);
  }
}

// =========================================================================
// UTMパラメータ取得 & sessionStorage 保持
// =========================================================================
function initUtmParams() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = {
    utm_source: params.get('utm_source') || '',
    utm_content: params.get('utm_content') || '',
    utm_medium: params.get('utm_medium') || '',
  };

  let saved = { utm_source: '', utm_content: '', utm_medium: '' };
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY_UTM);
    if (raw) {
      saved = JSON.parse(raw);
    }
  } catch (_) {
    // sessionStorage 無効環境は無視
  }

  const hasUrlUtm = Boolean(
    fromUrl.utm_source || fromUrl.utm_content || fromUrl.utm_medium
  );

  currentUtm = hasUrlUtm ? fromUrl : {
    utm_source: saved.utm_source || '',
    utm_content: saved.utm_content || '',
    utm_medium: saved.utm_medium || '',
  };

  if (hasUrlUtm) {
    try {
      sessionStorage.setItem(STORAGE_KEY_UTM, JSON.stringify(currentUtm));
    } catch (_) {
      // 無視
    }
  }
}

// =========================================================================
// localStorage（リピーター向け自動入力）
// =========================================================================
function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROFILE);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    return {
      nickname: typeof data.nickname === 'string' ? data.nickname : '',
      email: typeof data.email === 'string' ? data.email : '',
      roles: Array.isArray(data.roles) ? data.roles : [],
      roleOther: typeof data.roleOther === 'string' ? data.roleOther : '',
    };
  } catch (_) {
    return null;
  }
}

function saveProfile(profile) {
  try {
    localStorage.setItem(
      STORAGE_KEY_PROFILE,
      JSON.stringify({
        nickname: profile.nickname,
        email: profile.email,
        roles: profile.roles,
        roleOther: profile.roleOther,
      })
    );
  } catch (_) {
    // 容量不足・プライベートモード等では無視
  }
}

function clearProfile() {
  try {
    localStorage.removeItem(STORAGE_KEY_PROFILE);
  } catch (_) {
    // 無視
  }
}

// =========================================================================
// DOM要素取得
// =========================================================================
document.addEventListener('DOMContentLoaded', () => {
  const formSection = document.getElementById('formSection');
  const completeSection = document.getElementById('completeSection');
  const form = document.getElementById('applyForm');
  const step1 = document.getElementById('step1');
  const step2 = document.getElementById('step2');
  const stepLabel1 = document.getElementById('stepLabel1');
  const stepLabel2 = document.getElementById('stepLabel2');
  const stepProgressBar = document.getElementById('stepProgressBar');
  const stepSelectionSummary = document.getElementById('stepSelectionSummary');
  const nextStepBtn = document.getElementById('nextStepBtn');
  const prevStepBtn = document.getElementById('prevStepBtn');
  const demoModeBadge = document.getElementById('demoModeBadge');
  const repeatBanner = document.getElementById('repeatBanner');
  const clearProfileBtn = document.getElementById('clearProfileBtn');
  const scheduleContainer = document.getElementById('scheduleContainer');
  const nicknameInput = document.getElementById('nickname');
  const emailInput = document.getElementById('email');
  const roleCheckboxes = Array.from(
    document.querySelectorAll('input[name="roles"]')
  );
  const roleOtherCheckbox = document.getElementById('roleOtherCheckbox');
  const roleOtherWrapper = document.getElementById('roleOtherWrapper');
  const roleOtherInput = document.getElementById('roleOther');
  const participationCountRadios = Array.from(
    document.querySelectorAll('input[name="participationCount"]')
  );
  const countFirstRadio = document.getElementById('countFirstRadio');
  const participationReasonWrapper = document.getElementById('participationReasonWrapper');
  const participationReasonInput = document.getElementById('participationReason');
  const agreedCheckbox = document.getElementById('agreed');
  const submitBtn = document.getElementById('submitBtn');
  const formGlobalError = document.getElementById('formGlobalError');
  const summaryList = document.getElementById('summaryList');
  const backToFormBtn = document.getElementById('backToFormBtn');

  // 初期化
  initUtmParams();
  if (isMockMode && demoModeBadge) {
    demoModeBadge.hidden = false;
  }

  // リピーター自動復元
  restoreProfileFromStorage();

  // 日程データ取得
  fetchSchedules();

  // -----------------------------------------------------------------------
  // イベントリスナー
  // -----------------------------------------------------------------------

  // フォーム初回操作（form_start）
  form.addEventListener('change', fireFormStartOnce);
  form.addEventListener('input', fireFormStartOnce);

  // 「その他」職種欄の開閉
  roleOtherCheckbox.addEventListener('change', () => {
    toggleRoleOtherField(roleOtherCheckbox.checked, true);
    if (!roleOtherCheckbox.checked) {
      clearFieldError('roleOther');
    }
  });

  // 「参加回数」選択時（「初めて」のみ参加理由欄を開閉）
  participationCountRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      clearFieldError('participationCount');
      const isFirst = Boolean(countFirstRadio && countFirstRadio.checked);
      toggleParticipationReasonField(isFirst, isFirst);
      if (!isFirst) {
        clearFieldError('participationReason');
      }
    });
  });

  // 入力変更時に該当エラーを解除
  nicknameInput.addEventListener('input', () => clearFieldError('nickname'));
  emailInput.addEventListener('input', () => clearFieldError('email'));
  roleOtherInput.addEventListener('input', () => clearFieldError('roleOther'));
  participationReasonInput.addEventListener('input', () => clearFieldError('participationReason'));
  agreedCheckbox.addEventListener('change', () => clearFieldError('agreed'));
  roleCheckboxes.forEach((cb) => {
    cb.addEventListener('change', () => clearFieldError('roles'));
  });
  scheduleContainer.addEventListener('change', (e) => {
    if (e.target && e.target.name === 'eventId') {
      clearFieldError('eventId');
    }
  });

  // 「次へ進む」ボタン（ステップ1 → ステップ2）
  nextStepBtn.addEventListener('click', () => {
    clearAllErrors();
    fireFormStartOnce();

    const payload = collectPayload();
    const step1Error = validateStep1(payload);
    if (step1Error) {
      showFieldError(step1Error.field, step1Error.message);
      trackEvent('form_submit_error', {
        error_type: step1Error.errorType,
      });
      focusErrorElement(step1Error.field);
      return;
    }

    renderSelectionSummary(payload);
    goToStep(2);
  });

  // 「← 日程・職種の選択に戻る」ボタン（ステップ2 → ステップ1）
  prevStepBtn.addEventListener('click', () => {
    clearAllErrors();
    goToStep(1);
  });

  // 「入力をクリア」ボタン
  clearProfileBtn.addEventListener('click', () => {
    clearProfile();
    isRepeatUser = false;
    nicknameInput.value = '';
    emailInput.value = '';
    roleCheckboxes.forEach((cb) => {
      cb.checked = false;
    });
    roleOtherInput.value = '';
    toggleRoleOtherField(false, false);
    participationCountRadios.forEach((radio) => {
      radio.checked = false;
    });
    participationReasonInput.value = '';
    toggleParticipationReasonField(false, false);
    repeatBanner.hidden = true;
    clearAllErrors();
    goToStep(1);
  });

  // フォーム送信
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAllErrors();

    const payload = collectPayload();
    const step1Error = validateStep1(payload);
    if (step1Error) {
      goToStep(1);
      showFieldError(step1Error.field, step1Error.message);
      trackEvent('form_submit_error', {
        error_type: step1Error.errorType,
      });
      focusErrorElement(step1Error.field);
      return;
    }

    const step2Error = validateStep2(payload);
    if (step2Error) {
      showFieldError(step2Error.field, step2Error.message);
      trackEvent('form_submit_error', {
        error_type: step2Error.errorType,
      });
      focusErrorElement(step2Error.field);
      return;
    }

    setSubmitting(true);
    try {
      await submitApplication(payload);

      // 次回以降のために localStorage 保存（日程と同意は保存しない）
      saveProfile({
        nickname: payload.nickname,
        email: payload.email,
        roles: payload.roles,
        roleOther: payload.roleOther,
      });

      // GA4 主要コンバージョンイベント
      trackEvent('generate_lead', {
        event_id: payload.eventId,
        utm_source: payload.utm_source,
        utm_content: payload.utm_content,
        is_repeat: isRepeatUser,
      });

      // 完了画面へ切り替え
      renderCompleteScreen(payload);
    } catch (err) {
      console.error('Submit error:', err);
      formGlobalError.textContent =
        '送信に失敗しました。通信環境をご確認のうえ、しばらくしてから再度お試しください。';
      formGlobalError.hidden = false;
      trackEvent('form_submit_error', {
        error_type: 'network',
      });
    } finally {
      setSubmitting(false);
    }
  });

  // 完了画面から「別の回に申し込む」
  backToFormBtn.addEventListener('click', () => {
    completeSection.hidden = true;
    formSection.hidden = false;
    agreedCheckbox.checked = false;
    participationCountRadios.forEach((radio) => {
      radio.checked = false;
    });
    participationReasonInput.value = '';
    toggleParticipationReasonField(false, false);
    const checkedDate = form.querySelector('input[name="eventId"]:checked');
    if (checkedDate) checkedDate.checked = false;

    // 最新の入力内容を再反映してバナー表示
    isRepeatUser = Boolean(loadProfile());
    if (isRepeatUser) {
      repeatBanner.hidden = false;
    }
    goToStep(1);
  });

  // -----------------------------------------------------------------------
  // ヘルパー関数
  // -----------------------------------------------------------------------
  function goToStep(stepNum) {
    if (stepNum === 2) {
      step1.hidden = true;
      step2.hidden = false;
      stepLabel1.classList.remove('is-active');
      stepLabel2.classList.add('is-active');
      stepProgressBar.style.width = '100%';
    } else {
      step2.hidden = true;
      step1.hidden = false;
      stepLabel2.classList.remove('is-active');
      stepLabel1.classList.add('is-active');
      stepProgressBar.style.width = '50%';
    }
    formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderSelectionSummary(payload) {
    const selectedEvent = eventsData.find((ev) => ev.eventId === payload.eventId);
    const eventText = selectedEvent
      ? `${selectedEvent.dateLabel} ${selectedEvent.time}`
      : payload.eventId;
    const rolesText = payload.roles
      .map((r) => (r === 'その他' && payload.roleOther ? `その他（${payload.roleOther}）` : r))
      .join('、');

    stepSelectionSummary.innerHTML = '';

    const dateItem = document.createElement('span');
    dateItem.className = 'selection-summary-item';
    const dateLabel = document.createElement('span');
    dateLabel.className = 'selection-summary-label';
    dateLabel.textContent = '日程';
    const dateVal = document.createElement('span');
    dateVal.textContent = eventText;
    dateItem.appendChild(dateLabel);
    dateItem.appendChild(dateVal);

    const roleItem = document.createElement('span');
    roleItem.className = 'selection-summary-item';
    const roleLabel = document.createElement('span');
    roleLabel.className = 'selection-summary-label';
    roleLabel.textContent = '職種';
    const roleVal = document.createElement('span');
    roleVal.textContent = rolesText;
    roleItem.appendChild(roleLabel);
    roleItem.appendChild(roleVal);

    stepSelectionSummary.appendChild(dateItem);
    stepSelectionSummary.appendChild(roleItem);

    if (payload.participationCount) {
      const countItem = document.createElement('span');
      countItem.className = 'selection-summary-item';
      const countLabel = document.createElement('span');
      countLabel.className = 'selection-summary-label';
      countLabel.textContent = '参加回数';
      const countVal = document.createElement('span');
      countVal.textContent = payload.participationCount;
      countItem.appendChild(countLabel);
      countItem.appendChild(countVal);
      stepSelectionSummary.appendChild(countItem);
    }
  }
  function fireFormStartOnce() {
    if (hasFormStarted) return;
    hasFormStarted = true;
    trackEvent('form_start', {
      event_name: 'flat_nakame_apply',
    });
  }

  function restoreProfileFromStorage() {
    const profile = loadProfile();
    if (!profile) return;

    const hasAnyData = Boolean(
      profile.nickname ||
        profile.email ||
        (profile.roles && profile.roles.length > 0) ||
        profile.roleOther
    );
    if (!hasAnyData) return;

    isRepeatUser = true;
    nicknameInput.value = profile.nickname;
    emailInput.value = profile.email;

    roleCheckboxes.forEach((cb) => {
      cb.checked = profile.roles.includes(cb.value);
    });

    if (roleOtherCheckbox.checked) {
      roleOtherInput.value = profile.roleOther;
      toggleRoleOtherField(true, false);
    } else {
      roleOtherInput.value = '';
      toggleRoleOtherField(false, false);
    }

    repeatBanner.hidden = false;
  }

  function toggleRoleOtherField(show, shouldFocus) {
    if (show) {
      roleOtherWrapper.classList.add('is-open');
      roleOtherWrapper.setAttribute('aria-hidden', 'false');
      roleOtherInput.disabled = false;
      roleOtherInput.required = true;
      if (shouldFocus) {
        setTimeout(() => roleOtherInput.focus(), 120);
      }
    } else {
      roleOtherWrapper.classList.remove('is-open');
      roleOtherWrapper.setAttribute('aria-hidden', 'true');
      roleOtherInput.disabled = true;
      roleOtherInput.required = false;
      roleOtherInput.value = '';
    }
  }

  function toggleParticipationReasonField(show, shouldFocus) {
    if (show) {
      participationReasonWrapper.classList.add('is-open');
      participationReasonWrapper.setAttribute('aria-hidden', 'false');
      participationReasonInput.disabled = false;
      participationReasonInput.required = true;
      if (shouldFocus) {
        setTimeout(() => participationReasonInput.focus(), 120);
      }
    } else {
      participationReasonWrapper.classList.remove('is-open');
      participationReasonWrapper.setAttribute('aria-hidden', 'true');
      participationReasonInput.disabled = true;
      participationReasonInput.required = false;
      participationReasonInput.value = '';
    }
  }

  function loadEventsCache() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_EVENTS);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.events) || typeof parsed.savedAt !== 'number') {
        return null;
      }
      if (Date.now() - parsed.savedAt > EVENTS_CACHE_MAX_AGE_MS) {
        return null;
      }
      return normalizeEvents(parsed.events);
    } catch (_) {
      return null;
    }
  }

  function saveEventsCache(events) {
    try {
      localStorage.setItem(
        STORAGE_KEY_EVENTS,
        JSON.stringify({
          savedAt: Date.now(),
          events: events,
        })
      );
    } catch (_) {
      // localStorage 無効環境は無視
    }
  }

  async function fetchSchedules() {
    if (isMockMode) {
      try {
        await delay(300);
        eventsData = DUMMY_EVENTS;
        renderSchedules(eventsData);
      } catch (err) {
        console.error('Schedule fetch error:', err);
      }
      return;
    }

    // 1. キャッシュがあれば即表示（Stale-While-Revalidate）
    const cachedEvents = loadEventsCache();
    let hasRenderedCache = false;
    if (cachedEvents && cachedEvents.length > 0) {
      eventsData = cachedEvents;
      renderSchedules(eventsData);
      hasRenderedCache = true;
    }

    // 2. 裏側で最新の開催日程・残席数を取得し、差分があれば差し替え
    try {
      const res = await fetch(GAS_ENDPOINT_URL, {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      const freshEvents = normalizeEvents(json);
      saveEventsCache(freshEvents);

      const isChanged =
        !hasRenderedCache ||
        JSON.stringify(freshEvents) !== JSON.stringify(eventsData);

      eventsData = freshEvents;
      if (isChanged) {
        const prevSelected = form.querySelector('input[name="eventId"]:checked');
        const prevSelectedId = prevSelected ? prevSelected.value : '';
        renderSchedules(eventsData);
        if (prevSelectedId) {
          const nextRadio = Array.from(
            form.querySelectorAll('input[name="eventId"]')
          ).find((el) => el.value === prevSelectedId && !el.disabled);
          if (nextRadio) {
            nextRadio.checked = true;
          }
        }
      }
    } catch (err) {
      console.error('Schedule fetch error:', err);
      if (hasRenderedCache) {
        // すでにキャッシュ表示できていればエラーで上書きしない
        return;
      }
      scheduleContainer.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'schedule-empty';
      const msg = document.createElement('p');
      msg.textContent =
        '日程情報の読み込みに失敗しました。通信環境をご確認のうえ再読み込みしてください。';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn-secondary';
      retryBtn.textContent = '再読み込みする';
      retryBtn.addEventListener('click', () => {
        scheduleContainer.innerHTML =
          '<div class="schedule-loading"><span class="spinner" aria-hidden="true"></span><span>開催日程を読み込んでいます...</span></div>';
        fetchSchedules();
      });
      box.appendChild(msg);
      box.appendChild(retryBtn);
      scheduleContainer.appendChild(box);
    }
  }

  function formatDateWithWeekday(rawDateLabel) {
    const label = String(rawDateLabel || '').trim();
    if (!label) return '';
    // すでに曜日が含まれている場合はそのまま返す
    if (/[（(][日月火水木金土][)）]/.test(label)) {
      return label;
    }

    const weekdays = ['日', '月', '火', '水', '木', '金', '土'];

    // 「2026年1月21日」や「2026/1/21」「2026-01-21」形式
    let match = label.match(/^(\d{4})\s*[年/\-]\s*(\d{1,2})\s*[月/\-]\s*(\d{1,2})\s*日?$/);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const d = Number(match[3]);
      const dt = new Date(y, m - 1, d);
      if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
        return `${label}（${weekdays[dt.getDay()]}）`;
      }
    }

    // 「1月21日」や「1/21」形式（年省略時は年またぎを考慮して年を算出）
    match = label.match(/^(\d{1,2})\s*[月/]\s*(\d{1,2})\s*日?$/);
    if (match) {
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const m = Number(match[1]);
      const d = Number(match[2]);
      let y = today.getFullYear();
      let dt = new Date(y, m - 1, d);
      if (dt.getTime() < today.getTime() - 180 * 24 * 60 * 60 * 1000) {
        y += 1;
        dt = new Date(y, m - 1, d);
      }
      if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
        return `${label}（${weekdays[dt.getDay()]}）`;
      }
    }

    return label;
  }

  function normalizeEvents(raw) {
    const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.events) ? raw.events : [];
    return list.map((item) => {
      const remainingNum = Number(item.remaining);
      return {
        eventId: String(item.eventId ?? item.id ?? ''),
        dateLabel: formatDateWithWeekday(item.dateLabel ?? item.date ?? ''),
        time: String(item.time ?? ''),
        venue: String(item.venue ?? ''),
        capacity: Number(item.capacity ?? 0),
        remaining: Number.isFinite(remainingNum) ? Math.max(0, remainingNum) : 0,
      };
    }).filter((ev) => ev.eventId !== '');
  }

  function renderSchedules(events) {
    scheduleContainer.innerHTML = '';

    if (!events || events.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'schedule-empty';
      empty.textContent = '現在受付中の開催日程はありません。';
      scheduleContainer.appendChild(empty);
      return;
    }

    events.forEach((ev) => {
      const isFull = ev.remaining <= 0;
      const isFew = ev.remaining >= 1 && ev.remaining <= 3;

      const label = document.createElement('label');
      label.className = `schedule-card${isFull ? ' is-full' : ''}`;

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'eventId';
      input.value = ev.eventId;
      if (isFull) {
        input.disabled = true;
      }

      const body = document.createElement('div');
      body.className = 'schedule-card-body';

      const top = document.createElement('div');
      top.className = 'schedule-top';

      const dateWrap = document.createElement('div');
      dateWrap.className = 'schedule-date-wrap';

      const dot = document.createElement('span');
      dot.className = 'radio-dot';
      dot.setAttribute('aria-hidden', 'true');

      const dateSpan = document.createElement('span');
      dateSpan.className = 'schedule-date';
      dateSpan.textContent = ev.dateLabel;

      dateWrap.appendChild(dot);
      dateWrap.appendChild(dateSpan);

      const badge = document.createElement('span');
      if (isFull) {
        badge.className = 'seat-badge is-full';
        badge.textContent = '満席・選択不可';
      } else if (isFew) {
        badge.className = 'seat-badge is-few';
        badge.textContent = `残り${ev.remaining}名・お早めに`;
      } else {
        badge.className = 'seat-badge is-open';
        badge.textContent = `残り${ev.remaining}名 / 受付中`;
      }

      top.appendChild(dateWrap);
      top.appendChild(badge);

      const meta = document.createElement('div');
      meta.className = 'schedule-meta';

      if (ev.time) {
        const timeEl = document.createElement('span');
        timeEl.textContent = ev.time;
        meta.appendChild(timeEl);
      }
      if (ev.venue) {
        const venueEl = document.createElement('span');
        venueEl.textContent = ev.venue;
        meta.appendChild(venueEl);
      }

      body.appendChild(top);
      body.appendChild(meta);

      label.appendChild(input);
      label.appendChild(body);
      scheduleContainer.appendChild(label);
    });
  }

  function collectPayload() {
    const selectedRadio = form.querySelector('input[name="eventId"]:checked');
    const selectedCountRadio = form.querySelector('input[name="participationCount"]:checked');
    const selectedRoles = roleCheckboxes
      .filter((cb) => cb.checked)
      .map((cb) => cb.value);
    const participationCount = selectedCountRadio ? selectedCountRadio.value : '';

    return {
      eventId: selectedRadio ? selectedRadio.value : '',
      nickname: nicknameInput.value.trim(),
      email: emailInput.value.trim(),
      roles: selectedRoles,
      roleOther: roleOtherCheckbox.checked ? roleOtherInput.value.trim() : '',
      participationCount: participationCount,
      participationReason:
        participationCount === '初めて' ? participationReasonInput.value.trim() : '',
      agreed: agreedCheckbox.checked,
      utm_source: currentUtm.utm_source,
      utm_content: currentUtm.utm_content,
      utm_medium: currentUtm.utm_medium,
    };
  }

  function validateStep1(data) {
    if (!data.eventId) {
      return {
        field: 'eventId',
        errorType: 'no_date',
        message: '希望日程を1つお選びください。',
      };
    }
    if (!data.roles || data.roles.length === 0) {
      return {
        field: 'roles',
        errorType: 'no_role',
        message: '職種を1つ以上お選びください。',
      };
    }
    if (data.roles.includes('その他') && !data.roleOther) {
      return {
        field: 'roleOther',
        errorType: 'no_role_other',
        message: '「その他」を選択した場合は内容をご入力ください。',
      };
    }
    if (!data.participationCount) {
      return {
        field: 'participationCount',
        errorType: 'no_participation_count',
        message: '参加回数をお選びください。',
      };
    }
    if (data.participationCount === '初めて' && !data.participationReason) {
      return {
        field: 'participationReason',
        errorType: 'no_participation_reason',
        message: '参加回数で「初めて」を選択した場合は参加理由をご入力ください。',
      };
    }
    return null;
  }

  function validateStep2(data) {
    if (!data.nickname) {
      return {
        field: 'nickname',
        errorType: 'no_nickname',
        message: '表示名・ニックネームをご入力ください。',
      };
    }
    if (!data.email) {
      return {
        field: 'email',
        errorType: 'no_email',
        message: 'メールアドレスをご入力ください。',
      };
    }
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(data.email)) {
      return {
        field: 'email',
        errorType: 'invalid_email',
        message: 'メールアドレスの形式が正しくないようです。',
      };
    }
    if (!data.agreed) {
      return {
        field: 'agreed',
        errorType: 'no_agreed',
        message: '参加ルールへの同意にチェックを入れてください。',
      };
    }
    return null;
  }

  async function submitApplication(payload) {
    if (isMockMode) {
      console.info('[Mock POST payload]', payload);
      await delay(700);
      return { status: 'ok', mock: true };
    }

    // GAS WebアプリのCORSプリフライト回避のため text/plain でJSON文字列を送信
    const res = await fetch(GAS_ENDPOINT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const result = await res.json();
    if (result && result.status === 'error') {
      throw new Error(result.message || 'Server error');
    }
    return result;
  }

  function renderCompleteScreen(payload) {
    const selectedEvent = eventsData.find((ev) => ev.eventId === payload.eventId);
    const eventText = selectedEvent
      ? `${selectedEvent.dateLabel} ${selectedEvent.time}${selectedEvent.venue ? ` / ${selectedEvent.venue}` : ''}`
      : payload.eventId;

    const rolesText = payload.roles
      .map((r) => (r === 'その他' && payload.roleOther ? `その他（${payload.roleOther}）` : r))
      .join('、');

    const rows = [
      { label: '希望日程', value: eventText },
      { label: '表示名', value: payload.nickname },
      { label: 'メールアドレス', value: payload.email },
      { label: '職種', value: rolesText },
      { label: '参加回数', value: payload.participationCount },
    ];
    if (payload.participationCount === '初めて' && payload.participationReason) {
      rows.push({ label: '参加理由', value: payload.participationReason });
    }
    rows.push({ label: '参加ルール', value: '同意済み（勧誘・営業目的ではないこと）' });

    summaryList.innerHTML = '';
    rows.forEach((row) => {
      const wrap = document.createElement('div');
      wrap.className = 'summary-row';
      const dt = document.createElement('dt');
      dt.textContent = row.label;
      const dd = document.createElement('dd');
      dd.textContent = row.value;
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      summaryList.appendChild(wrap);
    });

    formSection.hidden = true;
    completeSection.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setSubmitting(isSubmitting) {
    submitBtn.disabled = isSubmitting;
    submitBtn.textContent = isSubmitting ? '送信中...' : 'この内容で申し込む';
  }

  function showFieldError(field, message) {
    const el = document.getElementById(`error-${field}`);
    if (el) {
      el.textContent = message;
      el.hidden = false;
    }
    const inputEl = document.getElementById(field);
    if (inputEl && inputEl.classList.contains('form-input')) {
      inputEl.classList.add('is-invalid');
    }
  }

  function clearFieldError(field) {
    const el = document.getElementById(`error-${field}`);
    if (el) {
      el.textContent = '';
      el.hidden = true;
    }
    const inputEl = document.getElementById(field);
    if (inputEl && inputEl.classList.contains('form-input')) {
      inputEl.classList.remove('is-invalid');
    }
  }

  function clearAllErrors() {
    [
      'eventId',
      'nickname',
      'email',
      'roles',
      'roleOther',
      'participationCount',
      'participationReason',
      'agreed',
    ].forEach(clearFieldError);
    formGlobalError.textContent = '';
    formGlobalError.hidden = true;
  }

  function focusErrorElement(field) {
    const groupId =
      field === 'roleOther'
        ? 'group-roles'
        : field === 'participationReason'
          ? 'group-participationCount'
          : `group-${field}`;
    const target = document.getElementById(groupId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const inputEl = document.getElementById(field);
    if (inputEl && typeof inputEl.focus === 'function' && !inputEl.disabled) {
      inputEl.focus({ preventScroll: true });
    }
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
});
