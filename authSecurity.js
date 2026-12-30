'use strict';

const crypto = require('crypto');
const dataStore = require('./dataStore');
const telegramService = require('./telegramService');
const deviceCrypto = require('./deviceCrypto');
const securityStore = require('./securityStore');
const rbacService = require('./rbacService');
const totpSecurity = require('./totpSecurity');

// ── Timeouts & Policy Defaults ──
const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;      // 30 دقيقة خمول
const DEFAULT_ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 ساعة مطلقة
const SESSION_TTL_MS = DEFAULT_ABSOLUTE_TIMEOUT_MS;
const CHALLENGE_TTL_MS = 2 * 60 * 1000;              // دقيقتان للتحدي (Nonce)
const DEFAULT_APPROVAL_TTL_MS = 15 * 60 * 1000;      // 15 دقيقة لطلب الموافقة
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;   // 5 دقائق لتحدي المصادقة الثنائية
const TELEGRAM_LOGIN_OTP_TTL_MS = 60 * 1000;         // دقيقة واحدة (60 ثانية) لصلاحية كود تحقق تيليجرام عند الدخول
const TELEGRAM_LOGIN_OTP_RESEND_COOLDOWN_MS = 15 * 1000;
const TELEGRAM_LOGIN_OTP_MAX_RESENDS = 3;
const TELEGRAM_NOTIFY_COOLDOWN_MS = 2 * 60 * 1000;
const TELEGRAM_RESEND_COOLDOWN_MS = 20 * 1000;

const PENDING_REQ_COOKIE = 'aboramez_pending_req';
const SESSION_COOKIE = 'aboramez_sess';
const CSRF_COOKIE = 'aboramez_csrf';
const LEGACY_DEV_COOKIE = 'aboramez_dev_id';

// In-memory brute force tracker (PIN lockout after repeated failures)
const _pinFailureTracker = new Map();
const MAX_PIN_FAILURES = 5;
const PIN_LOCKOUT_MS = 10 * 60 * 1000; // 10 دقائق قفل مؤقت بعد 5 محاولات خاطئة

// In-memory short-lived CSRF tokens for Telegram GET->POST confirmation pages
const _confirmPageNonces = new Map();

// In-memory pending 2FA challenges keyed by SHA-256(twoFactorToken)
const _pending2FAChallenges = new Map();

function pruneInMemoryMaps() {
  const now = Date.now();
  for (const [k, v] of _pinFailureTracker.entries()) {
    if (v.lockedUntil && v.lockedUntil < now && (now - v.lastFailAt) > PIN_LOCKOUT_MS) {
      _pinFailureTracker.delete(k);
    } else if (!v.lockedUntil && (now - v.lastFailAt) > PIN_LOCKOUT_MS) {
      _pinFailureTracker.delete(k);
    }
  }
  for (const [k, v] of _confirmPageNonces.entries()) {
    if (v.expiresAt < now) _confirmPageNonces.delete(k);
  }
  for (const [k, v] of _pending2FAChallenges.entries()) {
    if (v.expiresAt < now) _pending2FAChallenges.delete(k);
  }
}
const _pruneTimer = setInterval(pruneInMemoryMaps, 60 * 1000);
if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();

function escTelegramHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getServerCookieSecret(settings = null) {
  const envSec = String(process.env.SESSION_SIGNING_SECRET || process.env.COOKIE_SECRET || '').trim();
  if (envSec) return envSec;
  const s = settings || (typeof dataStore.getSettings === 'function' ? dataStore.getSettings() : {}) || {};
  const seed = [
    s.sessionSigningSecret || '',
    s.shareLinkSecret || '',
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '',
    s.telegramBotToken || '',
    process.env.TELEGRAM_BOT_TOKEN || ''
  ].filter(Boolean).join('|');
  if (seed) return deviceCrypto.sha256Hex('aboramez-cookie-v2:' + seed);
  if (!global.__aboramezEphemeralCookieSecret) {
    global.__aboramezEphemeralCookieSecret = crypto.randomBytes(32).toString('hex');
  }
  return global.__aboramezEphemeralCookieSecret;
}

function getSessionTimeouts(settings = {}) {
  const idleMin = Math.min(240, Math.max(5, parseInt(settings.sessionIdleTimeoutMinutes) || 30));
  const absHrs = Math.min(72, Math.max(1, parseInt(settings.sessionAbsoluteTimeoutHours) || 12));
  return {
    idleTimeoutMs: idleMin * 60 * 1000,
    absoluteTimeoutMs: absHrs * 60 * 60 * 1000,
    idleMinutes: idleMin,
    absoluteHours: absHrs
  };
}

function getApprovalTtlMs(settings = {}) {
  const mins = Math.min(120, Math.max(2, parseInt(settings.approvalExpiryMinutes) || 15));
  return mins * 60 * 1000;
}

function isHttpsRequest(req) {
  if (!req) return process.env.NODE_ENV === 'production';
  const fwdProto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (fwdProto === 'https') return true;
  if (fwdProto === 'http') return false;
  if (req.secure) return true;
  if (String(req.protocol || '').toLowerCase() === 'https') return true;
  return false;
}

function setAuthCookies(req, res, { sessionToken, csrfToken, absoluteTimeoutMs }) {
  if (!res || typeof res.cookie !== 'function') return;
  const secure = isHttpsRequest(req);
  const maxAge = absoluteTimeoutMs || DEFAULT_ABSOLUTE_TIMEOUT_MS;
  res.cookie(SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge
  });
  res.cookie(CSRF_COOKIE, csrfToken, {
    httpOnly: false, // JS يقرأه لإرساله في ترويسة X-CSRF-Token (Double Submit)
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge
  });
  // إزالة كوكيز الهوية النصية القديمة غير المحمية
  if (typeof res.clearCookie === 'function') {
    res.clearCookie('aboramez_client_dev', { path: '/' });
  }
}

function clearAuthCookies(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

function setPendingRequestCookie(req, res, requestId, ttlMs = DEFAULT_APPROVAL_TTL_MS, settings = null) {
  if (!res || typeof res.cookie !== 'function' || !requestId) return;
  const signed = deviceCrypto.signCookieValue(requestId, getServerCookieSecret(settings));
  res.cookie(PENDING_REQ_COOKIE, signed, {
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(ttlMs, 24 * 60 * 60 * 1000) // يبقى ليتمكن الخادم من عرض حالة rejected/expired بعد Refresh!
  });
}

function clearPendingRequestCookie(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  res.clearCookie(PENDING_REQ_COOKIE, { path: '/' });
}

function readPendingRequestIdFromCookie(req, settings = null) {
  const cookies = parseCookies(req);
  const raw = cookies[PENDING_REQ_COOKIE];
  if (!raw) return null;
  return deviceCrypto.verifySignedCookieValue(raw, getServerCookieSecret(settings));
}

async function resolveAuthTelegramSettings(initialSettings) {
  let s = initialSettings && typeof initialSettings === 'object' ? initialSettings : {};
  let botToken = String(s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  let chatId = String(s.telegramChatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  if ((!botToken || !chatId) && typeof dataStore.getSettingsAsync === 'function') {
    const fresh = await dataStore.getSettingsAsync(true).catch(() => null);
    if (fresh && typeof fresh === 'object') {
      s = fresh;
      botToken = String(fresh.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
      chatId = String(fresh.telegramChatId || process.env.TELEGRAM_CHAT_ID || '').trim();
    }
  }
  return { settings: s, botToken, chatId };
}

function getAllowedTelegramUserIds(settings = {}, fallbackChatId = '') {
  const rawEnv = String(process.env.TELEGRAM_ALLOWED_USER_IDS || '').trim();
  const rawCfg = settings.telegramAllowedUserIds;
  const list = [];
  if (Array.isArray(rawCfg)) {
    rawCfg.forEach(x => list.push(String(x || '').trim()));
  } else if (typeof rawCfg === 'string' && rawCfg.trim()) {
    rawCfg.split(/[,;\s]+/).forEach(x => list.push(x.trim()));
  }
  if (rawEnv) {
    rawEnv.split(/[,;\s]+/).forEach(x => list.push(x.trim()));
  }
  const clean = list.filter(id => /^\d+$/.test(id));
  if (clean.length > 0) return new Set(clean);
  // إذا كان Chat ID رقمياً موجباً (محادثة خاصة مباشرة مع المدير)، نسمح به تلقائياً كاحتياط آمن
  const cid = String(fallbackChatId || settings.telegramChatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  if (/^\d+$/.test(cid)) return new Set([cid]);
  return new Set();
}

function normalizePinDigits(input) {
  return String(input || '')
    .trim()
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

function parseCookies(req) {
  const out = {};
  const raw = req && req.headers && req.headers.cookie;
  if (!raw) return out;
  String(raw).split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
    }
  });
  return out;
}

function getClientIp(req) {
  if (!req) return 'unknown';
  const fwd = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  if (fwd) return String(fwd).split(',')[0].trim();
  return String(req.ip || req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}

function parseUserAgentSummary(uaRaw = '') {
  const ua = String(uaRaw || '');
  let browser = 'متصفح غير معروف';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let os = 'نظام غير معروف';
  if (/Windows NT 10/i.test(ua)) os = 'Windows 10/11';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/iPhone/i.test(ua)) os = 'iPhone (iOS)';
  else if (/iPad/i.test(ua)) os = 'iPadOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let deviceType = 'حاسوب مكتبي / لابتوب';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = 'جهاز لوحي (Tablet)';
  } else if (/Mobi|iPhone|iPod|Android/i.test(ua)) {
    deviceType = 'هاتف ذكي (Mobile)';
  }

  return { browser, os, deviceType, summary: `${browser} (${os})` };
}

function computeDeviceShortCode(deviceId) {
  return deviceCrypto.computeDeviceShortCode(deviceId);
}

// ملاحظة: تُستخدم للقراءة الوصفية فقط ولا تُعد إثبات هوية بدون توقيع تشفيري
function getRequestDeviceId(req) {
  const headerId = req && req.headers && req.headers['x-device-id'];
  if (headerId && String(headerId).trim().length >= 8) {
    return String(headerId).trim().slice(0, 128);
  }
  const cookies = parseCookies(req);
  if (cookies[LEGACY_DEV_COOKIE] && String(cookies[LEGACY_DEV_COOKIE]).trim().length >= 8) {
    return String(cookies[LEGACY_DEV_COOKIE]).trim().slice(0, 128);
  }
  return null;
}

function getCookieDeviceId(req) {
  const cookies = parseCookies(req);
  return cookies[LEGACY_DEV_COOKIE] && String(cookies[LEGACY_DEV_COOKIE]).trim().length >= 8
    ? String(cookies[LEGACY_DEV_COOKIE]).trim().slice(0, 128)
    : null;
}

function resolveEffectiveDeviceId(req, _devices = [], explicitCandidate = null) {
  const cleanCandidate = explicitCandidate && String(explicitCandidate).trim().length >= 8
    ? String(explicitCandidate).trim().slice(0, 128)
    : null;
  if (cleanCandidate) return cleanCandidate;
  return getRequestDeviceId(req);
}

function getRequestSessionToken(req) {
  // الأولوية لكوكي HttpOnly (المتصفح)
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE] && String(cookies[SESSION_COOKIE]).trim()) {
    return { token: String(cookies[SESSION_COOKIE]).trim(), source: 'cookie' };
  }
  const headerTok = req && req.headers && req.headers['x-session-token'];
  if (headerTok && String(headerTok).trim()) {
    return { token: String(headerTok).trim(), source: 'header' };
  }
  return { token: null, source: null };
}

function getTotpMasterKey(settings = null) {
  const envKey = String(process.env.TOTP_ENCRYPTION_KEY || '').trim();
  if (envKey) return envKey;
  return 'totp:' + getServerCookieSecret(settings);
}

function getPinLockoutPolicy(settings = {}) {
  const maxAttempts = Math.min(10, Math.max(3, parseInt(settings.maxLoginAttempts) || MAX_PIN_FAILURES));
  const lockoutMinutes = Math.min(60, Math.max(5, parseInt(settings.lockoutMinutes) || Math.round(PIN_LOCKOUT_MS / 60000)));
  const pinMinLength = Math.min(6, Math.max(4, parseInt(settings.pinMinLength) || 4));
  return { maxAttempts, lockoutMinutes, lockoutMs: lockoutMinutes * 60 * 1000, pinMinLength };
}

function getConfiguredSecurityUsers(settings) {
  const raw = settings && Array.isArray(settings.securityUsers) ? settings.securityUsers : [];
  const customRoles = Array.isArray(settings?.customRoles) ? settings.customRoles : [];
  const validRoleIds = new Set(rbacService.getAllRoles(customRoles).map(r => r.id));

  return raw
    .filter(u => u && typeof u === 'object')
    .map((u, idx) => {
      const rawRole = String(u.role || 'cashier').trim();
      const role = validRoleIds.has(rawRole) ? rawRole : 'cashier';
      const isAdminTier = rbacService.isAdminTierRole(role);
      const disabledUntil = u.disabledUntil || null;
      const isTempDisabled = disabledUntil && new Date(disabledUntil).getTime() > Date.now();
      return {
        id: String(u.id || `u-${role}-${idx + 1}`),
        name: String(u.name || (isAdminTier ? 'المدير العام' : 'موظف مبيعات')).trim(),
        pin: String(u.pin || '').trim(),
        pinLength: Number(u.pinLength) || (deviceCrypto.isHashedPin(u.pin) ? 4 : (String(u.pin || '').length || 4)),
        role,
        active: u.active !== false && !isTempDisabled,
        rawActive: u.active !== false,
        disabledUntil,
        hideCosts: isAdminTier ? false : (u.hideCosts !== false),
        telegramChatId: String(u.telegramChatId || '').trim(),
        telegramLoginOtpEnabled: u.telegramLoginOtpEnabled !== false,
        phone: String(u.phone || '').trim(),
        jobTitle: String(u.jobTitle || '').trim(),
        customPermissions: u.customPermissions && typeof u.customPermissions === 'object' ? {
          grant: rbacService.sanitizePermissionList(u.customPermissions.grant || []),
          deny: rbacService.sanitizePermissionList(u.customPermissions.deny || [])
        } : { grant: [], deny: [] },
        useCustomPermissions: Boolean(u.useCustomPermissions),
        permissions: Array.isArray(u.permissions) ? rbacService.sanitizePermissionList(u.permissions) : [],
        totpEnabled: Boolean(u.totpEnabled && u.totpSecretEnc),
        totpSecretEnc: u.totpSecretEnc ? String(u.totpSecretEnc) : '',
        totpEnabledAt: u.totpEnabledAt || null,
        totpRecoveryCodes: Array.isArray(u.totpRecoveryCodes) ? u.totpRecoveryCodes : [],
        lastLoginAt: u.lastLoginAt || null,
        lastLoginIp: u.lastLoginIp || null,
        createdAt: u.createdAt || null,
        updatedAt: u.updatedAt || null
      };
    });
}

