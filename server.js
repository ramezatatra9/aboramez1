const express = require('express');
const compression = require('compression');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const dataStore = require('./dataStore');
const telegramService = require('./telegramService');
const excelParser = require('./excelParser');
const supabaseClient = require('./supabaseClient');
const { supabase } = supabaseClient;
const systemMode = require('./systemMode');
const authSecurity = require('./authSecurity');
let sharp = null;
try { sharp = require('sharp'); } catch (_) {}
const requireAuth = (req, res, next) => authSecurity.requireTrustedSession({ adminOnly: false }, req, res, next);
const requireAdmin = (req, res, next) => authSecurity.requireTrustedSession({ adminOnly: true }, req, res, next);
const { computeDashboardStats } = require('./dashboardStats');
const { getDefaultBrandLogo } = require('./brandLogos');
const {
  generateInvoiceFingerprint,
  generateReceiptFingerprint,
  checkIdempotency,
  resolveIdempotency,
  releaseIdempotency
} = require('./idempotency');

const app = express();
const PORT = process.env.PORT || 3000;

// Ø¥Ø¹Ø¯Ø§Ø¯ Ù…Ø¬Ù„Ø¯ Ø§Ù„Ø±ÙØ¹
const UPLOADS_DIR = process.env.VERCEL ? path.join('/tmp', 'uploads') : path.join(__dirname, 'uploads');
try {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('Could not create UPLOADS_DIR:', e.message);
}

// مجلد خاص غير عام لتخزين صور الشيكات المضغوطة (محمي بتسجيل الدخول)
const PRIVATE_CHECKS_DIR = process.env.VERCEL
  ? path.join('/tmp', 'private-checks')
  : path.join(__dirname, 'data', 'private-checks');
try {
  if (!fs.existsSync(PRIVATE_CHECKS_DIR)) {
    fs.mkdirSync(PRIVATE_CHECKS_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('Could not create PRIVATE_CHECKS_DIR:', e.message);
}

// Ø¥Ø¹Ø¯Ø§Ø¯ Multer Ù„ØªØ®Ø²ÙŠÙ† ØµÙˆØ± Ø§Ù„Ù…Ù†ØªØ¬Ø§Øª
function formatServerDateTime(dateInput) {
  const d = new Date(dateInput || Date.now());
  const day = d.getDate();
  const month = d.getMonth() + 1;
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, '0');
  const period = hours >= 12 ? 'Ù…Ø³Ø§Ø¦Ø§Ù‹' : 'ØµØ¨Ø§Ø­Ø§Ù‹';
  hours = hours % 12 || 12;
  return `${day}-${month}-${year} Ø§Ù„Ø³Ø§Ø¹Ø© ${hours}:${minutes} ${period}`;
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, UPLOADS_DIR);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueName = 'prod-' + Date.now() + '-' + Math.round(Math.random() * 1e6) + ext;
    cb(null, uniqueName);
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB Ù„Ø£Ø¬Ù‡Ø²Ø© Ø§Ù„Ø£Ù†Ø¯Ø±ÙˆÙŠØ¯ ÙˆØ§Ù„ÙƒØ§Ù…ÙŠØ±Ø§Øª Ø¹Ø§Ù„ÙŠØ© Ø§Ù„Ø¯Ù‚Ø©
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp|gif|svg|bmp/;
    const ext = allowed.test(path.extname(file.originalname).toLowerCase());
    const mime = allowed.test(file.mimetype) || file.mimetype.startsWith('image/');
    if (ext || mime) {
      return cb(null, true);
    }
    cb(new Error('Ø§Ù„Ù…Ù„Ù Ø§Ù„Ù…Ø±ÙÙˆØ¹ ÙŠØ¬Ø¨ Ø£Ù† ÙŠÙƒÙˆÙ† ØµÙˆØ±Ø©'));
  }
});

// Ø¥Ø¹Ø¯Ø§Ø¯ Multer Ù„ØªØ®Ø²ÙŠÙ† Ù…Ù„ÙØ§Øª Ø§Ù„Ù€ PDF Ø§Ù„Ù…Ø¤Ù‚ØªØ© ÙÙŠ Ø§Ù„Ø°Ø§ÙƒØ±Ø© Ù„Ù„Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ù…Ø¨Ø§Ø´Ø± Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } // 25MB
});

// Middlewares
app.use(compression({ threshold: 1024 }));
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Ø§Ù„Ù…Ù„ÙØ§Øª Ø§Ù„Ø«Ø§Ø¨ØªØ©
app.use(express.static(path.join(__dirname, 'public'), { index: false, maxAge: '2h', etag: true }));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d', etag: true }));

// â”€â”€â”€ ÙØ­Øµ Ø¬Ø§Ù‡Ø²ÙŠØ© Supabase Ù‚Ø¨Ù„ ÙƒÙ„ Ø¹Ù…Ù„ÙŠØ© ÙƒØªØ§Ø¨Ø© (Read-Only Degraded Mode) â”€â”€â”€

// تهيئة أولية شاملة للاتصال وجلب كافة البيانات من Supabase قبل معالجة الطلبات
app.use(async (req, res, next) => {
  if (
    req.path === '/api/health' ||
    req.path.startsWith('/css') ||
    req.path.startsWith('/js') ||
    req.path.startsWith('/icons') ||
    req.path === '/favicon.ico' ||
    req.path === '/manifest.json'
  ) {
    return next();
  }
  try {
    if (typeof dataStore.isInitialized === 'function' && !dataStore.isInitialized()) {
      await Promise.all([
        systemMode.verifyReadiness({ quiet: true }).catch(() => {}),
        dataStore.ensureInitialized()
      ]);
    }
  } catch (_) {}
  next();
});

const PUBLIC_STORE_DOMAIN = (process.env.STORE_DOMAIN || 'aboramez.ramez.pro').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
const ADMIN_DOMAIN = (process.env.ADMIN_DOMAIN || 'admin-aboramez.ramez.pro').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
const APP_MODE = (process.env.APP_MODE || 'full').toLowerCase(); // 'full' | 'admin_only' | 'store_only'

function getRequestHost(req) {
  const raw = req.headers['x-forwarded-host'] || req.hostname || req.headers.host || '';
  return String(raw).split(',')[0].trim().split(':')[0].toLowerCase();
}

function isAdminHost(req) {
  const host = getRequestHost(req);
  if (!host) return false;
  if (host === ADMIN_DOMAIN) return true;
  return host.startsWith('admin.') || host.startsWith('admin-') || host.includes('-admin.');
}

function isStoreHost(req) {
  const host = getRequestHost(req);
  if (!host || isAdminHost(req)) return false;
  return (
    host === PUBLIC_STORE_DOMAIN ||
    host === `www.${PUBLIC_STORE_DOMAIN}` ||
    host === 'aboramez.store' ||
    host === 'www.aboramez.store'
  );
}

function isStoreOnlyRequest(req) {
  return APP_MODE === 'store_only' || isStoreHost(req);
}

app.use((req, res, next) => {
  if (req.path === '/api/auth/login' && isStoreOnlyRequest(req)) {
    return res.status(403).json({
      success: false,
      error: 'تسجيل دخول الإدارة متاح فقط عبر نطاق لوحة التحكم'
    });
  }
  next();
});

app.use(systemMode.requireWritePermission);

// â”€â”€â”€ endpoints Ù„Ù„ØµØ­Ø© ÙˆØ§Ù„Ø¬Ø§Ù‡Ø²ÙŠØ© â”€â”€â”€
const { getSafeKeyMetadata } = require('./supabaseClient');

async function getServerSettingsWithTelegram(forceCloud = false) {
  const raw = typeof dataStore.getSettingsAsync === 'function'
    ? await dataStore.getSettingsAsync(forceCloud)
    : dataStore.getSettings();
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    ...s,
    telegramBotToken: String(s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    telegramChatId: String(s.telegramChatId || process.env.TELEGRAM_CHAT_ID || '').trim()
  };
}

app.get('/api/health', async (req, res) => {
  if (systemMode.getStatus().mode !== 'read-write') {
    try {
      await systemMode.verifyReadiness({ quiet: true });
    } catch (_) {}
  }
  const meta = typeof getSafeKeyMetadata === 'function' ? getSafeKeyMetadata() : {};
  res.json({
    status: 'ok',
    ...systemMode.getStatus(),
    meta: {
      uptimeSeconds: Math.floor(process.uptime()),
      ...meta
    }
  });
});

app.get('/api/ready', async (req, res) => {
  if (systemMode.getStatus().mode !== 'read-write') {
    try {
      await systemMode.verifyReadiness({ quiet: true });
    } catch (_) {}
  }
  const s = systemMode.getStatus();
  res.status(s.isWriteReady ? 200 : 503).json(s);
});

