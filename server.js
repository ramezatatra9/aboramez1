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
const deviceCrypto = require('./deviceCrypto');
const securityStore = require('./securityStore');
const rbacService = require('./rbacService');
const permissionRedactor = require('./permissionRedactor');
const totpSecurity = require('./totpSecurity');
const telegramOtpService = require('./telegramOtpService');
let sharp = null;
try { sharp = require('sharp'); } catch (_) {}
const requireAuth = (req, res, next) => authSecurity.requireTrustedSession({ adminOnly: false }, req, res, next);
const requireAdmin = (req, res, next) => authSecurity.requireTrustedSession({ adminOnly: true }, req, res, next);
const requirePermission = (perm) => (req, res, next) => authSecurity.requireTrustedSession({ requiredPermission: perm }, req, res, next);
const requireAnyPermission = (perms) => (req, res, next) => authSecurity.requireTrustedSession({ anyPermissions: perms }, req, res, next);
const getReqPerms = (req) => (
  req && req.isSyncClient && Array.isArray(req.syncPermissions)
    ? req.syncPermissions
    : (Array.isArray(req?.authSession?.permissions) ? req.authSession.permissions : [])
);
const { computeDashboardStats } = require('./dashboardStats');
const { getDefaultBrandLogo } = require('./brandLogos');
const {
  generateInvoiceFingerprint,
  generateReceiptFingerprint,
  checkIdempotency,
  resolveIdempotency,
  releaseIdempotency
} = require('./idempotency');
const {
  INSTALLMENT_MAX_MONTHS,
  INSTALLMENT_MAX_DAYS,
  calculateCartInstallment
} = require('./utils/installmentPricing');

const app = express();
const PORT = process.env.PORT || 3000;

// إعداد مجلد الرفع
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

// إعداد Multer لتخزين صور المنتجات
function formatServerDateTime(dateInput) {
  const d = new Date(dateInput || Date.now());
  const day = d.getDate();
  const month = d.getMonth() + 1;
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, '0');
  const period = hours >= 12 ? 'مساءً' : 'صباحاً';
  hours = hours % 12 || 12;
  return `${day}-${month}-${year} الساعة ${hours}:${minutes} ${period}`;
}

function escapeHtmlServer(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isValidPdfBuffer(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 500) return false;
  const header = buf.subarray(0, 5).toString('ascii');
  return header === '%PDF-';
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
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB لأجهزة الأندرويد والكاميرات عالية الدقة
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp|gif|svg|bmp/;
    const ext = allowed.test(path.extname(file.originalname).toLowerCase());
    const mime = allowed.test(file.mimetype) || file.mimetype.startsWith('image/');
    if (ext || mime) {
      return cb(null, true);
    }
    cb(new Error('الملف المرفوع يجب أن يكون صورة'));
  }
});

// إعداد Multer لتخزين ملفات الـ PDF المؤقتة في الذاكرة للإرسال المباشر لتيليجرام
const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } // 25MB
});

// Middlewares & Security Hardening
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  if (proto === 'https' && process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const EXTRA_CORS_ORIGINS = new Set(
  String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
);
function isAllowedCorsOrigin(origin) {
  if (!origin) return true;
  const o = String(origin).trim().toLowerCase();
  if (EXTRA_CORS_ORIGINS.has(o)) return true;
  if (o.startsWith('capacitor://') || o.startsWith('ionic://')) return true;
  try {
    const u = new URL(o);
    const h = u.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === 'ramez.pro' ||
      h.endsWith('.ramez.pro') ||
      h === 'aboramez.store' ||
      h.endsWith('.aboramez.store') ||
      h.endsWith('.onrender.com') ||
      h.endsWith('.vercel.app')
    );
  } catch (_) {
    return false;
  }
}

app.use(compression({ threshold: 1024 }));
app.use(cors({
  origin: (origin, cb) => cb(null, isAllowedCorsOrigin(origin)),
  credentials: true
}));
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Lightweight in-memory rate limiter (auto-pruned, zero dependencies)
function createSimpleRateLimiter({ windowMs = 60 * 1000, max = 30, message = 'طلبات كثيرة جداً، يرجى المحاولة بعد قليل.' }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits.entries()) {
      if (now >= v.resetAt) hits.delete(k);
    }
  }, Math.max(windowMs, 60 * 1000));
  if (typeof timer.unref === 'function') timer.unref();

  return (req, res, next) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ success: false, error: message, retryAfterSec: retrySec });
    }
    next();
  };
}

app.use(['/api/auth/', '/api/admin/'], (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  if (req.path.includes('device-approval-confirm') || req.path.includes('device-telegram-action')) {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});
app.use('/api/auth/login', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 10, message: 'محاولات تسجيل دخول كثيرة، انتظر دقيقة ثم أعد المحاولة.' }));
app.use('/api/auth/verify-2fa', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 20, message: 'محاولات تحقق كثيرة، انتظر دقيقة ثم أعد المحاولة.' }));
app.use('/api/auth/resend-login-otp', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 6, message: 'طلبات إعادة إرسال كثيرة، انتظر دقيقة ثم أعد المحاولة.' }));
app.use('/api/auth/challenge', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 30, message: 'طلبات تحدّي كثيرة، يرجى الانتظار قليلاً.' }));
app.use('/api/auth/device-approval-confirm', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 20, message: 'طلبات تأكيد كثيرة، يرجى الانتظار دقيقة.' }));
app.use('/api/public/orders', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 15, message: 'تم إرسال عدة طلبات متتالية، يرجى الانتظار دقيقة.' }));
app.use('/api/public/restock-alerts', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 20, message: 'طلبات كثيرة، يرجى الانتظار دقيقة.' }));
app.use('/api/public/orders/track', createSimpleRateLimiter({ windowMs: 60 * 1000, max: 25, message: 'محاولات تتبع كثيرة، يرجى الانتظار دقيقة.' }));

// الملفات الثابتة
app.use(express.static(path.join(__dirname, 'public'), { index: false, maxAge: '2h', etag: true }));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d', etag: true }));

// ─── فحص جاهزية Supabase قبل كل عملية كتابة (Read-Only Degraded Mode) ───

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

// ─── endpoints للصحة والجاهزية ───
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
// APIs: الهوية التشفيرية للجهاز، طلبات الموافقة المركزية، جلسات HttpOnly،
//       تكامل Telegram Inline Keyboard، Security Center، وسجل التدقيق
// ================================================================

// 1) إصدار تحدي (Nonce) عشوائي قصير الصلاحية لإثبات امتلاك المفتاح الخاص
app.post('/api/auth/challenge', async (req, res) => {
  try {
    const { deviceId, publicKeyJwk, purpose, requestId } = req.body || {};
    const result = await authSecurity.issueChallenge({ deviceId, publicKeyJwk, purpose, requestId });
    if (!result.ok) {
      return res.status(result.status || 400).json({ success: false, code: result.code, error: result.error });
    }
    res.json({
      success: true,
      challengeId: result.challengeId,
      nonce: result.nonce,
      message: result.message,
      expiresAt: result.expiresAt,
      purpose: result.purpose
    });
  } catch (err) {
    console.error('challenge error:', err);
    res.status(503).json({ success: false, error: 'تعذر إنشاء تحدي التحقق حالياً' });
  }
});

// 2) فحص حالة الجهاز والطلب عند Refresh (يعتمد كوكي HttpOnly وقاعدة البيانات مباشرةً دون كاش قديم)
app.get('/api/auth/device-status', async (req, res) => {
  try {
    const queryDeviceId = req.query.deviceId ? String(req.query.deviceId).trim().slice(0, 128) : null;
    const info = await authSecurity.inspectClientDeviceStatus(req, queryDeviceId);
    const safeSettings = authSecurity.sanitizeSettingsForCaller(info.settings, false);
    let currentUser = null;
    if (info.auth.valid) {
      const liveAuth = authSecurity.resolveFreshSessionPermissions(info.auth.session, info.settings);
      const users = authSecurity.getConfiguredSecurityUsers(info.settings);
      const liveUser = users.find(u => u.id === info.auth.session.userId);
      currentUser = liveUser
        ? authSecurity.buildSafeUserForClient(liveUser, info.settings, users)
        : {
            id: info.auth.session.userId,
            name: info.auth.session.userName,
            role: liveAuth.role,
            isSuperAdmin: liveAuth.isSuperAdmin,
            hideCosts: info.auth.session.hideCosts,
            permissions: liveAuth.permissions,
            totpEnabled: false,
            twoFactorSetupRequired: false
          };
    }

    res.json({
      success: true,
      pinLockEnabled: safeSettings.pinLockEnabled,
      deviceLockEnabled: safeSettings.deviceLockEnabled,
      hideCostsFromCashier: safeSettings.hideCostsFromCashier,
      pinLengths: safeSettings.pinLengths,
      userHints: safeSettings.securityUserHints,
      hasAnyApprovedDevice: Boolean(info.hasAnyApprovedDevice),
      hasAnyDeviceInSystem: Boolean(info.hasAnyDeviceInSystem),
      deviceStatus: info.deviceStatus,
      device: info.device,
      activeRequest: info.activeRequest,
      sessionValid: Boolean(info.auth.valid),
      revoked: Boolean(info.auth.revoked),
      authReason: info.auth.reason || null,
      currentUser
    });
  } catch (err) {
    console.error('device-status error:', err);
    res.status(503).json({ success: false, code: 'AUTH_STATUS_UNAVAILABLE', error: 'تعذر التحقق من حالة الجهاز من الخادم' });
  }
});

// 3) تسجيل الدخول بـ PIN + إثبات تشفيري ECDSA P-256 (لا يُمنح أي session token داخل JSON أو localStorage)
app.post('/api/auth/login', async (req, res) => {
  try {
    const { pin, deviceId, publicKeyJwk, challengeId, nonce, signature } = req.body || {};
    const result = await authSecurity.authenticatePinLogin({
      req,
      res,
      pin,
      deviceId: deviceId || authSecurity.getRequestDeviceId(req),
      publicKeyJwk,
      challengeId,
      nonce,
      signature
    });
    if (result.requires2FA) {
      return res.status(200).json({
        success: false,
        requires2FA: true,
        code: result.code,
        twoFactorToken: result.twoFactorToken,
        channels: result.channels || ['totp'],
        expiresAt: result.expiresAt,
        telegramOtpSent: Boolean(result.telegramOtpSent),
        telegramOtpError: result.telegramOtpError || null,
        telegramOtpExpiresAt: result.telegramOtpExpiresAt || null,
        otpExpiresInSec: result.otpExpiresInSec || null,
        resendCooldownSec: result.resendCooldownSec || null,
        hasRecoveryCodes: Boolean(result.hasRecoveryCodes),
        userHint: result.userHint,
        error: result.error
      });
    }
    if (!result.ok) {
      return res.status(result.status || 401).json({
        success: false,
        code: result.code,
        deviceStatus: result.deviceStatus || null,
        requestId: result.requestId || null,
        expiresAt: result.expiresAt || null,
        telegramAlertSent: Boolean(result.telegramAlertSent),
        telegramAlertError: result.telegramAlertError || null,
        device: result.device || null,
        retryAfterSec: result.retryAfterSec || null,
        error: result.error
      });
    }
    res.json({
      success: true,
      bootstrapped: Boolean(result.bootstrapped),
      user: result.user,
      device: result.device
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(503).json({ success: false, error: 'تعذر إتمام تسجيل الدخول حالياً' });
  }
});

// 3b) التحقق الثنائي (كود تيليجرام صالح لمدة دقيقة / Google Authenticator TOTP / Recovery Code)
app.post('/api/auth/verify-2fa', async (req, res) => {
  try {
    const { twoFactorToken, code, isRecoveryCode } = req.body || {};
    const result = await authSecurity.verifyTwoFactorLogin({
      req,
      res,
      twoFactorToken,
      code,
      isRecoveryCode: Boolean(isRecoveryCode)
    });
    if (!result.ok) {
      return res.status(result.status || 401).json({
        success: false,
        code: result.code,
        error: result.error
      });
    }
    res.json({
      success: true,
      verifiedMethod: result.verifiedMethod || 'totp',
      usedRecoveryCode: Boolean(result.usedRecoveryCode),
      user: result.user,
      device: result.device
    });
  } catch (err) {
    console.error('verify-2fa error:', err);
    res.status(503).json({ success: false, error: 'تعذر إتمام التحقق الثنائي حالياً' });
  }
});

// 3b2) إعادة إرسال كود تحقق تيليجرام عند تسجيل الدخول (صالح لمدة دقيقة واحدة)
app.post('/api/auth/resend-login-otp', async (req, res) => {
  try {
    const { twoFactorToken } = req.body || {};
    const result = await authSecurity.resendTwoFactorLoginOtp({ req, twoFactorToken });
    if (!result.ok) {
      return res.status(result.status || 400).json({
        success: false,
        code: result.code,
        retryAfterSec: result.retryAfterSec || null,
        error: result.error
      });
    }
    res.json({
      success: true,
      telegramOtpSent: Boolean(result.telegramOtpSent),
      telegramOtpExpiresAt: result.telegramOtpExpiresAt,
      otpExpiresInSec: result.otpExpiresInSec,
      resendCooldownSec: result.resendCooldownSec,
      resendsRemaining: result.resendsRemaining,
      message: result.message
    });
  } catch (err) {
    console.error('resend-login-otp error:', err);
    res.status(503).json({ success: false, error: 'تعذر إعادة إرسال كود التحقق حالياً' });
  }
});

// 3c) رابط التحقق المؤقت لمرة واحدة عبر Telegram (GET يعرض صفحة تأكيد صريحة فقط ولا ينفذ العملية!)
app.get('/api/auth/telegram-otp/verify', async (req, res) => {
  try {
    const otpId = String(req.query.id || '').trim();
    const rawToken = String(req.query.t || '').trim();
    if (!otpId || !rawToken) {
      return res.status(400).send(telegramOtpService.renderOtpConfirmationPageHtml({ errorMsg: 'رابط التحقق غير مكتمل.' }));
    }
    const check = await telegramOtpService.verifyTokenHashMatch(otpId, rawToken);
    if (!check.ok) {
      return res.status(400).send(telegramOtpService.renderOtpConfirmationPageHtml({ errorMsg: check.error }));
    }
    const nonce = telegramOtpService.createConfirmNonce(otpId);
    return res.status(200).send(telegramOtpService.renderOtpConfirmationPageHtml({
      record: check.record,
      rawToken,
      nonce
    }));
  } catch (err) {
    return res.status(500).send(telegramOtpService.renderOtpConfirmationPageHtml({ errorMsg: 'حدث خطأ أثناء التحقق من الرابط.' }));
  }
});

// 3d) تأكيد واستهلاك رمز التحقق لمرة واحدة عبر Telegram (POST ذري يمنع إعادة الاستخدام)
app.post('/api/auth/telegram-otp/verify', async (req, res) => {
  try {
    const otpId = String(req.body?.id || '').trim();
    const rawToken = String(req.body?.t || '').trim();
    const nonce = String(req.body?.nonce || '').trim();
    const { settings, botToken } = await authSecurity.resolveAuthTelegramSettings();
    const result = await telegramOtpService.confirmAndConsumeToken({
      otpId,
      rawToken,
      nonce,
      requestIp: authSecurity.getClientIp(req),
      settings,
      botToken
    });
    if (!result.ok) {
      return res.status(result.status || 400).send(telegramOtpService.renderOtpConfirmationPageHtml({ errorMsg: result.error }));
    }
    const msgNote = result.messageDeleted
      ? `تم تأكيد العملية "${result.record.actionLabel}" بنجاح وتم حذف رسالة Telegram التي تحتوي على الرابط.`
      : `تم تأكيد العملية "${result.record.actionLabel}" بنجاح وإبطال الرابط نهائياً.`;
    return res.status(200).send(telegramOtpService.renderOtpConfirmationPageHtml({ doneMsg: msgNote }));
  } catch (err) {
    return res.status(500).send(telegramOtpService.renderOtpConfirmationPageHtml({ errorMsg: 'تعذر إتمام عملية التحقق حالياً.' }));
  }
});

// 4) إكمال الدخول بعد الموافقة (يتطلب إثبات امتلاك المفتاح الخاص بتوقيع تحدٍ جديد!)
app.post('/api/auth/complete-approval', async (req, res) => {
  try {
    const { requestId, deviceId, publicKeyJwk, challengeId, nonce, signature } = req.body || {};
    const result = await authSecurity.completeApprovedRequest({
      req, res, requestId, deviceId, publicKeyJwk, challengeId, nonce, signature
    });
    if (!result.ok) {
      return res.status(result.status || 403).json({
        success: false,
        code: result.code,
        deviceStatus: result.deviceStatus || null,
        error: result.error
      });
    }
    res.json({
      success: true,
      user: result.user,
      device: result.device
    });
  } catch (err) {
    console.error('complete-approval error:', err);
    res.status(503).json({ success: false, error: 'تعذر إكمال الدخول بعد الموافقة' });
  }
});

// 5) إعادة إرسال إشعار Telegram لنفس الطلب المعلّق دون إنشاء طلب مكرر
app.post('/api/auth/resend-approval', async (req, res) => {
  try {
    const requestId = req.body && req.body.requestId ? String(req.body.requestId).trim() : null;
    const result = await authSecurity.resendPendingRequestAlert({ req, requestId });
    if (!result.ok && !result.skipped) {
      return res.status(result.status || 400).json({
        success: false,
        code: result.code || null,
        deviceStatus: result.deviceStatus || null,
        error: result.error || 'تعذر إعادة إرسال إشعار الموافقة'
      });
    }
    res.json({
      success: true,
      sent: Boolean(result.ok),
      skipped: Boolean(result.skipped),
      requestId: result.request ? result.request.requestId : null,
      expiresAt: result.request ? result.request.expiresAt : null
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6) مسح كوكي الطلب المعلّق/المنتهي فقط لبدء إعادة التسجيل من جديد
app.post('/api/auth/reset-pending', (req, res) => {
  authSecurity.clearPendingRequestCookie(res);
  res.json({ success: true });
});

// 7) تسجيل الخروج الآمن وإلغاء الجلسة على الخادم فوراً
app.post('/api/auth/logout', async (req, res) => {
  try {
    const { token } = authSecurity.getRequestSessionToken(req);
    if (token) {
      await securityStore.revokeSessionByTokenHash(deviceCrypto.sha256Hex(token), 'LOGOUT').catch(() => {});
    }
    authSecurity.clearAuthCookies(res);
    res.json({ success: true });
  } catch (err) {
    authSecurity.clearAuthCookies(res);
    res.status(500).json({ success: false, error: err.message });
  }
});

// 8) صفحة تأكيد رابط الموافقة/الرفض الآمنة (GET لا ينفّذ أي قرار إطلاقاً!)
app.get('/api/auth/device-approval-confirm', async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try {
    const rid = String(req.query.rid || '').trim();
    const token = String(req.query.t || '').trim();
    if (!rid || !token) {
      return res.status(400).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'رابط التأكيد غير مكتمل أو غير صالح.' }));
    }
    let request = await securityStore.getApprovalRequestById(rid);
    if (!request) {
      return res.status(404).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'طلب الموافقة غير موجود.' }));
    }
    request = await authSecurity.refreshRequestExpiryIfNeeded(request);
    if (request.status === 'expired') {
      return res.status(410).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'انتهت صلاحية هذا الطلب. اطلب من الجهاز إعادة التسجيل.' }));
    }
    if (request.status !== 'pending') {
      return res.status(409).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: `تم البت في هذا الطلب مسبقاً (${request.status}).` }));
    }
    if (!request.approvalTokenHash || request.tokenUsedAt || !deviceCrypto.timingSafeEqualHexOrStr(deviceCrypto.sha256Hex(token), request.approvalTokenHash)) {
      return res.status(403).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'رمز التحقق غير صالح أو تم استخدامه مسبقاً.' }));
    }
    return res.send(authSecurity.renderApprovalConfirmationHtml({ request, token }));
  } catch (err) {
    return res.status(500).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'حدث خطأ أثناء تحميل صفحة التأكيد.' }));
  }
});