function buildSafeUserForClient(user, settings = {}, allUsers = null) {
  if (!user) return null;
  const customRoles = Array.isArray(settings?.customRoles) ? settings.customRoles : [];
  const usersList = allUsers || getConfiguredSecurityUsers(settings);
  const effectivePermissions = rbacService.getUserEffectivePermissions(user, customRoles, usersList);
  const isSuperAdmin = rbacService.isSuperAdminUser(user, usersList);
  const isAdminTier = rbacService.isAdminTierRole(user.role);
  const requireAll = Boolean(settings.require2FAForAll);
  const requireAdmins = Boolean(settings.require2FAForAdmins);
  const twoFactorSetupRequired = !user.totpEnabled && (requireAll || (requireAdmins && (isAdminTier || isSuperAdmin)));
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    isSuperAdmin,
    hideCosts: isAdminTier ? false : (settings.hideCostsFromCashier !== false && user.hideCosts !== false),
    permissions: effectivePermissions,
    totpEnabled: Boolean(user.totpEnabled),
    twoFactorSetupRequired,
    telegramLinked: Boolean(user.telegramChatId),
    telegramLoginOtpEnabled: user.telegramLoginOtpEnabled !== false
  };
}

function sanitizeUserForAdminList(u, settings = {}, allUsers = []) {
  const customRoles = Array.isArray(settings?.customRoles) ? settings.customRoles : [];
  const effectivePermissions = rbacService.getUserEffectivePermissions(u, customRoles, allUsers);
  const roleDef = rbacService.getRoleDefinition(u.role, customRoles);
  const recoveryCodesRemaining = Array.isArray(u.totpRecoveryCodes)
    ? u.totpRecoveryCodes.filter(c => c && !c.usedAt).length
    : 0;
  return {
    id: u.id,
    name: u.name,
    role: u.role,
    roleName: roleDef.shortName || roleDef.name,
    isSuperAdmin: rbacService.isSuperAdminUser(u, allUsers),
    active: u.rawActive !== false,
    effectiveActive: u.active,
    disabledUntil: u.disabledUntil || null,
    hideCosts: u.hideCosts,
    pinSet: Boolean(u.pin),
    pinIsHashed: deviceCrypto.isHashedPin(u.pin),
    pinLength: u.pinLength || 4,
    telegramChatId: u.telegramChatId || '',
    telegramLoginOtpEnabled: u.telegramLoginOtpEnabled !== false,
    phone: u.phone || '',
    jobTitle: u.jobTitle || '',
    customPermissions: u.customPermissions || { grant: [], deny: [] },
    useCustomPermissions: Boolean(u.useCustomPermissions),
    effectivePermissions,
    totpEnabled: Boolean(u.totpEnabled),
    totpEnabledAt: u.totpEnabledAt || null,
    recoveryCodesRemaining,
    lastLoginAt: u.lastLoginAt || null,
    lastLoginIp: u.lastLoginIp || null,
    createdAt: u.createdAt || null,
    updatedAt: u.updatedAt || null
  };
}

function sanitizeSettingsForCaller(settings, isAdminAuthenticated = false, callerPermissions = null) {
  const s = settings && typeof settings === 'object' ? { ...settings } : {};
  const users = getConfiguredSecurityUsers(s);
  const activeUsers = users.filter(u => u.active && u.pin.length > 0);

  const safeHints = users
    .filter(u => u.active)
    .map(u => ({
      id: u.id,
      name: u.name,
      role: u.role,
      hideCosts: u.hideCosts,
      pinLength: Number(u.pinLength) || (deviceCrypto.isHashedPin(u.pin) ? 4 : (u.pin.length || 4))
    }));

  const lengths = activeUsers.map(u => Number(u.pinLength) || (deviceCrypto.isHashedPin(u.pin) ? 4 : u.pin.length)).filter(Boolean);
  const uniqueLengths = lengths.length > 0 ? [...new Set(lengths)] : [4];

  if (isAdminAuthenticated) {
    const hasPermList = Array.isArray(callerPermissions);
    const canEditTelegram = !hasPermList || callerPermissions.includes('telegram.edit');
    const canViewTelegram = canEditTelegram || !hasPermList || callerPermissions.includes('telegram.view');
    const canViewUsers = !hasPermList || callerPermissions.some(p => ['users.view', 'users.edit', 'users.manage_roles', 'security.view'].includes(p));
    const canViewPolicies = !hasPermList || callerPermissions.some(p => ['security.view', 'security.manage_policies', 'telegram.edit'].includes(p));
    const safeBotToken = canEditTelegram
      ? (s.telegramBotToken || '')
      : '';
    const out = {
      ...s,
      telegramBotToken: safeBotToken,
      telegramChatId: canViewTelegram ? (s.telegramChatId || '') : '',
      telegramBotTokenMasked: (canViewTelegram && s.telegramBotToken) ? `${String(s.telegramBotToken).slice(0, 6)}••••••${String(s.telegramBotToken).slice(-4)}` : '',
      telegramConfigured: Boolean((s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN) && (s.telegramChatId || process.env.TELEGRAM_CHAT_ID)),
      pinLockEnabled: s.pinLockEnabled !== false,
      deviceLockEnabled: s.deviceLockEnabled !== false,
      hideCostsFromCashier: s.hideCostsFromCashier !== false,
      require2FAForAll: Boolean(s.require2FAForAll),
      require2FAForAdmins: Boolean(s.require2FAForAdmins),
      pinMinLength: Math.min(6, Math.max(4, parseInt(s.pinMinLength) || 4)),
      maxLoginAttempts: Math.min(10, Math.max(3, parseInt(s.maxLoginAttempts) || MAX_PIN_FAILURES)),
      lockoutMinutes: Math.min(60, Math.max(5, parseInt(s.lockoutMinutes) || 10)),
      telegramOtpEnabled: s.telegramOtpEnabled !== false,
      telegramLoginOtpEnabled: s.telegramLoginOtpEnabled !== false,
      telegramOtpTtlMinutes: Math.min(15, Math.max(2, parseInt(s.telegramOtpTtlMinutes) || 5)),
      telegramOtpDeleteMessage: s.telegramOtpDeleteMessage !== false,
      autoBackupEnabled: s.autoBackupEnabled !== false,
      autoBackupSendTelegram: s.autoBackupSendTelegram !== false,
      notifyOnNewOrder: s.notifyOnNewOrder !== false,
      notifyOnLowStock: s.notifyOnLowStock !== false,
      telegramWebhookSecret: undefined,
      shareLinkSecret: undefined,
      sessionSigningSecret: undefined,
      settingsPassword: undefined,
      telegramWebhookSecretConfigured: Boolean(s.telegramWebhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET),
      telegramAllowedUserIds: canViewPolicies ? (s.telegramAllowedUserIds || '') : '',
      securityUserHints: safeHints
    };
    if (canViewUsers) {
      out.securityUsers = users.map(u => sanitizeUserForAdminList(u, s, users));
      out.customRoles = Array.isArray(s.customRoles) ? s.customRoles : [];
    } else {
      delete out.securityUsers;
      delete out.customRoles;
    }
    return out;
  }

  // حجب كل الأسرار عن غير المخوّلين
  const {
    telegramBotToken,
    telegramChatId,
    telegramWebhookSecret,
    telegramAllowedUserIds,
    settingsPassword,
    securityUsers,
    shareLinkSecret,
    sessionSigningSecret,
    customRoles,
    ...publicSafe
  } = s;

  return {
    ...publicSafe,
    telegramConfigured: Boolean((telegramBotToken || process.env.TELEGRAM_BOT_TOKEN) && (telegramChatId || process.env.TELEGRAM_CHAT_ID)),
    pinLockEnabled: s.pinLockEnabled !== false,
    deviceLockEnabled: s.deviceLockEnabled !== false,
    hideCostsFromCashier: s.hideCostsFromCashier !== false,
    pinLengths: uniqueLengths,
    securityUserHints: safeHints
  };
}

// ── Share Link Signing (preserved unchanged for existing features) ──
let _ephemeralShareSecret = null;
function getShareSigningKey() {
  if (process.env.SHARE_LINK_SECRET && process.env.SHARE_LINK_SECRET.trim()) {
    return process.env.SHARE_LINK_SECRET.trim();
  }
  const settings = (typeof dataStore.getSettings === 'function' ? dataStore.getSettings() : {}) || {};
  const seedMaterial = [
    settings.shareLinkSecret || '',
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '',
    settings.telegramBotToken || '',
    settings.settingsPassword || ''
  ].filter(Boolean).join('|');
  if (seedMaterial) {
    return crypto.createHash('sha256').update('aboramez-share-v1:' + seedMaterial).digest('hex');
  }
  if (!_ephemeralShareSecret) {
    _ephemeralShareSecret = crypto.randomBytes(32).toString('hex');
  }
  return _ephemeralShareSecret;
}

function signShareToken(type, id) {
  const cleanType = String(type || '').trim().toLowerCase();
  const cleanId = String(id || '').trim().toLowerCase();
  if (!cleanType || !cleanId) return '';
  return crypto.createHmac('sha256', getShareSigningKey())
    .update(`${cleanType}:${cleanId}`)
    .digest('hex')
    .slice(0, 24);
}

function verifyShareToken(type, candidateIds, token) {
  const cleanToken = String(token || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(cleanToken)) return false;
  const list = Array.isArray(candidateIds) ? candidateIds : [candidateIds];
  for (let i = 0; i < list.length; i++) {
    const cand = String(list[i] || '').trim().toLowerCase();
    if (!cand) continue;
    const expected = signShareToken(type, cand);
    if (expected && expected.length === cleanToken.length && deviceCrypto.timingSafeEqualHexOrStr(expected, cleanToken)) {
      return true;
    }
  }
  return false;
}

function renderProtectedShareLinkHtml(docLabel = 'المستند', settings = {}) {
  const company = escTelegramHtml((settings && settings.companyName) || 'شركة أبو رامز للأجهزة الكهربائية');
  const cleanDoc = escTelegramHtml(docLabel || 'المستند');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>رابط محمي | ${company}</title><link rel="stylesheet" href="/css/fonts.css?v=12.4.0"></head><body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif;text-align:center;padding:3rem 1.25rem;background:#f8fafc;color:#0f172a;"><div style="max-width:460px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:2rem;box-shadow:0 8px 24px rgba(15,23,42,0.06);"><div style="font-size:2.4rem;margin-bottom:0.75rem;">🔒</div><h2 style="font-size:1.15rem;margin:0 0 0.65rem;">هذا ${cleanDoc} محمي برمز تحقق</h2><p style="font-size:0.9rem;color:#475569;line-height:1.7;margin:0 0 1.25rem;">لحماية خصوصية الزبائن والحسابات، لا يمكن فتح ${cleanDoc} مباشرة دون الرابط الرسمي الكامل المرسل من المعرض أو تسجيل دخول الموظفين.</p><a href="/" style="display:inline-block;padding:0.65rem 1.4rem;background:#2563eb;color:#fff;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.88rem;">العودة إلى المتجر</a></div></body></html>`;
}

function buildBaseUrl(req) {
  if (!req) return '';
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || (typeof req.get === 'function' ? req.get('host') : req.headers.host) || '').split(',')[0].trim();
  if (!host) return '';
  return `${proto}://${host}`;
}

// ── PIN Brute-Force Protection ──
function checkPinLockout(key) {
  const rec = _pinFailureTracker.get(key);
  if (!rec) return { locked: false };
  if (rec.lockedUntil && rec.lockedUntil > Date.now()) {
    return { locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - Date.now()) / 1000) };
  }
  return { locked: false };
}

function recordPinFailure(key) {
  const now = Date.now();
  const prev = _pinFailureTracker.get(key) || { count: 0, lastFailAt: now, lockedUntil: 0 };
  if (now - prev.lastFailAt > PIN_LOCKOUT_MS) {
    prev.count = 0;
    prev.lockedUntil = 0;
  }
  prev.count += 1;
  prev.lastFailAt = now;
  if (prev.count >= MAX_PIN_FAILURES) {
    prev.lockedUntil = now + PIN_LOCKOUT_MS;
  }
  _pinFailureTracker.set(key, prev);
  return prev;
}

function clearPinFailures(key) {
  _pinFailureTracker.delete(key);
}

// ── Challenge / Nonce Issuance & Verification ──
async function issueChallenge({ deviceId, publicKeyJwk, purpose = 'login', requestId = null }) {
  const cleanDeviceId = String(deviceId || '').trim().slice(0, 128);
  if (!cleanDeviceId || cleanDeviceId.length < 12) {
    return { ok: false, status: 400, code: 'DEVICE_ID_REQUIRED', error: 'معرّف الجهاز مطلوب وغير صالح' };
  }
  const cleanPurpose = ['enroll', 'login', 'complete_approval', 'verify'].includes(purpose) ? purpose : 'login';
  const keyCheck = deviceCrypto.sanitizePublicKeyJwk(publicKeyJwk);
  if (!keyCheck.ok) {
    return { ok: false, status: 400, code: 'INVALID_PUBLIC_KEY', error: keyCheck.error };
  }

  const challengeId = deviceCrypto.generateChallengeId();
  const nonce = deviceCrypto.randomBase64Url(32);
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  const message = deviceCrypto.buildChallengeMessage({
    purpose: cleanPurpose,
    deviceId: cleanDeviceId,
    requestId: requestId || '',
    nonce,
    expiresAt
  });

  await securityStore.saveChallenge({
    challengeId,
    deviceId: cleanDeviceId,
    requestId: requestId || null,
    nonceHash: deviceCrypto.sha256Hex(nonce),
    purpose: cleanPurpose,
    usedAt: null,
    createdAt,
    expiresAt
  });

  return {
    ok: true,
    challengeId,
    nonce,
    message,
    expiresAt,
    purpose: cleanPurpose,
    publicKeyThumbprint: deviceCrypto.computeJwkThumbprint(keyCheck.jwk)
  };
}