// ================================================================
// APIs: المصادقة عبر الخادم، الأجهزة المعتمدة، تعدد الموظفين، سجل التدقيق، ومراقبة المزامنة
// ================================================================
app.get('/api/auth/device-status', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  try {
    const rawCandidateId = authSecurity.getRequestDeviceId(req) || (req.query.deviceId ? String(req.query.deviceId).trim() : null);
    const settings = typeof dataStore.getSettingsAsync === 'function'
      ? await dataStore.getSettingsAsync()
      : dataStore.getSettings();
    const safeSettings = authSecurity.sanitizeSettingsForCaller(settings, false);
    const devCheck = rawCandidateId
      ? await authSecurity.ensureOrCheckDevice({
          req,
          deviceId: rawCandidateId,
          sendAlert: req.query.notify === '1',
          resend: req.query.resend === '1'
        })
      : { deviceLockEnabled: safeSettings.deviceLockEnabled, hasAnyApproved: ((await dataStore.getTrustedDevicesAsync(true)) || []).some(d => d.status === 'approved'), device: null, effectiveDeviceId: null };
    const effectiveDeviceId = devCheck.effectiveDeviceId || rawCandidateId;
    const auth = await authSecurity.resolveRequestAuth(req);

    let deviceStatus = 'approved';
    if (safeSettings.deviceLockEnabled) {
      if (devCheck.device) {
        deviceStatus = devCheck.device.status;
      } else if (!devCheck.hasAnyApproved) {
        deviceStatus = 'bootstrap_ready';
      } else {
        deviceStatus = 'pending';
      }
    }

    // تثبيت كوكي معرّف الجهاز المعتمدة لمدة سنة فور اعتماده لضمان استعادته حتى عند مسح localStorage
    if (effectiveDeviceId && deviceStatus === 'approved' && typeof res.cookie === 'function') {
      res.cookie('aboramez_dev_id', effectiveDeviceId, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 365 * 24 * 3600 * 1000,
        path: '/'
      });
    }

    res.json({
      success: true,
      pinLockEnabled: safeSettings.pinLockEnabled,
      deviceLockEnabled: safeSettings.deviceLockEnabled,
      hideCostsFromCashier: safeSettings.hideCostsFromCashier,
      pinLengths: safeSettings.pinLengths,
      userHints: safeSettings.securityUserHints,
      hasAnyApprovedDevice: Boolean(devCheck.hasAnyApproved),
      canonicalDeviceId: effectiveDeviceId || null,
      deviceStatus,
      device: devCheck.device ? {
        deviceId: devCheck.device.deviceId,
        shortCode: devCheck.device.shortCode,
        label: devCheck.device.label,
        browser: devCheck.device.browser,
        os: devCheck.device.os,
        ip: devCheck.device.ip,
        status: devCheck.device.status
      } : (effectiveDeviceId ? {
        deviceId: effectiveDeviceId,
        shortCode: authSecurity.computeDeviceShortCode(effectiveDeviceId),
        ...authSecurity.parseUserAgentSummary(req.headers['user-agent']),
        ip: authSecurity.getClientIp(req),
        status: deviceStatus
      } : null),
      sessionValid: Boolean(auth.valid),
      revoked: Boolean(auth.revoked),
      telegramAlertSent: Boolean(devCheck.telegramAlertSent),
      telegramAlertError: devCheck.telegramAlertError || null,
      currentUser: auth.valid ? {
        id: auth.session.userId,
        name: auth.session.userName,
        role: auth.session.role,
        hideCosts: auth.session.hideCosts
      } : null
    });
  } catch (err) {
    console.error('device-status error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const pin = req.body && req.body.pin;
    const deviceId = (req.body && req.body.deviceId) || authSecurity.getRequestDeviceId(req);
    const result = await authSecurity.authenticatePinLogin({ req, res, pin, deviceId });
    if (!result.ok) {
      return res.status(result.status || 401).json({
        success: false,
        code: result.code,
        deviceStatus: result.deviceStatus || null,
        device: result.device || null,
        error: result.error
      });
    }
    res.json({
      success: true,
      token: result.token,
      bootstrapped: Boolean(result.bootstrapped),
      user: result.user,
      device: result.device
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const token = authSecurity.getRequestSessionToken(req);
    if (token) {
      const sessions = await dataStore.getAuthSessionsAsync();
      await dataStore.saveAuthSessions(sessions.filter(s => s.token !== token));
    }
    res.clearCookie('aboramez_sess', { path: '/' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/auth/device-telegram-action', async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  try {
    const { deviceId, action, token } = req.query;
    if (!deviceId || !token || !['approve', 'block'].includes(action)) {
      return res.status(400).send('<html lang="ar" dir="rtl"><body style="font-family:sans-serif;text-align:center;padding:3rem;"><h2>❌ رابط غير صالح</h2></body></html>');
    }
    const devices = await dataStore.getTrustedDevicesAsync(true);
    const dev = devices.find(d => d.deviceId === String(deviceId));
    if (!dev || !dev.telegramToken || dev.telegramToken !== String(token)) {
      return res.status(403).send('<html lang="ar" dir="rtl"><body style="font-family:sans-serif;text-align:center;padding:3rem;"><h2>⚠️ انتهت صلاحية الرابط أو تم استخدامه مسبقاً</h2></body></html>');
    }
    if (dev.telegramTokenExpiresAt && new Date(dev.telegramTokenExpiresAt).getTime() < Date.now()) {
      return res.status(410).send('<html lang="ar" dir="rtl"><body style="font-family:sans-serif;text-align:center;padding:3rem;"><h2>⏱️ انتهت صلاحية رابط الموافقة، افتح لوحة الإعدادات للمراجعة</h2></body></html>');
    }

    const nowIso = new Date().toISOString();
    if (action === 'approve') {
      dev.status = 'approved';
      dev.approvedAt = nowIso;
      dev.approvedBy = 'تيليجرام (المدير)';
      dev.revokedAt = null;
      dev.revokedBy = null;
    } else {
      dev.status = 'blocked';
      dev.blockedAt = nowIso;
      dev.blockedBy = 'تيليجرام (المدير)';
      await authSecurity.revokeDeviceSessions(dev.deviceId);
    }
    dev.telegramToken = null;
    dev.telegramTokenExpiresAt = null;
    await dataStore.saveTrustedDevices(devices.map(d => (d.deviceId === dev.deviceId ? dev : d)));

    await dataStore.appendAuditLog({
      actorId: 'telegram-admin',
      actorName: 'المدير (عبر تيليجرام)',
      actorRole: 'admin',
      deviceId: dev.deviceId,
      deviceCode: dev.shortCode,
      ip: authSecurity.getClientIp(req),
      action: action === 'approve' ? 'DEVICE_APPROVED' : 'DEVICE_BLOCKED',
      category: 'security',
      targetId: dev.deviceId,
      targetLabel: dev.shortCode,
      details: { via: 'telegram_link', browser: dev.browser, os: dev.os }
    });

    const msg = action === 'approve'
      ? `✅ تم اعتماد الجهاز <strong>${dev.shortCode}</strong> (${dev.browser} / ${dev.os}) بنجاح!`
      : `⛔ تم حظر الجهاز <strong>${dev.shortCode}</strong> وطرد أي جلسة له بنجاح!`;
    return res.send(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>حالة الجهاز</title></head><body style="font-family:sans-serif;text-align:center;padding:3rem;background:#f8fafc;color:#0f172a;"><div style="max-width:480px;margin:0 auto;background:#fff;padding:2rem;border-radius:16px;border:1px solid #cbd5e1;"><h2>${msg}</h2><p style="margin-top:1rem;color:#64748b;">يمكنك إغلاق هذه الصفحة الآن.</p></div></body></html>`);
  } catch (err) {
    return res.status(500).send(`<html><body>Error: ${err.message}</body></html>`);
  }
});

app.get('/api/admin/devices', requireAdmin, async (req, res) => {
  try {
    const devices = await dataStore.getTrustedDevicesAsync(req.query.force === '1');
    const sessions = await dataStore.getAuthSessionsAsync();
    const currentDeviceId = authSecurity.getRequestDeviceId(req);
    const activeSet = new Set(sessions.map(s => s.deviceId).filter(Boolean));
    const settings = dataStore.getSettings();
    res.json({
      success: true,
      deviceLockEnabled: settings.deviceLockEnabled !== false,
      currentDeviceId,
      devices: devices.map(d => ({
        id: d.id,
        deviceId: d.deviceId,
        shortCode: d.shortCode,
        label: d.label,
        browser: d.browser,
        os: d.os,
        ip: d.ip,
        status: d.status,
        hasActiveSession: activeSet.has(d.deviceId),
        isCurrentDevice: d.deviceId === currentDeviceId,
        firstSeenAt: d.firstSeenAt,
        lastSeenAt: d.lastSeenAt,
        approvedAt: d.approvedAt,
        approvedBy: d.approvedBy,
        blockedAt: d.blockedAt,
        blockedBy: d.blockedBy,
        revokedAt: d.revokedAt,
        lastUserName: d.lastUserName,
        lastAttemptUser: d.lastAttemptUser
      }))
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/approve', requireAdmin, async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const devices = await dataStore.getTrustedDevicesAsync();
    const idx = devices.findIndex(d => d.deviceId === targetId || d.id === targetId);
    if (idx === -1) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });

    const actor = authSecurity.getAuditActor(req);
    const nowIso = new Date().toISOString();
    const updated = {
      ...devices[idx],
      status: 'approved',
      approvedAt: nowIso,
      approvedBy: actor.actorName,
      revokedAt: null,
      revokedBy: null,
      label: req.body?.label ? String(req.body.label).trim() : devices[idx].label,
      telegramToken: null,
      telegramTokenExpiresAt: null
    };
    const next = devices.map((d, i) => (i === idx ? updated : d));
    await dataStore.saveTrustedDevices(next);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_APPROVED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { browser: updated.browser, os: updated.os, ip: updated.ip }
    });
    res.json({ success: true, device: updated, message: `تم اعتماد الجهاز ${updated.shortCode} بنجاح` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/revoke', requireAdmin, async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = authSecurity.getRequestDeviceId(req);
    if (currentDeviceId && targetId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك طرد جهازك الحالي الذي تستخدمه الآن' });
    }
    const devices = await dataStore.getTrustedDevicesAsync();
    const idx = devices.findIndex(d => d.deviceId === targetId || d.id === targetId);
    if (idx === -1) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });

    const actor = authSecurity.getAuditActor(req);
    const updated = {
      ...devices[idx],
      status: 'pending',
      revokedAt: new Date().toISOString(),
      revokedBy: actor.actorName
    };
    await dataStore.saveTrustedDevices(devices.map((d, i) => (i === idx ? updated : d)));
    const killed = await authSecurity.revokeDeviceSessions(updated.deviceId);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_REVOKED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { sessionsTerminated: killed, ip: updated.ip }
    });
    res.json({ success: true, device: updated, sessionsTerminated: killed, message: `تم طرد الجهاز ${updated.shortCode} وإلغاء جلساته فوراً` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/block', requireAdmin, async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = authSecurity.getRequestDeviceId(req);
    if (currentDeviceId && targetId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك حظر جهازك الحالي' });
    }
    const devices = await dataStore.getTrustedDevicesAsync();
    const idx = devices.findIndex(d => d.deviceId === targetId || d.id === targetId);
    if (idx === -1) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });

    const actor = authSecurity.getAuditActor(req);
    const updated = {
      ...devices[idx],
      status: 'blocked',
      blockedAt: new Date().toISOString(),
      blockedBy: actor.actorName,
      telegramToken: null,
      telegramTokenExpiresAt: null
    };
    await dataStore.saveTrustedDevices(devices.map((d, i) => (i === idx ? updated : d)));
    const killed = await authSecurity.revokeDeviceSessions(updated.deviceId);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_BLOCKED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { sessionsTerminated: killed, ip: updated.ip }
    });
    res.json({ success: true, device: updated, sessionsTerminated: killed, message: `تم حظر الجهاز ${updated.shortCode} وإيقافه نهائياً` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/kick-others', requireAdmin, async (req, res) => {
  try {
    const currentDeviceId = authSecurity.getRequestDeviceId(req);
    const currentToken = authSecurity.getRequestSessionToken(req);
    const sessions = await dataStore.getAuthSessionsAsync();
    const kept = sessions.filter(s => (currentToken && s.token === currentToken) || (currentDeviceId && s.deviceId === currentDeviceId));
    const killedCount = sessions.length - kept.length;
    await dataStore.saveAuthSessions(kept);

    const actor = authSecurity.getAuditActor(req);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'DEVICES_KICK_OTHERS',
      category: 'security',
      details: { sessionsTerminated: killedCount }
    });
    res.json({ success: true, sessionsTerminated: killedCount, message: `تم إنهاء ${killedCount} جلسة على الأجهزة الأخرى` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/admin/devices/:deviceId', requireAdmin, async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = authSecurity.getRequestDeviceId(req);
    const devices = await dataStore.getTrustedDevicesAsync();
    const target = devices.find(d => d.deviceId === targetId || d.id === targetId);
    if (!target) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });
    if (currentDeviceId && target.deviceId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك حذف جهازك الحالي' });
    }
    await dataStore.saveTrustedDevices(devices.filter(d => d.deviceId !== target.deviceId));
    await authSecurity.revokeDeviceSessions(target.deviceId);
    const actor = authSecurity.getAuditActor(req);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_DELETED',
      category: 'security',
      targetId: target.deviceId,
      targetLabel: target.shortCode
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const settings = await dataStore.getSettingsAsync();
    res.json({
      success: true,
      users: authSecurity.getConfiguredSecurityUsers(settings),
      pinLockEnabled: settings.pinLockEnabled !== false,
      deviceLockEnabled: settings.deviceLockEnabled !== false,
      hideCostsFromCashier: settings.hideCostsFromCashier !== false
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const { users, pinLockEnabled, deviceLockEnabled, hideCostsFromCashier } = req.body || {};
    if (!Array.isArray(users) || users.length === 0) {
      return res.status(400).json({ success: false, error: 'يرجى تحديد مستخدم واحد على الأقل' });
    }
    const seenPins = new Set();
    const normalized = [];
    for (let i = 0; i < users.length; i++) {
      const u = users[i];
      const name = String(u.name || '').trim();
      const pin = authSecurity.normalizePinDigits(u.pin);
      const role = ['admin', 'cashier', 'inventory'].includes(u.role) ? u.role : 'cashier';
      const active = u.active !== false;
      if (!name) return res.status(400).json({ success: false, error: `يرجى كتابة اسم الموظف في السطر ${i + 1}` });
      if (!/^\d{4,6}$/.test(pin)) {
        return res.status(400).json({ success: false, error: `رمز PIN للموظف "${name}" يجب أن يتكون من 4 إلى 6 أرقام` });
      }
      if (seenPins.has(pin)) {
        return res.status(400).json({ success: false, error: `الرمز (${pin}) مكرر — يجب أن يكون لكل موظف رمز PIN مختلف` });
      }
      seenPins.add(pin);
      normalized.push({
        id: String(u.id || `u-${role}-${Date.now()}-${i}`),
        name,
        pin,
        role,
        active,
        hideCosts: role === 'admin' ? false : (u.hideCosts !== false),
        createdAt: u.createdAt || new Date().toISOString()
      });
    }

    if (!normalized.some(u => u.role === 'admin' && u.active)) {
      return res.status(400).json({ success: false, error: 'يجب وجود حساب مدير عام (admin) نشط واحد على الأقل' });
    }

    const updated = await dataStore.saveSettings({
      securityUsers: normalized,
      pinLockEnabled: pinLockEnabled !== undefined ? Boolean(pinLockEnabled) : true,
      deviceLockEnabled: deviceLockEnabled !== undefined ? Boolean(deviceLockEnabled) : true,
      hideCostsFromCashier: hideCostsFromCashier !== undefined ? Boolean(hideCostsFromCashier) : true
    });

    const actor = authSecurity.getAuditActor(req);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'USERS_UPDATE',
      category: 'security',
      details: { usersCount: normalized.length, activeCount: normalized.filter(u => u.active).length, deviceLockEnabled: updated.deviceLockEnabled }
    });

    res.json({ success: true, users: normalized, pinLockEnabled: updated.pinLockEnabled, deviceLockEnabled: updated.deviceLockEnabled, hideCostsFromCashier: updated.hideCostsFromCashier });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/audit-logs', requireAdmin, async (req, res) => {
  try {
    const logs = await dataStore.getAuditLogsAsync(req.query.force === '1');
    const cat = String(req.query.category || '').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(500, Math.max(10, parseInt(req.query.limit) || 150));

    let filtered = logs;
    if (cat && cat !== 'all') {
      filtered = filtered.filter(l => String(l.category || '').toLowerCase() === cat);
    }
    if (q) {
      filtered = filtered.filter(l =>
        String(l.actorName || '').toLowerCase().includes(q) ||
        String(l.action || '').toLowerCase().includes(q) ||
        String(l.targetLabel || '').toLowerCase().includes(q) ||
        String(l.deviceCode || '').toLowerCase().includes(q) ||
        JSON.stringify(l.details || {}).toLowerCase().includes(q)
      );
    }
    res.json({ success: true, total: filtered.length, logs: filtered.slice(0, limit) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/sync-monitor', requireAdmin, async (req, res) => {
  try {
    if (req.query.force === '1' && typeof dataStore.refreshFromCloud === 'function') {
      await dataStore.refreshFromCloud();
    }
    res.json({ success: true, ...dataStore.getSyncMonitorSummary() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø§Ù„Ù…Ù†ØªØ¬Ø§Øª (Products)
// -------------------------------------------------------------

// Ù†Ù‚Ø·Ø© ÙˆØµÙˆÙ„ Ø¹Ø§Ù…Ø© Ù„Ù…ØªØ¬Ø± Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† (Public Store API) - Ø¨ÙŠØ§Ù†Ø§Øª Ø¢Ù…Ù†Ø© 100% Ø¨Ø­Ø¬Ø¨ ÙƒØ§Ù…Ù„ Ù„Ø£Ø³Ø¹Ø§Ø± Ø§Ù„ØªÙƒÙ„ÙØ© ÙˆØ§Ù„Ù…ÙˆØ±Ø¯ÙŠÙ†

// ================================================================
// Ù†Ù‚Ø·Ø© ÙˆØµÙˆÙ„ Ù…ØªØ¬Ø± Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† Ø§Ù„Ø¹Ø§Ù… (Public Store API - Almnar Style)
// Ø¨ÙŠØ§Ù†Ø§Øª Ø¢Ù…Ù†Ø© 100% Ø¨Ø­Ø¬Ø¨ ÙƒØ§Ù…Ù„ Ù„Ø£Ø³Ø¹Ø§Ø± Ø§Ù„ØªÙƒÙ„ÙØ© ÙˆØ§Ù„Ù…ÙˆØ±Ø¯ÙŠÙ† + Ø¯Ø¹Ù… Ø§Ù„Ø£Ù‚Ø³Ø§Ù… ÙˆØ§Ù„Ù…Ø§Ø±ÙƒØ§Øª ÙˆØ§Ù„Ø¹Ø±ÙˆØ¶
// ================================================================
const PERMANENT_COMPANY_LOGO = '/images/company-logo.png';
const IGNORED_AUTO_BRANDS = new Set(['', 'عام', 'أخرى', 'غير محدد', 'other', 'general', 'unknown', 'بدون ماركة']);

function normalizeTaxonomyKey(val) {
  return String(val || '').trim().toLowerCase();
}

function resolveStoreCategories(rawCategories, productsForDiscovery) {
  const configured = Array.isArray(rawCategories) ? rawCategories : [];
  const hiddenKeys = new Set();
  const knownKeys = new Set();

  const activeConfigured = configured
    .filter(c => {
      if (!c) return false;
      if (c.isVisible === false) {
        [c.name, c.storeName, c.originalName].forEach(k => {
          const nk = normalizeTaxonomyKey(k);
          if (nk) hiddenKeys.add(nk);
        });
        return false;
      }
      return true;
    })
    .map(c => {
      const displayName = String(c.storeName || c.name || '').trim();
      [c.name, c.storeName, c.originalName, displayName].forEach(k => {
        const nk = normalizeTaxonomyKey(k);
        if (nk) knownKeys.add(nk);
      });
      return {
        id: c.id,
        name: displayName,
        originalName: c.name || displayName,
        storeName: displayName,
        image: c.image || '',
        sortOrder: parseInt(c.sortOrder) || 99,
        customProductIds: Array.isArray(c.customProductIds) ? c.customProductIds.map(String) : []
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const autoMap = new Map();
  (productsForDiscovery || []).forEach(p => {
    const rawCat = String((p && p.category) || '').trim();
    if (!rawCat) return;
    const nk = normalizeTaxonomyKey(rawCat);
    if (!nk || hiddenKeys.has(nk) || knownKeys.has(nk)) return;
    if (!autoMap.has(nk)) {
      const fallbackImg = (p && (p.thumb || p.image)) || '';
      autoMap.set(nk, { name: rawCat, count: 0, image: fallbackImg });
    }
    const entry = autoMap.get(nk);
    entry.count += 1;
    if (!entry.image && (p.thumb || p.image)) entry.image = p.thumb || p.image;
  });

  const autoCategories = Array.from(autoMap.values())
    .sort((a, b) => b.count - a.count)
    .map((entry, idx) => ({
      id: 'auto_cat_' + idx + '_' + encodeURIComponent(entry.name),
      name: entry.name,
      originalName: entry.name,
      storeName: entry.name,
      image: entry.image || '',
      sortOrder: 100 + idx,
      customProductIds: [],
      isAuto: true,
      productCount: entry.count
    }));

  return [...activeConfigured, ...autoCategories];
}

function resolveStoreBrands(rawBrands, productsForDiscovery) {
  const configured = Array.isArray(rawBrands) ? rawBrands : [];
  const hiddenKeys = new Set();
  const knownKeys = new Set();
  const counts = new Map();

  (productsForDiscovery || []).forEach(p => {
    const rawBrand = String((p && p.brand) || '').trim();
    const nk = normalizeTaxonomyKey(rawBrand);
    if (!nk || IGNORED_AUTO_BRANDS.has(nk)) return;
    if (!counts.has(nk)) counts.set(nk, { name: rawBrand, count: 0 });
    counts.get(nk).count += 1;
  });

  const activeConfigured = configured
    .filter(b => {
      if (!b) return false;
      if (b.isVisible === false) {
        const nk = normalizeTaxonomyKey(b.name);
        if (nk) hiddenKeys.add(nk);
        return false;
      }
      return true;
    })
    .map((b, idx) => {
      const nk = normalizeTaxonomyKey(b.name);
      if (nk) knownKeys.add(nk);
      const defaultLogo = getDefaultBrandLogo(b.name);
      const customLogo = String(b.logo || '').trim();
      return {
        ...b,
        logo: customLogo || defaultLogo,
        defaultLogo,
        sortOrder: parseInt(b.sortOrder) || (idx + 1),
        productCount: (counts.get(nk) && counts.get(nk).count) || 0
      };
    })
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

  const autoBrands = Array.from(counts.entries())
    .filter(([nk]) => !hiddenKeys.has(nk) && !knownKeys.has(nk))
    .sort((a, b) => b[1].count - a[1].count)
    .map(([_, entry], idx) => {
      const defaultLogo = getDefaultBrandLogo(entry.name);
      return {
        id: 'auto_brand_' + idx + '_' + encodeURIComponent(entry.name),
        name: entry.name,
        logo: defaultLogo,
        defaultLogo,
        isVisible: true,
        sortOrder: 100 + idx,
        isAuto: true,
        productCount: entry.count
      };
    });

  return [...activeConfigured, ...autoBrands];
}

app.get('/api/public/store-data', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  try {
    const [products, storeConfig, settings] = await Promise.all([
      typeof dataStore.getProductsAsync === 'function' ? dataStore.getProductsAsync() : Promise.resolve(dataStore.getProducts() || []),
      typeof dataStore.getStoreConfigAsync === 'function' ? dataStore.getStoreConfigAsync() : Promise.resolve(dataStore.getStoreConfig() || {}),
      typeof dataStore.getSettingsAsync === 'function' ? dataStore.getSettingsAsync() : Promise.resolve(dataStore.getSettings() || {})
    ]);
    const manualShowSet = new Set((storeConfig.manuallyShownOutOfStock || []).map(String));
    const customNames = storeConfig.customProductNames || {};
    const customCategories = storeConfig.customProductCategories || {};

    // 1. الأقسام المخصصة أولاً لتحديد الربط الدقيق للأصناف
    const configuredCategories = (storeConfig.categories || [])
      .filter(c => c && c.isVisible !== false)
      .map(c => ({
        id: c.id,
        name: c.storeName || c.name,
        originalName: c.name,
        storeName: c.storeName || c.name,
        image: c.image || '',
        sortOrder: parseInt(c.sortOrder) || 99,
        customProductIds: Array.isArray(c.customProductIds) ? c.customProductIds.map(String) : []
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const activeOffers = (storeConfig.offers || [])
      .filter(o => o && o.isVisible !== false)
      .sort((a, b) => (parseInt(a.sortOrder) || 0) - (parseInt(b.sortOrder) || 0));

    // 2. فلترة الأصناف: المتوفر بالمستودع + ما حددته الإدارة يدوياً
    const publicProducts = products
      .filter(p => {
        if (!p || !p.name) return false;
        if (p.isSuspended) return false;
        const stock = parseInt(p.stock) || 0;
        const isManual = manualShowSet.has(String(p.id));
        if (stock <= 0 && !isManual) {
          return false;
        }
        return true;
      })
      .map(p => {
        const stock = parseInt(p.stock) || 0;
        const isManual = manualShowSet.has(String(p.id)) && stock <= 0;
        const displayName = customNames[String(p.id)] || p.name;
        const sellPrice = Math.round(parseFloat(p.sellPrice) || 0);

        let prodStoreCategory = null;
        const pIdStr = String(p.id);
        if (customCategories[pIdStr]) {
          prodStoreCategory = customCategories[pIdStr];
        } else {
          for (const c of configuredCategories) {
            if (Array.isArray(c.customProductIds) && c.customProductIds.includes(pIdStr)) {
              prodStoreCategory = c.name;
              break;
            }
          }
        }
        if (!prodStoreCategory) {
          const matched = configuredCategories.find(c => c.originalName === p.category || c.name === p.category || c.id === p.category);
          prodStoreCategory = matched ? matched.name : (p.category || 'عام');
        }

        const primaryImage = p.image || (Array.isArray(p.images) && p.images[0]) || '';
        return {
          id: p.id,
          name: displayName,
          originalName: p.name,
          brand: p.brand || 'عام',
          code: p.code || '',
          category: prodStoreCategory,
          sellPrice: sellPrice,
          oldPrice: p.oldPrice || p.originalPrice || p.compareAtPrice || undefined,
          warranty: p.warranty || '',
          image: primaryImage,
          thumb: p.thumb || dataStore.deriveProductThumbUrl(primaryImage),
          images: Array.isArray(p.images) && p.images.length > 0 ? p.images : (primaryImage ? [primaryImage] : []),
          description: p.description || '',
          stock: stock,
          isAvailable: stock > 0,
          isManualShow: isManual
        };
      });

    // دمج الأقسام والماركات المخصصة مع المستخرجة تلقائياً من الأصناف المعروضة
    const activeCategories = resolveStoreCategories(storeConfig.categories, publicProducts);
    const activeBrands = resolveStoreBrands(storeConfig.brands, publicProducts);

    const featuredConfig = {
      enabled: true,
      mode: 'auto',
      eyebrow: 'مختارات المعرض',
      title: 'أجهزة مميزة مختارة لك',
      subtitle: 'أصناف مختارة من معرضنا جاهزة للطلب والتوصيل السريع',
      productIds: [],
      ...(storeConfig.featuredConfig || {})
    };

    const activeDeliveryZones = (Array.isArray(storeConfig.deliveryZones) ? storeConfig.deliveryZones : [])
      .filter(z => z && z.enabled !== false && String(z.name || '').trim())
      .map((z, i) => ({
        id: String(z.id || ('zone_' + i)),
        name: String(z.name || '').trim(),
        price: Math.max(0, Math.round(parseFloat(z.price) || 0)),
        cities: Array.isArray(z.cities)
          ? z.cities.map(c => String(c || '').trim()).filter(Boolean)
          : String(z.cities || '').split(/[,،\n]+/).map(c => c.trim()).filter(Boolean),
        sortOrder: parseInt(z.sortOrder) || (i + 1)
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder);

    // 3. حساب الأكثر طلباً من سجل الطلبات غير الملغاة (بدون كشف أي بيانات خاصة بالعملاء)
    const popularityMap = new Map();
    const publicIdSet = new Set(publicProducts.map(p => String(p.id)));
    const codeToPublicId = new Map();
    publicProducts.forEach(p => {
      if (p.code) codeToPublicId.set(String(p.code).trim().toLowerCase(), String(p.id));
    });
    const allOrders = (typeof dataStore.getOrders === 'function' ? dataStore.getOrders() : []) || [];
    allOrders.forEach(order => {
      if (!order || order.status === 'cancelled') return;
      (Array.isArray(order.items) ? order.items : []).forEach(it => {
        if (!it) return;
        let pid = it.id !== undefined ? String(it.id) : '';
        if (!publicIdSet.has(pid) && it.code) {
          pid = codeToPublicId.get(String(it.code).trim().toLowerCase()) || '';
        }
        if (!pid || !publicIdSet.has(pid)) return;
        const qty = Math.max(1, parseInt(it.qty) || 1);
        popularityMap.set(pid, (popularityMap.get(pid) || 0) + qty);
      });
    });
    const popularProductIds = Array.from(popularityMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([id]) => id);

    const activeBundles = (Array.isArray(storeConfig.bundles) ? storeConfig.bundles : [])
      .filter(b => b && b.enabled !== false && Array.isArray(b.productIds) && b.productIds.length > 0);

    const activeReviews = (Array.isArray(storeConfig.customerReviews) ? storeConfig.customerReviews : [])
      .filter(r => r && r.author && r.text && (parseFloat(r.rating) || 0) >= 1);

    const activeFaqItems = (Array.isArray(storeConfig.faqItems) ? storeConfig.faqItems : [])
      .filter(f => f && String(f.q || '').trim() && String(f.a || '').trim() && f.enabled !== false)
      .map(f => ({ q: String(f.q).trim(), a: String(f.a).trim() }));

    res.json({
      success: true,
      products: publicProducts,
      popularProductIds,
      categories: activeCategories,
      brands: activeBrands,
      offers: activeOffers,
      bundles: activeBundles,
      faqItems: activeFaqItems,
      customerReviews: activeReviews,
      deliveryZones: activeDeliveryZones,
      featuredConfig,
      popupOffer: storeConfig.popupOffer || { enabled: false },
      storeSettings: storeConfig.storeSettings || {},
      company: {
        name: (storeConfig.storeSettings && storeConfig.storeSettings.companyName) || settings.companyName || 'معرض أبو رامز للأجهزة الكهربائية',
        phone: (storeConfig.storeSettings && storeConfig.storeSettings.phone) || settings.companyPhone || '',
        whatsapp: (storeConfig.storeSettings && storeConfig.storeSettings.whatsapp) || settings.companyPhone || '',
        address: (storeConfig.storeSettings && storeConfig.storeSettings.address) || settings.companyAddress || '',
        currency: (storeConfig.storeSettings && storeConfig.storeSettings.currency) || settings.currency || 'شيكل',
        logo: (storeConfig.storeSettings && storeConfig.storeSettings.companyLogo) || settings.companyLogo || PERMANENT_COMPANY_LOGO
      }
    });
  } catch (err) {
    console.error('Error in /api/public/store-data:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ================================================================
// Ø¥Ø±Ø³Ø§Ù„ ÙˆØªØ£ÙƒÙŠØ¯ Ø·Ù„Ø¨ Ø´Ø±Ø§Ø¡ Ø¥Ù„ÙƒØªØ±ÙˆÙ†ÙŠ Ø¬Ø¯ÙŠØ¯ Ù…Ù† Ù…ØªØ¬Ø± Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†
// Ù…Ø¹ Ø¥Ø´Ø¹Ø§Ø± ÙÙˆØ±ÙŠ Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… ÙˆØ­ÙØ¸ Ø§Ù„Ø·Ù„Ø¨ ÙÙŠ Ø§Ù„Ù†Ø¸Ø§Ù…
// ================================================================

// ================================================================
// Ù†Ù‚Ø·Ø© Ø§Ø³ØªÙ„Ø§Ù… Ø§Ù„Ø·Ù„Ø¨Ø§Øª Ø§Ù„Ø¯Ø§Ø®Ù„ÙŠØ© Ø§Ù„Ù…Ø¨Ø§Ø´Ø±Ø© Ø¨ÙŠÙ† Ø³ÙŠØ±ÙØ± Ø§Ù„Ù…ØªØ¬Ø± ÙˆØ³ÙŠØ±ÙØ± Ø§Ù„Ø£Ø¯Ù…Ù†
// ================================================================
app.post('/api/internal/orders/receive', (req, res) => {
  try {
    const order = req.body && req.body.order;
    if (!order || !order.id) {
      return res.status(400).json({ success: false, error: 'Ø¨ÙŠØ§Ù†Ø§Øª Ø§Ù„Ø·Ù„Ø¨ ØºÙŠØ± ØµØ§Ù„Ø­Ø©' });
    }
    const orders = dataStore.getOrders();
    const existingIdx = orders.findIndex(o => String(o.id) === String(order.id));
    if (existingIdx !== -1) {
      orders[existingIdx] = { ...orders[existingIdx], ...order };
    } else {
      orders.unshift(order);
    }
    dataStore.receiveExternalOrder(order);
    console.log(`ðŸ“¡ [Admin/Store Sync] ØªÙ… Ø§Ø³ØªÙ„Ø§Ù… ÙˆØ­ÙØ¸ Ø§Ù„Ø·Ù„Ø¨ #${order.id} Ø¨Ù†Ø¬Ø§Ø­ Ù…Ù† Ø§Ù„Ø³ÙŠØ±ÙØ± Ø§Ù„Ø´Ù‚ÙŠÙ‚`);
    res.json({ success: true, message: 'ØªÙ… Ø§Ø³ØªÙ„Ø§Ù… Ø§Ù„Ø·Ù„Ø¨ Ø¨Ù†Ø¬Ø§Ø­' });
  } catch (err) {
    console.error('Error receiving internal order:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/public/orders', async (req, res) => {
  try {
    const { customer, items } = req.body;
    if (!customer || !customer.name || !customer.name.trim()) {
      return res.status(400).json({ success: false, error: 'ÙŠØ±Ø¬Ù‰ Ø¥Ø¯Ø®Ø§Ù„ Ø§Ù„Ø§Ø³Ù… Ø§Ù„ÙƒØ±ÙŠÙ….' });
    }
    if (!customer.phone || !customer.phone.trim()) {
      return res.status(400).json({ success: false, error: 'ÙŠØ±Ø¬Ù‰ Ø¥Ø¯Ø®Ø§Ù„ Ø±Ù‚Ù… Ø§Ù„Ù‡Ø§ØªÙ Ù„Ù„ØªÙˆØ§ØµÙ„.' });
    }
    if (!customer.address || !customer.address.trim()) {
      return res.status(400).json({ success: false, error: 'ÙŠØ±Ø¬Ù‰ Ø¥Ø¯Ø®Ø§Ù„ Ø§Ù„Ø¹Ù†ÙˆØ§Ù† Ø¨Ø§Ù„ØªÙØµÙŠÙ„ Ù„ØªØ³Ù„ÙŠÙ… Ø§Ù„Ø·Ù„Ø¨.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'Ø³Ù„Ø© Ø§Ù„Ù…Ø´ØªØ±ÙŠØ§Øª ÙØ§Ø±ØºØ©!' });
    }

    // Ø­ÙØ¸ Ø§Ù„Ø·Ù„Ø¨ ÙÙŠ Ø§Ù„Ù†Ø¸Ø§Ù…
    const storeConfig = typeof dataStore.getStoreConfigAsync === 'function'
      ? await dataStore.getStoreConfigAsync()
      : dataStore.getStoreConfig();
    const configuredZones = Array.isArray(storeConfig?.deliveryZones) ? storeConfig.deliveryZones : [];
    const reqZoneId = String(customer.deliveryZoneId || '').trim();
    const matchedZone = reqZoneId
      ? configuredZones.find(z => z && z.enabled !== false && String(z.id) === reqZoneId)
      : null;
    const rawFreeThreshold = storeConfig?.storeSettings?.freeDeliveryThreshold;
    const freeDeliveryThreshold = (rawFreeThreshold === '' || rawFreeThreshold === null || rawFreeThreshold === undefined)
      ? 2000
      : Math.max(0, Math.round(parseFloat(rawFreeThreshold) || 0));
    const itemsSubtotal = items.reduce((sum, it) => {
      const p = Math.max(0, parseFloat(it && (it.price ?? it.sellPrice)) || 0);
      const q = Math.max(1, parseInt(it && it.qty) || 1);
      return sum + (p * q);
    }, 0);
    const qualifiedForFreeDelivery = freeDeliveryThreshold > 0 && itemsSubtotal >= freeDeliveryThreshold;
    const deliveryFee = (matchedZone && !qualifiedForFreeDelivery)
      ? Math.max(0, Math.round(parseFloat(matchedZone.price) || 0))
      : 0;
    const deliveryZoneName = matchedZone ? String(matchedZone.name || '').trim() : '';
    const deliveryCity = String(customer.deliveryCity || '').trim();

    const newOrder = await dataStore.createOrder({
      customer: {
        ...customer,
        deliveryZoneId: matchedZone ? String(matchedZone.id) : '',
        deliveryZoneName,
        deliveryCity
      },
      items,
      deliveryFee,
      deliveryZoneId: matchedZone ? String(matchedZone.id) : '',
      deliveryZoneName,
      deliveryCity
    });

    // Ø¥Ø±Ø³Ø§Ù„ Ø¥Ø´Ø¹Ø§Ø± ÙÙˆØ±ÙŠ Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
    const settings = (typeof dataStore.getSettingsAsync === 'function' ? await dataStore.getSettingsAsync() : dataStore.getSettings()) || {};
    const telegramBotToken = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const telegramChatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
    let telegramResult = { ok: false, error: 'ØºÙŠØ± Ù…Ù‡ÙŠØ£' };
    if (telegramBotToken && telegramChatId) {
      try {
        telegramResult = await telegramService.sendStoreOrderNotification(newOrder, { ...settings, telegramBotToken, telegramChatId });
        try {
          await dataStore.updateOrderTelegramStatus(newOrder.id, telegramResult.ok, telegramResult.error);
        } catch (dbErr) {
          console.warn('Order saved, failed persisting telegram status:', dbErr.message);
        }
      } catch (telErr) {
        console.error('Telegram notification on store order error:', telErr.message);
        try {
          await dataStore.updateOrderTelegramStatus(newOrder.id, false, telErr.message);
        } catch (dbErr) {
          console.warn('Order saved, failed persisting telegram failure:', dbErr.message);
        }
      }
    }

    res.json({
      success: true,
      orderId: newOrder.id,
      subtotal: newOrder.subtotal,
      deliveryFee: newOrder.deliveryFee || 0,
      deliveryZoneName: newOrder.deliveryZoneName || '',
      deliveryCity: newOrder.deliveryCity || '',
      totalAmount: newOrder.totalAmount,
      createdAt: newOrder.createdAt,
      message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø·Ù„Ø¨Ùƒ Ø¨Ù†Ø¬Ø§Ø­! Ø±Ù‚Ù… Ø·Ù„Ø¨Ùƒ Ù‡Ùˆ: #' + newOrder.id + '. Ø³ÙŠØªÙ… Ø§Ù„ØªÙˆØ§ØµÙ„ Ù…Ø¹Ùƒ Ù‡Ø§ØªÙÙŠØ§Ù‹ Ù„ØªØ£ÙƒÙŠØ¯ Ù…ÙˆØ¹Ø¯ Ø§Ù„ØªÙˆØµÙŠÙ„.'
    });
  } catch (err) {
    console.error('Error creating store order:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ================================================================
// طلبات "نبّهني عند التوفر" للمنتجات المنتهية من المخزون (Restock Alerts)
// ================================================================
app.post('/api/public/restock-alerts', async (req, res) => {
  try {
    const body = req.body || {};
    const productId = String(body.productId || '').trim();
    const rawPhone = String(body.phone || '').trim();
    const digitsOnly = rawPhone.replace(/[^\d]/g, '');
    if (!productId) {
      return res.status(400).json({ success: false, error: 'يرجى تحديد المنتج المطلوب.' });
    }
    if (!rawPhone || digitsOnly.length < 7) {
      return res.status(400).json({ success: false, error: 'يرجى إدخال رقم هاتف أو واتساب صحيح.' });
    }

    const products = typeof dataStore.getProductsAsync === 'function'
      ? await dataStore.getProductsAsync()
      : (dataStore.getProducts() || []);
    const matchedProd = products.find(p =>
      String(p.id) === productId ||
      String(p.code || '').toLowerCase() === productId.toLowerCase()
    );

    const productName = String(body.productName || matchedProd?.name || '').trim();
    const productCode = String(body.productCode || matchedProd?.code || '').trim();
    const productBrand = String(body.productBrand || matchedProd?.brand || '').trim();

    if (!productName) {
      return res.status(400).json({ success: false, error: 'تعذر العثور على اسم المنتج المطلوب.' });
    }

    const { alert, duplicate } = await dataStore.createRestockAlert({
      productId: matchedProd ? String(matchedProd.id) : productId,
      productName,
      productCode,
      productBrand,
      name: String(body.name || '').trim().slice(0, 120),
      phone: rawPhone.slice(0, 32),
      notes: String(body.notes || '').trim().slice(0, 400)
    });

    if (!duplicate) {
      const settings = (typeof dataStore.getSettingsAsync === 'function'
        ? await dataStore.getSettingsAsync()
        : dataStore.getSettings()) || {};
      const telegramBotToken = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
      const telegramChatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
      if (telegramBotToken && telegramChatId && typeof telegramService.sendRestockAlertNotification === 'function') {
        telegramService.sendRestockAlertNotification(alert, { ...settings, telegramBotToken, telegramChatId })
          .catch(err => console.warn('Telegram restock alert failed:', err.message));
      }
    }

    res.json({
      success: true,
      duplicate,
      alertId: alert.id,
      message: duplicate
        ? 'رقمك مسجل مسبقاً لتنبيه توفر هذا الجهاز، وسنتواصل معك فور وصوله.'
        : 'تم تسجيل رقمك بنجاح! سنبلغك فور توفر الجهاز في المعرض.'
    });
  } catch (err) {
    console.error('Error creating restock alert:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/restock-alerts', requireAuth, async (req, res) => {
  try {
    const alerts = await dataStore.getRestockAlertsAsync();
    const products = typeof dataStore.getProductsAsync === 'function'
      ? await dataStore.getProductsAsync()
      : (dataStore.getProducts() || []);

    const prodById = new Map();
    const prodByCode = new Map();
    products.forEach(p => {
      if (!p) return;
      prodById.set(String(p.id), p);
      if (p.code) prodByCode.set(String(p.code).trim().toLowerCase(), p);
    });

    const groupsMap = new Map();
    const enriched = alerts.map(a => {
      const matched = prodById.get(String(a.productId || ''))
        || (a.productCode ? prodByCode.get(String(a.productCode).trim().toLowerCase()) : null);
      const currentStock = matched ? (parseInt(matched.stock) || 0) : 0;
      const item = {
        ...a,
        currentStock,
        sellPrice: matched ? (parseFloat(matched.sellPrice) || 0) : 0,
        productImage: matched ? (matched.thumb || matched.image || '') : '',
        isBackInStock: currentStock > 0
      };
      const key = String(matched ? matched.id : (a.productId || a.productName || 'unknown'));
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          key,
          productId: matched ? String(matched.id) : String(a.productId || ''),
          productName: (matched && matched.name) || a.productName || 'منتج غير محدد',
          productCode: (matched && matched.code) || a.productCode || '',
          productBrand: (matched && matched.brand) || a.productBrand || '',
          productImage: item.productImage,
          sellPrice: item.sellPrice,
          currentStock,
          isBackInStock: currentStock > 0,
          pendingCount: 0,
          notifiedCount: 0,
          totalCount: 0,
          alerts: []
        });
      }
      const g = groupsMap.get(key);
      g.alerts.push(item);
      g.totalCount += 1;
      if (item.status === 'notified') g.notifiedCount += 1;
      else if (item.status !== 'cancelled') g.pendingCount += 1;
      return item;
    });

    const grouped = Array.from(groupsMap.values()).sort((a, b) => {
      // Back-in-stock with pending requests first!
      const aHot = (a.isBackInStock && a.pendingCount > 0) ? 1 : 0;
      const bHot = (b.isBackInStock && b.pendingCount > 0) ? 1 : 0;
      if (bHot !== aHot) return bHot - aHot;
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
      return b.totalCount - a.totalCount;
    });

    const pendingTotal = enriched.filter(a => a.status !== 'notified' && a.status !== 'cancelled').length;
    const readyToNotifyCount = grouped.filter(g => g.isBackInStock && g.pendingCount > 0).length;

    res.json({ success: true, alerts: enriched, grouped, pendingTotal, readyToNotifyCount });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/restock-alerts/:id/status', requireAuth, async (req, res) => {
  try {
    const updated = await dataStore.updateRestockAlertStatus(req.params.id, req.body?.status || 'notified');
    if (!updated) return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    res.json({ success: true, alert: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/restock-alerts/mark-product-notified', requireAuth, async (req, res) => {
  try {
    const productId = String(req.body?.productId || '').trim();
    const alertIds = Array.isArray(req.body?.alertIds) ? req.body.alertIds.map(String) : [];
    const alerts = await dataStore.getRestockAlertsAsync();
    const targets = alerts.filter(a => {
      if (a.status === 'notified' || a.status === 'cancelled') return false;
      if (alertIds.length > 0) return alertIds.includes(String(a.id));
      return productId && String(a.productId || '') === productId;
    });
    const updated = [];
    for (const t of targets) {
      const u = await dataStore.updateRestockAlertStatus(t.id, 'notified');
      if (u) updated.push(u);
    }
    res.json({ success: true, updatedCount: updated.length, updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ================================================================
// Ù„ÙˆØ­Ø© ØªØ­ÙƒÙ… Ø¥Ø¯Ø§Ø±Ø© Ø§Ù„Ù…ØªØ¬Ø± Ø§Ù„Ø¥Ù„ÙƒØªØ±ÙˆÙ†ÙŠ (Admin Store Management APIs)
// ================================================================

// 1. جلب إعدادات وتخصيص المتجر الكاملة
app.get(['/api/admin/store-config', '/api/store-config'], async (req, res) => {
  try {
    const config = typeof dataStore.getStoreConfigAsync === 'function'
      ? await dataStore.getStoreConfigAsync()
      : dataStore.getStoreConfig();
    const orders = typeof dataStore.getOrdersAsync === 'function'
      ? await dataStore.getOrdersAsync()
      : dataStore.getOrders();
    const pendingOrdersCount = orders.filter(o => o.status === 'pending').length;
    const enrichedBrands = (Array.isArray(config?.brands) ? config.brands : []).map((b, idx) => {
      const defaultLogo = getDefaultBrandLogo(b.name);
      return {
        ...b,
        defaultLogo,
        logo: String(b.logo || '').trim(),
        sortOrder: parseInt(b.sortOrder) || (idx + 1)
      };
    }).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    res.json({
      success: true,
      config: { ...config, brands: enrichedBrands },
      stats: {
        totalOrders: orders.length,
        pendingOrders: pendingOrdersCount,
        approvedOrders: orders.filter(o => o.status === 'approved').length
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 1.1 جلب أقسام المتجر النشطة
app.get(['/api/categories', '/api/public/categories'], async (req, res) => {
  try {
    const [config, products] = await Promise.all([
      typeof dataStore.getStoreConfigAsync === 'function' ? dataStore.getStoreConfigAsync() : Promise.resolve(dataStore.getStoreConfig()),
      typeof dataStore.getProductsAsync === 'function' ? dataStore.getProductsAsync() : Promise.resolve(dataStore.getProducts() || [])
    ]);
    const visibleProducts = (products || []).filter(p => p && p.name && !p.isSuspended);
    const categories = resolveStoreCategories(config.categories, visibleProducts);
    res.json({ success: true, categories });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// مزامنة وجلب الأقسام والماركات الفعلية من الأصناف إلى إعدادات المتجر بنقرة واحدة
app.post('/api/admin/store/sync-taxonomy', async (req, res) => {
  try {
    const target = (req.body && req.body.target) || 'all'; // 'categories' | 'brands' | 'all'
    const [currentConfig, products] = await Promise.all([
      typeof dataStore.getStoreConfigAsync === 'function' ? dataStore.getStoreConfigAsync() : Promise.resolve(dataStore.getStoreConfig()),
      typeof dataStore.getProductsAsync === 'function' ? dataStore.getProductsAsync() : Promise.resolve(dataStore.getProducts() || [])
    ]);
    const activeProds = (products || []).filter(p => p && p.name && !p.isSuspended);
    const nextCats = Array.isArray(currentConfig.categories) ? [...currentConfig.categories] : [];
    const nextBrands = Array.isArray(currentConfig.brands) ? [...currentConfig.brands] : [];
    let addedCategories = 0;
    let addedBrands = 0;

    if (target === 'all' || target === 'categories') {
      const existingCatKeys = new Set();
      nextCats.forEach(c => {
        [c.name, c.storeName, c.originalName].forEach(k => {
          const nk = normalizeTaxonomyKey(k);
          if (nk) existingCatKeys.add(nk);
        });
      });
      const discovered = resolveStoreCategories([], activeProds);
      discovered.forEach(dc => {
        const nk = normalizeTaxonomyKey(dc.name);
        if (!nk || existingCatKeys.has(nk)) return;
        existingCatKeys.add(nk);
        nextCats.push({
          id: 'cat_' + Date.now() + '_' + addedCategories,
          name: dc.name,
          storeName: dc.name,
          image: dc.image || '',
          isVisible: true,
          sortOrder: nextCats.length + 1,
          customProductIds: []
        });
        addedCategories++;
      });
    }

    if (target === 'all' || target === 'brands') {
      const existingBrandKeys = new Set();
      nextBrands.forEach(b => {
        const nk = normalizeTaxonomyKey(b.name);
        if (nk) existingBrandKeys.add(nk);
      });
      const discovered = resolveStoreBrands([], activeProds);
      discovered.forEach(db => {
        const nk = normalizeTaxonomyKey(db.name);
        if (!nk || existingBrandKeys.has(nk)) return;
        existingBrandKeys.add(nk);
        nextBrands.push({
          id: 'brand_' + Date.now() + '_' + addedBrands,
          name: db.name,
          logo: getDefaultBrandLogo(db.name) || '',
          isVisible: true,
          sortOrder: nextBrands.length + 1
        });
        addedBrands++;
      });
    }

    const updated = await dataStore.saveStoreConfig({
      categories: nextCats,
      brands: nextBrands
    });
    res.json({
      success: true,
      config: updated,
      addedCategories,
      addedBrands,
      message: `تمت المزامنة: +${addedCategories} قسم، +${addedBrands} ماركة`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 2. ØªØ­Ø¯ÙŠØ« ÙˆØªØ®ØµÙŠØµ Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª Ø§Ù„Ù…ØªØ¬Ø± Ø§Ù„ÙƒØ§Ù…Ù„Ø©
app.post(['/api/admin/store-config', '/api/store-config'], async (req, res) => {
  try {
    const updated = await dataStore.saveStoreConfig(req.body);
    res.json({ success: true, config: updated, message: 'ØªÙ… Ø­ÙØ¸ Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª Ø§Ù„Ù…ØªØ¬Ø± Ø¨Ù†Ø¬Ø§Ø­.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ­Ø¯ÙŠØ« Ø§Ù„Ø¨ÙŠØ§Ù†Ø§Øª Ù…Ù† Supabase ÙŠØ¯ÙˆÙŠØ§Ù‹ (Ù„Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„ØªØ¹Ø¯ÙŠÙ„Ø§Øª Ø¨ÙŠÙ† Ø§Ù„Ø³ÙŠØ±ÙØ±Ø§Øª)
app.get('/api/refresh-from-cloud', async (req, res) => {
  try {
    const result = await dataStore.refreshFromCloud();
    res.json({ success: true, message: 'ØªÙ… ØªØ­Ø¯ÙŠØ« Ø§Ù„Ø¨ÙŠØ§Ù†Ø§Øª Ù…Ù† Supabase Ø¨Ù†Ø¬Ø§Ø­', result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Ø¬Ù„Ø¨ Ø¬Ù…ÙŠØ¹ Ø§Ù„Ø·Ù„Ø¨Ø§Øª Ø§Ù„Ø¥Ù„ÙƒØªØ±ÙˆÙ†ÙŠØ©
app.get('/api/admin/orders', async (req, res) => {
  try {
    let orders = dataStore.getOrders();
    // Ø¥Ø°Ø§ ÙƒØ§Ù†Øª Ø§Ù„Ù‚Ø§Ø¦Ù…Ø© ÙØ§Ø±ØºØ© Ø¹Ù„Ù‰ Ø³ÙŠØ±ÙØ± Ø§Ù„Ø£Ø¯Ù…Ù†ØŒ Ø­Ø§ÙˆÙ„ Ø§Ù„Ø³Ø­Ø¨ Ø§Ù„ÙÙˆØ±ÙŠ Ù…Ù† Supabase
    if (orders.length === 0 && supabase) {
      try {
        const { data: ordRow } = await Promise.race([supabase.from('settings').select('data').eq('id', 'orders').maybeSingle(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 3500))]);
        if (ordRow && Array.isArray(ordRow.data) && ordRow.data.length > 0) {
          ordRow.data.forEach(o => dataStore.receiveExternalOrder(o));
          orders = dataStore.getOrders();
        }
      } catch (_) {}
    }
    res.json({ success: true, orders: orders });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Ø§Ø¹ØªÙ…Ø§Ø¯ Ø·Ù„Ø¨ Ø¥Ù„ÙƒØªØ±ÙˆÙ†ÙŠ ÙˆØ®ØµÙ… Ø§Ù„Ù…Ø®Ø²ÙˆÙ†
app.post('/api/admin/orders/:id/approve', requireAuth, async (req, res) => {
  try {
    const orderId = req.params.id;
    const actor = authSecurity.getAuditActor(req, req.body.approvedBy || 'Admin');
    const approvedBy = req.body.approvedBy || actor.actorName;
    const result = await dataStore.approveOrder(orderId, approvedBy);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'ORDER_APPROVE',
      category: 'orders',
      targetId: orderId,
      targetLabel: result.order?.customer?.name || orderId,
      details: { updatedProductsCount: result.updatedProductsCount }
    });
    res.json({
      success: true,
      order: result.order,
      message: 'ØªÙ… Ø§Ø¹ØªÙ…Ø§Ø¯ Ø§Ù„Ø·Ù„Ø¨ Ø¨Ù†Ø¬Ø§Ø­ ÙˆØ®ØµÙ… ÙƒÙ…ÙŠØ§ØªÙ‡ Ù…Ù† Ø§Ù„Ù…Ø®Ø²ÙˆÙ† (' + result.updatedProductsCount + ' ØµÙ†Ù).'
    });
  } catch (err) {
    console.error('Error approving order:', err);
    res.status(400).json({ success: false, error: err.message });
  }
});

// 5. Ø¥Ù„ØºØ§Ø¡ Ø·Ù„Ø¨ Ø¥Ù„ÙƒØªØ±ÙˆÙ†ÙŠ
app.post('/api/admin/orders/:id/cancel', requireAuth, async (req, res) => {
  try {
    const orderId = req.params.id;
    const reason = req.body.reason || 'Cancelled by admin';
    const result = await dataStore.cancelOrder(orderId, reason);
    const actor = authSecurity.getAuditActor(req);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'ORDER_CANCEL',
      category: 'orders',
      targetId: orderId,
      targetLabel: result.order?.customer?.name || orderId,
      details: { reason }
    });
    res.json({ success: true, order: result.order, message: 'ØªÙ… Ø¥Ù„ØºØ§Ø¡ Ø§Ù„Ø·Ù„Ø¨.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 6. ØªØ¹Ø¯ÙŠÙ„ Ø§Ù„Ø§Ø³Ù… Ø§Ù„Ù…Ø®ØµØµ Ù„ØµÙ†Ù Ù„Ù„Ø¸Ù‡ÙˆØ± ÙÙŠ Ø§Ù„Ù…ØªØ¬Ø±

// ØªØ¹Ø¯ÙŠÙ„ Ø§Ù„Ù‚Ø³Ù… Ø§Ù„Ù…Ø®ØµØµ Ù„ØµÙ†Ù ÙÙŠ Ù…ØªØ¬Ø± Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† Ù…Ø¹ Ù…Ù†Ø¹ Ø§Ù„ØªÙƒØ±Ø§Ø±
app.post('/api/admin/store/custom-category', requireAdmin, async (req, res) => {
  try {
    const { productId, category } = req.body;
    if (!productId) return res.status(400).json({ success: false, error: 'Ù…Ø¹Ø±Ù Ø§Ù„ØµÙ†Ù Ù…Ø·Ù„ÙˆØ¨' });
    const config = await dataStore.updateCustomProductCategory(productId, category);
    res.json({ success: true, customProductCategories: config.customProductCategories });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/store/custom-name', requireAdmin, async (req, res) => {
  try {
    const { productId, customName } = req.body;
    if (!productId) return res.status(400).json({ success: false, error: 'Ù…Ø¹Ø±Ù Ø§Ù„ØµÙ†Ù Ù…Ø·Ù„ÙˆØ¨' });
    const config = await dataStore.updateCustomProductName(productId, customName);
    res.json({ success: true, customProductNames: config.customProductNames });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 7. ØªÙØ¹ÙŠÙ„/ØªØ¹Ø·ÙŠÙ„ Ø¥Ø¸Ù‡Ø§Ø± ØµÙ†Ù ØºÙŠØ± Ù…ØªÙˆÙØ± Ø¨Ø§Ù„Ù…Ø®Ø²ÙˆÙ† ÙŠØ¯ÙˆÙŠØ§Ù‹
app.post('/api/admin/store/toggle-manual-show', requireAdmin, async (req, res) => {
  try {
    const { productId, forceShow } = req.body;
    if (!productId) return res.status(400).json({ success: false, error: 'Ù…Ø¹Ø±Ù Ø§Ù„ØµÙ†Ù Ù…Ø·Ù„ÙˆØ¨' });
    const config = await dataStore.toggleManualOutOfStock(productId, Boolean(forceShow));
    res.json({ success: true, manuallyShownOutOfStock: config.manuallyShownOutOfStock });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});


// جلب جميع المنتجات النشطة واستبعاد الأصناف الملغية والمجمدة (مع دعم Pagination والاستعلام المباشر وتخفيف الوصف الطويل)
app.get('/api/products', async (req, res) => {
  try {
    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    const full = req.query.full === '1';

    if (hasPaging && typeof dataStore.queryProductsPaginated === 'function') {
      const result = await dataStore.queryProductsPaginated({
        page: req.query.page || 1,
        limit: req.query.limit || 50,
        search: req.query.search || req.query.q || '',
        category: req.query.category || '',
        brand: req.query.brand || '',
        inStock: req.query.inStock === '1' || req.query.inStock === 'true',
        full,
        direct: req.query.direct === '1'
      });
      return res.json({ success: true, products: result.items, pagination: result.pagination });
    }

    const allProducts = typeof dataStore.getProductsAsync === 'function'
      ? await dataStore.getProductsAsync()
      : dataStore.getProducts();
    const slimFn = typeof dataStore.slimProductForList === 'function'
      ? (p => dataStore.slimProductForList(p, { full }))
      : (p => p);
    const products = allProducts
      .filter(p => !p.isSuspended && !(p.name && (p.name.includes('ملغي') || p.name.includes('مجمد'))))
      .map(slimFn);
    res.json({ success: true, products, total: products.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// تنظيف وحذف جميع الأصناف المجمدة والملغية من قاعدة البيانات والسيرفر
app.post(['/api/admin/purge-suspended', '/api/products/purge-suspended'], requireAdmin, async (req, res) => {
  try {
    const result = await dataStore.purgeSuspendedProducts();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø¶Ø§ÙØ© Ø£Ùˆ ØªØ¹Ø¯ÙŠÙ„ Ù…Ù†ØªØ¬
app.post('/api/products', requireAuth, async (req, res) => {
  try {
    const { id, code, barcode, name, brand, brandAr, mainCategory, category, costPrice, sellPrice, stock, image, thumb, images, description } = req.body;
    if (!name || name.trim() === '') {
      return res.status(400).json({ success: false, error: 'Ø§Ø³Ù… Ø§Ù„Ù…Ù†ØªØ¬ Ù…Ø·Ù„ÙˆØ¨' });
    }

    const prevProd = id ? dataStore.getProductById(id) : null;
    const nextSell = parseFloat(sellPrice) || 0;
    const nextCost = parseFloat(costPrice) || 0;

    const saved = await dataStore.saveProduct({
      id,
      code,
      barcode: barcode ? String(barcode).trim() : undefined,
      name: name.trim(),
      brand: (brand && brand.trim()) || 'Ø£Ø®Ø±Ù‰',
      brandAr: (brandAr && brandAr.trim()) || (brand && brand.trim()) || 'Ø£Ø®Ø±Ù‰ / Ø¹Ø§Ù…',
      mainCategory: mainCategory || 'Ø£Ø¬Ù‡Ø²Ø© ÙƒÙ‡Ø±Ø¨Ø§Ø¦ÙŠØ© ÙƒØ¨ÙŠØ±Ø©',
      category: category || 'Ø¹Ø§Ù…',
      costPrice: nextCost,
      sellPrice: nextSell,
      stock: parseInt(stock) || 0,
      image,
      thumb,
      images,
      description
    });

    const actor = authSecurity.getAuditActor(req);
    const priceChanged = prevProd && (Number(prevProd.sellPrice) !== nextSell || Number(prevProd.costPrice) !== nextCost);
    await dataStore.appendAuditLog({
      ...actor,
      action: priceChanged ? 'PRODUCT_PRICE_CHANGE' : 'PRODUCT_SAVE',
      category: 'products',
      targetId: saved.id,
      targetLabel: saved.name,
      details: prevProd
        ? { code: saved.code, prevSell: prevProd.sellPrice, newSell: nextSell, prevCost: prevProd.costPrice, newCost: nextCost, newStock: saved.stock }
        : { code: saved.code, sellPrice: nextSell, stock: saved.stock, created: true }
    });

    const prevStockNum = prevProd ? (parseInt(prevProd.stock) || 0) : 0;
    const nextStockNum = parseInt(saved.stock) || 0;
    let restockPendingCount = 0;
    if (nextStockNum > 0 && nextStockNum > prevStockNum) {
      try {
        const allAlerts = await dataStore.getRestockAlertsAsync();
        const matchingPending = allAlerts.filter(a =>
          a && a.status !== 'notified' && a.status !== 'cancelled' && (
            String(a.productId || '') === String(saved.id) ||
            (saved.code && a.productCode && String(a.productCode).trim().toLowerCase() === String(saved.code).trim().toLowerCase())
          )
        );
        restockPendingCount = matchingPending.length;
        if (restockPendingCount > 0 && prevStockNum <= 0) {
          const settings = (typeof dataStore.getSettingsAsync === 'function' ? await dataStore.getSettingsAsync() : dataStore.getSettings()) || {};
          const telegramBotToken = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
          const telegramChatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
          if (telegramBotToken && telegramChatId && typeof telegramService.sendMessage === 'function') {
            const msg = `🔔 <b>تنبيه عودة منتج للتوفر!</b>\n📦 <b>${saved.name}</b>\n📊 الكمية الجديدة: <b>${nextStockNum}</b>\n👥 يوجد <b>${restockPendingCount}</b> زبائن بانتظار التبليغ عبر واتساب.\n\nافتح لوحة الأدمن ← إدارة المتجر ← تنبيهات التوفر لإبلاغ الجميع بضغطة زر.`;
            telegramService.sendMessage(telegramBotToken, telegramChatId, msg).catch(() => {});
          }
        }
      } catch (rstErr) {
        console.warn('Restock check failed:', rstErr.message);
      }
    }

    res.json({ success: true, product: saved, restockPendingCount });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ¹ÙŠÙŠÙ† Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù„ØµÙ†Ù Ù…Ø¹ ÙØ­Øµ ÙˆÙ…Ù†Ø¹ Ø§Ù„ØªÙƒØ±Ø§Ø±
app.post('/api/products/:id/barcode', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { barcode } = req.body;
    const cleanBarcode = (barcode || '').trim();

    if (!cleanBarcode) {
      return res.status(400).json({ success: false, error: 'Ø±Ù…Ø² Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù…Ø·Ù„ÙˆØ¨' });
    }

    const products = dataStore.getProducts();
    // ÙØ­Øµ Ù‡Ù„ Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù…Ø³ØªØ®Ø¯Ù… Ù„ØµÙ†Ù Ø¢Ø®Ø±ØŸ
    const duplicate = products.find(p => 
      p.barcode && 
      p.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase() && 
      p.id !== id
    );

    if (duplicate) {
      return res.status(409).json({
        success: false,
        error: 'duplicate',
        message: 'ØªÙ… ØªØ¹Ø±ÙŠÙ Ù‡Ø°Ø§ Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù…Ø³Ø¨Ù‚Ø§Ù‹ Ù„ØµÙ†Ù Ø¢Ø®Ø±',
        existingProduct: {
          id: duplicate.id,
          code: duplicate.code || 'Ø¨Ø¯ÙˆÙ† ÙƒÙˆØ¯',
          name: duplicate.name || 'Ø¨Ø¯ÙˆÙ† Ø§Ø³Ù…',
          brand: duplicate.brand || 'Ø¹Ø§Ù…',
          category: duplicate.category || 'Ø¹Ø§Ù…',
          barcode: duplicate.barcode
        }
      });
    }

    // Ø§Ù„ØµÙ†Ù Ø§Ù„Ù…Ø³ØªÙ‡Ø¯Ù
    const target = products.find(p => p.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„ØµÙ†Ù Ø§Ù„Ù…Ø³ØªÙ‡Ø¯Ù ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }

    // ØªØ­Ø¯ÙŠØ« Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯
    const updatedTarget = {
      ...target,
      barcode: cleanBarcode,
      updatedAt: new Date().toISOString()
    };

    const saved = await dataStore.saveProduct(updatedTarget);
    res.json({ 
      success: true, 
      product: saved,
      message: `ØªÙ… Ø±Ø¨Ø· Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ (${cleanBarcode}) Ø¨Ø§Ù„ØµÙ†Ù Ø¨Ù†Ø¬Ø§Ø­`
    });
  } catch (err) {
    console.error('Barcode assignment error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø§Ù„Ø¨Ø­Ø« Ø¹Ù† Ù…Ù†ØªØ¬ Ø¨ÙˆØ§Ø³Ø·Ø© Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯
app.get('/api/barcodes/lookup', (req, res) => {
  try {
    const rawBarcode = req.query.barcode || req.query.code || '';
    const cleanBarcode = String(rawBarcode).trim();

    if (!cleanBarcode) {
      return res.status(400).json({ success: false, error: 'Ø±Ù…Ø² Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù…Ø·Ù„ÙˆØ¨' });
    }

    const products = dataStore.getProducts();
    const matched = products.find(p => 
      p.barcode && String(p.barcode).trim().toLowerCase() === cleanBarcode.toLowerCase()
    );

    if (matched) {
      return res.json({
        success: true,
        registered: true,
        product: {
          id: matched.id,
          code: matched.code || 'Ø¨Ø¯ÙˆÙ† ÙƒÙˆØ¯',
          name: matched.name || 'Ø¨Ø¯ÙˆÙ† Ø§Ø³Ù…',
          brand: matched.brand || 'Ø¹Ø§Ù…',
          brandAr: matched.brandAr || 'Ø¹Ø§Ù…',
          category: matched.category || 'Ø¹Ø§Ù…',
          costPrice: matched.costPrice || 0,
          sellPrice: matched.sellPrice || 0,
          stock: matched.stock !== undefined ? matched.stock : 0,
          image: matched.image || '',
          barcode: String(matched.barcode).trim()
        }
      });
    }

    res.json({
      success: true,
      registered: false,
      barcode: cleanBarcode,
      message: 'Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ ØºÙŠØ± Ù…Ø³Ø¬Ù„ Ù…Ø³Ø¨Ù‚Ø§Ù‹'
    });
  } catch (err) {
    console.error('Barcode lookup error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø§Ù„Ø¨Ø­Ø« Ø§Ù„Ø³Ø±ÙŠØ¹ ÙÙŠ Ø§Ù„Ù…Ù†ØªØ¬Ø§Øª Ø¨Ø§Ù„Ø§Ø³Ù… Ø£Ùˆ Ø±Ù‚Ù… Ø§Ù„ØµÙ†Ù Ù„Ø±Ø¨Ø· Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯
app.get('/api/products/search', (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const limit = Math.min(50, parseInt(req.query.limit) || 20);
    const products = dataStore.getProducts();

    if (!q) {
      return res.json({ success: true, count: 0, products: [] });
    }

    const matches = products.filter(p => {
      const name = (p.name || '').toLowerCase();
      const code = (p.code || '').toLowerCase();
      const brand = (p.brand || '').toLowerCase();
      const barcode = (p.barcode || '').toLowerCase();
      return name.includes(q) || code.includes(q) || brand.includes(q) || barcode.includes(q);
    }).slice(0, limit);

    res.json({
      success: true,
      count: matches.length,
      products: matches.map(p => ({
        id: p.id,
        code: p.code || 'PRD',
        name: p.name,
        brand: p.brand || 'عام',
        category: p.category || 'عام',
        sellPrice: p.sellPrice || 0,
        stock: p.stock !== undefined ? p.stock : 0,
        image: p.image || '',
        barcode: p.barcode ? String(p.barcode).trim() : ''
      }))
    });
  } catch (err) {
    console.error('Product search error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// جلب تفاصيل منتج واحد بالكامل (بما في ذلك الوصف الكامل والصور)
app.get('/api/products/:id', async (req, res) => {
  try {
    const product = typeof dataStore.getProductByIdAsync === 'function'
      ? await dataStore.getProductByIdAsync(req.params.id)
      : dataStore.getProductById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, error: 'المنتج غير موجود' });
    }
    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ù„Ø¨ Ø¨Ø§Ø±ÙƒÙˆØ¯Ø§Øª Ù…Ù†ØªØ¬ Ù…Ø­Ø¯Ø¯
app.get('/api/products/:id/barcodes', (req, res) => {
  try {
    const { id } = req.params;
    const products = dataStore.getProducts();
    const product = products.find(p => p.id === id);

    if (!product) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„Ù…Ù†ØªØ¬ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }

    const barcodes = product.barcode ? [String(product.barcode).trim()] : [];
    res.json({
      success: true,
      productId: product.id,
      productName: product.name,
      barcodes
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø¹Ø§Ø¯Ø© ØªØ¹ÙŠÙŠÙ† Ø£Ùˆ Ù†Ù‚Ù„ Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù…Ù† ØµÙ†Ù Ø¥Ù„Ù‰ ØµÙ†Ù Ø¢Ø®Ø± Ø¨ØµÙ„Ø§Ø­ÙŠØ© Ø¥Ø¯Ø§Ø±ÙŠØ© ØµØ±ÙŠØ­Ø©
app.post('/api/barcodes/reassign', requireAuth, async (req, res) => {
  try {
    const { barcode, targetProductId, note } = req.body;
    const cleanBarcode = String(barcode || '').trim();

    if (!cleanBarcode || !targetProductId) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ ÙˆÙ…Ø¹Ø±Ù Ø§Ù„ØµÙ†Ù Ø§Ù„Ù…Ø³ØªÙ‡Ø¯Ù Ù…Ø·Ù„ÙˆØ¨Ø§Ù†' });
    }

    const products = dataStore.getProducts();
    const targetProduct = products.find(p => p.id === targetProductId);
    if (!targetProduct) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„ØµÙ†Ù Ø§Ù„Ù…Ø³ØªÙ‡Ø¯Ù ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }

    // Ø§Ù„Ø¨Ø­Ø« Ø¹Ù† Ø§Ù„ØµÙ†Ù Ø§Ù„Ù…Ø±ØªØ¨Ø· Ø­Ø§Ù„ÙŠØ§Ù‹ Ø¨Ù‡Ø°Ø§ Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ Ø¥Ù† ÙˆØ¬Ø¯
    const currentOwner = products.find(p => 
      p.barcode && String(p.barcode).trim().toLowerCase() === cleanBarcode.toLowerCase()
    );

    let previousOwnerInfo = null;
    if (currentOwner && currentOwner.id !== targetProductId) {
      previousOwnerInfo = {
        id: currentOwner.id,
        name: currentOwner.name,
        code: currentOwner.code
      };
      const clearedOwner = {
        ...currentOwner,
        barcode: '',
        updatedAt: new Date().toISOString()
      };
      await dataStore.saveProduct(clearedOwner);
    }

    // Ø±Ø¨Ø· Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ Ø¨Ø§Ù„ØµÙ†Ù Ø§Ù„Ù…Ø³ØªÙ‡Ø¯Ù
    const updatedTargetProduct = {
      ...targetProduct,
      barcode: cleanBarcode,
      updatedAt: new Date().toISOString()
    };
    const saved = await dataStore.saveProduct(updatedTargetProduct);

    console.log(`[Barcode Reassign] Barcode '${cleanBarcode}' reassigned to '${targetProduct.name}' (${targetProduct.id}) from '${previousOwnerInfo ? previousOwnerInfo.name : 'none'}'`);

    res.json({
      success: true,
      message: `ØªÙ… Ù†Ù‚Ù„ Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ (${cleanBarcode}) Ø¥Ù„Ù‰ Ø§Ù„ØµÙ†Ù "${targetProduct.name}" Ø¨Ù†Ø¬Ø§Ø­`,
      product: saved,
      previousOwner: previousOwnerInfo
    });
  } catch (err) {
    console.error('Barcode reassign error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø²Ø§Ù„Ø© Ø¨Ø§Ø±ÙƒÙˆØ¯ Ù…Ù† ØµÙ†Ù
app.delete('/api/products/:id/barcode', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const products = dataStore.getProducts();
    const target = products.find(p => p.id === id);

    if (!target) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„ØµÙ†Ù ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }

    const oldBarcode = target.barcode;
    const updatedTarget = {
      ...target,
      barcode: '',
      updatedAt: new Date().toISOString()
    };
    const saved = await dataStore.saveProduct(updatedTarget);

    res.json({
      success: true,
      message: `ØªÙ… Ø­Ø°Ù Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ (${oldBarcode}) Ù…Ù† Ø§Ù„ØµÙ†Ù Ø¨Ù†Ø¬Ø§Ø­`,
      product: saved
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø­Ø°Ù Ù…Ù†ØªØ¬
app.delete('/api/products/:id', requireAdmin, async (req, res) => {
  try {
    const target = dataStore.getProductById(req.params.id);
    const deleted = await dataStore.deleteProduct(req.params.id);
    if (deleted) {
      const actor = authSecurity.getAuditActor(req);
      await dataStore.appendAuditLog({
        ...actor,
        action: 'PRODUCT_DELETE',
        category: 'products',
        targetId: req.params.id,
        targetLabel: target ? target.name : req.params.id,
        details: target ? { code: target.code } : null
      });
    }
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø±ÙØ¹ ØµÙˆØ±Ø© Ù„Ù„Ù…Ù†ØªØ¬ (Ù…Ø¹ Ø¯Ø¹Ù… Ø§Ù„ØªØ®Ø²ÙŠÙ† Ø§Ù„Ø³Ø­Ø§Ø¨ÙŠ Ø§Ù„Ø¯Ø§Ø¦Ù… ÙÙŠ Supabase ÙˆØ§Ù„Ø£Ù†Ø¯Ø±ÙˆÙŠØ¯)
let _bucketChecked = false;
async function ensureProductImageBucket() {
  if (!supabase || _bucketChecked) return;
  try {
    const { data: buckets } = await supabase.storage.listBuckets();
    if (buckets && !buckets.some(b => b.name === 'product-images')) {
      await supabase.storage.createBucket('product-images', { public: true });
      console.log('✅ تم إنشاء bucket التخزين product-images في Supabase');
    }
    _bucketChecked = true;
  } catch (err) {
    console.warn('⚠️ فحص/إنشاء bucket التخزين:', err.message);
  }
}

// رفع صورة للمنتج (مع دعم التخزين السحابي الدائم في Supabase وبديل Base64 الآمن)
app.post('/api/upload', requireAuth, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'لم يتم اختيار أي صورة' });
    }

    const sb = supabaseClient.supabase;
    const rawPath = req.file.path;
    const isSvg = (req.file.mimetype === 'image/svg+xml') || path.extname(req.file.originalname).toLowerCase() === '.svg';

    const stamp = `${Date.now()}-${Math.round(Math.random() * 1e5)}`;
    let mainFilename = req.file.filename;
    let thumbFilename = null;
    let mainBuffer = fs.readFileSync(rawPath);
    let thumbBuffer = null;
    let mainMime = req.file.mimetype || 'image/jpeg';
    let format = path.extname(mainFilename).replace('.', '').toLowerCase() || 'jpg';

    // تحويل تلقائي إلى WebP + إنشاء صورة مصغّرة (Thumbnail) خفيفة للبطاقات
    if (sharp && !isSvg) {
      try {
        mainFilename = `prod-wp-${stamp}.webp`;
        thumbFilename = `prod-wp-${stamp}-thumb.webp`;

        mainBuffer = await sharp(mainBuffer)
          .rotate()
          .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 84, effort: 4 })
          .toBuffer();

        thumbBuffer = await sharp(mainBuffer)
          .resize(420, 420, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 76, effort: 4 })
          .toBuffer();

        mainMime = 'image/webp';
        format = 'webp';

        fs.writeFileSync(path.join(UPLOADS_DIR, mainFilename), mainBuffer);
        fs.writeFileSync(path.join(UPLOADS_DIR, thumbFilename), thumbBuffer);
        if (rawPath !== path.join(UPLOADS_DIR, mainFilename)) {
          try { fs.unlinkSync(rawPath); } catch (_) {}
        }
      } catch (sharpErr) {
        console.warn('⚠️ تعذر التحويل عبر sharp، استخدام الملف الأصلي:', sharpErr.message);
        mainFilename = req.file.filename;
        thumbFilename = null;
        thumbBuffer = null;
      }
    }

    const localUrl = `/uploads/${mainFilename}`;
    const localThumbUrl = thumbFilename ? `/uploads/${thumbFilename}` : localUrl;
    let finalUrl = localUrl;
    let finalThumbUrl = localThumbUrl;
    let uploadedToCloud = false;

    // رفع دائم إلى Supabase Storage (الصورة الأساسية + المصغّرة)
    if (sb) {
      try {
        await ensureProductImageBucket();
        const { data: upData, error: upError } = await sb.storage
          .from('product-images')
          .upload(mainFilename, mainBuffer, {
            contentType: mainMime,
            cacheControl: '31536000',
            upsert: true
          });

        if (!upError && upData) {
          const { data: pUrl } = sb.storage.from('product-images').getPublicUrl(mainFilename);
          if (pUrl && pUrl.publicUrl) {
            finalUrl = pUrl.publicUrl;
            finalThumbUrl = pUrl.publicUrl;
            uploadedToCloud = true;
          }

          if (thumbFilename && thumbBuffer) {
            const { data: thData, error: thErr } = await sb.storage
              .from('product-images')
              .upload(thumbFilename, thumbBuffer, {
                contentType: 'image/webp',
                cacheControl: '31536000',
                upsert: true
              });
            if (!thErr && thData) {
              const { data: tUrl } = sb.storage.from('product-images').getPublicUrl(thumbFilename);
              if (tUrl && tUrl.publicUrl) {
                finalThumbUrl = tUrl.publicUrl;
              }
            }
          }
        } else {
          console.warn('⚠️ تنبيه رفع الصورة إلى Supabase Storage:', upError ? upError.message : 'Unknown');
        }
      } catch (sbErr) {
        console.warn('⚠️ استثناء رفع الصورة لـ Supabase Storage:', sbErr.message);
      }
    }

    // بديل آمن لبيئة Vercel أو بدون سيرفر محلي دائم
    if (!uploadedToCloud && (process.env.VERCEL || !sb)) {
      try {
        finalUrl = `data:${mainMime};base64,${mainBuffer.toString('base64')}`;
        finalThumbUrl = thumbBuffer
          ? `data:image/webp;base64,${thumbBuffer.toString('base64')}`
          : finalUrl;
      } catch (b64Err) {
        console.warn('⚠️ تعذر تحويل الصورة إلى base64:', b64Err.message);
      }
    }

    res.json({
      success: true,
      imageUrl: finalUrl,
      thumbUrl: finalThumbUrl,
      localUrl,
      localThumbUrl,
      format,
      sizeBytes: mainBuffer.length,
      thumbSizeBytes: thumbBuffer ? thumbBuffer.length : mainBuffer.length
    });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// =============================================================
// نظام أرشفة الشيكات وصورها المضغوطة بصيغة WebP (محمي بتسجيل الدخول)
// =============================================================
const CHECK_BUCKET_NAME = 'check-images';
const SAFE_CHECK_FILENAME_RE = /^chk-[a-zA-Z0-9_-]+\.webp$/;
let _checkBucketChecked = false;

async function ensureCheckImageBucket() {
  if (_checkBucketChecked || !supabaseClient.supabase) return;
  try {
    const sb = supabaseClient.supabase;
    const { data: buckets } = await sb.storage.listBuckets();
    if (buckets && !buckets.some(b => b.name === CHECK_BUCKET_NAME)) {
      await sb.storage.createBucket(CHECK_BUCKET_NAME, { public: false });
      console.log('✅ تم إنشاء bucket خاص لصور الشيكات (check-images) في Supabase');
    }
    _checkBucketChecked = true;
  } catch (err) {
    console.warn('⚠️ فحص/إنشاء bucket صور الشيكات:', err.message);
  }
}

async function removeCheckImageFiles(checkObj) {
  if (!checkObj) return;
  const targets = [checkObj.fileName, checkObj.thumbFileName]
    .map(n => String(n || '').trim())
    .filter(n => SAFE_CHECK_FILENAME_RE.test(n));
  if (targets.length === 0) return;

  for (const fname of targets) {
    try {
      const localPath = path.join(PRIVATE_CHECKS_DIR, fname);
      if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
    } catch (_) {}
  }

  const sb = supabaseClient.supabase;
  if (sb) {
    try {
      await sb.storage.from(CHECK_BUCKET_NAME).remove(targets);
    } catch (_) {}
  }
}

// 1. رفع صورة شيك وتحويلها تلقائياً إلى WebP خفيفة جداً + صورة مصغرة (Thumbnail)
app.post('/api/checks/upload-image', requireAuth, upload.single('image'), async (req, res) => {
  const rawPath = req.file ? req.file.path : null;
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'لم يتم اختيار صورة الشيك' });
    }

    const originalBuffer = fs.readFileSync(rawPath);
    const originalSizeBytes = originalBuffer.length;
    const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const mainFilename = `chk-${stamp}.webp`;
    const thumbFilename = `chk-${stamp}-thumb.webp`;

    let mainBuffer = originalBuffer;
    let thumbBuffer = null;
    let outWidth = 0;
    let outHeight = 0;
    let format = 'webp';
    let mainMime = 'image/webp';

    if (sharp) {
      // ضغط ذكي يحافظ على وضوح الأرقام والتواقيع مع تقليص الحجم بنسبة 95%-99%
      const pass1 = await sharp(originalBuffer)
        .rotate()
        .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 68, effort: 5, smartSubsample: true })
        .toBuffer({ resolveWithObject: true });

      mainBuffer = pass1.data;
      outWidth = pass1.info.width || 0;
      outHeight = pass1.info.height || 0;

      // ضغط إضافي تلقائي إذا كان حجم الصورة ما يزال فوق 140 كيلوبايت
      if (mainBuffer.length > 140 * 1024) {
        const pass2 = await sharp(originalBuffer)
          .rotate()
          .resize(1080, 1080, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 54, effort: 5, smartSubsample: true })
          .toBuffer({ resolveWithObject: true });
        if (pass2.data.length < mainBuffer.length) {
          mainBuffer = pass2.data;
          outWidth = pass2.info.width || outWidth;
          outHeight = pass2.info.height || outHeight;
        }
      }

      // صورة مصغرة خفيفة جداً للعرض الفوري في كشف الحساب وجدول السندات
      thumbBuffer = await sharp(mainBuffer)
        .resize(360, 360, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 58, effort: 4, smartSubsample: true })
        .toBuffer();
    } else {
      // في حال عدم توفر sharp، نقبل الصورة كما هي لكنها عادةً مضغوطة مسبقاً من المتصفح إلى WebP
      mainMime = req.file.mimetype || 'image/webp';
      format = mainMime.includes('webp') ? 'webp' : (path.extname(req.file.originalname).replace('.', '').toLowerCase() || 'jpg');
    }

    // حذف الملف الأصلي المؤقت فوراً من مجلد uploads العام لحماية الخصوصية والمساحة
    if (rawPath && fs.existsSync(rawPath)) {
      try { fs.unlinkSync(rawPath); } catch (_) {}
    }

    // حفظ نسخة محلية في المجلد الخاص (غير متاح للعامة)
    try {
      fs.writeFileSync(path.join(PRIVATE_CHECKS_DIR, mainFilename), mainBuffer);
      if (thumbBuffer) {
        fs.writeFileSync(path.join(PRIVATE_CHECKS_DIR, thumbFilename), thumbBuffer);
      }
    } catch (fsErr) {
      console.warn('⚠️ تعذر حفظ صورة الشيك محلياً:', fsErr.message);
    }

    // رفع إلى Supabase Private Bucket (إن توفر)
    let uploadedToCloud = false;
    const sb = supabaseClient.supabase;
    if (sb) {
      try {
        await ensureCheckImageBucket();
        const { error: upErr } = await sb.storage
          .from(CHECK_BUCKET_NAME)
          .upload(mainFilename, mainBuffer, {
            contentType: mainMime,
            cacheControl: '31536000',
            upsert: true
          });
        if (!upErr) {
          uploadedToCloud = true;
          if (thumbBuffer) {
            await sb.storage
              .from(CHECK_BUCKET_NAME)
              .upload(thumbFilename, thumbBuffer, {
                contentType: 'image/webp',
                cacheControl: '31536000',
                upsert: true
              })
              .catch(() => {});
          }
        } else {
          console.warn('⚠️ تعذر رفع صورة الشيك لـ Supabase Storage:', upErr.message);
        }
      } catch (sbErr) {
        console.warn('⚠️ استثناء رفع صورة الشيك لـ Supabase Storage:', sbErr.message);
      }
    }

    const savedThumbName = thumbBuffer ? thumbFilename : mainFilename;
    const imageUrl = `/api/checks/image/${mainFilename}`;
    const thumbUrl = `/api/checks/image/${savedThumbName}`;
    const needsInlineFallback = (!uploadedToCloud && Boolean(process.env.VERCEL));
    const inlineDataUrl = needsInlineFallback
      ? `data:${mainMime};base64,${mainBuffer.toString('base64')}`
      : '';
    const thumbDataUrl = (needsInlineFallback && thumbBuffer)
      ? `data:image/webp;base64,${thumbBuffer.toString('base64')}`
      : '';

    const reductionPct = originalSizeBytes > 0
      ? Math.max(0, Math.round((1 - (mainBuffer.length / originalSizeBytes)) * 1000) / 10)
      : 0;

    res.json({
      success: true,
      fileName: mainFilename,
      thumbFileName: savedThumbName,
      imageUrl: needsInlineFallback ? inlineDataUrl : imageUrl,
      thumbUrl: needsInlineFallback ? (thumbDataUrl || inlineDataUrl) : thumbUrl,
      ...(inlineDataUrl ? { inlineDataUrl } : {}),
      ...(thumbDataUrl ? { thumbDataUrl } : {}),
      format,
      width: outWidth,
      height: outHeight,
      sizeBytes: mainBuffer.length,
      thumbSizeBytes: thumbBuffer ? thumbBuffer.length : mainBuffer.length,
      originalSizeBytes,
      reductionPct,
      storage: uploadedToCloud ? 'supabase' : (needsInlineFallback ? 'inline' : 'local')
    });
  } catch (err) {
    if (rawPath && fs.existsSync(rawPath)) {
      try { fs.unlinkSync(rawPath); } catch (_) {}
    }
    console.error('Check image upload error:', err);
    res.status(500).json({ success: false, error: 'تعذر معالجة وحفظ صورة الشيك: ' + err.message });
  }
});

// 2. عرض صورة الشيك المحمية (يتطلب جلسة موثقة فقط)
app.get('/api/checks/image/:filename', requireAuth, async (req, res) => {
  try {
    const filename = String(req.params.filename || '').trim();
    if (!SAFE_CHECK_FILENAME_RE.test(filename)) {
      return res.status(400).json({ success: false, error: 'اسم ملف غير صالح' });
    }

    const localPath = path.join(PRIVATE_CHECKS_DIR, filename);
    if (fs.existsSync(localPath)) {
      res.set('Content-Type', 'image/webp');
      res.set('Cache-Control', 'private, max-age=86400');
      return res.sendFile(localPath);
    }

    const sb = supabaseClient.supabase;
    if (sb) {
      const { data: blobData, error } = await sb.storage
        .from(CHECK_BUCKET_NAME)
        .download(filename);
      if (!error && blobData) {
        const arrBuf = await blobData.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        try { fs.writeFileSync(localPath, buf); } catch (_) {}
        res.set('Content-Type', 'image/webp');
        res.set('Cache-Control', 'private, max-age=86400');
        return res.send(buf);
      }
    }

    return res.status(404).json({ success: false, error: 'صورة الشيك غير موجودة' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. سياسة إلزام صور الشيكات الجديدة + قائمة السندات الجديدة التي ينقصها صور شيكات
app.get('/api/checks/policy', requireAuth, async (req, res) => {
  try {
    if (typeof dataStore.getReceiptChecksMapAsync === 'function') {
      await dataStore.getReceiptChecksMapAsync();
    }
    const receipts = typeof dataStore.getReceiptsAsync === 'function'
      ? await dataStore.getReceiptsAsync()
      : dataStore.getReceipts();
    const pendingReceipts = receipts
      .map(r => dataStore.enrichReceiptWithChecks(r, { stripInline: true }))
      .filter(r => r.needsCheckImages)
      .map(r => ({
        id: r.id,
        receiptNumber: r.voucherNumber || r.receiptNumber || r.id,
        customerName: r.customerName || r.partyName || '',
        amount: Number(r.amount) || 0,
        cashAmount: Number(r.cashAmount) || 0,
        checkAmount: Number(r.checkAmount) || 0,
        paymentMethod: r.paymentMethod || 'check',
        createdAt: r.createdAt
      }));

    res.json({
      success: true,
      policyStartAt: dataStore.getChecksPolicyStartAt(),
      pendingCount: pendingReceipts.length,
      pendingReceipts
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. جلب الشيكات المرفقة بسند معين
app.get('/api/receipts/:id/checks', requireAuth, async (req, res) => {
  try {
    if (typeof dataStore.getReceiptChecksMapAsync === 'function') {
      await dataStore.getReceiptChecksMapAsync();
    }
    const rid = String(req.params.id || '').trim();
    const receipts = dataStore.getReceipts();
    const receipt = receipts.find(r => r.id === rid || String(r.receiptNumber) === rid || String(r.voucherNumber) === rid);
    const targetId = receipt ? receipt.id : rid;
    const enriched = receipt
      ? dataStore.enrichReceiptWithChecks(receipt, { stripInline: false })
      : { id: targetId, checks: dataStore.getReceiptChecks(targetId), isCheckVoucher: true, checksRequired: false, needsCheckImages: false };

    res.json({
      success: true,
      receiptId: targetId,
      checks: enriched.checks || [],
      checksCount: (enriched.checks || []).length,
      isCheckVoucher: Boolean(enriched.isCheckVoucher),
      checksRequired: Boolean(enriched.checksRequired),
      needsCheckImages: Boolean(enriched.needsCheckImages),
      policyStartAt: dataStore.getChecksPolicyStartAt()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 5. حفظ أو تحديث صور وبيانات الشيكات لسند موجود (جديد أو قديم اختيارياً)
app.post('/api/receipts/:id/checks', requireAuth, async (req, res) => {
  try {
    const rid = String(req.params.id || '').trim();
    const receipts = dataStore.getReceipts();
    const receipt = receipts.find(r => r.id === rid || String(r.receiptNumber) === rid || String(r.voucherNumber) === rid);
    const targetId = receipt ? receipt.id : rid;
    const incomingChecks = Array.isArray(req.body?.checks) ? req.body.checks : [];
    const replace = req.body?.replace !== false;

    const mandatory = receipt ? dataStore.isVoucherCheckMandatory(receipt) : false;
    const validCount = incomingChecks.filter(ch => dataStore.sanitizeCheckRecord(ch, { receiptId: targetId })).length;
    if (mandatory && replace && validCount === 0) {
      return res.status(400).json({
        success: false,
        code: 'CHECK_IMAGES_REQUIRED',
        error: 'هذا سند قبض جديد يحتوي على شيكات — يجب إرفاق صورة واحدة على الأقل للشيكات.'
      });
    }

    const actor = authSecurity.getAuditActor(req);
    const previousChecks = dataStore.getReceiptChecks(targetId);
    const saved = await dataStore.saveReceiptChecks(targetId, incomingChecks, {
      uploadedBy: actor.userName || req.authSession?.userName || '',
      replace
    });

    // حذف الملفات القديمة التي أُزيلت فعلاً عند الاستبدال
    if (replace && Array.isArray(previousChecks) && previousChecks.length > 0) {
      const keptNames = new Set(saved.flatMap(c => [c.fileName, c.thumbFileName]).filter(Boolean));
      for (const oldChk of previousChecks) {
        if (oldChk && oldChk.fileName && !keptNames.has(oldChk.fileName)) {
          removeCheckImageFiles(oldChk).catch(() => {});
        }
      }
    }

    await dataStore.appendAuditLog({
      ...actor,
      action: 'RECEIPT_CHECKS_UPDATE',
      category: 'vouchers',
      targetId,
      targetLabel: receipt ? `#${receipt.receiptNumber || receipt.voucherNumber || targetId}` : targetId,
      details: { checksCount: saved.length, replace }
    });

    res.json({
      success: true,
      receiptId: targetId,
      checks: saved,
      checksCount: saved.length,
      hasChecks: saved.length > 0,
      needsCheckImages: Boolean(mandatory && saved.length === 0)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6. حذف شيك واحد من سند
app.delete('/api/receipts/:id/checks/:checkId', requireAuth, async (req, res) => {
  try {
    const rid = String(req.params.id || '').trim();
    const cid = String(req.params.checkId || '').trim();
    const receipts = dataStore.getReceipts();
    const receipt = receipts.find(r => r.id === rid || String(r.receiptNumber) === rid || String(r.voucherNumber) === rid);
    const targetId = receipt ? receipt.id : rid;

    const currentChecks = dataStore.getReceiptChecks(targetId);
    const mandatory = receipt ? dataStore.isVoucherCheckMandatory(receipt) : false;
    if (mandatory && currentChecks.length <= 1 && (!req.authSession || req.authSession.role !== 'admin')) {
      return res.status(400).json({
        success: false,
        error: 'لا يمكن حذف آخر صورة شيك لسند قبض جديد إلزامي. يمكنك استبدالها بصورة جديدة.'
      });
    }

    const result = await dataStore.deleteReceiptCheck(targetId, cid);
    if (!result.deleted) {
      return res.status(404).json({ success: false, error: 'الشيك غير موجود' });
    }
    if (result.removed) {
      removeCheckImageFiles(result.removed).catch(() => {});
    }
    res.json({ success: true, remaining: result.remaining || [], checksCount: (result.remaining || []).length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------


// -------------------------------------------------------------
// APIs: Ù…Ø²Ø§Ù…Ù†Ø© Ø¨Ø±Ù†Ø§Ù…Ø¬ Ø§Ù„Ø´Ø§Ù…Ù„ Ù„Ø§ÙŠØª (Al-Shamel Lite Sync API)
// -------------------------------------------------------------

// ÙˆØ³ÙŠØ· Ø§Ù„ØªØ­Ù‚Ù‚ Ù…Ù† Ù…ÙØªØ§Ø­ Ø§Ù„Ø£Ù…Ø§Ù† (API Key Middleware)
const SYNC_API_KEY = process.env.SYNC_API_KEY || 'shamel_sync_secret_key_2026';

function requireSyncAuth(req, res, next) {
  const providedKey = req.headers['x-api-key'] || 
                     (req.headers.authorization && req.headers.authorization.replace(/^Bearer\s+/i, '')) ||
                     req.query.apiKey;

  if (!providedKey || providedKey !== SYNC_API_KEY) {
    return res.status(401).json({
      success: false,
      error: 'ØºÙŠØ± Ù…ØµØ±Ø­: Ù…ÙØªØ§Ø­ Ø§Ù„Ù…Ø²Ø§Ù…Ù†Ø© (API Key) ØºÙŠØ± ØµØ§Ù„Ø­ Ø£Ùˆ Ù…ÙÙ‚ÙˆØ¯'
    });
  }
  next();
}

// 1. ÙØ­Øµ ØµØ­Ø© Ø§Ù„Ø§ØªØµØ§Ù„ ÙˆØ­Ø§Ù„Ø© Ø§Ù„Ù…Ø²Ø§Ù…Ù†Ø©
app.get('/api/sync/status', requireSyncAuth, (req, res) => {
  try {
    const meta = dataStore.getLastSyncMeta();
    const products = dataStore.getProducts();
    const availableCount = products.filter(p => !p.isSuspended).length;
    const suspendedCount = products.filter(p => p.isSuspended).length;

    res.json({
      success: true,
      status: 'online',
      message: 'Ø®Ø§Ø¯Ù… Ù…ÙˆÙ‚Ø¹ Ø£Ø¨Ùˆ Ø±Ø§Ù…Ø² Ù…ØªØµÙ„ ÙˆØ¬Ø§Ù‡Ø² Ù„Ù„Ù…Ø²Ø§Ù…Ù†Ø©',
      storeName: 'Aboramez Store',
      serverTime: new Date().toISOString(),
      catalog: {
        totalProducts: products.length,
        available: availableCount,
        suspended: suspendedCount
      },
      lastSync: meta
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 2. Ø¥Ø±Ø³Ø§Ù„ Ø¯ÙØ¹Ø© Ø£ØµÙ†Ø§Ù Ù„Ù„Ù…Ø²Ø§Ù…Ù†Ø© (Upsert)
app.post('/api/sync/batch', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.products;
    const mode = req.body.mode || 'full';
    const dryRun = req.body.dryRun || false;
    
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'ÙŠØ¬Ø¨ Ø¥Ø±Ø³Ø§Ù„ Ù…ØµÙÙˆÙØ© Ø£ØµÙ†Ø§Ù ØµØ§Ù„Ø­Ø© ÙÙŠ Ø§Ù„Ø­Ù‚Ù„ items Ø£Ùˆ products'
      });
    }

    if (items.length > 500) {
      return res.status(400).json({
        success: false,
        error: 'Ø§Ù„Ø­Ø¯ Ø§Ù„Ø£Ù‚ØµÙ‰ Ù„Ù„Ø¯ÙØ¹Ø© Ø§Ù„ÙˆØ§Ø­Ø¯Ø© Ù‡Ùˆ 500 ØµÙ†Ù Ù„Ø¶Ù…Ø§Ù† Ø³Ø±Ø¹Ø© ÙˆØ§Ø³ØªÙ‚Ø±Ø§Ø± Ø§Ù„Ù…Ø²Ø§Ù…Ù†Ø©'
      });
    }

    const result = await dataStore.syncBatchProducts(items, {
      mode,
      dryRun: Boolean(dryRun),
      editorName: 'Ø¨Ø±Ù†Ø§Ù…Ø¬ Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø´Ø§Ù…Ù„'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø¹Ø§Ø¯Ø© Ø¶Ø¨Ø· ÙˆØ§Ø³ØªØ¨Ø¯Ø§Ù„ Ø¬Ù…ÙŠØ¹ Ø§Ù„Ø£ØµÙ†Ø§Ù Ø¨Ø§Ù„ÙƒØ§Ù…Ù„ Ø¨Ù†Ø¸Ø§ÙØ© ØªØ§Ù…Ø© Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„
app.post('/api/sync/reset-products', requireSyncAuth, async (req, res) => {
  try {
    const { items, dryRun = false } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ø£ØµÙ†Ø§Ù ÙØ§Ø±ØºØ©' });
    }
    const result = await dataStore.resetAllProducts(items, {
      dryRun: Boolean(dryRun),
      editorName: 'Ø¥Ø¹Ø§Ø¯Ø© Ø¨Ù†Ø§Ø¡ Ù†Ø¸ÙŠÙØ© Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„'
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Ø§Ù„Ø§Ø³ØªØ¹Ù„Ø§Ù… Ø¹Ù† Ø­Ø§Ù„Ø© ØµÙ†Ù Ù…Ø¹ÙŠÙ† ÙÙŠ Ø§Ù„Ù…ÙˆÙ‚Ø¹ Ø¨Ø§Ù„ÙƒÙˆØ¯
app.get('/api/sync/product/:code', requireSyncAuth, (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const products = dataStore.getProducts();
    const product = products.find(p => p.code && String(p.code).trim().toUpperCase() === code);

    if (!product) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„ØµÙ†Ù ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯ ÙÙŠ Ø§Ù„Ù…ÙˆÙ‚Ø¹' });
    }

    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. ÙØ­Øµ Ø­Ø§Ù„Ø© Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙˆØ§Ù„Ù…ÙˆØ±Ø¯ÙŠÙ†
app.get('/api/sync/contacts/status', requireSyncAuth, (req, res) => {
  try {
    const customers = dataStore.getCustomers();
    const suppliers = dataStore.getSuppliers();
    const custMeta = dataStore.getLastCustomersSyncMeta();
    const suppMeta = dataStore.getLastSuppliersSyncMeta();

    res.json({
      success: true,
      status: 'online',
      serverTime: new Date().toISOString(),
      customers: {
        total: customers.length,
        shamelSynced: customers.filter(c => c.shamelCode).length,
        lastSync: custMeta
      },
      suppliers: {
        total: suppliers.length,
        shamelSynced: suppliers.filter(s => s.shamelCode).length,
        lastSync: suppMeta
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Ù…Ø²Ø§Ù…Ù†Ø© Ø¯ÙØ¹Ø© Ø²Ø¨Ø§Ø¦Ù† Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„
app.post('/api/sync/customers', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.customers;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'ÙŠØ¬Ø¨ Ø¥Ø±Ø³Ø§Ù„ Ù…ØµÙÙˆÙØ© Ø²Ø¨Ø§Ø¦Ù† ØµØ§Ù„Ø­Ø© ÙÙŠ Ø§Ù„Ø­Ù‚Ù„ items Ø£Ùˆ customers' });
    }
    if (items.length > 1000) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ø­Ø¯ Ø§Ù„Ø£Ù‚ØµÙ‰ Ù„Ù„Ø¯ÙØ¹Ø© Ù‡Ùˆ 1000 Ø²Ø¨ÙˆÙ†' });
    }

    const validModes = ['upsert', 'new_only', 'update_only'];
    if (!validModes.includes(syncMode)) {
      return res.status(400).json({ success: false, error: 'Ù‚ÙŠÙ…Ø© syncMode ØºÙŠØ± ØµØ§Ù„Ø­Ø©' });
    }

    const result = await dataStore.syncBatchCustomers(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'Ø¨Ø±Ù†Ø§Ù…Ø¬ Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø´Ø§Ù…Ù„'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Ù…Ø²Ø§Ù…Ù†Ø© Ø¯ÙØ¹Ø© Ù…ÙˆØ±Ø¯ÙŠÙ† Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„
app.post('/api/sync/suppliers', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.suppliers;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'ÙŠØ¬Ø¨ Ø¥Ø±Ø³Ø§Ù„ Ù…ØµÙÙˆÙØ© Ù…ÙˆØ±Ø¯ÙŠÙ† ØµØ§Ù„Ø­Ø© ÙÙŠ Ø§Ù„Ø­Ù‚Ù„ items Ø£Ùˆ suppliers' });
    }
    if (items.length > 500) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ø­Ø¯ Ø§Ù„Ø£Ù‚ØµÙ‰ Ù„Ù„Ø¯ÙØ¹Ø© Ù‡Ùˆ 500 Ù…ÙˆØ±Ø¯' });
    }

    const validModes = ['upsert', 'new_only', 'update_only'];
    if (!validModes.includes(syncMode)) {
      return res.status(400).json({ success: false, error: 'Ù‚ÙŠÙ…Ø© syncMode ØºÙŠØ± ØµØ§Ù„Ø­Ø©' });
    }

    const result = await dataStore.syncBatchSuppliers(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'Ø¨Ø±Ù†Ø§Ù…Ø¬ Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø´Ø§Ù…Ù„'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 7. Ø§Ù„Ø§Ø³ØªØ¹Ù„Ø§Ù… Ø¹Ù† Ø²Ø¨ÙˆÙ† Ø¨ÙƒÙˆØ¯Ù‡ Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„
app.get('/api/sync/customer/:code', requireSyncAuth, (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const customers = dataStore.getCustomers();
    const customer = customers.find(c =>
      (c.shamelCode && String(c.shamelCode).toUpperCase() === code) ||
      (c.systemNumber && String(c.systemNumber).toUpperCase() === code)
    );
    if (!customer) return res.status(404).json({ success: false, error: 'Ø§Ù„Ø²Ø¨ÙˆÙ† ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    res.json({ success: true, customer });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 8. Ø§Ù„Ø§Ø³ØªØ¹Ù„Ø§Ù… Ø¹Ù† Ù…ÙˆØ±Ø¯ Ø¨ÙƒÙˆØ¯Ù‡ Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„
app.get('/api/sync/supplier/:code', requireSyncAuth, (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const suppliers = dataStore.getSuppliers();
    const supplier = suppliers.find(s =>
      s.shamelCode && String(s.shamelCode).toUpperCase() === code
    );
    if (!supplier) return res.status(404).json({ success: false, error: 'Ø§Ù„Ù…ÙˆØ±Ø¯ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    res.json({ success: true, supplier });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 9. ÙØ­Øµ Ø­Ø§Ù„Ø© Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„ÙÙˆØ§ØªÙŠØ±
app.get('/api/sync/invoices/status', requireSyncAuth, (req, res) => {
  try {
    const invoices = dataStore.getInvoices();
    const meta = dataStore.getLastInvoicesSyncMeta();
    const salesCount = invoices.filter(i => i.invoiceType === 'sales' || i.typeCode === 'I').length;
    const purchaseCount = invoices.filter(i => i.invoiceType === 'purchase' || i.typeCode === 'H').length;
    const salesReturnCount = invoices.filter(i => i.invoiceType === 'sales_return' || i.typeCode === 'S').length;
    const purchaseReturnCount = invoices.filter(i => i.invoiceType === 'purchase_return' || i.typeCode === 'M').length;

    res.json({
      success: true,
      status: 'online',
      serverTime: new Date().toISOString(),
      counts: {
        total: invoices.length,
        sales: salesCount,
        purchase: purchaseCount,
        salesReturn: salesReturnCount,
        purchaseReturn: purchaseReturnCount
      },
      lastSync: meta
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 10. Ù…Ø²Ø§Ù…Ù†Ø© Ø¯ÙØ¹Ø© ÙÙˆØ§ØªÙŠØ± Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„ Ù„Ø§ÙŠØª
app.post('/api/sync/invoices', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.invoices;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'ÙŠØ¬Ø¨ Ø¥Ø±Ø³Ø§Ù„ Ù…ØµÙÙˆÙØ© ÙÙˆØ§ØªÙŠØ± ØµØ§Ù„Ø­Ø© ÙÙŠ Ø§Ù„Ø­Ù‚Ù„ items Ø£Ùˆ invoices' });
    }
    if (items.length > 500) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ø­Ø¯ Ø§Ù„Ø£Ù‚ØµÙ‰ Ù„Ù„Ø¯ÙØ¹Ø© Ù‡Ùˆ 500 ÙØ§ØªÙˆØ±Ø© Ù„Ø¶Ù…Ø§Ù† Ø³Ø±Ø¹Ø© ÙˆØ§Ø³ØªÙ‚Ø±Ø§Ø± Ø§Ù„Ø®Ø§Ø¯Ù…' });
    }

    const result = await dataStore.syncBatchInvoices(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'Ø¨Ø±Ù†Ø§Ù…Ø¬ Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø´Ø§Ù…Ù„'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 11. ÙØ­Øµ Ø­Ø§Ù„Ø© Ù…Ø²Ø§Ù…Ù†Ø© Ø³Ù†Ø¯Ø§Øª Ø§Ù„Ù‚Ø¨Ø¶ ÙˆØ§Ù„ØµØ±Ù
app.get('/api/sync/vouchers/status', requireSyncAuth, (req, res) => {
  try {
    const receipts = dataStore.getReceipts();
    const meta = dataStore.getLastVouchersSyncMeta();
    const qabdCount = receipts.filter(r => r.voucherType !== 'payment' && r.typeCode !== 'P').length;
    const sarfCount = receipts.filter(r => r.voucherType === 'payment' || r.typeCode === 'P').length;

    res.json({
      success: true,
      status: 'online',
      serverTime: new Date().toISOString(),
      counts: {
        total: receipts.length,
        receipts: qabdCount,
        payments: sarfCount
      },
      lastSync: meta
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 12. Ù…Ø²Ø§Ù…Ù†Ø© Ø¯ÙØ¹Ø© Ø³Ù†Ø¯Ø§Øª Ù‚Ø¨Ø¶ ÙˆØµØ±Ù Ù…Ù† Ø§Ù„Ø´Ø§Ù…Ù„ Ù„Ø§ÙŠØª
app.post('/api/sync/vouchers', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.vouchers || req.body.receipts;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'ÙŠØ¬Ø¨ Ø¥Ø±Ø³Ø§Ù„ Ù…ØµÙÙˆÙØ© Ø³Ù†Ø¯Ø§Øª ØµØ§Ù„Ø­Ø© ÙÙŠ Ø§Ù„Ø­Ù‚Ù„ items Ø£Ùˆ vouchers Ø£Ùˆ receipts' });
    }
    if (items.length > 500) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ø­Ø¯ Ø§Ù„Ø£Ù‚ØµÙ‰ Ù„Ù„Ø¯ÙØ¹Ø© Ù‡Ùˆ 500 Ø³Ù†Ø¯' });
    }

    const result = await dataStore.syncBatchVouchers(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'Ø¨Ø±Ù†Ø§Ù…Ø¬ Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø´Ø§Ù…Ù„'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API Ù…Ø±Ø§Ø¯Ù Ù„Ø¬Ù„Ø¨ Ø§Ù„Ø³Ù†Ø¯Ø§Øª Ù…Ø¹ ØªØµÙÙŠØ© Ù†ÙˆØ¹ Ø§Ù„Ø³Ù†Ø¯
app.get('/api/vouchers', async (req, res) => {
  try {
    if (typeof dataStore.getReceiptChecksMapAsync === 'function') {
      await dataStore.getReceiptChecksMapAsync().catch(() => {});
    }
    const { type, page, limit, search, from, to, sortOrder, full, direct } = req.query;
    if ((page !== undefined || limit !== undefined) && typeof dataStore.queryReceiptsPaginated === 'function') {
      const result = await dataStore.queryReceiptsPaginated({
        page: page || 1,
        limit: limit || 50,
        type: type || 'all',
        search: search || '',
        from: from || '',
        to: to || '',
        sortOrder: sortOrder || 'desc',
        full: full === '1',
        direct: direct === '1'
      });
      return res.json({ success: true, vouchers: result.items, receipts: result.items, pagination: result.pagination });
    }

    let receipts = typeof dataStore.getReceiptsAsync === 'function'
      ? await dataStore.getReceiptsAsync()
      : dataStore.getReceipts();
    if (type === 'receipt' || type === 'R') {
      receipts = receipts.filter(r => r.voucherType !== 'payment' && r.typeCode !== 'P');
    } else if (type === 'payment' || type === 'P') {
      receipts = receipts.filter(r => r.voucherType === 'payment' || r.typeCode === 'P');
    }
    const slimFn = typeof dataStore.slimReceiptForList === 'function'
      ? (r => dataStore.slimReceiptForList(r, { full: full === '1' }))
      : (r => r);
    const slimmed = receipts.map(slimFn);
    res.json({ success: true, vouchers: slimmed, receipts: slimmed, total: slimmed.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø§Ù„ÙÙˆØ§ØªÙŠØ± (Invoices)
// -------------------------------------------------------------

// Ø¬Ù„Ø¨ Ø¬Ù…ÙŠØ¹ Ø§Ù„ÙÙˆØ§ØªÙŠØ±
app.get('/api/invoices', async (req, res) => {
  try {
    const { page, limit, type, filter, search, from, to, sortOrder, light, summaryOnly, direct } = req.query;
    const isLight = light === '1' || summaryOnly === '1';

    if ((page !== undefined || limit !== undefined) && typeof dataStore.queryInvoicesPaginated === 'function') {
      const result = await dataStore.queryInvoicesPaginated({
        page: page || 1,
        limit: limit || 50,
        type: type || filter || 'all',
        search: search || '',
        from: from || '',
        to: to || '',
        sortOrder: sortOrder || 'desc',
        light: isLight,
        direct: direct === '1'
      });
      return res.json({ success: true, invoices: result.items, pagination: result.pagination });
    }

    const rawInvoices = typeof dataStore.getInvoicesAsync === 'function'
      ? await dataStore.getInvoicesAsync()
      : dataStore.getInvoices();
    const slimFn = typeof dataStore.slimInvoiceForList === 'function'
      ? (inv => dataStore.slimInvoiceForList(inv, { light: isLight }))
      : (inv => inv);
    const invoices = rawInvoices.map(slimFn);
    res.json({ success: true, invoices, total: invoices.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ù„Ø¨ ØªÙØ§ØµÙŠÙ„ ÙØ§ØªÙˆØ±Ø© ÙˆØ§Ø­Ø¯Ø©
app.get('/api/invoices/:id', async (req, res) => {
  try {
    const invoice = typeof dataStore.getInvoiceByIdAsync === 'function'
      ? await dataStore.getInvoiceByIdAsync(req.params.id)
      : dataStore.getInvoiceById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„ÙØ§ØªÙˆØ±Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©' });
    }
    res.json({ success: true, invoice });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ù†Ø´Ø§Ø¡ ÙØ§ØªÙˆØ±Ø© Ø¬Ø¯ÙŠØ¯Ø© (Ù…Ø¨ÙŠØ¹Ø§Øª Ø£Ùˆ Ù…Ø´ØªØ±ÙŠØ§Øª)
app.post('/api/invoices', requireAuth, async (req, res) => {
  try {
    const {
      invoiceType, // 'sales' or 'purchase' or 'quotation'
      isQuotation,
      employeeName: rawEmployeeName,
      customerName,
      customerPhone,
      customerAddress,
      customerId,
      warrantyMonths,
      notes,
      items,
      paymentMethod,
      installmentDetails,
      customTotalOverride
    } = req.body;

    // ربط الفاتورة بالموظف الحقيقي المسجل بالجلسة إن وجد
    const employeeName = (req.authSession && req.authSession.role !== 'admin')
      ? req.authSession.userName
      : (rawEmployeeName || req.authSession?.userName || '');

    const isQuotationMode = (isQuotation === true || invoiceType === 'quotation');
    const isPurchase = !isQuotationMode && invoiceType === 'purchase';

    if (!customerName || customerName.trim() === '') {
      return res.status(400).json({ success: false, error: isPurchase ? 'Ø§Ø³Ù… Ø§Ù„Ù…ÙˆØ±Ø¯ Ù…Ø·Ù„ÙˆØ¨' : 'Ø§Ø³Ù… Ø§Ù„Ø²Ø¨ÙˆÙ† Ù…Ø·Ù„ÙˆØ¨' });
    }

    if (!employeeName || employeeName.trim() === '') {
      return res.status(400).json({ success: false, error: 'ÙŠØ±Ø¬Ù‰ ÙƒØªØ§Ø¨Ø© Ø§Ø³Ù… Ø§Ù„Ù…ÙˆØ¸Ù' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'ÙŠØ¬Ø¨ Ø§Ø®ØªÙŠØ§Ø± Ù…Ù†ØªØ¬ ÙˆØ§Ø­Ø¯ Ø¹Ù„Ù‰ Ø§Ù„Ø£Ù‚Ù„ ÙÙŠ Ø§Ù„ÙØ§ØªÙˆØ±Ø©' });
    }

    // Ø­Ø³Ø§Ø¨ Ø§Ù„ØªÙØ§ØµÙŠÙ„ Ø§Ù„Ù…Ø§Ù„ÙŠØ© Ø¨Ø¯Ù‚Ø©
    let totalQuantity = 0;
    let totalCost = 0;
    let totalAmount = 0;

    const validatedItems = items.map(item => {
      const quantity = Math.max(1, parseInt(item.quantity) || 1);
      const costPrice = parseFloat(item.costPrice) || 0;
      const sellPrice = isPurchase ? costPrice : (parseFloat(item.sellPrice) || 0);
      const unitProfit = isPurchase ? 0 : (sellPrice - costPrice);
      const totalItemCost = costPrice * quantity;
      const totalItemSell = isPurchase ? totalItemCost : (sellPrice * quantity);
      const totalItemProfit = isPurchase ? 0 : (unitProfit * quantity);

      totalQuantity += quantity;
      totalCost += totalItemCost;
      totalAmount += totalItemSell;

      const prod = dataStore.getProductById(item.productId || item.id);
      const code = item.code || prod?.code || '';
      const brand = item.brandAr || item.brand || prod?.brandAr || prod?.brand || '';

      return {
        productId: item.productId || item.id,
        code,
        brand,
        productName: item.productName || item.name,
        productImage: item.productImage || item.image || '',
        quantity,
        costPrice,
        sellPrice,
        unitProfit,
        totalCost: totalItemCost,
        totalSell: totalItemSell,
        totalProfit: totalItemProfit
      };
    });

    // ØªØ·Ø¨ÙŠÙ‚ Ø§Ù„Ø³Ø¹Ø± Ø§Ù„Ù…Ø¹Ø¯Ù‘Ù„ ÙŠØ¯ÙˆÙŠØ§Ù‹ (Ø¥Ù† ÙˆØ¬Ø¯) Ø¹Ù„Ù‰ Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø§Ù„ÙØ§ØªÙˆØ±Ø©
    const effectiveTotalAmount = (!isPurchase && customTotalOverride && parseFloat(customTotalOverride) > 0)
      ? parseFloat(customTotalOverride)
      : totalAmount;

    const totalProfit = isPurchase ? 0 : (effectiveTotalAmount - totalCost);
    const profitMarginPercentage = (!isPurchase && effectiveTotalAmount > 0)
      ? parseFloat(((totalProfit / effectiveTotalAmount) * 100).toFixed(1))
      : 0;

    // Ù…Ø¹Ø§Ù„Ø¬Ø© Ø§Ù„Ø£Ù‚Ø³Ø§Ø· (Ù„ÙÙˆØ§ØªÙŠØ± Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª Ø§Ù„ÙØ¹Ù„ÙŠØ© ÙÙ‚Ø·)
    let validatedInstallments = null;
    if (!isPurchase && !isQuotationMode && paymentMethod === 'installments') {
      const downPayment = parseFloat(installmentDetails?.downPayment) || 0;
      const remainingAmount = Math.max(0, effectiveTotalAmount - downPayment);
      validatedInstallments = {
        downPayment,
        remainingAmount,
        duration: installmentDetails?.duration || 'ØºÙŠØ± Ù…Ø­Ø¯Ø¯',
        scheduleNotes: installmentDetails?.scheduleNotes || ''
      };
    }

    // â”€â”€â”€ ÙØ­Øµ ØªÙƒØ±Ø§Ø± Ø§Ù„Ø·Ù„Ø¨ (Idempotency) â”€â”€â”€
    const invoiceFingerprint = generateInvoiceFingerprint(req.body);
    const idemCheck = checkIdempotency(invoiceFingerprint);
    if (idemCheck.isDuplicate) {
      if (idemCheck.status === 'completed') return res.json(idemCheck.response);
      return res.status(429).json({ success: false, error: 'Ø·Ù„Ø¨ Ù…Ù…Ø§Ø«Ù„ Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø¹Ø§Ù„Ø¬Ø© Ø­Ø§Ù„ÙŠØ§Ù‹ØŒ ÙŠØ±Ø¬Ù‰ Ø§Ù„Ø§Ù†ØªØ¸Ø§Ø± Ù„Ø­Ø¸Ø© Ø«Ù… Ø§Ù„Ù…Ø­Ø§ÙˆÙ„Ø© Ù…Ø±Ø© ÙˆØ§Ø­Ø¯Ø© ÙÙ‚Ø·' });
    }

    // Ø­ÙØ¸ Ø§Ù„ÙØ§ØªÙˆØ±Ø©
    const newInvoice = await dataStore.createInvoice({
      invoiceType: isQuotationMode ? 'quotation' : (isPurchase ? 'purchase' : 'sales'),
      isQuotation: isQuotationMode,
      employeeName,
      customerName,
      customerPhone,
      customerAddress,
      customerId,
      warrantyMonths: isQuotationMode ? 0 : (parseInt(warrantyMonths) || 12),
      notes,
      items: validatedItems,
      summary: {
        totalQuantity,
        totalCost,
        totalAmount: effectiveTotalAmount,
        totalAmountBeforeOverride: customTotalOverride ? totalAmount : undefined,
        totalProfit,
        profitMarginPercentage,
        customPriceApplied: !!customTotalOverride
      },
      paymentMethod: (!isPurchase && !isQuotationMode && paymentMethod === 'installments') ? 'installments' : 'cash',
      installmentDetails: validatedInstallments
    });

    // ØªØ­Ø¯ÙŠØ« Ø§Ù„Ù…Ø®Ø²ÙˆÙ†:
    // Ø¥Ø°Ø§ ÙƒØ§Ù†Øª ÙØ§ØªÙˆØ±Ø© Ù…Ø´ØªØ±ÙŠØ§Øª -> Ø²ÙŠØ§Ø¯Ø© Ø§Ù„Ù…Ø®Ø²ÙˆÙ†
    // Ø¥Ø°Ø§ ÙƒØ§Ù†Øª ÙØ§ØªÙˆØ±Ø© Ù…Ø¨ÙŠØ¹Ø§Øª ÙØ¹Ù„ÙŠØ© -> Ø®ØµÙ… Ø§Ù„Ù…Ø®Ø²ÙˆÙ†
    // Ø¥Ø°Ø§ ÙƒØ§Ù†Øª Ø¹Ø±Ø¶ Ø³Ø¹Ø± (ÙØ§ØªÙˆØ±Ø© ØªÙ‚Ø¯ÙŠØ±ÙŠØ©/ÙˆÙ‡Ù…ÙŠØ©) -> Ù„Ø§ ÙŠØªÙ… ØªØ¹Ø¯ÙŠÙ„ Ø§Ù„Ù…Ø®Ø²ÙˆÙ† Ù…Ø·Ù„Ù‚Ø§Ù‹!
    let updatedStockProducts = [];
    if (isQuotationMode) {
      updatedStockProducts = [];
    } else if (isPurchase) {
      updatedStockProducts = await dataStore.addStockForPurchaseInvoice(validatedItems, employeeName);
    } else {
      updatedStockProducts = await dataStore.deductStockForInvoice(validatedItems, employeeName);
    }

    // Ø¥Ø±Ø³Ø§Ù„ Ø¥Ø´Ø¹Ø§Ø± ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… ÙÙˆØ±Ø§Ù‹ (Ù„ÙÙˆØ§ØªÙŠØ± Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª ÙˆØ§Ù„ØªÙˆØ±ÙŠØ¯ Ø§Ù„ÙØ¹Ù„ÙŠØ© ÙÙ‚Ø·)
    const settings = await getServerSettingsWithTelegram();
    let telegramResult = { ok: false, error: 'غير مهيأ' };

    if (!isQuotationMode && settings.telegramBotToken && settings.telegramChatId) {
      try {
        if (isPurchase) {
          telegramResult = await telegramService.sendPurchaseInvoiceNotification(newInvoice, settings);
        } else {
          telegramResult = await telegramService.sendInvoiceNotification(newInvoice, settings);
        }
        try {
          await dataStore.updateInvoiceTelegramStatus(newInvoice.id, telegramResult.ok, telegramResult.error);
        } catch (dbErr) {
          console.warn('Invoice saved, failed persisting telegram status:', dbErr.message);
        }
        newInvoice.telegramStatus = {
          sent: telegramResult.ok,
          sentAt: telegramResult.ok ? new Date().toISOString() : null,
          error: telegramResult.error || null
        };
      } catch (telErr) {
        console.error('Telegram notification error:', telErr);
        try {
          await dataStore.updateInvoiceTelegramStatus(newInvoice.id, false, telErr.message);
        } catch (dbErr) {
          console.warn('Invoice saved, failed persisting telegram error:', dbErr.message);
        }
        newInvoice.telegramStatus = { sent: false, sentAt: null, error: telErr.message };
      }
    } else {
      newInvoice.telegramStatus = {
        sent: false,
        sentAt: null,
        error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… (Bot Token Ùˆ Chat ID)'
      };
    }

    const invoiceResponse = {
      success: true,
      invoice: newInvoice,
      telegramNotification: telegramResult
    };
    resolveIdempotency(invoiceFingerprint, invoiceResponse);
    const invActor = authSecurity.getAuditActor(req, employeeName);
    await dataStore.appendAuditLog({
      ...invActor,
      action: customTotalOverride ? 'INVOICE_CUSTOM_PRICE' : 'INVOICE_CREATE',
      category: 'invoices',
      targetId: newInvoice.id,
      targetLabel: `#${newInvoice.invoiceNumber} — ${customerName}`,
      details: {
        invoiceType: newInvoice.invoiceType,
        totalAmount: effectiveTotalAmount,
        customTotalOverride: customTotalOverride || null,
        itemsCount: validatedItems.length
      }
    });
    res.json(invoiceResponse);
  } catch (err) {
    if (typeof invoiceFingerprint !== 'undefined') releaseIdempotency(invoiceFingerprint);
    console.error('Create invoice error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø¹Ø§Ø¯Ø© Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„ÙØ§ØªÙˆØ±Ø© Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… ÙŠØ¯ÙˆÙŠØ§Ù‹ Ø¥Ø°Ø§ Ø±ØºØ¨ Ø§Ù„Ù…Ø³ØªØ®Ø¯Ù…
app.post('/api/invoices/:id/resend-telegram', async (req, res) => {
  try {
    const invoice = dataStore.getInvoiceById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„ÙØ§ØªÙˆØ±Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©' });
    }

    const settings = await getServerSettingsWithTelegram();
    const result = invoice.invoiceType === 'purchase'
      ? await telegramService.sendPurchaseInvoiceNotification(invoice, settings)
      : await telegramService.sendInvoiceNotification(invoice, settings);
    await dataStore.updateInvoiceTelegramStatus(invoice.id, result.ok, result.error);

    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ­ÙˆÙŠÙ„ ÙØ§ØªÙˆØ±Ø© Ø§Ù„Ø¹Ø±Ø¶ Ø¥Ù„Ù‰ ÙØ§ØªÙˆØ±Ø© Ù…Ø¨ÙŠØ¹Ø§Øª ÙØ¹Ù„ÙŠØ©
app.post('/api/invoices/:id/convert-to-sales', requireAuth, async (req, res) => {
  try {
    const { employeeName } = req.body;
    const result = await dataStore.convertQuotationToSalesInvoice(req.params.id, employeeName || 'Ù…Ø³Ø¤ÙˆÙ„ Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª');
    const { invoice, warranty } = result;

    // Ø¥Ø±Ø³Ø§Ù„ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯ ØªØ­ÙˆÙŠÙ„ Ø§Ù„Ø¹Ø±Ø¶ Ù„ÙØ§ØªÙˆØ±Ø© ÙØ¹Ù„ÙŠØ©
    const settings = await getServerSettingsWithTelegram();
    if (settings.telegramBotToken && settings.telegramChatId) {
      try {
        const telegramResult = await telegramService.sendInvoiceNotification(invoice, settings);
        await dataStore.updateInvoiceTelegramStatus(invoice.id, telegramResult.ok, telegramResult.error);
      } catch (e) {
        console.error('Telegram on quotation convert error:', e.message);
      }
    }

    res.json({ success: true, invoice, warranty });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø§Ù„ÙƒÙØ§Ù„Ø§Øª ÙˆØ§Ù„Ø¶Ù…Ø§Ù† (Warranties)
// -------------------------------------------------------------

// Ø¬Ù„Ø¨ Ø¬Ù…ÙŠØ¹ Ø§Ù„ÙƒÙØ§Ù„Ø§Øª
app.get('/api/warranties', async (req, res) => {
  try {
    if (typeof dataStore.getWarrantiesAsync === 'function') {
      await dataStore.getWarrantiesAsync();
    }
    await dataStore.checkWarrantyStatuses();
    const warranties = dataStore.getWarranties();
    res.json({ success: true, warranties });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ù„Ø¨ ÙƒÙØ§Ù„Ø© ÙˆØ§Ø­Ø¯Ø©
app.get('/api/warranties/:id', (req, res) => {
  try {
    const warranty = dataStore.getWarrantyById(req.params.id);
    if (!warranty) return res.status(404).json({ success: false, error: 'Ø§Ù„ÙƒÙØ§Ù„Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©' });
    res.json({ success: true, warranty });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ù†Ø´Ø§Ø¡ ÙƒÙØ§Ù„Ø© ÙŠØ¯ÙˆÙŠØ§Ù‹ (Ø¨Ø¯ÙˆÙ† ÙØ§ØªÙˆØ±Ø©)
app.post('/api/warranties/manual', requireAuth, async (req, res) => {
  try {
    const { customerName } = req.body;
    if (!customerName || !customerName.trim()) {
      return res.status(400).json({ success: false, error: 'Ø§Ø³Ù… Ø§Ù„Ø²Ø¨ÙˆÙ† Ù…Ø·Ù„ÙˆØ¨' });
    }
    const warranty = await dataStore.createManualWarranty(req.body);
    res.json({ success: true, warranty });
  } catch (err) {
    console.error('Manual warranty error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ù†Ø´Ø§Ø¡ ÙƒÙØ§Ù„Ø© ÙŠØ¯ÙˆÙŠØ§Ù‹ Ù„ÙØ§ØªÙˆØ±Ø© Ù…ÙˆØ¬ÙˆØ¯Ø©
app.post('/api/warranties/from-invoice/:invoiceId', requireAuth, async (req, res) => {
  try {
    const invoice = dataStore.getInvoiceById(req.params.invoiceId);
    if (!invoice) return res.status(404).json({ success: false, error: 'Ø§Ù„ÙØ§ØªÙˆØ±Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©' });
    const { durationMonths, customerAddress } = req.body;
    const warranty = await dataStore.createWarrantyFromInvoice(invoice, {
      durationMonths: durationMonths || 12,
      customerAddress: customerAddress || invoice.customerAddress || ''
    });
    res.json({ success: true, warranty });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ­Ø¯ÙŠØ« Ø¨ÙŠØ§Ù†Ø§Øª ÙƒÙØ§Ù„Ø© (Ù…Ø¯Ø© Ø§Ù„ÙƒÙØ§Ù„Ø©ØŒ Ø§Ù„Ø³ÙŠØ±ÙŠØ§Ù„ØŒ Ø§Ù„Ø¹Ù†ÙˆØ§Ù†)
app.patch('/api/warranties/:id', requireAuth, async (req, res) => {
  try {
    const updated = await dataStore.updateWarranty(req.params.id, req.body);
    if (!updated) return res.status(404).json({ success: false, error: 'Ø§Ù„ÙƒÙØ§Ù„Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©' });
    res.json({ success: true, warranty: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø­Ø°Ù ÙƒÙØ§Ù„Ø©
app.delete('/api/warranties/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await dataStore.deleteWarranty(req.params.id);
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø§Ù„Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ÙˆØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… (Settings & Telegram)
// -------------------------------------------------------------


// Ø¬Ù„Ø¨ Ø§Ù„Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª
app.get('/api/settings', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  try {
    const force = req.query.force === '1';
    const settings = typeof dataStore.getSettingsAsync === 'function'
      ? await dataStore.getSettingsAsync(force)
      : dataStore.getSettings();
    const auth = await authSecurity.resolveRequestAuth(req);
    const isAdmin = Boolean(auth.valid && auth.session && auth.session.role === 'admin');
    res.json({ success: true, settings: authSecurity.sanitizeSettingsForCaller(settings, isAdmin) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø­ÙØ¸ Ø§Ù„Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª
app.post('/api/settings', requireAdmin, async (req, res) => {
  try {
    const updated = await dataStore.saveSettings(req.body);
    const actor = authSecurity.getAuditActor(req);
    await dataStore.appendAuditLog({
      ...actor,
      action: 'SETTINGS_UPDATE',
      category: 'settings',
      details: { keys: Object.keys(req.body || {}) }
    });
    res.json({ success: true, settings: authSecurity.sanitizeSettingsForCaller(updated, true) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ÙØ­Øµ Ø§Ù„Ø§ØªØµØ§Ù„ Ù…Ø¹ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/telegram/test', async (req, res) => {
  try {
    const body = req.body || {};
    let telegramBotToken = typeof body.telegramBotToken === 'string' ? body.telegramBotToken.trim() : '';
    let telegramChatId = typeof body.telegramChatId === 'string' ? body.telegramChatId.trim() : '';
    let companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';

    if (!telegramBotToken || !telegramChatId) {
      const auth = await authSecurity.resolveRequestAuth(req);
      if (auth.valid && auth.session && auth.session.role === 'admin') {
        const saved = await getServerSettingsWithTelegram(true);
        if (!telegramBotToken) telegramBotToken = saved.telegramBotToken;
        if (!telegramChatId) telegramChatId = saved.telegramChatId;
        if (!companyName) companyName = String(saved.companyName || '').trim();
      }
    }

    const result = await telegramService.testConnection(
      telegramBotToken,
      telegramChatId,
      companyName || 'Ù†Ø¸Ø§Ù… Ø§Ù„ÙÙˆØ§ØªÙŠØ±'
    );
    res.json({ success: true, result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Ø¥Ø­ØµØ§Ø¦ÙŠØ§Øª Ù„ÙˆØ­Ø© Ø§Ù„ØªØ­ÙƒÙ… Ù…Ø¹ Ø¯Ø¹Ù… ÙÙ„Ø§ØªØ± Ø§Ù„Ù…Ø¯Ø© Ø§Ù„Ø²Ù…Ù†ÙŠØ© ÙˆØ­Ø³Ø§Ø¨ Ø±Ø£Ø³ Ø§Ù„Ù…Ø§Ù„ Ø§Ù„ÙƒÙ„ÙŠ Ù„Ù„Ù…Ø®Ø²ÙˆÙ†
app.get('/api/dashboard', async (req, res) => {
  try {
    const [invoices, products, receipts, suppliers, customers, orders] = await Promise.all([
      typeof dataStore.getInvoicesAsync === 'function' ? dataStore.getInvoicesAsync() : Promise.resolve(dataStore.getInvoices()),
      typeof dataStore.getProductsAsync === 'function' ? dataStore.getProductsAsync() : Promise.resolve(dataStore.getProducts()),
      typeof dataStore.getReceiptsAsync === 'function' ? dataStore.getReceiptsAsync() : Promise.resolve(dataStore.getReceipts()),
      typeof dataStore.getSuppliersAsync === 'function' ? dataStore.getSuppliersAsync() : Promise.resolve(dataStore.getSuppliers()),
      (typeof dataStore.getCustomersAsync === 'function' ? dataStore.getCustomersAsync() : Promise.resolve(dataStore.getCustomers())).catch(() => []),
      (typeof dataStore.getOrdersAsync === 'function' ? dataStore.getOrdersAsync() : Promise.resolve(typeof dataStore.getOrders === 'function' ? dataStore.getOrders() : [])).catch(() => [])
    ]);

    const pendingOrdersCount = Array.isArray(orders)
      ? orders.filter(o => o && (o.status === 'pending' || o.status === 'new')).length
      : 0;

    const period = (req.query.period || 'all').toLowerCase();
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;

    const stats = computeDashboardStats({
      invoices,
      products,
      receipts,
      suppliers,
      customers,
      pendingOrdersCount,
      period,
      startDate,
      endDate
    });

    res.json({
      success: true,
      stats
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ­Ø¯ÙŠØ« ÙƒÙ…ÙŠØ§Øª Ø§Ù„Ø¬Ø±Ø¯ Ø¯ÙØ¹Ø©Ù‹ ÙˆØ§Ø­Ø¯Ø©
app.post('/api/inventory/update', requireAuth, async (req, res) => {
  try {
    const { updates, editorName: rawEditorName } = req.body;
    const editorName = (req.authSession && req.authSession.role !== 'admin')
      ? req.authSession.userName
      : (rawEditorName || req.authSession?.userName || 'موظف الجرد');
    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ success: false, error: 'لا توجد بيانات للتحديث' });
    }
    const result = await dataStore.updateInventoryBulk(updates, editorName);
    const invActor = authSecurity.getAuditActor(req, editorName);
    if (result.changedCount > 0) {
      await dataStore.appendAuditLog({
        ...invActor,
        action: 'INVENTORY_BULK_UPDATE',
        category: 'inventory',
        details: {
          changedCount: result.changedCount,
          sample: (result.changes || []).slice(0, 8).map(c => ({ name: c.name, from: c.oldStock, to: c.newStock }))
        }
      });
    }

    // Ø¥Ø´Ø¹Ø§Ø± ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¥Ø¬Ø±Ø§Ø¡ Ø§Ù„Ø¬Ø±Ø¯ Ù…Ø¹ ØªÙØ§ØµÙŠÙ„ Ø§Ù„ØªØ¹Ø¯ÙŠÙ„Ø§Øª Ø§Ù„ØªÙŠ Ø­ØµÙ„Øª Ø¨ØªÙ†Ø³ÙŠÙ‚ HTML ÙˆØ§Ø¶Ø­
    const settings = dataStore.getSettings();
    if (settings.telegramBotToken && settings.telegramChatId && result.changedCount > 0) {
      try {
        const telegramService = require('./telegramService');
        await telegramService.sendInventoryUpdateNotification(result, editorName, settings);
      } catch (e) {
        console.error('Telegram inventory notification error:', e.message);
      }
    }

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ ØªÙ‚Ø±ÙŠØ± Ù†ØªØ§Ø¦Ø¬ Ø§Ù„Ø¬Ø±Ø¯ Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/inventory/send-report-telegram', async (req, res) => {
  try {
    const { title, searchQuery, category, brand, summary, items } = req.body;
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
    const reportTitle = title || 'ØªÙ‚Ø±ÙŠØ± Ø¬Ø±Ø¯ Ø§Ù„Ù…Ø®Ø²ÙˆÙ†';

    let filterDesc = 'ÙƒØ§Ù…Ù„ Ø§Ù„Ù…Ø®Ø²ÙˆÙ†';
    if (searchQuery) filterDesc = `Ù†ØªØ§Ø¦Ø¬ Ø§Ù„Ø¨Ø­Ø« Ø¹Ù†: "${searchQuery}"`;
    else if (category && category !== 'all') filterDesc = `Ù‚Ø³Ù…: ${category}`;
    else if (brand && brand !== 'all') filterDesc = `Ù…Ø§Ø±ÙƒØ©: ${brand}`;

    let itemsText = '';
    (items || []).slice(0, 30).forEach((item, idx) => {
      const stock = parseInt(item.stock) || 0;
      const cost = parseFloat(item.costPrice) || 0;
      const totalCost = stock * cost;
      const zeroTag = stock === 0 ? ' [âš ï¸ Ù†Ø§ÙØ¯]' : '';

      itemsText += `â–«ï¸ *${idx + 1}. ${item.name}* ${item.code ? `(#${item.code})` : ''}${zeroTag}\n` +
        `   Ø§Ù„ÙƒÙ…ÙŠØ©: *${stock}* | Ø§Ù„ØªÙƒÙ„ÙØ©: ${cost.toLocaleString('en-US')} ${cur} (Ø¥Ø¬Ù…Ø§Ù„ÙŠ: *${totalCost.toLocaleString('en-US')}*)\n`;
    });

    if ((items || []).length > 30) {
      itemsText += `\n... ÙˆØ¨Ø§Ù‚ÙŠ ${items.length - 30} ØµÙ†ÙØ§Ù‹ Ø¢Ø®Ø± Ø¶Ù…Ù† Ù†ØªØ§Ø¦Ø¬ Ø§Ù„ØªÙ‚Ø±ÙŠØ±.`;
    }

    const msg =
      `ðŸ“Š *${reportTitle} - ${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}*\n` +
      `â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”\n` +
      `ðŸ” Ù†Ø·Ø§Ù‚ Ø§Ù„ØªÙ‚Ø±ÙŠØ±: *${filterDesc}*\n` +
      `ðŸ“¦ Ø¹Ø¯Ø¯ Ø§Ù„Ø£ØµÙ†Ø§Ù: *${summary?.count || (items || []).length} ØµÙ†Ù*\n` +
      `ðŸ”¢ Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø§Ù„Ù‚Ø·Ø¹: *${(summary?.totalUnits || 0).toLocaleString('en-US')} Ù‚Ø·Ø¹Ø©*\n` +
      `ðŸ’° Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø±Ø£Ø³ Ø§Ù„Ù…Ø§Ù„: *${(summary?.totalCapital || 0).toLocaleString('en-US')} ${cur}*\n` +
      `âš ï¸ Ø£ØµÙ†Ø§Ù Ù†Ø§ÙØ¯Ø© (0): *${summary?.zeroCount || 0} ØµÙ†Ù*\n` +
      `ðŸ• ÙˆÙ‚Øª Ø§Ù„ØªÙ‚Ø±ÙŠØ±: ${formatServerDateTime(new Date())}\n` +
      `â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”\n` +
      `ðŸ“‹ *Ø¬Ø¯ÙˆÙ„ Ø§Ù„Ø£ØµÙ†Ø§Ù ÙˆØ§Ù„ØªÙƒÙ„ÙØ©:*\n` +
      itemsText;

    const telegramService = require('./telegramService');
    const result = await telegramService.sendRawMessage(settings.telegramBotToken, settings.telegramChatId, msg);

    if (result.ok) {
      res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„ØªÙ‚Ø±ÙŠØ± Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'ØªØ¹Ø°Ø± Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„ØªÙ‚Ø±ÙŠØ± Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…' });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ Ø§Ø³ØªÙ…Ø§Ø±Ø© ÙƒØ´Ù Ø§Ù„Ø¬Ø±Ø¯ Ø§Ù„ÙØ¹Ù„ÙŠ Ù„Ù„Ù…ÙˆØ¸ÙÙŠÙ† (ÙŠØ¯ÙˆÙŠ) Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… ÙƒÙ…Ù„Ù Excel Ø§Ø­ØªØ±Ø§ÙÙŠ
app.post('/api/inventory/send-stocktake-excel-telegram', async (req, res) => {
  try {
    const { items, scopeLabel, sizeLabel } = req.body;
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… (Bot Token Ø£Ùˆ Chat ID) Ø¨Ø¹Ø¯' });
    }

    const XLSX = require('xlsx');
    const telegramService = require('./telegramService');

    const productList = Array.isArray(items) && items.length > 0 ? items : dataStore.getProducts();
    const headers = [
      '#',
      'Ø±Ù‚Ù… Ø§Ù„ØµÙ†Ù (Ø§Ù„ÙƒÙˆØ¯)',
      'Ø§Ø³Ù… Ø§Ù„ØµÙ†Ù ÙˆØ§Ù„Ù…ÙˆØ§ØµÙØ§Øª',
      'Ø§Ù„Ù…Ø§Ø±ÙƒØ©',
      'Ø§Ù„Ù‚Ø³Ù… Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠ',
      'Ø§Ù„ÙƒÙ…ÙŠØ© Ø§Ù„Ø­Ø§Ù„ÙŠØ© Ø¨Ø§Ù„Ù†Ø¸Ø§Ù…',
      'Ø§Ù„ÙƒÙ…ÙŠØ© Ø§Ù„ÙØ¹Ù„ÙŠØ© (Ø§Ù„Ø¬Ø¯ÙŠØ¯Ø©) âœï¸',
      'Ù…Ù„Ø§Ø­Ø¸Ø§Øª / ÙØ±ÙˆÙ‚Ø§Øª'
    ];

    const rows = [headers];
    let totalStock = 0;

    productList.forEach((p, idx) => {
      const stock = parseInt(p.stock) || 0;
      totalStock += stock;
      rows.push([
        idx + 1,
        p.code || '',
        p.name || '',
        p.brand || '',
        p.mainCategory || p.category || 'Ø£Ø®Ø±Ù‰',
        stock,
        '',
        ''
      ]);
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 16 },
      { wch: 45 },
      { wch: 15 },
      { wch: 22 },
      { wch: 18 },
      { wch: 25 },
      { wch: 25 }
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'ÙƒØ´Ù Ø§Ù„Ø¬Ø±Ø¯ Ø§Ù„ÙØ¹Ù„ÙŠ Ù„Ù„Ù…ÙˆØ¸ÙÙŠÙ†');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    const now = new Date();
    const dateFormatted = now.getDate() + '-' + (now.getMonth() + 1) + '-' + now.getFullYear();
    const fileName = 'ÙƒØ´Ù_Ø¬Ø±Ø¯_Ø§Ù„Ù…ÙˆØ¸ÙÙŠÙ†_ÙŠØ¯ÙˆÙŠ_' + dateFormatted + '.xlsx';

    const caption = 
      'ðŸ“‹ <b>Ø§Ø³ØªÙ…Ø§Ø±Ø© ÙƒØ´Ù Ø¬Ø±Ø¯ Ø§Ù„Ù…Ø®Ø²ÙˆÙ† Ø§Ù„ÙØ¹Ù„ÙŠ Ù„Ù„Ù…ÙˆØ¸ÙÙŠÙ† (Ù…Ù„Ù Excel Ø¬Ø§Ù‡Ø² Ù„Ù„ØªØ¹Ø¨Ø¦Ø©)</b>\n' +
      'ðŸ¢ <b>' + (settings.companyName || 'Ù…Ø¹Ø±Ø¶ Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©') + '</b>\n' +
      'â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”\n' +
      'ðŸ“¦ <b>Ø§Ù„Ù†Ø·Ø§Ù‚:</b> ' + (scopeLabel || 'ÙƒØ§Ù…Ù„ Ø§Ù„Ù…Ø®Ø²ÙˆÙ†') + '\n' +
      'ðŸ”¢ <b>Ø¹Ø¯Ø¯ Ø§Ù„Ø£ØµÙ†Ø§Ù:</b> <b>' + productList.length.toLocaleString('en-US') + ' ØµÙ†Ù</b>\n' +
      'ðŸ“Š <b>Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø§Ù„Ù‚Ø·Ø¹ Ø¨Ø§Ù„Ù†Ø¸Ø§Ù…:</b> <b>' + totalStock.toLocaleString('en-US') + ' Ù‚Ø·Ø¹Ø©</b>\n' +
      'ðŸ“ <b>Ø­Ø¬Ù… Ø§Ù„ÙƒØ´Ù:</b> ' + (sizeLabel || 'Ù‚ÙŠØ§Ø³ÙŠ') + '\n' +
      'ðŸ• <b>Ø§Ù„ÙˆÙ‚Øª ÙˆØ§Ù„ØªØ§Ø±ÙŠØ®:</b> ' + formatServerDateTime(now) + '\n' +
      '<i>ðŸ“Ž Ù…Ø±ÙÙ‚ Ù…Ù„Ù ÙƒØ´Ù Ø§Ù„Ø¬Ø±Ø¯ Ø¨ØµÙŠØºØ© Excel ÙŠØ­ØªÙˆÙŠ Ø¹Ù„Ù‰ ÙƒØ§ÙØ© Ø§Ù„Ø£Ø¹Ù…Ø¯Ø© ÙˆØ§Ù„Ø®Ø§Ù†Ø§Øª Ø§Ù„Ù…Ø®ØµØµØ© Ù„Ù„ØªØ¹Ø¨Ø¦Ø© Ø§Ù„ÙŠØ¯ÙˆÙŠØ©.</i>';

    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      buffer,
      fileName,
      caption,
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ ÙƒØ´Ù Ø§Ù„Ø¬Ø±Ø¯ Excel Ø¨Ù†Ø¬Ø§Ø­ Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'ØªØ¹Ø°Ø± Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ù…Ù„Ù Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…' });
    }
  } catch (err) {
    console.error('Error in send-stocktake-excel-telegram:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ Ù…Ù„Ù PDF Ø§Ù„ÙØ¹Ù„ÙŠ Ù„ØªÙ‚Ø±ÙŠØ± Ø§Ù„Ø¬Ø±Ø¯ Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/inventory/send-pdf-telegram', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø§Ø³ØªÙ„Ø§Ù… Ù…Ù„Ù Ø§Ù„Ù€ PDF' });
    }

    const { scope, totalUnits, totalCapital, zeroCount, itemCount, title } = req.body;
    const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
    const reportTitle = title || 'ØªÙ‚Ø±ÙŠØ± Ø¬Ø±Ø¯ Ø§Ù„Ù…Ø®Ø²ÙˆÙ† ÙˆØ±Ø£Ø³ Ø§Ù„Ù…Ø§Ù„';

    const caption = 
`ðŸ“„ <b>${reportTitle} (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ Ù…Ø±ÙÙ‚)</b>
ðŸ¢ <b>${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
ðŸ” <b>Ù†Ø·Ø§Ù‚ Ø§Ù„Ø¬Ø±Ø¯:</b> ${scope || 'Ù†ØªØ§Ø¦Ø¬ Ø§Ù„Ø¨Ø­Ø« Ø§Ù„Ø­Ø§Ù„ÙŠØ©'}
ðŸ“¦ <b>Ø¹Ø¯Ø¯ Ø§Ù„Ø£ØµÙ†Ø§Ù:</b> <b>${itemCount || 0} ØµÙ†Ù</b>
ðŸ”¢ <b>Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø§Ù„Ù‚Ø·Ø¹:</b> <b>${Number(totalUnits || 0).toLocaleString('en-US')} Ù‚Ø·Ø¹Ø©</b>
ðŸ’° <b>Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø±Ø£Ø³ Ø§Ù„Ù…Ø§Ù„:</b> <b>${Number(totalCapital || 0).toLocaleString('en-US')} ${cur}</b>
âš ï¸ <b>Ø£ØµÙ†Ø§Ù Ù†Ø§ÙØ¯Ø© (0):</b> <b>${zeroCount || 0} ØµÙ†Ù</b>
ðŸ• <b>ÙˆÙ‚Øª Ø¥ØµØ¯Ø§Ø± Ø§Ù„ØªÙ‚Ø±ÙŠØ±:</b> ${formatServerDateTime(new Date())}
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
<i>ðŸ“Ž ØªØ¬Ø¯ÙˆÙ† Ø£Ø¹Ù„Ø§Ù‡ Ù…Ù„Ù Ø§Ù„Ù€ PDF Ø§Ù„ÙƒØ§Ù…Ù„ Ù„Ø¬Ø±Ø¯ Ø§Ù„Ù…Ø®Ø²ÙˆÙ†ØŒ Ø¬Ø§Ù‡Ø² Ù„Ù„Ù…Ø¹Ø§ÙŠÙ†Ø© ÙˆØ§Ù„ØªØ­Ù…ÙŠÙ„ ÙˆØ§Ù„Ø·Ø¨Ø§Ø¹Ø©.</i>`;

    const fileName = req.file.originalname || `ØªÙ‚Ø±ÙŠØ±_Ø¬Ø±Ø¯_${Date.now()}.pdf`;
    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      req.file.buffer,
      fileName,
      caption,
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ù…Ù„Ù Ø§Ù„Ù€ PDF Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'ØªØ¹Ø°Ø± Ø¥Ø±Ø³Ø§Ù„ Ù…Ù„Ù Ø§Ù„Ù€ PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…' });
    }
  } catch (err) {
    console.error('Error sending PDF to telegram:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ Ø£ÙŠ Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ (ÙØ§ØªÙˆØ±Ø©ØŒ Ø³Ù†Ø¯ Ù‚Ø¨Ø¶ØŒ Ù…Ø­Ø¶Ø± Ø¬Ø±Ø¯ØŒ ØªÙ‚Ø±ÙŠØ± Ù…Ø§Ù„ÙŠØŒ ØªÙ‚Ø±ÙŠØ± Ù…Ø®Ø²ÙˆÙ†) Ù…Ø¨Ø§Ø´Ø±Ø© Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/telegram/send-pdf-document', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… (Bot Token Ø£Ùˆ Chat ID) Ø¨Ø¹Ø¯' });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø§Ø³ØªÙ„Ø§Ù… Ù…Ù„Ù Ø§Ù„Ù€ PDF' });
    }

    const { fileName, caption } = req.body;
    const resolvedFileName = fileName || req.file.originalname || `document_${Date.now()}.pdf`;

    console.log(`[Telegram PDF API] Sending document "${resolvedFileName}", buffer size: ${req.file.buffer.length} bytes`);

    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      req.file.buffer,
      resolvedFileName,
      caption || 'ðŸ“Ž Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ Ù…Ø±ÙÙ‚ Ù…Ù† Ø§Ù„Ù†Ø¸Ø§Ù…',
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ù…Ù„Ù Ø§Ù„Ù€ PDF Ø§Ù„Ø±Ø³Ù…ÙŠ Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'ØªØ¹Ø°Ø± Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ù…Ù„Ù Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…' });
    }
  } catch (err) {
    console.error('Error sending document to telegram:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø³Ù†Ø¯Ø§Øª Ø§Ù„Ù‚Ø¨Ø¶ (Receipts)
// -------------------------------------------------------------

// Ø¬Ù„Ø¨ Ø¬Ù…ÙŠØ¹ Ø§Ù„Ø³Ù†Ø¯Ø§Øª
app.get('/api/receipts', async (req, res) => {
  try {
    if (typeof dataStore.getReceiptChecksMapAsync === 'function') {
      await dataStore.getReceiptChecksMapAsync().catch(() => {});
    }
    const { page, limit, type, search, from, to, sortOrder, full, direct } = req.query;
    if ((page !== undefined || limit !== undefined) && typeof dataStore.queryReceiptsPaginated === 'function') {
      const result = await dataStore.queryReceiptsPaginated({
        page: page || 1,
        limit: limit || 50,
        type: type || 'all',
        search: search || '',
        from: from || '',
        to: to || '',
        sortOrder: sortOrder || 'desc',
        full: full === '1',
        direct: direct === '1'
      });
      return res.json({ success: true, receipts: result.items, pagination: result.pagination });
    }

    const rawReceipts = typeof dataStore.getReceiptsAsync === 'function'
      ? await dataStore.getReceiptsAsync()
      : dataStore.getReceipts();
    const slimFn = typeof dataStore.slimReceiptForList === 'function'
      ? (r => dataStore.slimReceiptForList(r, { full: full === '1' }))
      : (r => r);
    const receipts = rawReceipts.map(slimFn);
    res.json({ success: true, receipts, total: receipts.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ù†Ø´Ø§Ø¡ Ø³Ù†Ø¯ Ù‚Ø¨Ø¶ Ø¬Ø¯ÙŠØ¯
app.post('/api/receipts', requireAuth, async (req, res) => {
  try {
    const {
      employeeName: rawEmployeeName,
      customerName,
      customerPhone,
      customerId,
      customerSystemNumber,
      previousBalance,
      remainingBalance,
      isSupplier,
      accountType,
      amount,
      cashAmount,
      checkAmount,
      checks,
      description,
      notes,
      paymentMethod
    } = req.body;

    const employeeName = (req.authSession && req.authSession.role !== 'admin')
      ? req.authSession.userName
      : (rawEmployeeName || req.authSession?.userName || '');

    if (!employeeName || !employeeName.trim()) {
      return res.status(400).json({ success: false, error: 'Ø§Ø³Ù… Ø§Ù„Ù…ÙˆØ¸Ù Ù…Ø·Ù„ÙˆØ¨' });
    }
    if (!customerName || !customerName.trim()) {
      return res.status(400).json({ success: false, error: 'Ø§Ø³Ù… Ø§Ù„Ø²Ø¨ÙˆÙ† Ù…Ø·Ù„ÙˆØ¨' });
    }
    if (!amount || parseFloat(amount) <= 0) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ù…Ø¨Ù„Øº ÙŠØ¬Ø¨ Ø£Ù† ÙŠÙƒÙˆÙ† Ø£ÙƒØ¨Ø± Ù…Ù† ØµÙØ±' });
    }

    // â”€â”€â”€ ÙØ­Øµ ØªÙƒØ±Ø§Ø± Ø§Ù„Ø·Ù„Ø¨ (Idempotency) â”€â”€â”€
    const parsedAmount = parseFloat(amount) || 0;
    const normMethod = String(paymentMethod || 'cash').toLowerCase();
    const parsedCashAmt = cashAmount !== undefined ? Math.max(0, parseFloat(cashAmount) || 0) : (normMethod === 'cash' ? parsedAmount : 0);
    const parsedCheckAmt = checkAmount !== undefined ? Math.max(0, parseFloat(checkAmount) || 0) : (normMethod === 'check' ? parsedAmount : 0);
    const involvesChecks = normMethod === 'check' || normMethod === 'mixed' || parsedCheckAmt > 0;
    if (normMethod === 'mixed' && parsedCheckAmt <= 0) {
      return res.status(400).json({
        success: false,
        error: 'في السند المختلط (كاش + شيك) يجب أن يكون مبلغ الشيكات أكبر من صفر'
      });
    }
    const sanitizedChecks = Array.isArray(checks)
      ? checks.map(ch => dataStore.sanitizeCheckRecord(ch)).filter(Boolean)
      : [];
    if (involvesChecks && !Boolean(isSupplier || accountType === 'supplier') && sanitizedChecks.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'CHECK_IMAGES_REQUIRED',
        error: 'يجب إرفاق صورة كل شيك في نافذة الشيكات قبل حفظ سند القبض.'
      });
    }

    const receiptFingerprint = generateReceiptFingerprint(req.body);
    const receiptIdem = checkIdempotency(receiptFingerprint);
    if (receiptIdem.isDuplicate) {
      if (receiptIdem.status === 'completed') return res.json(receiptIdem.response);
      return res.status(429).json({ success: false, error: 'Ø·Ù„Ø¨ Ù…Ù…Ø§Ø«Ù„ Ù‚ÙŠØ¯ Ø§Ù„Ù…Ø¹Ø§Ù„Ø¬Ø© Ø­Ø§Ù„ÙŠØ§Ù‹ØŒ ÙŠØ±Ø¬Ù‰ Ø§Ù„Ø§Ù†ØªØ¸Ø§Ø± Ù„Ø­Ø¸Ø© Ø«Ù… Ø§Ù„Ù…Ø­Ø§ÙˆÙ„Ø© Ù…Ø±Ø© ÙˆØ§Ø­Ø¯Ø© ÙÙ‚Ø·' });
    }
        const receipt = await dataStore.createReceipt({
      employeeName,
      customerName,
      customerPhone,
      customerId,
      customerSystemNumber,
      previousBalance,
      remainingBalance,
      isSupplier,
      accountType,
      amount: parsedAmount,
      cashAmount: parsedCashAmt,
      checkAmount: parsedCheckAmt,
      checks: sanitizedChecks,
      description,
      notes,
      paymentMethod: normMethod
    });

    // Ø¥Ø´Ø¹Ø§Ø± ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ù„Ù„Ø³Ù†Ø¯ Ø¨ØªÙ†Ø³ÙŠÙ‚ ÙˆØ§Ø¶Ø­
    const settings = await getServerSettingsWithTelegram();
    if (settings.telegramBotToken && settings.telegramChatId) {
      try {
        await telegramService.sendReceiptNotification(receipt, settings);
      } catch (e) {
        console.error('Telegram receipt notification error:', e.message);
      }
    }

    resolveIdempotency(receiptFingerprint, { success: true, receipt });
    const rcpActor = authSecurity.getAuditActor(req, employeeName);
    await dataStore.appendAuditLog({
      ...rcpActor,
      action: 'RECEIPT_CREATE',
      category: 'vouchers',
      targetId: receipt.id,
      targetLabel: `#${receipt.receiptNumber} — ${customerName}`,
      details: { amount, paymentMethod, isSupplier: Boolean(isSupplier || accountType === 'supplier') }
    });
    res.json({ success: true, receipt });
  } catch (err) {
    if (typeof receiptFingerprint !== 'undefined') releaseIdempotency(receiptFingerprint);
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø¯Ù„ÙŠÙ„ Ø¯ÙŠÙˆÙ† ÙˆØ£Ø±ØµØ¯Ø© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† (Customers & Debts)
// -------------------------------------------------------------

// Ø¬Ù„Ø¨ Ø¬Ù…ÙŠØ¹ Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙˆØ§Ù„Ø£Ø±ØµØ¯Ø© (Ù…Ø¹ Ø¥Ù…ÙƒØ§Ù†ÙŠØ© ØªØ¶Ù…ÙŠÙ† Ø§Ù„Ù…ÙˆØ±Ø¯ÙŠÙ† ÙƒØ­Ø³Ø§Ø¨Ø§Øª)
app.get('/api/customers', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  try {
    const force = req.query.force === '1' || req.query.refresh === '1';
    const includeHistory = req.query.includeHistory === '1' || req.query.full === '1';
    const slimFn = typeof dataStore.slimCustomerForList === 'function'
      ? (c => dataStore.slimCustomerForList(c, { includeHistory }))
      : (c => c);

    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    if (hasPaging && req.query.includeSuppliers !== 'true' && req.query.allAccounts !== 'true' && typeof dataStore.queryCustomersPaginated === 'function') {
      const result = await dataStore.queryCustomersPaginated({
        page: req.query.page || 1,
        limit: req.query.limit || 50,
        search: req.query.search || '',
        includeHistory,
        direct: req.query.direct === '1'
      });
      const customers = result.items.map(c => ({
        ...c,
        accountType: 'customer',
        isSupplier: false,
        systemNumber: c.systemNumber || c.shamelCode || ''
      }));
      return res.json({ success: true, customers, pagination: result.pagination });
    }

    const rawList = typeof dataStore.getCustomersAsync === 'function' ? await dataStore.getCustomersAsync(force) : dataStore.getCustomers();
    const customers = rawList.map(c => slimFn({
      ...c,
      accountType: 'customer',
      isSupplier: false,
      systemNumber: c.systemNumber || c.shamelCode || ''
    }));

    if (req.query.includeSuppliers === 'true' || req.query.allAccounts === 'true') {
      const rawSuppList = typeof dataStore.getSuppliersAsync === 'function' ? await dataStore.getSuppliersAsync(force) : dataStore.getSuppliers();
      const suppliers = rawSuppList.map(s => {
        const rawBal = parseFloat(s.balance) || 0;
        return slimFn({
          id: s.id,
          systemNumber: s.shamelCode || s.systemNumber || '',
          shamelCode: s.shamelCode,
          name: s.name,
          phone: s.phone || s.mobile || '',
          balance: s.shamelBalance !== undefined ? s.shamelBalance : rawBal,
          notes: s.notes || (rawBal !== 0 ? `مستحق دائن للمورد: ${rawBal.toLocaleString('en-US')} شيكل` : ''),
          accountType: 'supplier',
          isSupplier: true,
          isStopped: Boolean(s.isStopped),
          lastBalanceDiffDate: s.lastBalanceDiffDate || null,
          lastBalanceChangeDate: s.lastBalanceChangeDate || null,
          previousBalance: s.previousBalance,
          balanceDifference: s.balanceDifference,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          syncedAt: s.syncedAt,
          syncedBy: s.syncedBy,
          source: s.source
        });
      });
      return res.json({
        success: true,
        customers: [...customers, ...suppliers],
        totalCustomers: customers.length,
        totalSuppliers: suppliers.length
      });
    }

    res.json({ success: true, customers, total: customers.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/suppliers', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  try {
    const force = req.query.force === '1' || req.query.refresh === '1';
    const includeHistory = req.query.includeHistory === '1' || req.query.full === '1';
    const slimFn = typeof dataStore.slimCustomerForList === 'function'
      ? (s => dataStore.slimCustomerForList(s, { includeHistory }))
      : (s => s);

    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    if (hasPaging && typeof dataStore.querySuppliersPaginated === 'function') {
      const result = await dataStore.querySuppliersPaginated({
        page: req.query.page || 1,
        limit: req.query.limit || 50,
        search: req.query.search || '',
        includeHistory,
        direct: req.query.direct === '1'
      });
      const suppliers = result.items.map(s => {
        const displayBal = s.shamelBalance !== undefined ? s.shamelBalance : (parseFloat(s.balance) || 0);
        return Object.assign({}, s, { balance: displayBal });
      });
      return res.json({ success: true, suppliers, pagination: result.pagination });
    }

    const rawSuppList = typeof dataStore.getSuppliersAsync === 'function' ? await dataStore.getSuppliersAsync(force) : dataStore.getSuppliers();
    const suppliers = rawSuppList.map(function(s) {
      var displayBal = s.shamelBalance !== undefined ? s.shamelBalance : (parseFloat(s.balance) || 0);
      return slimFn(Object.assign({}, s, { balance: displayBal }));
    });
    res.json({ success: true, suppliers, total: suppliers.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø¶Ø§ÙØ© Ø£Ùˆ ØªØ¹Ø¯ÙŠÙ„ Ø²Ø¨ÙˆÙ†
app.post('/api/customers', requireAuth, async (req, res) => {
  try {
    const { id, systemNumber, name, phone, balance, notes } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'Ø§Ø³Ù… Ø§Ù„Ø²Ø¨ÙˆÙ† Ù…Ø·Ù„ÙˆØ¨' });
    }
    const saved = await dataStore.saveCustomer({ id, systemNumber, name, phone, balance, notes });
    res.json({ success: true, customer: saved });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø§Ø³ØªÙŠØ±Ø§Ø¯ Ø¬Ù…Ø§Ø¹ÙŠ Ù…Ù† CSV
app.post('/api/customers/bulk', requireAdmin, async (req, res) => {
  try {
    const { customers } = req.body;
    if (!Array.isArray(customers) || customers.length === 0) {
      return res.status(400).json({ success: false, error: 'Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙØ§Ø±ØºØ©' });
    }
    const result = await dataStore.importCustomersBulk(customers);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø§Ø³ØªÙŠØ±Ø§Ø¯ Ù…Ù„Ù Excel Ø£Ùˆ CSV Ù„Ù„Ø²Ø¨Ø§Ø¦Ù†
app.post('/api/customers/upload-excel', requireAdmin, pdfUpload.single('file'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø§Ø³ØªÙ„Ø§Ù… Ø£ÙŠ Ù…Ù„Ù' });
    }

    const parsed = excelParser.parseCustomerExcel(req.file.buffer);
    if (!parsed || !parsed.customers || parsed.customers.length === 0) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø§Ù„Ø¹Ø«ÙˆØ± Ø¹Ù„Ù‰ Ø£ÙŠ Ø²Ø¨Ø§Ø¦Ù† ØµØ§Ù„Ø­ÙŠÙ† Ø¯Ø§Ø®Ù„ Ø§Ù„Ù…Ù„Ù' });
    }

    if (req.query.preview === 'true' || req.body.preview === 'true') {
      return res.json({
        success: true,
        isPreview: true,
        parsedCount: parsed.count,
        summary: parsed.summary,
        sample: parsed.customers.slice(0, 10),
        message: `ØªÙ… ØªØ­Ù„ÙŠÙ„ Ø§Ù„Ù…Ù„Ù Ø¨Ù†Ø¬Ø§Ø­! ØªÙ… Ø§Ù„Ø¹Ø«ÙˆØ± Ø¹Ù„Ù‰ ${parsed.count} Ø²Ø¨ÙˆÙ†.`
      });
    }

    const result = await dataStore.importCustomersBulk(parsed.customers);

    res.json({
      success: true,
      imported: result.imported,
      updated: result.updated,
      total: result.total,
      parsedCount: parsed.count,
      summary: parsed.summary,
      message: `ØªÙ… Ø¨Ù†Ø¬Ø§Ø­ Ø§Ø³ØªÙŠØ±Ø§Ø¯ ÙˆØªØ­Ø¯ÙŠØ« ${parsed.count} Ø²Ø¨ÙˆÙ† Ù…Ø¹ Ø£Ø±ØµØ¯ØªÙ‡Ù… Ø¨Ø§Ù„Ù†Ø¸Ø§Ù…!`
    });
  } catch (err) {
    console.error('Excel upload error:', err);
    res.status(400).json({ success: false, error: 'Ø®Ø·Ø£ ÙÙŠ Ù…Ø¹Ø§Ù„Ø¬Ø© Ù…Ù„Ù Ø§Ù„Ø¥ÙƒØ³Ù„: ' + err.message });
  }
});

// ØªØ­Ù…ÙŠÙ„ Ù†Ù…ÙˆØ°Ø¬ Excel ÙØ§Ø±Øº Ø§Ø³ØªØ±Ø´Ø§Ø¯ÙŠ Ù„ØªØ¹Ø¨Ø¦Ø© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†
app.get('/api/customers/download-template', (req, res) => {
  try {
    const buffer = excelParser.generateCustomerTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const safeName = encodeURIComponent('Ù†Ù…ÙˆØ°Ø¬_Ø§Ø³ØªÙŠØ±Ø§Ø¯_Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†.xlsx');
    res.setHeader('Content-Disposition', `attachment; filename="customers_template.xlsx"; filename*=UTF-8''${safeName}`);
    res.send(buffer);
  } catch (err) {
    console.error('Template download error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ù„Ø¨ ÙƒØ´Ù Ø­Ø³Ø§Ø¨ Ø²Ø¨ÙˆÙ† ØªÙØµÙŠÙ„ÙŠ
// جلب كشف حساب مورد تفصيلي
app.get('/api/suppliers/:id/statement', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  try {
    if (typeof dataStore.getReceiptChecksMapAsync === 'function') {
      await dataStore.getReceiptChecksMapAsync().catch(() => {});
    }
    if (dataStore.getSuppliers().length === 0 && typeof dataStore.getSuppliersAsync === 'function') {
      await Promise.allSettled([
        dataStore.getSuppliersAsync(),
        typeof dataStore.getInvoicesAsync === 'function' ? dataStore.getInvoicesAsync() : Promise.resolve(),
        typeof dataStore.getReceiptsAsync === 'function' ? dataStore.getReceiptsAsync() : Promise.resolve()
      ]);
    }
    const fromDate = req.query.from || null;
    const toDate = req.query.to || null;
    const sortOrder = req.query.sort || 'desc';
    const filterType = req.query.type || 'all';
    const statement = dataStore.getSupplierStatement(req.params.id, { fromDate, toDate, sortOrder, filterType });
    if (!statement) {
      return res.status(404).json({ success: false, error: 'المورد غير موجود' });
    }
    res.json({ success: true, statement });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/customers/:id/statement', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  try {
    if (typeof dataStore.getReceiptChecksMapAsync === 'function') {
      await dataStore.getReceiptChecksMapAsync().catch(() => {});
    }
    if (dataStore.getCustomers().length === 0 && typeof dataStore.getCustomersAsync === 'function') {
      await Promise.allSettled([
        dataStore.getCustomersAsync(),
        typeof dataStore.getSuppliersAsync === 'function' ? dataStore.getSuppliersAsync() : Promise.resolve(),
        typeof dataStore.getInvoicesAsync === 'function' ? dataStore.getInvoicesAsync() : Promise.resolve(),
        typeof dataStore.getReceiptsAsync === 'function' ? dataStore.getReceiptsAsync() : Promise.resolve()
      ]);
    }
    const fromDate = req.query.from || null;
    const toDate = req.query.to || null;
    const sortOrder = req.query.sort || 'desc'; // 'asc' or 'desc'
    const filterType = req.query.type || 'all'; // 'all','invoices','vouchers','receipts','payments'
    const statement = dataStore.getCustomerStatement(req.params.id, { fromDate, toDate, sortOrder, filterType });
    if (!statement) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„Ø²Ø¨ÙˆÙ† ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }
    res.json({ success: true, statement });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ ÙƒØ´Ù Ø­Ø³Ø§Ø¨ Ø§Ù„Ø²Ø¨ÙˆÙ† Ø§Ù„Ø±Ø³Ù…ÙŠ Ù…Ø¹ Ù…Ù„Ù PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/customers/:id/send-statement-telegram', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    const statement = dataStore.getCustomerStatement(req.params.id);
    if (!statement) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„Ø²Ø¨ÙˆÙ† ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }

    // 1. Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ø±Ø³Ø§Ù„Ø© Ø§Ù„Ù†ØµÙŠØ©
    await telegramService.sendCustomerStatementNotification(statement.customer, statement.summary, settings);

    // 2. Ø¥Ø±ÙØ§Ù‚ Ù…Ù„Ù PDF
    if (req.file && req.file.buffer) {
      const fileName = req.file.originalname || `ÙƒØ´Ù_Ø­Ø³Ø§Ø¨_${statement.customer.name.replace(/\s+/g, '_')}.pdf`;
      const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
      const bal = parseFloat(statement.customer.balance) || 0;
      const balText = bal > 0 ? `Ø¯ÙŠÙ† Ø¹Ù„ÙŠÙ‡: ${bal.toLocaleString('en-US')} ${cur}` : (bal < 0 ? `Ø±ØµÙŠØ¯ Ù„Ù‡: ${Math.abs(bal).toLocaleString('en-US')} ${cur}` : `Ø±ØµÙŠØ¯ Ø®Ø§Ù„Øµ`);

      const caption = 
`ðŸ“„ <b>ÙƒØ´Ù Ø­Ø³Ø§Ø¨ ØªÙØµÙŠÙ„ÙŠ Ù…Ø¹ØªÙ…Ø¯ (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ)</b>
ðŸ¢ <b>${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
ðŸ‘¤ <b>Ø§Ù„Ø²Ø¨ÙˆÙ†:</b> ${statement.customer.name} (Ø­Ø³Ø§Ø¨ #${statement.customer.systemNumber || '--'})
ðŸ’° <b>Ø§Ù„Ø±ØµÙŠØ¯:</b> <b>${balText}</b>
ðŸ“… <b>Ø§Ù„ØªØ§Ø±ÙŠØ®:</b> ${formatServerDateTime(new Date())}
<i>ðŸ“Ž Ù…Ø±ÙÙ‚ Ø£Ø¹Ù„Ø§Ù‡ Ù…Ù„Ù ÙƒØ´Ù Ø§Ù„Ø­Ø³Ø§Ø¨ Ø§Ù„Ø±Ø³Ù…ÙŠ Ø§Ù„Ù…Ø¹ØªÙ…Ø¯ Ø¬Ø§Ù‡Ø² Ù„Ù„Ø·Ø¨Ø§Ø¹Ø© ÙˆØ§Ù„ØªØ¯Ù‚ÙŠÙ‚.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: `ØªÙ… Ø¥Ø±Ø³Ø§Ù„ ÙƒØ´Ù Ø­Ø³Ø§Ø¨ "${statement.customer.name}" Ù…Ø¹ Ù…Ù„Ù Ø§Ù„Ù€ PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­!` });
  } catch (err) {
    console.error('Send statement error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ ÙƒØ´Ù Ø´Ø§Ù…Ù„ Ù„Ø¯ÙŠÙˆÙ† ÙˆØ£Ø±ØµØ¯Ø© ÙƒØ§ÙØ© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† Ù…Ø¹ Ù…Ù„Ù PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/customers/send-debts-report-telegram', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    const { totalDebit, totalCredit, netBalance, countDebtors, countCreditors, countSettled, totalCount } = req.body;

    const reportData = {
      totalDebit: parseFloat(totalDebit) || 0,
      totalCredit: parseFloat(totalCredit) || 0,
      netBalance: parseFloat(netBalance) || 0,
      countDebtors: parseInt(countDebtors) || 0,
      countCreditors: parseInt(countCreditors) || 0,
      countSettled: parseInt(countSettled) || 0,
      totalCount: parseInt(totalCount) || 0
    };

    // 1. Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ø±Ø³Ø§Ù„Ø© Ø§Ù„Ù†ØµÙŠØ©
    await telegramService.sendCustomerDebtsReportNotification(reportData, settings);

    // 2. Ø¥Ø±ÙØ§Ù‚ Ù…Ù„Ù PDF
    if (req.file && req.file.buffer) {
      const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
      const fileName = req.file.originalname || `ÙƒØ´Ù_Ø¯ÙŠÙˆÙ†_Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†_${Date.now()}.pdf`;
      const caption = 
`ðŸ“„ <b>ØªÙ‚Ø±ÙŠØ± Ø¯ÙŠÙˆÙ† ÙˆØ£Ø±ØµØ¯Ø© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ ÙƒØ§Ù…Ù„)</b>
ðŸ¢ <b>${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
ðŸ‘¥ <b>Ø¹Ø¯Ø¯ Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†:</b> <b>${reportData.totalCount} Ø²Ø¨ÙˆÙ†</b>
ðŸ”´ <b>Ø§Ù„Ø¯ÙŠÙˆÙ† Ø§Ù„ØªÙŠ Ø¹Ù„ÙŠÙ‡Ù…:</b> <b>${reportData.totalDebit.toLocaleString('en-US')} ${cur}</b>
ðŸ”µ <b>Ø§Ù„Ø¯ÙŠÙˆÙ† Ø§Ù„ØªÙŠ Ù„Ù‡Ù…:</b> <b>${reportData.totalCredit.toLocaleString('en-US')} ${cur}</b>
ðŸ“… <b>Ø§Ù„ÙˆÙ‚Øª:</b> ${formatServerDateTime(new Date())}
<i>ðŸ“Ž Ù…Ø±ÙÙ‚ Ø£Ø¹Ù„Ø§Ù‡ Ø§Ù„Ø¬Ø¯ÙˆÙ„ Ø§Ù„ÙƒØ§Ù…Ù„ Ù„ÙƒØ§ÙØ© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙˆØ£Ø±ØµØ¯ØªÙ‡Ù….</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ ÙƒØ´Ù Ø¯ÙŠÙˆÙ† Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙˆÙ…Ù„Ù Ø§Ù„Ù€ PDF Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­!' });
  } catch (err) {
    console.error('Send debts report error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„ØªÙ‚Ø±ÙŠØ± Ø§Ù„Ù…Ø§Ù„ÙŠ ÙˆØ§Ù„Ø£Ø±Ø¨Ø§Ø­ ÙƒÙ…Ù„Ù PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/financial-report/send-pdf-telegram', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    const { periodTitle, totalSales, totalCost, totalProfit, profitMargin, invoiceCount } = req.body;

    const reportData = {
      periodTitle: periodTitle || 'ÙƒØ§Ù…Ù„ Ø§Ù„ÙØªØ±Ø©',
      totalSales: parseFloat(totalSales) || 0,
      totalCost: parseFloat(totalCost) || 0,
      totalProfit: parseFloat(totalProfit) || 0,
      profitMargin: profitMargin || '0',
      invoiceCount: parseInt(invoiceCount) || 0
    };

    // 1. Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ø±Ø³Ø§Ù„Ø© Ø§Ù„Ù†ØµÙŠØ© Ø§Ù„ØªÙ„Ø®ÙŠØµÙŠØ©
    await telegramService.sendFinancialReportNotification(reportData, settings);

    // 2. Ø¥Ø±ÙØ§Ù‚ Ù…Ù„Ù PDF
    if (req.file && req.file.buffer) {
      const fileName = req.file.originalname || `ØªÙ‚Ø±ÙŠØ±_Ù…Ø§Ù„ÙŠ_${Date.now()}.pdf`;
      const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
      const caption = 
`ðŸ“„ <b>Ø§Ù„ØªÙ‚Ø±ÙŠØ± Ø§Ù„Ù…Ø§Ù„ÙŠ ÙˆØ§Ù„Ø£Ø±Ø¨Ø§Ø­ Ø§Ù„ØªÙ†ÙÙŠØ°ÙŠ (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ)</b>
ðŸ¢ <b>${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
â±ï¸ <b>Ø§Ù„ÙØªØ±Ø©:</b> <b>${reportData.periodTitle}</b>
ðŸ’µ <b>Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª:</b> <b>${reportData.totalSales.toLocaleString('en-US')} ${cur}</b>
ðŸ“ˆ <b>ØµØ§ÙÙŠ Ø§Ù„Ø±Ø¨Ø­:</b> ðŸŸ¢ <b>+${reportData.totalProfit.toLocaleString('en-US')} ${cur}</b> (${reportData.profitMargin}%)
ðŸ“… <b>ØªØ§Ø±ÙŠØ® Ø§Ù„Ø¥ØµØ¯Ø§Ø±:</b> ${formatServerDateTime(new Date())}
<i>ðŸ“Ž Ù…Ø±ÙÙ‚ Ø§Ù„ØªÙ‚Ø±ÙŠØ± Ø§Ù„Ù…Ø§Ù„ÙŠ Ø§Ù„Ø±Ø³Ù…ÙŠ Ø§Ù„Ø´Ø§Ù…Ù„ Ø¨ØµÙŠØºØ© PDF.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„ØªÙ‚Ø±ÙŠØ± Ø§Ù„Ù…Ø§Ù„ÙŠ ÙˆÙ…Ù„Ù Ø§Ù„Ù€ PDF Ø¥Ù„Ù‰ ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­!' });
  } catch (err) {
    console.error('Financial report send error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ Ø³Ù†Ø¯ Ù‚Ø¨Ø¶ Ù…Ø¹ Ù…Ù„Ù PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/receipts/:id/send-pdf-telegram', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = await getServerSettingsWithTelegram();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    const receipts = dataStore.getReceipts();
    const receipt = receipts.find(r => r.id === req.params.id || String(r.receiptNumber) === String(req.params.id));
    if (!receipt) {
      return res.status(404).json({ success: false, error: 'Ø³Ù†Ø¯ Ø§Ù„Ù‚Ø¨Ø¶ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }

    // 1. Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ø±Ø³Ø§Ù„Ø© Ø§Ù„Ù†ØµÙŠØ© Ù„Ù„Ø³Ù†Ø¯
    await telegramService.sendReceiptNotification(receipt, settings);

    // 2. Ø¥Ø±ÙØ§Ù‚ Ù…Ù„Ù PDF
    if (req.file && req.file.buffer) {
      const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
      const isSupp = Boolean(receipt.isSupplier || receipt.accountType === 'supplier');
      const remBal = parseFloat(receipt.remainingBalance) || 0;
      let remText = '';
      if (isSupp) {
        if (remBal > 0) remText = `â³ <b>Ø§Ù„Ù…ØªØ¨Ù‚ÙŠ Ù„Ù‡ Ø¨Ø°Ù…ØªÙ†Ø§:</b> <b>${Number(remBal).toLocaleString('en-US')} ${cur}</b>`;
        else if (remBal < 0) remText = `â³ <b>Ø§Ù„Ù…ØªØ¨Ù‚ÙŠ Ø¹Ù„ÙŠÙ‡ Ù„Ù†Ø§:</b> <b>${Number(Math.abs(remBal)).toLocaleString('en-US')} ${cur}</b>`;
        else remText = `â³ <b>Ø§Ù„Ø±ØµÙŠØ¯ Ø§Ù„Ù…ØªØ¨Ù‚ÙŠ:</b> <b>0 ${cur} (ØªÙ… ØªØ³Ø¯ÙŠØ¯ ÙƒØ§Ù…Ù„ Ø§Ù„Ø­Ø³Ø§Ø¨)</b>`;
      } else {
        if (remBal > 0) remText = `â³ <b>Ø§Ù„Ù…Ø¨Ù„Øº Ø§Ù„Ù…ØªØ¨Ù‚ÙŠ Ø¹Ù„ÙŠÙ‡:</b> <b>${Number(remBal).toLocaleString('en-US')} ${cur}</b>`;
        else if (remBal < 0) remText = `â³ <b>Ø±ØµÙŠØ¯ Ø¯Ø§Ø¦Ù† Ù„Ù„Ø²Ø¨ÙˆÙ†:</b> <b>${Number(Math.abs(remBal)).toLocaleString('en-US')} ${cur}</b>`;
        else remText = `â³ <b>Ø§Ù„Ù…Ø¨Ù„Øº Ø§Ù„Ù…ØªØ¨Ù‚ÙŠ:</b> <b>0 ${cur} (ØªÙ… Ø§Ù„Ø³Ø¯Ø§Ø¯ Ø¨Ø§Ù„ÙƒØ§Ù…Ù„)</b>`;
      }

      const fileName = req.file.originalname || (isSupp ? `Ø³Ù†Ø¯_ØµØ±Ù_${receipt.receiptNumber}.pdf` : `Ø³Ù†Ø¯_Ù‚Ø¨Ø¶_${receipt.receiptNumber}.pdf`);
      const caption = isSupp ?
`ðŸ“„ <b>Ø³Ù†Ø¯ ØµØ±Ù Ù„Ù…ÙˆØ±Ø¯ Ù…Ø¹ØªÙ…Ø¯ #${receipt.receiptNumber} (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ)</b>
ðŸ¢ <b>${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
ðŸ¢ <b>Ø§Ù„Ù…ÙˆØ±Ø¯:</b> ${receipt.customerName}
ðŸ’µ <b>Ø§Ù„Ù…Ø¨Ù„Øº Ø§Ù„Ù…ØµØ±ÙˆÙ:</b> ðŸ”´ <b>${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</b>
${remText}
ðŸ“… <b>Ø§Ù„ØªØ§Ø±ÙŠØ®:</b> ${formatServerDateTime(receipt.createdAt)}
<i>ðŸ“Ž Ù…Ø±ÙÙ‚ Ø£Ø¹Ù„Ø§Ù‡ Ù…Ù„Ù Ø³Ù†Ø¯ Ø§Ù„ØµØ±Ù Ø§Ù„Ø±Ø³Ù…ÙŠ Ø§Ù„Ù…Ø¹ØªÙ…Ø¯ Ø¨ØµÙŠØºØ© PDF.</i>`
:
`ðŸ“„ <b>Ø³Ù†Ø¯ Ù‚Ø¨Ø¶ Ù…Ø§Ù„ÙŠ Ù…Ø¹ØªÙ…Ø¯ #${receipt.receiptNumber} (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ)</b>
ðŸ¢ <b>${settings.companyName || 'Ø±Ø§Ù…Ø² Ø¹Ø·Ø§Ø·Ø±Ø©'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
ðŸ‘¤ <b>Ø§Ù„Ø²Ø¨ÙˆÙ†:</b> ${receipt.customerName}
ðŸ’° <b>Ø§Ù„Ù…Ø¨Ù„Øº Ø§Ù„Ù…Ù‚Ø¨ÙˆØ¶:</b> ðŸŸ¢ <b>${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</b>
${remText}
ðŸ“… <b>Ø§Ù„ØªØ§Ø±ÙŠØ®:</b> ${formatServerDateTime(receipt.createdAt)}
<i>ðŸ“Ž Ù…Ø±ÙÙ‚ Ø£Ø¹Ù„Ø§Ù‡ Ù…Ù„Ù Ø³Ù†Ø¯ Ø§Ù„Ù‚Ø¨Ø¶ Ø§Ù„Ø±Ø³Ù…ÙŠ Ø§Ù„Ù…Ø¹ØªÙ…Ø¯ Ø¨ØµÙŠØºØ© PDF.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: `ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø³Ù†Ø¯ Ø§Ù„Ù‚Ø¨Ø¶ #${receipt.receiptNumber} ÙˆÙ…Ù„Ù Ø§Ù„Ù€ PDF Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­!` });
  } catch (err) {
    console.error('Receipt send error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø­Ø°Ù Ø²Ø¨ÙˆÙ†
app.delete('/api/customers/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await dataStore.deleteCustomer(req.params.id);
    if (deleted) {
      await dataStore.appendAuditLog({
        ...authSecurity.getAuditActor(req),
        action: 'CUSTOMER_DELETE',
        category: 'customers',
        targetId: req.params.id
      });
    }
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ ØªØ°ÙƒÙŠØ± Ø§Ø³ØªØ­Ù‚Ø§Ù‚ Ø¯ÙØ¹Ø© Ù…Ø§Ù„ÙŠØ© Ù„Ø²Ø¨ÙˆÙ† Ø¹Ø¨Ø± ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ù…Ø¹ Ù…Ø±ÙÙ‚ PDF Ø§Ø®ØªÙŠØ§Ø±ÙŠ
app.post('/api/customers/:id/send-reminder-telegram', pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = await getServerSettingsWithTelegram();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… (Bot Token Ø£Ùˆ Chat ID) Ø¨Ø¹Ø¯' });
    }

    const customers = dataStore.getCustomers();
    const strId = String(req.params.id || '').trim();
    const customer = customers.find(c => String(c.id).trim() === strId || String(c.systemNumber || '').trim() === strId);

    if (!customer) {
      return res.status(404).json({ success: false, error: 'Ø§Ù„Ø²Ø¨ÙˆÙ† ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯ ÙÙŠ Ø§Ù„Ù†Ø¸Ø§Ù…' });
    }

    const debt = parseFloat(customer.balance) || 0;
    if (debt <= 0) {
      return res.status(400).json({ success: false, error: 'Ø§Ù„Ø²Ø¨ÙˆÙ† Ù„ÙŠØ³ Ø¹Ù„ÙŠÙ‡ Ø£ÙŠ Ø¯ÙŠÙˆÙ† Ù…Ø³ØªØ­Ù‚Ø© (Ø±ØµÙŠØ¯Ù‡ Ù…Ø³Ø¯Ø¯ Ø¨Ø§Ù„ÙƒØ§Ù…Ù„)' });
    }

    // Ø¬Ù„Ø¨ Ø¢Ø®Ø± Ø³Ù†Ø¯ Ù‚Ø¨Ø¶ Ù…Ø³Ø¬Ù„ Ù„Ù„Ø²Ø¨ÙˆÙ†
    const receipts = dataStore.getReceipts();
    const custReceipts = receipts.filter(r => 
      (customer.id && r.customerId === customer.id) ||
      (customer.systemNumber && String(r.customerSystemNumber) === String(customer.systemNumber)) ||
      (r.customerName && r.customerName.trim().toLowerCase() === customer.name.trim().toLowerCase())
    );

    custReceipts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const lastReceipt = custReceipts[0] || null;

    let daysSinceLastReceipt = 0;
    if (lastReceipt) {
      daysSinceLastReceipt = Math.floor((Date.now() - new Date(lastReceipt.createdAt).getTime()) / (1000 * 60 * 60 * 24));
    } else {
      daysSinceLastReceipt = Math.floor((Date.now() - new Date(customer.createdAt || Date.now()).getTime()) / (1000 * 60 * 60 * 24));
    }

    // 1. Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ø±Ø³Ø§Ù„Ø© Ø§Ù„Ù†ØµÙŠØ© Ø§Ù„ØªÙˆØ¶ÙŠØ­ÙŠØ©
    const textResult = await telegramService.sendCustomerReminderNotification({
      customer,
      debt,
      lastReceipt,
      daysSinceLastReceipt,
      settings
    });

    // 2. Ø¥Ø°Ø§ ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ù…Ù„Ù PDF Ù„ÙƒØ´Ù Ø§Ù„Ø­Ø³Ø§Ø¨ØŒ ÙŠØªÙ… Ø¥Ø±ÙØ§Ù‚Ù‡
    if (req.file && req.file.buffer) {
      const fileName = req.file.originalname || `ÙƒØ´Ù_Ø­Ø³Ø§Ø¨_${customer.name.replace(/\s+/g, '_')}.pdf`;
      const cur = settings.currency || 'Ø´ÙŠÙƒÙ„';
      const caption = 
`ðŸ“„ <b>ÙƒØ´Ù Ø­Ø³Ø§Ø¨ ÙˆØ¥Ø´Ø¹Ø§Ø± Ø§Ø³ØªØ­Ù‚Ø§Ù‚ Ø¯ÙØ¹Ø© (Ù…Ù„Ù PDF Ø±Ø³Ù…ÙŠ)</b>
ðŸ‘¤ <b>Ø§Ù„Ø²Ø¨ÙˆÙ†:</b> ${customer.name} (Ø­Ø³Ø§Ø¨ #${customer.systemNumber || '--'})
ðŸ’° <b>Ø§Ù„Ø¯ÙŠÙ† Ø§Ù„Ù…Ø³ØªØ­Ù‚:</b> ${debt.toLocaleString('en-US')} ${cur}
â³ <b>Ø¢Ø®Ø± Ø¯ÙØ¹Ø©:</b> ${lastReceipt ? `Ù…Ù†Ø° ${daysSinceLastReceipt} ÙŠÙˆÙ…Ø§Ù‹` : 'Ù„Ø§ ÙŠÙˆØ¬Ø¯ Ø³Ø¯Ø§Ø¯ Ø³Ø§Ø¨Ù‚'}`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({
      success: true,
      message: `ØªÙ… Ø¥Ø±Ø³Ø§Ù„ ØªØ°ÙƒÙŠØ± Ø§Ø³ØªØ­Ù‚Ø§Ù‚ Ø§Ù„Ø¯ÙØ¹Ø© Ù„Ù„Ø²Ø¨ÙˆÙ† "${customer.name}" Ø¹Ø¨Ø± ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­!`
    });
  } catch (err) {
    console.error('Error sending customer reminder:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});


// Ø­Ø°Ù Ø³Ù†Ø¯ Ù‚Ø¨Ø¶
app.delete('/api/receipts/:id', requireAdmin, async (req, res) => {
  try {
    const existingChecks = typeof dataStore.getReceiptChecks === 'function'
      ? dataStore.getReceiptChecks(req.params.id)
      : [];
    const deleted = await dataStore.deleteReceipt(req.params.id);
    if (deleted) {
      if (Array.isArray(existingChecks) && existingChecks.length > 0) {
        existingChecks.forEach(ch => removeCheckImageFiles(ch).catch(() => {}));
      }
      await dataStore.appendAuditLog({
        ...authSecurity.getAuditActor(req),
        action: 'RECEIPT_DELETE',
        category: 'vouchers',
        targetId: req.params.id
      });
    }
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø¥Ø¹Ø§Ø¯Ø© ØªØ¹ÙŠÙŠÙ† Ø¨ÙŠØ§Ù†Ø§Øª Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª ÙˆØ§Ù„Ø¥Ø­ØµØ§Ø¦ÙŠØ§Øª
// -------------------------------------------------------------

// Ø¥Ø¹Ø§Ø¯Ø© ØªØ¹ÙŠÙŠÙ† Ø¬Ù…ÙŠØ¹ Ø§Ù„ÙÙˆØ§ØªÙŠØ± ÙˆØ³Ù†Ø¯Ø§Øª Ø§Ù„Ù‚Ø¨Ø¶ (Ù…Ø¹ Ø§Ù„Ø§Ø­ØªÙØ§Ø¸ Ø¨Ø§Ù„Ù…Ù†ØªØ¬Ø§Øª ÙˆØ§Ù„Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª)
app.post('/api/reset-sales', requireAdmin, async (req, res) => {
  try {
    const { confirmPhrase } = req.body;
    if (confirmPhrase !== '\u062a\u0623\u0643\u064a\u062f \u0627\u0644\u062d\u0630\u0641') {
      return res.status(400).json({ success: false, error: '\u0639\u0628\u0627\u0631\u0629 \u0627\u0644\u062a\u0623\u0643\u064a\u062f \u063a\u064a\u0631 \u0635\u062d\u064a\u062d\u0629' });
    }

    const { supabase } = require('./supabaseClient');
    const deleted = {};

    if (supabase) {
      // 1. حذف جميع الجداول المستقلة
      for (const table of ['invoices', 'receipts', 'customers', 'suppliers', 'warranties', 'products']) {
        try {
          const { error } = await supabase.from(table).delete().neq('id', '___x___');
          deleted[table] = error ? ('err:' + error.message) : 'ok';
        } catch (e) { deleted[table] = 'ex:' + e.message; }
      }

      // 2. حذف snapshots من settings
      const toDelete = [
        'invoices','receipts','customers','suppliers','warranties',
        'products_snapshot','orders','general',
        'sync_meta','sync_customers_meta','sync_suppliers_meta',
        'sync_invoices_meta','sync_vouchers_meta'
      ];
      try {
        const { error } = await supabase.from('settings').delete().in('id', toDelete);
        deleted.settings = error ? ('err:' + error.message) : 'ok';
      } catch (e) { deleted.settings = 'ex:' + e.message; }

      // 3. إعادة كلمة السر
      try {
        const curSettings = dataStore.getSettings();
        const secUsers = (curSettings.securityUsers && curSettings.securityUsers.length > 0)
          ? curSettings.securityUsers
          : [
              { id: 'u-admin',     name: '\u0627\u0644\u0645\u062f\u064a\u0631 \u0627\u0644\u0639\u0627\u0645',  pin: '1234', role: 'admin' },
              { id: 'u-cashier-1', name: '\u0645\u0648\u0638\u0641 \u0645\u0628\u064a\u0639\u0627\u062a', pin: '0000', role: 'cashier' }
            ];
        await supabase.from('settings').upsert({
          id: 'general',
          data: {
            pinLockEnabled: curSettings.pinLockEnabled !== false,
            hideCostsFromCashier: Boolean(curSettings.hideCostsFromCashier),
            settingsPassword: curSettings.settingsPassword || secUsers.find(u => u.role === 'admin')?.pin || '1234',
            securityUsers: secUsers
          }
        }, { onConflict: 'id' });
        deleted.security = 'restored';
      } catch (e) { deleted.security = 'ex:' + e.message; }
    }

    // 4. مسح كل الكاش من الذاكرة
    if (typeof dataStore.clearAllCaches === 'function') {
      dataStore.clearAllCaches();
    }

    console.log('\u26a0\ufe0f FULL RESET at ' + new Date().toISOString(), deleted);
    res.json({ success: true, message: '\u062a\u0645 \u062d\u0630\u0641 \u062c\u0645\u064a\u0639 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a. \u0627\u0644\u0645\u0648\u0642\u0639 \u0641\u0627\u0631\u063a \u062a\u0645\u0627\u0645\u0627\u064b.', details: deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø§Ù„Ù†Ø³Ø® Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠ ÙˆØ­Ù…Ø§ÙŠØ© Ø§Ù„Ø¨ÙŠØ§Ù†Ø§Øª (Backup & Restore)
// -------------------------------------------------------------

// Ø¬Ù„Ø¨ Ù‚Ø§Ø¦Ù…Ø© Ù…Ù„ÙØ§Øª Ø§Ù„Ù†Ø³Ø® Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠ
app.get('/api/backups', (req, res) => {
  try {
    const list = dataStore.getBackupList();
    res.json({ success: true, backups: list });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ù†Ø´Ø§Ø¡ Ù†Ø³Ø®Ø© Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø¬Ø¯ÙŠØ¯Ø©
app.post('/api/backups/create', requireAdmin, (req, res) => {
  try {
    const label = req.body?.label || req.query?.label || 'manual';
    const result = dataStore.createBackup(label);
    res.json({ success: true, backup: result, message: 'ØªÙ… Ø¥Ù†Ø´Ø§Ø¡ Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø¨Ù†Ø¬Ø§Ø­!' });
  } catch (err) {
    console.error('Backup create error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ­Ù…ÙŠÙ„ Ù…Ù„Ù Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ©
app.get('/api/backups/download/:filename', (req, res) => {
  try {
    const filePath = dataStore.getBackupFilePath(req.params.filename);
    if (!filePath) {
      return res.status(404).json({ success: false, error: 'Ù…Ù„Ù Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
    }
    res.download(filePath, req.params.filename);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© ÙÙˆØ±Ø§Ù‹ Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…
app.post('/api/backups/send-telegram', async (req, res) => {
  try {
    const settings = await getServerSettingsWithTelegram();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… Ø¶Ø¨Ø· Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ø¹Ø¯' });
    }

    const backup = dataStore.createBackup('telegram_cloud');
    const buffer = fs.readFileSync(backup.filePath);

    const caption = 
`ðŸ“¦ <b>Ù†Ø³Ø®Ø© Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø´Ø§Ù…Ù„Ø© Ù„Ù„Ù†Ø¸Ø§Ù… (Cloud Backup)</b>
ðŸ¢ <b>${settings.companyName || 'Ø´Ø±ÙƒØ© Ø£Ø¨Ùˆ Ø±Ø§Ù…Ø²'}</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
ðŸ“… <b>Ø§Ù„ÙˆÙ‚Øª:</b> ${formatServerDateTime(new Date())}
ðŸ“¦ <b>Ø§Ù„Ø£ØµÙ†Ø§Ù:</b> <b>${backup.counts.products} ØµÙ†Ù</b>
ðŸ§¾ <b>Ø§Ù„ÙÙˆØ§ØªÙŠØ±:</b> <b>${backup.counts.invoices} ÙØ§ØªÙˆØ±Ø©</b>
ðŸ‘¥ <b>Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†:</b> <b>${backup.counts.customers} Ø²Ø¨ÙˆÙ†</b>
ðŸ’° <b>Ø³Ù†Ø¯Ø§Øª Ø§Ù„Ù‚Ø¨Ø¶:</b> <b>${backup.counts.receipts} Ø³Ù†Ø¯</b>
â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”â”
<i>ðŸ”’ Ø§Ø­ØªÙØ¸ Ø¨Ù‡Ø°Ø§ Ø§Ù„Ù…Ù„Ù Ø¨Ø£Ù…Ø§Ù†ØŒ ÙŠØªÙŠØ­ Ù„Ùƒ Ø§Ø³ØªØ±Ø¬Ø§Ø¹ ÙƒØ§Ù…Ù„ Ø¨ÙŠØ§Ù†Ø§Øª Ø§Ù„Ù…ØªØ¬Ø± ÙÙŠ Ø£ÙŠ ÙˆÙ‚Øª Ø¨Ù†Ù‚Ø±Ø© Ø²Ø±.</i>`;

    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      buffer,
      backup.filename,
      caption,
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­!' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'ØªØ¹Ø°Ø± Ø§Ù„Ø¥Ø±Ø³Ø§Ù„ Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù…' });
    }
  } catch (err) {
    console.error('Send backup to telegram error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø§Ø³ØªØ¹Ø§Ø¯Ø© Ù†Ø³Ø®Ø© Ø§Ø­ØªÙŠØ§Ø·ÙŠØ©
app.post('/api/backups/restore', requireAdmin, pdfUpload.single('backupFile'), async (req, res) => {
  try {
    let payload = null;

    if (req.file && req.file.buffer) {
      const content = req.file.buffer.toString('utf-8');
      payload = JSON.parse(content);
    } else if (req.body && req.body.data) {
      payload = req.body;
    } else if (req.body && req.body.filename) {
      const filePath = dataStore.getBackupFilePath(req.body.filename);
      if (!filePath) {
        return res.status(404).json({ success: false, error: 'Ø§Ù„Ù…Ù„Ù ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯' });
      }
      payload = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }

    if (!payload || !payload.data) {
      return res.status(400).json({ success: false, error: 'Ù…Ù„Ù Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© ØºÙŠØ± ØµØ§Ù„Ø­ Ø£Ùˆ ØªØ§Ù„Ù' });
    }

    const restoreResult = await dataStore.restoreBackup(payload);
    await dataStore.appendAuditLog({
      ...authSecurity.getAuditActor(req),
      action: 'BACKUP_RESTORE',
      category: 'settings',
      details: { counts: restoreResult.counts }
    });
    console.log(`âœ… ØªÙ… Ø§Ø³ØªØ¹Ø§Ø¯Ø© Ù†Ø³Ø®Ø© Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø¨Ù†Ø¬Ø§Ø­ ÙÙŠ: ${formatServerDateTime(new Date())}`);

    res.json({
      success: true,
      message: 'ØªÙ… Ø§Ø³ØªØ¹Ø§Ø¯Ø© Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø¨Ù†Ø¬Ø§Ø­!',
      counts: restoreResult.counts
    });
  } catch (err) {
    console.error('Restore backup error:', err);
    res.status(400).json({ success: false, error: 'ÙØ´Ù„ Ø§Ø³ØªØ¹Ø§Ø¯Ø© Ø§Ù„Ù†Ø³Ø®Ø©: ' + err.message });
  }
});

// -------------------------------------------------------------
// APIs: Ø¥Ø¯Ø§Ø±Ø© ÙˆØªØµÙ†ÙŠÙ Ø§Ù„Ù…Ø§Ø±ÙƒØ§Øª Ø§Ù„Ø°ÙƒÙŠ (Smart Brand Classification)
// -------------------------------------------------------------
const brandClassifier = require('./brandClassifier');

// Ø¬Ù„Ø¨ Ø§Ù„ØªØ¯Ù‚ÙŠÙ‚ Ø§Ù„ÙƒØ§Ù…Ù„ Ù„Ø¬Ù…ÙŠØ¹ Ø§Ù„Ø£ØµÙ†Ø§Ù ÙˆØ§Ù„Ù…Ø§Ø±ÙƒØ§Øª
app.get('/api/brands-classification/audit', async (req, res) => {
  try {
    const products = dataStore.getProducts();
    const dictionary = await brandClassifier.loadDictionaryAsync();
    const analysis = brandClassifier.analyzeAllProducts(products, dictionary);
    res.json({ success: true, ...analysis });
  } catch (err) {
    console.error('Brand audit error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ÙØ­Øµ ØªØ¹Ø§Ø±Ø¶ Ø§Ù„Ù…Ø§Ø±ÙƒØ© Ø¹Ù†Ø¯ Ø¥Ø¶Ø§ÙØ© Ø£Ùˆ ØªØ¹Ø¯ÙŠÙ„ Ù…Ù†ØªØ¬ (Real-time conflict detection)
app.post('/api/brands-classification/check-conflict', async (req, res) => {
  try {
    const { name, model, brand } = req.body;
    const dictionary = await brandClassifier.loadDictionaryAsync();
    const analysis = brandClassifier.analyzeProductBrand({ name, description: model, brand }, dictionary);
    const hasConflict = analysis.status === 'candidate_change' && analysis.proposedBrand.toLowerCase() !== (brand || '').toLowerCase();
    res.json({
      success: true,
      hasConflict,
      currentBrand: brand,
      proposedBrand: analysis.proposedBrand,
      proposedBrandAr: analysis.proposedBrandAr,
      confidence: analysis.confidence,
      reason: analysis.reason
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ØªØ·Ø¨ÙŠÙ‚ Ø§Ù„ØªØºÙŠÙŠØ±Ø§Øª Ø§Ù„Ù…Ø¹ØªÙ…Ø¯Ø© Ø¹Ù„Ù‰ Ø§Ù„Ù…Ø§Ø±ÙƒØ§Øª
app.post('/api/brands-classification/apply', requireAdmin, async (req, res) => {
  try {
    const { items, allHighConfidence, editorName } = req.body;
    let itemsToUpdate = [];

    if (allHighConfidence) {
      const products = dataStore.getProducts();
      const dictionary = await brandClassifier.loadDictionaryAsync();
      const analysis = brandClassifier.analyzeAllProducts(products, dictionary);
      itemsToUpdate = analysis.items.filter(i => i.status === 'candidate_change' && i.confidence === 'high');
    } else if (Array.isArray(items)) {
      itemsToUpdate = items;
    } else {
      return res.status(400).json({ success: false, error: 'Ù„Ù… ÙŠØªÙ… ØªØ­Ø¯ÙŠØ¯ Ø£ÙŠ Ø£ØµÙ†Ø§Ù Ù„Ù„ØªØ­Ø¯ÙŠØ«' });
    }

    if (itemsToUpdate.length === 0) {
      return res.json({ success: true, updatedCount: 0, message: 'Ù„Ø§ ØªÙˆØ¬Ø¯ Ø£ØµÙ†Ø§Ù Ù…Ø¤Ù‡Ù„Ø© Ù„Ù„ØªØ­Ø¯ÙŠØ«' });
    }

    const products = dataStore.getProducts().map(p => ({ ...p }));
    const result = await brandClassifier.applyBrandChanges(products, itemsToUpdate, editorName || 'مدير النظام');

    // Ø­ÙØ¸ Ø³Ø­Ø§Ø¨ÙŠ Ø¯Ø§Ø¦Ù… ÙˆÙ…Ø¨Ø§Ø´Ø± ÙÙŠ Supabase Ø¹Ø¨Ø± dataStore
    const brandUpdates = itemsToUpdate.map(u => ({
      code: u.code,
      brand: u.proposedBrand,
      brandAr: u.proposedBrandAr
    }));
    await dataStore.bulkUpdateBrands(brandUpdates, editorName || 'Ù…Ø¯ÙŠØ± Ø§Ù„Ù†Ø¸Ø§Ù…');

    res.json({
      success: true,
      ...result,
      message: `ØªÙ… Ø¨Ù†Ø¬Ø§Ø­ ØªØ­Ø¯ÙŠØ« Ù…Ø§Ø±ÙƒØ§Øª ${result.updatedCount} ØµÙ†Ù ÙˆØ­ÙØ¸Ù‡Ø§ ÙÙŠ Ù‚Ø§Ø¹Ø¯Ø© Ø¨ÙŠØ§Ù†Ø§Øª Supabase Ø¨Ø´ÙƒÙ„ Ø¯Ø§Ø¦Ù….`
    });
  } catch (err) {
    console.error('Apply brand changes error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø§Ù„ØªØ±Ø§Ø¬Ø¹ Ø¹Ù† Ø¢Ø®Ø± Ø¹Ù…Ù„ÙŠØ© ØªØ¹Ø¯ÙŠÙ„ Ù„Ù„Ù…Ø§Ø±ÙƒØ§Øª
app.post('/api/brands-classification/rollback', requireAdmin, async (req, res) => {
  try {
    const result = await brandClassifier.rollbackLastChange(dataStore);
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err) {
    console.error('Rollback brand error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ù„Ø¨ Ù‚Ø§Ù…ÙˆØ³ Ø§Ù„Ù…Ø§Ø±ÙƒØ§Øª
app.get('/api/brands-classification/dictionary', async (req, res) => {
  try {
    const dict = await brandClassifier.loadDictionaryAsync();
    res.json({ success: true, dictionary: dict });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø­ÙØ¸ / ØªØ¹Ø¯ÙŠÙ„ Ù‚Ø§Ù…ÙˆØ³ Ø§Ù„Ù…Ø§Ø±ÙƒØ§Øª
app.post('/api/brands-classification/dictionary', requireAdmin, async (req, res) => {
  try {
    const { dictionary } = req.body;
    if (!Array.isArray(dictionary)) {
      return res.status(400).json({ success: false, error: 'ØµÙŠØºØ© Ø§Ù„Ù‚Ø§Ù…ÙˆØ³ ØºÙŠØ± ØµØ§Ù„Ø­Ø©' });
    }
    const saved = await brandClassifier.saveDictionary(dictionary);
    if (!saved) {
      return res.status(500).json({ success: false, error: 'Failed to persist brands dictionary to Supabase' });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ù„Ø¨ Ø³Ø¬Ù„ Ø§Ù„ØªØ¯Ù‚ÙŠÙ‚ ÙˆØªØ§Ø±ÙŠØ® Ø§Ù„ØªØ¹Ø¯ÙŠÙ„Ø§Øª
app.get('/api/brands-classification/logs', async (req, res) => {
  try {
    const logs = await brandClassifier.loadAuditLogsAsync();
    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ø¬Ø¯ÙˆÙ„Ø© Ø§Ù„Ù†Ø³Ø® Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠ Ø§Ù„ØªÙ„Ù‚Ø§Ø¦ÙŠ Ø§Ù„ÙŠÙˆÙ…ÙŠ (ÙƒÙ„ 24 Ø³Ø§Ø¹Ø©)
function startAutoBackupSchedule() {
  const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
  setInterval(async () => {
    try {
      console.log('â° Ø¨Ø¯Ø¡ Ø¥Ù†Ø´Ø§Ø¡ Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø§Ù„ØªÙ„Ù‚Ø§Ø¦ÙŠØ© Ø§Ù„ÙŠÙˆÙ…ÙŠØ©...');
      const backup = dataStore.createBackup('auto_daily');
      console.log(`âœ… ØªÙ… Ø¥Ù†Ø´Ø§Ø¡ Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø§Ù„ØªÙ„Ù‚Ø§Ø¦ÙŠØ©: ${backup.filename}`);

      // Ø¥Ø±Ø³Ø§Ù„ Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¥Ø°Ø§ ÙƒØ§Ù† Ø§Ù„Ø¨ÙˆØª Ù…Ù‡ÙŠØ£
      const settings = dataStore.getSettings();
      if (settings.telegramBotToken && settings.telegramChatId) {
        const buffer = fs.readFileSync(backup.filePath);
        const caption = 
`ðŸŒ™ <b>Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø§Ù„ØªÙ„Ù‚Ø§Ø¦ÙŠØ© Ø§Ù„ÙŠÙˆÙ…ÙŠØ© (Ø¥ØºÙ„Ø§Ù‚ Ø§Ù„ÙŠÙˆÙ…)</b>
ðŸ¢ <b>${settings.companyName || 'Ø´Ø±ÙƒØ© Ø£Ø¨Ùˆ Ø±Ø§Ù…Ø²'}</b>
ðŸ“… <b>Ø§Ù„ØªØ§Ø±ÙŠØ®:</b> ${formatServerDateTime(new Date())}
ðŸ“¦ Ø§Ù„Ø£ØµÙ†Ø§Ù: <b>${backup.counts.products}</b> | ðŸ§¾ Ø§Ù„ÙÙˆØ§ØªÙŠØ±: <b>${backup.counts.invoices}</b> | ðŸ‘¥ Ø§Ù„Ø²Ø¨Ø§Ø¦Ù†: <b>${backup.counts.customers}</b>`;

        await telegramService.sendDocument(
          settings.telegramBotToken,
          settings.telegramChatId,
          buffer,
          backup.filename,
          caption,
          'HTML'
        );
        console.log('âœˆï¸ ØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø§Ù„Ù†Ø³Ø®Ø© Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠØ© Ø§Ù„ÙŠÙˆÙ…ÙŠØ© Ù„ØªÙŠÙ„ÙŠØ¬Ø±Ø§Ù… Ø¨Ù†Ø¬Ø§Ø­');
      }
    } catch (e) {
      console.error('Auto backup schedule error:', e.message);
    }
  }, TWENTY_FOUR_HOURS);
}

// ================================================================
// Ø¯Ø¹Ù… Ù…Ø³Ø§Ø±Ø§Øª Ø§Ù„ÙˆØ§Ø¬Ù‡Ø§Øª ÙˆØ§Ù„ØµÙØ­Ø§Øª Ø§Ù„Ù…Ø¨Ø§Ø´Ø±Ø© (Multi-page SPA Routing)
// ÙŠØªÙŠØ­ ÙØªØ­ Ø±ÙˆØ§Ø¨Ø· Ø§Ù„Ø£Ù‚Ø³Ø§Ù… Ù…Ø¨Ø§Ø´Ø±Ø© ÙˆØ§Ù„ØªÙ†Ù‚Ù„ Ø§Ù„Ø³Ù„Ø³ Ù…Ø«Ù„:
// /home, /customers, /settings, /invoices, /pos, /receipts ...
// ================================================================
// ================================================================
// Ù…ÙˆØ¯ÙŠÙˆÙ„ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø© Ø§Ù„Ù…Ø³ØªÙ‚Ù„Ø© 100% Ù„Ù„Ø²Ø¨Ø§Ø¦Ù† (Isolated Standalone Previews)
// Ù…Ø¹Ø²ÙˆÙ„Ø© ØªÙ…Ø§Ù…Ø§Ù‹ Ø¹Ù† Ù†Ø¸Ø§Ù… Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© ÙˆØ§Ù„ÙƒØ§Ø´ÙŠØ± Ø§Ù„Ø¯Ø§Ø®Ù„ÙŠ Ù„Ø­Ù…Ø§ÙŠØ© Ø§Ù„Ø®ØµÙˆØµÙŠØ© ÙˆØ§Ù„Ø£Ù…Ø§Ù† Ø§Ù„ØªØ§Ù…
// ØªØ¯Ø¹Ù… Ø¨Ø·Ø§Ù‚Ø§Øª ÙˆØ§ØªØ³Ø§Ø¨ ÙˆØ´Ø¨ÙƒØ§Øª Ø§Ù„ØªÙˆØ§ØµÙ„ØŒ ÙˆØªÙ…Ù†Ø¹ ÙˆØµÙˆÙ„ Ø§Ù„Ø²Ø¨ÙˆÙ† Ù„Ø¨ÙŠØ§Ù†Ø§Øª Ø§Ù„Ù†Ø¸Ø§Ù…
// ================================================================
const {
  renderProductPreviewHtml,
  renderInvoicePreviewHtml,
  renderStatementPreviewHtml,
  renderReceiptPreviewHtml,
  renderPreviewBlockedHtml,
  renderPublicCatalogHtml
} = require('./standaloneViews');

// Ø§Ù„ØªØ­Ù‚Ù‚ Ù…Ù…Ø§ Ø¥Ø°Ø§ ÙƒØ§Ù† Ø§Ù„Ø·Ù„Ø¨ Ù‚Ø§Ø¯Ù…Ø§Ù‹ Ø¹Ø¨Ø± Ù†Ø·Ø§Ù‚ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø© Ø§Ù„Ù…Ø³ØªÙ‚Ù„ Ø¹Ù„Ù‰ Render
function isPreviewHost(req) {
  if (process.env.PREVIEW_ONLY === 'true' || process.env.APP_MODE === 'preview') {
    return true;
  }
  const host = (req.headers['x-forwarded-host'] || req.get('host') || '').toLowerCase();
  return host.includes('preview') || host.startsWith('view-');
}

// Ø­Ø¸Ø± ØµÙØ­Ø§Øª ÙˆØ¹Ù…Ù„ÙŠØ§Øª Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Ø¹Ù†Ø¯ Ø§Ù„Ø¯Ø®ÙˆÙ„ Ù…Ù† Ù†Ø·Ø§Ù‚ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø©
app.use((req, res, next) => {
  if (!isPreviewHost(req)) return next();

  // Ø§Ù„Ø³Ù…Ø§Ø­ Ø¨Ø§Ù„Ù…Ù„ÙØ§Øª Ø§Ù„Ø«Ø§Ø¨ØªØ© ÙˆØ§Ù„ØµÙˆØ± ÙˆØ±ÙˆØ§Ø¨Ø· Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø© Ø§Ù„Ø¹Ø§Ù…Ø©
  if (
    req.path.startsWith('/uploads') ||
    req.path.startsWith('/icons') ||
    req.path.startsWith('/css') ||
    req.path.startsWith('/js') ||
    req.path.startsWith('/p/') ||
    req.path.startsWith('/v/') ||
    req.path.startsWith('/product/') ||
    req.path.startsWith('/invoice/') ||
    req.path.startsWith('/receipt/') ||
    req.path.startsWith('/voucher/') ||
    req.path.startsWith('/statement/') ||
    req.path === '/favicon.ico' ||
    req.path === '/manifest.json' ||
    req.path === '/robots.txt' ||
    req.path === '/sitemap.xml'
  ) {
    return next();
  }

  // Ø§Ù„ØµÙØ­Ø© Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ© ÙÙŠ Ù†Ø·Ø§Ù‚ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø© ØªØ¹Ø±Ø¶ Ù…Ø¹Ø±Ø¶ Ø§Ù„Ø£ØµÙ†Ø§Ù Ø§Ù„Ø¹Ø§Ù… Ù„Ù„Ø²Ø¨Ø§Ø¦Ù†
  if (req.path === '/' || req.path === '/catalog' || req.path === '/products') {
    const prods = dataStore.getProducts();
    const settings = dataStore.getSettings() || {};
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderPublicCatalogHtml(prods, settings, req));
  }

  // Ø­Ø¸Ø± Ø£ÙŠ Ø¹Ù…Ù„ÙŠØ§Øª ÙƒØªØ§Ø¨Ø© Ø£Ùˆ ØªØ¹Ø¯ÙŠÙ„ API ÙÙŠ Ù†Ø·Ø§Ù‚ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø©
  if (req.path.startsWith('/api/') && req.method !== 'GET') {
    return res.status(403).json({
      success: false,
      error: 'Ù†Ø·Ø§Ù‚ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø© Ù…Ø®ØµØµ Ù„Ø¹Ø±Ø¶ Ø¨Ø·Ø§Ù‚Ø§Øª Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙÙ‚Ø· ÙˆÙ„Ø§ ÙŠØ³Ù…Ø­ Ø¨Ø¥Ø¬Ø±Ø§Ø¡ Ø£ÙŠ Ø¹Ù…Ù„ÙŠØ§Øª Ø¥Ø¯Ø§Ø±ÙŠØ©'
    });
  }

  // Ø­Ø¸Ø± ØµÙØ­Ø§Øª Ø§Ù„Ù†Ø¸Ø§Ù… Ø§Ù„Ø¯Ø§Ø®Ù„ÙŠØ© (POSØŒ Ø§Ù„Ø¥Ø¹Ø¯Ø§Ø¯Ø§ØªØŒ Ø§Ù„Ù…ÙˆØ±Ø¯ÙŠÙ†ØŒ Ø§Ù„ÙƒØ§Ø´ÙŠØ±) ÙÙŠ Ù†Ø·Ø§Ù‚ Ø§Ù„Ù…Ø¹Ø§ÙŠÙ†Ø©
  const settings = dataStore.getSettings() || {};
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(403).send(renderPreviewBlockedHtml(settings));
});

// 1. Ù…Ø³Ø§Ø±Ø§Øª Ù…Ø¹Ø§ÙŠÙ†Ø© Ø§Ù„Ø£ØµÙ†Ø§Ù Ø§Ù„Ù…Ø³ØªÙ‚Ù„Ø© (Product Standalone Previews)
app.get(['/p/:id', '/product/:id', '/products/:id', '/view/product/:id', '/preview/product/:id'], (req, res, next) => {
  const id = req.params.id;
  if (!id || id === 'all') return next();
  if (req.query.admin === '1') return next();

  const prods = dataStore.getProducts();
  const p = prods.find(x => 
    String(x.id).toLowerCase() === String(id).toLowerCase() ||
    String(x.code || '').toLowerCase() === String(id).toLowerCase() ||
    String(x.barcode || '').toLowerCase() === String(id).toLowerCase()
  );
  const settings = dataStore.getSettings() || {};

  if (p) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderProductPreviewHtml(p, settings, req));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(404).send(`
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>Ø§Ù„ØµÙ†Ù ØºÙŠØ± Ù…ØªÙˆÙØ±</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>âš ï¸ Ø¹Ø°Ø±Ø§Ù‹ØŒ Ù‡Ø°Ø§ Ø§Ù„ØµÙ†Ù ØºÙŠØ± Ù…ØªÙˆÙØ± Ø£Ùˆ ØªÙ… Ø­Ø°ÙÙ‡ Ù…Ù† Ø§Ù„Ù†Ø¸Ø§Ù….</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">Ø§Ù„Ø¹ÙˆØ¯Ø© Ù„Ù„ØµÙØ­Ø© Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ©</a></p>
    </body></html>
  `);
});

// 2. Ù…Ø³Ø§Ø±Ø§Øª Ù…Ø¹Ø§ÙŠÙ†Ø© Ø§Ù„ÙÙˆØ§ØªÙŠØ± Ø§Ù„Ù…Ø³ØªÙ‚Ù„Ø© (Invoice Standalone Previews)
app.get(['/v/invoice/:id', '/view/invoice/:id', '/preview/invoice/:id', '/invoice/:id', '/invoices/:id'], (req, res, next) => {
  const id = req.params.id;
  if (!id || id === 'new' || id === 'list') return next();
  if (req.query.admin === '1') return next();

  const invoices = dataStore.getInvoices();
  const inv = invoices.find(x => 
    String(x.id).toLowerCase() === String(id).toLowerCase() ||
    String(x.invoiceNumber).toLowerCase() === String(id).toLowerCase() ||
    String(x.shamelNo || '').toLowerCase() === String(id).toLowerCase()
  );
  const settings = dataStore.getSettings() || {};

  if (inv) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderInvoicePreviewHtml(inv, settings, req));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(404).send(`
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>Ø§Ù„ÙØ§ØªÙˆØ±Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>âš ï¸ Ø¹Ø°Ø±Ø§Ù‹ØŒ Ø§Ù„ÙØ§ØªÙˆØ±Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø© Ø£Ùˆ ØªÙ… Ø­Ø°ÙÙ‡Ø§.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">Ø§Ù„Ø¹ÙˆØ¯Ø© Ù„Ù„ØµÙØ­Ø© Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ©</a></p>
    </body></html>
  `);
});

// 3. Ù…Ø³Ø§Ø±Ø§Øª Ù…Ø¹Ø§ÙŠÙ†Ø© Ø³Ù†Ø¯Ø§Øª Ø§Ù„Ù‚Ø¨Ø¶ ÙˆØ§Ù„ØµØ±Ù Ø§Ù„Ù…Ø³ØªÙ‚Ù„Ø© (Receipt Voucher Standalone Previews)
app.get(['/v/receipt/:id', '/view/receipt/:id', '/preview/receipt/:id', '/receipt/:id', '/receipts/:id', '/voucher/:id', '/vouchers/:id', '/v/voucher/:id'], (req, res, next) => {
  const id = req.params.id;
  if (!id || id === 'new' || id === 'list') return next();
  if (req.query.admin === '1') return next();

  const receipts = dataStore.getReceipts();
  const rcp = receipts.find(x => 
    String(x.id).toLowerCase() === String(id).toLowerCase() ||
    String(x.receiptNumber).toLowerCase() === String(id).toLowerCase() ||
    String(x.voucherNumber || '').toLowerCase() === String(id).toLowerCase()
  );
  const settings = dataStore.getSettings() || {};

  if (rcp) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderReceiptPreviewHtml(rcp, settings, req));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(404).send(`
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>Ø§Ù„Ø³Ù†Ø¯ Ø§Ù„Ù…Ø§Ù„ÙŠ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>âš ï¸ Ø¹Ø°Ø±Ø§Ù‹ØŒ Ø§Ù„Ø³Ù†Ø¯ Ø§Ù„Ù…Ø§Ù„ÙŠ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯ Ø£Ùˆ ØªÙ… Ø­Ø°ÙÙ‡.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">Ø§Ù„Ø¹ÙˆØ¯Ø© Ù„Ù„ØµÙØ­Ø© Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ©</a></p>
    </body></html>
  `);
});

// 4. Ù…Ø³Ø§Ø±Ø§Øª Ù…Ø¹Ø§ÙŠÙ†Ø© ÙƒØ´Ù Ø­Ø³Ø§Ø¨ Ø§Ù„Ø²Ø¨ÙˆÙ† Ø§Ù„Ù…Ø³ØªÙ‚Ù„Ø© (Customer Statement Standalone Previews)
app.get(['/v/statement/:id', '/view/statement/:id', '/preview/statement/:id', '/statement/:id', '/statements/:id', '/customer/:id', '/customers/:id'], (req, res, next) => {
  const id = req.params.id;
  if (!id || id === 'all' || id === 'new') return next();
  if (req.query.admin === '1') return next();

  const statementData = dataStore.getCustomerStatement(id);
  const settings = dataStore.getSettings() || {};

  if (statementData && statementData.customer) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderStatementPreviewHtml(statementData, settings, req));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(404).send(`
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>ÙƒØ´Ù Ø§Ù„Ø­Ø³Ø§Ø¨ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>âš ï¸ Ø¹Ø°Ø±Ø§Ù‹ØŒ Ø­Ø³Ø§Ø¨ Ø§Ù„Ø²Ø¨ÙˆÙ† ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯ Ø£Ùˆ Ù„Ø§ ÙŠØ­ØªÙˆÙŠ Ø¹Ù„Ù‰ ÙƒØ´Ù Ø­Ø³Ø§Ø¨ Ù…Ø³Ø¬Ù„.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">Ø§Ù„Ø¹ÙˆØ¯Ø© Ù„Ù„ØµÙØ­Ø© Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ©</a></p>
    </body></html>
  `);
});

// 5. ÙˆØ§Ø¬Ù‡Ø© Ø§Ù„Ù…ØªØ¬Ø± ÙˆØ§Ù„Ù…Ø¹Ø±Ø¶ Ø§Ù„Ø¹Ø§Ù… Ù„Ù„Ø²Ø¨Ø§Ø¦Ù† (Public Customer Storefront - Bloom Style)

// ================================================================
// Ø¥Ø¹Ø§Ø¯Ø© Ø§Ù„ØªÙˆØ¬ÙŠÙ‡ Ø§Ù„ØªÙ„Ù‚Ø§Ø¦ÙŠ Ù„Ù„Ù…Ø³Ø§Ø±Ø§Øª Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠØ© Ø§Ù„Ù‚Ø¯ÙŠÙ…Ø© Ø¥Ù„Ù‰ /admin/...
// Ù„Ù…Ù†Ø¹ Ø§Ù„ÙˆØµÙˆÙ„ Ø§Ù„Ù…Ø¨Ø§Ø´Ø± Ù…Ù† Ø§Ù„Ù†Ø·Ø§Ù‚ Ø§Ù„Ø¹Ø§Ù… ÙˆØ¥Ù„Ø²Ø§Ù… Ø§Ø³ØªØ®Ø¯Ø§Ù… Ø¨Ø§Ø¯Ø¦Ø© /admin/
// ================================================================
const ADMIN_LEGACY_REDIRECT_MAP = {
  '/create-invoice': '/admin/create-invoice',
  '/new-invoice': '/admin/create-invoice',
  '/pos': '/admin/pos',
  '/home': '/admin/home',
  '/today': '/admin/today',
  '/catalog': '/admin/home',
  '/customers': '/admin/customers',
  '/suppliers': '/admin/customers',
  '/invoices': '/admin/invoices',
  '/invoices-list': '/admin/invoices',
  '/receipts': '/admin/receipts',
  '/vouchers': '/admin/receipts',
  '/inventory': '/admin/inventory',
  '/stocktake': '/admin/inventory',
  '/warranties': '/admin/warranties',
  '/dashboard': '/admin/dashboard',
  '/settings': '/admin/settings',
  '/brands-audit': '/admin/brands-audit',
  '/store-manager': '/admin/store-manager',
  '/store': '/admin/store-manager'
};

app.use((req, res, next) => {
  const cleanPath = req.path.toLowerCase().replace(/\/+$/, '');

  // On the public customer store domain (or store_only mode), never redirect /store to /admin
  // and block legacy admin shortcuts from exposing the admin panel.
  if (isStoreOnlyRequest(req)) {
    if (cleanPath === '/store' || cleanPath === '/shop') {
      return next();
    }
    if (
      cleanPath === '/store-manager' ||
      cleanPath.startsWith('/store-manager/') ||
      ADMIN_LEGACY_REDIRECT_MAP[cleanPath]
    ) {
      return res.status(404).sendFile(path.join(__dirname, 'public', 'store.html'));
    }
    return next();
  }

  if (cleanPath === '/store-manager' || cleanPath === '/store') {
    return res.redirect(302, '/admin/store-manager');
  }
  if (cleanPath.startsWith('/store-manager/')) {
    return res.redirect(302, '/admin' + cleanPath);
  }

  const targetAdminRoute = ADMIN_LEGACY_REDIRECT_MAP[cleanPath];
  if (targetAdminRoute) {
    return res.redirect(302, targetAdminRoute);
  }
  next();
});

function getPublicStoreOrigin(req) {
  const protocol = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  let host = (req.headers['x-forwarded-host'] || req.get('host') || PUBLIC_STORE_DOMAIN).split(',')[0].trim();
  if (!host || host.includes('admin') || host.includes('onrender')) {
    host = PUBLIC_STORE_DOMAIN;
  }
  return `${protocol}://${host}`;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getSafeJsonLdScript(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

function buildStoreSeoHeadHtml(req) {
  const origin = getPublicStoreOrigin(req);
  const canonicalUrl = `${origin}/`;
  const settings = (typeof dataStore.getSettings === 'function' ? dataStore.getSettings() : {}) || {};
  const storeConfig = (typeof dataStore.getStoreConfig === 'function' ? dataStore.getStoreConfig() : {}) || {};
  const s = storeConfig.storeSettings || {};
  const companyName = settings.companyName || 'شركة أبو رامز للأجهزة الكهربائية';
  const phone = s.phone || settings.companyPhone || '';
  const address = s.address || settings.companyAddress || 'يعبد - الشارع الرئيسي';
  const workHours = s.workHours || 'يومياً 8:00 ص - 9:00 م';
  const rawLogo = s.companyLogo || settings.companyLogo || PERMANENT_COMPANY_LOGO;
  const logoUrl = /^https?:\/\//i.test(rawLogo) ? rawLogo : `${origin}${rawLogo.startsWith('/') ? '' : '/'}${rawLogo}`;
  const sameAs = [s.facebookUrl, s.instagramUrl, s.tiktokUrl].filter(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim()));

  const localBusiness = {
    '@context': 'https://schema.org',
    '@type': 'ElectronicsStore',
    name: companyName,
    url: canonicalUrl,
    image: logoUrl,
    logo: logoUrl,
    telephone: phone || undefined,
    priceRange: '₪₪',
    address: {
      '@type': 'PostalAddress',
      streetAddress: address,
      addressLocality: 'يعبد',
      addressRegion: 'جنين',
      addressCountry: 'PS'
    },
    openingHours: workHours,
    sameAs: sameAs.length ? sameAs : undefined,
    hasMap: (s.googleMapsUrl && /^https?:\/\//i.test(s.googleMapsUrl))
      ? s.googleMapsUrl
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
  };

  const products = (typeof dataStore.getProducts === 'function' ? dataStore.getProducts() : []) || [];
  const manualShowSet = new Set((storeConfig.manuallyShownOutOfStock || []).map(String));
  const customNames = storeConfig.customProductNames || {};
  const curRaw = s.currency || settings.currency || 'شيكل';
  const currencyCode = curRaw.includes('$') ? 'USD' : (curRaw.includes('دينار') ? 'JOD' : 'ILS');

  const topProducts = products
    .filter(p => p && p.name && !p.isSuspended && ((parseInt(p.stock) || 0) > 0 || manualShowSet.has(String(p.id))))
    .slice(0, 30);

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `منتجات ${companyName}`,
    numberOfItems: topProducts.length,
    itemListElement: topProducts.map((p, idx) => {
      const stock = parseInt(p.stock) || 0;
      const sellPrice = Math.round(parseFloat(p.sellPrice) || 0);
      const img = p.image || (Array.isArray(p.images) && p.images[0]) || rawLogo;
      const fullImg = /^https?:\/\//i.test(img) ? img : `${origin}${img.startsWith('/') ? '' : '/'}${img}`;
      const productUrl = `${origin}/p/${encodeURIComponent(p.id)}`;
      return {
        '@type': 'ListItem',
        position: idx + 1,
        item: {
          '@type': 'Product',
          name: customNames[String(p.id)] || p.name,
          url: productUrl,
          image: fullImg,
          sku: p.code || String(p.id),
          brand: p.brand && p.brand !== 'عام' ? { '@type': 'Brand', name: p.brand } : undefined,
          description: p.description || undefined,
          offers: {
            '@type': 'Offer',
            url: productUrl,
            priceCurrency: currencyCode,
            price: sellPrice,
            availability: stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            seller: { '@type': 'Organization', name: companyName }
          }
        }
      };
    })
  };

  const defaultFaqEntries = [
    {
      q: 'هل جميع الأجهزة الكهربائية أصلية وتأتي بكفالة رسمية؟',
      a: 'نعم، جميع الأجهزة في معرض أبو رامز أصلية 100% من الوكلاء المعتمدين وتأتي مع كفالة رسمية مكتوبة وفحص كامل قبل التسليم.'
    },
    {
      q: 'هل تتوفر خدمة التوصيل والتركيب لكافة مناطق جنين وفلسطين؟',
      a: 'نعم، نوفّر توصيلاً سريعاً ومباشراً إلى يعبد وجنين وكافة المدن والقرى، مع تنسيق خدمة التركيب عبر الفنيين المعتمدين للغسالات والمكيفات والشاشات والأجهزة الكبيرة.'
    },
    {
      q: 'كيف يتم الدفع؟ وهل يتوفر الدفع عند الاستلام؟',
      a: 'نعم، يتوفر الدفع نقداً عند الاستلام بعد معاينة الجهاز والتأكد من مطابقته وسلامته الكاملة، دون أي رسوم خفية.'
    },
    {
      q: 'متى يكون التوصيل مجانياً؟',
      a: 'تظهر لك قيمة التوصيل تلقائياً داخل سلة الشراء حسب منطقتك، كما يظهر شريط يوضح لك المبلغ المتبقي للحصول على التوصيل المجاني عند تجاوز الحد المعتمد.'
    },
    {
      q: 'هل تتوفر باقات خاصة لتجهيز البيت والعرسان؟',
      a: 'نعم، نوفّر باقات متكاملة مثل باقة المطبخ الكاملة (ثلاجة + غسالة + طباخ + شاشة) مع حساب تلقائي للتوفير الإجمالي وإمكانية إضافتها للسلة بضغطة واحدة أو تخصيصها عبر واتساب.'
    },
    {
      q: 'كيف أتواصل معكم للاستفسار أو الصيانة بعد البيع؟',
      a: 'يمكنك التواصل معنا مباشرة عبر واتساب أو الاتصال الهاتفي خلال ساعات العمل اليومية أو زيارة معرضنا في يعبد - الشارع الرئيسي، وفريقنا يتابع معك جميع إجراءات الكفالة والصيانة.'
    }
  ];
  const configuredFaqs = (Array.isArray(storeConfig.faqItems) ? storeConfig.faqItems : [])
    .filter(f => f && String(f.q || '').trim() && String(f.a || '').trim() && f.enabled !== false)
    .map(f => ({ q: String(f.q).trim(), a: String(f.a).trim() }));
  const faqEntries = configuredFaqs.length ? configuredFaqs : defaultFaqEntries;
  const faqDisabled = storeConfig.storeSettings && storeConfig.storeSettings.faqEnabled === false;

  const faqPage = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqEntries.map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: f.a
      }
    }))
  };

  const verifiedReviews = (Array.isArray(storeConfig.customerReviews) ? storeConfig.customerReviews : [])
    .filter(r => r && r.author && r.text && (parseFloat(r.rating) || 0) >= 1 && (parseFloat(r.rating) || 0) <= 5);
  if (verifiedReviews.length > 0) {
    const avgRating = Math.round((verifiedReviews.reduce((s, r) => s + Math.min(5, Math.max(1, parseFloat(r.rating) || 5)), 0) / verifiedReviews.length) * 10) / 10;
    localBusiness.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: avgRating,
      reviewCount: verifiedReviews.length,
      bestRating: 5,
      worstRating: 1
    };
    localBusiness.review = verifiedReviews.slice(0, 8).map(r => ({
      '@type': 'Review',
      author: { '@type': 'Person', name: String(r.author) },
      reviewBody: String(r.text),
      datePublished: r.date || undefined,
      reviewRating: {
        '@type': 'Rating',
        ratingValue: Math.min(5, Math.max(1, parseFloat(r.rating) || 5)),
        bestRating: 5,
        worstRating: 1
      }
    }));
  }

  const homeOgUrl = `${origin}/og-image.png?title=${encodeURIComponent(companyName)}&subtitle=${encodeURIComponent(address + ' • كفالة رسمية وتوصيل سريع والدفع عند الاستلام')}`;

  return [
    `<link rel="canonical" href="${escapeXml(canonicalUrl)}">`,
    `<meta property="og:url" content="${escapeXml(canonicalUrl)}">`,
    `<meta property="og:image" content="${escapeXml(homeOgUrl)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:image" content="${escapeXml(homeOgUrl)}">`,
    getSafeJsonLdScript(localBusiness),
    !faqDisabled ? getSafeJsonLdScript(faqPage) : '',
    topProducts.length ? getSafeJsonLdScript(itemList) : ''
  ].filter(Boolean).join('\n  ');
}

// توليد صور OpenGraph ديناميكية (1200x630 PNG) عند مشاركة روابط المتجر أو المنتجات أو الأقسام
app.get('/og-image.png', async (req, res) => {
  const settings = (typeof dataStore.getSettings === 'function' ? dataStore.getSettings() : {}) || {};
  const companyName = String(settings.companyName || 'شركة أبو رامز للأجهزة الكهربائية').slice(0, 56);
  const title = String(req.query.title || companyName).trim().slice(0, 74);
  const subtitle = String(req.query.subtitle || 'أجهزة كهربائية ومنزلية أصلية • كفالة رسمية وتوصيل سريع').trim().slice(0, 90);
  const brand = String(req.query.brand || '').trim().slice(0, 32);
  const price = String(req.query.price || '').trim().slice(0, 32);

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#071327"/>
      <stop offset="55%" stop-color="#0a1931"/>
      <stop offset="100%" stop-color="#17346c"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#f5c542"/>
      <stop offset="100%" stop-color="#d49b24"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <circle cx="140" cy="110" r="220" fill="#1d4ed8" opacity="0.18"/>
  <circle cx="1090" cy="540" r="260" fill="#d49b24" opacity="0.12"/>
  <rect x="44" y="44" width="1112" height="542" rx="28" fill="none" stroke="url(#gold)" stroke-opacity="0.45" stroke-width="2.5"/>
  <rect x="92" y="90" width="260" height="46" rx="23" fill="rgba(245,197,66,0.16)" stroke="#f5c542" stroke-opacity="0.6" stroke-width="1.5"/>
  <text x="222" y="120" text-anchor="middle" fill="#fde68a" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700">${escapeXml(brand || 'معرض معتمد')}</text>
  <text x="1108" y="124" text-anchor="end" fill="#e2e8f0" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="700">${escapeXml(companyName)}</text>
  <text x="1108" y="290" text-anchor="end" direction="rtl" fill="#ffffff" font-family="DejaVu Sans, Arial, sans-serif" font-size="54" font-weight="800">${escapeXml(title)}</text>
  <text x="1108" y="366" text-anchor="end" direction="rtl" fill="#cbd5e1" font-family="DejaVu Sans, Arial, sans-serif" font-size="29" font-weight="500">${escapeXml(subtitle)}</text>
  ${price ? `
  <rect x="780" y="430" width="328" height="84" rx="18" fill="url(#gold)"/>
  <text x="944" y="485" text-anchor="middle" direction="rtl" fill="#0a1931" font-family="DejaVu Sans, Arial, sans-serif" font-size="38" font-weight="900">${escapeXml(price)}</text>
  ` : `
  <rect x="760" y="430" width="348" height="72" rx="18" fill="url(#gold)"/>
  <text x="934" y="476" text-anchor="middle" direction="rtl" fill="#0a1931" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" font-weight="800">اطلب الآن والدفع عند الاستلام</text>
  `}
  <text x="92" y="478" text-anchor="start" fill="#93c5fd" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700">✓ كفالة رسمية   ✓ توصيل سريع   ✓ معاينة قبل الدفع</text>
</svg>`;

  try {
    const sharpLib = require('sharp');
    const pngBuffer = await sharpLib(Buffer.from(svg)).png({ quality: 90 }).toBuffer();
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return res.send(pngBuffer);
  } catch (err) {
    const fallbackLogo = path.join(__dirname, 'public', 'images', 'company-logo.png');
    if (fs.existsSync(fallbackLogo)) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.sendFile(fallbackLogo);
    }
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    return res.send(svg);
  }
});

const CATEGORY_SEO_SLUGS = [
  { slug: 'refrigerators', match: ['ثلاجات', 'برادات', 'ثلاجة', 'براد', 'refrigerator', 'fridge'], label: 'ثلاجات وبرادات' },
  { slug: 'freezers', match: ['فريزر', 'مجمد', 'freezer'], label: 'فريزرات ومجمدات' },
  { slug: 'washing-machines', match: ['غسالات', 'غسالة', 'washer'], label: 'غسالات ملابس' },
  { slug: 'dryers', match: ['نشافات', 'نشافة', 'مجفف', 'dryer'], label: 'نشافات ومجففات' },
  { slug: 'dishwashers', match: ['جلايات', 'جلاية', 'صحون', 'dishwasher'], label: 'جلايات صحون' },
  { slug: 'tvs', match: ['شاشات', 'تلفزيون', 'شاشة', 'tv'], label: 'شاشات وتلفزيونات' },
  { slug: 'air-conditioners', match: ['مكيفات', 'مكيف', 'كنديشن', 'تكييف', 'ac'], label: 'مكيفات وتبريد' },
  { slug: 'ovens-stoves', match: ['طباخات', 'غازات', 'غاز', 'فرن', 'أفران', 'stove', 'oven'], label: 'طباخات وغازات وأفران' },
  { slug: 'microwaves', match: ['مايكروويف', 'مايكرويف', 'ميكروويف', 'microwave'], label: 'مايكروويف' },
  { slug: 'vacuums', match: ['مكانس', 'مكنسة', 'vacuum'], label: 'مكانس كهربائية' },
  { slug: 'small-appliances', match: ['صغيرة', 'خلاط', 'مكواة', 'غلاية', 'قلاية'], label: 'أجهزة منزلية صغيرة' }
];

function slugifySeoSegment(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\u0600-\u06FFa-z0-9-]/g, '');
}

function getCategorySlug(catName) {
  const lower = String(catName || '').toLowerCase();
  const hit = CATEGORY_SEO_SLUGS.find(c => c.match.some(k => lower.includes(k)));
  return hit ? hit.slug : slugifySeoSegment(catName);
}

function resolveCategoryFromSlug(rawSlug, availableCategories) {
  const decoded = decodeURIComponent(String(rawSlug || '')).trim();
  const lower = decoded.toLowerCase();
  const slugDef = CATEGORY_SEO_SLUGS.find(c => c.slug === lower);
  if (slugDef) {
    const matchedReal = (availableCategories || []).find(cat =>
      slugDef.match.some(k => String(cat || '').toLowerCase().includes(k))
    );
    return { name: matchedReal || slugDef.label, slug: slugDef.slug, filterValue: matchedReal || slugDef.match[0] };
  }
  const exact = (availableCategories || []).find(cat =>
    String(cat || '').toLowerCase() === lower || slugifySeoSegment(cat) === lower
  );
  return { name: exact || decoded.replace(/-/g, ' '), slug: getCategorySlug(exact || decoded), filterValue: exact || decoded.replace(/-/g, ' ') };
}

function resolveBrandFromSlug(rawSlug, availableBrands) {
  const decoded = decodeURIComponent(String(rawSlug || '')).trim();
  const lower = decoded.toLowerCase();
  const exact = (availableBrands || []).find(b =>
    String(b || '').toLowerCase() === lower || slugifySeoSegment(b) === lower
  );
  const label = exact || (decoded.length <= 3 ? decoded.toUpperCase() : decoded.replace(/-/g, ' '));
  return { name: label, slug: slugifySeoSegment(label), filterValue: label };
}

function renderStoreHtmlWithSeo(req, res, statusCode = 200, landingContext = null) {
  try {
    const filePath = path.join(__dirname, 'public', 'store.html');
    let html = fs.readFileSync(filePath, 'utf8');
    let seoBlock = buildStoreSeoHeadHtml(req);

    if (landingContext) {
      const origin = getPublicStoreOrigin(req);
      const settings = (typeof dataStore.getSettings === 'function' ? dataStore.getSettings() : {}) || {};
      const storeConfig = (typeof dataStore.getStoreConfig === 'function' ? dataStore.getStoreConfig() : {}) || {};
      const companyName = settings.companyName || 'شركة أبو رامز للأجهزة الكهربائية';
      const address = (storeConfig.storeSettings && storeConfig.storeSettings.address) || settings.companyAddress || 'يعبد - جنين';
      const canonicalUrl = `${origin}${landingContext.path}`;

      const pageTitle = landingContext.title || `${companyName}`;
      const pageDesc = landingContext.description || `تصفّح أحدث الأجهزة الأصلية في ${companyName} (${address}) مع كفالة رسمية وتوصيل سريع والدفع عند الاستلام.`;

      html = html
        .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeXml(pageTitle)}</title>`)
        .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeXml(pageDesc)}">`)
        .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeXml(pageTitle)}">`)
        .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeXml(pageDesc)}">`);

      const breadcrumbLd = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: (landingContext.breadcrumbs || []).map((b, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: b.name,
          item: b.url.startsWith('http') ? b.url : `${origin}${b.url}`
        }))
      };

      const landingPayloadJson = JSON.stringify({
        type: landingContext.type,
        category: landingContext.category || '',
        brand: landingContext.brand || '',
        title: landingContext.heading || pageTitle,
        description: pageDesc,
        breadcrumbs: landingContext.breadcrumbs || []
      }).replace(/</g, '\\u003c');

      const ogImgUrl = `${origin}/og-image.png?title=${encodeURIComponent(landingContext.heading || pageTitle)}&subtitle=${encodeURIComponent(address + ' • كفالة رسمية وتوصيل سريع')}`;
      seoBlock = [
        `<link rel="canonical" href="${escapeXml(canonicalUrl)}">`,
        `<meta property="og:url" content="${escapeXml(canonicalUrl)}">`,
        `<meta property="og:image" content="${escapeXml(ogImgUrl)}">`,
        `<meta property="og:image:width" content="1200">`,
        `<meta property="og:image:height" content="630">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:image" content="${escapeXml(ogImgUrl)}">`,
        getSafeJsonLdScript(breadcrumbLd),
        `<script>window.__SEO_LANDING__ = ${landingPayloadJson};</script>`
      ].join('\n  ');
    }

    html = html.includes('<!-- SEO_HEAD_INJECT -->')
      ? html.replace('<!-- SEO_HEAD_INJECT -->', seoBlock)
      : html.replace('</head>', `  ${seoBlock}\n</head>`);
    res.status(statusCode).setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (err) {
    console.warn('SEO HTML inject fallback:', err.message);
    return res.status(statusCode).sendFile(path.join(__dirname, 'public', 'store.html'));
  }
}

// صفحات الهبوط المخصصة للأقسام والماركات لتصدر نتائج بحث Google المحلية (مثل ثلاجات LG في جنين/يعبد)
app.get('/category/:categorySlug/brand/:brandSlug', async (req, res) => {
  const products = (typeof dataStore.getProductsAsync === 'function' ? await dataStore.getProductsAsync() : dataStore.getProducts()) || [];
  const cats = Array.from(new Set(products.map(p => p && p.category).filter(Boolean)));
  const brands = Array.from(new Set(products.map(p => p && p.brand).filter(Boolean)));
  const catInfo = resolveCategoryFromSlug(req.params.categorySlug, cats);
  const brandInfo = resolveBrandFromSlug(req.params.brandSlug, brands);
  const heading = `${catInfo.name} ${brandInfo.name}`;
  return renderStoreHtmlWithSeo(req, res, 200, {
    type: 'category_brand',
    path: `/category/${encodeURIComponent(req.params.categorySlug)}/brand/${encodeURIComponent(req.params.brandSlug)}`,
    category: catInfo.filterValue,
    brand: brandInfo.filterValue,
    heading,
    title: `${heading} في جنين ويعبد بأفضل الأسعار | شركة أبو رامز للأجهزة الكهربائية`,
    description: `تسوّق أحدث موديلات ${heading} الأصلية في جنين ويعبد وكافة مناطق فلسطين. أسعار محدثة، كفالة رسمية معتمدة، توصيل سريع والدفع عند الاستلام من معرض أبو رامز.`,
    breadcrumbs: [
      { name: 'الرئيسية', url: '/' },
      { name: catInfo.name, url: `/category/${encodeURIComponent(req.params.categorySlug)}` },
      { name: brandInfo.name, url: `/category/${encodeURIComponent(req.params.categorySlug)}/brand/${encodeURIComponent(req.params.brandSlug)}` }
    ]
  });
});

app.get('/category/:categorySlug', async (req, res) => {
  const products = (typeof dataStore.getProductsAsync === 'function' ? await dataStore.getProductsAsync() : dataStore.getProducts()) || [];
  const cats = Array.from(new Set(products.map(p => p && p.category).filter(Boolean)));
  const catInfo = resolveCategoryFromSlug(req.params.categorySlug, cats);
  return renderStoreHtmlWithSeo(req, res, 200, {
    type: 'category',
    path: `/category/${encodeURIComponent(req.params.categorySlug)}`,
    category: catInfo.filterValue,
    brand: '',
    heading: `${catInfo.name}`,
    title: `${catInfo.name} في جنين ويعبد | شركة أبو رامز للأجهزة الكهربائية`,
    description: `اكتشف تشكيلة ${catInfo.name} الأصلية بأفضل الأسعار في جنين ويعبد وكافة مدن فلسطين. كفالة رسمية، فحص قبل التسليم، توصيل مباشر والدفع عند الاستلام.`,
    breadcrumbs: [
      { name: 'الرئيسية', url: '/' },
      { name: catInfo.name, url: `/category/${encodeURIComponent(req.params.categorySlug)}` }
    ]
  });
});

app.get('/brand/:brandSlug', async (req, res) => {
  const products = (typeof dataStore.getProductsAsync === 'function' ? await dataStore.getProductsAsync() : dataStore.getProducts()) || [];
  const brands = Array.from(new Set(products.map(p => p && p.brand).filter(Boolean)));
  const brandInfo = resolveBrandFromSlug(req.params.brandSlug, brands);
  return renderStoreHtmlWithSeo(req, res, 200, {
    type: 'brand',
    path: `/brand/${encodeURIComponent(req.params.brandSlug)}`,
    category: '',
    brand: brandInfo.filterValue,
    heading: `أجهزة ${brandInfo.name}`,
    title: `أجهزة ${brandInfo.name} الأصلية في جنين ويعبد | شركة أبو رامز للأجهزة الكهربائية`,
    description: `تصفّح كافة أجهزة ماركة ${brandInfo.name} العالمية في معرض أبو رامز (يعبد - جنين): ثلاجات، غسالات، شاشات ومكيفات بكفالة رسمية وتوصيل سريع والدفع عند الاستلام.`,
    breadcrumbs: [
      { name: 'الرئيسية', url: '/' },
      { name: 'الماركات', url: '/#brandsSection' },
      { name: brandInfo.name, url: `/brand/${encodeURIComponent(req.params.brandSlug)}` }
    ]
  });
});

// ملف robots.txt لتحسين الأرشفة وحماية المسارات الإدارية
app.get('/robots.txt', (req, res) => {
  const origin = getPublicStoreOrigin(req);
  const body = [
    'User-agent: *',
    'Allow: /',
    'Allow: /store',
    'Allow: /shop',
    'Allow: /category/',
    'Allow: /brand/',
    'Allow: /p/',
    'Allow: /product/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /api/',
    'Disallow: /v/',
    'Disallow: /invoice/',
    'Disallow: /receipt/',
    'Disallow: /voucher/',
    'Disallow: /statement/',
    `Sitemap: ${origin}/sitemap.xml`,
    ''
  ].join('\n');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(body);
});

// ملف sitemap.xml ديناميكي يشمل الصفحة الرئيسية والأقسام والماركات وجميع المنتجات المعروضة للزبائن
app.get('/sitemap.xml', async (req, res) => {
  try {
    const origin = getPublicStoreOrigin(req);
    const [products, storeConfig] = await Promise.all([
      typeof dataStore.getProductsAsync === 'function' ? dataStore.getProductsAsync() : Promise.resolve(dataStore.getProducts() || []),
      typeof dataStore.getStoreConfigAsync === 'function' ? dataStore.getStoreConfigAsync() : Promise.resolve(dataStore.getStoreConfig() || {})
    ]);
    const manualShowSet = new Set((storeConfig.manuallyShownOutOfStock || []).map(String));
    const today = new Date().toISOString().split('T')[0];

    const urls = [
      `  <url>\n    <loc>${escapeXml(origin + '/')}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`
    ];

    const activeProducts = products.filter(p => p && p.name && !p.isSuspended && ((parseInt(p.stock) || 0) > 0 || manualShowSet.has(String(p.id))));

    // Category landing pages
    const catSlugSet = new Set();
    activeProducts.forEach(p => {
      if (p.category) catSlugSet.add(getCategorySlug(p.category));
    });
    catSlugSet.forEach(slug => {
      if (!slug) return;
      urls.push(
        `  <url>\n    <loc>${escapeXml(origin + '/category/' + encodeURIComponent(slug))}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>`
      );
    });

    // Brand landing pages
    const brandSlugSet = new Set();
    activeProducts.forEach(p => {
      if (p.brand && p.brand !== 'عام' && p.brand !== 'أخرى') brandSlugSet.add(slugifySeoSegment(p.brand));
    });
    brandSlugSet.forEach(slug => {
      if (!slug) return;
      urls.push(
        `  <url>\n    <loc>${escapeXml(origin + '/brand/' + encodeURIComponent(slug))}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.85</priority>\n  </url>`
      );
    });

    activeProducts.forEach(p => {
      const lastModRaw = p.updatedAt || p.lastStockUpdate || p.createdAt || '';
      const lastMod = lastModRaw && !isNaN(Date.parse(lastModRaw))
        ? new Date(lastModRaw).toISOString().split('T')[0]
        : today;
      const loc = `${origin}/p/${encodeURIComponent(p.id)}`;
      urls.push(
        `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
      );
    });

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.send(xml);
  } catch (err) {
    console.error('Error generating sitemap.xml:', err);
    res.status(500).setHeader('Content-Type', 'text/plain; charset=utf-8').send('Error generating sitemap');
  }
});

app.get(['/', '/store', '/shop'], (req, res) => {
  if (APP_MODE === 'admin_only' || isAdminHost(req)) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  return renderStoreHtmlWithSeo(req, res, 200);
});

// 6. ÙˆØ§Ø¬Ù‡Ø© Ù†Ø¸Ø§Ù… Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© ÙˆØ§Ù„ÙƒØ§Ø´ÙŠØ± Ø§Ù„Ø¯Ø§Ø®Ù„ÙŠ Ø§Ù„Ù…Ø­Ù…ÙŠ (Protected Admin System)
// Ù…Ø³Ø§Ø±Ø§Øª Ù†Ø¸Ø§Ù… Ø§Ù„Ø£Ø¯Ù…Ù† - ÙƒÙ„ Ø´ÙŠØ¡ ØªØ­Øª /admin
app.get('/admin', (req, res) => {
  if (isStoreOnlyRequest(req)) {
    return res.status(404).sendFile(path.join(__dirname, 'public', 'store.html'));
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.get('/admin/*', (req, res, next) => {
  if (isStoreOnlyRequest(req)) {
    return res.status(404).sendFile(path.join(__dirname, 'public', 'store.html'));
  }
  // Ø¥Ø°Ø§ ÙƒØ§Ù† Ø§Ù„Ø·Ù„Ø¨ Ù„Ù…Ù„Ù Ø«Ø§Ø¨Øª (Ù…Ø«Ù„ /admin/js/... Ø£Ùˆ /admin/css/...) ÙŠØªÙ… ØªÙ‚Ø¯ÙŠÙ…Ù‡ Ù…Ù† Ù…Ø¬Ù„Ø¯ public Ø¨Ø¯Ù„Ø§Ù‹ Ù…Ù† Ø¥Ø¹Ø§Ø¯Ø© index.html
  if (req.path.includes('.')) {
    const relativeAsset = req.path.replace(/^\/admin\//, '');
    const assetPath = path.join(__dirname, 'public', relativeAsset);
    if (fs.existsSync(assetPath)) {
      return res.sendFile(assetPath);
    }
    return next();
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Ù…Ø³Ø§Ø± Ø´Ø§Ù…Ù„ Ù„Ø£ÙŠ Ù…Ø³Ø§Ø± ÙØ±Ø¹ÙŠ Ù„ØµÙØ­Ø§Øª Ø§Ù„Ù†Ø¸Ø§Ù… (SPA Fallback) Ø¯ÙˆÙ† Ø§Ù„ØªØ£Ø«ÙŠØ± Ø¹Ù„Ù‰ /api Ø£Ùˆ /uploads Ø£Ùˆ Ø§Ù„Ù…Ù„ÙØ§Øª
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.includes('.')) {
    return next();
  }
  if (APP_MODE === 'admin_only' || isAdminHost(req)) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  if (req.path.startsWith('/admin')) {
    if (isStoreOnlyRequest(req)) return renderStoreHtmlWithSeo(req, res, 404);
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  return renderStoreHtmlWithSeo(req, res, 200);
});

// ØªØ´ØºÙŠÙ„ Ø§Ù„Ø®Ø§Ø¯Ù…

// ================================================================
// Ù…Ø¹Ø§Ù„Ø¬Ø© Ø§Ù„Ø£Ø®Ø·Ø§Ø¡ Ø§Ù„Ø­Ø±Ø¬Ø© ØºÙŠØ± Ø§Ù„Ù…ØªÙˆÙ‚Ø¹Ø© â€” Ø¥Ø´Ø¹Ø§Ø± ÙÙˆØ±ÙŠ Ø¹Ø¨Ø± Telegram
// ================================================================ â€” Ø¥Ø´Ø¹Ø§Ø± ÙÙˆØ±ÙŠ Ø¹Ø¨Ø± Telegram
// ================================================================
process.on('uncaughtException', function(err) {
  console.error('ðŸ’¥ uncaughtException:', err.message);
  telegramService.sendSystemAlert('server_crash', {
    errorType: 'UncaughtException',
    error: err.message + (err.stack ? '\n' + err.stack.slice(0, 200) : '')
  }).catch(function() {}).finally(function() { process.exit(1); });
});

process.on('unhandledRejection', function(reason) {
  var msg = reason instanceof Error ? reason.message : String(reason);
  console.error('ðŸ’¥ unhandledRejection:', msg);
  telegramService.sendSystemAlert('server_crash', {
    errorType: 'UnhandledRejection',
    error: msg
  }).catch(function() {});
});

module.exports = app;

if (!process.env.VERCEL) {
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`=======================================================`);
  console.log(`ðŸš€ Ù†Ø¸Ø§Ù… Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª ÙˆØ¥ØµØ¯Ø§Ø± Ø§Ù„ÙÙˆØ§ØªÙŠØ± ÙŠØ¹Ù…Ù„ Ø¨Ù†Ø¬Ø§Ø­ Ø¹Ù„Ù‰:`);
  console.log(`ðŸ”— Ø§Ù„Ø±Ø§Ø¨Ø· Ø§Ù„Ù…Ø­Ù„ÙŠ: http://localhost:${PORT}`);
  console.log(`=======================================================`);

  // Ø¨Ø¯Ø¡ Ø¬Ø¯ÙˆÙ„Ø© Ø§Ù„Ù†Ø³Ø® Ø§Ù„Ø§Ø­ØªÙŠØ§Ø·ÙŠ Ø§Ù„ØªÙ„Ù‚Ø§Ø¦ÙŠ
  startAutoBackupSchedule();

  // â”€â”€â”€ ÙØ­Øµ Ø¬Ø§Ù‡Ø²ÙŠØ© Supabase Ù‚Ø¨Ù„ Ø§Ø³ØªÙ‚Ø¨Ø§Ù„ Ø£ÙŠ Ø·Ù„Ø¨Ø§Øª ÙƒØªØ§Ø¨Ø© â”€â”€â”€
  const [readiness] = await Promise.all([
    systemMode.verifyReadiness(),
    dataStore.initFromSupabase()
  ]);
  if (readiness.ok) {
    console.log(`âœ… ÙˆØ¶Ø¹ Ø§Ù„Ù†Ø¸Ø§Ù…: Ù‚Ø±Ø§Ø¡Ø© ÙˆÙƒØªØ§Ø¨Ø© (Read-Write Mode) â€” Ø¬Ù…ÙŠØ¹ Ø§Ù„Ø¹Ù…Ù„ÙŠØ§Øª Ù…ÙØ¹Ù‘Ù„Ø©`);
    // ØªÙ… Ø¥Ù„ØºØ§Ø¡ Ø¥Ø±Ø³Ø§Ù„ Ø¥Ø´Ø¹Ø§Ø± Ø§Ù„Ù†Ø¬Ø§Ø­ â€” ÙŠØªÙ… Ø¥Ø±Ø³Ø§Ù„ Ø¥Ø´Ø¹Ø§Ø±Ø§Øª Ø§Ù„ÙØ´Ù„ ÙÙ‚Ø·
  } else {
    console.warn(`âš ï¸ ÙˆØ¶Ø¹ Ø§Ù„Ù†Ø¸Ø§Ù…: Ù‚Ø±Ø§Ø¡Ø© ÙÙ‚Ø· (Read-Only Degraded Mode) â€” Ø³Ø¨Ø¨: ${readiness.error || 'ØªØ¹Ø°Ø± Ø§Ù„Ø§ØªØµØ§Ù„ Ø¨Ù€ Supabase'}`);
    console.warn(`   Ø³ØªÙØ±ÙØ¶ Ø¬Ù…ÙŠØ¹ Ø¹Ù…Ù„ÙŠØ§Øª Ø§Ù„Ø­ÙØ¸ ÙˆØ§Ù„ØªØ¹Ø¯ÙŠÙ„ ÙˆØ§Ù„Ø­Ø°Ù Ø­ØªÙ‰ ÙŠØ¹ÙˆØ¯ Ø§Ù„Ø§ØªØµØ§Ù„.`);
    telegramService.sendSystemAlert('startup', { mode: 'read-only', error: readiness.error }).catch(() => {});
  }

  // ÙØ­Øµ Ø¯ÙˆØ±ÙŠ ÙƒÙ„ 30 Ø«Ø§Ù†ÙŠØ© Ù„Ø§Ø³ØªØ¹Ø§Ø¯Ø© ÙˆØ¶Ø¹ Ø§Ù„ÙƒØªØ§Ø¨Ø© Ø¹Ù†Ø¯ Ø¹ÙˆØ¯Ø© Ø§Ù„Ø§ØªØµØ§Ù„
  systemMode.startPeriodicHealthCheck(30000, async () => {
    // Fix: عند إعادة الاتصال، ندفع البيانات المحلية الحديثة إلى Supabase
    // بدلاً من سحب بيانات قديمة منها تؤدي لفساد البيانات
    console.log('🔄 عادت قاعدة Supabase — جاري رفع البيانات المحلية الأحدث إلى الجداول المنفصلة...');
    try {
      const localCustomers = dataStore.getCustomers();
      const localSuppliers = dataStore.getSuppliers();
      const localInvoices = dataStore.getInvoices().slice(0, 100);
      const localReceipts = dataStore.getReceipts().slice(0, 100);

      await Promise.all([
        localCustomers.length > 0 ? dataStore.upsertRowsSafe('customers', localCustomers, dataStore.mapCustomerRow, 100) : Promise.resolve(),
        localSuppliers.length > 0 ? dataStore.upsertRowsSafe('suppliers', localSuppliers, dataStore.mapSupplierRow, 100) : Promise.resolve(),
        localInvoices.length > 0 ? dataStore.upsertRowsSafe('invoices', localInvoices, dataStore.mapInvoiceRow, 100) : Promise.resolve(),
        localReceipts.length > 0 ? dataStore.upsertRowsSafe('receipts', localReceipts, dataStore.mapReceiptRow, 100) : Promise.resolve()
      ]);
      console.log('✅ تم رفع البيانات المحلية الحديثة إلى جداول Supabase بنجاح بعد إعادة الاتصال');
    } catch (pushErr) {
      console.warn('⚠️ تعذر رفع البيانات المحلية بعد إعادة الاتصال:', pushErr.message);
    }
  });

  // ØªØ­Ø¯ÙŠØ« Ø¯ÙˆØ±ÙŠ ÙƒÙ„ 3 Ø¯Ù‚Ø§Ø¦Ù‚ Ù„Ù…Ø²Ø§Ù…Ù†Ø© Ø§Ù„Ø¨ÙŠØ§Ù†Ø§Øª Ø¨ÙŠÙ† Ø§Ù„Ø³ÙŠØ±ÙØ±Ø§Øª
  const CLOUD_REFRESH_INTERVAL = 3 * 60 * 1000; // 3 Ø¯Ù‚Ø§Ø¦Ù‚
  setInterval(async () => {
    try {
      await dataStore.refreshFromCloud();
    } catch (err) {
      console.warn('âš ï¸ Ø®Ø·Ø£ ÙÙŠ Ø§Ù„ØªØ­Ø¯ÙŠØ« Ø§Ù„Ø¯ÙˆØ±ÙŠ Ù…Ù† Supabase:', err.message);
    }
  }, CLOUD_REFRESH_INTERVAL);
  console.log('âœ… ØªÙ… ØªÙØ¹ÙŠÙ„ Ø§Ù„ØªØ­Ø¯ÙŠØ« Ø§Ù„Ø¯ÙˆØ±ÙŠ Ù…Ù† Supabase ÙƒÙ„ 3 Ø¯Ù‚Ø§Ø¦Ù‚');
});
}
