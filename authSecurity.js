const crypto = require('crypto');
const dataStore = require('./dataStore');
const telegramService = require('./telegramService');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 ساعة
const TELEGRAM_ACTION_TTL_MS = 30 * 60 * 1000; // 30 دقيقة
const TELEGRAM_NOTIFY_COOLDOWN_MS = 5 * 60 * 1000; // 5 دقائق لمنع تكرار الإشعار لنفس الجهاز قيد الانتظار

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

  return { browser, os, summary: `${browser} (${os})` };
}

function computeDeviceShortCode(deviceId) {
  const h = crypto.createHash('sha256').update(String(deviceId || '')).digest('hex');
  return 'DEV-' + h.slice(0, 6).toUpperCase();
}

function getRequestDeviceId(req) {
  const headerId = req && req.headers && req.headers['x-device-id'];
  if (headerId && String(headerId).trim().length >= 8) {
    return String(headerId).trim().slice(0, 128);
  }
  const cookies = parseCookies(req);
  if (cookies.aboramez_dev_id && String(cookies.aboramez_dev_id).trim().length >= 8) {
    return String(cookies.aboramez_dev_id).trim().slice(0, 128);
  }
  if (cookies.aboramez_client_dev && String(cookies.aboramez_client_dev).trim().length >= 8) {
    return String(cookies.aboramez_client_dev).trim().slice(0, 128);
  }
  return null;
}

function getCookieDeviceId(req) {
  const cookies = parseCookies(req);
  if (cookies.aboramez_dev_id && String(cookies.aboramez_dev_id).trim().length >= 8) {
    return String(cookies.aboramez_dev_id).trim().slice(0, 128);
  }
  if (cookies.aboramez_client_dev && String(cookies.aboramez_client_dev).trim().length >= 8) {
    return String(cookies.aboramez_client_dev).trim().slice(0, 128);
  }
  return null;
}

// يفضل المعرّف القادم من الطلب إذا كان مسجلاً؛ وإن لم يكن مسجلاً وكان كوكي المتصفح معتمداً أو محظوراً مسبقاً يُستعاد تلقائياً
function resolveEffectiveDeviceId(req, devices = [], explicitCandidate = null) {
  const cleanCandidate = explicitCandidate && String(explicitCandidate).trim().length >= 8
    ? String(explicitCandidate).trim().slice(0, 128)
    : null;
  const headerId = req && req.headers && req.headers['x-device-id'] && String(req.headers['x-device-id']).trim().length >= 8
    ? String(req.headers['x-device-id']).trim().slice(0, 128)
    : null;
  const cookieId = getCookieDeviceId(req);
  const primaryCandidate = cleanCandidate || headerId;

  if (primaryCandidate) {
    const exactMatch = (devices || []).find(d => d && d.deviceId === primaryCandidate);
    if (exactMatch) return primaryCandidate;
    if (cookieId && cookieId !== primaryCandidate) {
      const cookieMatch = (devices || []).find(d => d && d.deviceId === cookieId);
      if (cookieMatch && (cookieMatch.status === 'approved' || cookieMatch.status === 'blocked')) {
        return cookieId;
      }
    }
    return primaryCandidate;
  }
  return cookieId || null;
}

function getRequestSessionToken(req) {
  const headerTok = req && req.headers && req.headers['x-session-token'];
  if (headerTok && String(headerTok).trim()) return String(headerTok).trim();
  const cookies = parseCookies(req);
  if (cookies.aboramez_sess && String(cookies.aboramez_sess).trim()) return String(cookies.aboramez_sess).trim();
  return null;
}

function getConfiguredSecurityUsers(settings) {
  const raw = settings && Array.isArray(settings.securityUsers) ? settings.securityUsers : [];
  return raw
    .filter(u => u && typeof u === 'object')
    .map((u, idx) => ({
      id: String(u.id || `u-${u.role || 'cashier'}-${idx + 1}`),
      name: String(u.name || (u.role === 'admin' ? 'المدير العام' : 'موظف مبيعات')).trim(),
      pin: normalizePinDigits(u.pin),
      role: ['admin', 'cashier', 'inventory'].includes(u.role) ? u.role : 'cashier',
      active: u.active !== false,
      hideCosts: u.role === 'admin' ? false : (u.hideCosts !== false),
      createdAt: u.createdAt || null
    }));
}