async function verifyAndConsumeChallengeSignature({ challengeId, deviceId, publicKeyJwk, signature, purpose, requestId = null }) {
  if (!challengeId || !signature || !publicKeyJwk || !deviceId) {
    return { ok: false, code: 'CRYPTO_PROOF_REQUIRED', error: 'إثبات الهوية التشفيرية للجهاز مطلوب' };
  }
  const keyCheck = deviceCrypto.sanitizePublicKeyJwk(publicKeyJwk);
  if (!keyCheck.ok) {
    return { ok: false, code: 'INVALID_PUBLIC_KEY', error: keyCheck.error };
  }

  const consumed = await securityStore.consumeChallenge({
    challengeId: String(challengeId),
    deviceId: String(deviceId),
    purpose
  });
  if (!consumed.ok) {
    return { ok: false, code: 'CHALLENGE_INVALID', error: consumed.error };
  }
  const ch = consumed.challenge;
  if (requestId && ch.requestId && ch.requestId !== requestId) {
    return { ok: false, code: 'CHALLENGE_REQUEST_MISMATCH', error: 'التحدي لا يطابق طلب الموافقة' };
  }

  // لا نخزّن nonce الخام في DB، لذا نطلب من العميل التوقيع على الرسالة المعيارية،
  // ونحتاج التحقق من nonce عبر مطابقة Hash في رسالة التوقيع أو عبر تمرير nonce من العميل.
  return { ok: false, code: 'NONCE_MISSING', error: 'الـ nonce مطلوب للتحقق التشفيري' };
}

async function verifySignedChallengeWithNonce({ challengeId, nonce, deviceId, publicKeyJwk, signature, purpose, requestId = null }) {
  if (!challengeId || !nonce || !signature || !publicKeyJwk || !deviceId) {
    return { ok: false, code: 'CRYPTO_PROOF_REQUIRED', error: 'إثبات الهوية التشفيرية (تحدي + توقيع + مفتاح عام) مطلوب' };
  }
  const keyCheck = deviceCrypto.sanitizePublicKeyJwk(publicKeyJwk);
  if (!keyCheck.ok) {
    return { ok: false, code: 'INVALID_PUBLIC_KEY', error: keyCheck.error };
  }

  const consumed = await securityStore.consumeChallenge({
    challengeId: String(challengeId),
    deviceId: String(deviceId),
    purpose
  });
  if (!consumed.ok) {
    return { ok: false, code: 'CHALLENGE_INVALID', error: consumed.error };
  }

  const ch = consumed.challenge;
  if (!deviceCrypto.timingSafeEqualHexOrStr(deviceCrypto.sha256Hex(nonce), ch.nonceHash)) {
    return { ok: false, code: 'NONCE_MISMATCH', error: 'قيمة Nonce غير مطابقة للتحدي الصادر' };
  }
  if (requestId && ch.requestId && ch.requestId !== requestId) {
    return { ok: false, code: 'CHALLENGE_REQUEST_MISMATCH', error: 'التحدي غير مرتبط بطلب الموافقة المحدد' };
  }

  const message = deviceCrypto.buildChallengeMessage({
    purpose: ch.purpose,
    deviceId: ch.deviceId,
    requestId: ch.requestId || '',
    nonce,
    expiresAt: ch.expiresAt
  });

  const sigCheck = deviceCrypto.verifyEcdsaSignature({
    publicKeyJwk: keyCheck.jwk,
    message,
    signatureBase64Url: signature
  });
  if (!sigCheck.ok) {
    return { ok: false, code: 'INVALID_DEVICE_SIGNATURE', error: sigCheck.error };
  }

  return {
    ok: true,
    challenge: ch,
    publicKeyJwk: sigCheck.jwk,
    publicKeyThumbprint: sigCheck.thumbprint
  };
}

// ── Expiry Sweep for Approval Requests ──
async function refreshRequestExpiryIfNeeded(request) {
  if (!request) return null;
  if (request.status === 'pending' && request.expiresAt && new Date(request.expiresAt).getTime() <= Date.now()) {
    const expiredReq = {
      ...request,
      status: 'expired',
      approvalTokenHash: null,
      resolvedAt: new Date().toISOString(),
      resolutionVia: 'system_expiry'
    };
    await securityStore.upsertApprovalRequest(expiredReq);
    const dev = await securityStore.getDeviceById(request.deviceId);
    if (dev && dev.status === 'pending') {
      await securityStore.upsertDevice({ ...dev, status: 'expired', expiredAt: new Date().toISOString() });
    }
    await securityStore.appendAuditLog({
      actorId: 'system',
      actorName: 'النظام',
      actorRole: 'system',
      deviceId: request.deviceId,
      deviceCode: request.deviceShortCode,
      requestId: request.requestId,
      action: 'DEVICE_REQUEST_EXPIRED',
      category: 'security',
      targetId: request.requestId,
      targetLabel: request.deviceShortCode
    });
    return expiredReq;
  }
  return request;
}

// ── Telegram Device Approval Notification ──
async function sendApprovalRequestTelegramAlert({ req, request, rawApprovalToken, settings, resend = false }) {
  try {
    const { botToken, chatId } = await resolveAuthTelegramSettings(settings);
    if (!botToken || !chatId) {
      return { sent: false, error: 'إعدادات تيليجرام غير مضبوطة' };
    }

    const nowMs = Date.now();
    const lastNotifiedMs = request.lastNotifiedAt ? new Date(request.lastNotifiedAt).getTime() : 0;
    const cooldownMs = resend ? TELEGRAM_RESEND_COOLDOWN_MS : TELEGRAM_NOTIFY_COOLDOWN_MS;
    if (lastNotifiedMs && (nowMs - lastNotifiedMs) < cooldownMs) {
      return { sent: false, skipped: true, reason: 'cooldown' };
    }

    const baseUrl = buildBaseUrl(req);
    const confirmUrl = (baseUrl && rawApprovalToken)
      ? `${baseUrl}/api/auth/device-approval-confirm?rid=${encodeURIComponent(request.requestId)}&t=${encodeURIComponent(rawApprovalToken)}`
      : '';

    const timeStr = new Date(request.createdAt || nowMs).toLocaleString('ar-EG', { hour12: true });
    const expStr = new Date(request.expiresAt).toLocaleString('ar-EG', { hour12: true });
    const msg =
      `🛡️ <b>طلب اعتماد جهاز جديد!</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `📱 <b>نوع الجهاز:</b> ${escTelegramHtml(request.deviceType || 'غير معروف')}\n` +
      `💻 <b>نظام التشغيل:</b> ${escTelegramHtml(request.os || 'غير معروف')}\n` +
      `🌐 <b>المتصفح:</b> ${escTelegramHtml(request.browser || 'غير معروف')}\n` +
      `🕒 <b>تاريخ ووقت الطلب:</b> ${escTelegramHtml(timeStr)}\n` +
      `⏳ <b>ينتهي في:</b> ${escTelegramHtml(expStr)}\n` +
      `🔑 <b>Device ID مختصر:</b> <code>${escTelegramHtml(request.deviceShortCode)}</code>\n` +
      `🧾 <b>Request ID:</b> <code>${escTelegramHtml(request.requestId)}</code>\n` +
      `📌 <b>حالة الموافقة:</b> <code>${escTelegramHtml(request.status)}</code>\n` +
      (request.attemptUserName ? `👤 <b>محاولة باسم:</b> ${escTelegramHtml(request.attemptUserName)}\n` : '') +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🔐 تم إيقاف دخول الجهاز وإبقاء شاشة الانتظار مفعّلة.\n` +
      (confirmUrl
        ? `\n🔗 <a href="${escTelegramHtml(confirmUrl)}">فتح صفحة تأكيد الموافقة أو الرفض (POST آمن)</a>\n`
        : '') +
      `<i>لن يُنفّذ أي قرار بمجرد فتح الرابط — يجب التأكيد الصريح أو الضغط على أزرار الموافقة/الرفض أدناه.</i>`;

    const replyMarkup = {
      inline_keyboard: [[
        { text: '✅ موافقة على الجهاز', callback_data: `dev_ok:${request.requestId}` },
        { text: '⛔ رفض الطلب', callback_data: `dev_no:${request.requestId}` }
      ]]
    };

    const tgRes = typeof telegramService.sendHtmlWithInlineKeyboard === 'function'
      ? await telegramService.sendHtmlWithInlineKeyboard(botToken, chatId, msg, replyMarkup)
      : await telegramService.sendHtmlWithFallback(botToken, chatId, msg);

    if (tgRes && tgRes.ok) {
      return { sent: true, messageId: tgRes.messageId ? String(tgRes.messageId) : null, chatId: String(chatId) };
    }
    return { sent: false, error: (tgRes && tgRes.error) || 'فشل إرسال الرسالة إلى تيليجرام' };
  } catch (err) {
    console.warn('⚠️ تعذر إرسال تنبيه طلب الجهاز لتيليجرام:', err.message);
    return { sent: false, error: err.message };
  }
}

async function recordUserLastLogin(userId, ip) {
  try {
    if (!userId || typeof dataStore.getSettingsAsync !== 'function' || typeof dataStore.saveSettings !== 'function') return;
    const settings = (await dataStore.getSettingsAsync(true)) || {};
    if (!Array.isArray(settings.securityUsers)) return;
    const nowIso = new Date().toISOString();
    let changed = false;
    const updatedUsers = settings.securityUsers.map(u => {
      if (u && u.id === userId) {
        changed = true;
        return { ...u, lastLoginAt: nowIso, lastLoginIp: String(ip || '').slice(0, 64) };
      }
      return u;
    });
    if (changed) {
      await dataStore.saveSettings({ securityUsers: updatedUsers }).catch(() => {});
    }
  } catch (_) {}
}

function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

async function resolveUserTelegramOtpTarget(user, settings = {}) {
  const { botToken, chatId: globalChatId } = await resolveAuthTelegramSettings(settings);
  const userChatId = user && user.telegramChatId ? String(user.telegramChatId).trim() : '';
  const targetChatId = userChatId || globalChatId || '';
  return {
    botToken: botToken || '',
    chatId: targetChatId,
    configured: Boolean(botToken && targetChatId)
  };
}

function buildTelegramLoginOtpHtml({ user, code, device, ip, expiresInSec = 60, isResend = false }) {
  const title = isResend
    ? '🔄 <b>كود تحقق جديد لتسجيل الدخول</b>'
    : '🔐 <b>كود التحقق لتسجيل الدخول</b>';
  const deviceLabel = device
    ? `${device.label || device.browser || 'جهاز معتمد'}${device.shortCode ? ` (${device.shortCode})` : ''}`
    : (ip ? `IP: ${ip}` : 'متصفح ويب');
  return (
    `${title}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `👤 <b>المستخدم:</b> ${escTelegramHtml(user?.name || user?.id || '—')}\n` +
    `🔢 <b>كود التحقق:</b> <code>${escTelegramHtml(code)}</code>\n` +
    `⏱️ <b>الصلاحية:</b> دقيقة واحدة فقط (${expiresInSec} ثانية)\n` +
    `💻 <b>الجهاز:</b> ${escTelegramHtml(deviceLabel)}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `<i>⚠️ لا تشارك هذا الكود مع أي شخص. إذا لم تحاول تسجيل الدخول، تجاهل الرسالة وغيّر رمز PIN فوراً.</i>`
  );
}

async function sendTelegramLoginOtpMessage({ botToken, chatId, user, code, device, ip, expiresInSec = 60, isResend = false }) {
  const html = buildTelegramLoginOtpHtml({ user, code, device, ip, expiresInSec, isResend });
  try {
    const tgRes = await telegramService.sendHtmlWithFallback(botToken, chatId, html);
    if (tgRes && tgRes.ok) {
      return {
        sent: true,
        messageId: tgRes.data?.result?.message_id ? String(tgRes.data.result.message_id) : null,
        error: null
      };
    }
    return {
      sent: false,
      messageId: null,
      error: (tgRes && tgRes.error) || 'تعذر إرسال كود التحقق عبر تيليجرام'
    };
  } catch (err) {
    return {
      sent: false,
      messageId: null,
      error: (err && err.message) || 'تعذر الاتصال ببوت تيليجرام'
    };
  }
}

async function issueTwoFactorChallenge({ user, device, settings, ip, useTotp = false, useTelegram = false, tgTarget = null }) {
  const rawToken = deviceCrypto.randomBase64Url(32);
  const hash = deviceCrypto.sha256Hex(rawToken);
  const nowMs = Date.now();
  const expiresAt = nowMs + TWO_FACTOR_CHALLENGE_TTL_MS;
  const channels = [];
  if (useTelegram) channels.push('telegram');
  if (useTotp) channels.push('totp');

  let telegramOtpHash = null;
  let telegramOtpExpiresAt = null;
  let telegramOtpSent = false;
  let telegramOtpError = null;
  let telegramMessageId = null;
  let telegramChatId = null;

  if (useTelegram) {
    const target = tgTarget || await resolveUserTelegramOtpTarget(user, settings);
    if (target.configured) {
      const code = generateSixDigitOtp();
      telegramOtpHash = deviceCrypto.sha256Hex(`${hash}:${code}`);
      telegramOtpExpiresAt = nowMs + TELEGRAM_LOGIN_OTP_TTL_MS;
      telegramChatId = target.chatId;

      const sendRes = await sendTelegramLoginOtpMessage({
        botToken: target.botToken,
        chatId: target.chatId,
        user,
        code,
        device,
        ip,
        expiresInSec: Math.round(TELEGRAM_LOGIN_OTP_TTL_MS / 1000),
        isResend: false
      });
      telegramOtpSent = sendRes.sent;
      telegramMessageId = sendRes.messageId;
      telegramOtpError = sendRes.error;

      await securityStore.appendAuditLog({
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        deviceId: device ? device.deviceId : null,
        ip: ip || '',
        action: telegramOtpSent ? 'TELEGRAM_LOGIN_OTP_SENT' : 'TELEGRAM_LOGIN_OTP_SEND_FAILED',
        category: 'security',
        details: {
          expiresInSec: Math.round(TELEGRAM_LOGIN_OTP_TTL_MS / 1000),
          sent: telegramOtpSent,
          error: telegramOtpError || null
        }
      }).catch(() => {});
    }
  }

  _pending2FAChallenges.set(hash, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    deviceId: device ? device.deviceId : null,
    ip: ip || '',
    channels,
    attempts: 0,
    expiresAt,
    telegramOtpHash,
    telegramOtpExpiresAt,
    telegramOtpSent,
    telegramOtpLastSentAt: telegramOtpSent ? nowMs : 0,
    telegramOtpResendCount: 0,
    telegramChatId,
    telegramMessageId
  });

  const recoveryRemaining = useTotp && Array.isArray(user.totpRecoveryCodes)
    ? user.totpRecoveryCodes.filter(c => c && !c.usedAt).length
    : 0;

  let promptMsg = 'يرجى إدخال رمز التحقق المكون من 6 أرقام من تطبيق Google Authenticator.';
  if (useTelegram && useTotp) {
    promptMsg = telegramOtpSent
      ? 'تم إرسال كود تحقق عبر تيليجرام (صالح لمدة دقيقة واحدة). يمكنك إدخاله أو إدخال رمز Google Authenticator.'
      : 'تعذر إرسال كود تيليجرام حالياً. يمكنك إدخال رمز Google Authenticator أو إعادة إرسال كود تيليجرام.';
  } else if (useTelegram) {
    promptMsg = telegramOtpSent
      ? 'تم إرسال كود تحقق مكوّن من 6 أرقام إلى تيليجرام (صالح لمدة دقيقة واحدة).'
      : (telegramOtpError || 'تعذر إرسال كود التحقق إلى تيليجرام. يرجى إعادة المحاولة.');
  }

  return {
    ok: false,
    status: 200,
    requires2FA: true,
    code: (useTelegram && !useTotp) ? 'TELEGRAM_OTP_REQUIRED' : 'TWO_FACTOR_REQUIRED',
    twoFactorToken: rawToken,
    channels,
    expiresAt: new Date(expiresAt).toISOString(),
    telegramOtpSent,
    telegramOtpError,
    telegramOtpExpiresAt: telegramOtpExpiresAt ? new Date(telegramOtpExpiresAt).toISOString() : null,
    otpExpiresInSec: useTelegram ? Math.round(TELEGRAM_LOGIN_OTP_TTL_MS / 1000) : null,
    resendCooldownSec: useTelegram ? Math.round(TELEGRAM_LOGIN_OTP_RESEND_COOLDOWN_MS / 1000) : null,
    hasRecoveryCodes: recoveryRemaining > 0,
    userHint: { id: user.id, name: user.name, role: user.role },
    error: promptMsg
  };
}

