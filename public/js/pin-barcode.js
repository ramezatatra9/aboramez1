/* =========================================================
   pin-barcode.js
   نظام الصلاحيات وقفل PIN متعدد المستخدمين عبر الخادم
   + هوية الجهاز التشفيرية (Web Crypto ECDSA P-256 / IndexedDB)
   + دورة حالات الموافقة المركزية (pending/approved/rejected/revoked/expired)
   + جلسات HttpOnly آمنة + حماية CSRF (بدون تخزين صلاحيات في localStorage)
   + مركز الأمان (Security Center)، إدارة الموظفين، سجل التدقيق، ومراقبة المزامنة
   + محرك مسح الباركود بالكاميرا (حي ومحلي ومزدوج المحرك)
   ========================================================= */

'use strict';

// ─────────────────────────────────────────────
//  [1] الثوابت وحالة المصادقة بالذاكرة فقط (لا يُخزَّن أي توكن في localStorage!)
// ─────────────────────────────────────────────
const LEGACY_LOCALSTORAGE_KEYS = [
  'aboramez_auth_session',
  'aboramez_session_token',
  'aboramez_device_id'
];
const CSRF_COOKIE_NAME = 'aboramez_csrf';

// تنظيف أي مفاتيح أمان قديمة مخزنة في localStorage
try {
  LEGACY_LOCALSTORAGE_KEYS.forEach(k => localStorage.removeItem(k));
  document.cookie = 'aboramez_client_dev=; Max-Age=0; Path=/; SameSite=Lax';
} catch (_) {}

const DEFAULT_SECURITY_USERS = [
  { id: 'u-admin',     name: 'المدير العام', pin: '', role: 'admin',   active: true, hideCosts: false },
  { id: 'u-cashier-1', name: 'موظف مبيعات',  pin: '', role: 'cashier', active: true, hideCosts: true }
];

let appPinLengths = [4];
let isPinLockActive = true;
let isDeviceLockActive = true;
let hideCostsForCashier = true;
let currentDeviceStatus = 'unregistered'; // 'bootstrap_ready' | 'unregistered' | 'pending' | 'approved' | 'rejected' | 'revoked' | 'expired'
let currentDeviceInfo = null;
let currentActiveRequest = null;
let pinBuffer = '';
let targetRoleFilter = 'admin';
let liveScannerStream = null;
let securitySettingsLoaded = false;
let securitySettingsPromise = null;
let isVerifyingPin = false;
let isCompletingApproval = false;
let pendingPinVerifyTimer = null;
let pendingApprovalPollTimer = null;
let sessionHeartbeatTimer = null;
let _securityDeviceFilter = 'all';
let _lastDevicesPayload = null;

function escSecHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readCookieValue(name) {
  try {
    const pairs = String(document.cookie || '').split(';');
    for (let i = 0; i < pairs.length; i++) {
      const idx = pairs[i].indexOf('=');
      if (idx === -1) continue;
      if (pairs[i].slice(0, idx).trim() === name) {
        return decodeURIComponent(pairs[i].slice(idx + 1).trim());
      }
    }
  } catch (_) {}
  return '';
}

function getClientDeviceId() {
  if (window.DeviceIdentity && typeof window.DeviceIdentity.getCachedDeviceId === 'function') {
    return window.DeviceIdentity.getCachedDeviceId() || '';
  }
  return (currentDeviceInfo && currentDeviceInfo.deviceId) || '';
}

function setClientDeviceId() { /* مُدار تشفيرياً عبر DeviceIdentity + IndexedDB */ }
function setSessionToken() { /* مُدار حصراً عبر كوكي HttpOnly من الخادم */ }

// حقن ترويسة X-CSRF-Token تلقائياً في طلبات التعديل واعتماد credentials: same-origin
(function installAuthFetchInterceptor() {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function' || window.__aboramezFetchWrapped) return;
  const origFetch = window.fetch.bind(window);
  window.__aboramezFetchWrapped = true;

  window.fetch = async function(input, init) {
    const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    const isSameOriginApi = urlStr.startsWith('/api/') || urlStr.startsWith(window.location.origin + '/api/');
    const nextInit = init ? { ...init } : {};

    if (isSameOriginApi) {
      nextInit.credentials = 'same-origin';
      const method = String(nextInit.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
      const headers = new Headers(nextInit.headers || (typeof input !== 'string' && input.headers ? input.headers : undefined));
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const csrf = readCookieValue(CSRF_COOKIE_NAME);
        if (csrf && !headers.has('x-csrf-token')) headers.set('x-csrf-token', csrf);
      }
      const cachedDevId = getClientDeviceId();
      if (cachedDevId && !headers.has('x-device-id')) headers.set('x-device-id', cachedDevId);
      nextInit.headers = headers;
    }

    const res = await origFetch(input, nextInit);

    if (isSameOriginApi &&
        !urlStr.includes('/api/auth/login') &&
        !urlStr.includes('/api/auth/verify-2fa') &&
        !urlStr.includes('/api/auth/resend-login-otp') &&
        !urlStr.includes('/api/auth/challenge') &&
        !urlStr.includes('/api/auth/complete-approval') &&
        !urlStr.includes('/api/auth/device-status') &&
        !urlStr.includes('/api/auth/resend-approval') &&
        !urlStr.includes('/api/auth/reset-pending')) {
      if (res.status === 403 || res.status === 401) {
        try {
          const clone = res.clone();
          const body = await clone.json();
          if (body && ['DEVICE_REVOKED', 'DEVICE_REJECTED', 'DEVICE_PENDING', 'AUTH_REQUIRED', 'SESSION_EXPIRED', 'KEY_MISMATCH'].includes(body.code)) {
            handleForcedLockout(body.code, body.deviceStatus, body.error);
          }
        } catch (_) {}
      }
    }
    return res;
  };
})();

function normalizePinDigits(input) {
  return String(input || '')
    .trim()
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

function getConfiguredPinLengths() {
  const lens = Array.isArray(appPinLengths) && appPinLengths.length > 0 ? appPinLengths : [4];
  return {
    minLen: Math.min(...lens),
    maxLen: Math.max(...lens),
    lengths: lens
  };
}

function updatePinSyncStatusPill(text, tone) {
  const pill = document.getElementById('pinSyncStatusPill');
  if (!pill) return;
  pill.classList.remove('loading', 'ready', 'error');
  if (tone) pill.classList.add(tone);
  const label = pill.querySelector('span:last-child');
  if (label) label.textContent = text;
}

window.currentUser = null;

// ─────────────────────────────────────────────
//  [2] توليد أصوات تفاعلية (Web Audio API Synth)
// ─────────────────────────────────────────────
let audioCtx = null;
function getAudioContext() {
  if (!audioCtx) {
    const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
    if (AudioCtxClass) audioCtx = new AudioCtxClass();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playPinKeyTone() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(320, ctx.currentTime + 0.04);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.04);
  } catch (e) {}
}

function playSuccessChime() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [587.33, 880, 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      gain.gain.setValueAtTime(0.12, now + idx * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.16);
    });
  } catch (e) {}
}

function playErrorBuzz() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.setValueAtTime(120, now + 0.12);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);
  } catch (e) {}
}

// ─────────────────────────────────────────────
//  [3] التحقق من حالة الجهاز وطلب الموافقة عبر الخادم (Refresh-Safe)
// ─────────────────────────────────────────────
function handleForcedLockout(code, devStatus, message) {
  const alreadyLockedWithoutSession = document.body.classList.contains('auth-locked') && !window.currentUser;
  if ((code === 'AUTH_REQUIRED' || code === 'SESSION_EXPIRED') && alreadyLockedWithoutSession) {
    return;
  }
  window.currentUser = null;
  if (typeof window.onAuthLocked === 'function') {
    try { window.onAuthLocked(); } catch (_) {}
  }
  if (typeof state !== 'undefined') state.settingsUnlocked = false;
  showPinLockScreen();

  if (code === 'DEVICE_REJECTED' || devStatus === 'rejected') {
    showDeviceBlockedState('rejected', currentDeviceInfo);
  } else if (code === 'DEVICE_REVOKED' || code === 'KEY_MISMATCH' || devStatus === 'revoked') {
    showDeviceBlockedState('revoked', currentDeviceInfo, true);
  } else if (code === 'DEVICE_PENDING' || devStatus === 'pending') {
    showDeviceBlockedState('pending', currentDeviceInfo, false);
  } else {
    showDeviceKeypadState();
  }

  if (message && typeof showToast === 'function') {
    showToast(message, 'error');
  }
}

function showDeviceBlockedState(status, devInfo, wasKicked = false, tgMeta = null) {
  currentDeviceStatus = status;
  const keypad = document.getElementById('pinKeypad');
  const dots = document.getElementById('pinDots');
  const panel = document.getElementById('pinDeviceBlockedPanel');
  const iconEl = document.getElementById('pinDeviceBlockedIcon');
  const titleEl = document.getElementById('pinDeviceBlockedTitle');
  const descEl = document.getElementById('pinDeviceBlockedDesc');
  const metaEl = document.getElementById('pinDeviceBlockedMeta');
  const checkBtn = document.getElementById('btnCheckDeviceApproval');
  const resetBtn = document.getElementById('btnResetPendingDevice');

  if (keypad) keypad.style.display = 'none';
  if (dots) dots.style.display = 'none';
  if (panel) panel.style.display = 'block';

  const info = devInfo || currentDeviceInfo || {};
  const reqInfo = currentActiveRequest || tgMeta || {};
  const reqId = reqInfo.requestId || info.requestId || '';
  const expAt = reqInfo.expiresAt || info.expiresAt || '';
  const expStr = expAt ? new Date(expAt).toLocaleString('ar-EG', { hour12: true }) : '';

  if (metaEl) {
    metaEl.innerHTML =
      `<div>🔑 <strong>رمز الجهاز:</strong> <code style="color:#fbbf24;">${escSecHtml(info.shortCode || '—')}</code></div>` +
      (reqId ? `<div>🧾 <strong>Request ID:</strong> <code style="color:#93c5fd;">${escSecHtml(reqId)}</code></div>` : '') +
      `<div>📱 <strong>النوع والنظام:</strong> ${escSecHtml(info.deviceType || '—')} — ${escSecHtml(info.browser || '—')} / ${escSecHtml(info.os || '—')}</div>` +
      (expStr && status === 'pending' ? `<div>⏳ <strong>انتهاء صلاحية الطلب:</strong> ${escSecHtml(expStr)}</div>` : '') +
      `<div>🔐 <strong>الحالة:</strong> <code>${escSecHtml(status)}</code></div>`;
  }

  if (status === 'rejected') {
    if (iconEl) iconEl.textContent = '⛔';
    if (titleEl) { titleEl.textContent = 'تم رفض هذا الجهاز من الإدارة'; titleEl.style.color = '#f87171'; }
    if (descEl) descEl.textContent = 'تم رفض طلب تسجيل هذا الجهاز من قِبل المدير العام. لا يمكن الدخول من هذا المتصفح.';
    if (checkBtn) checkBtn.style.display = 'none';
    if (resetBtn) resetBtn.style.display = 'none';
    updatePinSyncStatusPill('الطلب مرفوض إدارياً ⛔', 'error');
    stopPendingApprovalPolling();
  } else if (status === 'revoked') {
    const canReEnroll = Boolean(info.reEnrollRequired);
    if (iconEl) iconEl.textContent = '🚫';
    if (titleEl) { titleEl.textContent = 'تم إلغاء الثقة بهذا الجهاز'; titleEl.style.color = '#f97316'; }
    if (descEl) {
      descEl.textContent = canReEnroll
        ? 'طلب المدير إعادة تسجيل هذا الجهاز بموافقة Telegram جديدة.'
        : 'تم إلغاء اعتماد هذا الجهاز وإغلاق جميع جلساته. راجع المدير العام للسماح بإعادة التسجيل.';
    }
    if (checkBtn) checkBtn.style.display = 'none';
    if (resetBtn) resetBtn.style.display = canReEnroll ? 'block' : 'none';
    updatePinSyncStatusPill('الجهاز ملغى الاعتماد 🚫', 'error');
    stopPendingApprovalPolling();
  } else if (status === 'expired') {
    if (iconEl) iconEl.textContent = '⏱️';
    if (titleEl) { titleEl.textContent = 'انتهت صلاحية طلب الموافقة'; titleEl.style.color = '#eab308'; }
    if (descEl) descEl.textContent = 'انتهت مدة طلب الموافقة قبل اتخاذ قرار. اضغط الزر أدناه لبدء طلب تسجيل جديد وإدخال رمز PIN.';
    if (checkBtn) checkBtn.style.display = 'none';
    if (resetBtn) resetBtn.style.display = 'block';
    updatePinSyncStatusPill('انتهت صلاحية الطلب ⏱️', 'error');
    stopPendingApprovalPolling();
  } else {
    if (iconEl) iconEl.textContent = '🛡️';
    if (titleEl) {
      titleEl.textContent = wasKicked ? 'تم إلغاء اعتماد الجهاز من الإدارة' : 'بانتظار موافقة المدير عبر Telegram';
      titleEl.style.color = '#fbbf24';
    }
    if (descEl) {
      if (tgMeta && tgMeta.telegramAlertError && !tgMeta.telegramAlertSent) {
        descEl.innerHTML =
          `<span style="color:#fca5a5; font-weight:700;">⚠️ تعذر إرسال طلب الموافقة إلى تيليجرام: ${escSecHtml(tgMeta.telegramAlertError)}</span><br>` +
          `تحقق من إعدادات Bot Token و Chat ID من جهاز معتمد أو اعتمد الجهاز من Security Center.`;
      } else {
        descEl.textContent = 'تم إرسال طلب اعتماد مشفّر إلى Telegram الإدارة. إعادة تحميل الصفحة (Refresh) لن تتجاوز هذه الشاشة. بعد الموافقة سيتم إثبات مفتاح الجهاز تلقائياً وفتح النظام.';
      }
    }
    if (checkBtn) checkBtn.style.display = 'block';
    if (resetBtn) resetBtn.style.display = 'none';
    updatePinSyncStatusPill('بانتظار موافقة المدير العام...', 'loading');
    startPendingApprovalPolling();
  }
}

function showDeviceKeypadState() {
  stopPendingApprovalPolling();
  const keypad = document.getElementById('pinKeypad');
  const dots = document.getElementById('pinDots');
  const panel = document.getElementById('pinDeviceBlockedPanel');
  if (panel) panel.style.display = 'none';
  if (dots) dots.style.display = 'flex';
  if (keypad) keypad.style.display = 'grid';
}

function startPendingApprovalPolling() {
  if (pendingApprovalPollTimer) return;
  pendingApprovalPollTimer = setInterval(() => {
    if (!document.body.classList.contains('auth-locked')) {
      stopPendingApprovalPolling();
      return;
    }
    loadSecuritySettings(true);
  }, 5000);
}

function stopPendingApprovalPolling() {
  if (pendingApprovalPollTimer) {
    clearInterval(pendingApprovalPollTimer);
    pendingApprovalPollTimer = null;
  }
}

function startSessionHeartbeat() {
  if (sessionHeartbeatTimer) clearInterval(sessionHeartbeatTimer);
  sessionHeartbeatTimer = setInterval(async () => {
    if (document.body.classList.contains('auth-locked') || document.body.classList.contains('public-view-mode')) return;
    try {
      const devId = encodeURIComponent(getClientDeviceId());
      const res = await fetch(`/api/auth/device-status${devId ? '?deviceId=' + devId : ''}`, { cache: 'no-store' });
      const data = await res.json();
      if (data && data.success) {
        currentDeviceInfo = data.device || currentDeviceInfo;
        if (data.revoked || ['rejected', 'revoked'].includes(data.deviceStatus) || !data.sessionValid) {
          handleForcedLockout(
            data.deviceStatus === 'rejected' ? 'DEVICE_REJECTED' : (data.revoked ? 'DEVICE_REVOKED' : 'SESSION_EXPIRED'),
            data.deviceStatus,
            data.revoked ? 'تم إلغاء اعتماد هذا الجهاز من لوحة الإدارة' : 'انتهت جلسة الدخول — يرجى تسجيل الدخول مجدداً'
          );
        }
      }
    } catch (_) {}
  }, 20000);
}

async function checkDeviceApprovalNow() {
  if (currentDeviceStatus === 'pending' && currentActiveRequest && currentActiveRequest.requestId) {
    try {
      const res = await fetch('/api/auth/resend-approval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: currentActiveRequest.requestId })
      });
      const out = await res.json();
      if (out && out.sent && typeof showToast === 'function') {
        showToast('تمت إعادة إرسال إشعار الموافقة إلى Telegram ✅', 'success');
      }
    } catch (_) {}
  }
  await loadSecuritySettings(true);
}