// 9) تنفيذ الموافقة/الرفض عبر POST صريح فقط مع CSRF nonce وتوكن أحادي الاستخدام
app.post('/api/auth/device-approval-confirm', async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try {
    const rid = String(req.body?.rid || '').trim();
    const token = String(req.body?.t || '').trim();
    const csrf = String(req.body?.csrf || '').trim();
    const decision = String(req.body?.decision || '').trim();
    if (!rid || !token || !csrf || !['approve', 'reject'].includes(decision)) {
      return res.status(400).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'بيانات التأكيد غير صالحة.' }));
    }
    if (!authSecurity.consumeConfirmPageNonce(csrf, rid)) {
      return res.status(403).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'انتهت صلاحية جلسة صفحة التأكيد أو تم إرسالها مسبقاً.' }));
    }
    const result = await authSecurity.decideApprovalRequest({
      requestId: rid,
      decision,
      actorId: 'telegram-link-admin',
      actorName: 'المدير (رابط تأكيد Telegram آمن)',
      via: 'telegram_link',
      expectedToken: token,
      req
    });
    if (!result.ok) {
      return res.status(result.status || 403).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: result.error }));
    }
    const doneMsg = decision === 'approve'
      ? `تمت الموافقة على الجهاز ${result.device.shortCode} بنجاح!`
      : `تم رفض طلب الجهاز ${result.device.shortCode} بنجاح!`;
    return res.send(authSecurity.renderApprovalConfirmationHtml({ doneMsg }));
  } catch (err) {
    return res.status(500).send(authSecurity.renderApprovalConfirmationHtml({ errorMsg: 'تعذر تنفيذ القرار حالياً.' }));
  }
});

// 10) المسار القديم — لا ينفذ أي قرار عبر GET أبداً! (حماية ضد Link Scanners)
app.get('/api/auth/device-telegram-action', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return res.status(410).send(authSecurity.renderApprovalConfirmationHtml({
    errorMsg: 'تم إيقاف روابط الموافقة المباشرة (GET) لأسباب أمنية. استخدم الأزرار أو رابط التأكيد الآمن في أحدث رسالة Telegram أو افتح لوحة Security Center.'
  }));
});

// 11) Telegram Webhook لمعالجة أزرار Inline Keyboard Callback
app.post('/api/telegram/webhook', async (req, res) => {
  try {
    const out = await authSecurity.handleTelegramWebhook(req);
    return res.status(out.ok ? 200 : (out.status || 200)).json({ ok: Boolean(out.ok), ignored: Boolean(out.ignored) });
  } catch (err) {
    console.error('Telegram webhook error:', err.message);
    return res.status(200).json({ ok: false });
  }
});