async function resendTwoFactorLoginOtp({ req, twoFactorToken }) {
  const rawTok = String(twoFactorToken || '').trim();
  if (!rawTok) {
    return { ok: false, status: 400, code: 'TWO_FACTOR_TOKEN_REQUIRED', error: 'جلسة التحقق غير صالحة. يرجى إعادة إدخال رمز PIN.' };
  }
  const hash = deviceCrypto.sha256Hex(rawTok);
  const pending = _pending2FAChallenges.get(hash);
  const nowMs = Date.now();
  if (!pending || pending.expiresAt < nowMs) {
    if (pending) _pending2FAChallenges.delete(hash);
    return { ok: false, status: 401, code: 'TWO_FACTOR_EXPIRED', error: 'انتهت جلسة التحقق. يرجى إدخال رمز PIN مجدداً.' };
  }
  if (!Array.isArray(pending.channels) || !pending.channels.includes('telegram')) {
    return { ok: false, status: 400, code: 'TELEGRAM_OTP_NOT_ENABLED', error: 'التحقق عبر تيليجرام غير مفعّل لهذه الجلسة.' };
  }
  if (pending.telegramOtpResendCount >= TELEGRAM_LOGIN_OTP_MAX_RESENDS) {
    return { ok: false, status: 429, code: 'TELEGRAM_OTP_RESEND_LIMIT', error: 'تجاوزت الحد الأقصى لإعادة إرسال الكود. يرجى تسجيل الدخول مجدداً.' };
  }
  const waitMs = TELEGRAM_LOGIN_OTP_RESEND_COOLDOWN_MS - (nowMs - (pending.telegramOtpLastSentAt || 0));
  if (pending.telegramOtpLastSentAt && waitMs > 0) {
    const retryAfterSec = Math.ceil(waitMs / 1000);
    return {
      ok: false,
      status: 429,
      code: 'TELEGRAM_OTP_COOLDOWN',
      retryAfterSec,
      error: `انتظر ${retryAfterSec} ثانية قبل طلب كود جديد.`
    };
  }

  const settings = (await dataStore.getSettingsAsync(true)) || {};
  const users = getConfiguredSecurityUsers(settings);
  const user = users.find(u => u.id === pending.userId && u.active);
  if (!user) {
    _pending2FAChallenges.delete(hash);
    return { ok: false, status: 401, code: 'USER_NOT_AVAILABLE', error: 'الحساب غير متاح حالياً.' };
  }

  const target = await resolveUserTelegramOtpTarget(user, settings);
  if (!target.configured) {
    return { ok: false, status: 400, code: 'TELEGRAM_NOT_CONFIGURED', error: 'إعدادات بوت تيليجرام أو معرف المحادثة غير مكتملة.' };
  }

  // حذف رسالة الكود القديم إن وُجدت لتجنب الخلط بين الأكواد
  if (settings.telegramOtpDeleteMessage !== false && pending.telegramChatId && pending.telegramMessageId) {
    telegramService.deleteMessage(target.botToken, pending.telegramChatId, pending.telegramMessageId).catch(() => {});
  }

  let device = null;
  if (pending.deviceId) {
    device = await securityStore.getDeviceById(pending.deviceId).catch(() => null);
  }
  const ip = getClientIp(req);
  const code = generateSixDigitOtp();
  const sendRes = await sendTelegramLoginOtpMessage({
    botToken: target.botToken,
    chatId: target.chatId,
    user,
    code,
    device,
    ip,
    expiresInSec: Math.round(TELEGRAM_LOGIN_OTP_TTL_MS / 1000),
    isResend: true
  });

  if (!sendRes.sent) {
    return { ok: false, status: 502, code: 'TELEGRAM_SEND_FAILED', error: sendRes.error || 'تعذر إعادة إرسال الكود عبر تيليجرام.' };
  }

  const newExpiresAt = nowMs + TELEGRAM_LOGIN_OTP_TTL_MS;
  pending.telegramOtpHash = deviceCrypto.sha256Hex(`${hash}:${code}`);
  pending.telegramOtpExpiresAt = newExpiresAt;
  pending.telegramOtpSent = true;
  pending.telegramOtpLastSentAt = nowMs;
  pending.telegramOtpResendCount += 1;
  pending.telegramChatId = target.chatId;
  pending.telegramMessageId = sendRes.messageId;
  pending.expiresAt = Math.max(pending.expiresAt, newExpiresAt + 60 * 1000);

  await securityStore.appendAuditLog({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    deviceId: pending.deviceId,
    ip,
    action: 'TELEGRAM_LOGIN_OTP_RESENT',
    category: 'security',
    details: { resendCount: pending.telegramOtpResendCount, expiresInSec: Math.round(TELEGRAM_LOGIN_OTP_TTL_MS / 1000) }
  }).catch(() => {});

  return {
    ok: true,
    telegramOtpSent: true,
    telegramOtpExpiresAt: new Date(newExpiresAt).toISOString(),
    otpExpiresInSec: Math.round(TELEGRAM_LOGIN_OTP_TTL_MS / 1000),
    resendCooldownSec: Math.round(TELEGRAM_LOGIN_OTP_RESEND_COOLDOWN_MS / 1000),
    resendsRemaining: Math.max(0, TELEGRAM_LOGIN_OTP_MAX_RESENDS - pending.telegramOtpResendCount),
    message: 'تم إرسال كود تحقق جديد إلى تيليجرام (صالح لمدة دقيقة واحدة).'
  };
}

// ── Create Server-Side Session (Rotated ID + Device Binding + CSRF + RBAC Permissions) ──
async function createServerSession({ req, res, user, device, requestId = null, settings = {}, totpVerified = false }) {
  const { idleTimeoutMs, absoluteTimeoutMs } = getSessionTimeouts(settings);
  const nowMs = Date.now();
  const rawToken = deviceCrypto.randomTokenHex(32);
  const rawCsrf = deviceCrypto.randomBase64Url(24);
  const sessionId = deviceCrypto.generateSessionId();
  const customRoles = Array.isArray(settings?.customRoles) ? settings.customRoles : [];
  const allUsers = getConfiguredSecurityUsers(settings);
  const effectivePermissions = rbacService.getUserEffectivePermissions(user, customRoles, allUsers);
  const isSuperAdmin = rbacService.isSuperAdminUser(user, allUsers);
  const isAdminTier = rbacService.isAdminTierRole(user.role);
  const ip = getClientIp(req);

  const session = {
    sessionId,
    tokenHash: deviceCrypto.sha256Hex(rawToken),
    csrfTokenHash: deviceCrypto.sha256Hex(rawCsrf),
    userId: user.id,
    userName: user.name,
    role: user.role,
    isSuperAdmin,
    permissions: effectivePermissions,
    totpVerified: Boolean(totpVerified || !user.totpEnabled),
    hideCosts: isAdminTier ? false : (settings.hideCostsFromCashier !== false && user.hideCosts !== false),
    deviceId: device ? device.deviceId : null,
    deviceCode: device ? device.shortCode : null,
    publicKeyThumbprint: device ? (device.publicKeyThumbprint || null) : null,
    requestId: requestId || null,
    ipMeta: ip,
    userAgentMeta: String(req?.headers?.['user-agent'] || '').slice(0, 200),
    createdAt: new Date(nowMs).toISOString(),
    lastActivityAt: new Date(nowMs).toISOString(),
    idleExpiresAt: new Date(nowMs + idleTimeoutMs).toISOString(),
    absoluteExpiresAt: new Date(nowMs + absoluteTimeoutMs).toISOString(),
    revokedAt: null,
    revokedReason: null
  };

  await securityStore.saveSession(session);
  setAuthCookies(req, res, { sessionToken: rawToken, csrfToken: rawCsrf, absoluteTimeoutMs });
  recordUserLastLogin(user.id, ip).catch(() => {});
  return { session, csrfToken: rawCsrf };
}

// ── Resolve & Verify Every Protected Request (Fresh DB, Zero Stale Cache) ──
async function resolveRequestAuth(req, preloadedSettings = null) {
  if (req && req._resolvedAuthPromise) {
    return req._resolvedAuthPromise;
  }
  const p = _resolveRequestAuthImpl(req, preloadedSettings);
  if (req) req._resolvedAuthPromise = p;
  return p;
}

async function _resolveRequestAuthImpl(req, preloadedSettings = null) {
  const { token, source } = getRequestSessionToken(req);
  if (!token) {
    return { valid: false, revoked: false, deviceStatus: null, reason: 'NO_SESSION' };
  }

  const tokenHash = deviceCrypto.sha256Hex(token);
  const settingsPromise = preloadedSettings
    ? Promise.resolve(preloadedSettings)
    : (typeof dataStore.getSettingsAsync === 'function' ? dataStore.getSettingsAsync() : Promise.resolve(dataStore.getSettings()));

  const [sess, rawSettings] = await Promise.all([
    securityStore.getSessionByTokenHash(tokenHash),
    settingsPromise
  ]);
  if (!sess) {
    return { valid: false, revoked: false, deviceStatus: null, reason: 'SESSION_NOT_FOUND' };
  }
  if (sess.revokedAt) {
    return { valid: false, revoked: true, deviceStatus: 'revoked', reason: sess.revokedReason || 'DEVICE_REVOKED' };
  }

  const nowMs = Date.now();
  const absExp = new Date(sess.absoluteExpiresAt || sess.expiresAt || 0).getTime();
  if (absExp && nowMs >= absExp) {
    await securityStore.revokeSessionByTokenHash(tokenHash, 'ABSOLUTE_TIMEOUT').catch(() => {});
    return { valid: false, revoked: false, deviceStatus: null, reason: 'SESSION_EXPIRED' };
  }
  if (sess.idleExpiresAt && nowMs >= new Date(sess.idleExpiresAt).getTime()) {
    await securityStore.revokeSessionByTokenHash(tokenHash, 'IDLE_TIMEOUT').catch(() => {});
    return { valid: false, revoked: false, deviceStatus: null, reason: 'SESSION_IDLE_TIMEOUT' };
  }

  const settings = rawSettings || {};
  const deviceLockEnabled = settings.deviceLockEnabled !== false;
  let device = null;

  if (deviceLockEnabled && sess.deviceId) {
    device = await securityStore.getDeviceById(sess.deviceId);
    if (!device || device.status !== 'approved') {
      await securityStore.revokeSessionsByDevice(sess.deviceId, 'DEVICE_NOT_APPROVED').catch(() => {});
      return {
        valid: false,
        revoked: true,
        deviceStatus: device ? device.status : 'revoked',
        reason: device && device.status === 'rejected' ? 'DEVICE_REJECTED' : 'DEVICE_REVOKED',
        effectiveDeviceId: sess.deviceId
      };
    }
    if (sess.publicKeyThumbprint && device.publicKeyThumbprint && sess.publicKeyThumbprint !== device.publicKeyThumbprint) {
      await securityStore.revokeSessionByTokenHash(tokenHash, 'KEY_THUMBPRINT_MISMATCH').catch(() => {});
      return { valid: false, revoked: true, deviceStatus: 'revoked', reason: 'KEY_MISMATCH', effectiveDeviceId: sess.deviceId };
    }
  }

  // تمديد مهلة الخمول (Sliding Idle Timeout) كل دقيقة على الأكثر
  const lastActMs = sess.lastActivityAt ? new Date(sess.lastActivityAt).getTime() : 0;
  if ((nowMs - lastActMs) > 60 * 1000) {
    const { idleTimeoutMs } = getSessionTimeouts(settings);
    const updatedSess = {
      ...sess,
      lastActivityAt: new Date(nowMs).toISOString(),
      idleExpiresAt: new Date(Math.min(nowMs + idleTimeoutMs, absExp || (nowMs + idleTimeoutMs))).toISOString()
    };
    securityStore.saveSession(updatedSess).catch(() => {});
  }

  return {
    valid: true,
    source,
    session: sess,
    tokenHash,
    device,
    deviceStatus: device ? device.status : 'approved',
    effectiveDeviceId: sess.deviceId || null
  };
}

// ── CSRF Validation for Cookie-Authenticated State-Changing Requests ──
function validateCsrfForRequest(req, auth) {
  const method = String(req.method || 'GET').toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return { ok: true };
  if (!auth || auth.source !== 'cookie') return { ok: true };

  // التحقق من Origin / Referer لنفس النطاق
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const origin = String(req.headers.origin || '').trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host) {
        return { ok: false, error: 'تم رفض الطلب: Origin غير مطابق (CSRF Protection)' };
      }
    } catch (_) {
      return { ok: false, error: 'تم رفض الطلب: ترويسة Origin غير صالحة' };
    }
  }

  const headerCsrf = String(req.headers['x-csrf-token'] || '').trim();
  if (!headerCsrf) {
    return { ok: false, error: 'رمز حماية CSRF مفقود' };
  }
  const headerHash = deviceCrypto.sha256Hex(headerCsrf);
  if (!auth.session.csrfTokenHash || !deviceCrypto.timingSafeEqualHexOrStr(headerHash, auth.session.csrfTokenHash)) {
    return { ok: false, error: 'رمز حماية CSRF غير مطابق' };
  }
  return { ok: true };
}