async function startDeviceReEnrollment() {
  try {
    await fetch('/api/auth/reset-pending', { method: 'POST' });
    currentActiveRequest = null;
    currentDeviceStatus = 'unregistered';
    showDeviceKeypadState();
    updatePinSyncStatusPill('أدخل رمز PIN لبدء طلب تسجيل جديد', 'ready');
    if (typeof showToast === 'function') showToast('يمكنك الآن إدخال رمز PIN لإرسال طلب موافقة جديد', 'info');
  } catch (_) {}
}

async function tryCompleteApprovedLogin(requestId) {
  if (isCompletingApproval || !window.DeviceIdentity || !window.DeviceIdentity.isSupported()) return false;
  isCompletingApproval = true;
  try {
    updatePinSyncStatusPill('تمت الموافقة! جاري إثبات ملكية المفتاح التشفيري...', 'loading');
    const proof = await window.DeviceIdentity.requestAndSignChallenge('complete_approval', requestId);
    const res = await fetch('/api/auth/complete-approval', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId,
        deviceId: proof.deviceId,
        publicKeyJwk: proof.publicKeyJwk,
        challengeId: proof.challengeId,
        nonce: proof.nonce,
        signature: proof.signature
      })
    });
    const data = await res.json();
    if (res.ok && data && data.success && data.user) {
      currentActiveRequest = null;
      currentDeviceInfo = data.device || currentDeviceInfo;
      currentDeviceStatus = 'approved';
      playSuccessChime();
      applyUserRole(data.user, false);
      if (typeof showToast === 'function') showToast(`تم اعتماد الجهاز ودخولك بنجاح كـ (${data.user.name}) 🛡️`, 'success');
      return true;
    }
    if (data && data.code === 'USER_NOT_ACTIVE') {
      showDeviceKeypadState();
      updatePinSyncStatusPill('تمت الموافقة على الجهاز — أدخل رمز PIN للدخول', 'ready');
    }
    return false;
  } catch (_) {
    return false;
  } finally {
    isCompletingApproval = false;
  }
}

async function loadSecuritySettings(force = false) {
  if (securitySettingsPromise && !force) return securitySettingsPromise;
  securitySettingsPromise = (async () => {
    try {
      let devId = '';
      if (window.DeviceIdentity && window.DeviceIdentity.isSupported()) {
        try {
          const pub = await window.DeviceIdentity.getPublicIdentity();
          devId = pub.deviceId;
        } catch (idErr) {
          console.warn('DeviceIdentity init warn:', idErr.message);
        }
      }

      const res = await fetch(`/api/auth/device-status${devId ? '?deviceId=' + encodeURIComponent(devId) : ''}`, { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;

      if (data && data.success) {
        isPinLockActive = Boolean(data.pinLockEnabled);
        isDeviceLockActive = Boolean(data.deviceLockEnabled);
        hideCostsForCashier = Boolean(data.hideCostsFromCashier);
        appPinLengths = Array.isArray(data.pinLengths) && data.pinLengths.length > 0 ? data.pinLengths : [4];
        currentDeviceStatus = data.deviceStatus || 'unregistered';
        currentDeviceInfo = data.device || null;
        currentActiveRequest = data.activeRequest || null;
        securitySettingsLoaded = true;

        // 1) حالات المنع/الانتظار المركزية من الخادم عند Refresh
        if (currentDeviceStatus === 'rejected') {
          showDeviceBlockedState('rejected', currentDeviceInfo);
          return;
        }
        if (currentDeviceStatus === 'expired') {
          showDeviceBlockedState('expired', currentDeviceInfo);
          return;
        }
        if (currentDeviceStatus === 'revoked') {
          showDeviceBlockedState('revoked', currentDeviceInfo, true);
          return;
        }
        if (isDeviceLockActive && currentDeviceStatus === 'pending') {
          showDeviceBlockedState('pending', currentDeviceInfo, false, currentActiveRequest);
          return;
        }

        // 2) إذا تحوّل الطلب المعلّق إلى approved: إثبات امتلاك المفتاح الخاص قبل الدخول!
        if (!data.sessionValid && currentActiveRequest && currentActiveRequest.status === 'approved' && currentDeviceStatus === 'approved') {
          const completed = await tryCompleteApprovedLogin(currentActiveRequest.requestId);
          if (completed) return;
        }

        showDeviceKeypadState();
        updatePinSyncStatusPill('أدخل رمز الدخول المعتمد (أو استخدم لوحة المفاتيح)', 'ready');

        if (!isPinLockActive && (!isDeviceLockActive || currentDeviceStatus === 'approved')) {
          applyUserRole({ id: 'u-admin', name: 'المدير العام', role: 'admin', hideCosts: false }, true);
          return;
        }
        if (data.sessionValid && data.currentUser) {
          applyUserRole(data.currentUser, true);
          return;
        }
      } else {
        updatePinSyncStatusPill('تعذر الاتصال بالخادم — أعد المحاولة', 'error');
      }
    } catch (e) {
      console.warn('Failed to fetch device-status:', e);
      updatePinSyncStatusPill('تعذر التحقق من الجهاز — تحقق من الاتصال', 'error');
    } finally {
      securitySettingsPromise = null;
    }
  })();
  return securitySettingsPromise;
}

// تطبيق صلاحيات المستخدم على واجهة الموقع (متحقق منها من الخادم عبر HttpOnly Cookie)
function applyUserRole(user, silentRestore = false) {
  try {
    stopPendingApprovalPolling();
    document.body.classList.remove('auth-locked');
    document.body.style.overflow = '';
  } catch (e) {}

  window.currentUser = user;

  const isAdminTierRole = user.isSuperAdmin || user.role === 'super_admin' || user.role === 'admin';
  const hasSettingsPerm = isAdminTierRole || (Array.isArray(user.permissions) && [
    'settings.view', 'settings.edit', 'settings.system_admin',
    'telegram.view', 'telegram.edit', 'notifications.view',
    'automation.view', 'integrations.view', 'users.view',
    'security.view', 'backups.view', 'audit.view'
  ].some(p => user.permissions.includes(p)));

  const normRole = isAdminTierRole ? 'admin' : 'cashier';
  document.body.classList.remove('role-admin', 'role-cashier', 'role-inventory');
  document.body.classList.add(`role-${normRole}`);
  if (user.role === 'inventory') document.body.classList.add('role-inventory');

  const userEmoji = document.getElementById('headerUserEmoji');
  const userLabel = document.getElementById('headerUserLabel');
  const userSub   = document.getElementById('headerUserSub');

  if (isAdminTierRole) {
    if (userEmoji) userEmoji.textContent = '👑';
    if (userLabel) userLabel.textContent = user.name || 'المدير العام';
    if (userSub)   userSub.textContent   = (user.isSuperAdmin || user.role === 'super_admin') ? 'مدير عام خارق' : 'صلاحيات كاملة';
    if (typeof state !== 'undefined') state.settingsUnlocked = true;
  } else {
    if (userEmoji) userEmoji.textContent = user.role === 'inventory' ? '📦' : (hasSettingsPerm ? '🧭' : '💼');
    if (userLabel) userLabel.textContent = user.name || 'موظف مبيعات';
    if (userSub)   userSub.textContent   = user.role === 'inventory' ? 'أمين مستودع وجرد' : (hasSettingsPerm ? 'صلاحيات مخصصة' : 'وضع الكاشير');
    if (typeof state !== 'undefined') state.settingsUnlocked = hasSettingsPerm;
  }

  ['invEmployeeName', 'rcpEmployeeName', 'invAuditEmployeeName', 'floatingInvAuditEmployeeName'].forEach(elId => {
    const inp = document.getElementById(elId);
    if (!inp) return;
    if (user.name) {
      inp.value = user.name;
      try { localStorage.setItem('last_employee_name', user.name); } catch (_) {}
    }
    if (!isAdminTierRole) {
      inp.readOnly = true;
      inp.style.background = '#f1f5f9';
      inp.title = 'مرتبط تلقائياً بحساب الموظف المسجل';
    } else {
      inp.readOnly = false;
      inp.style.background = '';
      inp.title = '';
    }
  });

  try { updateRoleRestrictedNavigation(user.role, user); } catch (e) {}

  if (typeof window.onAuthUserReady === 'function') {
    try { window.onAuthUserReady(user, { silentRestore }); } catch (e) { console.warn('onAuthUserReady error:', e); }
  } else if (hasSettingsPerm && typeof loadSettings === 'function') {
    loadSettings(true);
  }

  const screen = document.getElementById('pinLockScreen');
  if (screen) {
    screen.style.transition = 'opacity 0.22s ease-out';
    screen.style.opacity = '0';
    screen.style.pointerEvents = 'none';
    setTimeout(() => {
      screen.classList.add('pin-hidden');
      screen.style.opacity = '0';
      screen.style.pointerEvents = 'none';
      document.body.classList.remove('auth-locked');
      document.body.style.overflow = '';
    }, 240);
  }
  startSessionHeartbeat();
}

function updateRoleRestrictedNavigation(role, userObj = null) {
  const u = userObj || window.currentUser || {};
  if (window.PermissionGuard && typeof window.PermissionGuard.applyToUI === 'function') {
    window.PermissionGuard.applyToUI(u);
    return;
  }
  const isAdmin = Boolean(u.isSuperAdmin || role === 'super_admin' || role === 'admin');
  const canSettings = isAdmin || (Array.isArray(u.permissions) && [
    'settings.view', 'settings.edit', 'settings.system_admin',
    'telegram.view', 'telegram.edit', 'notifications.view',
    'automation.view', 'integrations.view', 'users.view',
    'security.view', 'backups.view', 'audit.view'
  ].some(p => u.permissions.includes(p)));

  ['dashboard', 'brands-audit'].forEach(tabKey => {
    const upperBtn = document.querySelector(`.nav-tab-btn[data-tab="${tabKey}"]`);
    if (upperBtn) upperBtn.style.display = isAdmin ? '' : 'none';
    const moreBtn = document.querySelector(`.sheet-item-btn[onclick*="'${tabKey}'"]`);
    if (moreBtn) moreBtn.style.display = isAdmin ? '' : 'none';
  });
  const settingsUpperBtn = document.querySelector(`.nav-tab-btn[data-tab="settings"]`);
  if (settingsUpperBtn) settingsUpperBtn.style.display = canSettings ? '' : 'none';
  const settingsMoreBtn = document.querySelector(`.sheet-item-btn[onclick*="'settings'"]`);
  if (settingsMoreBtn) settingsMoreBtn.style.display = canSettings ? '' : 'none';

  const restrictedTabs = isAdmin ? [] : (canSettings ? ['dashboard', 'brands-audit'] : ['dashboard', 'settings', 'brands-audit']);
  if (restrictedTabs.length > 0 && typeof actuallySwitchTab === 'function') {
    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && restrictedTabs.some(k => activeTab.id === 'tab-' + k)) {
      actuallySwitchTab('catalog');
    }
  }
}

// ─────────────────────────────────────────────
//  [4] شاشة القفل التفاعلية (Lock Screen)
// ─────────────────────────────────────────────
function showPinLockScreen() {
  const screen = document.getElementById('pinLockScreen');
  if (!screen) return;
  document.body.classList.add('auth-locked');
  document.body.style.overflow = 'hidden';
  screen.classList.remove('pin-hidden');
  screen.style.display = 'flex';
  screen.style.visibility = 'visible';
  screen.style.opacity = '1';
  screen.style.pointerEvents = 'all';
  if (typeof stopLoginOtpTimer === 'function') stopLoginOtpTimer();
  activeLoginOtpState = null;
  const otpPanel = document.getElementById('pinOtpPanel');
  const keypad = document.getElementById('pinKeypad');
  const dots = document.getElementById('pinDots');
  if (otpPanel) otpPanel.style.display = 'none';
  if (keypad && currentDeviceStatus !== 'pending' && currentDeviceStatus !== 'rejected' && currentDeviceStatus !== 'revoked') keypad.style.display = 'grid';
  if (dots && currentDeviceStatus !== 'pending' && currentDeviceStatus !== 'rejected' && currentDeviceStatus !== 'revoked') dots.style.display = 'flex';
  resetPinBuffer();
}

async function lockAppScreen() {
  window.currentUser = null;
  if (typeof window.onAuthLocked === 'function') {
    try { window.onAuthLocked(); } catch (_) {}
  }
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch (_) {}
  showPinLockScreen();
  loadSecuritySettings(true);
  if (typeof showToast === 'function') {
    showToast('تم قفل الشاشة وإنهاء الجلسة على الخادم 🔒', 'info');
  }
}

function selectPinTargetUser(role) {
  targetRoleFilter = role;
  document.getElementById('pillUserAdmin')?.classList.toggle('active', role === 'admin');
  document.getElementById('pillUserCashier')?.classList.toggle('active', role === 'cashier');
  resetPinBuffer();
}

function resetPinBuffer() {
  if (pendingPinVerifyTimer) {
    clearTimeout(pendingPinVerifyTimer);
    pendingPinVerifyTimer = null;
  }
  isVerifyingPin = false;
  pinBuffer = '';
  lastPinPressTime = 0;
  lastPinPressDigit = null;
  updatePinDots();
  const hintBox = document.getElementById('pinRoleHint');
  const hintText = document.getElementById('pinRoleHintText');
  const hintIcon = document.getElementById('pinRoleHintIcon');
  if (hintBox) hintBox.classList.remove('is-error', 'is-success', 'is-loading');
  if (hintText) { hintText.textContent = ''; hintText.style.color = ''; }
  if (hintIcon) hintIcon.textContent = '';
}

function updatePinDots() {
  const { maxLen } = getConfiguredPinLengths();
  for (let i = 0; i < 6; i++) {
    const dot = document.getElementById('pinDot' + i);
    if (!dot) continue;
    dot.style.background = '';
    dot.style.borderColor = '';
    if (i >= 4) {
      dot.style.display = (pinBuffer.length > 4 || maxLen > 4) ? 'block' : 'none';
    }
    dot.classList.toggle('pin-dot-filled', i < pinBuffer.length);
    dot.classList.remove('pin-dot-error', 'pin-dot-success');
  }
}

let lastPinPressTime = 0;
let lastPinPressDigit = null;

function evaluateCurrentPinBuffer() {
  if (isVerifyingPin || !pinBuffer) return;
  if (['pending', 'rejected', 'revoked', 'expired'].includes(currentDeviceStatus) && isDeviceLockActive) return;

  if (pendingPinVerifyTimer) {
    clearTimeout(pendingPinVerifyTimer);
    pendingPinVerifyTimer = null;
  }

  const { minLen, maxLen, lengths } = getConfiguredPinLengths();
  if (pinBuffer.length < minLen) return;

  const hasLonger = lengths.some(l => l > pinBuffer.length);
  if (lengths.includes(pinBuffer.length)) {
    pendingPinVerifyTimer = setTimeout(verifyEnteredPin, hasLonger ? 480 : 60);
  } else if (pinBuffer.length >= maxLen) {
    pendingPinVerifyTimer = setTimeout(verifyEnteredPin, 80);
  }
}

function pinKeyPress(digit) {
  if (isVerifyingPin) return;
  if (['pending', 'rejected', 'revoked', 'expired'].includes(currentDeviceStatus) && isDeviceLockActive) return;
  const normalizedDigit = normalizePinDigits(digit);
  if (!/^\d$/.test(normalizedDigit)) return;

  const now = Date.now();
  if (now - lastPinPressTime < 20 && lastPinPressDigit === normalizedDigit) return;
  lastPinPressTime = now;
  lastPinPressDigit = normalizedDigit;

  const { maxLen } = getConfiguredPinLengths();
  const limit = Math.max(4, Math.min(6, maxLen));
  if (pinBuffer.length >= limit) return;

  pinBuffer += normalizedDigit;
  updatePinDots();
  playPinKeyTone();
  if (navigator.vibrate) navigator.vibrate(25);
  evaluateCurrentPinBuffer();
}

let lastPinDeleteTime = 0;
function pinKeyDelete() {
  if (isVerifyingPin) return;
  const now = Date.now();
  if (now - lastPinDeleteTime < 25) return;
  lastPinDeleteTime = now;

  if (pendingPinVerifyTimer) {
    clearTimeout(pendingPinVerifyTimer);
    pendingPinVerifyTimer = null;
  }
  if (pinBuffer.length > 0) {
    pinBuffer = pinBuffer.slice(0, -1);
    updatePinDots();
    playPinKeyTone();
    if (navigator.vibrate) navigator.vibrate(18);
  }
}

function quickFillPin(code) {
  resetPinBuffer();
  const normalized = normalizePinDigits(code);
  for (let i = 0; i < normalized.length; i++) {
    lastPinPressTime = 0;
    lastPinPressDigit = null;
    pinKeyPress(normalized[i]);
  }
}

async function verifyEnteredPin() {
  if (isVerifyingPin || !pinBuffer) return;
  isVerifyingPin = true;

  const hintBox = document.getElementById('pinRoleHint');
  const hintText = document.getElementById('pinRoleHintText');
  const hintIcon = document.getElementById('pinRoleHintIcon');
  if (hintBox) { hintBox.classList.remove('is-error', 'is-success'); hintBox.classList.add('is-loading'); }
  if (hintText) { hintText.textContent = 'جاري توقيع تحدّي الجهاز والتحقق مع الخادم...'; hintText.style.color = ''; }
  if (hintIcon) hintIcon.textContent = '🔐';

  try {
    let payload = { pin: pinBuffer };
    if (isDeviceLockActive && window.DeviceIdentity && window.DeviceIdentity.isSupported()) {
      const proof = await window.DeviceIdentity.requestAndSignChallenge('login');
      payload = {
        pin: pinBuffer,
        deviceId: proof.deviceId,
        publicKeyJwk: proof.publicKeyJwk,
        challengeId: proof.challengeId,
        nonce: proof.nonce,
        signature: proof.signature
      };
    } else if (isDeviceLockActive) {
      throw new Error('المتصفح لا يدعم Web Crypto API أو IndexedDB المطلوبين لتسجيل الدخول الآمن (استخدم HTTPS).');
    }

    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (res.ok && data && data.success && data.user) {
      currentActiveRequest = null;
      if (data.device) currentDeviceInfo = data.device;
      currentDeviceStatus = 'approved';

      playSuccessChime();
      if (navigator.vibrate) navigator.vibrate([30, 40, 70]);

      if (hintBox) { hintBox.classList.remove('is-error', 'is-loading'); hintBox.classList.add('is-success'); }
      if (hintText) {
        hintText.textContent = `مرحباً بك: ${data.user.name} ${data.user.role === 'admin' ? '👑' : '💼'}`;
        hintText.style.color = '';
      }
      if (hintIcon) hintIcon.textContent = '✅';

      const activeLen = Math.max(4, pinBuffer.length);
      for (let i = 0; i < activeLen; i++) {
        const dot = document.getElementById('pinDot' + i);
        if (dot) dot.classList.add('pin-dot-success');
      }

      setTimeout(() => {
        isVerifyingPin = false;
        applyUserRole(data.user);
        if (typeof showToast === 'function') {
          showToast(
            data.bootstrapped
              ? `تم اعتماد هذا الجهاز التشفيري كأول جهاز مدير (${data.user.name}) 🛡️`
              : `أهلاً بك، تم تسجيل الدخول كـ (${data.user.name})`,
            'success'
          );
        }
      }, 240);
      return;
    }

    if (data && data.requires2FA && data.twoFactorToken) {
      isVerifyingPin = false;
      resetPinBuffer();
      showLoginOtpChallenge(data);
      return;
    }

    if (data && ['DEVICE_PENDING', 'DEVICE_REJECTED', 'DEVICE_REVOKED', 'REQUEST_EXPIRED'].includes(data.code)) {
      isVerifyingPin = false;
      resetPinBuffer();
      if (data.device) currentDeviceInfo = data.device;
      if (data.requestId) {
        currentActiveRequest = {
          requestId: data.requestId,
          expiresAt: data.expiresAt || null,
          status: data.deviceStatus || 'pending'
        };
      }
      const mappedStatus = data.code === 'DEVICE_REJECTED' ? 'rejected'
        : data.code === 'DEVICE_REVOKED' ? 'revoked'
        : data.code === 'REQUEST_EXPIRED' ? 'expired'
        : 'pending';
      showDeviceBlockedState(mappedStatus, data.device, data.code === 'DEVICE_REVOKED', data);
      return;
    }

    // رمز خاطئ أو خطأ تحقق
    playErrorBuzz();
    if (navigator.vibrate) navigator.vibrate([80, 50, 90]);
    if (hintBox) { hintBox.classList.remove('is-success', 'is-loading'); hintBox.classList.add('is-error'); }
    if (hintText) {
      hintText.textContent = (data && data.error) ? data.error : 'رمز PIN غير صحيح! حاول مرة أخرى';
      hintText.style.color = '';
    }
    if (hintIcon) hintIcon.textContent = '❌';
    for (let i = 0; i < Math.max(4, pinBuffer.length); i++) {
      const dot = document.getElementById('pinDot' + i);
      if (dot) dot.classList.add('pin-dot-error');
    }
    const keypad = document.getElementById('pinKeypad');
    if (keypad) keypad.classList.add('pin-shake');
    setTimeout(() => {
      if (keypad) keypad.classList.remove('pin-shake');
      isVerifyingPin = false;
      resetPinBuffer();
    }, 520);
  } catch (err) {
    playErrorBuzz();
    if (hintBox) { hintBox.classList.remove('is-success', 'is-loading'); hintBox.classList.add('is-error'); }
    if (hintText) { hintText.textContent = err && err.message ? err.message : 'تعذر الاتصال بالخادم — حاول مجدداً'; hintText.style.color = ''; }
    if (hintIcon) hintIcon.textContent = '⚠️';
    isVerifyingPin = false;
    resetPinBuffer();
  }
}

// ── Telegram Login OTP (صالح لمدة دقيقة واحدة) & TOTP 2FA Panel Controller ──
let activeLoginOtpState = null;
let loginOtpTimerInterval = null;
let isSubmittingLoginOtp = false;
let isResendingLoginOtp = false;
let loginOtpInputBound = false;

function stopLoginOtpTimer() {
  if (loginOtpTimerInterval) {
    clearInterval(loginOtpTimerInterval);
    loginOtpTimerInterval = null;
  }
}

function setLoginOtpError(msg) {
  const errEl = document.getElementById('pinOtpError');
  if (!errEl) return;
  if (!msg) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  } else {
    errEl.style.display = 'block';
    errEl.textContent = msg;
  }
}