function sanitizeSettingsForCaller(settings, isAdminAuthenticated = false) {
  const s = settings && typeof settings === 'object' ? { ...settings } : {};
  const users = getConfiguredSecurityUsers(s);
  const validPins = users.filter(u => u.active && u.pin.length > 0).map(u => u.pin);

  const safeHints = users
    .filter(u => u.active)
    .map(u => ({
      id: u.id,
      name: u.name,
      role: u.role,
      hideCosts: u.hideCosts,
      pinLength: u.pin.length || 4
    }));

  if (isAdminAuthenticated) {
    return {
      ...s,
      pinLockEnabled: s.pinLockEnabled !== false,
      deviceLockEnabled: s.deviceLockEnabled !== false,
      hideCostsFromCashier: s.hideCostsFromCashier !== false,
      securityUsers: users,
      securityUserHints: safeHints
    };
  }

  // لا يتم تسريب رموز PIN أو توكن تيليجرام أو كلمة مرور الإعدادات قبل المصادقة كأدمن
  const {
    telegramBotToken,
    settingsPassword,
    securityUsers,
    ...publicSafe
  } = s;

  return {
    ...publicSafe,
    telegramConfigured: Boolean(telegramBotToken && s.telegramChatId),
    pinLockEnabled: s.pinLockEnabled !== false,
    deviceLockEnabled: s.deviceLockEnabled !== false,
    hideCostsFromCashier: s.hideCostsFromCashier !== false,
    pinLengths: validPins.length > 0 ? validPins.map(p => p.length) : [4],
    securityUserHints: safeHints
  };
}

function buildBaseUrl(req) {
  if (!req) return '';
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || (typeof req.get === 'function' ? req.get('host') : req.headers.host) || '';
  if (!host) return '';
  return `${proto}://${host}`;
}