// ── Central Approval Decision Executor (Used by Telegram Callback, Safe POST Confirm, and Admin Dashboard) ──
async function decideApprovalRequest({ requestId, decision, actorName, actorId, via, expectedToken = null, req = null }) {
  const cleanDecision = decision === 'approve' ? 'approved' : (decision === 'reject' ? 'rejected' : null);
  if (!cleanDecision) return { ok: false, status: 400, code: 'INVALID_DECISION', error: 'قرار غير صالح' };

  let request = await securityStore.getApprovalRequestById(requestId);
  if (!request) {
    return { ok: false, status: 404, code: 'REQUEST_NOT_FOUND', error: 'طلب الموافقة غير موجود' };
  }

  request = await refreshRequestExpiryIfNeeded(request);

  if (expectedToken !== null) {
    if (!request.approvalTokenHash || request.tokenUsedAt) {
      return { ok: false, status: 409, code: 'TOKEN_ALREADY_USED', error: 'تم استخدام رابط الموافقة/الرفض مسبقاً' };
    }
    const providedHash = deviceCrypto.sha256Hex(expectedToken);
    if (!deviceCrypto.timingSafeEqualHexOrStr(providedHash, request.approvalTokenHash)) {
      return { ok: false, status: 403, code: 'INVALID_TOKEN', error: 'رمز التحقق غير صالح أو لم يعد نشطاً' };
    }
  }

  if (request.status === 'expired') {
    return { ok: false, status: 410, code: 'REQUEST_EXPIRED', error: 'انتهت صلاحية هذا الطلب. اطلب من الجهاز إعادة التسجيل.' };
  }
  if (request.status !== 'pending') {
    return {
      ok: false,
      status: 409,
      code: 'REQUEST_ALREADY_RESOLVED',
      statusCurrent: request.status,
      error: `تم اتخاذ قرار على هذا الطلب مسبقاً (${request.status})`
    };
  }

  const nowIso = new Date().toISOString();
  const updatedReq = {
    ...request,
    status: cleanDecision,
    approvalTokenHash: null, // إبطال التوكن نهائياً بعد الاستخدام الأول (Single-use!)
    tokenUsedAt: nowIso,
    resolvedAt: nowIso,
    resolvedBy: actorName || 'المدير',
    resolutionVia: via || 'unknown'
  };
  await securityStore.upsertApprovalRequest(updatedReq);

  const existingDev = await securityStore.getDeviceById(request.deviceId);
  const devBase = existingDev || {
    id: 'dev-' + deviceCrypto.sha256Hex(request.deviceId).slice(0, 12),
    deviceId: request.deviceId,
    shortCode: request.deviceShortCode,
    label: `${request.browser} (${request.os})`,
    publicKeyJwk: request.publicKeyJwk,
    publicKeyThumbprint: request.publicKeyThumbprint,
    keyAlgorithm: request.keyAlgorithm || 'ECDSA-P256',
    deviceType: request.deviceType,
    browser: request.browser,
    os: request.os,
    userAgent: request.userAgent,
    lastIp: request.requestIp,
    firstSeenAt: request.createdAt || nowIso,
    lastSeenAt: nowIso
  };

  const updatedDev = cleanDecision === 'approved'
    ? {
        ...devBase,
        status: 'approved',
        publicKeyJwk: request.publicKeyJwk || devBase.publicKeyJwk,
        publicKeyThumbprint: request.publicKeyThumbprint || devBase.publicKeyThumbprint,
        approvedAt: nowIso,
        approvedBy: actorName || 'المدير',
        rejectedAt: null,
        rejectedBy: null,
        revokedAt: null,
        revokedBy: null,
        reEnrollRequired: false,
        lastSeenAt: nowIso
      }
    : {
        ...devBase,
        status: 'rejected',
        rejectedAt: nowIso,
        rejectedBy: actorName || 'المدير',
        lastSeenAt: nowIso
      };

  await securityStore.upsertDevice(updatedDev);
  if (cleanDecision === 'rejected') {
    await securityStore.revokeSessionsByDevice(request.deviceId, 'DEVICE_REJECTED');
  }

  await securityStore.appendAuditLog({
    actorId: actorId || 'admin',
    actorName: actorName || 'المدير',
    actorRole: 'admin',
    deviceId: updatedDev.deviceId,
    deviceCode: updatedDev.shortCode,
    requestId: updatedReq.requestId,
    ip: req ? getClientIp(req) : null,
    action: cleanDecision === 'approved' ? 'DEVICE_APPROVED' : 'DEVICE_REJECTED',
    category: 'security',
    targetId: updatedReq.requestId,
    targetLabel: updatedDev.shortCode,
    details: { via, browser: updatedDev.browser, os: updatedDev.os, deviceType: updatedDev.deviceType }
  });

  return { ok: true, request: updatedReq, device: updatedDev };
}