function updateLoginOtpCountdown() {
  const state = activeLoginOtpState;
  if (!state) return;
  const now = Date.now();
  const timerRow = document.getElementById('pinOtpTimerRow');
  const timerVal = document.getElementById('pinOtpTimerValue');
  const resendBtn = document.getElementById('btnResendLoginOtp');

  const hasTelegram = Array.isArray(state.channels) && state.channels.includes('telegram');
  if (timerRow && timerVal) {
    if (hasTelegram && state.otpExpiresAtMs) {
      timerRow.style.display = 'inline-flex';
      const remSec = Math.max(0, Math.ceil((state.otpExpiresAtMs - now) / 1000));
      const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
      const ss = String(remSec % 60).padStart(2, '0');
      timerVal.textContent = remSec > 0 ? `${mm}:${ss}` : 'انتهت الصلاحية';
      timerRow.classList.toggle('is-urgent', remSec > 0 && remSec <= 15);
      timerRow.classList.toggle('is-expired', remSec === 0);
    } else {
      timerRow.style.display = 'none';
    }
  }

  if (resendBtn) {
    if (!hasTelegram) {
      resendBtn.style.display = 'none';
    } else {
      resendBtn.style.display = 'inline-flex';
      const otpExpired = !state.otpExpiresAtMs || now >= state.otpExpiresAtMs;
      const cooldownRem = otpExpired ? 0 : Math.max(0, Math.ceil(((state.resendAvailableAtMs || 0) - now) / 1000));
      if (isResendingLoginOtp) {
        resendBtn.disabled = true;
        resendBtn.textContent = '⏳ جاري الإرسال...';
      } else if (cooldownRem > 0) {
        resendBtn.disabled = true;
        resendBtn.textContent = `🔄 إعادة الإرسال (${cooldownRem}ث)`;
      } else {
        resendBtn.disabled = false;
        resendBtn.textContent = '🔄 إرسال كود جديد';
      }
    }
  }
}

function bindLoginOtpInputEvents() {
  if (loginOtpInputBound) return;
  const input = document.getElementById('pinOtpInput');
  if (!input) return;
  loginOtpInputBound = true;
  input.addEventListener('input', () => {
    if (!activeLoginOtpState || activeLoginOtpState.isRecovery) return;
    const digits = normalizePinDigits(input.value).replace(/\D+/g, '').slice(0, 6);
    if (input.value !== digits) input.value = digits;
    if (digits.length === 6 && !isSubmittingLoginOtp) {
      submitLoginOtpCode();
    }
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      submitLoginOtpCode();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      cancelLoginOtpFlow();
    }
  });
}

function showLoginOtpChallenge(challengeData) {
  stopLoginOtpTimer();
  const channels = Array.isArray(challengeData.channels) && challengeData.channels.length > 0
    ? challengeData.channels
    : ['totp'];
  const hasTelegram = channels.includes('telegram');
  const hasTotp = channels.includes('totp');
  const cooldownSec = Number(challengeData.resendCooldownSec) || 15;
  const otpExpiresAtMs = challengeData.telegramOtpExpiresAt
    ? new Date(challengeData.telegramOtpExpiresAt).getTime()
    : (hasTelegram ? Date.now() + 60 * 1000 : null);

  activeLoginOtpState = {
    twoFactorToken: challengeData.twoFactorToken,
    channels,
    hasRecoveryCodes: Boolean(challengeData.hasRecoveryCodes),
    isRecovery: false,
    otpExpiresAtMs: challengeData.telegramOtpSent === false && !challengeData.telegramOtpExpiresAt ? 0 : otpExpiresAtMs,
    resendAvailableAtMs: Date.now() + (challengeData.telegramOtpSent ? cooldownSec * 1000 : 0),
    userHint: challengeData.userHint || null
  };

  const keypad = document.getElementById('pinKeypad');
  const dots = document.getElementById('pinDots');
  const blocked = document.getElementById('pinDeviceBlockedPanel');
  const panel = document.getElementById('pinOtpPanel');
  const iconEl = document.getElementById('pinOtpIcon');
  const titleEl = document.getElementById('pinOtpTitle');
  const descEl = document.getElementById('pinOtpDesc');
  const input = document.getElementById('pinOtpInput');
  const recoveryBtn = document.getElementById('btnToggleRecoveryOtp');
  const hintBox = document.getElementById('pinRoleHint');
  const hintText = document.getElementById('pinRoleHintText');
  const hintIcon = document.getElementById('pinRoleHintIcon');

  if (keypad) keypad.style.display = 'none';
  if (dots) dots.style.display = 'none';
  if (blocked) blocked.style.display = 'none';
  if (hintBox) hintBox.classList.remove('is-error', 'is-success', 'is-loading');
  if (hintText) hintText.textContent = challengeData.userHint?.name ? `الحساب: ${challengeData.userHint.name}` : '';
  if (hintIcon) hintIcon.textContent = '🔐';

  if (iconEl) iconEl.textContent = hasTelegram ? '📨' : '📱';
  if (titleEl) {
    titleEl.textContent = hasTelegram && hasTotp
      ? 'التحقق الثنائي (تيليجرام / Authenticator)'
      : hasTelegram
      ? 'كود التحقق عبر تيليجرام'
      : 'رمز Google Authenticator (2FA)';
  }
  if (descEl) {
    descEl.textContent = challengeData.error || (
      hasTelegram
        ? 'تم إرسال كود تحقق مكوّن من 6 أرقام إلى بوت تيليجرام. صالح لمدة دقيقة واحدة فقط.'
        : 'أدخل الرمز المكون من 6 أرقام من تطبيق Google Authenticator.'
    );
  }
  if (recoveryBtn) {
    recoveryBtn.style.display = hasTotp && challengeData.hasRecoveryCodes ? 'inline-flex' : 'none';
    recoveryBtn.textContent = '🔑 رمز استرداد';
  }
  if (input) {
    input.value = '';
    input.maxLength = 6;
    input.inputMode = 'numeric';
    input.placeholder = '••••••';
    input.classList.remove('is-recovery');
  }

  setLoginOtpError(hasTelegram && challengeData.telegramOtpSent === false ? (challengeData.telegramOtpError || 'تعذر إرسال كود تيليجرام. اضغط على "إرسال كود جديد".') : '');
  if (panel) panel.style.display = 'block';
  bindLoginOtpInputEvents();
  updateLoginOtpCountdown();
  if (hasTelegram) {
    loginOtpTimerInterval = setInterval(updateLoginOtpCountdown, 500);
  }
  setTimeout(() => input?.focus(), 60);
}

function toggleLoginRecoveryMode() {
  if (!activeLoginOtpState) return;
  activeLoginOtpState.isRecovery = !activeLoginOtpState.isRecovery;
  const input = document.getElementById('pinOtpInput');
  const btn = document.getElementById('btnToggleRecoveryOtp');
  setLoginOtpError('');
  if (input) {
    input.value = '';
    if (activeLoginOtpState.isRecovery) {
      input.maxLength = 16;
      input.inputMode = 'text';
      input.placeholder = 'XXXXX-XXXXX';
      input.classList.add('is-recovery');
    } else {
      input.maxLength = 6;
      input.inputMode = 'numeric';
      input.placeholder = '••••••';
      input.classList.remove('is-recovery');
    }
    input.focus();
  }
  if (btn) {
    btn.textContent = activeLoginOtpState.isRecovery ? '🔢 رمز 6 أرقام' : '🔑 رمز استرداد';
  }
}

function cancelLoginOtpFlow() {
  stopLoginOtpTimer();
  activeLoginOtpState = null;
  isSubmittingLoginOtp = false;
  isResendingLoginOtp = false;
  const panel = document.getElementById('pinOtpPanel');
  const keypad = document.getElementById('pinKeypad');
  const dots = document.getElementById('pinDots');
  const hintBox = document.getElementById('pinRoleHint');
  const hintText = document.getElementById('pinRoleHintText');
  const hintIcon = document.getElementById('pinRoleHintIcon');
  if (panel) panel.style.display = 'none';
  if (keypad) keypad.style.display = 'grid';
  if (dots) dots.style.display = 'flex';
  if (hintBox) hintBox.classList.remove('is-error', 'is-success', 'is-loading');
  if (hintText) hintText.textContent = '';
  if (hintIcon) hintIcon.textContent = '';
  setLoginOtpError('');
  resetPinBuffer();
}

async function submitLoginOtpCode() {
  if (!activeLoginOtpState || isSubmittingLoginOtp) return;
  const input = document.getElementById('pinOtpInput');
  const submitBtn = document.getElementById('btnVerifyLoginOtp');
  const rawVal = String(input?.value || '').trim();
  const isRecovery = Boolean(activeLoginOtpState.isRecovery);
  const code = isRecovery ? rawVal : normalizePinDigits(rawVal).replace(/\D+/g, '');

  if (!code || (!isRecovery && code.length !== 6)) {
    setLoginOtpError(isRecovery ? 'أدخل رمز الاسترداد بشكل صحيح.' : 'يرجى إدخال كود التحقق المكوّن من 6 أرقام.');
    input?.focus();
    return;
  }

  isSubmittingLoginOtp = true;
  setLoginOtpError('');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = '⏳ جاري التحقق...'; }

  try {
    const res = await fetch('/api/auth/verify-2fa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        twoFactorToken: activeLoginOtpState.twoFactorToken,
        code,
        isRecoveryCode: isRecovery
      })
    });
    const data = await res.json();
    if (res.ok && data && data.success && data.user) {
      stopLoginOtpTimer();
      activeLoginOtpState = null;
      isSubmittingLoginOtp = false;
      currentActiveRequest = null;
      if (data.device) currentDeviceInfo = data.device;
      currentDeviceStatus = 'approved';

      const panel = document.getElementById('pinOtpPanel');
      const keypad = document.getElementById('pinKeypad');
      const dots = document.getElementById('pinDots');
      if (panel) panel.style.display = 'none';
      if (keypad) keypad.style.display = 'grid';
      if (dots) dots.style.display = 'flex';

      playSuccessChime();
      if (navigator.vibrate) navigator.vibrate([30, 40, 70]);
      applyUserRole(data.user);
      if (typeof showToast === 'function') {
        showToast(
          data.verifiedMethod === 'telegram_otp'
            ? `تم التحقق عبر تيليجرام وتسجيل الدخول كـ (${data.user.name}) ✅`
            : `أهلاً بك، تم تسجيل الدخول كـ (${data.user.name}) ✅`,
          'success'
        );
      }
      return;
    }

    playErrorBuzz();
    if (data && (data.code === 'TWO_FACTOR_EXPIRED' || data.code === 'TWO_FACTOR_LOCKED' || data.code === 'USER_NOT_AVAILABLE')) {
      cancelLoginOtpFlow();
      const hintBox = document.getElementById('pinRoleHint');
      const hintText = document.getElementById('pinRoleHintText');
      const hintIcon = document.getElementById('pinRoleHintIcon');
      if (hintBox) hintBox.classList.add('is-error');
      if (hintText) hintText.textContent = data.error || 'انتهت جلسة التحقق. أدخل رمز PIN مجدداً.';
      if (hintIcon) hintIcon.textContent = '❌';
      return;
    }

    setLoginOtpError((data && data.error) || 'كود التحقق غير صحيح.');
    if (input) {
      input.select();
      input.focus();
    }
  } catch (err) {
    playErrorBuzz();
    setLoginOtpError(err && err.message ? err.message : 'تعذر الاتصال بالخادم — حاول مجدداً.');
  } finally {
    isSubmittingLoginOtp = false;
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '✅ تأكيد الدخول'; }
  }
}