async function sendPendingDeviceTelegramAlert({ req, device, settings, attemptUserLabel }) {
  try {
    if (!settings || !settings.telegramBotToken || !settings.telegramChatId) return;
    const nowMs = Date.now();
    const lastNotifiedMs = device.lastNotifiedAt ? new Date(device.lastNotifiedAt).getTime() : 0;
    if (lastNotifiedMs && (nowMs - lastNotifiedMs) < TELEGRAM_NOTIFY_COOLDOWN_MS) {
      return;
    }

    const baseUrl = buildBaseUrl(req);
    const approveUrl = baseUrl
      ? `${baseUrl}/api/auth/device-telegram-action?deviceId=${encodeURIComponent(device.deviceId)}&action=approve&token=${encodeURIComponent(device.telegramToken)}`
      : '';
    const blockUrl = baseUrl
      ? `${baseUrl}/api/auth/device-telegram-action?deviceId=${encodeURIComponent(device.deviceId)}&action=block&token=${encodeURIComponent(device.telegramToken)}`
      : '';

    const timeStr = new Date().toLocaleString('ar-EG', { hour12: true });
    const msg =
      `🚨 <b>محاولة دخول من جهاز جديد غير معتمد!</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🔑 <b>رمز الجهاز:</b> <code>${device.shortCode}</code>\n` +
      `💻 <b>المتصفح والنظام:</b> ${device.browser} — ${device.os}\n` +
      `🌐 <b>عنوان IP:</b> <code>${device.ip}</code>\n` +
      `🕒 <b>الوقت:</b> ${timeStr}\n` +
      (attemptUserLabel ? `👤 <b>محاولة الدخول باسم:</b> ${attemptUserLabel}\n` : '') +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🔒 تم إيقاف دخول الجهاز وإظهار شاشة الانتظار.\n` +
      (approveUrl
        ? `\n✅ <a href="${approveUrl}">اضغط هنا لاعتماد الجهاز فوراً</a>\n⛔ <a href="${blockUrl}">اضغط هنا لحظر الجهاز نهائياً</a>\n`
        : '') +
      `\n<i>أو افتح الإعدادات ← الأجهزة المعتمدة لاعتماد أو حظر الجهاز.</i>`;

    device.lastNotifiedAt = new Date().toISOString();
    await telegramService.sendHtmlWithFallback(settings.telegramBotToken, settings.telegramChatId, msg);
  } catch (err) {
    console.warn('⚠️ تعذر إرسال تنبيه الجهاز الجديد لتيليجرام:', err.message);
  }
}

async function ensureOrCheckDevice({ req, deviceId, attemptUserLabel = null, sendAlert = true }) {
  const settings = await dataStore.getSettingsAsync();
  const deviceLockEnabled = settings.deviceLockEnabled !== false;
  const devices = await dataStore.getTrustedDevicesAsync(true);
  const hasAnyApproved = devices.some(d => d.status === 'approved');
  const ua = (req && req.headers && req.headers['user-agent']) || '';
  const uaInfo = parseUserAgentSummary(ua);
  const ip = getClientIp(req);

  const effectiveDeviceId = resolveEffectiveDeviceId(req, devices, deviceId);
  if (!effectiveDeviceId) {
    return { deviceLockEnabled, hasAnyApproved, device: null, devices, effectiveDeviceId: null };
  }

  let device = devices.find(d => d.deviceId === effectiveDeviceId);
  const nowIso = new Date().toISOString();

  if (!device) {
    if (!hasAnyApproved) {
      // لم يعتمد أي جهاز بعد — بانتظار أول دخول أدمن لتفعيل الجهاز الرئيسي
      return { deviceLockEnabled, hasAnyApproved: false, device: null, devices, needsBootstrap: true, effectiveDeviceId };
    }

    device = {
      id: 'dev-' + crypto.createHash('md5').update(effectiveDeviceId).digest('hex').slice(0, 10),
      deviceId: effectiveDeviceId,
      shortCode: computeDeviceShortCode(effectiveDeviceId),
      label: uaInfo.summary,
      browser: uaInfo.browser,
      os: uaInfo.os,
      userAgent: String(ua).slice(0, 300),
      ip,
      status: 'pending',
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
      lastAttemptUser: attemptUserLabel || null,
      lastNotifiedAt: null,
      telegramToken: crypto.randomBytes(24).toString('hex'),
      telegramTokenExpiresAt: new Date(Date.now() + TELEGRAM_ACTION_TTL_MS).toISOString()
    };

    // الحفظ أولاً قبل إرسال رابط تيليجرام حتى يجد الرابط الجهاز في قاعدة البيانات فور الضغط عليه
    const initialNext = [device, ...devices.filter(d => d.deviceId !== effectiveDeviceId)];
    await dataStore.saveTrustedDevices(initialNext);

    if (sendAlert) {
      const prevNotify = device.lastNotifiedAt;
      await sendPendingDeviceTelegramAlert({ req, device, settings, attemptUserLabel });
      if (device.lastNotifiedAt !== prevNotify) {
        const latestDevices = await dataStore.getTrustedDevicesAsync(true);
        const mergedDevices = latestDevices.map(d => (d.deviceId === effectiveDeviceId ? {
          ...d,
          lastNotifiedAt: device.lastNotifiedAt
        } : d));
        await dataStore.saveTrustedDevices(mergedDevices);
        device = mergedDevices.find(d => d.deviceId === effectiveDeviceId) || device;
      }
    }

    await dataStore.appendAuditLog({
      actorId: 'system',
      actorName: attemptUserLabel || 'جهاز جديد',
      actorRole: 'unknown',
      deviceId: effectiveDeviceId,
      deviceCode: device.shortCode,
      ip,
      action: 'DEVICE_PENDING',
      category: 'security',
      targetId: device.deviceId,
      targetLabel: device.shortCode,
      details: { browser: device.browser, os: device.os, ip }
    });
    const finalDevices = await dataStore.getTrustedDevicesAsync();
    return { deviceLockEnabled, hasAnyApproved, device, devices: finalDevices, effectiveDeviceId };
  }

  // تحديث آخر ظهور وعنوان IP دون استبدال حالة الاعتماد/الحظر إذا تغيرت بالتوازي
  let dirty = false;
  const metaUpdates = {};
  if (device.ip !== ip) { device.ip = ip; metaUpdates.ip = ip; dirty = true; }
  if (!device.lastSeenAt || (Date.now() - new Date(device.lastSeenAt).getTime()) > 60000) {
    device.lastSeenAt = nowIso;
    metaUpdates.lastSeenAt = nowIso;
    dirty = true;
  }
  if (attemptUserLabel && device.lastAttemptUser !== attemptUserLabel) {
    device.lastAttemptUser = attemptUserLabel;
    metaUpdates.lastAttemptUser = attemptUserLabel;
    dirty = true;
  }
  if (device.status === 'pending' && sendAlert) {
    const expired = !device.telegramTokenExpiresAt || new Date(device.telegramTokenExpiresAt).getTime() < Date.now();
    if (expired) {
      device.telegramToken = crypto.randomBytes(24).toString('hex');
      device.telegramTokenExpiresAt = new Date(Date.now() + TELEGRAM_ACTION_TTL_MS).toISOString();
      metaUpdates.telegramToken = device.telegramToken;
      metaUpdates.telegramTokenExpiresAt = device.telegramTokenExpiresAt;
      dirty = true;
    }
    const prevNotify = device.lastNotifiedAt;
    await sendPendingDeviceTelegramAlert({ req, device, settings, attemptUserLabel });
    if (device.lastNotifiedAt !== prevNotify) {
      metaUpdates.lastNotifiedAt = device.lastNotifiedAt;
      dirty = true;
    }
  }

  if (dirty) {
    // إعادة قراءة أحدث قائمة لتفادي استبدال اعتماد تم عبر تيليجرام أثناء انتظار الإشعار
    const latestDevices = await dataStore.getTrustedDevicesAsync(true);
    const latestMatch = latestDevices.find(d => d.deviceId === device.deviceId);
    if (latestMatch) {
      const merged = {
        ...latestMatch,
        ip: metaUpdates.ip !== undefined ? metaUpdates.ip : latestMatch.ip,
        lastSeenAt: metaUpdates.lastSeenAt !== undefined ? metaUpdates.lastSeenAt : latestMatch.lastSeenAt,
        lastAttemptUser: metaUpdates.lastAttemptUser !== undefined ? metaUpdates.lastAttemptUser : latestMatch.lastAttemptUser,
        lastNotifiedAt: metaUpdates.lastNotifiedAt !== undefined ? metaUpdates.lastNotifiedAt : latestMatch.lastNotifiedAt
      };
      if (latestMatch.status === 'pending') {
        if (metaUpdates.telegramToken !== undefined) merged.telegramToken = metaUpdates.telegramToken;
        if (metaUpdates.telegramTokenExpiresAt !== undefined) merged.telegramTokenExpiresAt = metaUpdates.telegramTokenExpiresAt;
      }
      const nextDevices = latestDevices.map(d => (d.deviceId === merged.deviceId ? merged : d));
      await dataStore.saveTrustedDevices(nextDevices);
      device = merged;
    }
  }

  return { deviceLockEnabled, hasAnyApproved, device, devices, effectiveDeviceId };
}

async function resolveRequestAuth(req) {
  const token = getRequestSessionToken(req);
  const settings = dataStore.getSettings();
  const deviceLockEnabled = settings.deviceLockEnabled !== false;
  const devices = await dataStore.getTrustedDevicesAsync();
  const deviceId = resolveEffectiveDeviceId(req, devices, getRequestDeviceId(req));

  // فحص فوري إذا كان الجهاز محظوراً أو ملغى اعتماده
  const deviceRecord = deviceId ? devices.find(d => d.deviceId === deviceId) : null;
  if (deviceLockEnabled && deviceRecord && deviceRecord.status === 'blocked') {
    return { valid: false, revoked: true, deviceStatus: 'blocked', reason: 'DEVICE_BLOCKED', effectiveDeviceId: deviceId };
  }

  if (!token) {
    return { valid: false, revoked: false, deviceStatus: deviceRecord ? deviceRecord.status : null, effectiveDeviceId: deviceId };
  }

  const sessions = await dataStore.getAuthSessionsAsync();
  const nowMs = Date.now();
  const sess = sessions.find(s => s && s.token === token && (!s.expiresAt || new Date(s.expiresAt).getTime() > nowMs));
  if (!sess) {
    if (deviceRecord && deviceRecord.revokedAt && deviceRecord.status !== 'approved') {
      return { valid: false, revoked: true, deviceStatus: deviceRecord.status, reason: 'DEVICE_REVOKED', effectiveDeviceId: deviceId };
    }
    return { valid: false, revoked: false, deviceStatus: deviceRecord ? deviceRecord.status : null, effectiveDeviceId: deviceId };
  }

  if (sess.deviceId && deviceId && sess.deviceId !== deviceId) {
    return { valid: false, revoked: true, deviceStatus: deviceRecord ? deviceRecord.status : 'mismatch', reason: 'DEVICE_MISMATCH', effectiveDeviceId: deviceId };
  }

  if (deviceLockEnabled && sess.deviceId) {
    const dev = devices.find(d => d.deviceId === sess.deviceId);
    if (!dev || dev.status !== 'approved') {
      return { valid: false, revoked: true, deviceStatus: dev ? dev.status : 'revoked', reason: 'DEVICE_REVOKED', effectiveDeviceId: deviceId };
    }
  }

  return {
    valid: true,
    session: sess,
    device: deviceRecord,
    deviceStatus: deviceRecord ? deviceRecord.status : 'approved',
    effectiveDeviceId: deviceId
  };
}

async function authenticatePinLogin({ req, res, pin, deviceId }) {
  const cleanPin = normalizePinDigits(pin);
  if (!cleanPin) {
    return { ok: false, status: 400, code: 'PIN_REQUIRED', error: 'يرجى إدخال رمز الدخول' };
  }

  const settings = await dataStore.getSettingsAsync();
  const users = getConfiguredSecurityUsers(settings);
  const matchedUser = users.find(u => u.active && u.pin.length > 0 && u.pin === cleanPin);
  const ip = getClientIp(req);
  const uaInfo = parseUserAgentSummary(req?.headers?.['user-agent'] || '');

  if (!matchedUser) {
    await dataStore.appendAuditLog({
      actorId: 'unknown',
      actorName: 'محاولة دخول فاشلة',
      actorRole: 'unknown',
      deviceId,
      deviceCode: deviceId ? computeDeviceShortCode(deviceId) : null,
      ip,
      action: 'AUTH_LOGIN_FAILED',
      category: 'security',
      details: { browser: uaInfo.browser, os: uaInfo.os }
    });
    return { ok: false, status: 401, code: 'INVALID_PIN', error: 'رمز PIN غير صحيح! حاول مرة أخرى' };
  }

  const deviceLockEnabled = settings.deviceLockEnabled !== false;
  let devices = await dataStore.getTrustedDevicesAsync(true);
  const effectiveDeviceId = resolveEffectiveDeviceId(req, devices, deviceId);
  const hasAnyApproved = devices.some(d => d.status === 'approved');
  let activeDevice = effectiveDeviceId ? devices.find(d => d.deviceId === effectiveDeviceId) : null;
  let bootstrapped = false;

  if (deviceLockEnabled) {
    if (!effectiveDeviceId) {
      return { ok: false, status: 400, code: 'DEVICE_ID_REQUIRED', error: 'تعذر التعرف على معرّف الجهاز' };
    }

    if (activeDevice && activeDevice.status === 'blocked') {
      await dataStore.appendAuditLog({
        actorId: matchedUser.id,
        actorName: matchedUser.name,
        actorRole: matchedUser.role,
        deviceId: effectiveDeviceId,
        deviceCode: activeDevice.shortCode,
        ip,
        action: 'DEVICE_BLOCKED_ATTEMPT',
        category: 'security',
        details: { browser: uaInfo.browser, os: uaInfo.os }
      });
      return {
        ok: false,
        status: 403,
        code: 'DEVICE_BLOCKED',
        deviceStatus: 'blocked',
        device: { deviceId: effectiveDeviceId, shortCode: activeDevice.shortCode, browser: activeDevice.browser, os: activeDevice.os, ip },
        error: 'تم حظر هذا الجهاز من دخول النظام. راجع المدير العام.'
      };
    }

    if (!hasAnyApproved) {
      if (matchedUser.role !== 'admin') {
        return {
          ok: false,
          status: 403,
          code: 'ADMIN_BOOTSTRAP_REQUIRED',
          deviceStatus: 'pending',
          error: 'يجب تسجيل الدخول بحساب المدير العام أولاً لاعتماد الجهاز الرئيسي الأول'
        };
      }

      const nowIso = new Date().toISOString();
      activeDevice = {
        id: 'dev-' + crypto.createHash('md5').update(effectiveDeviceId).digest('hex').slice(0, 10),
        deviceId: effectiveDeviceId,
        shortCode: computeDeviceShortCode(effectiveDeviceId),
        label: `الجهاز الرئيسي الأول (${uaInfo.browser})`,
        browser: uaInfo.browser,
        os: uaInfo.os,
        userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 300),
        ip,
        status: 'approved',
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        approvedAt: nowIso,
        approvedBy: matchedUser.name,
        lastUserName: matchedUser.name,
        lastRole: matchedUser.role
      };
      devices = [activeDevice, ...devices.filter(d => d.deviceId !== effectiveDeviceId)];
      await dataStore.saveTrustedDevices(devices);
      bootstrapped = true;

      if (settings.telegramBotToken && settings.telegramChatId) {
        telegramService.sendHtmlWithFallback(
          settings.telegramBotToken,
          settings.telegramChatId,
          `🛡️ <b>تم اعتماد الجهاز الرئيسي الأول للنظام</b>\n` +
          `🔑 <b>الرمز:</b> <code>${activeDevice.shortCode}</code>\n` +
          `👤 <b>بواسطة:</b> ${matchedUser.name}\n` +
          `💻 <b>الجهاز:</b> ${uaInfo.summary}\n` +
          `🌐 <b>IP:</b> <code>${ip}</code>\n` +
          `🔒 من الآن فصاعداً سيتم حظر أي جهاز جديد حتى توافق عليه.`
        ).catch(() => {});
      }
    } else if (!activeDevice || activeDevice.status !== 'approved') {
      const reg = await ensureOrCheckDevice({
        req,
        deviceId: effectiveDeviceId,
        attemptUserLabel: matchedUser.name,
        sendAlert: true
      });
      return {
        ok: false,
        status: 403,
        code: 'DEVICE_PENDING',
        deviceStatus: 'pending',
        device: {
          deviceId: reg.device ? reg.device.deviceId : effectiveDeviceId,
          shortCode: reg.device.shortCode,
          browser: reg.device.browser,
          os: reg.device.os,
          ip: reg.device.ip
        },
        error: 'جهاز غير معتمد — بانتظار موافقة المدير'
      };
    } else {
      activeDevice.lastSeenAt = new Date().toISOString();
      activeDevice.ip = ip;
      activeDevice.lastUserName = matchedUser.name;
      activeDevice.lastRole = matchedUser.role;
      await dataStore.saveTrustedDevices(devices.map(d => (d.deviceId === effectiveDeviceId ? activeDevice : d)));
    }
  }

  const token = crypto.randomBytes(32).toString('hex');
  const nowIso = new Date().toISOString();
  const session = {
    token,
    userId: matchedUser.id,
    userName: matchedUser.name,
    role: matchedUser.role,
    hideCosts: matchedUser.role === 'admin' ? false : (settings.hideCostsFromCashier !== false && matchedUser.hideCosts !== false),
    deviceId: effectiveDeviceId || null,
    deviceCode: activeDevice ? activeDevice.shortCode : null,
    ip,
    createdAt: nowIso,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString()
  };

  const prevSessions = await dataStore.getAuthSessionsAsync();
  await dataStore.saveAuthSessions([session, ...prevSessions]);

  await dataStore.appendAuditLog({
    actorId: matchedUser.id,
    actorName: matchedUser.name,
    actorRole: matchedUser.role,
    deviceId: effectiveDeviceId || null,
    deviceCode: activeDevice ? activeDevice.shortCode : null,
    ip,
    action: bootstrapped ? 'DEVICE_BOOTSTRAP_ADMIN' : 'AUTH_LOGIN',
    category: 'security',
    targetId: activeDevice ? activeDevice.shortCode : matchedUser.id,
    targetLabel: matchedUser.name,
    details: { browser: uaInfo.browser, os: uaInfo.os }
  });

  if (res && typeof res.cookie === 'function') {
    const cookieOpts = { httpOnly: true, sameSite: 'lax', maxAge: SESSION_TTL_MS, path: '/' };
    if (effectiveDeviceId) res.cookie('aboramez_dev_id', effectiveDeviceId, { ...cookieOpts, maxAge: 365 * 24 * 3600 * 1000 });
    res.cookie('aboramez_sess', token, cookieOpts);
  }

  return {
    ok: true,
    token,
    bootstrapped,
    user: {
      id: matchedUser.id,
      name: matchedUser.name,
      role: matchedUser.role,
      hideCosts: session.hideCosts
    },
    device: activeDevice ? {
      deviceId: activeDevice.deviceId,
      shortCode: activeDevice.shortCode,
      label: activeDevice.label,
      status: activeDevice.status
    } : null
  };
}

async function revokeDeviceSessions(deviceId) {
  const sessions = await dataStore.getAuthSessionsAsync();
  const next = sessions.filter(s => s.deviceId !== deviceId);
  await dataStore.saveAuthSessions(next);
  return sessions.length - next.length;
}

// Middleware: يرفض أي جهاز غير معتمد أو محظور أو مطرود، ويفرض الجلسة عند تفعيل الأجهزة المعتمدة
async function requireTrustedSession({ adminOnly = false } = {}, req, res, next) {
  try {
    const settings = dataStore.getSettings();
    const deviceLockEnabled = settings.deviceLockEnabled !== false;
    const devices = await dataStore.getTrustedDevicesAsync();
    const hasAnyApproved = devices.some(d => d.status === 'approved');
    const auth = await resolveRequestAuth(req);

    if (auth.revoked) {
      return res.status(403).json({
        success: false,
        code: auth.reason || 'DEVICE_REVOKED',
        deviceStatus: auth.deviceStatus || 'revoked',
        error: 'تم إلغاء اعتماد أو حظر هذا الجهاز من الإدارة. يرجى مراجعة المدير.'
      });
    }

    const reqDeviceId = auth.effectiveDeviceId || resolveEffectiveDeviceId(req, devices, getRequestDeviceId(req));
    if (deviceLockEnabled && reqDeviceId) {
      const dev = devices.find(d => d.deviceId === reqDeviceId);
      if (dev && dev.status !== 'approved') {
        return res.status(403).json({
          success: false,
          code: dev.status === 'blocked' ? 'DEVICE_BLOCKED' : 'DEVICE_PENDING',
          deviceStatus: dev.status,
          error: dev.status === 'blocked' ? 'هذا الجهاز محظور من دخول النظام' : 'جهاز غير معتمد — بانتظار موافقة المدير'
        });
      }
    }

    if (auth.valid) {
      if (adminOnly && auth.session.role !== 'admin') {
        return res.status(403).json({
          success: false,
          code: 'ADMIN_ROLE_REQUIRED',
          error: 'هذه العملية متاحة لحساب المدير العام فقط'
        });
      }
      req.authSession = auth.session;
      req.authDevice = auth.device;
      return next();
    }

    // عند وجود جهاز معتمد واحد على الأقل، أو على مسارات الإدارة الحساسة دائماً: يجب تسجيل الدخول
    const forceAlways = req.path.startsWith('/api/admin/devices') ||
      req.path.startsWith('/api/admin/audit-logs') ||
      req.path.startsWith('/api/admin/users') ||
      req.path.startsWith('/api/admin/sync-monitor');

    if (forceAlways || (deviceLockEnabled && hasAnyApproved)) {
      return res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        error: 'يرجى تسجيل الدخول برمز PIN على جهاز معتمد للمتابعة'
      });
    }

    return next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    return res.status(500).json({ success: false, error: 'خطأ في التحقق من الجلسة' });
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
  normalizePinDigits,
  parseCookies,
  getClientIp,
  parseUserAgentSummary,
  computeDeviceShortCode,
  getRequestDeviceId,
  getCookieDeviceId,
  resolveEffectiveDeviceId,
  getRequestSessionToken,
  getConfiguredSecurityUsers,
  sanitizeSettingsForCaller,
  ensureOrCheckDevice,
  resolveRequestAuth,
  authenticatePinLogin,
  revokeDeviceSessions,
  requireTrustedSession,
  getAuditActor,
  SESSION_TTL_MS
};