// ── Step 1: Authenticate PIN + Verify Crypto Proof + Enforce Approval Workflow ──
async function authenticatePinLogin({ req, res, pin, deviceId, publicKeyJwk, challengeId, nonce, signature }) {
  const cleanPin = normalizePinDigits(pin);
  if (!cleanPin) {
    return { ok: false, status: 400, code: 'PIN_REQUIRED', error: 'يرجى إدخال رمز الدخول' };
  }

  const ip = getClientIp(req);
  const ua = String(req?.headers?.['user-agent'] || '');
  const uaInfo = parseUserAgentSummary(ua);
  const settings = (await dataStore.getSettingsAsync()) || {};
  const deviceLockEnabled = settings.deviceLockEnabled !== false;

  // فحص القفل المؤقت ضد تخمين PIN
  const lockKey = `${deviceId || 'nodev'}|${ip}`;
  const lockout = checkPinLockout(lockKey);
  if (lockout.locked) {
    return {
      ok: false,
      status: 429,
      code: 'PIN_LOCKED_OUT',
      retryAfterSec: lockout.retryAfterSec,
      error: `تم إيقاف المحاولات مؤقتاً بسبب تكرار الخطأ. حاول بعد ${Math.ceil(lockout.retryAfterSec / 60)} دقيقة.`
    };
  }

  // عند تفعيل قفل الأجهزة: إثبات الهوية التشفيرية إلزامي (Web Crypto ECDSA P-256 + Nonce)
  let provenKey = null;
  if (deviceLockEnabled) {
    const proof = await verifySignedChallengeWithNonce({
      challengeId,
      nonce,
      deviceId,
      publicKeyJwk,
      signature,
      purpose: 'login'
    });
    if (!proof.ok) {
      await securityStore.appendAuditLog({
        actorId: 'unknown',
        actorName: 'فشل إثبات الهوية التشفيرية',
        actorRole: 'unknown',
        deviceId: deviceId || null,
        deviceCode: deviceId ? computeDeviceShortCode(deviceId) : null,
        ip,
        action: 'DEVICE_CRYPTO_PROOF_FAILED',
        category: 'security',
        details: { code: proof.code, error: proof.error }
      });
      return { ok: false, status: 403, code: proof.code, error: proof.error };
    }
    provenKey = proof;
  }

  // التحقق من PIN باستخدام comparison ثابت الزمن + دعم scrypt
  const users = getConfiguredSecurityUsers(settings);
  const matchedUser = users.find(u => u.active && u.pin.length > 0 && deviceCrypto.verifyPin(cleanPin, u.pin));

  if (!matchedUser) {
    const failState = recordPinFailure(lockKey);
    await securityStore.appendAuditLog({
      actorId: 'unknown',
      actorName: 'محاولة دخول فاشلة',
      actorRole: 'unknown',
      deviceId: deviceId || null,
      deviceCode: deviceId ? computeDeviceShortCode(deviceId) : null,
      ip,
      action: 'AUTH_LOGIN_FAILED',
      category: 'security',
      details: { browser: uaInfo.browser, os: uaInfo.os, failCount: failState.count }
    });
    return { ok: false, status: 401, code: 'INVALID_PIN', error: 'رمز PIN غير صحيح! حاول مرة أخرى' };
  }

  clearPinFailures(lockKey);

  // إذا كان قفل الأجهزة معطّلاً من الإعدادات
  if (!deviceLockEnabled) {
    const useTotp = Boolean(matchedUser.totpEnabled && matchedUser.totpSecretEnc);
    const tgTarget = (settings.telegramLoginOtpEnabled !== false && matchedUser.telegramLoginOtpEnabled !== false)
      ? await resolveUserTelegramOtpTarget(matchedUser, settings)
      : { configured: false };
    const useTelegram = Boolean(tgTarget.configured);
    if (useTotp || useTelegram) {
      return await issueTwoFactorChallenge({ user: matchedUser, device: null, settings, ip, useTotp, useTelegram, tgTarget });
    }
    const prevTok = getRequestSessionToken(req);
    if (prevTok.token) await securityStore.revokeSessionByTokenHash(deviceCrypto.sha256Hex(prevTok.token), 'ROTATED').catch(() => {});
    const { session, csrfToken } = await createServerSession({ req, res, user: matchedUser, device: null, settings });
    return {
      ok: true,
      csrfToken,
      bootstrapped: false,
      user: buildSafeUserForClient(matchedUser, settings, users),
      device: null
    };
  }

  // قراءة أحدث حالة من قاعدة البيانات (دون كاش قديم)
  const devices = await securityStore.listDevices();
  const existingDevice = devices.find(d => d.deviceId === deviceId);
  const hasAnyDeviceInSystem = devices.length > 0;
  const nowIso = new Date().toISOString();

  // حالة 1: bootstrap مسموح حصراً عند عدم وجود أي جهاز في النظام إطلاقاً (قاعدة جديدة تماماً)
  if (!hasAnyDeviceInSystem) {
    if (matchedUser.role !== 'admin') {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_BOOTSTRAP_REQUIRED',
        deviceStatus: 'pending',
        error: 'يجب تسجيل الدخول بحساب المدير العام أولاً لاعتماد الجهاز الرئيسي الأول'
      };
    }

    const firstDevice = {
      id: 'dev-' + deviceCrypto.sha256Hex(deviceId).slice(0, 12),
      deviceId,
      shortCode: computeDeviceShortCode(deviceId),
      label: `الجهاز الرئيسي الأول (${uaInfo.browser})`,
      publicKeyJwk: provenKey.publicKeyJwk,
      publicKeyThumbprint: provenKey.publicKeyThumbprint,
      keyAlgorithm: 'ECDSA-P256',
      deviceType: uaInfo.deviceType,
      browser: uaInfo.browser,
      os: uaInfo.os,
      userAgent: ua.slice(0, 350),
      lastIp: ip,
      status: 'approved',
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
      approvedAt: nowIso,
      approvedBy: matchedUser.name,
      lastUserName: matchedUser.name,
      lastRole: matchedUser.role,
      reEnrollRequired: false
    };
    await securityStore.upsertDevice(firstDevice);
    const { session, csrfToken } = await createServerSession({ req, res, user: matchedUser, device: firstDevice, settings });
    clearPendingRequestCookie(res);

    await securityStore.appendAuditLog({
      actorId: matchedUser.id,
      actorName: matchedUser.name,
      actorRole: matchedUser.role,
      deviceId,
      deviceCode: firstDevice.shortCode,
      ip,
      action: 'DEVICE_BOOTSTRAP_ADMIN',
      category: 'security',
      targetId: firstDevice.deviceId,
      targetLabel: firstDevice.shortCode,
      details: { browser: uaInfo.browser, os: uaInfo.os, thumbprint: firstDevice.publicKeyThumbprint }
    });

    const { botToken, chatId } = await resolveAuthTelegramSettings(settings);
    if (botToken && chatId) {
      telegramService.sendHtmlWithFallback(
        botToken,
        chatId,
        `🛡️ <b>تم اعتماد الجهاز الرئيسي الأول للنظام</b>\n` +
        `🔑 <b>Device ID مختصر:</b> <code>${escTelegramHtml(firstDevice.shortCode)}</code>\n` +
        `👤 <b>بواسطة:</b> ${escTelegramHtml(matchedUser.name)}\n` +
        `📱 <b>الجهاز:</b> ${escTelegramHtml(uaInfo.deviceType)} — ${escTelegramHtml(uaInfo.summary)}\n` +
        `🔐 <b>المفتاح:</b> <code>ECDSA-P256 (${escTelegramHtml(firstDevice.publicKeyThumbprint.slice(0, 12))}…)</code>\n` +
        `🔒 من الآن فصاعداً تتطلب جميع الأجهزة الجديدة موافقتك الإلزامية.`
      ).catch(() => {});
    }

    return {
      ok: true,
      bootstrapped: true,
      csrfToken,
      user: { id: matchedUser.id, name: matchedUser.name, role: matchedUser.role, hideCosts: session.hideCosts },
      device: {
        deviceId: firstDevice.deviceId,
        shortCode: firstDevice.shortCode,
        label: firstDevice.label,
        status: firstDevice.status,
        keyAlgorithm: firstDevice.keyAlgorithm,
        thumbprintShort: firstDevice.publicKeyThumbprint.slice(0, 12)
      }
    };
  }

  // حالة 2: الجهاز مسجل ومعتمد (Approved) -> التحقق الصارم من مطابقة المفتاح العام!
  if (existingDevice && existingDevice.status === 'approved' && !existingDevice.reEnrollRequired) {
    if (!existingDevice.publicKeyThumbprint || existingDevice.publicKeyThumbprint !== provenKey.publicKeyThumbprint) {
      await securityStore.appendAuditLog({
        actorId: matchedUser.id,
        actorName: matchedUser.name,
        actorRole: matchedUser.role,
        deviceId,
        deviceCode: existingDevice.shortCode,
        ip,
        action: 'DEVICE_SPOOF_DETECTED',
        category: 'security',
        targetId: existingDevice.deviceId,
        targetLabel: existingDevice.shortCode,
        details: { reason: 'PUBLIC_KEY_MISMATCH' }
      });
      return {
        ok: false,
        status: 403,
        code: 'INVALID_DEVICE_KEY',
        deviceStatus: 'revoked',
        error: 'المفتاح التشفيري لا يطابق الجهاز المسجل! تم رفض الدخول.'
      };
    }

    const updatedDev = await securityStore.upsertDevice({
      ...existingDevice,
      lastSeenAt: nowIso,
      lastIp: ip,
      browser: uaInfo.browser,
      os: uaInfo.os,
      deviceType: uaInfo.deviceType,
      lastUserName: matchedUser.name,
      lastRole: matchedUser.role
    });

    // تدوير الجلسة القديمة لمنع Session Fixation
    const useTotp = Boolean(matchedUser.totpEnabled && matchedUser.totpSecretEnc);
    const tgTarget = (settings.telegramLoginOtpEnabled !== false && matchedUser.telegramLoginOtpEnabled !== false)
      ? await resolveUserTelegramOtpTarget(matchedUser, settings)
      : { configured: false };
    const useTelegram = Boolean(tgTarget.configured);
    if (useTotp || useTelegram) {
      return await issueTwoFactorChallenge({ user: matchedUser, device: updatedDev, settings, ip, useTotp, useTelegram, tgTarget });
    }
    const prevTok = getRequestSessionToken(req);
    if (prevTok.token) await securityStore.revokeSessionByTokenHash(deviceCrypto.sha256Hex(prevTok.token), 'ROTATED').catch(() => {});
    clearPendingRequestCookie(res);
    const { session, csrfToken } = await createServerSession({ req, res, user: matchedUser, device: updatedDev, settings });

    await securityStore.appendAuditLog({
      actorId: matchedUser.id,
      actorName: matchedUser.name,
      actorRole: matchedUser.role,
      deviceId,
      deviceCode: updatedDev.shortCode,
      ip,
      action: 'AUTH_LOGIN',
      category: 'security',
      targetId: updatedDev.deviceId,
      targetLabel: updatedDev.shortCode,
      details: { browser: uaInfo.browser, os: uaInfo.os }
    });

    return {
      ok: true,
      csrfToken,
      bootstrapped: false,
      user: buildSafeUserForClient(matchedUser, settings, users),
      device: {
        deviceId: updatedDev.deviceId,
        shortCode: updatedDev.shortCode,
        label: updatedDev.label,
        status: updatedDev.status,
        keyAlgorithm: updatedDev.keyAlgorithm,
        thumbprintShort: updatedDev.publicKeyThumbprint.slice(0, 12)
      }
    };
  }

  // حالة 3: الجهاز مرفوض صراحةً (Rejected)
  if (existingDevice && existingDevice.status === 'rejected') {
    await securityStore.appendAuditLog({
      actorId: matchedUser.id,
      actorName: matchedUser.name,
      actorRole: matchedUser.role,
      deviceId,
      deviceCode: existingDevice.shortCode,
      ip,
      action: 'DEVICE_REJECTED_ATTEMPT',
      category: 'security',
      details: { browser: uaInfo.browser, os: uaInfo.os }
    });
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_REJECTED',
      deviceStatus: 'rejected',
      device: {
        deviceId: existingDevice.deviceId,
        shortCode: existingDevice.shortCode,
        deviceType: existingDevice.deviceType,
        browser: existingDevice.browser,
        os: existingDevice.os,
        status: 'rejected'
      },
      error: 'تم رفض هذا الجهاز من المدير العام. لا يمكن الدخول.'
    };
  }

  // حالة 4: الجهاز ملغى اعتماده (Revoked) ولم يُسمح له بإعادة التسجيل
  if (existingDevice && existingDevice.status === 'revoked' && !existingDevice.reEnrollRequired) {
    await securityStore.appendAuditLog({
      actorId: matchedUser.id,
      actorName: matchedUser.name,
      actorRole: matchedUser.role,
      deviceId,
      deviceCode: existingDevice.shortCode,
      ip,
      action: 'DEVICE_REVOKED_ATTEMPT',
      category: 'security',
      details: { browser: uaInfo.browser, os: uaInfo.os }
    });
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_REVOKED',
      deviceStatus: 'revoked',
      device: {
        deviceId: existingDevice.deviceId,
        shortCode: existingDevice.shortCode,
        deviceType: existingDevice.deviceType,
        browser: existingDevice.browser,
        os: existingDevice.os,
        status: 'revoked'
      },
      error: 'تم إلغاء الثقة بهذا الجهاز من الإدارة. راجع المدير العام لإعادة التسجيل.'
    };
  }

  // حالة 5: جهاز جديد أو بانتظار الموافقة أو مسموح بإعادة تسجيله -> منع إنشاء طلب Pending مكرر!
  // فحص هل يوجد مفتاح عام مطابق مسجل مسبقاً تحت Device ID مختلف (محاولة تزوير Device ID!)
  const sameKeyOtherDevice = devices.find(d => d.publicKeyThumbprint && d.publicKeyThumbprint === provenKey.publicKeyThumbprint && d.deviceId !== deviceId);
  if (sameKeyOtherDevice) {
    return {
      ok: false,
      status: 403,
      code: 'DUPLICATE_KEY_DEVICE_MISMATCH',
      deviceStatus: sameKeyOtherDevice.status,
      error: 'هذا المفتاح التشفيري مرتبط بمعرّف جهاز آخر في النظام!'
    };
  }

  const approvalTtlMs = getApprovalTtlMs(settings);
  const allReqs = await securityStore.listApprovalRequests();
  let activePending = allReqs.find(r => r && r.deviceId === deviceId && r.status === 'pending');
  if (activePending) {
    activePending = await refreshRequestExpiryIfNeeded(activePending);
    if (activePending.status !== 'pending') activePending = null;
  }

  // إذا وُجد طلب معلّق نشط: نعيده كما هو دون إنشاء طلب جديد مكرر!
  if (activePending) {
    setPendingRequestCookie(req, res, activePending.requestId, approvalTtlMs, settings);
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_PENDING',
      deviceStatus: 'pending',
      requestId: activePending.requestId,
      expiresAt: activePending.expiresAt,
      device: {
        deviceId: activePending.deviceId,
        shortCode: activePending.deviceShortCode,
        deviceType: activePending.deviceType,
        browser: activePending.browser,
        os: activePending.os,
        status: 'pending',
        requestId: activePending.requestId,
        expiresAt: activePending.expiresAt
      },
      error: 'يوجد طلب موافقة معلّق لهذا الجهاز — بانتظار موافقة المدير عبر تيليجرام'
    };
  }

  // إنشاء سجل الجهاز وطلب الموافقة الوحيد
  const shortCode = computeDeviceShortCode(deviceId);
  const deviceRecord = {
    id: existingDevice ? existingDevice.id : ('dev-' + deviceCrypto.sha256Hex(deviceId).slice(0, 12)),
    deviceId,
    shortCode,
    label: `${uaInfo.browser} (${uaInfo.os})`,
    publicKeyJwk: provenKey.publicKeyJwk,
    publicKeyThumbprint: provenKey.publicKeyThumbprint,
    keyAlgorithm: 'ECDSA-P256',
    deviceType: uaInfo.deviceType,
    browser: uaInfo.browser,
    os: uaInfo.os,
    userAgent: ua.slice(0, 350),
    lastIp: ip,
    status: 'pending',
    firstSeenAt: existingDevice ? existingDevice.firstSeenAt : nowIso,
    lastSeenAt: nowIso,
    approvedAt: null,
    approvedBy: null,
    rejectedAt: null,
    rejectedBy: null,
    revokedAt: null,
    revokedBy: null,
    lastAttemptUser: matchedUser.name,
    reEnrollRequired: false
  };
  await securityStore.upsertDevice(deviceRecord);

  const rawApprovalToken = deviceCrypto.randomTokenHex(32);
  const requestId = deviceCrypto.generateRequestId();
  const expiresAt = new Date(Date.now() + approvalTtlMs).toISOString();

  let approvalReq = {
    requestId,
    deviceId,
    deviceShortCode: shortCode,
    publicKeyJwk: provenKey.publicKeyJwk,
    publicKeyThumbprint: provenKey.publicKeyThumbprint,
    keyAlgorithm: 'ECDSA-P256',
    deviceType: uaInfo.deviceType,
    browser: uaInfo.browser,
    os: uaInfo.os,
    userAgent: ua.slice(0, 350),
    requestIp: ip,
    attemptUserId: matchedUser.id,
    attemptUserName: matchedUser.name,
    attemptUserRole: matchedUser.role,
    status: 'pending',
    approvalTokenHash: deviceCrypto.sha256Hex(rawApprovalToken),
    tokenUsedAt: null,
    telegramMessageId: null,
    telegramChatId: null,
    lastNotifiedAt: null,
    createdAt: nowIso,
    expiresAt,
    resolvedAt: null,
    resolvedBy: null,
    resolutionVia: null
  };
  await securityStore.upsertApprovalRequest(approvalReq);
  setPendingRequestCookie(req, res, requestId, approvalTtlMs, settings);

  // إرسال إشعار Telegram مع Inline Keyboard ورابط POST تأكيد آمن
  const tgResult = await sendApprovalRequestTelegramAlert({
    req,
    request: approvalReq,
    rawApprovalToken,
    settings,
    resend: false
  });
  if (tgResult.sent) {
    approvalReq = await securityStore.upsertApprovalRequest({
      ...approvalReq,
      lastNotifiedAt: new Date().toISOString(),
      telegramMessageId: tgResult.messageId || null,
      telegramChatId: tgResult.chatId || null
    });
  }

  await securityStore.appendAuditLog({
    actorId: matchedUser.id,
    actorName: matchedUser.name,
    actorRole: matchedUser.role,
    deviceId,
    deviceCode: shortCode,
    requestId,
    ip,
    action: 'DEVICE_PENDING_REQUEST_CREATED',
    category: 'security',
    targetId: requestId,
    targetLabel: shortCode,
    details: {
      browser: uaInfo.browser,
      os: uaInfo.os,
      deviceType: uaInfo.deviceType,
      expiresAt,
      telegramAlertSent: Boolean(tgResult.sent),
      telegramAlertError: tgResult.error || null
    }
  });

  // لا يُنشأ أي session إداري قبل الموافقة!
  return {
    ok: false,
    status: 403,
    code: 'DEVICE_PENDING',
    deviceStatus: 'pending',
    requestId,
    expiresAt,
    telegramAlertSent: Boolean(tgResult.sent),
    telegramAlertError: tgResult.error || null,
    device: {
      deviceId,
      shortCode,
      deviceType: uaInfo.deviceType,
      browser: uaInfo.browser,
      os: uaInfo.os,
      status: 'pending',
      requestId,
      expiresAt
    },
    error: 'جهاز جديد — بانتظار موافقة المدير عبر تيليجرام'
  };
}

// ── Verify Telegram Login OTP (1-min code) / Google Authenticator 2FA / Recovery Code ──
async function verifyTwoFactorLogin({ req, res, twoFactorToken, code, isRecoveryCode = false }) {
  const rawTok = String(twoFactorToken || '').trim();
  const cleanCode = String(code || '').trim();
  if (!rawTok || !cleanCode) {
    return { ok: false, status: 400, code: 'TWO_FACTOR_INPUT_REQUIRED', error: 'يرجى إدخال رمز التحقق.' };
  }

  const hash = deviceCrypto.sha256Hex(rawTok);
  const pending = _pending2FAChallenges.get(hash);
  const nowMs = Date.now();
  if (!pending || pending.expiresAt < nowMs) {
    if (pending) _pending2FAChallenges.delete(hash);
    return { ok: false, status: 401, code: 'TWO_FACTOR_EXPIRED', error: 'انتهت مهلة التحقق الثنائي. يرجى إدخال رمز PIN مجدداً.' };
  }

  if (pending.attempts >= 5) {
    _pending2FAChallenges.delete(hash);
    return { ok: false, status: 429, code: 'TWO_FACTOR_LOCKED', error: 'تجاوزت عدد المحاولات المسموحة للتحقق. يرجى تسجيل الدخول مجدداً.' };
  }

  const channels = Array.isArray(pending.channels) && pending.channels.length > 0 ? pending.channels : ['totp'];
  const hasTelegram = channels.includes('telegram');
  const hasTotp = channels.includes('totp');

  const settings = (await dataStore.getSettingsAsync(true)) || {};
  const users = getConfiguredSecurityUsers(settings);
  const user = users.find(u => u.id === pending.userId && u.active);
  if (!user || (!hasTelegram && (!user.totpEnabled || !user.totpSecretEnc))) {
    _pending2FAChallenges.delete(hash);
    return { ok: false, status: 401, code: 'USER_NOT_AVAILABLE', error: 'الحساب غير متاح أو تم تعطيل المصادقة الثنائية.' };
  }

  const ip = getClientIp(req);
  const normalizedDigits = normalizePinDigits(cleanCode).replace(/\s+/g, '');
  let verified = false;
  let usedRecovery = false;
  let verifiedMethod = '';
  let telegramExpired = false;

  if (isRecoveryCode && hasTotp && user.totpEnabled) {
    const recCheck = totpSecurity.verifyAndConsumeRecoveryCode(cleanCode, user.totpRecoveryCodes || []);
    if (recCheck.ok) {
      verified = true;
      usedRecovery = true;
      verifiedMethod = 'recovery_code';
      const updatedRawUsers = (settings.securityUsers || []).map(u =>
        u && u.id === user.id ? { ...u, totpRecoveryCodes: recCheck.updatedList } : u
      );
      await dataStore.saveSettings({ securityUsers: updatedRawUsers });
    }
  } else {
    if (hasTelegram && pending.telegramOtpHash && /^\d{6}$/.test(normalizedDigits)) {
      if (pending.telegramOtpExpiresAt && nowMs <= pending.telegramOtpExpiresAt) {
        const candidateHash = deviceCrypto.sha256Hex(`${hash}:${normalizedDigits}`);
        if (deviceCrypto.timingSafeEqualHexOrStr(candidateHash, pending.telegramOtpHash)) {
          verified = true;
          verifiedMethod = 'telegram_otp';
        }
      } else {
        telegramExpired = true;
      }
    }

    if (!verified && hasTotp && user.totpEnabled && user.totpSecretEnc) {
      try {
        const secret = totpSecurity.decryptSecret(user.totpSecretEnc, getTotpMasterKey(settings));
        const check = totpSecurity.verifyTotpCode(secret, normalizedDigits, { window: 1 });
        if (check.ok) {
          verified = true;
          verifiedMethod = 'totp';
        }
      } catch (_) {
        verified = false;
      }
    }
  }

  if (!verified) {
    if (telegramExpired && !hasTotp) {
      await securityStore.appendAuditLog({
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        deviceId: pending.deviceId,
        ip,
        action: 'TELEGRAM_LOGIN_OTP_EXPIRED',
        category: 'security',
        details: { channel: 'telegram' }
      }).catch(() => {});
      return {
        ok: false,
        status: 401,
        code: 'TELEGRAM_OTP_EXPIRED',
        error: 'انتهت صلاحية كود التحقق (مدته دقيقة واحدة). اضغط على "إرسال كود جديد".'
      };
    }

    pending.attempts += 1;
    await securityStore.appendAuditLog({
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      deviceId: pending.deviceId,
      ip,
      action: isRecoveryCode ? 'AUTH_RECOVERY_FAILED' : (hasTelegram && !hasTotp ? 'TELEGRAM_LOGIN_OTP_FAILED' : 'AUTH_2FA_FAILED'),
      category: 'security',
      details: { attempts: pending.attempts, recoveryAttempt: Boolean(isRecoveryCode), channels }
    }).catch(() => {});

    const errMsg = isRecoveryCode
      ? 'رمز الاسترداد غير صحيح أو تم استخدامه مسبقاً.'
      : (hasTelegram && !hasTotp)
      ? 'كود التحقق غير صحيح. تأكد من الأرقام الـ 6 المرسلة في تيليجرام وأعد المحاولة.'
      : (hasTelegram && telegramExpired)
      ? 'انتهت صلاحية كود تيليجرام، ورمز Google Authenticator غير صحيح.'
      : 'رمز التحقق المكون من 6 أرقام غير صحيح. تأكد من الكود وأعد المحاولة.';

    return {
      ok: false,
      status: 401,
      code: (hasTelegram && !hasTotp) ? 'TELEGRAM_OTP_INVALID' : 'TWO_FACTOR_INVALID',
      error: errMsg
    };
  }

  _pending2FAChallenges.delete(hash);

  // حذف رسالة تيليجرام التي تحتوي على الكود بعد نجاح التحقق (إن كان مفعّلاً)
  if (settings.telegramOtpDeleteMessage !== false && pending.telegramChatId && pending.telegramMessageId) {
    resolveAuthTelegramSettings(settings).then(({ botToken }) => {
      if (botToken) {
        telegramService.deleteMessage(botToken, pending.telegramChatId, pending.telegramMessageId).catch(() => {});
      }
    }).catch(() => {});
  }

  let device = null;
  if (pending.deviceId) {
    device = await securityStore.getDeviceById(pending.deviceId);
  }
  const prevTok = getRequestSessionToken(req);
  if (prevTok.token) await securityStore.revokeSessionByTokenHash(deviceCrypto.sha256Hex(prevTok.token), 'ROTATED').catch(() => {});
  clearPendingRequestCookie(res);
  const { csrfToken } = await createServerSession({
    req,
    res,
    user,
    device,
    settings,
    totpVerified: true
  });

  await securityStore.appendAuditLog({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    deviceId: device ? device.deviceId : null,
    deviceCode: device ? device.shortCode : null,
    ip,
    action: usedRecovery
      ? 'AUTH_LOGIN_2FA_RECOVERY'
      : verifiedMethod === 'telegram_otp'
      ? 'TELEGRAM_LOGIN_OTP_VERIFIED'
      : 'AUTH_LOGIN_2FA_SUCCESS',
    category: 'security',
    details: { method: verifiedMethod || 'totp' }
  });

  return {
    ok: true,
    csrfToken,
    verifiedMethod: verifiedMethod || 'totp',
    usedRecoveryCode: usedRecovery,
    user: buildSafeUserForClient(user, settings, users),
    device: device ? {
      deviceId: device.deviceId,
      shortCode: device.shortCode,
      label: device.label,
      status: device.status,
      keyAlgorithm: device.keyAlgorithm,
      thumbprintShort: device.publicKeyThumbprint ? device.publicKeyThumbprint.slice(0, 12) : null
    } : null
  };
}