async function resendLoginOtpCode() {
  if (!activeLoginOtpState || isResendingLoginOtp) return;
  isResendingLoginOtp = true;
  setLoginOtpError('');
  updateLoginOtpCountdown();

  try {
    const res = await fetch('/api/auth/resend-login-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ twoFactorToken: activeLoginOtpState.twoFactorToken })
    });
    const data = await res.json();
    if (res.ok && data && data.success) {
      activeLoginOtpState.otpExpiresAtMs = data.telegramOtpExpiresAt
        ? new Date(data.telegramOtpExpiresAt).getTime()
        : (Date.now() + 60 * 1000);
      activeLoginOtpState.resendAvailableAtMs = Date.now() + ((Number(data.resendCooldownSec) || 15) * 1000);
      const descEl = document.getElementById('pinOtpDesc');
      if (descEl) descEl.textContent = data.message || 'تم إرسال كود تحقق جديد إلى تيليجرام (صالح لمدة دقيقة واحدة).';
      const input = document.getElementById('pinOtpInput');
      if (input) { input.value = ''; input.focus(); }
      if (typeof showToast === 'function') showToast('تم إرسال كود تحقق جديد إلى تيليجرام 📨', 'success');
    } else if (data && data.code === 'TWO_FACTOR_EXPIRED') {
      cancelLoginOtpFlow();
      const hintBox = document.getElementById('pinRoleHint');
      const hintText = document.getElementById('pinRoleHintText');
      if (hintBox) hintBox.classList.add('is-error');
      if (hintText) hintText.textContent = data.error || 'انتهت جلسة التحقق. أدخل رمز PIN مجدداً.';
    } else {
      if (data && data.retryAfterSec) {
        activeLoginOtpState.resendAvailableAtMs = Date.now() + data.retryAfterSec * 1000;
      }
      setLoginOtpError((data && data.error) || 'تعذر إعادة إرسال الكود.');
    }
  } catch (err) {
    setLoginOtpError(err && err.message ? err.message : 'تعذر الاتصال بالخادم.');
  } finally {
    isResendingLoginOtp = false;
    updateLoginOtpCountdown();
  }
}

window.pinKeyPress             = pinKeyPress;
window.pinKeyDelete            = pinKeyDelete;
window.quickFillPin            = quickFillPin;
window.showPinLockScreen       = showPinLockScreen;
window.showDeviceBlockedState  = showDeviceBlockedState;
window.showLoginOtpChallenge   = showLoginOtpChallenge;
window.submitLoginOtpCode      = submitLoginOtpCode;
window.resendLoginOtpCode      = resendLoginOtpCode;
window.toggleLoginRecoveryMode = toggleLoginRecoveryMode;
window.cancelLoginOtpFlow      = cancelLoginOtpFlow;
window.lockAppScreen           = lockAppScreen;
window.selectPinTargetUser     = selectPinTargetUser;
window.resetPinBuffer          = resetPinBuffer;
window.verifyEnteredPin        = verifyEnteredPin;
window.applyUserRole           = applyUserRole;
window.checkDeviceApprovalNow  = checkDeviceApprovalNow;
window.startDeviceReEnrollment = startDeviceReEnrollment;
window.getClientDeviceId       = getClientDeviceId;
window.setClientDeviceId       = setClientDeviceId;
window.setSessionToken         = setSessionToken;

function handlePinKeyboardInput(ev) {
  if (!document.body.classList.contains('auth-locked')) return;
  const screen = document.getElementById('pinLockScreen');
  if (!screen || screen.classList.contains('pin-hidden')) return;
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;

  // لا يعترض لوحة مفاتيح شاشة إدخال كود التحقق (Telegram OTP / 2FA)
  if (activeLoginOtpState) return;
  const otpPanel = document.getElementById('pinOtpPanel');
  if (otpPanel && otpPanel.style.display !== 'none') return;

  const normKey = normalizePinDigits(ev.key);
  if (/^\d$/.test(normKey)) {
    ev.preventDefault();
    pinKeyPress(normKey);
  } else if (ev.key === 'Backspace') {
    ev.preventDefault();
    pinKeyDelete();
  } else if (ev.key === 'Escape' || ev.key === 'Delete') {
    ev.preventDefault();
    resetPinBuffer();
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    verifyEnteredPin();
  }
}

function initSecuritySystem() {
  try {
    showPinLockScreen();
    document.addEventListener('keydown', handlePinKeyboardInput);
    loadSecuritySettings(true).catch(e => console.warn('loadSecuritySettings error:', e));
    console.log('[Security] Web Crypto ECDSA P-256 + Server Approval Workflow initialized');
  } catch (e) {
    console.error('[Security] initSecuritySystem failed:', e);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSecuritySystem);
} else {
  initSecuritySystem();
}

// ─────────────────────────────────────────────
//  [5] مركز الأمان (Security Center)، إدارة الموظفين، مراقبة المزامنة، وسجل التدقيق
// ─────────────────────────────────────────────
let _editableSecurityUsers = [];

async function loadSecuritySettingsTab() {
  try {
    const res = await fetch('/api/admin/users', { cache: 'no-store' });
    const data = await res.json();
    if (data && data.success) {
      _editableSecurityUsers = Array.isArray(data.users) && data.users.length > 0
        ? data.users.map(u => ({ ...u, pin: '' })) // لا يُعرض الهاش أو الرمز القديم أبداً
        : DEFAULT_SECURITY_USERS.map(u => ({ ...u }));
      isPinLockActive = Boolean(data.pinLockEnabled);
      isDeviceLockActive = Boolean(data.deviceLockEnabled);
      hideCostsForCashier = Boolean(data.hideCostsFromCashier);

      const lockCb = document.getElementById('chkPinLockEnabled');
      const devCb  = document.getElementById('chkDeviceLockEnabled');
      const hideCb = document.getElementById('chkHideCostsFromCashier');
      if (lockCb) lockCb.checked = isPinLockActive;
      if (devCb)  devCb.checked  = isDeviceLockActive;
      if (hideCb) hideCb.checked = hideCostsForCashier;

      const tgIdsEl = document.getElementById('secTelegramAllowedUserIds');
      const idleEl = document.getElementById('secSessionIdleMinutes');
      const absEl = document.getElementById('secSessionAbsHours');
      const expEl = document.getElementById('secApprovalExpiryMinutes');
      if (tgIdsEl) tgIdsEl.value = data.telegramAllowedUserIds || '';
      if (idleEl && data.sessionIdleTimeoutMinutes) idleEl.value = data.sessionIdleTimeoutMinutes;
      if (absEl && data.sessionAbsoluteTimeoutHours) absEl.value = data.sessionAbsoluteTimeoutHours;
      if (expEl && data.approvalExpiryMinutes) expEl.value = data.approvalExpiryMinutes;

      renderSecurityUsersEditor();
    }
  } catch (e) {
    console.warn('loadSecuritySettingsTab warn:', e);
  }
}

function initSecuritySettingsForm() {
  loadSecuritySettingsTab();
}

function renderSecurityUsersEditor() {
  const container = document.getElementById('securityUsersListContainer');
  if (!container) return;

  if (!Array.isArray(_editableSecurityUsers) || _editableSecurityUsers.length === 0) {
    _editableSecurityUsers = DEFAULT_SECURITY_USERS.map(u => ({ ...u }));
  }

  container.innerHTML = _editableSecurityUsers.map((u, idx) => {
    const roleBorder = u.role === 'admin' ? '#2563eb' : (u.role === 'inventory' ? '#d97706' : '#059669');
    const pinPlaceholder = u.pinSet ? 'اتركه فارغاً للإبقاء على الحالي' : '4-6 أرقام';
    return `
      <div class="sec-user-row" data-idx="${idx}" style="display:grid; grid-template-columns: 1.4fr 1fr 1.1fr auto auto; gap:0.55rem; align-items:center; background:#f8fafc; border:1.5px solid ${roleBorder}; border-radius:10px; padding:0.75rem;">
        <div>
          <label style="font-size:0.72rem; color:#64748b; display:block;">اسم الموظف</label>
          <input type="text" class="form-control form-control-sm" value="${escSecHtml(u.name || '')}" onchange="updateEditableUserField(${idx}, 'name', this.value)" placeholder="اسم الموظف">
        </div>
        <div>
          <label style="font-size:0.72rem; color:#64748b; display:block;">الصلاحية</label>
          <select class="form-control form-control-sm" onchange="updateEditableUserField(${idx}, 'role', this.value)">
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>👑 مدير عام</option>
            <option value="cashier" ${u.role === 'cashier' ? 'selected' : ''}>💼 كاشير / مبيعات</option>
            <option value="inventory" ${u.role === 'inventory' ? 'selected' : ''}>📦 أمين مستودع</option>
          </select>
        </div>
        <div>
          <label style="font-size:0.72rem; color:#64748b; display:block;">رمز PIN ${u.pinIsHashed ? '🔒 (مشفّر)' : ''}</label>
          <input type="password" inputmode="numeric" maxlength="6" class="form-control form-control-sm" value="${escSecHtml(u.pin || '')}" onchange="updateEditableUserField(${idx}, 'pin', this.value)" placeholder="${pinPlaceholder}" style="font-weight:800; letter-spacing:2px; text-align:center;">
        </div>
        <label style="display:flex; align-items:center; gap:0.3rem; font-size:0.78rem; font-weight:700; cursor:pointer; padding-top:1rem;">
          <input type="checkbox" ${u.active !== false ? 'checked' : ''} onchange="updateEditableUserField(${idx}, 'active', this.checked)">
          <span>مفعّل</span>
        </label>
        <div style="padding-top:1rem;">
          <button type="button" class="btn btn-xs btn-danger" onclick="removeSecurityUserRow(${idx})" title="حذف الحساب">🗑️</button>
        </div>
      </div>
    `;
  }).join('');
}

function updateEditableUserField(idx, field, val) {
  if (!_editableSecurityUsers[idx]) return;
  _editableSecurityUsers[idx][field] = val;
  if (field === 'role') renderSecurityUsersEditor();
}

function addSecurityUserRow() {
  _editableSecurityUsers.push({
    id: 'u-emp-' + Date.now(),
    name: 'موظف جديد',
    pin: '',
    pinSet: false,
    role: 'cashier',
    active: true,
    hideCosts: true
  });
  renderSecurityUsersEditor();
}

function removeSecurityUserRow(idx) {
  if (_editableSecurityUsers.length <= 1) {
    if (typeof showToast === 'function') showToast('يجب بقاء حساب مدير واحد على الأقل', 'warning');
    return;
  }
  _editableSecurityUsers.splice(idx, 1);
  renderSecurityUsersEditor();
}

async function saveUserSecuritySettings() {
  const lockActive = document.getElementById('chkPinLockEnabled')?.checked ?? true;
  const devLock    = document.getElementById('chkDeviceLockEnabled')?.checked ?? true;
  const hideCosts  = document.getElementById('chkHideCostsFromCashier')?.checked ?? true;
  const telegramAllowedUserIds = document.getElementById('secTelegramAllowedUserIds')?.value?.trim() || '';
  const sessionIdleTimeoutMinutes = parseInt(document.getElementById('secSessionIdleMinutes')?.value) || 30;
  const sessionAbsoluteTimeoutHours = parseInt(document.getElementById('secSessionAbsHours')?.value) || 12;
  const approvalExpiryMinutes = parseInt(document.getElementById('secApprovalExpiryMinutes')?.value) || 15;
  const alertMsg   = document.getElementById('pinSettingsAlertMsg');

  function showMsg(text, isError = false) {
    if (!alertMsg) return;
    alertMsg.style.display = 'block';
    alertMsg.style.background = isError ? '#fef2f2' : '#ecfdf5';
    alertMsg.style.color      = isError ? '#dc2626' : '#059669';
    alertMsg.style.border     = `1.5px solid ${isError ? '#fca5a5' : '#86efac'}`;
    alertMsg.textContent      = text;
  }

  try {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        users: _editableSecurityUsers,
        pinLockEnabled: lockActive,
        deviceLockEnabled: devLock,
        hideCostsFromCashier: hideCosts,
        telegramAllowedUserIds,
        sessionIdleTimeoutMinutes,
        sessionAbsoluteTimeoutHours,
        approvalExpiryMinutes
      })
    });
    const data = await res.json();
    if (data && data.success) {
      _editableSecurityUsers = data.users.map(u => ({ ...u, pin: '' }));
      isPinLockActive = Boolean(data.pinLockEnabled);
      isDeviceLockActive = Boolean(data.deviceLockEnabled);
      hideCostsForCashier = Boolean(data.hideCostsFromCashier);
      appPinLengths = [...new Set(data.users.filter(u => u.active).map(u => Number(u.pinLength) || 4))];
      renderSecurityUsersEditor();
      showMsg('✅ تم حفظ حسابات الموظفين وتشفير رموز PIN وسياسات الأمان بنجاح!', false);
      if (typeof showToast === 'function') showToast('تم حفظ إعدادات الأمان بنجاح ✅', 'success');
    } else {
      showMsg('❌ ' + (data?.error || 'تعذر حفظ التعديلات'), true);
    }
  } catch (err) {
    showMsg('❌ خطأ في الاتصال بالخادم: ' + err.message, true);
  }
}

function setSecurityDeviceFilter(filter) {
  _securityDeviceFilter = filter || 'all';
  document.querySelectorAll('#securityCenterFilters [data-dev-filter]').forEach(btn => {
    const active = btn.getAttribute('data-dev-filter') === _securityDeviceFilter;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-secondary', !active);
  });
  if (_lastDevicesPayload) renderSecurityCenterDevices(_lastDevicesPayload);
}