// 12) تفعيل Telegram Webhook من لوحة الإدارة
app.post('/api/admin/telegram/setup-webhook', requirePermission('telegram.webhook'), async (req, res) => {
  try {
    const { settings, botToken } = await authSecurity.resolveAuthTelegramSettings();
    if (!botToken) return res.status(400).json({ success: false, error: 'Bot Token غير مضبوط' });
    const baseUrl = (req.body && req.body.baseUrl ? String(req.body.baseUrl).trim().replace(/\/+$/, '') : authSecurity.buildBaseUrl(req));
    if (!baseUrl || !baseUrl.startsWith('https://')) {
      return res.status(400).json({ success: false, error: 'يتطلب Telegram Webhook رابط HTTPS عام' });
    }
    const webhookSecret = String(settings.telegramWebhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET || deviceCrypto.randomTokenHex(24)).trim();
    const webhookUrl = `${baseUrl}/api/telegram/webhook`;
    const result = await telegramService.setWebhook(botToken, webhookUrl, webhookSecret);
    if (!result.ok) {
      return res.status(502).json({ success: false, error: result.error || 'فشل ضبط Webhook في Telegram' });
    }
    await dataStore.saveSettings({ telegramWebhookSecret: webhookSecret });
    const actor = authSecurity.getAuditActor(req);
    await securityStore.appendAuditLog({
      ...actor,
      action: 'TELEGRAM_WEBHOOK_CONFIGURED',
      category: 'security',
      details: { webhookUrl }
    });
    res.json({ success: true, webhookUrl, message: 'تم تفعيل أزرار الموافقة الفورية (Inline Keyboard Webhook) في Telegram بنجاح!' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 13) Security Center: قائمة الأجهزة + الطلبات + الجلسات النشطة + حالة التخزين
app.get('/api/admin/devices', requireAnyPermission(['security.view', 'security.manage_devices']), async (req, res) => {
  try {
    const [devices, requests, sessions] = await Promise.all([
      securityStore.listDevices(),
      securityStore.listApprovalRequests(),
      securityStore.listSessions()
    ]);
    const nowMs = Date.now();
    const activeSessions = sessions.filter(s => {
      if (!s || s.revokedAt) return false;
      const absExp = new Date(s.absoluteExpiresAt || s.expiresAt || 0).getTime();
      const idleExp = s.idleExpiresAt ? new Date(s.idleExpiresAt).getTime() : absExp;
      return (!absExp || absExp > nowMs) && (!idleExp || idleExp > nowMs);
    });
    const sessionCountMap = new Map();
    activeSessions.forEach(s => {
      if (s.deviceId) sessionCountMap.set(s.deviceId, (sessionCountMap.get(s.deviceId) || 0) + 1);
    });

    const latestReqByDevice = new Map();
    for (const r of requests) {
      if (!r) continue;
      const refreshed = await authSecurity.refreshRequestExpiryIfNeeded(r);
      const prev = latestReqByDevice.get(refreshed.deviceId);
      if (!prev || new Date(refreshed.createdAt).getTime() > new Date(prev.createdAt).getTime()) {
        latestReqByDevice.set(refreshed.deviceId, refreshed);
      }
    }

    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    const settings = (await dataStore.getSettingsAsync()) || {};
    const timeouts = authSecurity.getSessionTimeouts(settings);

    const formattedDevices = devices.map(d => {
      const lastReq = latestReqByDevice.get(d.deviceId) || null;
      const count = sessionCountMap.get(d.deviceId) || 0;
      return {
        id: d.id,
        deviceId: d.deviceId,
        shortCode: d.shortCode,
        label: d.label,
        deviceType: d.deviceType || 'حاسوب مكتبي / لابتوب',
        browser: d.browser,
        os: d.os,
        keyAlgorithm: d.keyAlgorithm || 'ECDSA-P256',
        thumbprintShort: d.publicKeyThumbprint ? d.publicKeyThumbprint.slice(0, 12) : null,
        status: d.status,
        reEnrollRequired: Boolean(d.reEnrollRequired),
        hasActiveSession: count > 0,
        activeSessionsCount: count,
        isCurrentDevice: Boolean(currentDeviceId && d.deviceId === currentDeviceId),
        firstSeenAt: d.firstSeenAt,
        lastSeenAt: d.lastSeenAt,
        approvedAt: d.approvedAt,
        approvedBy: d.approvedBy,
        rejectedAt: d.rejectedAt,
        rejectedBy: d.rejectedBy,
        revokedAt: d.revokedAt,
        revokedBy: d.revokedBy,
        lastUserName: d.lastUserName,
        lastAttemptUser: d.lastAttemptUser,
        latestRequestId: lastReq ? lastReq.requestId : null,
        latestRequestStatus: lastReq ? lastReq.status : null,
        latestRequestExpiresAt: lastReq ? lastReq.expiresAt : null
      };
    });

    res.json({
      success: true,
      deviceLockEnabled: settings.deviceLockEnabled !== false,
      currentDeviceId,
      storageModes: securityStore.getStorageModeReport(),
      policy: {
        idleTimeoutMinutes: timeouts.idleMinutes,
        absoluteTimeoutHours: timeouts.absoluteHours,
        approvalExpiryMinutes: Math.round(authSecurity.getApprovalTtlMs(settings) / 60000),
        telegramWebhookConfigured: Boolean(settings.telegramWebhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET),
        telegramAllowedUserIds: settings.telegramAllowedUserIds || ''
      },
      summary: {
        total: formattedDevices.length,
        approved: formattedDevices.filter(d => d.status === 'approved').length,
        pending: formattedDevices.filter(d => d.status === 'pending').length,
        rejected: formattedDevices.filter(d => d.status === 'rejected').length,
        revoked: formattedDevices.filter(d => d.status === 'revoked').length,
        expired: formattedDevices.filter(d => d.status === 'expired').length,
        activeSessions: activeSessions.length
      },
      devices: formattedDevices
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/approve', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const dev = await securityStore.getDeviceById(targetId);
    if (!dev) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });
    const actor = authSecurity.getAuditActor(req);

    const reqs = await securityStore.listApprovalRequests();
    const pendingReq = reqs.find(r => r && r.deviceId === dev.deviceId && r.status === 'pending');
    if (pendingReq) {
      const result = await authSecurity.decideApprovalRequest({
        requestId: pendingReq.requestId,
        decision: 'approve',
        actorId: actor.actorId,
        actorName: actor.actorName,
        via: 'admin_dashboard',
        req
      });
      if (!result.ok) return res.status(result.status || 400).json({ success: false, error: result.error });
      return res.json({ success: true, device: result.device, message: `تم اعتماد الجهاز ${result.device.shortCode} بنجاح` });
    }

    const nowIso = new Date().toISOString();
    const updated = await securityStore.upsertDevice({
      ...dev,
      status: 'approved',
      approvedAt: nowIso,
      approvedBy: actor.actorName,
      rejectedAt: null,
      rejectedBy: null,
      revokedAt: null,
      revokedBy: null,
      reEnrollRequired: false,
      label: req.body?.label ? String(req.body.label).trim() : dev.label
    });
    await securityStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_APPROVED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { via: 'admin_dashboard', browser: updated.browser, os: updated.os }
    });
    res.json({ success: true, device: updated, message: `تم اعتماد الجهاز ${updated.shortCode} بنجاح` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/reject', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    if (currentDeviceId && targetId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك رفض جهازك الحالي الذي تستخدمه الآن' });
    }
    const dev = await securityStore.getDeviceById(targetId);
    if (!dev) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });
    const actor = authSecurity.getAuditActor(req);

    const reqs = await securityStore.listApprovalRequests();
    const pendingReq = reqs.find(r => r && r.deviceId === dev.deviceId && r.status === 'pending');
    if (pendingReq) {
      const result = await authSecurity.decideApprovalRequest({
        requestId: pendingReq.requestId,
        decision: 'reject',
        actorId: actor.actorId,
        actorName: actor.actorName,
        via: 'admin_dashboard',
        req
      });
      if (!result.ok) return res.status(result.status || 400).json({ success: false, error: result.error });
      return res.json({ success: true, device: result.device, message: `تم رفض الجهاز ${result.device.shortCode} نهائياً` });
    }

    const updated = await securityStore.upsertDevice({
      ...dev,
      status: 'rejected',
      rejectedAt: new Date().toISOString(),
      rejectedBy: actor.actorName
    });
    const killed = await authSecurity.revokeDeviceSessions(updated.deviceId, 'DEVICE_REJECTED');
    await securityStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_REJECTED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { via: 'admin_dashboard', sessionsTerminated: killed }
    });
    res.json({ success: true, device: updated, sessionsTerminated: killed, message: `تم رفض الجهاز ${updated.shortCode} وإنهاء جلساته` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// توافق عكسي: block = reject
app.post('/api/admin/devices/:deviceId/block', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    if (currentDeviceId && targetId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك حظر جهازك الحالي' });
    }
    const dev = await securityStore.getDeviceById(targetId);
    if (!dev) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });
    const actor = authSecurity.getAuditActor(req);
    const updated = await securityStore.upsertDevice({
      ...dev,
      status: 'rejected',
      rejectedAt: new Date().toISOString(),
      rejectedBy: actor.actorName
    });
    const killed = await authSecurity.revokeDeviceSessions(updated.deviceId, 'DEVICE_REJECTED');
    await securityStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_REJECTED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { via: 'admin_dashboard_block', sessionsTerminated: killed }
    });
    res.json({ success: true, device: updated, sessionsTerminated: killed, message: `تم رفض الجهاز ${updated.shortCode} وإيقافه` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/revoke', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    if (currentDeviceId && targetId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك إلغاء جهازك الحالي من هنا (استخدم خيار إلغاء جميع الأجهزة إن لزم)' });
    }
    const dev = await securityStore.getDeviceById(targetId);
    if (!dev) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });

    const actor = authSecurity.getAuditActor(req);
    const updated = await securityStore.upsertDevice({
      ...dev,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
      revokedBy: actor.actorName,
      reEnrollRequired: false
    });
    const killed = await authSecurity.revokeDeviceSessions(updated.deviceId, 'DEVICE_REVOKED');
    await securityStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_REVOKED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { sessionsTerminated: killed }
    });
    res.json({ success: true, device: updated, sessionsTerminated: killed, message: `تم إلغاء الثقة بالجهاز ${updated.shortCode} وإنهاء ${killed} جلسة فوراً` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/:deviceId/re-enroll', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const dev = await securityStore.getDeviceById(targetId);
    if (!dev) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });
    const actor = authSecurity.getAuditActor(req);
    const updated = await securityStore.upsertDevice({
      ...dev,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
      revokedBy: actor.actorName,
      reEnrollRequired: true
    });
    const killed = await authSecurity.revokeDeviceSessions(updated.deviceId, 'RE_ENROLL_REQUIRED');
    await securityStore.appendAuditLog({
      ...actor,
      action: 'DEVICE_RE_ENROLL_REQUESTED',
      category: 'security',
      targetId: updated.deviceId,
      targetLabel: updated.shortCode,
      details: { sessionsTerminated: killed }
    });
    res.json({ success: true, device: updated, sessionsTerminated: killed, message: `تم تفعيل إعادة التسجيل للجهاز ${updated.shortCode} — سيُطلب منه اعتماد Telegram جديد` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/revoke-all', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const includeCurrent = Boolean(req.body && req.body.includeCurrent);
    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    const actor = authSecurity.getAuditActor(req);
    const devices = await securityStore.listDevices();
    const nowIso = new Date().toISOString();
    let revokedCount = 0;

    for (const d of devices) {
      if (!includeCurrent && currentDeviceId && d.deviceId === currentDeviceId) continue;
      if (d.status !== 'revoked' || d.reEnrollRequired) {
        await securityStore.upsertDevice({
          ...d,
          status: 'revoked',
          revokedAt: nowIso,
          revokedBy: actor.actorName,
          reEnrollRequired: true
        });
        revokedCount += 1;
      }
    }
    const killed = await securityStore.revokeAllSessions({
      exceptDeviceId: includeCurrent ? null : currentDeviceId,
      reason: 'REVOKE_ALL_DEVICES'
    });
    if (includeCurrent) authSecurity.clearAuthCookies(res);

    await securityStore.appendAuditLog({
      ...actor,
      action: 'DEVICES_REVOKE_ALL',
      category: 'security',
      details: { includeCurrent, revokedCount, sessionsTerminated: killed }
    });
    res.json({
      success: true,
      revokedCount,
      sessionsTerminated: killed,
      loggedOutCurrent: includeCurrent,
      message: `تم إلغاء الثقة بـ ${revokedCount} جهاز وإنهاء ${killed} جلسة`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/devices/kick-others', requirePermission('security.manage_sessions'), async (req, res) => {
  try {
    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    const { token } = authSecurity.getRequestSessionToken(req);
    const currentTokenHash = token ? deviceCrypto.sha256Hex(token) : null;
    const killedCount = await securityStore.revokeAllSessions({
      exceptTokenHash: currentTokenHash,
      exceptDeviceId: currentDeviceId,
      reason: 'KICK_OTHER_DEVICES'
    });
    const actor = authSecurity.getAuditActor(req);
    await securityStore.appendAuditLog({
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

app.delete('/api/admin/devices/:deviceId', requirePermission('security.manage_devices'), async (req, res) => {
  try {
    const targetId = String(req.params.deviceId || '').trim();
    const currentDeviceId = req.authSession ? req.authSession.deviceId : null;
    const target = await securityStore.getDeviceById(targetId);
    if (!target) return res.status(404).json({ success: false, error: 'الجهاز غير موجود' });
    if (currentDeviceId && target.deviceId === currentDeviceId) {
      return res.status(400).json({ success: false, error: 'لا يمكنك حذف جهازك الحالي' });
    }
    await securityStore.deleteDevice(target.deviceId);
    await authSecurity.revokeDeviceSessions(target.deviceId, 'DEVICE_DELETED');
    const actor = authSecurity.getAuditActor(req);
    await securityStore.appendAuditLog({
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

app.get('/api/admin/users', requireAnyPermission(['users.view', 'security.view', 'security.manage_policies']), async (req, res) => {
  try {
    const settings = await dataStore.getSettingsAsync();
    const timeouts = authSecurity.getSessionTimeouts(settings);
    const lockout = authSecurity.getPinLockoutPolicy(settings);
    const allUsers = authSecurity.getConfiguredSecurityUsers(settings);
    const customRoles = Array.isArray(settings.customRoles) ? settings.customRoles : [];
    const safeUsers = allUsers.map(u => authSecurity.sanitizeUserForAdminList(u, settings, allUsers));
    res.json({
      success: true,
      users: safeUsers,
      roles: rbacService.getAllRoles(customRoles),
      permissionGroups: rbacService.PERMISSION_GROUPS,
      pinLockEnabled: settings.pinLockEnabled !== false,
      deviceLockEnabled: settings.deviceLockEnabled !== false,
      hideCostsFromCashier: settings.hideCostsFromCashier !== false,
      require2FAForAll: Boolean(settings.require2FAForAll),
      require2FAForAdmins: Boolean(settings.require2FAForAdmins),
      pinMinLength: lockout.pinMinLength,
      maxLoginAttempts: lockout.maxAttempts,
      lockoutMinutes: lockout.lockoutMinutes,
      telegramOtpEnabled: settings.telegramOtpEnabled !== false,
      telegramOtpTtlMinutes: Math.min(15, Math.max(2, parseInt(settings.telegramOtpTtlMinutes) || 5)),
      telegramOtpDeleteMessage: settings.telegramOtpDeleteMessage !== false,
      telegramAllowedUserIds: settings.telegramAllowedUserIds || '',
      sessionIdleTimeoutMinutes: timeouts.idleMinutes,
      sessionAbsoluteTimeoutHours: timeouts.absoluteHours,
      approvalExpiryMinutes: Math.round(authSecurity.getApprovalTtlMs(settings) / 60000),
      settingsUpdatedAt: settings.settingsUpdatedAt || null,
      settingsUpdatedBy: settings.settingsUpdatedBy || null
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/users', requireAnyPermission(['users.edit', 'users.manage_roles', 'security.manage_policies']), async (req, res) => {
  try {
    const {
      users, pinLockEnabled, deviceLockEnabled, hideCostsFromCashier,
      telegramAllowedUserIds, sessionIdleTimeoutMinutes, sessionAbsoluteTimeoutHours, approvalExpiryMinutes,
      require2FAForAll, require2FAForAdmins, pinMinLength, maxLoginAttempts, lockoutMinutes,
      telegramOtpEnabled, telegramLoginOtpEnabled, telegramOtpTtlMinutes, telegramOtpDeleteMessage
    } = req.body || {};

    const currentSettings = (await dataStore.getSettingsAsync(true)) || {};
    const customRoles = Array.isArray(currentSettings.customRoles) ? currentSettings.customRoles : [];
    const validRoleIds = new Set(rbacService.getAllRoles(customRoles).map(r => r.id));
    const existingUsers = authSecurity.getConfiguredSecurityUsers(currentSettings);
    const existingRawList = Array.isArray(currentSettings.securityUsers) ? currentSettings.securityUsers : [];
    const existingById = new Map(existingUsers.map(u => [u.id, u]));
    const existingRawById = new Map(existingRawList.filter(Boolean).map(u => [u.id, u]));
    const actorPerms = Array.isArray(req.authSession?.permissions) ? req.authSession.permissions : [];
    const actorSuper = Boolean(req.authSession?.isSuperAdmin || req.authSession?.role === 'super_admin');

    const patch = {};
    if (Array.isArray(users) && users.length > 0) {
      const plainPinsSeen = new Set();
      const normalized = [];
      for (let i = 0; i < users.length; i++) {
        const u = users[i];
        const name = String(u.name || '').trim();
        const rawPin = authSecurity.normalizePinDigits(u.pin || '');
        const desiredRole = validRoleIds.has(String(u.role || '')) ? String(u.role) : 'cashier';
        const active = u.active !== false;
        const uid = String(u.id || `u-${desiredRole}-${Date.now()}-${i}`);
        const prev = existingById.get(uid);
        const prevRaw = existingRawById.get(uid) || {};

        if (!name) return res.status(400).json({ success: false, error: `يرجى كتابة اسم الموظف في السطر ${i + 1}` });

        const priv = rbacService.validatePrivilegeBoundaries({
          actor: req.authSession,
          actorPermissions: actorPerms,
          actorIsSuperAdmin: actorSuper,
          targetExisting: prev || null,
          desiredRole,
          customRoles
        });
        if (!priv.ok && !(prev && prev.id === req.authSession?.userId && prev.role === desiredRole)) {
          return res.status(priv.status || 403).json({ success: false, error: priv.error });
        }

        let finalPinHash = '';
        let finalPinLen = 4;

        if (rawPin) {
          if (!/^\d{4,6}$/.test(rawPin)) {
            return res.status(400).json({ success: false, error: `رمز PIN للموظف "${name}" يجب أن يتكون من 4 إلى 6 أرقام` });
          }
          if (plainPinsSeen.has(rawPin)) {
            return res.status(400).json({ success: false, error: `الرمز مكرر — يجب أن يكون لكل موظف رمز PIN مختلف` });
          }
          plainPinsSeen.add(rawPin);
          finalPinHash = deviceCrypto.hashPin(rawPin);
          finalPinLen = rawPin.length;
        } else if (prev && prev.pin) {
          finalPinHash = deviceCrypto.isHashedPin(prev.pin) ? prev.pin : deviceCrypto.hashPin(prev.pin);
          finalPinLen = Number(prev.pinLength) || (deviceCrypto.isHashedPin(prev.pin) ? 4 : prev.pin.length);
        } else {
          return res.status(400).json({ success: false, error: `يرجى إدخال رمز PIN (4-6 أرقام) للموظف "${name}"` });
        }

        normalized.push({
          ...prevRaw,
          id: uid,
          name,
          pin: finalPinHash,
          pinLength: finalPinLen,
          role: desiredRole,
          active,
          hideCosts: rbacService.isAdminTierRole(desiredRole) ? false : (u.hideCosts !== false),
          telegramChatId: u.telegramChatId !== undefined ? String(u.telegramChatId || '').trim() : (prevRaw.telegramChatId || ''),
          telegramLoginOtpEnabled: u.telegramLoginOtpEnabled !== undefined ? Boolean(u.telegramLoginOtpEnabled) : (prevRaw.telegramLoginOtpEnabled !== false),
          phone: u.phone !== undefined ? String(u.phone || '').trim() : (prevRaw.phone || ''),
          jobTitle: u.jobTitle !== undefined ? String(u.jobTitle || '').trim() : (prevRaw.jobTitle || ''),
          createdAt: u.createdAt || (prev && prev.createdAt) || new Date().toISOString()
        });
      }

      if (!normalized.some(u => rbacService.isAdminTierRole(u.role) && u.active)) {
        return res.status(400).json({ success: false, error: 'يجب وجود حساب مدير عام (admin) نشط واحد على الأقل' });
      }
      patch.securityUsers = normalized;
    }

    if (pinLockEnabled !== undefined) patch.pinLockEnabled = Boolean(pinLockEnabled);
    if (deviceLockEnabled !== undefined) patch.deviceLockEnabled = Boolean(deviceLockEnabled);
    if (hideCostsFromCashier !== undefined) patch.hideCostsFromCashier = Boolean(hideCostsFromCashier);
    if (telegramAllowedUserIds !== undefined) patch.telegramAllowedUserIds = String(telegramAllowedUserIds || '').trim();
    if (sessionIdleTimeoutMinutes !== undefined) patch.sessionIdleTimeoutMinutes = Math.min(240, Math.max(5, parseInt(sessionIdleTimeoutMinutes) || 30));
    if (sessionAbsoluteTimeoutHours !== undefined) patch.sessionAbsoluteTimeoutHours = Math.min(72, Math.max(1, parseInt(sessionAbsoluteTimeoutHours) || 12));
    if (approvalExpiryMinutes !== undefined) patch.approvalExpiryMinutes = Math.min(120, Math.max(2, parseInt(approvalExpiryMinutes) || 15));
    if (require2FAForAll !== undefined) patch.require2FAForAll = Boolean(require2FAForAll);
    if (require2FAForAdmins !== undefined) patch.require2FAForAdmins = Boolean(require2FAForAdmins);
    if (pinMinLength !== undefined) patch.pinMinLength = Math.min(6, Math.max(4, parseInt(pinMinLength) || 4));
    if (maxLoginAttempts !== undefined) patch.maxLoginAttempts = Math.min(10, Math.max(3, parseInt(maxLoginAttempts) || 5));
    if (lockoutMinutes !== undefined) patch.lockoutMinutes = Math.min(60, Math.max(5, parseInt(lockoutMinutes) || 10));
    if (telegramOtpEnabled !== undefined) patch.telegramOtpEnabled = Boolean(telegramOtpEnabled);
    if (telegramLoginOtpEnabled !== undefined) patch.telegramLoginOtpEnabled = Boolean(telegramLoginOtpEnabled);
    if (telegramOtpTtlMinutes !== undefined) patch.telegramOtpTtlMinutes = Math.min(15, Math.max(2, parseInt(telegramOtpTtlMinutes) || 5));
    if (telegramOtpDeleteMessage !== undefined) patch.telegramOtpDeleteMessage = Boolean(telegramOtpDeleteMessage);

    const actor = authSecurity.getAuditActor(req);
    patch.settingsUpdatedAt = new Date().toISOString();
    patch.settingsUpdatedBy = actor.actorName;

    const updated = await dataStore.saveSettings(patch);
    await securityStore.appendAuditLog({
      ...actor,
      action: 'USERS_AND_POLICY_UPDATE',
      category: 'security',
      details: {
        updatedKeys: Object.keys(patch).filter(k => k !== 'securityUsers'),
        usersUpdated: Boolean(patch.securityUsers),
        deviceLockEnabled: updated.deviceLockEnabled
      }
    });

    const refreshedUsers = authSecurity.getConfiguredSecurityUsers(updated);
    res.json({
      success: true,
      users: refreshedUsers.map(u => authSecurity.sanitizeUserForAdminList(u, updated, refreshedUsers)),
      pinLockEnabled: updated.pinLockEnabled !== false,
      deviceLockEnabled: updated.deviceLockEnabled !== false,
      hideCostsFromCashier: updated.hideCostsFromCashier !== false,
      settingsUpdatedAt: updated.settingsUpdatedAt,
      settingsUpdatedBy: updated.settingsUpdatedBy
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// تسجيل مسارات RBAC والأمان المتقدم والمصادقة الثنائية ورموز Telegram OTP والجلسات
require('./adminSecurityRoutes').registerAdminSecurityRoutes(app, {
  requireAuth,
  requirePermission,
  requireAnyPermission
});

app.get('/api/admin/audit-logs', requirePermission('audit.view'), async (req, res) => {
  try {
    const [secLogs, legacyLogs] = await Promise.all([
      securityStore.listAuditLogs(400).catch(() => []),
      dataStore.getAuditLogsAsync(req.query.force === '1').catch(() => [])
    ]);
    const seen = new Set();
    const logs = [...secLogs, ...legacyLogs].filter(l => {
      if (!l || !l.id || seen.has(l.id)) return false;
      seen.add(l.id);
      return true;
    }).sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

    const cat = String(req.query.category || '').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(500, Math.max(10, parseInt(req.query.limit) || 150));

    let filtered = logs;
    if (cat === 'auth_attempts') {
      const authActs = new Set(['AUTH_LOGIN', 'AUTH_LOGIN_FAILED', 'AUTH_2FA_FAILED', 'AUTH_LOGIN_2FA_SUCCESS', 'AUTH_LOGIN_2FA_RECOVERY', 'DEVICE_CRYPTO_PROOF_FAILED', 'AUTH_RECOVERY_FAILED']);
      filtered = filtered.filter(l => authActs.has(String(l.action || '')));
    } else if (cat === 'failed_logins') {
      const failActs = new Set(['AUTH_LOGIN_FAILED', 'AUTH_2FA_FAILED', 'DEVICE_CRYPTO_PROOF_FAILED', 'AUTH_RECOVERY_FAILED']);
      filtered = filtered.filter(l => failActs.has(String(l.action || '')));
    } else if (cat && cat !== 'all') {
      filtered = filtered.filter(l => String(l.category || '').toLowerCase() === cat);
    }
    if (q) {
      filtered = filtered.filter(l =>
        String(l.actorName || '').toLowerCase().includes(q) ||
        String(l.action || '').toLowerCase().includes(q) ||
        String(l.targetLabel || '').toLowerCase().includes(q) ||
        String(l.deviceCode || '').toLowerCase().includes(q) ||
        String(l.requestId || '').toLowerCase().includes(q) ||
        JSON.stringify(l.details || {}).toLowerCase().includes(q)
      );
    }
    res.json({ success: true, total: filtered.length, logs: filtered.slice(0, limit) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/sync-monitor', requireAnyPermission(['integrations.sync_view', 'integrations.view']), async (req, res) => {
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
// APIs: المنتجات (Products)
// -------------------------------------------------------------

// نقطة وصول عامة لمتجر الزبائن (Public Store API) - بيانات آمنة 100% بحجب كامل لأسعار التكلفة والموردين

// ================================================================
// نقطة وصول متجر الزبائن العام (Public Store API - Almnar Style)
// بيانات آمنة 100% بحجب كامل لأسعار التكلفة والموردين + دعم الأقسام والماركات والعروض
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
// إرسال وتأكيد طلب شراء إلكتروني جديد من متجر الزبائن
// مع إشعار فوري لتيليجرام وحفظ الطلب في النظام
// ================================================================

// ================================================================
// نقطة استلام الطلبات الداخلية المباشرة بين سيرفر المتجر وسيرفر الأدمن
// ================================================================
app.post('/api/internal/orders/receive', (req, res) => {
  try {
    const internalSecret = String(process.env.INTERNAL_SYNC_KEY || process.env.SYNC_API_KEY || '').trim();
    if (!internalSecret) {
      if (process.env.ALLOW_INSECURE_INTERNAL_SYNC !== 'true') {
        return res.status(503).json({ success: false, error: 'لم يتم ضبط مفتاح المزامنة الداخلي على الخادم' });
      }
    } else {
      const provided = req.headers['x-internal-key'] || req.headers['x-api-key'] || '';
      if (!safeCompareSecret(provided, internalSecret)) {
        return res.status(401).json({ success: false, error: 'غير مصرح باستدعاء المسار الداخلي' });
      }
    }
    const order = req.body && req.body.order;
    if (!order || !order.id) {
      return res.status(400).json({ success: false, error: 'بيانات الطلب غير صالحة' });
    }
    const orders = dataStore.getOrders();
    const existingIdx = orders.findIndex(o => String(o.id) === String(order.id));
    if (existingIdx !== -1) {
      orders[existingIdx] = { ...orders[existingIdx], ...order };
    } else {
      orders.unshift(order);
    }
    dataStore.receiveExternalOrder(order);
    console.log(`📡 [Admin/Store Sync] تم استلام وحفظ الطلب #${order.id} بنجاح من السيرفر الشقيق`);
    res.json({ success: true, message: 'تم استلام الطلب بنجاح' });
  } catch (err) {
    console.error('Error receiving internal order:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/public/orders', async (req, res) => {
  try {
    const { customer, items } = req.body;
    if (!customer || !customer.name || !customer.name.trim()) {
      return res.status(400).json({ success: false, error: 'يرجى إدخال الاسم الكريم.' });
    }
    if (!customer.phone || !customer.phone.trim()) {
      return res.status(400).json({ success: false, error: 'يرجى إدخال رقم الهاتف للتواصل.' });
    }
    if (!customer.address || !customer.address.trim()) {
      return res.status(400).json({ success: false, error: 'يرجى إدخال العنوان بالتفصيل لتسليم الطلب.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'سلة المشتريات فارغة!' });
    }

    // حفظ الطلب في النظام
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

    // إرسال إشعار فوري لتيليجرام
    const settings = (typeof dataStore.getSettingsAsync === 'function' ? await dataStore.getSettingsAsync() : dataStore.getSettings()) || {};
    const telegramBotToken = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const telegramChatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
    let telegramResult = { ok: false, error: 'غير مهيأ' };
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
      message: 'تم إرسال طلبك بنجاح! رقم طلبك هو: #' + newOrder.id + '. سيتم التواصل معك هاتفياً لتأكيد موعد التوصيل.'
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

// ================================================================
// تتبع حالة الطلب العام للزبون (برقم الطلب + آخر 4 أرقام من الهاتف)
// ================================================================
app.get('/api/public/orders/track', async (req, res) => {
  try {
    const rawId = String(req.query.id || '').replace(/^#/, '').trim();
    const rawPhone = String(req.query.phone || '').replace(/[^\d]/g, '');
    if (!rawId) {
      return res.status(400).json({ success: false, error: 'يرجى إدخال رقم الطلب.' });
    }
    if (rawPhone.length < 4) {
      return res.status(400).json({ success: false, error: 'يرجى إدخال آخر 4 أرقام على الأقل من رقم الهاتف للتحقق.' });
    }
    const orders = (typeof dataStore.getOrdersAsync === 'function'
      ? await dataStore.getOrdersAsync()
      : dataStore.getOrders()) || [];
    const order = orders.find(o => String(o.id || '').toLowerCase() === rawId.toLowerCase());
    if (!order) {
      return res.status(404).json({ success: false, error: 'لم يتم العثور على طلب بهذا الرقم.' });
    }
    const orderPhoneDigits = String(order.customerPhone || order.phone || '').replace(/[^\d]/g, '');
    const suffix = rawPhone.slice(-4);
    if (!orderPhoneDigits || !orderPhoneDigits.endsWith(suffix)) {
      return res.status(403).json({ success: false, error: 'رقم الهاتف لا يطابق هذا الطلب.' });
    }
    const statusMap = {
      pending: { step: 1, label: 'قيد المراجعة والتأكيد' },
      approved: { step: 2, label: 'تم تأكيد الطلب وتجهيزه' },
      confirmed: { step: 2, label: 'تم تأكيد الطلب وتجهيزه' },
      shipped: { step: 3, label: 'خرج مع التوصيل' },
      delivered: { step: 4, label: 'تم التسليم بنجاح' },
      cancelled: { step: 0, label: 'تم إلغاء الطلب' }
    };
    const st = statusMap[String(order.status || 'pending').toLowerCase()] || statusMap.pending;
    res.json({
      success: true,
      order: {
        id: order.id,
        status: order.status || 'pending',
        statusStep: st.step,
        statusLabel: st.label,
        createdAt: order.createdAt,
        itemsCount: Array.isArray(order.items) ? order.items.reduce((s, it) => s + (parseInt(it.qty) || 1), 0) : 0,
        items: (Array.isArray(order.items) ? order.items : []).map(it => ({
          name: it.name || it.productName || 'جهاز',
          qty: parseInt(it.qty) || 1,
          price: Math.round(parseFloat(it.price || it.sellPrice) || 0)
        })),
        subtotal: Math.round(parseFloat(order.subtotal || order.total || 0) || 0),
        deliveryFee: Math.round(parseFloat(order.deliveryFee || 0) || 0),
        total: Math.round(parseFloat(order.total || 0) || 0),
        city: order.deliveryCity || order.city || ''
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: 'تعذر جلب حالة الطلب حالياً.' });
  }
});

// ================================================================
// تقارير تيليجرام الإدارية الفورية (الملخص اليومي + استحقاق الشيكات)
// ================================================================
app.post('/api/admin/reports/send-daily-summary-telegram', requirePermission('notifications.send'), async (req, res) => {
  try {
    const settings = (typeof dataStore.getSettingsAsync === 'function'
      ? await dataStore.getSettingsAsync()
      : dataStore.getSettings()) || {};
    const token = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const chatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
    if (!token || !chatId) {
      return res.status(400).json({ success: false, error: 'إعدادات تيليجرام غير مكتملة في الإعدادات.' });
    }
    const [invoices, receipts, orders, products] = await Promise.all([
      (typeof dataStore.getInvoicesAsync === 'function' ? dataStore.getInvoicesAsync() : Promise.resolve(dataStore.getInvoices?.() || [])),
      (typeof dataStore.getReceiptsAsync === 'function' ? dataStore.getReceiptsAsync() : Promise.resolve(dataStore.getReceipts?.() || [])),
      (typeof dataStore.getOrdersAsync === 'function' ? dataStore.getOrdersAsync() : Promise.resolve(dataStore.getOrders?.() || [])),
      (typeof dataStore.getProductsAsync === 'function' ? dataStore.getProductsAsync() : Promise.resolve(dataStore.getProducts?.() || []))
    ]);
    const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Hebron' });
    const isToday = (val) => {
      if (!val) return false;
      try {
        return new Date(val).toLocaleDateString('en-CA', { timeZone: 'Asia/Hebron' }) === todayIso;
      } catch (_) { return false; }
    };
    const todayInvoices = (invoices || []).filter(inv => isToday(inv.createdAt || inv.date) && inv.status !== 'cancelled' && inv.type !== 'quotation');
    const todayReceipts = (receipts || []).filter(r => isToday(r.createdAt || r.date));
    const pendingOrders = (orders || []).filter(o => String(o.status || 'pending').toLowerCase() === 'pending');
    const lowStock = (products || []).filter(p => (Number(p.quantity ?? p.stock ?? 0) <= 1));

    const summary = {
      dateLabel: todayIso,
      invoicesCount: todayInvoices.length,
      salesTotal: todayInvoices.reduce((s, inv) => s + (Number(inv.total || inv.grandTotal || 0) || 0), 0),
      receiptsCount: todayReceipts.length,
      receiptsTotal: todayReceipts.reduce((s, r) => s + (Number(r.amount || r.totalAmount || 0) || 0), 0),
      pendingOrdersCount: pendingOrders.length,
      lowStockCount: lowStock.length
    };
    const result = await telegramService.sendDailySummaryReport(summary, { ...settings, telegramBotToken: token, telegramChatId: chatId });
    if (!result.ok) return res.status(502).json({ success: false, error: result.error || 'فشل الإرسال لتيليجرام.' });
    res.json({ success: true, message: 'تم إرسال الملخص اليومي إلى تيليجرام بنجاح.', summary });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/reports/send-checks-due-telegram', requirePermission('notifications.send'), async (req, res) => {
  try {
    const settings = (typeof dataStore.getSettingsAsync === 'function'
      ? await dataStore.getSettingsAsync()
      : dataStore.getSettings()) || {};
    const token = settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
    const chatId = settings.telegramChatId || process.env.TELEGRAM_CHAT_ID;
    if (!token || !chatId) {
      return res.status(400).json({ success: false, error: 'إعدادات تيليجرام غير مكتملة في الإعدادات.' });
    }
    const receipts = (typeof dataStore.getReceiptsAsync === 'function'
      ? await dataStore.getReceiptsAsync()
      : (dataStore.getReceipts?.() || [])) || [];
    const checksMap = (typeof dataStore.getReceiptChecksMapAsync === 'function'
      ? await dataStore.getReceiptChecksMapAsync().catch(() => ({}))
      : {}) || {};

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const upcoming = [];

    for (const r of receipts) {
      const checks = Array.isArray(checksMap[r.id]) ? checksMap[r.id] : (typeof dataStore.getReceiptChecks === 'function' ? (dataStore.getReceiptChecks(r.id) || []) : []);
      for (const ch of checks) {
        if (!ch || ch.status === 'cashed' || ch.status === 'returned' || ch.status === 'cancelled') continue;
        const dueStr = ch.dueDate || ch.due_date || '';
        if (!dueStr) continue;
        const dueMs = Date.parse(dueStr);
        if (!Number.isFinite(dueMs)) continue;
        if (dueMs <= todayStart + sevenDaysMs) {
          upcoming.push({
            amount: ch.amount || 0,
            dueDate: String(dueStr).slice(0, 10),
            bankName: ch.bankName || ch.bank_name || '',
            checkNumber: ch.checkNumber || ch.check_number || '',
            customerName: r.customerName || r.partyName || ch.issuerName || '',
            isOverdue: dueMs < todayStart
          });
        }
      }
    }
    upcoming.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    const result = await telegramService.sendChecksDueReport(upcoming, { ...settings, telegramBotToken: token, telegramChatId: chatId });
    if (!result.ok) return res.status(502).json({ success: false, error: result.error || 'فشل الإرسال لتيليجرام.' });
    res.json({ success: true, message: `تم إرسال تقرير الشيكات (${upcoming.length} شيك) إلى تيليجرام بنجاح.`, count: upcoming.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/restock-alerts', requireAnyPermission(['store.restock_view', 'store.view']), async (req, res) => {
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

app.post('/api/admin/restock-alerts/:id/status', requirePermission('store.restock_manage'), async (req, res) => {
  try {
    const updated = await dataStore.updateRestockAlertStatus(req.params.id, req.body?.status || 'notified');
    if (!updated) return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    res.json({ success: true, alert: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/restock-alerts/mark-product-notified', requirePermission('store.restock_manage'), async (req, res) => {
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
// لوحة تحكم إدارة المتجر الإلكتروني (Admin Store Management APIs)
// ================================================================

// 1. جلب إعدادات وتخصيص المتجر الكاملة
app.get(['/api/admin/store-config', '/api/store-config'], requireAnyPermission(['store.view', 'store.config_manage']), async (req, res) => {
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
app.post('/api/admin/store/sync-taxonomy', requirePermission('store.sync_taxonomy'), async (req, res) => {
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

// 2. تحديث وتخصيص إعدادات المتجر الكاملة
app.post(['/api/admin/store-config', '/api/store-config'], requirePermission('store.config_manage'), async (req, res) => {
  try {
    const updated = await dataStore.saveStoreConfig(req.body);
    res.json({ success: true, config: updated, message: 'تم حفظ إعدادات المتجر بنجاح.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// تحديث البيانات من Supabase يدوياً (لمزامنة التعديلات بين السيرفرات)
app.get('/api/refresh-from-cloud', requireAuth, async (req, res) => {
  try {
    const result = await dataStore.refreshFromCloud();
    res.json({ success: true, message: 'تم تحديث البيانات من Supabase بنجاح', result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. جلب جميع الطلبات الإلكترونية
app.get('/api/admin/orders', requireAnyPermission(['store.orders_view', 'store.view']), async (req, res) => {
  try {
    let orders = dataStore.getOrders();
    // إذا كانت القائمة فارغة على سيرفر الأدمن، حاول السحب الفوري من Supabase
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

// 4. اعتماد طلب إلكتروني وخصم المخزون
app.post('/api/admin/orders/:id/approve', requirePermission('store.orders_approve'), async (req, res) => {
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
      message: 'تم اعتماد الطلب بنجاح وخصم كمياته من المخزون (' + result.updatedProductsCount + ' صنف).'
    });
  } catch (err) {
    console.error('Error approving order:', err);
    res.status(400).json({ success: false, error: err.message });
  }
});

// 5. إلغاء طلب إلكتروني
app.post('/api/admin/orders/:id/cancel', requirePermission('store.orders_cancel'), async (req, res) => {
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
    res.json({ success: true, order: result.order, message: 'تم إلغاء الطلب.' });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 6. تعديل الاسم المخصص لصنف للظهور في المتجر

// تعديل القسم المخصص لصنف في متجر الزبائن مع منع التكرار
app.post('/api/admin/store/custom-category', requirePermission('store.config_manage'), async (req, res) => {
  try {
    const { productId, category } = req.body;
    if (!productId) return res.status(400).json({ success: false, error: 'معرف الصنف مطلوب' });
    const config = await dataStore.updateCustomProductCategory(productId, category);
    res.json({ success: true, customProductCategories: config.customProductCategories });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/store/custom-name', requirePermission('store.config_manage'), async (req, res) => {
  try {
    const { productId, customName } = req.body;
    if (!productId) return res.status(400).json({ success: false, error: 'معرف الصنف مطلوب' });
    const config = await dataStore.updateCustomProductName(productId, customName);
    res.json({ success: true, customProductNames: config.customProductNames });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 7. تفعيل/تعطيل إظهار صنف غير متوفر بالمخزون يدوياً
app.post('/api/admin/store/toggle-manual-show', requirePermission('store.config_manage'), async (req, res) => {
  try {
    const { productId, forceShow } = req.body;
    if (!productId) return res.status(400).json({ success: false, error: 'معرف الصنف مطلوب' });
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

    const productsPromise = (hasPaging && typeof dataStore.queryProductsPaginated === 'function')
      ? dataStore.queryProductsPaginated({
          page: req.query.page || 1,
          limit: req.query.limit || 50,
          search: req.query.search || req.query.q || '',
          category: req.query.category || '',
          brand: req.query.brand || '',
          inStock: req.query.inStock === '1' || req.query.inStock === 'true',
          full,
          direct: req.query.direct === '1'
        })
      : (typeof dataStore.getProductsAsync === 'function'
          ? dataStore.getProductsAsync()
          : Promise.resolve(dataStore.getProducts()));

    const [auth, rawResult] = await Promise.all([
      authSecurity.resolveRequestAuth(req).catch(() => ({ valid: false })),
      productsPromise
    ]);

    let callerPerms = ['products.view_price', 'products.view_stock'];
    if (auth.valid && auth.session) {
      const s = (typeof dataStore.getSettingsAsync === 'function' ? await dataStore.getSettingsAsync().catch(() => null) : dataStore.getSettings()) || {};
      const live = authSecurity.resolveFreshSessionPermissions(auth.session, s);
      callerPerms = live.disabled ? [] : live.permissions;
    }
    const costVisible = rbacService.hasPermission(callerPerms, 'products.view_cost');
    const stockVisible = rbacService.hasAnyPermission(callerPerms, ['products.view_stock', 'inventory.view_quantities']);
    const redactCost = (p) => permissionRedactor.redactProduct(p, callerPerms);

    if (hasPaging && rawResult && rawResult.items) {
      return res.json({
        success: true,
        authenticated: Boolean(auth.valid),
        costVisible,
        stockVisible,
        products: rawResult.items.map(redactCost),
        pagination: rawResult.pagination
      });
    }

    const allProducts = Array.isArray(rawResult) ? rawResult : [];
    const slimFn = typeof dataStore.slimProductForList === 'function'
      ? (p => dataStore.slimProductForList(p, { full }))
      : (p => p);
    const products = allProducts
      .filter(p => !p.isSuspended && !(p.name && (p.name.includes('ملغي') || p.name.includes('مجمد'))))
      .map(slimFn)
      .map(redactCost);
    res.json({
      success: true,
      authenticated: Boolean(auth.valid),
      costVisible,
      stockVisible,
      products,
      total: products.length
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// تنظيف وحذف جميع الأصناف المجمدة والملغية من قاعدة البيانات والسيرفر
app.post(['/api/admin/purge-suspended', '/api/products/purge-suspended'], requirePermission('products.purge_suspended'), async (req, res) => {
  try {
    const result = await dataStore.purgeSuspendedProducts();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إضافة أو تعديل منتج
app.post('/api/products', requireAnyPermission(['products.create', 'products.edit']), async (req, res) => {
  try {
    const { id, code, barcode, name, brand, brandAr, mainCategory, category, costPrice, sellPrice, stock, image, thumb, images, description } = req.body;
    if (!name || name.trim() === '') {
      return res.status(400).json({ success: false, error: 'اسم المنتج مطلوب' });
    }

    const _pPerms = getReqPerms(req);
    const prevProd = id ? dataStore.getProductById(id) : null;
    if (prevProd && !rbacService.hasPermission(_pPerms, 'products.edit')) {
      return res.status(403).json({ success: false, code: 'PERMISSION_DENIED', error: 'ليس لديك صلاحية تعديل المنتجات.' });
    }
    if (!prevProd && !rbacService.hasPermission(_pPerms, 'products.create')) {
      return res.status(403).json({ success: false, code: 'PERMISSION_DENIED', error: 'ليس لديك صلاحية إضافة منتجات جديدة.' });
    }

    const canCost = rbacService.hasPermission(_pPerms, 'products.view_cost');
    const canPrice = rbacService.hasPermission(_pPerms, 'products.view_price');
    const nextSell = (!canPrice && prevProd) ? (parseFloat(prevProd.sellPrice) || 0) : (parseFloat(sellPrice) || 0);
    const nextCost = (!canCost && prevProd) ? (parseFloat(prevProd.costPrice) || 0) : (canCost ? (parseFloat(costPrice) || 0) : 0);

    const saved = await dataStore.saveProduct({
      id,
      code,
      barcode: barcode ? String(barcode).trim() : undefined,
      name: name.trim(),
      brand: (brand && brand.trim()) || 'أخرى',
      brandAr: (brandAr && brandAr.trim()) || (brand && brand.trim()) || 'أخرى / عام',
      mainCategory: mainCategory || 'أجهزة كهربائية كبيرة',
      category: category || 'عام',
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

    res.json({ success: true, product: permissionRedactor.redactProduct(saved, _pPerms), restockPendingCount });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// تعيين باركود لصنف مع فحص ومنع التكرار
app.post('/api/products/:id/barcode', requirePermission('products.manage_barcodes'), async (req, res) => {
  try {
    const { id } = req.params;
    const { barcode } = req.body;
    const cleanBarcode = (barcode || '').trim();

    if (!cleanBarcode) {
      return res.status(400).json({ success: false, error: 'رمز الباركود مطلوب' });
    }

    const products = dataStore.getProducts();
    // فحص هل الباركود مستخدم لصنف آخر؟
    const duplicate = products.find(p => 
      p.barcode && 
      p.barcode.trim().toLowerCase() === cleanBarcode.toLowerCase() && 
      p.id !== id
    );

    if (duplicate) {
      return res.status(409).json({
        success: false,
        error: 'duplicate',
        message: 'تم تعريف هذا الباركود مسبقاً لصنف آخر',
        existingProduct: {
          id: duplicate.id,
          code: duplicate.code || 'بدون كود',
          name: duplicate.name || 'بدون اسم',
          brand: duplicate.brand || 'عام',
          category: duplicate.category || 'عام',
          barcode: duplicate.barcode
        }
      });
    }

    // الصنف المستهدف
    const target = products.find(p => p.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'الصنف المستهدف غير موجود' });
    }

    // تحديث الباركود
    const updatedTarget = {
      ...target,
      barcode: cleanBarcode,
      updatedAt: new Date().toISOString()
    };

    const saved = await dataStore.saveProduct(updatedTarget);
    res.json({ 
      success: true, 
      product: permissionRedactor.redactProduct(saved, getReqPerms(req)),
      message: `تم ربط الباركود (${cleanBarcode}) بالصنف بنجاح`
    });
  } catch (err) {
    console.error('Barcode assignment error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// البحث عن منتج بواسطة الباركود
app.get('/api/barcodes/lookup', requireAnyPermission(['catalog.view', 'products.manage_barcodes', 'invoices.create', 'inventory.view', 'inventory.stocktake']), (req, res) => {
  try {
    const rawBarcode = req.query.barcode || req.query.code || '';
    const cleanBarcode = String(rawBarcode).trim();

    if (!cleanBarcode) {
      return res.status(400).json({ success: false, error: 'رمز الباركود مطلوب' });
    }

    const products = dataStore.getProducts();
    const matched = products.find(p => 
      p.barcode && String(p.barcode).trim().toLowerCase() === cleanBarcode.toLowerCase()
    );

    if (matched) {
      return res.json({
        success: true,
        registered: true,
        product: permissionRedactor.redactProduct({
          id: matched.id,
          code: matched.code || 'بدون كود',
          name: matched.name || 'بدون اسم',
          brand: matched.brand || 'عام',
          brandAr: matched.brandAr || 'عام',
          category: matched.category || 'عام',
          costPrice: matched.costPrice || 0,
          sellPrice: matched.sellPrice || 0,
          stock: matched.stock !== undefined ? matched.stock : 0,
          image: matched.image || '',
          barcode: String(matched.barcode).trim()
        }, getReqPerms(req))
      });
    }

    res.json({
      success: true,
      registered: false,
      barcode: cleanBarcode,
      message: 'الباركود غير مسجل مسبقاً'
    });
  } catch (err) {
    console.error('Barcode lookup error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// البحث السريع في المنتجات بالاسم أو رقم الصنف لربط الباركود
app.get('/api/products/search', requireAnyPermission(['catalog.view', 'products.manage_barcodes', 'invoices.create', 'inventory.view', 'inventory.stocktake']), (req, res) => {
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
      products: matches.map(p => permissionRedactor.redactProduct({
        id: p.id,
        code: p.code || 'PRD',
        name: p.name,
        brand: p.brand || 'عام',
        category: p.category || 'عام',
        sellPrice: p.sellPrice || 0,
        stock: p.stock !== undefined ? p.stock : 0,
        image: p.image || '',
        barcode: p.barcode ? String(p.barcode).trim() : ''
      }, getReqPerms(req)))
    });
  } catch (err) {
    console.error('Product search error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// جلب تفاصيل منتج واحد بالكامل (بما في ذلك الوصف الكامل والصور)
app.get('/api/products/:id', async (req, res) => {
  try {
    const productPromise = typeof dataStore.getProductByIdAsync === 'function'
      ? dataStore.getProductByIdAsync(req.params.id)
      : Promise.resolve(dataStore.getProductById(req.params.id));
    const [product, auth] = await Promise.all([
      productPromise,
      authSecurity.resolveRequestAuth(req).catch(() => ({ valid: false }))
    ]);
    if (!product) {
      return res.status(404).json({ success: false, error: 'المنتج غير موجود' });
    }
    let callerPerms = ['products.view_price', 'products.view_stock'];
    if (auth.valid && auth.session) {
      const s = (typeof dataStore.getSettingsAsync === 'function' ? await dataStore.getSettingsAsync().catch(() => null) : dataStore.getSettings()) || {};
      const live = authSecurity.resolveFreshSessionPermissions(auth.session, s);
      callerPerms = live.disabled ? [] : live.permissions;
    }
    const costVisible = rbacService.hasPermission(callerPerms, 'products.view_cost');
    const stockVisible = rbacService.hasAnyPermission(callerPerms, ['products.view_stock', 'inventory.view_quantities']);
    const safeProduct = permissionRedactor.redactProduct(product, callerPerms);
    res.json({
      success: true,
      authenticated: Boolean(auth.valid),
      costVisible,
      stockVisible,
      product: safeProduct
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// جلب باركودات منتج محدد
app.get('/api/products/:id/barcodes', requireAnyPermission(['catalog.view', 'products.manage_barcodes', 'inventory.view', 'inventory.stocktake']), (req, res) => {
  try {
    const { id } = req.params;
    const products = dataStore.getProducts();
    const product = products.find(p => p.id === id);

    if (!product) {
      return res.status(404).json({ success: false, error: 'المنتج غير موجود' });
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

// إعادة تعيين أو نقل باركود من صنف إلى صنف آخر بصلاحية إدارية صريحة
app.post('/api/barcodes/reassign', requirePermission('products.manage_barcodes'), async (req, res) => {
  try {
    const { barcode, targetProductId, note } = req.body;
    const cleanBarcode = String(barcode || '').trim();

    if (!cleanBarcode || !targetProductId) {
      return res.status(400).json({ success: false, error: 'الباركود ومعرف الصنف المستهدف مطلوبان' });
    }

    const products = dataStore.getProducts();
    const targetProduct = products.find(p => p.id === targetProductId);
    if (!targetProduct) {
      return res.status(404).json({ success: false, error: 'الصنف المستهدف غير موجود' });
    }

    // البحث عن الصنف المرتبط حالياً بهذا الباركود إن وجد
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

    // ربط الباركود بالصنف المستهدف
    const updatedTargetProduct = {
      ...targetProduct,
      barcode: cleanBarcode,
      updatedAt: new Date().toISOString()
    };
    const saved = await dataStore.saveProduct(updatedTargetProduct);

    console.log(`[Barcode Reassign] Barcode '${cleanBarcode}' reassigned to '${targetProduct.name}' (${targetProduct.id}) from '${previousOwnerInfo ? previousOwnerInfo.name : 'none'}'`);

    res.json({
      success: true,
      message: `تم نقل الباركود (${cleanBarcode}) إلى الصنف "${targetProduct.name}" بنجاح`,
      product: permissionRedactor.redactProduct(saved, getReqPerms(req)),
      previousOwner: previousOwnerInfo
    });
  } catch (err) {
    console.error('Barcode reassign error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إزالة باركود من صنف
app.delete('/api/products/:id/barcode', requirePermission('products.manage_barcodes'), async (req, res) => {
  try {
    const { id } = req.params;
    const products = dataStore.getProducts();
    const target = products.find(p => p.id === id);

    if (!target) {
      return res.status(404).json({ success: false, error: 'الصنف غير موجود' });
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
      message: `تم حذف الباركود (${oldBarcode}) من الصنف بنجاح`,
      product: permissionRedactor.redactProduct(saved, getReqPerms(req))
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// حذف منتج
app.delete('/api/products/:id', requirePermission('products.delete'), async (req, res) => {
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

// رفع صورة للمنتج (مع دعم التخزين السحابي الدائم في Supabase والأندرويد)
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
app.post('/api/upload', requireAnyPermission(['products.upload_images', 'settings.edit']), upload.single('image'), async (req, res) => {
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
app.post('/api/checks/upload-image', requirePermission('checks.manage'), upload.single('image'), async (req, res) => {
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
app.get('/api/checks/image/:filename', requirePermission('checks.view'), async (req, res) => {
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
app.get('/api/receipts/:id/checks', requirePermission('checks.view'), async (req, res) => {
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
app.post('/api/receipts/:id/checks', requirePermission('checks.manage'), async (req, res) => {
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
app.delete('/api/receipts/:id/checks/:checkId', requirePermission('checks.manage'), async (req, res) => {
  try {
    const rid = String(req.params.id || '').trim();
    const cid = String(req.params.checkId || '').trim();
    const receipts = dataStore.getReceipts();
    const receipt = receipts.find(r => r.id === rid || String(r.receiptNumber) === rid || String(r.voucherNumber) === rid);
    const targetId = receipt ? receipt.id : rid;

    const currentChecks = dataStore.getReceiptChecks(targetId);
    const mandatory = receipt ? dataStore.isVoucherCheckMandatory(receipt) : false;
    if (mandatory && currentChecks.length <= 1 && (!req.authSession || !rbacService.isAdminTierRole(req.authSession.role))) {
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
// APIs: مزامنة برنامج الشامل لايت (Al-Shamel Lite Sync API)
// -------------------------------------------------------------

// وسيط التحقق من مفتاح الأمان (API Key Middleware)
const SYNC_API_KEY = process.env.SYNC_API_KEY || 'shamel_sync_secret_key_2026';
if (!process.env.SYNC_API_KEY && process.env.NODE_ENV === 'production') {
  console.warn('⚠️ تحذير أمني: متغير البيئة SYNC_API_KEY غير مضبوط! يرجى تعيين مفتاح سري قوي في إعدادات الخادم.');
}

function safeCompareSecret(a, b) {
  const sa = Buffer.from(String(a || ''), 'utf8');
  const sb = Buffer.from(String(b || ''), 'utf8');
  if (sa.length !== sb.length) return false;
  try { return require('crypto').timingSafeEqual(sa, sb); } catch (_) { return false; }
}

const SYNC_CUSTOMER_READ_PERMISSIONS = [
  'customers.view',
  'customers.view_names',
  'customers.view_phones',
  'customers.view_addresses',
  'customers.view_financial',
  'customers.view_history'
];
const SYNC_SUPPLIER_READ_PERMISSIONS = [
  'suppliers.view',
  'suppliers.view_phones',
  'suppliers.view_financial'
];
const SYNC_CONTACT_READ_PERMISSIONS = [
  ...SYNC_CUSTOMER_READ_PERMISSIONS,
  ...SYNC_SUPPLIER_READ_PERMISSIONS
];

function getSyncApiKeyFromRequest(req) {
  return String(
    req.headers['x-api-key'] ||
    (req.headers.authorization && req.headers.authorization.replace(/^Bearer\s+/i, '')) ||
    req.query.apiKey ||
    ''
  ).trim();
}

function hasValidSyncApiKey(req) {
  const providedKey = getSyncApiKeyFromRequest(req);
  return Boolean(providedKey && safeCompareSecret(providedKey, SYNC_API_KEY));
}

function requireSyncAuth(req, res, next) {
  if (!hasValidSyncApiKey(req)) {
    return res.status(401).json({
      success: false,
      error: 'غير مصرح: مفتاح المزامنة (API Key) غير صالح أو مفقود'
    });
  }
  req.isSyncClient = true;
  next();
}

function requireSyncOrAnyPermission(perms, syncPermissions = []) {
  return (req, res, next) => {
    if (hasValidSyncApiKey(req)) {
      req.isSyncClient = true;
      req.syncPermissions = Array.isArray(syncPermissions) ? syncPermissions : [];
      return next();
    }
    return requireAnyPermission(perms)(req, res, next);
  };
}

// 1. فحص صحة الاتصال وحالة المزامنة
app.get('/api/sync/status', requireSyncAuth, (req, res) => {
  try {
    const meta = dataStore.getLastSyncMeta();
    const products = dataStore.getProducts();
    const availableCount = products.filter(p => !p.isSuspended).length;
    const suspendedCount = products.filter(p => p.isSuspended).length;

    res.json({
      success: true,
      status: 'online',
      message: 'خادم موقع أبو رامز متصل وجاهز للمزامنة',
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

// 2. إرسال دفعة أصناف للمزامنة (Upsert)
app.post('/api/sync/batch', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.products;
    const mode = req.body.mode || 'full';
    const dryRun = req.body.dryRun || false;
    
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'يجب إرسال مصفوفة أصناف صالحة في الحقل items أو products'
      });
    }

    if (items.length > 500) {
      return res.status(400).json({
        success: false,
        error: 'الحد الأقصى للدفعة الواحدة هو 500 صنف لضمان سرعة واستقرار المزامنة'
      });
    }

    const result = await dataStore.syncBatchProducts(items, {
      mode,
      dryRun: Boolean(dryRun),
      editorName: 'برنامج مزامنة الشامل'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إعادة ضبط واستبدال جميع الأصناف بالكامل بنظافة تامة من الشامل
app.post('/api/sync/reset-products', requireSyncAuth, async (req, res) => {
  try {
    const { items, dryRun = false } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'قائمة الأصناف فارغة' });
    }
    const result = await dataStore.resetAllProducts(items, {
      dryRun: Boolean(dryRun),
      editorName: 'إعادة بناء نظيفة من الشامل'
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. الاستعلام عن حالة صنف معين في الموقع بالكود
app.get('/api/sync/product/:code', requireSyncAuth, (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const products = dataStore.getProducts();
    const product = products.find(p => p.code && String(p.code).trim().toUpperCase() === code);

    if (!product) {
      return res.status(404).json({ success: false, error: 'الصنف غير موجود في الموقع' });
    }

    res.json({ success: true, product });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. فحص حالة مزامنة الزبائن والموردين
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

// 5. مزامنة دفعة زبائن من الشامل
app.get('/api/sync/customers', requireSyncAuth, (req, res) => {
  req.syncPermissions = SYNC_CONTACT_READ_PERMISSIONS;
  return handleGetCustomers(req, res);
});

app.post('/api/sync/customers', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.customers;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'يجب إرسال مصفوفة زبائن صالحة في الحقل items أو customers' });
    }
    if (items.length > 1000) {
      return res.status(400).json({ success: false, error: 'الحد الأقصى للدفعة هو 1000 زبون' });
    }

    const validModes = ['upsert', 'new_only', 'update_only'];
    if (!validModes.includes(syncMode)) {
      return res.status(400).json({ success: false, error: 'قيمة syncMode غير صالحة' });
    }

    const result = await dataStore.syncBatchCustomers(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'برنامج مزامنة الشامل'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6. مزامنة دفعة موردين من الشامل
app.get('/api/sync/suppliers', requireSyncAuth, (req, res) => {
  req.syncPermissions = SYNC_SUPPLIER_READ_PERMISSIONS;
  return handleGetSuppliers(req, res);
});

app.post('/api/sync/suppliers', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.suppliers;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'يجب إرسال مصفوفة موردين صالحة في الحقل items أو suppliers' });
    }
    if (items.length > 500) {
      return res.status(400).json({ success: false, error: 'الحد الأقصى للدفعة هو 500 مورد' });
    }

    const validModes = ['upsert', 'new_only', 'update_only'];
    if (!validModes.includes(syncMode)) {
      return res.status(400).json({ success: false, error: 'قيمة syncMode غير صالحة' });
    }

    const result = await dataStore.syncBatchSuppliers(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'برنامج مزامنة الشامل'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 7. الاستعلام عن زبون بكوده من الشامل
app.get('/api/sync/customer/:code', requireSyncAuth, (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const customers = dataStore.getCustomers();
    const customer = customers.find(c =>
      (c.shamelCode && String(c.shamelCode).toUpperCase() === code) ||
      (c.systemNumber && String(c.systemNumber).toUpperCase() === code)
    );
    if (!customer) return res.status(404).json({ success: false, error: 'الزبون غير موجود' });
    res.json({ success: true, customer });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 8. الاستعلام عن مورد بكوده من الشامل
app.get('/api/sync/supplier/:code', requireSyncAuth, (req, res) => {
  try {
    const code = String(req.params.code).trim().toUpperCase();
    const suppliers = dataStore.getSuppliers();
    const supplier = suppliers.find(s =>
      s.shamelCode && String(s.shamelCode).toUpperCase() === code
    );
    if (!supplier) return res.status(404).json({ success: false, error: 'المورد غير موجود' });
    res.json({ success: true, supplier });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 9. فحص حالة مزامنة الفواتير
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

// 10. مزامنة دفعة فواتير من الشامل لايت
app.post('/api/sync/invoices', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.invoices;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'يجب إرسال مصفوفة فواتير صالحة في الحقل items أو invoices' });
    }
    if (items.length > 500) {
      return res.status(400).json({ success: false, error: 'الحد الأقصى للدفعة هو 500 فاتورة لضمان سرعة واستقرار الخادم' });
    }

    const result = await dataStore.syncBatchInvoices(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'برنامج مزامنة الشامل'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 11. فحص حالة مزامنة سندات القبض والصرف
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

// 12. مزامنة دفعة سندات قبض وصرف من الشامل لايت
app.post('/api/sync/vouchers', requireSyncAuth, async (req, res) => {
  try {
    const items = req.body.items || req.body.vouchers || req.body.receipts;
    const dryRun = req.body.dryRun || false;
    const syncMode = req.body.syncMode || 'upsert';
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'يجب إرسال مصفوفة سندات صالحة في الحقل items أو vouchers أو receipts' });
    }
    if (items.length > 500) {
      return res.status(400).json({ success: false, error: 'الحد الأقصى للدفعة هو 500 سند' });
    }

    const result = await dataStore.syncBatchVouchers(items, {
      dryRun: Boolean(dryRun),
      syncMode,
      editorName: 'برنامج مزامنة الشامل'
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API مرادف لجلب السندات مع تصفية نوع السند
app.get('/api/vouchers', requireAnyPermission(['receipts.view', 'dashboard.view']), async (req, res) => {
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
      const _rPerms = getReqPerms(req); const _rItems = result.items.map(r => permissionRedactor.redactReceipt(r, _rPerms)); return res.json({ success: true, vouchers: _rItems, receipts: _rItems, pagination: result.pagination });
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
    const _rPerms = getReqPerms(req); const _rItems = slimmed.map(r => permissionRedactor.redactReceipt(r, _rPerms)); res.json({ success: true, vouchers: _rItems, receipts: _rItems, total: _rItems.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: الفواتير (Invoices)
// -------------------------------------------------------------

// جلب جميع الفواتير
app.get('/api/invoices', requireAnyPermission(['invoices.view', 'invoices.view_previous', 'dashboard.view']), async (req, res) => {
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
      const _iPerms = getReqPerms(req); return res.json({ success: true, invoices: result.items.map(inv => permissionRedactor.redactInvoice(inv, _iPerms)), pagination: result.pagination });
    }

    const rawInvoices = typeof dataStore.getInvoicesAsync === 'function'
      ? await dataStore.getInvoicesAsync()
      : dataStore.getInvoices();
    const slimFn = typeof dataStore.slimInvoiceForList === 'function'
      ? (inv => dataStore.slimInvoiceForList(inv, { light: isLight }))
      : (inv => inv);
    const invoices = rawInvoices.map(slimFn);
    const _iPerms = getReqPerms(req); res.json({ success: true, invoices: invoices.map(inv => permissionRedactor.redactInvoice(inv, _iPerms)), total: invoices.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// جلب تفاصيل فاتورة واحدة
app.get('/api/invoices/:id', requireAnyPermission(['invoices.view', 'invoices.view_details']), async (req, res) => {
  try {
    const invoice = typeof dataStore.getInvoiceByIdAsync === 'function'
      ? await dataStore.getInvoiceByIdAsync(req.params.id)
      : dataStore.getInvoiceById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ success: false, error: 'الفاتورة غير موجودة' });
    }
    res.json({ success: true, invoice: permissionRedactor.redactInvoice(invoice, getReqPerms(req), { isDetail: true }) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إنشاء فاتورة جديدة (مبيعات أو مشتريات)
app.post('/api/invoices', requirePermission('invoices.create'), async (req, res) => {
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
    const employeeName = (req.authSession && !rbacService.isAdminTierRole(req.authSession.role))
      ? req.authSession.userName
      : (rawEmployeeName || req.authSession?.userName || '');

    const isQuotationMode = (isQuotation === true || invoiceType === 'quotation');
    const isPurchase = !isQuotationMode && invoiceType === 'purchase';

    if (!customerName || customerName.trim() === '') {
      return res.status(400).json({ success: false, error: isPurchase ? 'اسم المورد مطلوب' : 'اسم الزبون مطلوب' });
    }

    if (!employeeName || employeeName.trim() === '') {
      return res.status(400).json({ success: false, error: 'يرجى كتابة اسم الموظف' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'يجب اختيار منتج واحد على الأقل في الفاتورة' });
    }

    // حساب التفاصيل المالية بدقة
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

    // معالجة الأقساط (لفواتير المبيعات الفعلية فقط) — 10% على كامل المبلغ المؤهل (> 700 شيكل) حد أقصى سنة
    let validatedInstallments = null;
    let installmentMarkup = 0;
    const baseTotalBeforeOverride = totalAmount;
    let effectiveTotalAmount = (!isPurchase && customTotalOverride && parseFloat(customTotalOverride) > 0)
      ? parseFloat(customTotalOverride)
      : totalAmount;

    if (!isPurchase && !isQuotationMode && paymentMethod === 'installments') {
      const durType = installmentDetails?.durationType === 'days' ? 'days' : 'months';
      const rawDurVal = parseInt(installmentDetails?.durationValue, 10)
        || parseInt(String(installmentDetails?.duration || '').match(/\d+/)?.[0], 10)
        || 12;
      const inferredType = installmentDetails?.durationType
        ? durType
        : (/يوم/.test(String(installmentDetails?.duration || '')) ? 'days' : 'months');

      if ((inferredType === 'months' && rawDurVal > INSTALLMENT_MAX_MONTHS) ||
          (inferredType === 'days' && rawDurVal > INSTALLMENT_MAX_DAYS)) {
        return res.status(400).json({
          success: false,
          error: 'الحد الأقصى لمدة التقسيط هو عام واحد فقط (12 شهراً / 365 يوماً)'
        });
      }

      const instCalc = calculateCartInstallment(validatedItems, rawDurVal, inferredType);
      installmentMarkup = instCalc.markup;

      // إذا لم يُحدّد المدير سعراً يدوياً مخصصاً، تُضاف زيادة التقسيط تلقائياً إلى الإجمالي
      const hasManualOverride = Boolean(customTotalOverride && parseFloat(customTotalOverride) > 0);
      if (!hasManualOverride && installmentMarkup > 0) {
        effectiveTotalAmount = baseTotalBeforeOverride + installmentMarkup;
      }

      const downPayment = Math.max(0, parseFloat(installmentDetails?.downPayment) || 0);
      const remainingAmount = Math.max(0, effectiveTotalAmount - downPayment);
      validatedInstallments = {
        downPayment,
        remainingAmount,
        duration: installmentDetails?.duration || `${instCalc.durationValue} ${inferredType === 'days' ? 'يوم' : 'شهر'}`,
        durationValue: instCalc.durationValue,
        durationType: inferredType,
        installmentMarkup: hasManualOverride ? (parseFloat(installmentDetails?.installmentMarkup) || installmentMarkup) : installmentMarkup,
        eligibleInstallmentAmount: instCalc.eligibleAmount,
        baseTotalBeforeInstallment: baseTotalBeforeOverride,
        markupApplied: !hasManualOverride && installmentMarkup > 0,
        scheduleNotes: installmentDetails?.scheduleNotes || ''
      };
    }

    const totalProfit = isPurchase ? 0 : (effectiveTotalAmount - totalCost);
    const profitMarginPercentage = (!isPurchase && effectiveTotalAmount > 0)
      ? parseFloat(((totalProfit / effectiveTotalAmount) * 100).toFixed(1))
      : 0;

    // ─── فحص تكرار الطلب (Idempotency) ───
    const invoiceFingerprint = generateInvoiceFingerprint(req.body);
    const idemCheck = checkIdempotency(invoiceFingerprint);
    if (idemCheck.isDuplicate) {
      if (idemCheck.status === 'completed') return res.json(idemCheck.response);
      return res.status(429).json({ success: false, error: 'طلب مماثل قيد المعالجة حالياً، يرجى الانتظار لحظة ثم المحاولة مرة واحدة فقط' });
    }

    // حفظ الفاتورة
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
        totalAmountBeforeOverride: (customTotalOverride || installmentMarkup > 0) ? baseTotalBeforeOverride : undefined,
        installmentMarkup: installmentMarkup > 0 ? installmentMarkup : undefined,
        totalProfit,
        profitMarginPercentage,
        customPriceApplied: !!customTotalOverride
      },
      paymentMethod: (!isPurchase && !isQuotationMode && paymentMethod === 'installments') ? 'installments' : 'cash',
      installmentDetails: validatedInstallments
    });

    // تحديث المخزون:
    // إذا كانت فاتورة مشتريات -> زيادة المخزون
    // إذا كانت فاتورة مبيعات فعلية -> خصم المخزون
    // إذا كانت عرض سعر (فاتورة تقديرية/وهمية) -> لا يتم تعديل المخزون مطلقاً!
    let updatedStockProducts = [];
    if (isQuotationMode) {
      updatedStockProducts = [];
    } else if (isPurchase) {
      updatedStockProducts = await dataStore.addStockForPurchaseInvoice(validatedItems, employeeName);
    } else {
      updatedStockProducts = await dataStore.deductStockForInvoice(validatedItems, employeeName);
    }

    // إرسال إشعار تيليجرام فوراً (لفواتير المبيعات والتوريد الفعلية فقط)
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
        error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token و Chat ID)'
      };
    }

    const invoiceResponse = {
      success: true,
      invoice: permissionRedactor.redactInvoice(newInvoice, getReqPerms(req), { isDetail: true }),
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

// إعادة إرسال الفاتورة لتيليجرام يدوياً إذا رغب المستخدم
app.post('/api/invoices/:id/resend-telegram', requirePermission('invoices.resend_telegram'), async (req, res) => {
  try {
    const invoice = dataStore.getInvoiceById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ success: false, error: 'الفاتورة غير موجودة' });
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

// تحويل فاتورة العرض إلى فاتورة مبيعات فعلية
app.post('/api/invoices/:id/convert-to-sales', requirePermission('invoices.convert'), async (req, res) => {
  try {
    const { employeeName } = req.body;
    const result = await dataStore.convertQuotationToSalesInvoice(req.params.id, employeeName || 'مسؤول المبيعات');
    const { invoice, warranty } = result;

    // إرسال تيليجرام بعد تحويل العرض لفاتورة فعلية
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
// APIs: الكفالات والضمان (Warranties)
// -------------------------------------------------------------

// جلب جميع الكفالات
app.get('/api/warranties', requirePermission('warranties.view'), async (req, res) => {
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

// جلب كفالة واحدة
app.get('/api/warranties/:id', requirePermission('warranties.view'), (req, res) => {
  try {
    const warranty = dataStore.getWarrantyById(req.params.id);
    if (!warranty) return res.status(404).json({ success: false, error: 'الكفالة غير موجودة' });
    res.json({ success: true, warranty });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إنشاء كفالة يدوياً (بدون فاتورة)
app.post('/api/warranties/manual', requirePermission('warranties.create'), async (req, res) => {
  try {
    const { customerName } = req.body;
    if (!customerName || !customerName.trim()) {
      return res.status(400).json({ success: false, error: 'اسم الزبون مطلوب' });
    }
    const warranty = await dataStore.createManualWarranty(req.body);
    res.json({ success: true, warranty });
  } catch (err) {
    console.error('Manual warranty error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إنشاء كفالة يدوياً لفاتورة موجودة
app.post('/api/warranties/from-invoice/:invoiceId', requirePermission('warranties.create'), async (req, res) => {
  try {
    const invoice = dataStore.getInvoiceById(req.params.invoiceId);
    if (!invoice) return res.status(404).json({ success: false, error: 'الفاتورة غير موجودة' });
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

// تحديث بيانات كفالة (مدة الكفالة، السيريال، العنوان)
app.patch('/api/warranties/:id', requirePermission('warranties.edit'), async (req, res) => {
  try {
    const updated = await dataStore.updateWarranty(req.params.id, req.body);
    if (!updated) return res.status(404).json({ success: false, error: 'الكفالة غير موجودة' });
    res.json({ success: true, warranty: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// حذف كفالة
app.delete('/api/warranties/:id', requirePermission('warranties.delete'), async (req, res) => {
  try {
    const deleted = await dataStore.deleteWarranty(req.params.id);
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: الإعدادات وتيليجرام (Settings & Telegram)
// -------------------------------------------------------------


// جلب الإعدادات
app.get('/api/settings', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  try {
    const force = req.query.force === '1';
    const settings = typeof dataStore.getSettingsAsync === 'function'
      ? await dataStore.getSettingsAsync(force)
      : dataStore.getSettings();
    const auth = await authSecurity.resolveRequestAuth(req, settings);
    let canViewSettings = false;
    let callerPerms = null;
    if (auth.valid && auth.session) {
      const live = authSecurity.resolveFreshSessionPermissions(auth.session, settings);
      callerPerms = live.permissions;
      canViewSettings = rbacService.isAdminTierRole(live.role) ||
        rbacService.hasAnyPermission(live.permissions, ['settings.view', 'telegram.view', 'notifications.view', 'automation.view', 'integrations.view', 'security.view']);
    }
    res.json({ success: true, settings: authSecurity.sanitizeSettingsForCaller(settings, canViewSettings, callerPerms) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// حفظ الإعدادات (مع تحقق دقيق من الصلاحيات حسب كل قسم وعدم كشف الأسرار في السجل)
app.post('/api/settings', requireAnyPermission([
  'settings.edit', 'settings.system_admin', 'telegram.edit',
  'notifications.edit', 'automation.edit', 'integrations.edit', 'security.manage_policies'
]), async (req, res) => {
  try {
    const incoming = req.body && typeof req.body === 'object' ? { ...req.body } : {};
    // منع تعديل حقول الأمان الحساسة مباشرة من هذا المسار
    delete incoming.securityUsers;
    delete incoming.customRoles;
    delete incoming.telegramWebhookSecret;
    delete incoming.sessionSigningSecret;
    delete incoming.shareLinkSecret;

    const perms = Array.isArray(req.authSession?.permissions) ? req.authSession.permissions : [];
    const isSuper = Boolean(req.authSession?.isSuperAdmin || req.authSession?.role === 'super_admin');
    const requirePermForKeys = (keys, perm, label) => {
      if (!isSuper && keys.some(k => incoming[k] !== undefined) && !rbacService.hasPermission(perms, perm)) {
        return `ليس لديك صلاحية تعديل ${label}.`;
      }
      return null;
    };
    const errMsg =
      requirePermForKeys(['telegramBotToken', 'telegramChatId', 'telegramAllowedUserIds', 'clearTelegram'], 'telegram.edit', 'إعدادات Telegram Bot') ||
      requirePermForKeys(['companyName', 'companyPhone', 'companyAddress', 'currency', 'invoiceFooterText', 'companyLogo'], 'settings.edit', 'بيانات الشركة العامة') ||
      requirePermForKeys(['previewBaseUrl'], 'integrations.edit', 'إعدادات التكاملات الخارجية') ||
      requirePermForKeys(['notifyOnNewOrder', 'notifyOnLowStock'], 'notifications.edit', 'إعدادات الإشعارات') ||
      requirePermForKeys(['autoBackupEnabled', 'autoBackupSendTelegram'], 'automation.edit', 'إعدادات الأتمتة والنسخ التلقائي') ||
      requirePermForKeys(['pinLockEnabled', 'deviceLockEnabled', 'hideCostsFromCashier', 'require2FAForAll', 'require2FAForAdmins', 'pinMinLength', 'maxLoginAttempts', 'lockoutMinutes', 'telegramOtpEnabled', 'telegramOtpTtlMinutes', 'telegramOtpDeleteMessage', 'sessionIdleTimeoutMinutes', 'sessionAbsoluteTimeoutHours', 'approvalExpiryMinutes'], 'security.manage_policies', 'سياسات الأمان');
    if (errMsg) {
      return res.status(403).json({ success: false, code: 'PERMISSION_DENIED', error: errMsg });
    }

    const actor = authSecurity.getAuditActor(req);
    incoming.settingsUpdatedAt = new Date().toISOString();
    incoming.settingsUpdatedBy = actor.actorName;

    const updated = await dataStore.saveSettings(incoming);
    const safeKeys = Object.keys(req.body || {}).filter(k => !['securityUsers', 'telegramBotToken', 'telegramWebhookSecret', 'sessionSigningSecret', 'shareLinkSecret'].includes(k));
    if (req.body?.telegramBotToken) safeKeys.push('telegramBotToken (masked)');
    await securityStore.appendAuditLog({
      ...actor,
      action: 'SETTINGS_UPDATE',
      category: 'settings',
      details: { keys: safeKeys }
    });
    res.json({ success: true, settings: authSecurity.sanitizeSettingsForCaller(updated, true, perms) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// فحص الاتصال مع تيليجرام
app.post('/api/telegram/test', requirePermission('telegram.test'), async (req, res) => {
  try {
    const body = req.body || {};
    let telegramBotToken = typeof body.telegramBotToken === 'string' ? body.telegramBotToken.trim() : '';
    let telegramChatId = typeof body.telegramChatId === 'string' ? body.telegramChatId.trim() : '';
    let companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';

    if (!telegramBotToken || !telegramChatId) {
      const auth = await authSecurity.resolveRequestAuth(req);
      if (auth.valid && auth.session && (rbacService.isAdminTierRole(auth.session.role) || rbacService.hasPermission(getReqPerms(req), 'telegram.test'))) {
        const saved = await getServerSettingsWithTelegram(true);
        if (!telegramBotToken) telegramBotToken = saved.telegramBotToken;
        if (!telegramChatId) telegramChatId = saved.telegramChatId;
        if (!companyName) companyName = String(saved.companyName || '').trim();
      }
    }

    const result = await telegramService.testConnection(
      telegramBotToken,
      telegramChatId,
      companyName || 'نظام الفواتير'
    );
    res.json({ success: true, result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// إحصائيات لوحة التحكم مع دعم فلاتر المدة الزمنية وحساب رأس المال الكلي للمخزون
app.get('/api/dashboard', requireAnyPermission(['dashboard.view', 'home.view', 'profits.view', 'profits.view_revenue']), async (req, res) => {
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
      stats: permissionRedactor.redactDashboardStats(stats, getReqPerms(req))
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// تحديث كميات الجرد دفعةً واحدة
app.post('/api/inventory/update', requirePermission('inventory.stocktake'), async (req, res) => {
  try {
    const { updates, editorName: rawEditorName } = req.body;
    const editorName = (req.authSession && !rbacService.isAdminTierRole(req.authSession.role))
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

    // إشعار تيليجرام بإجراء الجرد مع تفاصيل التعديلات التي حصلت بتنسيق HTML واضح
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

// إرسال تقرير نتائج الجرد إلى تيليجرام
app.post('/api/inventory/send-report-telegram', requirePermission('inventory.reports'), async (req, res) => {
  try {
    const { title, searchQuery, category, brand, summary, items } = req.body;
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
    }

    const cur = settings.currency || 'شيكل';
    const reportTitle = title || 'تقرير جرد المخزون';

    let filterDesc = 'كامل المخزون';
    if (searchQuery) filterDesc = `نتائج البحث عن: "${searchQuery}"`;
    else if (category && category !== 'all') filterDesc = `قسم: ${category}`;
    else if (brand && brand !== 'all') filterDesc = `ماركة: ${brand}`;

    let itemsText = '';
    (items || []).slice(0, 30).forEach((item, idx) => {
      const stock = parseInt(item.stock) || 0;
      const cost = parseFloat(item.costPrice) || 0;
      const totalCost = stock * cost;
      const zeroTag = stock === 0 ? ' [⚠️ نافد]' : '';

      itemsText += `▫️ *${idx + 1}. ${item.name}* ${item.code ? `(#${item.code})` : ''}${zeroTag}\n` +
        `   الكمية: *${stock}* | التكلفة: ${cost.toLocaleString('en-US')} ${cur} (إجمالي: *${totalCost.toLocaleString('en-US')}*)\n`;
    });

    if ((items || []).length > 30) {
      itemsText += `\n... وباقي ${items.length - 30} صنفاً آخر ضمن نتائج التقرير.`;
    }

    const msg =
      `📊 *${reportTitle} - ${settings.companyName || 'رامز عطاطرة'}*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `🔍 نطاق التقرير: *${filterDesc}*\n` +
      `📦 عدد الأصناف: *${summary?.count || (items || []).length} صنف*\n` +
      `🔢 إجمالي القطع: *${(summary?.totalUnits || 0).toLocaleString('en-US')} قطعة*\n` +
      `💰 إجمالي رأس المال: *${(summary?.totalCapital || 0).toLocaleString('en-US')} ${cur}*\n` +
      `⚠️ أصناف نافدة (0): *${summary?.zeroCount || 0} صنف*\n` +
      `🕐 وقت التقرير: ${formatServerDateTime(new Date())}\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `📋 *جدول الأصناف والتكلفة:*\n` +
      itemsText;

    const telegramService = require('./telegramService');
    const result = await telegramService.sendRawMessage(settings.telegramBotToken, settings.telegramChatId, msg);

    if (result.ok) {
      res.json({ success: true, message: 'تم إرسال التقرير لتيليجرام بنجاح' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'تعذر إرسال التقرير لتيليجرام' });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال استمارة كشف الجرد الفعلي للموظفين (يدوي) إلى تيليجرام كملف Excel احترافي
app.post('/api/inventory/send-stocktake-excel-telegram', requirePermission('inventory.reports'), async (req, res) => {
  try {
    const { items, scopeLabel, sizeLabel } = req.body;
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token أو Chat ID) بعد' });
    }

    const XLSX = require('xlsx');
    const telegramService = require('./telegramService');

    const productList = Array.isArray(items) && items.length > 0 ? items : dataStore.getProducts();
    const headers = [
      '#',
      'رقم الصنف (الكود)',
      'اسم الصنف والمواصفات',
      'الماركة',
      'القسم الرئيسي',
      'الكمية الحالية بالنظام',
      'الكمية الفعلية (الجديدة) ✍️',
      'ملاحظات / فروقات'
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
        p.mainCategory || p.category || 'أخرى',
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
    XLSX.utils.book_append_sheet(wb, ws, 'كشف الجرد الفعلي للموظفين');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    const now = new Date();
    const dateFormatted = now.getDate() + '-' + (now.getMonth() + 1) + '-' + now.getFullYear();
    const fileName = 'كشف_جرد_الموظفين_يدوي_' + dateFormatted + '.xlsx';

    const caption = 
      '📋 <b>استمارة كشف جرد المخزون الفعلي للموظفين (ملف Excel جاهز للتعبئة)</b>\n' +
      '🏢 <b>' + (settings.companyName || 'معرض رامز عطاطرة') + '</b>\n' +
      '━━━━━━━━━━━━━━━━━━\n' +
      '📦 <b>النطاق:</b> ' + (scopeLabel || 'كامل المخزون') + '\n' +
      '🔢 <b>عدد الأصناف:</b> <b>' + productList.length.toLocaleString('en-US') + ' صنف</b>\n' +
      '📊 <b>إجمالي القطع بالنظام:</b> <b>' + totalStock.toLocaleString('en-US') + ' قطعة</b>\n' +
      '📐 <b>حجم الكشف:</b> ' + (sizeLabel || 'قياسي') + '\n' +
      '🕐 <b>الوقت والتاريخ:</b> ' + formatServerDateTime(now) + '\n' +
      '<i>📎 مرفق ملف كشف الجرد بصيغة Excel يحتوي على كافة الأعمدة والخانات المخصصة للتعبئة اليدوية.</i>';

    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      buffer,
      fileName,
      caption,
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'تم إرسال كشف الجرد Excel بنجاح إلى تيليجرام' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'تعذر إرسال الملف لتيليجرام' });
    }
  } catch (err) {
    console.error('Error in send-stocktake-excel-telegram:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال ملف PDF الفعلي لتقرير الجرد إلى تيليجرام
app.post('/api/inventory/send-pdf-telegram', requirePermission('inventory.reports'), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'لم يتم استلام ملف الـ PDF' });
    }
    if (!isValidPdfBuffer(req.file.buffer)) {
      return res.status(400).json({ success: false, error: `ملف الـ PDF المستلم فارغ أو تالف (${req.file.buffer.length} بايت)` });
    }

    const { scope, totalUnits, totalCapital, zeroCount, itemCount, title } = req.body;
    const cur = settings.currency || 'شيكل';
    const reportTitle = title || 'تقرير جرد المخزون ورأس المال';

    const caption = 
`📄 <b>${reportTitle} (ملف PDF رسمي مرفق)</b>
🏢 <b>${settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
🔍 <b>نطاق الجرد:</b> ${scope || 'نتائج البحث الحالية'}
📦 <b>عدد الأصناف:</b> <b>${itemCount || 0} صنف</b>
🔢 <b>إجمالي القطع:</b> <b>${Number(totalUnits || 0).toLocaleString('en-US')} قطعة</b>
💰 <b>إجمالي رأس المال:</b> <b>${Number(totalCapital || 0).toLocaleString('en-US')} ${cur}</b>
⚠️ <b>أصناف نافدة (0):</b> <b>${zeroCount || 0} صنف</b>
🕐 <b>وقت إصدار التقرير:</b> ${formatServerDateTime(new Date())}
━━━━━━━━━━━━━━━━━━
<i>📎 تجدون أعلاه ملف الـ PDF الكامل لجرد المخزون، جاهز للمعاينة والتحميل والطباعة.</i>`;

    const fileName = req.file.originalname || `تقرير_جرد_${Date.now()}.pdf`;
    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      req.file.buffer,
      fileName,
      caption,
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'تم إرسال ملف الـ PDF إلى تيليجرام بنجاح' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'تعذر إرسال ملف الـ PDF لتيليجرام' });
    }
  } catch (err) {
    console.error('Error sending PDF to telegram:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال أي ملف PDF رسمي (فاتورة، سند قبض، محضر جرد، تقرير مالي، تقرير مخزون) مباشرة لتيليجرام
app.post('/api/telegram/send-pdf-document', requireAnyPermission(['invoices.export', 'receipts.export', 'inventory.reports', 'profits.reports_export', 'customers.export', 'notifications.send']), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();

    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token أو Chat ID) بعد' });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'لم يتم استلام ملف الـ PDF' });
    }
    if (!isValidPdfBuffer(req.file.buffer)) {
      return res.status(400).json({ success: false, error: `ملف الـ PDF المستلم فارغ أو تالف (${req.file.buffer.length} بايت)` });
    }

    const { fileName, caption } = req.body;
    const resolvedFileName = fileName || req.file.originalname || `document_${Date.now()}.pdf`;

    console.log(`[Telegram PDF API] Sending document "${resolvedFileName}", buffer size: ${req.file.buffer.length} bytes`);

    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      req.file.buffer,
      resolvedFileName,
      caption || '📎 ملف PDF رسمي مرفق من النظام',
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'تم إرسال ملف الـ PDF الرسمي إلى تيليجرام بنجاح' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'تعذر إرسال الملف لتيليجرام' });
    }
  } catch (err) {
    console.error('Error sending document to telegram:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: سندات القبض (Receipts)
// -------------------------------------------------------------

// جلب جميع السندات
app.get('/api/receipts', requireAnyPermission(['receipts.view', 'dashboard.view']), async (req, res) => {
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
      const _rPerms = getReqPerms(req); return res.json({ success: true, receipts: result.items.map(r => permissionRedactor.redactReceipt(r, _rPerms)), pagination: result.pagination });
    }

    const rawReceipts = typeof dataStore.getReceiptsAsync === 'function'
      ? await dataStore.getReceiptsAsync()
      : dataStore.getReceipts();
    const slimFn = typeof dataStore.slimReceiptForList === 'function'
      ? (r => dataStore.slimReceiptForList(r, { full: full === '1' }))
      : (r => r);
    const receipts = rawReceipts.map(slimFn);
    const _rPerms = getReqPerms(req); res.json({ success: true, receipts: receipts.map(r => permissionRedactor.redactReceipt(r, _rPerms)), total: receipts.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إنشاء سند قبض جديد
app.post('/api/receipts', requirePermission('receipts.create'), async (req, res) => {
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

    const employeeName = (req.authSession && !rbacService.isAdminTierRole(req.authSession.role))
      ? req.authSession.userName
      : (rawEmployeeName || req.authSession?.userName || '');

    if (!employeeName || !employeeName.trim()) {
      return res.status(400).json({ success: false, error: 'اسم الموظف مطلوب' });
    }
    if (!customerName || !customerName.trim()) {
      return res.status(400).json({ success: false, error: 'اسم الزبون مطلوب' });
    }
    if (!amount || parseFloat(amount) <= 0) {
      return res.status(400).json({ success: false, error: 'المبلغ يجب أن يكون أكبر من صفر' });
    }

    // ─── فحص تكرار الطلب (Idempotency) ───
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
      return res.status(429).json({ success: false, error: 'طلب مماثل قيد المعالجة حالياً، يرجى الانتظار لحظة ثم المحاولة مرة واحدة فقط' });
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

    // إشعار تيليجرام للسند بتنسيق واضح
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
    res.json({ success: true, receipt: permissionRedactor.redactReceipt(receipt, getReqPerms(req)) });
  } catch (err) {
    if (typeof receiptFingerprint !== 'undefined') releaseIdempotency(receiptFingerprint);
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// APIs: دليل ديون وأرصدة الزبائن (Customers & Debts)
// -------------------------------------------------------------

// جلب جميع الزبائن والأرصدة (مع إمكانية تضمين الموردين كحسابات)
async function handleGetCustomers(req, res) {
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
      const _cPerms = getReqPerms(req); return res.json({ success: true, customers: customers.map(c => permissionRedactor.redactContact(c, _cPerms, { isSupplier: false })), pagination: result.pagination });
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
      const _cPerms = getReqPerms(req);
      const _safeCustomers = customers.map(c => permissionRedactor.redactContact(c, _cPerms, { isSupplier: false }));
      const _safeSuppliers = rbacService.hasPermission(_cPerms, 'suppliers.view')
        ? suppliers.map(sp => permissionRedactor.redactContact(sp, _cPerms, { isSupplier: true }))
        : [];
      return res.json({
        success: true,
        customers: [..._safeCustomers, ..._safeSuppliers],
        totalCustomers: _safeCustomers.length,
        totalSuppliers: _safeSuppliers.length
      });
    }

    const _cPerms = getReqPerms(req); res.json({ success: true, customers: customers.map(c => permissionRedactor.redactContact(c, _cPerms, { isSupplier: false })), total: customers.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

app.get('/api/customers', requireSyncOrAnyPermission(['customers.view', 'invoices.create', 'receipts.create', 'dashboard.view'], SYNC_CONTACT_READ_PERMISSIONS), handleGetCustomers);

async function handleGetSuppliers(req, res) {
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
      const _sPerms = getReqPerms(req); return res.json({ success: true, suppliers: suppliers.map(sp => permissionRedactor.redactContact(sp, _sPerms, { isSupplier: true })), pagination: result.pagination });
    }

    const rawSuppList = typeof dataStore.getSuppliersAsync === 'function' ? await dataStore.getSuppliersAsync(force) : dataStore.getSuppliers();
    const suppliers = rawSuppList.map(function(s) {
      var displayBal = s.shamelBalance !== undefined ? s.shamelBalance : (parseFloat(s.balance) || 0);
      return slimFn(Object.assign({}, s, { balance: displayBal }));
    });
    const _sPerms = getReqPerms(req); res.json({ success: true, suppliers: suppliers.map(sp => permissionRedactor.redactContact(sp, _sPerms, { isSupplier: true })), total: suppliers.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

app.get('/api/suppliers', requireSyncOrAnyPermission(['suppliers.view', 'invoices.create', 'dashboard.view'], SYNC_SUPPLIER_READ_PERMISSIONS), handleGetSuppliers);

// إضافة أو تعديل زبون
app.post('/api/customers', requireAnyPermission(['customers.create', 'customers.edit']), async (req, res) => {
  try {
    const { id, systemNumber, name, phone, balance, notes } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'اسم الزبون مطلوب' });
    }
    const _cuPerms = getReqPerms(req);
    const prevCust = id ? (typeof dataStore.getCustomerById === 'function' ? dataStore.getCustomerById(id) : (dataStore.getCustomers() || []).find(c => c && c.id === id)) : null;
    if (prevCust && !rbacService.hasPermission(_cuPerms, 'customers.edit')) {
      return res.status(403).json({ success: false, code: 'PERMISSION_DENIED', error: 'ليس لديك صلاحية تعديل بيانات العملاء.' });
    }
    if (!prevCust && !rbacService.hasPermission(_cuPerms, 'customers.create')) {
      return res.status(403).json({ success: false, code: 'PERMISSION_DENIED', error: 'ليس لديك صلاحية إضافة عملاء جدد.' });
    }
    const safePhone = (prevCust && !rbacService.hasPermission(_cuPerms, 'customers.view_phones')) ? prevCust.phone : phone;
    const safeNotes = (prevCust && !rbacService.hasPermission(_cuPerms, 'customers.view_addresses')) ? prevCust.notes : notes;
    const safeBalance = (prevCust && !rbacService.hasPermission(_cuPerms, 'customers.view_financial')) ? prevCust.balance : balance;
    const saved = await dataStore.saveCustomer({ id, systemNumber, name, phone: safePhone, balance: safeBalance, notes: safeNotes });
    res.json({ success: true, customer: permissionRedactor.redactContact(saved, _cuPerms, { isSupplier: false }) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// استيراد جماعي من CSV
app.post('/api/customers/bulk', requirePermission('customers.import'), async (req, res) => {
  try {
    const { customers } = req.body;
    if (!Array.isArray(customers) || customers.length === 0) {
      return res.status(400).json({ success: false, error: 'قائمة الزبائن فارغة' });
    }
    const result = await dataStore.importCustomersBulk(customers);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// استيراد ملف Excel أو CSV للزبائن
app.post('/api/customers/upload-excel', requirePermission('customers.import'), pdfUpload.single('file'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'لم يتم استلام أي ملف' });
    }

    const parsed = excelParser.parseCustomerExcel(req.file.buffer);
    if (!parsed || !parsed.customers || parsed.customers.length === 0) {
      return res.status(400).json({ success: false, error: 'لم يتم العثور على أي زبائن صالحين داخل الملف' });
    }

    if (req.query.preview === 'true' || req.body.preview === 'true') {
      return res.json({
        success: true,
        isPreview: true,
        parsedCount: parsed.count,
        summary: parsed.summary,
        sample: parsed.customers.slice(0, 10),
        message: `تم تحليل الملف بنجاح! تم العثور على ${parsed.count} زبون.`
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
      message: `تم بنجاح استيراد وتحديث ${parsed.count} زبون مع أرصدتهم بالنظام!`
    });
  } catch (err) {
    console.error('Excel upload error:', err);
    res.status(400).json({ success: false, error: 'خطأ في معالجة ملف الإكسل: ' + err.message });
  }
});

// تحميل نموذج Excel فارغ استرشادي لتعبئة الزبائن
app.get('/api/customers/download-template', requirePermission('customers.import'), (req, res) => {
  try {
    const buffer = excelParser.generateCustomerTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const safeName = encodeURIComponent('نموذج_استيراد_الزبائن.xlsx');
    res.setHeader('Content-Disposition', `attachment; filename="customers_template.xlsx"; filename*=UTF-8''${safeName}`);
    res.send(buffer);
  } catch (err) {
    console.error('Template download error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// جلب كشف حساب زبون تفصيلي
// جلب كشف حساب مورد تفصيلي
app.get('/api/suppliers/:id/statement', requirePermission('suppliers.view_statement'), async (req, res) => {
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
    res.json({ success: true, statement: permissionRedactor.redactStatement(statement, getReqPerms(req), { isSupplier: true }) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/customers/:id/statement', requireAnyPermission(['customers.view_history', 'customers.view_financial']), async (req, res) => {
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
      return res.status(404).json({ success: false, error: 'الزبون غير موجود' });
    }
    res.json({ success: true, statement: permissionRedactor.redactStatement(statement, getReqPerms(req), { isSupplier: false }) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال كشف حساب الزبون الرسمي مع ملف PDF لتيليجرام
app.post('/api/customers/:id/send-statement-telegram', requirePermission('customers.export'), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
    }

    const statement = dataStore.getCustomerStatement(req.params.id);
    if (!statement) {
      return res.status(404).json({ success: false, error: 'الزبون غير موجود' });
    }

    // 1. إرسال الرسالة النصية
    await telegramService.sendCustomerStatementNotification(statement.customer, statement.summary, settings);

    // 2. إرفاق ملف PDF
    if (req.file && req.file.buffer) {
      const fileName = req.file.originalname || `كشف_حساب_${statement.customer.name.replace(/\s+/g, '_')}.pdf`;
      const cur = settings.currency || 'شيكل';
      const bal = parseFloat(statement.customer.balance) || 0;
      const balText = bal > 0 ? `دين عليه: ${bal.toLocaleString('en-US')} ${cur}` : (bal < 0 ? `رصيد له: ${Math.abs(bal).toLocaleString('en-US')} ${cur}` : `رصيد خالص`);

      const caption = 
`📄 <b>كشف حساب تفصيلي معتمد (ملف PDF رسمي)</b>
🏢 <b>${settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
👤 <b>الزبون:</b> ${statement.customer.name} (حساب #${statement.customer.systemNumber || '--'})
💰 <b>الرصيد:</b> <b>${balText}</b>
📅 <b>التاريخ:</b> ${formatServerDateTime(new Date())}
<i>📎 مرفق أعلاه ملف كشف الحساب الرسمي المعتمد جاهز للطباعة والتدقيق.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: `تم إرسال كشف حساب "${statement.customer.name}" مع ملف الـ PDF لتيليجرام بنجاح!` });
  } catch (err) {
    console.error('Send statement error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال كشف شامل لديون وأرصدة كافة الزبائن مع ملف PDF لتيليجرام
app.post('/api/customers/send-debts-report-telegram', requirePermission('customers.export'), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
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

    // 1. إرسال الرسالة النصية
    await telegramService.sendCustomerDebtsReportNotification(reportData, settings);

    // 2. إرفاق ملف PDF
    if (req.file && req.file.buffer) {
      const cur = settings.currency || 'شيكل';
      const fileName = req.file.originalname || `كشف_ديون_الزبائن_${Date.now()}.pdf`;
      const caption = 
`📄 <b>تقرير ديون وأرصدة الزبائن (ملف PDF رسمي كامل)</b>
🏢 <b>${settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
👥 <b>عدد الزبائن:</b> <b>${reportData.totalCount} زبون</b>
🔴 <b>الديون التي عليهم:</b> <b>${reportData.totalDebit.toLocaleString('en-US')} ${cur}</b>
🔵 <b>الديون التي لهم:</b> <b>${reportData.totalCredit.toLocaleString('en-US')} ${cur}</b>
📅 <b>الوقت:</b> ${formatServerDateTime(new Date())}
<i>📎 مرفق أعلاه الجدول الكامل لكافة الزبائن وأرصدتهم.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: 'تم إرسال كشف ديون الزبائن وملف الـ PDF إلى تيليجرام بنجاح!' });
  } catch (err) {
    console.error('Send debts report error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال التقرير المالي والأرباح كملف PDF لتيليجرام
app.post('/api/financial-report/send-pdf-telegram', requirePermission('profits.reports_export'), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = dataStore.getSettings();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
    }

    const { periodTitle, totalSales, totalCost, totalProfit, profitMargin, invoiceCount } = req.body;

    const reportData = {
      periodTitle: periodTitle || 'كامل الفترة',
      totalSales: parseFloat(totalSales) || 0,
      totalCost: parseFloat(totalCost) || 0,
      totalProfit: parseFloat(totalProfit) || 0,
      profitMargin: profitMargin || '0',
      invoiceCount: parseInt(invoiceCount) || 0
    };

    // 1. إرسال الرسالة النصية التلخيصية
    await telegramService.sendFinancialReportNotification(reportData, settings);

    // 2. إرفاق ملف PDF
    if (req.file && req.file.buffer) {
      const fileName = req.file.originalname || `تقرير_مالي_${Date.now()}.pdf`;
      const cur = settings.currency || 'شيكل';
      const caption = 
`📄 <b>التقرير المالي والأرباح التنفيذي (ملف PDF رسمي)</b>
🏢 <b>${settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
⏱️ <b>الفترة:</b> <b>${reportData.periodTitle}</b>
💵 <b>إجمالي المبيعات:</b> <b>${reportData.totalSales.toLocaleString('en-US')} ${cur}</b>
📈 <b>صافي الربح:</b> 🟢 <b>+${reportData.totalProfit.toLocaleString('en-US')} ${cur}</b> (${reportData.profitMargin}%)
📅 <b>تاريخ الإصدار:</b> ${formatServerDateTime(new Date())}
<i>📎 مرفق التقرير المالي الرسمي الشامل بصيغة PDF.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: 'تم إرسال التقرير المالي وملف الـ PDF إلى تيليجرام بنجاح!' });
  } catch (err) {
    console.error('Financial report send error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال سند قبض مع ملف PDF لتيليجرام
app.post('/api/receipts/:id/send-pdf-telegram', requirePermission('receipts.export'), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = await getServerSettingsWithTelegram();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
    }

    const receipts = dataStore.getReceipts();
    const receipt = receipts.find(r => r.id === req.params.id || String(r.receiptNumber) === String(req.params.id));
    if (!receipt) {
      return res.status(404).json({ success: false, error: 'سند القبض غير موجود' });
    }

    // 1. إرسال الرسالة النصية للسند
    await telegramService.sendReceiptNotification(receipt, settings);

    // 2. إرفاق ملف PDF
    if (req.file && req.file.buffer) {
      const cur = settings.currency || 'شيكل';
      const isSupp = Boolean(receipt.isSupplier || receipt.accountType === 'supplier');
      const remBal = parseFloat(receipt.remainingBalance) || 0;
      let remText = '';
      if (isSupp) {
        if (remBal > 0) remText = `⏳ <b>المتبقي له بذمتنا:</b> <b>${Number(remBal).toLocaleString('en-US')} ${cur}</b>`;
        else if (remBal < 0) remText = `⏳ <b>المتبقي عليه لنا:</b> <b>${Number(Math.abs(remBal)).toLocaleString('en-US')} ${cur}</b>`;
        else remText = `⏳ <b>الرصيد المتبقي:</b> <b>0 ${cur} (تم تسديد كامل الحساب)</b>`;
      } else {
        if (remBal > 0) remText = `⏳ <b>المبلغ المتبقي عليه:</b> <b>${Number(remBal).toLocaleString('en-US')} ${cur}</b>`;
        else if (remBal < 0) remText = `⏳ <b>رصيد دائن للزبون:</b> <b>${Number(Math.abs(remBal)).toLocaleString('en-US')} ${cur}</b>`;
        else remText = `⏳ <b>المبلغ المتبقي:</b> <b>0 ${cur} (تم السداد بالكامل)</b>`;
      }

      const fileName = req.file.originalname || (isSupp ? `سند_صرف_${receipt.receiptNumber}.pdf` : `سند_قبض_${receipt.receiptNumber}.pdf`);
      const caption = isSupp ?
`📄 <b>سند صرف لمورد معتمد #${receipt.receiptNumber} (ملف PDF رسمي)</b>
🏢 <b>${settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
🏢 <b>المورد:</b> ${receipt.customerName}
💵 <b>المبلغ المصروف:</b> 🔴 <b>${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</b>
${remText}
📅 <b>التاريخ:</b> ${formatServerDateTime(receipt.createdAt)}
<i>📎 مرفق أعلاه ملف سند الصرف الرسمي المعتمد بصيغة PDF.</i>`
:
`📄 <b>سند قبض مالي معتمد #${receipt.receiptNumber} (ملف PDF رسمي)</b>
🏢 <b>${settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
👤 <b>الزبون:</b> ${receipt.customerName}
💰 <b>المبلغ المقبوض:</b> 🟢 <b>${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</b>
${remText}
📅 <b>التاريخ:</b> ${formatServerDateTime(receipt.createdAt)}
<i>📎 مرفق أعلاه ملف سند القبض الرسمي المعتمد بصيغة PDF.</i>`;

      await telegramService.sendDocument(
        settings.telegramBotToken,
        settings.telegramChatId,
        req.file.buffer,
        fileName,
        caption,
        'HTML'
      );
    }

    res.json({ success: true, message: `تم إرسال سند القبض #${receipt.receiptNumber} وملف الـ PDF لتيليجرام بنجاح!` });
  } catch (err) {
    console.error('Receipt send error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// حذف زبون
app.delete('/api/customers/:id', requirePermission('customers.delete'), async (req, res) => {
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

// إرسال تذكير استحقاق دفعة مالية لزبون عبر تيليجرام مع مرفق PDF اختياري
app.post('/api/customers/:id/send-reminder-telegram', requirePermission('customers.export'), pdfUpload.single('pdfFile'), async (req, res) => {
  try {
    const settings = await getServerSettingsWithTelegram();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token أو Chat ID) بعد' });
    }

    const customers = dataStore.getCustomers();
    const strId = String(req.params.id || '').trim();
    const customer = customers.find(c => String(c.id).trim() === strId || String(c.systemNumber || '').trim() === strId);

    if (!customer) {
      return res.status(404).json({ success: false, error: 'الزبون غير موجود في النظام' });
    }

    const debt = parseFloat(customer.balance) || 0;
    if (debt <= 0) {
      return res.status(400).json({ success: false, error: 'الزبون ليس عليه أي ديون مستحقة (رصيده مسدد بالكامل)' });
    }

    // جلب آخر سند قبض مسجل للزبون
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

    // 1. إرسال الرسالة النصية التوضيحية
    const textResult = await telegramService.sendCustomerReminderNotification({
      customer,
      debt,
      lastReceipt,
      daysSinceLastReceipt,
      settings
    });

    // 2. إذا تم إرسال ملف PDF لكشف الحساب، يتم إرفاقه
    if (req.file && req.file.buffer) {
      const fileName = req.file.originalname || `كشف_حساب_${customer.name.replace(/\s+/g, '_')}.pdf`;
      const cur = settings.currency || 'شيكل';
      const caption = 
`📄 <b>كشف حساب وإشعار استحقاق دفعة (ملف PDF رسمي)</b>
👤 <b>الزبون:</b> ${customer.name} (حساب #${customer.systemNumber || '--'})
💰 <b>الدين المستحق:</b> ${debt.toLocaleString('en-US')} ${cur}
⏳ <b>آخر دفعة:</b> ${lastReceipt ? `منذ ${daysSinceLastReceipt} يوماً` : 'لا يوجد سداد سابق'}`;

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
      message: `تم إرسال تذكير استحقاق الدفعة للزبون "${customer.name}" عبر تيليجرام بنجاح!`
    });
  } catch (err) {
    console.error('Error sending customer reminder:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});


// حذف سند قبض
app.delete('/api/receipts/:id', requirePermission('receipts.delete'), async (req, res) => {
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
// APIs: إعادة تعيين بيانات المبيعات والإحصائيات
// -------------------------------------------------------------

// إعادة تعيين جميع الفواتير وسندات القبض (مع الاحتفاظ بالمنتجات والإعدادات)
app.post('/api/reset-sales', requirePermission('data.reset_sales'), async (req, res) => {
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
// APIs: النسخ الاحتياطي وحماية البيانات (Backup & Restore)
// -------------------------------------------------------------

// جلب قائمة ملفات النسخ الاحتياطي
app.get('/api/backups', requirePermission('backups.view'), (req, res) => {
  try {
    const list = dataStore.getBackupList();
    res.json({ success: true, backups: list });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إنشاء نسخة احتياطية جديدة
app.post('/api/backups/create', requirePermission('backups.create'), (req, res) => {
  try {
    const label = req.body?.label || req.query?.label || 'manual';
    const result = dataStore.createBackup(label);
    res.json({ success: true, backup: result, message: 'تم إنشاء النسخة الاحتياطية بنجاح!' });
  } catch (err) {
    console.error('Backup create error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// تحميل ملف النسخة الاحتياطية
app.get('/api/backups/download/:filename', requirePermission('backups.create'), (req, res) => {
  try {
    const filePath = dataStore.getBackupFilePath(req.params.filename);
    if (!filePath) {
      return res.status(404).json({ success: false, error: 'ملف النسخة الاحتياطية غير موجود' });
    }
    res.download(filePath, req.params.filename);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// إرسال النسخة الاحتياطية فوراً لتيليجرام
app.post('/api/backups/send-telegram', requirePermission('backups.send_telegram'), async (req, res) => {
  try {
    const settings = await getServerSettingsWithTelegram();
    if (!settings.telegramBotToken || !settings.telegramChatId) {
      return res.status(400).json({ success: false, error: 'لم يتم ضبط إعدادات تيليجرام بعد' });
    }

    const backup = dataStore.createBackup('telegram_cloud');
    const buffer = fs.readFileSync(backup.filePath);

    const caption = 
`📦 <b>نسخة احتياطية شاملة للنظام (Cloud Backup)</b>
🏢 <b>${settings.companyName || 'شركة أبو رامز'}</b>
━━━━━━━━━━━━━━━━━━
📅 <b>الوقت:</b> ${formatServerDateTime(new Date())}
📦 <b>الأصناف:</b> <b>${backup.counts.products} صنف</b>
🧾 <b>الفواتير:</b> <b>${backup.counts.invoices} فاتورة</b>
👥 <b>الزبائن:</b> <b>${backup.counts.customers} زبون</b>
💰 <b>سندات القبض:</b> <b>${backup.counts.receipts} سند</b>
━━━━━━━━━━━━━━━━━━
<i>🔒 احتفظ بهذا الملف بأمان، يتيح لك استرجاع كامل بيانات المتجر في أي وقت بنقرة زر.</i>`;

    const result = await telegramService.sendDocument(
      settings.telegramBotToken,
      settings.telegramChatId,
      buffer,
      backup.filename,
      caption,
      'HTML'
    );

    if (result.ok) {
      res.json({ success: true, message: 'تم إرسال النسخة الاحتياطية لتيليجرام بنجاح!' });
    } else {
      res.status(500).json({ success: false, error: result.error || 'تعذر الإرسال لتيليجرام' });
    }
  } catch (err) {
    console.error('Send backup to telegram error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// استعادة نسخة احتياطية
app.post('/api/backups/restore', requirePermission('backups.restore'), pdfUpload.single('backupFile'), async (req, res) => {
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
        return res.status(404).json({ success: false, error: 'الملف غير موجود' });
      }
      payload = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }

    if (!payload || !payload.data) {
      return res.status(400).json({ success: false, error: 'ملف النسخة الاحتياطية غير صالح أو تالف' });
    }

    const restoreResult = await dataStore.restoreBackup(payload);
    await dataStore.appendAuditLog({
      ...authSecurity.getAuditActor(req),
      action: 'BACKUP_RESTORE',
      category: 'settings',
      details: { counts: restoreResult.counts }
    });
    console.log(`✅ تم استعادة نسخة احتياطية بنجاح في: ${formatServerDateTime(new Date())}`);

    res.json({
      success: true,
      message: 'تم استعادة النسخة الاحتياطية بنجاح!',
      counts: restoreResult.counts
    });
  } catch (err) {
    console.error('Restore backup error:', err);
    res.status(400).json({ success: false, error: 'فشل استعادة النسخة: ' + err.message });
  }
});

// -------------------------------------------------------------
// APIs: إدارة وتصنيف الماركات الذكي (Smart Brand Classification)
// -------------------------------------------------------------
const brandClassifier = require('./brandClassifier');

// جلب التدقيق الكامل لجميع الأصناف والماركات
app.get('/api/brands-classification/audit', requirePermission('brands_audit.view'), async (req, res) => {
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

// فحص تعارض الماركة عند إضافة أو تعديل منتج (Real-time conflict detection)
app.post('/api/brands-classification/check-conflict', requirePermission('brands_audit.view'), async (req, res) => {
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

// تطبيق التغييرات المعتمدة على الماركات
app.post('/api/brands-classification/apply', requirePermission('brands_audit.apply'), async (req, res) => {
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
      return res.status(400).json({ success: false, error: 'لم يتم تحديد أي أصناف للتحديث' });
    }

    if (itemsToUpdate.length === 0) {
      return res.json({ success: true, updatedCount: 0, message: 'لا توجد أصناف مؤهلة للتحديث' });
    }

    const products = dataStore.getProducts().map(p => ({ ...p }));
    const result = await brandClassifier.applyBrandChanges(products, itemsToUpdate, editorName || 'مدير النظام');

    // حفظ سحابي دائم ومباشر في Supabase عبر dataStore
    const brandUpdates = itemsToUpdate.map(u => ({
      code: u.code,
      brand: u.proposedBrand,
      brandAr: u.proposedBrandAr
    }));
    await dataStore.bulkUpdateBrands(brandUpdates, editorName || 'مدير النظام');

    res.json({
      success: true,
      ...result,
      message: `تم بنجاح تحديث ماركات ${result.updatedCount} صنف وحفظها في قاعدة بيانات Supabase بشكل دائم.`
    });
  } catch (err) {
    console.error('Apply brand changes error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// التراجع عن آخر عملية تعديل للماركات
app.post('/api/brands-classification/rollback', requirePermission('brands_audit.rollback'), async (req, res) => {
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

// جلب قاموس الماركات
app.get('/api/brands-classification/dictionary', requirePermission('brands_audit.view'), async (req, res) => {
  try {
    const dict = await brandClassifier.loadDictionaryAsync();
    res.json({ success: true, dictionary: dict });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// حفظ / تعديل قاموس الماركات
app.post('/api/brands-classification/dictionary', requirePermission('brands_audit.dictionary'), async (req, res) => {
  try {
    const { dictionary } = req.body;
    if (!Array.isArray(dictionary)) {
      return res.status(400).json({ success: false, error: 'صيغة القاموس غير صالحة' });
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

// جلب سجل التدقيق وتاريخ التعديلات
app.get('/api/brands-classification/logs', requirePermission('brands_audit.view'), async (req, res) => {
  try {
    const logs = await brandClassifier.loadAuditLogsAsync();
    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// جدولة النسخ الاحتياطي التلقائي اليومي (كل 24 ساعة)
function startAutoBackupSchedule() {
  const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
  setInterval(async () => {
    try {
      const settings = (typeof dataStore.getSettingsAsync === 'function'
        ? await dataStore.getSettingsAsync().catch(() => dataStore.getSettings())
        : dataStore.getSettings()) || {};
      if (settings.autoBackupEnabled === false) {
        return;
      }
      console.log('⏰ بدء إنشاء النسخة الاحتياطية التلقائية اليومية...');
      const backup = dataStore.createBackup('auto_daily');
      console.log(`✅ تم إنشاء النسخة الاحتياطية التلقائية: ${backup.filename}`);

      // إرسال لتيليجرام إذا كان البوت مهيأ وإرسال النسخة التلقائية مفعّل
      if (settings.autoBackupSendTelegram !== false && settings.telegramBotToken && settings.telegramChatId) {
        const buffer = fs.readFileSync(backup.filePath);
        const caption = 
`🌙 <b>النسخة الاحتياطية التلقائية اليومية (إغلاق اليوم)</b>
🏢 <b>${settings.companyName || 'شركة أبو رامز'}</b>
📅 <b>التاريخ:</b> ${formatServerDateTime(new Date())}
📦 الأصناف: <b>${backup.counts.products}</b> | 🧾 الفواتير: <b>${backup.counts.invoices}</b> | 👥 الزبائن: <b>${backup.counts.customers}</b>`;

        await telegramService.sendDocument(
          settings.telegramBotToken,
          settings.telegramChatId,
          buffer,
          backup.filename,
          caption,
          'HTML'
        );
        console.log('✈️ تم إرسال النسخة الاحتياطية اليومية لتيليجرام بنجاح');
      }
    } catch (e) {
      console.error('Auto backup schedule error:', e.message);
    }
  }, TWENTY_FOUR_HOURS);
}

// ================================================================
// دعم مسارات الواجهات والصفحات المباشرة (Multi-page SPA Routing)
// يتيح فتح روابط الأقسام مباشرة والتنقل السلس مثل:
// /home, /customers, /settings, /invoices, /pos, /receipts ...
// ================================================================
// ================================================================
// موديول المعاينة المستقلة 100% للزبائن (Isolated Standalone Previews)
// معزولة تماماً عن نظام الإدارة والكاشير الداخلي لحماية الخصوصية والأمان التام
// تدعم بطاقات واتساب وشبكات التواصل، وتمنع وصول الزبون لبيانات النظام
// ================================================================
const {
  renderProductPreviewHtml,
  renderInvoicePreviewHtml,
  renderStatementPreviewHtml,
  renderReceiptPreviewHtml,
  renderPreviewBlockedHtml,
  renderPublicCatalogHtml
} = require('./standaloneViews');

// التحقق مما إذا كان الطلب قادماً عبر نطاق المعاينة المستقل على Render
function isPreviewHost(req) {
  if (process.env.PREVIEW_ONLY === 'true' || process.env.APP_MODE === 'preview') {
    return true;
  }
  const host = (req.headers['x-forwarded-host'] || req.get('host') || '').toLowerCase();
  return host.includes('preview') || host.startsWith('view-');
}

// حظر صفحات وعمليات الإدارة عند الدخول من نطاق المعاينة
app.use((req, res, next) => {
  if (!isPreviewHost(req)) return next();

  // السماح بالملفات الثابتة والصور وروابط المعاينة العامة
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

  // الصفحة الرئيسية في نطاق المعاينة تعرض معرض الأصناف العام للزبائن
  if (req.path === '/' || req.path === '/catalog' || req.path === '/products') {
    const prods = dataStore.getProducts();
    const settings = dataStore.getSettings() || {};
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderPublicCatalogHtml(prods, settings, req));
  }

  // حظر أي عمليات كتابة أو تعديل API في نطاق المعاينة
  if (req.path.startsWith('/api/') && req.method !== 'GET') {
    return res.status(403).json({
      success: false,
      error: 'نطاق المعاينة مخصص لعرض بطاقات الزبائن فقط ولا يسمح بإجراء أي عمليات إدارية'
    });
  }

  // حظر صفحات النظام الداخلية (POS، الإعدادات، الموردين، الكاشير) في نطاق المعاينة
  const settings = dataStore.getSettings() || {};
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(403).send(renderPreviewBlockedHtml(settings));
});

// 1. مسارات معاينة الأصناف المستقلة (Product Standalone Previews)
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
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>الصنف غير متوفر</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>⚠️ عذراً، هذا الصنف غير متوفر أو تم حذفه من النظام.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">العودة للصفحة الرئيسية</a></p>
    </body></html>
  `);
});

// 2. مسارات معاينة الفواتير المستقلة (Invoice Standalone Previews)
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
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>الفاتورة غير موجودة</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>⚠️ عذراً، الفاتورة غير موجودة أو تم حذفها.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">العودة للصفحة الرئيسية</a></p>
    </body></html>
  `);
});

// 3. مسارات معاينة سندات القبض والصرف المستقلة (Receipt Voucher Standalone Previews)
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
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>السند المالي غير موجود</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>⚠️ عذراً، السند المالي غير موجود أو تم حذفه.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">العودة للصفحة الرئيسية</a></p>
    </body></html>
  `);
});

// 4. مسارات معاينة كشف حساب الزبون المستقلة (Customer Statement Standalone Previews)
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
    <!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>كشف الحساب غير موجود</title>
    <link rel="stylesheet" href="/css/fonts.css?v=12.4.0">
    <body style="font-family:'Inter Variable','Thmanyah Sans',sans-serif; text-align:center; padding:3rem; background:#f8fafc; color:#0f172a;">
    <h2>⚠️ عذراً، حساب الزبون غير موجود أو لا يحتوي على كشف حساب مسجل.</h2>
    <p style="margin-top:1rem;"><a href="/" style="color:#2563eb; text-decoration:none; font-weight:bold;">العودة للصفحة الرئيسية</a></p>
    </body></html>
  `);
});

// 5. واجهة المتجر والمعرض العام للزبائن (Public Customer Storefront - Bloom Style)

// ================================================================
// إعادة التوجيه التلقائي للمسارات الإدارية القديمة إلى /admin/...
// لمنع الوصول المباشر من النطاق العام وإلزام استخدام بادئة /admin/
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

// 6. واجهة نظام الإدارة والكاشير الداخلي المحمي (Protected Admin System)
// مسارات نظام الأدمن - كل شيء تحت /admin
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
  // إذا كان الطلب لملف ثابت (مثل /admin/js/... أو /admin/css/...) يتم تقديمه من مجلد public بدلاً من إعادة index.html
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

// مسار شامل لأي مسار فرعي لصفحات النظام (SPA Fallback) دون التأثير على /api أو /uploads أو الملفات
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

// تشغيل الخادم

// ================================================================
// معالجة الأخطاء الحرجة غير المتوقعة — إشعار فوري عبر Telegram
// ================================================================ — إشعار فوري عبر Telegram
// ================================================================
process.on('uncaughtException', function(err) {
  console.error('💥 uncaughtException:', err.message);
  telegramService.sendSystemAlert('server_crash', {
    errorType: 'UncaughtException',
    error: err.message + (err.stack ? '\n' + err.stack.slice(0, 200) : '')
  }).catch(function() {}).finally(function() { process.exit(1); });
});

process.on('unhandledRejection', function(reason) {
  var msg = reason instanceof Error ? reason.message : String(reason);
  console.error('💥 unhandledRejection:', msg);
  telegramService.sendSystemAlert('server_crash', {
    errorType: 'UnhandledRejection',
    error: msg
  }).catch(function() {});
});

module.exports = app;

if (!process.env.VERCEL) {
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`=======================================================`);
  console.log(`🚀 نظام المبيعات وإصدار الفواتير يعمل بنجاح على:`);
  console.log(`🔗 الرابط المحلي: http://localhost:${PORT}`);
  console.log(`=======================================================`);

  // بدء جدولة النسخ الاحتياطي التلقائي
  startAutoBackupSchedule();

  // ─── فحص جاهزية Supabase قبل استقبال أي طلبات كتابة ───
  const [readiness] = await Promise.all([
    systemMode.verifyReadiness(),
    dataStore.initFromSupabase()
  ]);
  if (readiness.ok) {
    console.log(`✅ وضع النظام: قراءة وكتابة (Read-Write Mode) — جميع العمليات مفعّلة`);
    // تم إلغاء إرسال إشعار النجاح — يتم إرسال إشعارات الفشل فقط
  } else {
    console.warn(`⚠️ وضع النظام: قراءة فقط (Read-Only Degraded Mode) — سبب: ${readiness.error || 'تعذر الاتصال بـ Supabase'}`);
    console.warn(`   ستُرفض جميع عمليات الحفظ والتعديل والحذف حتى يعود الاتصال.`);
    telegramService.sendSystemAlert('startup', { mode: 'read-only', error: readiness.error }).catch(() => {});
  }

  // فحص دوري كل 30 ثانية لاستعادة وضع الكتابة عند عودة الاتصال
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

  // تحديث دوري كل 3 دقائق لمزامنة البيانات بين السيرفرات
  const CLOUD_REFRESH_INTERVAL = 3 * 60 * 1000; // 3 دقائق
  setInterval(async () => {
    try {
      await dataStore.refreshFromCloud();
    } catch (err) {
      console.warn('⚠️ خطأ في التحديث الدوري من Supabase:', err.message);
    }
  }, CLOUD_REFRESH_INTERVAL);
  console.log('✅ تم تفعيل التحديث الدوري من Supabase كل 3 دقائق');
});
}