// ── Complete Login After Approval (Requires Cryptographic Proof of Possession!) ──
async function completeApprovedRequest({ req, res, requestId, deviceId, publicKeyJwk, challengeId, nonce, signature }) {
  const settings = (await dataStore.getSettingsAsync()) || {};
  const effectiveRequestId = requestId || readPendingRequestIdFromCookie(req, settings);
  if (!effectiveRequestId) {
    return { ok: false, status: 400, code: 'REQUEST_ID_REQUIRED', error: 'لا يوجد طلب موافقة مرتبط بهذا المتصفح' };
  }

  let approvalReq = await securityStore.getApprovalRequestById(effectiveRequestId);
  if (!approvalReq) {
    return { ok: false, status: 404, code: 'REQUEST_NOT_FOUND', error: 'طلب الموافقة غير موجود' };
  }
  approvalReq = await refreshRequestExpiryIfNeeded(approvalReq);

  if (approvalReq.status === 'pending') {
    return { ok: false, status: 403, code: 'DEVICE_PENDING', deviceStatus: 'pending', requestId: approvalReq.requestId, error: 'الطلب لا يزال قيد انتظار موافقة المدير' };
  }
  if (approvalReq.status === 'rejected') {
    return { ok: false, status: 403, code: 'DEVICE_REJECTED', deviceStatus: 'rejected', error: 'تم رفض طلب هذا الجهاز' };
  }
  if (approvalReq.status === 'expired') {
    return { ok: false, status: 410, code: 'REQUEST_EXPIRED', deviceStatus: 'expired', error: 'انتهت صلاحية طلب الموافقة — يرجى إعادة التسجيل' };
  }
  if (approvalReq.status !== 'approved') {
    return { ok: false, status: 403, code: 'DEVICE_REVOKED', deviceStatus: approvalReq.status, error: 'لم يعد هذا الطلب صالحاً للدخول' };
  }

  const dev = await securityStore.getDeviceById(approvalReq.deviceId);
  if (!dev || dev.status !== 'approved') {
    return { ok: false, status: 403, code: 'DEVICE_REVOKED', deviceStatus: dev ? dev.status : 'revoked', error: 'تم إلغاء اعتماد هذا الجهاز' };
  }

  // إثبات ملكية المفتاح الخاص للجهاز المعتمد
  if (deviceId !== approvalReq.deviceId) {
    return { ok: false, status: 403, code: 'DEVICE_MISMATCH', error: 'معرّف الجهاز لا يطابق طلب الموافقة' };
  }
  const proof = await verifySignedChallengeWithNonce({
    challengeId,
    nonce,
    deviceId,
    publicKeyJwk,
    signature,
    purpose: 'complete_approval',
    requestId: approvalReq.requestId
  });
  if (!proof.ok) {
    return { ok: false, status: 403, code: proof.code, error: proof.error };
  }
  if (proof.publicKeyThumbprint !== dev.publicKeyThumbprint) {
    return { ok: false, status: 403, code: 'INVALID_DEVICE_KEY', error: 'المفتاح التشفيري لا يطابق المفتاح المعتمد لهذا الجهاز' };
  }

  const users = getConfiguredSecurityUsers(settings);
  const user = users.find(u => u.id === approvalReq.attemptUserId && u.active);
  if (!user) {
    return { ok: false, status: 403, code: 'USER_NOT_ACTIVE', error: 'تمت الموافقة على الجهاز — يرجى إدخال رمز PIN للدخول' };
  }

  // تحديث آخر دخول وإنشاء جلسة HttpOnly جديدة
  const nowIso = new Date().toISOString();
  await securityStore.upsertDevice({
    ...dev,
    lastSeenAt: nowIso,
    lastIp: getClientIp(req),
    lastUserName: user.name,
    lastRole: user.role
  });

  clearPendingRequestCookie(res);
  const { session, csrfToken } = await createServerSession({
    req,
    res,
    user,
    device: dev,
    requestId: approvalReq.requestId,
    settings
  });

  await securityStore.appendAuditLog({
    actorId: user.id,
    actorName: user.name,
    actorRole: user.role,
    deviceId: dev.deviceId,
    deviceCode: dev.shortCode,
    requestId: approvalReq.requestId,
    ip: getClientIp(req),
    action: 'AUTH_LOGIN_AFTER_APPROVAL',
    category: 'security',
    targetId: dev.deviceId,
    targetLabel: dev.shortCode
  });

  return {
    ok: true,
    csrfToken,
    user: { id: user.id, name: user.name, role: user.role, hideCosts: session.hideCosts },
    device: {
      deviceId: dev.deviceId,
      shortCode: dev.shortCode,
      label: dev.label,
      status: dev.status,
      keyAlgorithm: dev.keyAlgorithm,
      thumbprintShort: dev.publicKeyThumbprint.slice(0, 12)
    }
  };
}

// ── Refresh-Safe Status Check (Reads Server Pending Cookie & Fresh DB) ──
async function inspectClientDeviceStatus(req, queryDeviceId = null) {
  const settings = (await dataStore.getSettingsAsync()) || {};
  const deviceLockEnabled = settings.deviceLockEnabled !== false;
  const pendingRequestId = readPendingRequestIdFromCookie(req, settings);

  const [auth, devices, initialPendingReq] = await Promise.all([
    resolveRequestAuth(req, settings),
    securityStore.listDevices(),
    pendingRequestId ? securityStore.getApprovalRequestById(pendingRequestId) : Promise.resolve(null)
  ]);
  const hasAnyDeviceInSystem = devices.length > 0;

  let pendingReq = initialPendingReq;
  if (pendingReq) {
    pendingReq = await refreshRequestExpiryIfNeeded(pendingReq);
  }

  const candidateId = queryDeviceId || (auth.valid && auth.device ? auth.device.deviceId : null) || (pendingReq ? pendingReq.deviceId : null);
  const devRecord = candidateId ? devices.find(d => d.deviceId === candidateId) : null;
  const uaInfo = parseUserAgentSummary(req?.headers?.['user-agent'] || '');

  let deviceStatus = 'approved';
  let activeRequest = null;

  if (deviceLockEnabled) {
    if (pendingReq) {
      activeRequest = {
        requestId: pendingReq.requestId,
        deviceId: pendingReq.deviceId,
        shortCode: pendingReq.deviceShortCode,
        deviceType: pendingReq.deviceType,
        browser: pendingReq.browser,
        os: pendingReq.os,
        status: pendingReq.status,
        createdAt: pendingReq.createdAt,
        expiresAt: pendingReq.expiresAt,
        resolvedAt: pendingReq.resolvedAt,
        resolvedBy: pendingReq.resolvedBy
      };
      // إذا وُجد طلب نشط في كوكي HttpOnly، حالته لها الأولوية المطلقة عند Refresh!
      if (['pending', 'rejected', 'expired'].includes(pendingReq.status)) {
        deviceStatus = pendingReq.status;
      } else if (pendingReq.status === 'approved') {
        deviceStatus = devRecord && devRecord.status === 'approved' ? 'approved' : (devRecord ? devRecord.status : 'revoked');
      }
    } else if (devRecord) {
      deviceStatus = devRecord.status;
      if (deviceStatus === 'pending') {
        const reqs = await securityStore.listApprovalRequests();
        const latest = reqs.find(r => r && r.deviceId === devRecord.deviceId && r.status === 'pending');
        if (latest) {
          const checked = await refreshRequestExpiryIfNeeded(latest);
          deviceStatus = checked.status;
          activeRequest = {
            requestId: checked.requestId,
            deviceId: checked.deviceId,
            shortCode: checked.deviceShortCode,
            deviceType: checked.deviceType,
            browser: checked.browser,
            os: checked.os,
            status: checked.status,
            createdAt: checked.createdAt,
            expiresAt: checked.expiresAt
          };
        }
      }
    } else if (!hasAnyDeviceInSystem) {
      deviceStatus = 'bootstrap_ready';
    } else {
      deviceStatus = 'unregistered';
    }
  }

  return {
    settings,
    deviceLockEnabled,
    hasAnyApprovedDevice: devices.some(d => d.status === 'approved'),
    hasAnyDeviceInSystem,
    deviceStatus,
    device: devRecord ? {
      deviceId: devRecord.deviceId,
      shortCode: devRecord.shortCode,
      label: devRecord.label,
      deviceType: devRecord.deviceType,
      browser: devRecord.browser,
      os: devRecord.os,
      keyAlgorithm: devRecord.keyAlgorithm,
      thumbprintShort: devRecord.publicKeyThumbprint ? devRecord.publicKeyThumbprint.slice(0, 12) : null,
      status: devRecord.status,
      reEnrollRequired: Boolean(devRecord.reEnrollRequired)
    } : (candidateId ? {
      deviceId: candidateId,
      shortCode: computeDeviceShortCode(candidateId),
      deviceType: uaInfo.deviceType,
      browser: uaInfo.browser,
      os: uaInfo.os,
      status: deviceStatus
    } : null),
    activeRequest,
    auth
  };
}

// ── Resend Telegram Alert for an Existing Pending Request (Does NOT create duplicates) ──
async function resendPendingRequestAlert({ req, requestId = null }) {
  const settings = (await dataStore.getSettingsAsync()) || {};
  const targetId = requestId || readPendingRequestIdFromCookie(req, settings);
  if (!targetId) return { ok: false, status: 400, error: 'لا يوجد طلب معلّق لإعادة الإرسال' };
  let request = await securityStore.getApprovalRequestById(targetId);
  if (!request) return { ok: false, status: 404, error: 'الطلب غير موجود' };
  request = await refreshRequestExpiryIfNeeded(request);
  if (request.status !== 'pending') {
    return { ok: false, status: 409, code: 'NOT_PENDING', deviceStatus: request.status, error: `الطلب لم يعد معلّقاً (${request.status})` };
  }

  // تدوير توكن رابط التأكيد بأمان عند إعادة الإرسال اليدوي وتخزين Hash فقط
  const rawApprovalToken = deviceCrypto.randomTokenHex(32);
  const updated = {
    ...request,
    approvalTokenHash: deviceCrypto.sha256Hex(rawApprovalToken)
  };
  const tgResult = await sendApprovalRequestTelegramAlert({
    req,
    request: updated,
    rawApprovalToken,
    settings,
    resend: true
  });
  if (tgResult.sent) {
    updated.lastNotifiedAt = new Date().toISOString();
    updated.telegramMessageId = tgResult.messageId || updated.telegramMessageId;
    updated.telegramChatId = tgResult.chatId || updated.telegramChatId;
    await securityStore.upsertApprovalRequest(updated);
  }
  return { ok: Boolean(tgResult.sent), skipped: Boolean(tgResult.skipped), error: tgResult.error || null, request: updated };
}

// ── Safe GET Confirmation Page + POST Action (Never Mutates on GET!) ──
function createConfirmPageNonce(requestId) {
  const nonce = deviceCrypto.randomBase64Url(24);
  _confirmPageNonces.set(nonce, { requestId, expiresAt: Date.now() + 10 * 60 * 1000 });
  return nonce;
}

function consumeConfirmPageNonce(nonce, requestId) {
  const entry = _confirmPageNonces.get(String(nonce || ''));
  if (!entry || entry.expiresAt < Date.now() || entry.requestId !== requestId) return false;
  _confirmPageNonces.delete(String(nonce || ''));
  return true;
}