function renderSecurityCenterDevices(data) {
  const box = document.getElementById('trustedDevicesListContainer');
  const sumEl = document.getElementById('securityCenterSummary');
  const modeEl = document.getElementById('securityStorageModeBadge');
  if (!box) return;

  const s = data.summary || {};
  if (window.SettingsDashboard && typeof window.SettingsDashboard.updateDevicesBadge === 'function') {
    window.SettingsDashboard.updateDevicesBadge(s);
  }
  if (sumEl) {
    const tiles = [
      { label: 'موثوقة', val: s.approved || 0, color: '#059669', bg: '#ecfdf5' },
      { label: 'معلّقة', val: s.pending || 0, color: '#d97706', bg: '#fffbeb' },
      { label: 'مرفوضة', val: s.rejected || 0, color: '#dc2626', bg: '#fef2f2' },
      { label: 'ملغاة', val: s.revoked || 0, color: '#ea580c', bg: '#fff7ed' },
      { label: 'منتهية', val: s.expired || 0, color: '#64748b', bg: '#f8fafc' },
      { label: 'جلسات نشطة', val: s.activeSessions || 0, color: '#2563eb', bg: '#eff6ff' }
    ];
    sumEl.innerHTML = tiles.map(t => `
      <div style="background:${t.bg}; border:1px solid ${t.color}33; border-radius:10px; padding:0.55rem 0.7rem; text-align:center;">
        <div style="font-size:1.2rem; font-weight:900; color:${t.color};">${t.val}</div>
        <div style="font-size:0.72rem; color:#475569; font-weight:700;">${t.label}</div>
      </div>
    `).join('');
  }

  if (modeEl && data.storageModes) {
    const vals = Object.values(data.storageModes);
    const allNormalized = vals.every(v => v === 'table');
    const wh = data.policy && data.policy.telegramWebhookConfigured ? '🟢 مفعّل' : '🟡 غير مفعّل (اضغط زر تفعيل Webhook)';
    modeEl.innerHTML = `تخزين الأمان: <strong>${allNormalized ? '🟢 جداول SQL المعيارية' : '🟡 وضع احتياطي آمن (شغّل migration 004 للجداول المعيارية)'}</strong> | Telegram Webhook: <strong>${wh}</strong>`;
  }

  const allDevices = data.devices || [];
  const filtered = _securityDeviceFilter === 'all'
    ? allDevices
    : allDevices.filter(d => d.status === _securityDeviceFilter);

  if (filtered.length === 0) {
    box.innerHTML = `<div style="text-align:center; padding:1.25rem; color:#64748b;">لا توجد أجهزة ضمن هذا الفلتر حالياً.</div>`;
    return;
  }

  const rank = { pending: 0, approved: 1, revoked: 2, rejected: 3, expired: 4 };
  const sorted = [...filtered].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));

  box.innerHTML = sorted.map(d => {
    let badge = '<span class="badge badge-success">✅ موثوق</span>';
    let border = '#bbf7d0';
    let bg = '#f0fdf4';
    if (d.status === 'pending') {
      badge = '<span class="badge badge-warning" style="background:#fef3c7;color:#92400e;">⏳ معلّق</span>';
      border = '#fcd34d'; bg = '#fffbeb';
    } else if (d.status === 'rejected') {
      badge = '<span class="badge badge-danger" style="background:#fee2e2;color:#991b1b;">⛔ مرفوض</span>';
      border = '#fca5a5'; bg = '#fef2f2';
    } else if (d.status === 'revoked') {
      badge = '<span class="badge" style="background:#ffedd5;color:#9a3412;">🚫 ملغى الثقة</span>';
      border = '#fdba74'; bg = '#fff7ed';
    } else if (d.status === 'expired') {
      badge = '<span class="badge" style="background:#e2e8f0;color:#475569;">⏱️ منتهي</span>';
      border = '#cbd5e1'; bg = '#f8fafc';
    }

    const firstSeen = d.firstSeenAt ? new Date(d.firstSeenAt).toLocaleString('ar-EG', { hour12: true }) : '—';
    const lastSeen = d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString('ar-EG', { hour12: true }) : '—';
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; background:${bg}; border:1.5px solid ${border}; border-radius:10px; padding:0.85rem 1rem; margin-bottom:0.65rem;">
        <div>
          <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
            <strong style="font-size:0.95rem;">${escSecHtml(d.shortCode || d.id)}</strong>
            ${badge}
            ${d.isCurrentDevice ? '<span class="badge badge-primary">جهازك الحالي</span>' : ''}
            ${d.activeSessionsCount > 0 ? `<span class="badge" style="background:#dbeafe;color:#1e40af;">${d.activeSessionsCount} جلسة نشطة</span>` : ''}
            ${d.reEnrollRequired ? '<span class="badge" style="background:#fef9c3;color:#854d0e;">يتطلب إعادة تسجيل</span>' : ''}
          </div>
          <div style="font-size:0.82rem; color:#334155; margin-top:0.25rem;">
            📱 ${escSecHtml(d.deviceType || '')} | 💻 ${escSecHtml(d.browser || '')} — ${escSecHtml(d.os || '')}
            ${d.thumbprintShort ? ` | 🔐 <code>${escSecHtml(d.keyAlgorithm || 'ECDSA-P256')}:${escSecHtml(d.thumbprintShort)}…</code>` : ''}
          </div>
          <div style="font-size:0.74rem; color:#64748b; margin-top:0.15rem;">
            أول استخدام: ${escSecHtml(firstSeen)} | آخر استخدام: ${escSecHtml(lastSeen)}
            ${d.latestRequestId ? ` | الطلب: <code>${escSecHtml(d.latestRequestId)}</code>` : ''}
            ${d.lastUserName ? ` | آخر مستخدم: <strong>${escSecHtml(d.lastUserName)}</strong>` : (d.lastAttemptUser ? ` | محاولة باسم: <strong>${escSecHtml(d.lastAttemptUser)}</strong>` : '')}
          </div>
        </div>
        <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
          ${d.status !== 'approved' ? `<button type="button" class="btn btn-xs btn-success" onclick="deviceAdminAction('${escSecHtml(d.deviceId)}', 'approve')">✅ اعتماد</button>` : ''}
          ${!d.isCurrentDevice && d.status === 'pending' ? `<button type="button" class="btn btn-xs btn-danger" onclick="deviceAdminAction('${escSecHtml(d.deviceId)}', 'reject')">⛔ رفض</button>` : ''}
          ${!d.isCurrentDevice && d.status === 'approved' ? `<button type="button" class="btn btn-xs btn-warning" onclick="deviceAdminAction('${escSecHtml(d.deviceId)}', 'revoke')">🚫 إلغاء الثقة</button>` : ''}
          ${!d.isCurrentDevice ? `<button type="button" class="btn btn-xs" style="background:#0f172a;color:#fff;" onclick="deviceAdminAction('${escSecHtml(d.deviceId)}', 're-enroll')" title="إلغاء الثقة وإلزام الجهاز بإعادة التسجيل وموافقة Telegram">🔁 إعادة تسجيل</button>` : ''}
          ${!d.isCurrentDevice ? `<button type="button" class="btn btn-xs btn-secondary" onclick="deleteTrustedDevice('${escSecHtml(d.deviceId)}')" title="حذف السجل">🗑️</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function loadTrustedDevices(force = false) {
  const box = document.getElementById('trustedDevicesListContainer');
  if (!box) return;
  try {
    const res = await fetch(`/api/admin/devices${force ? '?force=1' : ''}`, { cache: 'no-store' });
    const data = await res.json();
    if (!data || !data.success) {
      box.innerHTML = `<div style="text-align:center; padding:1rem; color:#dc2626;">${escSecHtml(data?.error || 'تعذر تحميل الأجهزة')}</div>`;
      return;
    }
    _lastDevicesPayload = data;
    renderSecurityCenterDevices(data);
  } catch (e) {
    box.innerHTML = `<div style="text-align:center; padding:1rem; color:#dc2626;">تعذر تحميل الأجهزة: ${escSecHtml(e.message)}</div>`;
  }
}

async function deviceAdminAction(deviceId, action) {
  try {
    const res = await fetch(`/api/admin/devices/${encodeURIComponent(deviceId)}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    if (data && data.success) {
      if (typeof showToast === 'function') showToast(data.message || 'تم تحديث حالة الجهاز', 'success');
      loadTrustedDevices(true);
      loadAuditLogs(false);
    } else {
      if (typeof showToast === 'function') showToast(data?.error || 'تعذر تنفيذ الإجراء', 'error');
    }
  } catch (e) {
    if (typeof showToast === 'function') showToast('خطأ: ' + e.message, 'error');
  }
}

async function deleteTrustedDevice(deviceId) {
  try {
    const res = await fetch(`/api/admin/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data && data.success) {
      loadTrustedDevices(true);
      loadAuditLogs(false);
    }
  } catch (_) {}
}

async function kickAllOtherDevicesNow() {
  try {
    const res = await fetch('/api/admin/devices/kick-others', { method: 'POST' });
    const data = await res.json();
    if (data && data.success) {
      if (typeof showToast === 'function') showToast(data.message || 'تم إنهاء جلسات الأجهزة الأخرى', 'success');
      loadTrustedDevices(true);
      loadAuditLogs(false);
    }
  } catch (e) {
    if (typeof showToast === 'function') showToast('خطأ: ' + e.message, 'error');
  }
}

async function revokeAllDevicesNow(includeCurrent = false) {
  const confirmed = window.confirm(
    includeCurrent
      ? 'سيتم إلغاء الثقة بجميع الأجهزة بما فيها جهازك الحالي وإنهاء كل الجلسات! هل أنت متأكد؟'
      : 'سيتم إلغاء الثقة بجميع الأجهزة الأخرى وإنهاء جلساتها فوراً وإلزامها بموافقة Telegram جديدة. هل تريد المتابعة؟'
  );
  if (!confirmed) return;
  try {
    const res = await fetch('/api/admin/devices/revoke-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeCurrent })
    });
    const data = await res.json();
    if (data && data.success) {
      if (typeof showToast === 'function') showToast(data.message || 'تم إلغاء الثقة بالأجهزة', 'success');
      if (data.loggedOutCurrent) {
        handleForcedLockout('DEVICE_REVOKED', 'revoked', 'تم إلغاء جميع الأجهزة');
      } else {
        loadTrustedDevices(true);
        loadAuditLogs(false);
      }
    } else if (typeof showToast === 'function') {
      showToast(data?.error || 'تعذر تنفيذ الإجراء', 'error');
    }
  } catch (e) {
    if (typeof showToast === 'function') showToast('خطأ: ' + e.message, 'error');
  }
}

async function setupTelegramWebhookNow() {
  try {
    const res = await fetch('/api/admin/telegram/setup-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json();
    if (data && data.success) {
      if (typeof showToast === 'function') showToast(data.message || 'تم تفعيل Webhook بنجاح', 'success');
      loadTrustedDevices(true);
    } else {
      if (typeof showToast === 'function') showToast(data?.error || 'تعذر تفعيل Webhook', 'error');
    }
  } catch (e) {
    if (typeof showToast === 'function') showToast('خطأ: ' + e.message, 'error');
  }
}

async function loadSyncMonitor(force = false) {
  const grid = document.getElementById('syncMonitorGrid');
  if (!grid) return;
  try {
    const res = await fetch(`/api/admin/sync-monitor${force ? '?force=1' : ''}`, { cache: 'no-store' });
    const data = await res.json();
    if (!data || !data.success || !Array.isArray(data.channels)) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:#dc2626;">تعذر تحميل مراقبة المزامنة</div>`;
      return;
    }

    grid.innerHTML = data.channels.map(ch => {
      let badge = '<span class="badge" style="background:#e2e8f0;color:#475569;">لم يُزامن بعد</span>';
      let border = '#cbd5e1';
      if (ch.status === 'ok') {
        badge = '<span class="badge badge-success">🟢 متزامن بنجاح</span>';
        border = '#86efac';
      } else if (ch.status === 'stale') {
        badge = '<span class="badge badge-warning" style="background:#fef3c7;color:#92400e;">🟡 متأخر (>24 ساعة)</span>';
        border = '#fcd34d';
      } else if (ch.status === 'error') {
        badge = '<span class="badge badge-danger" style="background:#fee2e2;color:#991b1b;">🔴 آخر محاولة فشلت</span>';
        border = '#fca5a5';
      }

      const lastTime = ch.lastSyncAt ? new Date(ch.lastSyncAt).toLocaleString('ar-EG', { hour12: true }) : '—';
      return `
        <div style="background:#f8fafc; border:1.5px solid ${border}; border-radius:12px; padding:0.9rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem; margin-bottom:0.45rem;">
            <strong style="font-size:0.9rem; color:#0f172a;">${escSecHtml(ch.label)}</strong>
            ${badge}
          </div>
          <div style="font-size:0.78rem; color:#475569; line-height:1.65;">
            <div>📦 المحفوظ بالنظام: <strong>${Number(ch.dbCount || 0).toLocaleString('en-US')}</strong></div>
            <div>🕒 آخر مزامنة: <strong>${escSecHtml(lastTime)}</strong></div>
            <div>📊 آخر دفعة: مستلم ${ch.received} | جديد ${ch.created} | محدّث ${ch.updated}</div>
            ${ch.lastError ? `<div style="color:#dc2626; font-weight:700; margin-top:0.25rem;">⚠️ ${escSecHtml(ch.lastError)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:#dc2626;">تعذر تحميل المزامنة: ${escSecHtml(e.message)}</div>`;
  }
}

async function loadAuditLogs(force = false) {
  const tbody = document.getElementById('auditLogsTableBody');
  if (!tbody) return;
  try {
    const cat = document.getElementById('auditLogCategoryFilter')?.value || 'all';
    const q = document.getElementById('auditLogSearchInput')?.value?.trim() || '';
    const url = `/api/admin/audit-logs?category=${encodeURIComponent(cat)}&q=${encodeURIComponent(q)}${force ? '&force=1' : ''}`;
    const res = await fetch(url, { cache: 'no-store' });
    const data = await res.json();
    if (!data || !data.success) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#dc2626;">${escSecHtml(data?.error || 'تعذر تحميل السجل')}</td></tr>`;
      return;
    }
    const logs = data.logs || [];
    if (logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:1.5rem;">لا توجد حركات مطابقة في سجل التدقيق</td></tr>`;
      return;
    }

    const AUDIT_ACTION_LABELS = {
      USER_PERMISSIONS_UPDATED: 'تعديل صلاحيات مستخدم',
      USER_PERMISSIONS_COPIED: 'نسخ صلاحيات بين مستخدمين',
      USER_CREATED: 'إضافة مستخدم جديد',
      USER_UPDATED: 'تعديل بيانات مستخدم',
      USER_DELETED: 'حذف مستخدم',
      USER_PIN_RESET: 'إعادة تعيين رمز PIN',
      USER_TOGGLED_ACTIVE: 'تفعيل / تعطيل مستخدم',
      ROLE_CREATED: 'إنشاء دور مخصص',
      ROLE_UPDATED: 'تعديل صلاحيات دور',
      ROLE_SAVED: 'حفظ دور مخصص',
      ROLE_DELETED: 'حذف دور مخصص',
      SETTINGS_UPDATE: 'تحديث الإعدادات'
    };

    tbody.innerHTML = logs.map(l => {
      const dt = l.timestamp ? new Date(l.timestamp).toLocaleString('ar-EG', { hour12: true }) : '—';
      const actLabel = AUDIT_ACTION_LABELS[l.action] || l.action || '';
      const detStr = l.details ? JSON.stringify(l.details) : '—';
      return `
        <tr>
          <td style="white-space:nowrap;">${escSecHtml(dt)}</td>
          <td><strong>${escSecHtml(l.actorName || '')}</strong> <span style="font-size:0.72rem;color:#64748b;">(${escSecHtml(l.actorRole || '')})</span></td>
          <td style="font-family:monospace; font-size:0.75rem;">${escSecHtml(l.deviceCode || '—')}${l.requestId ? `<br>${escSecHtml(l.requestId)}` : ''}</td>
          <td><span class="badge badge-primary">${escSecHtml(actLabel)}</span> ${l.targetLabel ? `<div style="font-size:0.76rem;margin-top:2px;">${escSecHtml(l.targetLabel)}</div>` : ''}</td>
          <td style="font-size:0.75rem; color:#475569; max-width:260px; word-break:break-word;">${escSecHtml(detStr)}</td>
        </tr>
      `;
    }).join('');
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#dc2626;">خطأ: ${escSecHtml(e.message)}</td></tr>`;
  }
}

window.loadSecuritySettingsTab   = loadSecuritySettingsTab;
window.addSecurityUserRow        = addSecurityUserRow;
window.removeSecurityUserRow     = removeSecurityUserRow;
window.updateEditableUserField   = updateEditableUserField;
window.saveUserSecuritySettings  = saveUserSecuritySettings;
window.loadTrustedDevices        = loadTrustedDevices;
window.setSecurityDeviceFilter   = setSecurityDeviceFilter;
window.deviceAdminAction         = deviceAdminAction;
window.deleteTrustedDevice       = deleteTrustedDevice;
window.kickAllOtherDevicesNow    = kickAllOtherDevicesNow;
window.revokeAllDevicesNow       = revokeAllDevicesNow;
window.setupTelegramWebhookNow   = setupTelegramWebhookNow;
window.loadSyncMonitor           = loadSyncMonitor;
window.loadAuditLogs             = loadAuditLogs;

function handlePinLockToggle(enabled) {
  isPinLockActive = enabled;
  const badge = document.getElementById('pinSettingsStatusBadge');
  if (badge) {
    badge.textContent = enabled ? 'قفل PIN مفعّل' : 'قفل PIN معطّل';
    if (badge.classList.contains('sd-badge')) {
      badge.classList.toggle('is-success', Boolean(enabled));
      badge.classList.toggle('is-neutral', !enabled);
      badge.style.background = '';
    } else {
      badge.style.background = enabled ? '#059669' : '#64748b';
    }
  }
}

function toggleInputVisibility(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;
  if (input.type === 'password') {
    input.type = 'text';
    if (btn) btn.textContent = '🙈';
  } else {
    input.type = 'password';
    if (btn) btn.textContent = '👁️';
  }
}

// ─────────────────────────────────────────────
//  [6] محرك كاميرا الموقع الذكية المباشرة للتعرف التلقائي على الباركود
//  Dual-Engine: Html5Qrcode + ZXing Core مع تسريع BarcodeDetector التلقائي
// ─────────────────────────────────────────────
let isScanningActive = false;
let html5QrInstance = null;
let currentCameraFacing = 'environment'; // 'environment' (back) | 'user' (front)
let currentActiveScannerContext = null;
let scannerGuidanceTimer = null;
let isScannerTorchActive = false;
let lastDecodedBarcode = null;
let lastDecodedTimestamp = 0;

// إرجاع قائمة الصيغ المدعومة الكاملة من Html5Qrcode (ZXing)
function getTargetBarcodeFormats() {
  if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
    return [
      Html5QrcodeSupportedFormats.EAN_13,
      Html5QrcodeSupportedFormats.EAN_8,
      Html5QrcodeSupportedFormats.CODE_128,
      Html5QrcodeSupportedFormats.CODE_39,
      Html5QrcodeSupportedFormats.UPC_A,
      Html5QrcodeSupportedFormats.UPC_E,
      Html5QrcodeSupportedFormats.ITF,
      Html5QrcodeSupportedFormats.QR_CODE
    ];
  }
  return undefined;
}

// مؤقت إظهار نصيحة التوجيه للمستخدم عند تأخر القراءة
function startScannerGuidanceTimer(context) {
  if (scannerGuidanceTimer) clearTimeout(scannerGuidanceTimer);
  const pillId = context === 'batch' ? 'batchScannerGuidancePill' : 'universalScannerGuidancePill';
  const pill = document.getElementById(pillId);
  if (pill) pill.style.display = 'none';

  scannerGuidanceTimer = setTimeout(() => {
    if (isScanningActive && pill) {
      pill.style.display = 'inline-flex';
    }
  }, 3200);
}

function hideScannerGuidanceTip(context) {
  if (scannerGuidanceTimer) {
    clearTimeout(scannerGuidanceTimer);
    scannerGuidanceTimer = null;
  }
  const pillId = context === 'batch' ? 'batchScannerGuidancePill' : 'universalScannerGuidancePill';
  const pill = document.getElementById(pillId);
  if (pill) pill.style.display = 'none';
}

// تشغيل كاميرا الموقع الحية المباشرة مع قراءة الإطارات الذكية
async function startLiveCameraScanner(context) {
  currentActiveScannerContext = context;
  await stopLiveCameraScanner();

  const isAssign = context === 'assign';
  const isBatch = context === 'batch';
  const qrId = isBatch ? 'batchScannerQrContainer' : (isAssign ? 'assignScannerQrContainer' : 'universalScannerQrContainer');
  const videoId = isBatch ? 'batchScannerVideo' : (isAssign ? 'assignScannerVideo' : 'universalScannerVideo');

  const qrContainer = document.getElementById(qrId);
  const videoEl = document.getElementById(videoId);

  if (!qrContainer) {
    console.error('[Scanner] Missing QR container element:', qrId);
    return;
  }

  // إخفاء الـ video الثابت وإظهار حاوية البث المباشر
  if (videoEl) videoEl.style.display = 'none';
  qrContainer.style.display = 'block';
  qrContainer.innerHTML = '';

  hideScannerGuidanceTip(context);

  if (typeof Html5Qrcode === 'undefined') {
    console.error('[Scanner] Html5Qrcode library not loaded.');
    showCameraPermissionNotice(context, 'تعذر تحميل مكتبة قراءة الباركود، يرجى تحديث الصفحة.');
    return;
  }

  try {
    const formats = getTargetBarcodeFormats();

    // فحص ما إذا كان المتصفح يدعم BarcodeDetector فعلياً لصيغ الباركود الخطية EAN-13
    let enableNativeBarcodeDetector = false;
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window && typeof BarcodeDetector.getSupportedFormats === 'function') {
      try {
        const supported = await BarcodeDetector.getSupportedFormats();
        if (Array.isArray(supported) && (supported.includes('ean_13') || supported.includes('code_128'))) {
          enableNativeBarcodeDetector = true;
          console.log('[Scanner] Native BarcodeDetector supports 1D formats:', supported);
        } else {
          console.log('[Scanner] Native BarcodeDetector lacks 1D barcode formats, defaulting to Pure ZXing High-Definition Engine.');
        }
      } catch (e) {
        enableNativeBarcodeDetector = false;
      }
    }

    html5QrInstance = new Html5Qrcode(qrId, {
      formatsToSupport: formats,
      verbose: false,
      experimentalFeatures: {
        useBarCodeDetectorIfSupported: enableNativeBarcodeDetector
      }
    });

    // إعدادات الكاميرا: دقة عالية (1080p أو 720p) لمنع انضغاط وتغبيش خطوط الباركود الرفيعة
    const videoConstraints = {
      facingMode: currentCameraFacing,
      width: { min: 640, ideal: 1280, max: 1920 },
      height: { min: 480, ideal: 720, max: 1080 }
    };

    const scanConfig = {
      fps: 15,
      videoConstraints: videoConstraints,
      disableFlip: false,
      qrbox: function(viewfinderWidth, viewfinderHeight) {
        // مستطيل عريض يطابق إطار التوجيه البصري (Reticle Box)
        const w = Math.min(Math.floor(viewfinderWidth * 0.90), 520);
        const h = Math.min(Math.floor(viewfinderHeight * 0.65), 260);
        return { width: Math.max(w, 240), height: Math.max(h, 120) };
      }
    };

    const onScanSuccess = (decodedText) => {
      if (!isScanningActive) return;
      const cleanCode = String(decodedText || '').trim();
      if (!cleanCode) return;

      const now = performance.now();
      if (cleanCode === lastDecodedBarcode && (now - lastDecodedTimestamp < 1800)) {
        return; // منع المعالجة المتكررة لنفس الرمز
      }

      lastDecodedBarcode = cleanCode;
      lastDecodedTimestamp = now;

      console.log('[Scanner] Barcode successfully decoded [' + context + ']:', cleanCode);
      hideScannerGuidanceTip(context);

      if (context !== 'batch') {
        isScanningActive = false;
      }
      onBarcodeDecoded(cleanCode, context);
    };

    const onScanError = () => {
      // إطار بدون باركود أثناء البث الطبيعي
    };

    try {
      await html5QrInstance.start({ facingMode: currentCameraFacing }, scanConfig, onScanSuccess, onScanError);
      isScanningActive = true;
      startScannerGuidanceTimer(context);
    } catch (camErr) {
      console.warn('[Scanner] HD facingMode start failed, trying fallback to basic stream:', camErr);
      const fallbackConfig = {
        fps: 12,
        disableFlip: false,
        qrbox: scanConfig.qrbox
      };
      await html5QrInstance.start({}, fallbackConfig, onScanSuccess, onScanError);
      isScanningActive = true;
      startScannerGuidanceTimer(context);
    }

    // تفعيل التركيز التلقائي المستمر وتقريب العدسة البصري إن وُجد
    try {
      const activeVideo = qrContainer.querySelector('video');
      if (activeVideo && activeVideo.srcObject) {
        const videoTrack = activeVideo.srcObject.getVideoTracks()[0];
        if (videoTrack && videoTrack.getCapabilities && videoTrack.applyConstraints) {
          const caps = videoTrack.getCapabilities();
          const advanced = [];

          if (caps.focusMode && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            advanced.push({ focusMode: 'continuous' });
          }

          if (caps.zoom && caps.zoom.min !== undefined && caps.zoom.max !== undefined) {
            const optimalZoom = Math.min(caps.zoom.max, Math.max(caps.zoom.min, 1.25));
            if (optimalZoom > caps.zoom.min) {
              advanced.push({ zoom: optimalZoom });
            }
          }

          if (advanced.length > 0) {
            await videoTrack.applyConstraints({ advanced });
            console.log('[Scanner] Camera advanced capabilities applied:', advanced);
          }

          setTimeout(() => {
            if (activeVideo) {
              console.log(`[Scanner] Active camera resolution: ${activeVideo.videoWidth}x${activeVideo.videoHeight} (${videoTrack.label || 'Default Camera'})`);
            }
          }, 600);
        }
      }
    } catch (focusErr) {
      console.debug('[Scanner] Optional camera constraints note:', focusErr);
    }

  } catch (err) {
    console.error('[Scanner] Camera initialization failed:', err);
    showCameraPermissionNotice(context, 'يرجى السماح بالوصول للكاميرا في المتصفح لاستخدام المسح التلقائي');
  }
}

// إيقاف الكاميرا وتفريغ الموارد بأمان تام
async function stopLiveCameraScanner() {
  isScanningActive = false;
  hideScannerGuidanceTip(currentActiveScannerContext);

  if (html5QrInstance) {
    try {
      if (html5QrInstance.isScanning) {
        await html5QrInstance.stop();
      }
      try { html5QrInstance.clear(); } catch (e) {}
    } catch (e) {
      console.warn('[Scanner] Stop warning:', e);
    } finally {
      html5QrInstance = null;
    }
  }

  isScannerTorchActive = false;
}

// تبديل الكاميرا (أمامية / خلفية)
async function toggleScannerCameraDevice(context) {
  currentCameraFacing = currentCameraFacing === 'environment' ? 'user' : 'environment';
  if (navigator.vibrate) navigator.vibrate(20);
  await startLiveCameraScanner(context);
}

// تشغيل فلاش الكاميرا (Torch) إن وجد
async function toggleScannerTorch(context) {
  const isAssign = context === 'assign';
  const isBatch = context === 'batch';
  const qrId = isBatch ? 'batchScannerQrContainer' : (isAssign ? 'assignScannerQrContainer' : 'universalScannerQrContainer');
  const qrContainer = document.getElementById(qrId);

  const videoTrack = qrContainer?.querySelector('video')?.srcObject?.getVideoTracks()?.[0];
  if (!videoTrack || !videoTrack.applyConstraints) {
    if (typeof showToast === 'function') showToast('الفلاش غير مدعوم على هذه الكاميرا', 'warning');
    return;
  }

  const caps = videoTrack.getCapabilities ? videoTrack.getCapabilities() : {};
  if (!caps.torch) {
    if (typeof showToast === 'function') showToast('الفلاش غير متوفر على هذا الجهاز', 'warning');
    return;
  }

  try {
    isScannerTorchActive = !isScannerTorchActive;
    await videoTrack.applyConstraints({
      advanced: [{ torch: isScannerTorchActive }]
    });
    if (typeof showToast === 'function') {
      showToast(isScannerTorchActive ? 'تم تشغيل فلاش الكاميرا 🔦' : 'تم إيقاف الفلاش', 'info');
    }
    const btnTorch = document.getElementById('btnBatchTorch');
    if (btnTorch) {
      btnTorch.classList.toggle('active', isScannerTorchActive);
    }
  } catch (e) {
    console.warn('[Scanner] Torch apply error:', e);
    if (typeof showToast === 'function') showToast('تعذر تغيير وضع الفلاش', 'error');
  }
}

function showCameraPermissionNotice(context, errMsg) {
  const isAssign = context === 'assign';
  const isBatch = context === 'batch';
  const qrContainerId = isBatch ? 'batchScannerQrContainer' : (isAssign ? 'assignScannerQrContainer' : 'universalScannerQrContainer');
  const qrContainer = document.getElementById(qrContainerId);

  if (qrContainer) {
    qrContainer.style.display = 'block';
    qrContainer.innerHTML = [
      '<div style="padding:1.5rem 1rem; text-align:center; color:#ffffff; background:#0f172a; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center;">',
      '  <span style="font-size:2.5rem; margin-bottom:0.4rem;">📷</span>',
      '  <strong style="font-size:0.98rem; margin-bottom:0.35rem; color:#f87171;">الكاميرا بحاجة لإذن المتصفح</strong>',
      '  <p style="font-size:0.8rem; color:#94a3b8; margin-bottom:1rem; max-width:260px; line-height:1.4;">',
      '    ' + escapeHtml(errMsg || 'يرجى الضغط على علامة القفل 🔒 بجانب عنوان الموقع وتفعيل خيار (الكاميرا Camera)'),
      '  </p>',
      '  <button type="button" class="btn btn-sm btn-primary" onclick="startLiveCameraScanner(\'' + context + '\')" style="font-weight:700;">',
      '    <span>🔄</span>',
      '    <span>إعادة محاولة تشغيل الكاميرا</span>',
      '  </button>',
      '</div>'
    ].join('\n');
  }
}

// ─────────────────────────────────────────────//  [8] نافذة تعريف باركود لصنف بالجرد (مع فحص ومنع التكرار الصارم)
// ─────────────────────────────────────────────
let assignTargetProduct = null;

function openAssignBarcodeModal(productId) {
  const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
  assignTargetProduct = products.find(p => p.id === productId);
  if (!assignTargetProduct) {
    if (typeof showToast === 'function') showToast('لم يتم العثور على الصنف المحدد', 'error');
    return;
  }

  const modal = document.getElementById('assignBarcodeModal');
  if (!modal) return;

  // تعبئة بيانات الصنف المستهدف
  const imgEl   = document.getElementById('assignProdImg');
  const nameEl  = document.getElementById('assignProdName');
  const codeEl  = document.getElementById('assignProdCodeBadge');
  const metaEl  = document.getElementById('assignProdMeta');
  const bcTagEl = document.getElementById('assignProdCurrentBarcodeText');
  const idEl    = document.getElementById('assignTargetProdId');
  const manualInp = document.getElementById('assignManualBarcodeInput');

  if (imgEl)   imgEl.src = assignTargetProduct.image || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80';
  if (nameEl)  nameEl.textContent = assignTargetProduct.name || 'بدون اسم';
  if (codeEl)  codeEl.textContent = `كود: [${assignTargetProduct.code || 'PRD'}]`;
  if (metaEl)  metaEl.textContent = `الماركة: ${assignTargetProduct.brand || 'عام'} • القسم: ${assignTargetProduct.category || 'عام'}`;
  if (idEl)    idEl.value = assignTargetProduct.id;
  if (manualInp) manualInp.value = assignTargetProduct.barcode || '';

  if (bcTagEl) {
    if (assignTargetProduct.barcode) {
      bcTagEl.textContent = assignTargetProduct.barcode;
      bcTagEl.className = 'current-bc-tag has-val';
    } else {
      bcTagEl.textContent = 'غير معرّف بعد';
      bcTagEl.className = 'current-bc-tag';
    }
  }

  // إخفاء التنبيهات
  document.getElementById('barcodeDuplicateAlertBox').style.display = 'none';
  document.getElementById('barcodeSuccessAlertBox').style.display = 'none';
  document.getElementById('assignScannerLiveWrapper').style.display = 'block';

  document.body.style.overflow = 'hidden';
  modal.style.display = 'flex';
  modal.classList.add('active');
  setTimeout(() => startLiveCameraScanner('assign'), 80);
}

function closeAssignBarcodeModal() {
  stopLiveCameraScanner();
  const modal = document.getElementById('assignBarcodeModal');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.remove('active');
  }
  document.body.style.overflow = '';
  assignTargetProduct = null;
}