function renderApprovalConfirmationHtml({ request, token, errorMsg = null, doneMsg = null }) {
  const title = doneMsg ? 'تم تنفيذ القرار' : (errorMsg ? 'تعذر تنفيذ الطلب' : 'تأكيد قرار اعتماد جهاز جديد');
  const body = doneMsg
    ? `<div style="font-size:2.6rem;">✅</div><h2>${escTelegramHtml(doneMsg)}</h2><p style="color:#64748b;">يمكنك إغلاق هذه الصفحة الآن.</p>`
    : errorMsg
      ? `<div style="font-size:2.6rem;">⚠️</div><h2>${escTelegramHtml(errorMsg)}</h2><p style="color:#64748b;">افتح لوحة Security Center في الإدارة لمراجعة الطلبات.</p>`
      : (() => {
          const nonce = createConfirmPageNonce(request.requestId);
          return `
            <div style="font-size:2.4rem;">🛡️</div>
            <h2 style="margin:0.5rem 0 1rem;">تأكيد طلب اعتماد جهاز جديد</h2>
            <div style="text-align:right;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:1rem;font-size:0.9rem;line-height:1.9;margin-bottom:1.25rem;">
              <div><strong>رمز الجهاز:</strong> <code>${escTelegramHtml(request.deviceShortCode)}</code></div>
              <div><strong>Request ID:</strong> <code>${escTelegramHtml(request.requestId)}</code></div>
              <div><strong>نوع الجهاز:</strong> ${escTelegramHtml(request.deviceType || 'غير معروف')}</div>
              <div><strong>النظام والمتصفح:</strong> ${escTelegramHtml(request.os)} — ${escTelegramHtml(request.browser)}</div>
              <div><strong>الحالة الحالية:</strong> <code>${escTelegramHtml(request.status)}</code></div>
              <div><strong>ينتهي في:</strong> ${escTelegramHtml(new Date(request.expiresAt).toLocaleString('ar-EG', { hour12: true }))}</div>
            </div>
            <p style="font-size:0.84rem;color:#475569;margin-bottom:1.25rem;">للحماية من الموافقة التلقائية، يتطلب القرار ضغط الزر صراحةً (POST آمن):</p>
            <form method="POST" action="/api/auth/device-approval-confirm" style="display:flex;gap:0.75rem;justify-content:center;flex-wrap:wrap;">
              <input type="hidden" name="rid" value="${escTelegramHtml(request.requestId)}">
              <input type="hidden" name="t" value="${escTelegramHtml(token)}">
              <input type="hidden" name="csrf" value="${escTelegramHtml(nonce)}">
              <button type="submit" name="decision" value="approve" style="padding:0.75rem 1.4rem;border:none;border-radius:10px;background:#059669;color:#fff;font-weight:800;cursor:pointer;font-size:0.95rem;">✅ موافقة على الجهاز</button>
              <button type="submit" name="decision" value="reject" style="padding:0.75rem 1.4rem;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:800;cursor:pointer;font-size:0.95rem;">⛔ رفض الطلب</button>
            </form>
          `;
        })();

  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow"><title>${title}</title></head><body style="font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:2.5rem 1rem;background:#f1f5f9;color:#0f172a;"><div style="max-width:500px;margin:0 auto;background:#fff;padding:2rem;border-radius:18px;border:1px solid #cbd5e1;box-shadow:0 12px 30px rgba(15,23,42,0.08);">${body}</div></body></html>`;
}

// ── Telegram Webhook Handler (Inline Keyboard Callback Query) ──
async function handleTelegramWebhook(req) {
  const { settings, botToken, chatId } = await resolveAuthTelegramSettings();
  const configuredSecret = String(settings.telegramWebhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (configuredSecret) {
    const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
    if (!provided || !deviceCrypto.timingSafeEqualHexOrStr(provided, configuredSecret)) {
      return { ok: false, status: 403, error: 'Unauthorized webhook secret' };
    }
  }

  const update = req.body || {};
  const cb = update.callback_query;
  if (!cb || !cb.data) {
    return { ok: true, ignored: true };
  }

  const dataStr = String(cb.data || '');
  const match = /^(dev_ok|dev_no):(req_[a-f0-9]+)$/.exec(dataStr);
  if (!match) {
    return { ok: true, ignored: true };
  }

  const fromUserId = String(cb.from?.id || '').trim();
  const allowedIds = getAllowedTelegramUserIds(settings, chatId);
  if (allowedIds.size === 0 || !allowedIds.has(fromUserId)) {
    if (botToken && cb.id) {
      await telegramService.answerCallbackQuery(botToken, cb.id, '⛔ غير مصرح لك باتخاذ هذا القرار!', true).catch(() => {});
    }
    await securityStore.appendAuditLog({
      actorId: 'tg-' + (fromUserId || 'unknown'),
      actorName: cb.from?.username || cb.from?.first_name || 'مستخدم تيليجرام غير مصرح',
      actorRole: 'unknown',
      action: 'TELEGRAM_UNAUTHORIZED_CALLBACK',
      category: 'security',
      targetId: match[2],
      details: { fromUserId }
    });
    return { ok: false, status: 403, error: 'Unauthorized Telegram user ID' };
  }

  const decision = match[1] === 'dev_ok' ? 'approve' : 'reject';
  const requestId = match[2];
  const actorLabel = `تيليجرام (${cb.from?.first_name || fromUserId})`;

  const result = await decideApprovalRequest({
    requestId,
    decision,
    actorId: 'tg-' + fromUserId,
    actorName: actorLabel,
    via: 'telegram_callback',
    req
  });

  if (botToken && cb.id) {
    const alertText = result.ok
      ? (decision === 'approve' ? `✅ تمت الموافقة على ${result.device.shortCode}` : `⛔ تم رفض ${result.device.shortCode}`)
      : (result.error || 'تعذر تنفيذ القرار');
    await telegramService.answerCallbackQuery(botToken, cb.id, alertText, !result.ok).catch(() => {});
  }

  if (result.ok && botToken && cb.message?.chat?.id && cb.message?.message_id && typeof telegramService.editMessageText === 'function') {
    const updatedHtml =
      `${decision === 'approve' ? '✅ <b>تمت الموافقة على الجهاز</b>' : '⛔ <b>تم رفض طلب الجهاز</b>'}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🔑 <b>Device ID مختصر:</b> <code>${escTelegramHtml(result.device.shortCode)}</code>\n` +
      `🧾 <b>Request ID:</b> <code>${escTelegramHtml(result.request.requestId)}</code>\n` +
      `📌 <b>الحالة النهائية:</b> <code>${escTelegramHtml(result.request.status)}</code>\n` +
      `👤 <b>القرار بواسطة:</b> ${escTelegramHtml(actorLabel)}\n` +
      `🕒 <b>وقت القرار:</b> ${escTelegramHtml(new Date().toLocaleString('ar-EG', { hour12: true }))}`;
    await telegramService.editMessageText(botToken, cb.message.chat.id, cb.message.message_id, updatedHtml, { inline_keyboard: [] }).catch(() => {});
  }

  return { ok: result.ok, status: result.ok ? 200 : (result.status || 400), result };
}

async function revokeDeviceSessions(deviceId, reason = 'DEVICE_REVOKED') {
  return securityStore.revokeSessionsByDevice(deviceId, reason);
}

// ── Express Middleware: Strict Server-Side Auth, Device Trust, CSRF & Granular RBAC Check ──
function resolveFreshSessionPermissions(session, settings) {
  const customRoles = Array.isArray(settings?.customRoles) ? settings.customRoles : [];
  const allUsers = getConfiguredSecurityUsers(settings);
  const liveUser = allUsers.find(u => u.id === session.userId);
  if (liveUser) {
    if (!liveUser.active) {
      return { disabled: true, permissions: [], isSuperAdmin: false, role: liveUser.role };
    }
    return {
      disabled: false,
      permissions: rbacService.getUserEffectivePermissions(liveUser, customRoles, allUsers),
      isSuperAdmin: rbacService.isSuperAdminUser(liveUser, allUsers),
      role: liveUser.role
    };
  }
  const fallbackPerms = Array.isArray(session.permissions)
    ? session.permissions
    : rbacService.getUserEffectivePermissions({ id: session.userId, role: session.role }, customRoles, allUsers);
  return {
    disabled: false,
    permissions: fallbackPerms,
    isSuperAdmin: Boolean(session.isSuperAdmin || session.role === 'super_admin'),
    role: session.role
  };
}

async function requireTrustedSession({ adminOnly = false, requiredPermission = null, anyPermissions = null } = {}, req, res, next) {
  try {
    const settings = (typeof dataStore.getSettingsAsync === 'function' ? await dataStore.getSettingsAsync() : dataStore.getSettings()) || {};
    const deviceLockEnabled = settings.deviceLockEnabled !== false;
    const auth = await resolveRequestAuth(req, settings);

    if (auth.revoked) {
      clearAuthCookies(res);
      return res.status(403).json({
        success: false,
        code: auth.reason || 'DEVICE_REVOKED',
        deviceStatus: auth.deviceStatus || 'revoked',
        error: auth.deviceStatus === 'rejected'
          ? 'تم رفض هذا الجهاز من الإدارة.'
          : 'تم إلغاء اعتماد هذا الجهاز وإغلاق جميع جلساته.'
      });
    }

    if (auth.valid) {
      const csrfCheck = validateCsrfForRequest(req, auth);
      if (!csrfCheck.ok) {
        return res.status(403).json({ success: false, code: 'CSRF_INVALID', error: csrfCheck.error });
      }
      const liveAuth = resolveFreshSessionPermissions(auth.session, settings);
      if (liveAuth.disabled) {
        await securityStore.revokeSessionsByUserId(auth.session.userId, 'USER_DISABLED').catch(() => {});
        clearAuthCookies(res);
        return res.status(403).json({
          success: false,
          code: 'USER_DISABLED',
          error: 'تم تعطيل هذا الحساب. يرجى التواصل مع مدير النظام.'
        });
      }

      if (requiredPermission && !rbacService.hasPermission(liveAuth.permissions, requiredPermission)) {
        return res.status(403).json({
          success: false,
          code: 'PERMISSION_DENIED',
          requiredPermission,
          error: 'ليس لديك صلاحية لتنفيذ هذه العملية.'
        });
      }
      if (Array.isArray(anyPermissions) && anyPermissions.length > 0 && !rbacService.hasAnyPermission(liveAuth.permissions, anyPermissions)) {
        return res.status(403).json({
          success: false,
          code: 'PERMISSION_DENIED',
          requiredPermissions: anyPermissions,
          error: 'ليس لديك صلاحية للوصول إلى هذا القسم.'
        });
      }
      if (adminOnly && !requiredPermission && !anyPermissions && !rbacService.isAdminTierRole(liveAuth.role)) {
        return res.status(403).json({
          success: false,
          code: 'ADMIN_ROLE_REQUIRED',
          error: 'هذه العملية متاحة لحساب المدير العام فقط'
        });
      }

      req.authSession = {
        ...auth.session,
        role: liveAuth.role,
        permissions: liveAuth.permissions,
        isSuperAdmin: liveAuth.isSuperAdmin
      };
      req.authDevice = auth.device;
      return next();
    }

    // Fail-closed: جميع مسارات الإدارة والمحمية تتطلب جلسة صالحة على جهاز معتمد!
    const devices = await securityStore.listDevices();
    const hasAnyDevice = devices.length > 0;
    const pinLockEnabled = settings.pinLockEnabled !== false;
    const forceAlways =
      req.path.startsWith('/api/admin/') ||
      req.path.startsWith('/api/backups') ||
      req.path === '/api/telegram/test' ||
      req.path === '/api/auth/share-link';

    if (forceAlways || (hasAnyDevice && (deviceLockEnabled || pinLockEnabled))) {
      return res.status(401).json({
        success: false,
        code: auth.reason === 'SESSION_IDLE_TIMEOUT' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED',
        error: auth.reason === 'SESSION_IDLE_TIMEOUT'
          ? 'انتهت الجلسة بسبب الخمول — يرجى تسجيل الدخول مجدداً'
          : 'يرجى تسجيل الدخول برمز PIN على جهاز معتمد للمتابعة'
      });
    }

    return next();
  } catch (err) {
    console.error('Auth middleware error (fail-closed):', err);
    return res.status(503).json({ success: false, code: 'AUTH_SERVICE_UNAVAILABLE', error: 'تعذر التحقق الأمني من الخادم حالياً' });
  }
}

function getAuditActor(req, fallbackName = 'المدير') {
  if (req && req.authSession) {
    return {
      actorId: req.authSession.userId,
      actorName: req.authSession.userName,
      actorRole: req.authSession.role,
      deviceId: req.authSession.deviceId,
      deviceCode: req.authSession.deviceCode,
      ip: getClientIp(req)
    };
  }
  return {
    actorId: 'local',
    actorName: fallbackName,
    actorRole: 'admin',
    deviceId: getRequestDeviceId(req),
    deviceCode: null,
    ip: getClientIp(req)
  };
}

module.exports = {
  SESSION_TTL_MS,
  PENDING_REQ_COOKIE,
  SESSION_COOKIE,
  CSRF_COOKIE,
  normalizePinDigits,
  parseCookies,
  getClientIp,
  parseUserAgentSummary,
  computeDeviceShortCode,
  getRequestDeviceId,
  getCookieDeviceId,
  resolveEffectiveDeviceId,
  getRequestSessionToken,
  getTotpMasterKey,
  getPinLockoutPolicy,
  getConfiguredSecurityUsers,
  buildSafeUserForClient,
  sanitizeUserForAdminList,
  sanitizeSettingsForCaller,
  issueChallenge,
  verifySignedChallengeWithNonce,
  refreshRequestExpiryIfNeeded,
  inspectClientDeviceStatus,
  authenticatePinLogin,
  verifyTwoFactorLogin,
  resendTwoFactorLoginOtp,
  TELEGRAM_LOGIN_OTP_TTL_MS,
  completeApprovedRequest,
  resendPendingRequestAlert,
  decideApprovalRequest,
  handleTelegramWebhook,
  renderApprovalConfirmationHtml,
  consumeConfirmPageNonce,
  clearAuthCookies,
  clearPendingRequestCookie,
  setPendingRequestCookie,
  readPendingRequestIdFromCookie,
  resolveRequestAuth,
  resolveFreshSessionPermissions,
  revokeDeviceSessions,
  requireTrustedSession,
  getAuditActor,
  getAllowedTelegramUserIds,
  resolveAuthTelegramSettings,
  getSessionTimeouts,
  getApprovalTtlMs,
  signShareToken,
  verifyShareToken,
  renderProtectedShareLinkHtml,
  buildBaseUrl,
  escTelegramHtml
};