// إعادة تشغيل الكاميرا لمسح كود آخر بعد ظهور التنبيه
function resetAssignScannerForRetry() {
  document.getElementById('barcodeDuplicateAlertBox').style.display = 'none';
  document.getElementById('assignScannerLiveWrapper').style.display = 'block';
  const manualInp = document.getElementById('assignManualBarcodeInput');
  if (manualInp) manualInp.value = '';
  startLiveCameraScanner('assign');
}

// حفظ الباركود المدخل يدوياً
function saveManualAssignedBarcode() {
  const manualInp = document.getElementById('assignManualBarcodeInput');
  if (!manualInp) return;
  const val = manualInp.value.trim();
  if (!val) {
    if (typeof showToast === 'function') showToast('يرجى كتابة رقم الباركود أولاً', 'warning');
    return;
  }
  processBarcodeAssignment(val);
}

// المعالجة المركزية لربط الباركود وفحص منع التكرار
async function processBarcodeAssignment(scannedBarcode) {
  if (!assignTargetProduct) return;
  const cleanBarcode = scannedBarcode.trim();

  // فحص هل الباركود مطابق للباركود الحالي لنفس هذا الصنف؟
  if (assignTargetProduct.barcode && assignTargetProduct.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase()) {
    playSuccessChime();
    if (typeof showToast === 'function') {
      showToast('هذا الباركود معرّف بالفعل لهذا الصنف مسبقاً ✅', 'info');
    }
    return;
  }

  // 1. فحص التكرار محلياً في قاعدة الأصناف state.products
  const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
  const duplicate = products.find(p => 
    p.barcode && 
    p.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase() && 
    p.id !== assignTargetProduct.id
  );

  // ⛔ في حال وجود تكرار: الرفض الصارم وإظهار كارت التنبيه الأحمر بالأرقام والأسماء
  if (duplicate) {
    stopLiveCameraScanner();
    playErrorBuzz();
    if (navigator.vibrate) navigator.vibrate([100, 60, 120]);

    // تعبئة تفاصيل الصنف المكرر
    const dupBox    = document.getElementById('barcodeDuplicateAlertBox');
    const dupCodeEl = document.getElementById('dupItemCode');
    const dupNameEl = document.getElementById('dupItemName');
    const dupBrandEl = document.getElementById('dupItemBrand');
    const dupBcEl   = document.getElementById('dupBarcodeVal');
    const goToBtn   = document.getElementById('btnGoToDupItem');

    if (dupCodeEl)  dupCodeEl.textContent  = `[${duplicate.code || 'بدون كود'}] (رقم المعرّف: ${duplicate.id})`;
    if (dupNameEl)  dupNameEl.textContent  = duplicate.name || 'بدون اسم';
    if (dupBrandEl) dupBrandEl.textContent = `${duplicate.brand || 'عام'} - ${duplicate.category || 'عام'}`;
    if (dupBcEl)    dupBcEl.textContent    = cleanBarcode;

    if (goToBtn) {
      goToBtn._dupProductId = duplicate.id;
      goToBtn.onclick = () => locateProductInInventory(duplicate.id);
    }

    // إخفاء الكاميرا وإظهار رسالة التكرار
    document.getElementById('assignScannerLiveWrapper').style.display = 'none';
    if (dupBox) dupBox.style.display = 'block';

    if (typeof showToast === 'function') {
      showToast(`⛔ مرفوض! هذا الباركود معرف مسبقاً للصنف: "${duplicate.name}"`, 'error');
    }
    return;
  }

  // 2. إذا لم يكن هناك تكرار: إرسال الطلب وحفظه في السيرفر وSupabase
  stopLiveCameraScanner();
  const successBox = document.getElementById('barcodeSuccessAlertBox');
  const successMsg = document.getElementById('barcodeSuccessMsgText');

  try {
    const res = await fetch(`/api/products/${assignTargetProduct.id}/barcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: cleanBarcode })
    });
    const data = await res.json();

    if (data.success) {
      // حفظ ناجح ✅
      playSuccessChime();
      if (navigator.vibrate) navigator.vibrate([40, 40, 80]);

      // تحديث الصنف محلياً في الـ state
      assignTargetProduct.barcode = cleanBarcode;
      const localProd = products.find(p => p.id === assignTargetProduct.id);
      if (localProd) localProd.barcode = cleanBarcode;

      // تحديث شارة الصنف بالنافذة
      const bcTagEl = document.getElementById('assignProdCurrentBarcodeText');
      if (bcTagEl) {
        bcTagEl.textContent = cleanBarcode;
        bcTagEl.className = 'current-bc-tag has-val';
      }

      // إظهار رسالة النجاح
      if (successMsg) {
        successMsg.innerHTML = `تم ربط الباركود <strong>(${escapeHtml(cleanBarcode)})</strong> بنجاح بالصنف: <br><strong>${escapeHtml(assignTargetProduct.name)}</strong>`;
      }
      if (successBox) successBox.style.display = 'flex';
      document.getElementById('assignScannerLiveWrapper').style.display = 'none';

      // تحديث قائمة الجرد والكتالوج إن كانا معروضين
      if (typeof renderInventoryList === 'function') {
        renderInventoryList();
      }
      if (typeof renderCatalog === 'function') {
        renderCatalog();
      }

      if (typeof showToast === 'function') {
        showToast(`✅ تم ربط الباركود (${cleanBarcode}) بنجاح`, 'success');
      }

      // إغلاق النافذة تلقائياً بعد 1.8 ثانية
      setTimeout(closeAssignBarcodeModal, 1800);

    } else if (data.error === 'duplicate' && data.existingProduct) {
      // رفض من السيرفر بسبب التكرار
      playErrorBuzz();
      const dup = data.existingProduct;
      document.getElementById('dupItemCode').textContent  = `[${dup.code}] (معرّف: ${dup.id})`;
      document.getElementById('dupItemName').textContent  = dup.name;
      document.getElementById('dupItemBrand').textContent = `${dup.brand} - ${dup.category}`;
      document.getElementById('dupBarcodeVal').textContent= cleanBarcode;
      document.getElementById('assignScannerLiveWrapper').style.display = 'none';
      document.getElementById('barcodeDuplicateAlertBox').style.display = 'block';
    } else {
      playErrorBuzz();
      if (typeof showToast === 'function') {
        showToast(data.error || 'فشل حفظ الباركود', 'error');
      }
    }
  } catch (err) {
    playErrorBuzz();
    if (typeof showToast === 'function') {
      showToast('حدث خطأ أثناء الاتصال بالخادم لحفظ الباركود', 'error');
    }
  }
}

// الانتقال للصنف المكرر بالجرد
// ─────────────────────────────────────────────
// دالة مساعدة: الانتقال للصنف المكرر (تُستدعى من HTML بدون معامل)
// ─────────────────────────────────────────────
function locateDuplicateItemInInventory() {
  const btn = document.getElementById('btnGoToDupItem');
  if (btn && btn._dupProductId) {
    locateProductInInventory(btn._dupProductId);
    return;
  }
  // احتياطي: البحث عن الصنف بالباركود المكتوب
  const manualInp = document.getElementById('assignManualBarcodeInput');
  const scannedCode = (manualInp ? manualInp.value : '').trim();
  if (scannedCode && typeof state !== 'undefined' && state.products) {
    const dup = state.products.find(function(p) {
      return p.barcode && p.barcode.trim().toLowerCase() === scannedCode.toLowerCase() &&
        (!assignTargetProduct || p.id !== assignTargetProduct.id);
    });
    if (dup) { locateProductInInventory(dup.id); return; }
  }
  closeAssignBarcodeModal();
  if (typeof switchTab === 'function') switchTab('inventory');
}
function locateProductInInventory(productId) {
  closeAssignBarcodeModal();
  if (typeof switchTab === 'function') {
    switchTab('inventory');
  }

  setTimeout(() => {
    // تصفير البحث والفلتر
    if (typeof setInventoryQuickFilter === 'function') setInventoryQuickFilter('all');
    const searchInp = document.getElementById('inventorySearchInput');
    const targetProd = (typeof state !== 'undefined' && state.products) ? state.products.find(p => p.id === productId) : null;

    if (searchInp && targetProd) {
      searchInp.value = targetProd.code || targetProd.name;
      if (typeof handleInventorySearch === 'function') handleInventorySearch(searchInp.value);
    }

    // التمرير والتركيز بالوميض الذهبي
    setTimeout(() => {
      const card = document.getElementById(`invCard-${productId}`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('flash-highlight');
        setTimeout(() => card.classList.remove('flash-highlight'), 2500);
      }
    }, 350);
  }, 200);
}

// ─────────────────────────────────────────────
//  [9] النافذة العامة لمسح الباركود (للفاتورة والجرد)
// ─────────────────────────────────────────────
let universalScannerMode = 'invoice'; // 'invoice' | 'inventory'

function openUniversalBarcodeScanner(mode = 'invoice') {
  universalScannerMode = mode;
  const modal = document.getElementById('appBarcodeScannerModal');
  if (!modal) return;

  const titleEl = document.getElementById('universalScannerTitle');
  const subEl   = document.getElementById('universalScannerSubtitle');
  const resBox  = document.getElementById('universalScanResultBox');
  const inpEl   = document.getElementById('universalManualBarcodeInput');

  if (resBox) resBox.style.display = 'none';
  if (inpEl) inpEl.value = '';

  if (mode === 'inventory') {
    if (titleEl) titleEl.textContent = '🔍 مسح باركود للبحث السريع في الجرد';
    if (subEl)   subEl.textContent   = 'وجّه الكاميرا نحو باركود الصنف للوصول إليه مباشرة في المخزن';
  } else {
    if (titleEl) titleEl.textContent = '📷 مسح الباركود لإضافته للفاتورة';
    if (subEl)   subEl.textContent   = 'وجّه الكاميرا نحو باركود الصنف وسيُضاف تلقائياً للفاتورة الحالية';
  }

  document.body.style.overflow = 'hidden';
  modal.style.display = 'flex';
  modal.classList.add('active');
  setTimeout(() => startLiveCameraScanner('universal'), 80);
}

function openInventoryBarcodeSearchModal() {
  openUniversalBarcodeScanner('inventory');
}

function closeUniversalBarcodeScanner() {
  stopLiveCameraScanner();
  const modal = document.getElementById('appBarcodeScannerModal');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.remove('active');
  }
  document.body.style.overflow = '';
}

function executeUniversalBarcodeScan(barcode) {
  if (!barcode || !barcode.trim()) return;
  onBarcodeDecoded(barcode.trim(), 'universal');
}

// عند نجاح أي مسح باركود (من الكاميرا الحية المباشرة أو الإدخال اليدوي)
function onBarcodeDecoded(decodedText, context) {
  const code = (decodedText || '').trim();
  if (!code) return;

  if (context === 'batch') {
    handleBatchDetectedBarcode(code);
    return;
  }

  if (context === 'assign') {
    processBarcodeAssignment(code);
    return;
  }

  // Universal Scanner (فاتورة أو جرد)
  stopLiveCameraScanner();
  playSuccessChime();
  if (navigator.vibrate) navigator.vibrate([40, 30, 80]);

  const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
  // البحث بالكود أو الباركود المسجل
  const found = products.find(p => 
    (p.barcode && p.barcode.trim().toLowerCase() === code.toLowerCase()) ||
    (p.code && p.code.trim().toLowerCase() === code.toLowerCase())
  );

  const resBox  = document.getElementById('universalScanResultBox');
  const resCode = document.getElementById('universalScanResultCode');
  const resProd = document.getElementById('universalScanResultProduct');

  if (found) {
    if (resBox) {
      resBox.style.display = 'block';
      resBox.style.background = '#ecfdf5';
      resBox.style.border = '1.5px solid #86efac';
    }
    if (resCode) resCode.textContent = `[${code}]`;
    if (resProd) resProd.textContent = `✅ عثر على: ${found.name}`;

    if (universalScannerMode === 'invoice') {
      // إضافة للفاتورة
      if (typeof addToCart === 'function') {
        addToCart(found.id);
      }
      if (typeof showToast === 'function') {
        showToast(`✅ تمت إضافة "${found.name}" للفاتورة بنجاح`, 'success');
      }
      setTimeout(closeUniversalBarcodeScanner, 1400);

    } else if (universalScannerMode === 'inventory') {
      // الانتقال للصنف بالجرد
      closeUniversalBarcodeScanner();
      locateProductInInventory(found.id);
      if (typeof showToast === 'function') {
        showToast(`🔍 تم العثور على الصنف: ${found.name}`, 'info');
      }
    }

  } else {
    // لم يتم العثور على صنف
    playErrorBuzz();
    if (resBox) {
      resBox.style.display = 'block';
      resBox.style.background = '#fef2f2';
      resBox.style.border = '1.5px solid #fca5a5';
    }
    if (resCode) resCode.textContent = `[${code}]`;
    if (resProd) {
      resProd.innerHTML = `
        <span style="color:#dc2626;">❌ هذا الباركود غير مسجل لأي صنف في النظام</span>
        <div style="font-size:0.78rem; color:#64748b; margin-top:0.35rem;">
          يمكنك تعريفه بسهولة بالذهاب للجرد والضغط على "إضافة باركود" بجانب الصنف
        </div>
      `;
    }

    // إعادة فتح الكاميرا بعد ثانيتين
    setTimeout(() => {
      startLiveCameraScanner('universal');
    }, 2200);
  }
}

// ─────────────────────────────────────────────
//  [10] مستمعي الأحداث العامة
// ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initSecuritySettingsForm();
});

// إيقاف الكاميرا تلقائياً عند مغادرة الصفحة أو إخفائها (تحرير الموارد وعدم تشغيل الكاميرا في الخلفية)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && isScanningActive) {
    stopLiveCameraScanner();
  }
});

window.addEventListener('beforeunload', () => {
  try { stopLiveCameraScanner(); } catch(e) {}
});

window.addEventListener('pagehide', () => {
  stopLiveCameraScanner();
});

// مستمع لوحة المفاتيح الموحد لشاشة القفل مُعرّف في handlePinKeyboardInput أعلاه (بدون تكرار)


// ─────────────────────────────────────────────
//  [11] نظام تسجيل باركود المنتجات الذكي والشامل (Batch Registration)
// ─────────────────────────────────────────────
let batchSessionStats = {
  success: 0,
  skipped: 0,
  conflict: 0,
  failed: 0
};
let batchCurrentDetectedBarcode = null;
let batchSelectedProduct = null;
let batchLastProcessedBarcode = null;
let batchLastScanTimestamp = 0;
let isBatchScannerPaused = false;
let batchSearchDebounceTimer = null;

function updateBatchStatsUI() {
  const sEl = document.getElementById('batchStatSuccess');
  const kEl = document.getElementById('batchStatSkipped');
  const cEl = document.getElementById('batchStatConflict');
  const fEl = document.getElementById('batchStatFailed');
  if (sEl) sEl.textContent = batchSessionStats.success;
  if (kEl) kEl.textContent = batchSessionStats.skipped;
  if (cEl) cEl.textContent = batchSessionStats.conflict;
  if (fEl) fEl.textContent = batchSessionStats.failed;
}

function resetBatchSessionStats() {
  batchSessionStats = { success: 0, skipped: 0, conflict: 0, failed: 0 };
  updateBatchStatsUI();
  if (typeof showToast === 'function') {
    showToast('تم تصفير إحصائيات الجلسة 🔄', 'info');
  }
}

function openBatchBarcodeRegistrationModal() {
  const modal = document.getElementById('batchBarcodeRegistrationModal');
  if (!modal) return;

  clearBatchItemState();
  updateBatchStatsUI();

  // تجميد تمرير الصفحة الخلفية فوراً لمنع تحرك المحتوى
  document.body.style.overflow = 'hidden';

  modal.style.display = 'flex';
  modal.classList.add('active');
  isBatchScannerPaused = false;

  const iconEl = document.getElementById('btnBatchToggleCameraIcon');
  const textEl = document.getElementById('btnBatchToggleCameraText');
  const badgeEl = document.getElementById('batchScannerBadge');
  const badgeText = document.getElementById('batchScannerBadgeText');
  if (iconEl) iconEl.textContent = '⏸️';
  if (textEl) textEl.textContent = 'إيقاف الكاميرا';
  if (badgeEl) badgeEl.style.opacity = '1';
  if (badgeText) badgeText.textContent = 'ماسح ذكي نشط';

  // بدء تشغيل كاميرا الموقع الحية المباشرة
  setTimeout(() => startLiveCameraScanner('batch'), 80);
}

function closeBatchBarcodeModal() {
  stopLiveCameraScanner();
  const modal = document.getElementById('batchBarcodeRegistrationModal');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.remove('active');
  }
  // استعادة التمرير الطبيعي للصفحة
  document.body.style.overflow = '';
  clearBatchItemState();
}

function clearBatchItemState() {
  batchCurrentDetectedBarcode = null;
  batchSelectedProduct = null;
  batchLastProcessedBarcode = null;

  const codeEl = document.getElementById('batchDetectedCodeVal');
  const badgeEl = document.getElementById('batchDetectedStatusBadge');
  const hintEl = document.getElementById('batchDetectedHint');
  const copyBtn = document.getElementById('btnBatchCopyCode');
  const alertBox = document.getElementById('batchAlertBox');
  const searchInp = document.getElementById('batchSearchInput');
  const resultsDiv = document.getElementById('batchSearchResults');
  const selCard = document.getElementById('batchSelectedProduct');
  const saveBtn = document.getElementById('btnBatchConfirmSave');

  if (codeEl) codeEl.textContent = 'لم يتم مسح أي باركود بعد';
  if (badgeEl) {
    badgeEl.textContent = 'بانتظار توجيه الكاميرا...';
    badgeEl.className = 'detected-status-badge status-waiting';
  }
  if (hintEl) hintEl.textContent = 'وجّه الكاميرا نحو باركود الصنف ليتم التعرف عليه تلقائياً ومباشرة';
  if (copyBtn) copyBtn.style.display = 'none';
  if (alertBox) {
    alertBox.style.display = 'none';
    alertBox.innerHTML = '';
  }
  if (searchInp) searchInp.value = '';
  if (resultsDiv) {
    resultsDiv.style.display = 'none';
    resultsDiv.innerHTML = '';
  }
  if (selCard) selCard.style.display = 'none';
  if (saveBtn) saveBtn.disabled = true;
}

// معالجة الباركود المكتشف من كاميرا الـ Batch
async function handleBatchDetectedBarcode(rawBarcode) {
  const barcode = String(rawBarcode || '').trim();
  if (!barcode) return;

  const now = performance.now();
  // منع المعالجة المتكررة لنفس الكود خلال 2.5 ثانية إذا كان لا يزال أمام الكاميرا
  if (barcode === batchLastProcessedBarcode && (now - batchLastScanTimestamp < 2500)) {
    return;
  }

  batchLastProcessedBarcode = barcode;
  batchLastScanTimestamp = now;
  batchCurrentDetectedBarcode = barcode;

  playSuccessChime();
  if (navigator.vibrate) navigator.vibrate([35, 45]);

  // تحديث كارت الباركود المكتشف
  const codeEl = document.getElementById('batchDetectedCodeVal');
  const badgeEl = document.getElementById('batchDetectedStatusBadge');
  const copyBtn = document.getElementById('btnBatchCopyCode');
  const alertBox = document.getElementById('batchAlertBox');
  const hintEl = document.getElementById('batchDetectedHint');
  const saveBtn = document.getElementById('btnBatchConfirmSave');

  if (codeEl) codeEl.textContent = barcode;
  if (copyBtn) copyBtn.style.display = 'inline-flex';

  // البحث عن الباركود في قاعدة بيانات المنتجات
  const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
  const existingOwner = products.find(p => 
    p.barcode && String(p.barcode).trim().toLowerCase() === barcode.toLowerCase()
  );

  if (existingOwner) {
    // الحالة الأولى: الباركود مسجل مسبقاً في الموقع
    if (badgeEl) {
      badgeEl.textContent = '✅ مسجل مسبقاً';
      badgeEl.className = 'detected-status-badge status-registered';
    }
    if (hintEl) {
      hintEl.textContent = `هذا الباركود معرف مسبقاً للصنف: ${existingOwner.name}`;
    }

    if (alertBox) {
      alertBox.style.display = 'block';
      alertBox.innerHTML = `
        <div style="background:#eff6ff; border:1.5px solid #3b82f6; border-radius:12px; padding:0.85rem; color:#1e3a8a;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
            <strong style="font-size:0.92rem;">ℹ️ الباركود مسجل مسبقاً لهذا الصنف:</strong>
            <span class="badge badge-code">[${existingOwner.code || 'PRD'}]</span>
          </div>
          <div style="font-size:0.95rem; font-weight:800; margin-bottom:0.25rem;">${escapeHtml(existingOwner.name)}</div>
          <div style="font-size:0.78rem; color:#475569; margin-bottom:0.6rem;">
            الماركة: ${escapeHtml(existingOwner.brand || 'عام')} • القسم: ${escapeHtml(existingOwner.category || 'عام')}
          </div>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="locateProductInInventory('${existingOwner.id}'); closeBatchBarcodeModal();">
              <span>🔍</span>
              <span>عرض في المخزون</span>
            </button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="skipCurrentBatchBarcode()">
              <span>⏭️</span>
              <span>تخطي والانتقال للتالي</span>
            </button>
          </div>
        </div>
      `;
    }

    if (saveBtn) saveBtn.disabled = true;

  } else {
    // الحالة الثانية: الباركود جديد وغير مسجل
    if (badgeEl) {
      badgeEl.textContent = '🆕 باركود جديد';
      badgeEl.className = 'detected-status-badge status-new';
    }
    if (hintEl) {
      hintEl.textContent = 'باركود جديد غير مسجل. اختر الصنف المناسب من الأسفل لتأكيد ربطه به.';
    }

    if (alertBox) {
      alertBox.style.display = 'block';
      alertBox.innerHTML = `
        <div style="background:#ecfdf5; border:1.5px solid #10b981; border-radius:12px; padding:0.65rem 0.85rem; color:#065f46; font-size:0.85rem; font-weight:700; display:flex; align-items:center; gap:0.5rem;">
          <span style="font-size:1.15rem;">✨</span>
          <span>باركود جديد جاهز للربط! ابحث عن الصنف بالأسفل واضغط تأكيد الحفظ</span>
        </div>
      `;
    }

    const searchInp = document.getElementById('batchSearchInput');
    if (searchInp) searchInp.focus();

    if (batchSelectedProduct) {
      if (saveBtn) saveBtn.disabled = false;
    } else {
      if (saveBtn) saveBtn.disabled = true;
    }
  }

  // الحفاظ على استمرار عمل الماسح
  isScanningActive = true;
  const videoEl = document.getElementById('batchScannerVideo');
  if (videoEl && liveScannerStream) {
    startBarcodeDetectionLoop(videoEl, 'batch');
  }
}

// البحث الفوري في المنتجات لربطها بالباركود
function handleBatchProductSearchInput(rawQuery) {
  const query = (rawQuery || '').trim().toLowerCase();
  const resultsContainer = document.getElementById('batchSearchResults');
  const spinner = document.getElementById('batchSearchSpinner');
  if (!resultsContainer) return;

  if (batchSearchDebounceTimer) clearTimeout(batchSearchDebounceTimer);

  if (!query) {
    resultsContainer.style.display = 'none';
    resultsContainer.innerHTML = '';
    return;
  }

  if (spinner) spinner.style.display = 'inline-block';

  batchSearchDebounceTimer = setTimeout(() => {
    if (spinner) spinner.style.display = 'none';
    const products = (typeof state !== 'undefined' && state.products) ? state.products : [];

    const matches = products.filter(p => {
      const name = (p.name || '').toLowerCase();
      const code = (p.code || '').toLowerCase();
      const brand = (p.brand || '').toLowerCase();
      const barcode = (p.barcode || '').toLowerCase();
      return name.includes(query) || code.includes(query) || brand.includes(query) || barcode.includes(query);
    }).slice(0, 15);

    if (matches.length === 0) {
      resultsContainer.style.display = 'block';
      resultsContainer.innerHTML = `
        <div style="padding:0.75rem; text-align:center; color:#94a3b8; font-size:0.82rem;">
          لم يتم العثور على أي صنف يطابق "${escapeHtml(query)}"
        </div>
      `;
      return;
    }

    resultsContainer.style.display = 'block';
    resultsContainer.innerHTML = matches.map(p => `
      <div class="search-res-item" onclick="selectBatchProductForLink('${p.id}')">
        <div class="search-res-info">
          <span class="search-res-name">${escapeHtml(p.name)}</span>
          <span class="search-res-meta">
            كود: [${escapeHtml(p.code || 'PRD')}] • ماركة: ${escapeHtml(p.brand || 'عام')}
            ${p.barcode ? `• باركود: <b style="color:#059669;">${escapeHtml(p.barcode)}</b>` : '• <span style="color:#f59e0b;">(بدون باركود)</span>'}
          </span>
        </div>
        <button type="button" class="btn btn-xs btn-outline-primary" style="font-weight:700;">اختيار</button>
      </div>
    `).join('');
  }, 120);
}

function selectBatchProductForLink(productId) {
  const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
  const prod = products.find(p => p.id === productId);
  if (!prod) return;

  batchSelectedProduct = prod;

  const resultsContainer = document.getElementById('batchSearchResults');
  if (resultsContainer) resultsContainer.style.display = 'none';

  const selCard = document.getElementById('batchSelectedProduct');
  const imgEl   = document.getElementById('batchSelProdImg');
  const nameEl  = document.getElementById('batchSelProdName');
  const codeEl  = document.getElementById('batchSelProdCode');
  const metaEl  = document.getElementById('batchSelProdMeta');
  const bcTagEl = document.getElementById('batchSelProdBcTag');

  if (imgEl)   imgEl.src = prod.image || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80';
  if (nameEl)  nameEl.textContent = prod.name || 'بدون اسم';
  if (codeEl)  codeEl.textContent = prod.code || 'PRD';
  if (metaEl)  metaEl.textContent = `${prod.brand || 'عام'} • ${prod.category || 'عام'}`;
  if (bcTagEl) {
    if (prod.barcode) {
      bcTagEl.textContent = prod.barcode;
      bcTagEl.style.color = '#059669';
    } else {
      bcTagEl.textContent = 'لا يوجد';
      bcTagEl.style.color = '#d97706';
    }
  }

  if (selCard) selCard.style.display = 'block';

  // التحقق من تعارض محتمل إذا كان الباركود مسجلاً لصنف آخر
  if (batchCurrentDetectedBarcode) {
    const existingOwner = products.find(p => 
      p.barcode && String(p.barcode).trim().toLowerCase() === batchCurrentDetectedBarcode.toLowerCase()
    );

    if (existingOwner && existingOwner.id !== prod.id) {
      batchSessionStats.conflict++;
      updateBatchStatsUI();
      playErrorBuzz();

      const alertBox = document.getElementById('batchAlertBox');
      const badgeEl = document.getElementById('batchDetectedStatusBadge');
      if (badgeEl) {
        badgeEl.textContent = '⛔ باركود متعارض';
        badgeEl.className = 'detected-status-badge status-conflict';
      }

      if (alertBox) {
        alertBox.style.display = 'block';
        alertBox.innerHTML = `
          <div style="background:#fef2f2; border:2px solid #ef4444; border-radius:12px; padding:0.85rem; color:#991b1b;">
            <div style="font-weight:800; font-size:0.95rem; margin-bottom:0.35rem;">⛔ تحذير تعارض في الباركود!</div>
            <p style="font-size:0.82rem; margin:0 0 0.6rem 0; line-height:1.4;">
              هذا الباركود <strong>(${escapeHtml(batchCurrentDetectedBarcode)})</strong> مرتبط حالياً بالصنف: 
              <br><strong>[${escapeHtml(existingOwner.code || 'PRD')}] ${escapeHtml(existingOwner.name)}</strong>
              <br>ولا يمكن ربطه بالصنف الجديد بصمت دون موافقة صريحة.
            </p>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-danger" onclick="executeBatchBarcodeReassign('${existingOwner.id}', '${prod.id}', '${escapeHtml(batchCurrentDetectedBarcode)}')" style="font-weight:700;">
                <span>⚠️</span>
                <span>نقل وتصحيح الباركود للصنف المختار</span>
              </button>
              <button type="button" class="btn btn-sm btn-secondary" onclick="skipCurrentBatchBarcode()">
                <span>⏭️</span>
                <span>تخطي وعدم التغيير</span>
              </button>
            </div>
          </div>
        `;
      }

      const saveBtn = document.getElementById('btnBatchConfirmSave');
      if (saveBtn) saveBtn.disabled = true;
      return;
    }
  }

  const saveBtn = document.getElementById('btnBatchConfirmSave');
  if (saveBtn && batchCurrentDetectedBarcode) {
    saveBtn.disabled = false;
  }
}

function clearBatchSelectedProduct() {
  batchSelectedProduct = null;
  const selCard = document.getElementById('batchSelectedProduct');
  if (selCard) selCard.style.display = 'none';

  const saveBtn = document.getElementById('btnBatchConfirmSave');
  if (saveBtn) saveBtn.disabled = true;
}

// تأكيد وحفظ الباركود للصنف المختار
async function confirmBatchBarcodeAssignment() {
  if (!batchCurrentDetectedBarcode) {
    if (typeof showToast === 'function') showToast('يرجى مسح باركود أولاً', 'warning');
    return;
  }
  if (!batchSelectedProduct) {
    if (typeof showToast === 'function') showToast('يرجى اختيار الصنف المراد ربطه بالباركود', 'warning');
    return;
  }

  const barcodeToSave = String(batchCurrentDetectedBarcode).trim();
  const targetProdId = batchSelectedProduct.id;
  const targetProdName = batchSelectedProduct.name;

  const saveBtn = document.getElementById('btnBatchConfirmSave');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span>⏳</span><span>جاري الحفظ والربط...</span>';
  }

  try {
    const res = await fetch(`/api/products/${targetProdId}/barcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: barcodeToSave })
    });
    const data = await res.json();

    if (data.success) {
      batchSessionStats.success++;
      updateBatchStatsUI();
      playSuccessChime();
      if (navigator.vibrate) navigator.vibrate([40, 60, 40]);

      // تحديث الصنف محلياً في الـ state
      const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
      const localProd = products.find(p => p.id === targetProdId);
      if (localProd) localProd.barcode = barcodeToSave;

      if (typeof renderInventoryList === 'function') {
        renderInventoryList();
      }

      if (typeof showToast === 'function') {
        showToast(`✅ تم ربط الباركود (${barcodeToSave}) بالصنف: "${targetProdName}" بنجاح`, 'success');
      }

      clearBatchItemState();

      const alertBox = document.getElementById('batchAlertBox');
      if (alertBox) {
        alertBox.style.display = 'block';
        alertBox.innerHTML = `
          <div style="background:#ecfdf5; border:1.5px solid #10b981; border-radius:12px; padding:0.75rem; color:#065f46; font-size:0.86rem; font-weight:700;">
            ✅ تم حفظ وربط الباركود (${escapeHtml(barcodeToSave)}) بنجاح!
            <div style="font-size:0.78rem; color:#047857; margin-top:2px;">الماسح نشط وتلقائي — وجّه الكاميرا للصنف التالي فوراً</div>
          </div>
        `;
      }

      resumeBatchScannerLoop();

    } else if (data.error === 'duplicate') {
      batchSessionStats.conflict++;
      updateBatchStatsUI();
      playErrorBuzz();
      if (typeof showToast === 'function') {
        showToast(`⛔ تعارض: الباركود مسجل مسبقاً لصنف آخر`, 'error');
      }
    } else {
      batchSessionStats.failed++;
      updateBatchStatsUI();
      playErrorBuzz();
      if (typeof showToast === 'function') {
        showToast(data.error || 'فشل حفظ الباركود', 'error');
      }
    }
  } catch (err) {
    batchSessionStats.failed++;
    updateBatchStatsUI();
    playErrorBuzz();
    console.error('Batch confirm error:', err);
    if (typeof showToast === 'function') {
      showToast('تعذر الاتصال بالخادم لحفظ الباركود', 'error');
    }
  } finally {
    if (saveBtn) {
      saveBtn.innerHTML = '<span>💾</span><span>تأكيد وحفظ الباركود</span>';
    }
  }
}

// تنفيذ نقل وتصحيح الباركود للصنف المختار (حالة التعارض)
async function executeBatchBarcodeReassign(oldOwnerId, newOwnerId, barcode) {
  try {
    const res = await fetch('/api/barcodes/reassign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barcode: barcode,
        targetProductId: newOwnerId
      })
    });
    const data = await res.json();

    if (data.success) {
      batchSessionStats.success++;
      updateBatchStatsUI();
      playSuccessChime();

      const products = (typeof state !== 'undefined' && state.products) ? state.products : [];
      const oldP = products.find(p => p.id === oldOwnerId);
      if (oldP) oldP.barcode = '';
      const newP = products.find(p => p.id === newOwnerId);
      if (newP) newP.barcode = barcode;

      if (typeof renderInventoryList === 'function') renderInventoryList();

      if (typeof showToast === 'function') {
        showToast(`✅ تم نقل وتصحيح الباركود بنجاح`, 'success');
      }

      clearBatchItemState();
      resumeBatchScannerLoop();

    } else {
      playErrorBuzz();
      if (typeof showToast === 'function') {
        showToast(data.error || 'فشل نقل الباركود', 'error');
      }
    }
  } catch (e) {
    playErrorBuzz();
    console.error('Reassign error:', e);
  }
}

// تخطي الباركود الحالي والانتقال للصنف التالي
function skipCurrentBatchBarcode() {
  batchSessionStats.skipped++;
  updateBatchStatsUI();

  clearBatchItemState();

  if (typeof showToast === 'function') {
    showToast('تم التخطي ⏭️ وجّه الكاميرا للصنف التالي', 'info');
  }

  resumeBatchScannerLoop();
}

function resumeBatchScannerLoop() {
  isScanningActive = true;
  batchCurrentDetectedBarcode = null;
  startScannerGuidanceTimer('batch');
}

// تبديل إيقاف / استئناف المسح
function toggleBatchScannerActive() {
  isBatchScannerPaused = !isBatchScannerPaused;
  const iconEl = document.getElementById('btnBatchToggleCameraIcon');
  const textEl = document.getElementById('btnBatchToggleCameraText');
  const badgeEl = document.getElementById('batchScannerBadge');
  const badgeText = document.getElementById('batchScannerBadgeText');

  if (isBatchScannerPaused) {
    stopLiveCameraScanner();
    if (iconEl) iconEl.textContent = '▶️';
    if (textEl) textEl.textContent = 'تشغيل الكاميرا';
    if (badgeEl) badgeEl.style.opacity = '0.5';
    if (badgeText) badgeText.textContent = 'الكاميرا متوقفة مؤقتاً';
  } else {
    startLiveCameraScanner('batch');
    if (iconEl) iconEl.textContent = '⏸️';
    if (textEl) textEl.textContent = 'إيقاف الكاميرا';
    if (badgeEl) badgeEl.style.opacity = '1';
    if (badgeText) badgeText.textContent = 'ماسح ذكي نشط';
  }
}

function copyBatchDetectedBarcode() {
  if (!batchCurrentDetectedBarcode) return;
  if (navigator.clipboard) {
    navigator.clipboard.writeText(batchCurrentDetectedBarcode).then(() => {
      if (typeof showToast === 'function') showToast(`تم نسخ الباركود: ${batchCurrentDetectedBarcode}`, 'info');
    });
  }
}





