'use strict';

/**
 * Telegram Secure One-Time Verification Token Service
 * - Creates cryptographically random single-use tokens (32 bytes base64url)
 * - Stores ONLY SHA-256(token) hash in DB — plaintext token is NEVER persisted or logged!
 * - Bound to userId + action + short expiration TTL (2..15 min, default 5 min)
 * - GET endpoint NEVER executes the action — renders explicit RTL confirmation page with CSRF nonce
 * - POST confirmation consumes token atomically (replay-proof!)
 * - Best-effort deletes the Telegram message containing the link after verification succeeds
 * - Logs every creation, verification, expiry, and revocation event in security audit log
 */

const crypto = require('crypto');
const deviceCrypto = require('./deviceCrypto');
const securityStore = require('./securityStore');
const telegramService = require('./telegramService');

const _pageNonces = new Map();

function pruneNonces() {
  const now = Date.now();
  for (const [k, v] of _pageNonces.entries()) {
    if (v.expiresAt < now) _pageNonces.delete(k);
  }
}
const _pruneTimer = setInterval(pruneNonces, 60 * 1000);
if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();

function escHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function generateOtpId() {
  return 'otp_' + crypto.randomBytes(10).toString('hex');
}

function createConfirmNonce(otpId) {
  const nonce = deviceCrypto.randomBase64Url(20);
  _pageNonces.set(nonce, { otpId: String(otpId), expiresAt: Date.now() + 10 * 60 * 1000 });
  return nonce;
}

function consumeConfirmNonce(nonce, otpId) {
  const entry = _pageNonces.get(String(nonce || ''));
  if (!entry) return false;
  _pageNonces.delete(String(nonce || ''));
  return entry.otpId === String(otpId) && entry.expiresAt >= Date.now();
}

function getOtpTtlMs(settings = {}) {
  const mins = Math.min(15, Math.max(2, parseInt(settings.telegramOtpTtlMinutes) || 5));
  return mins * 60 * 1000;
}

function ensureHttpsLink(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return { ok: false, error: 'تعذر تحديد رابط الخادم لإرسال رابط التحقق.' };
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean);
  if (!clean.startsWith('https://') && !isLocal) {
    return { ok: false, error: 'لأسباب أمنية، يتطلب رابط التحقق عبر Telegram اتصال HTTPS فقط.' };
  }
  return { ok: true, url: clean };
}

async function createAndSendVerificationToken({
  user,
  action,
  actionLabel = '',
  baseUrl,
  settings = {},
  botToken,
  chatId,
  requestIp = '',
  metadata = null,
  skipSend = false
}) {
  if (!user || !user.id) {
    return { ok: false, status: 400, error: 'المستخدم غير محدد لإنشاء رمز التحقق.' };
  }
  const cleanAction = String(action || 'security_verification').trim().slice(0, 64);
  const cleanLabel = String(actionLabel || cleanAction).trim().slice(0, 120);
  const httpsCheck = ensureHttpsLink(baseUrl);
  if (!httpsCheck.ok && !skipSend) {
    return { ok: false, status: 400, error: httpsCheck.error };
  }

  const targetChatId = String(chatId || user.telegramChatId || settings.telegramChatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  const token = String(botToken || settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!skipSend && (!token || !targetChatId)) {
    return { ok: false, status: 400, error: 'إعدادات Telegram Bot أو معرف المحادثة (Chat ID) للمستخدم غير مكتملة.' };
  }

  const ttlMs = getOtpTtlMs(settings);
  const nowMs = Date.now();
  const otpId = generateOtpId();
  const rawToken = deviceCrypto.randomBase64Url(32); // 256-bit cryptographically secure random token
  const tokenHash = deviceCrypto.sha256Hex(rawToken);
  const expiresAt = new Date(nowMs + ttlMs).toISOString();

  let record = {
    otpId,
    tokenHash,
    userId: String(user.id),
    userName: String(user.name || ''),
    action: cleanAction,
    actionLabel: cleanLabel,
    status: 'pending',
    telegramChatId: targetChatId || null,
    telegramMessageId: null,
    requestIp: String(requestIp || '').slice(0, 64),
    createdAt: new Date(nowMs).toISOString(),
    expiresAt,
    usedAt: null,
    revokedAt: null,
    revokedReason: null,
    metadata: metadata && typeof metadata === 'object' ? metadata : null
  };

  await securityStore.upsertOtpToken(record);

  const link = `${httpsCheck.ok ? httpsCheck.url : 'https://example.invalid'}/api/auth/telegram-otp/verify?id=${encodeURIComponent(otpId)}&t=${encodeURIComponent(rawToken)}`;
  let sent = false;
  let sendError = null;

  if (!skipSend) {
    const expiryMins = Math.round(ttlMs / 60000);
    const html =
      `🔐 <b>طلب تحقق إضافي لمرة واحدة</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 <b>المستخدم:</b> ${escHtml(user.name || user.id)}\n` +
      `⚡ <b>العملية المطلوبة:</b> ${escHtml(cleanLabel)}\n` +
      `🧾 <b>معرّف الطلب:</b> <code>${escHtml(otpId)}</code>\n` +
      `⏱️ <b>الصلاحية:</b> ${expiryMins} دقائق (صالح لمرة واحدة فقط)\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `اضغط على الرابط التالي ثم أكد العملية يدوياً داخل الصفحة:\n` +
      `<a href="${escHtml(link)}">✅ فتح صفحة تأكيد التحقق الآمنة</a>\n\n` +
      `<i>⚠️ إذا لم تطلب هذه العملية، تجاهل هذه الرسالة فوراً وألغِ الطلب من مركز الأمان.</i>`;

    const tgRes = await telegramService.sendHtmlWithFallback(token, targetChatId, html);
    if (tgRes && tgRes.ok) {
      sent = true;
      const msgId = tgRes.data?.result?.message_id ? String(tgRes.data.result.message_id) : null;
      record = await securityStore.upsertOtpToken({ ...record, telegramMessageId: msgId });
    } else {
      sendError = tgRes?.error || 'تعذر إرسال رسالة التحقق عبر Telegram';
    }
  }

  // تسجيل إنشاء الرمز في سجل الأمان WITHOUT rawToken!
  await securityStore.appendAuditLog({
    actorId: String(user.id),
    actorName: String(user.name || ''),
    actorRole: String(user.role || 'user'),
    ip: requestIp,
    action: 'TELEGRAM_OTP_CREATED',
    category: 'otp',
    targetId: otpId,
    targetLabel: cleanLabel,
    details: { action: cleanAction, expiresAt, telegramSent: sent }
  });

  return {
    ok: true,
    otpId,
    expiresAt,
    telegramSent: sent,
    telegramError: sendError,
    // rawToken returned strictly for isolated unit tests when skipSend=true (never exposed in HTTP API)
    _testOnlyLink: skipSend ? link : undefined,
    _testOnlyToken: skipSend ? rawToken : undefined
  };
}

async function verifyTokenHashMatch(otpId, rawToken) {
  const rec = await securityStore.getOtpTokenById(otpId);
  if (!rec) return { ok: false, code: 'OTP_NOT_FOUND', error: 'طلب التحقق غير موجود أو تم حذفه.' };
  if (rec.status === 'verified' || rec.usedAt) {
    return { ok: false, code: 'OTP_ALREADY_USED', error: 'تم استخدام هذا الرابط مسبقاً ولا يمكن إعادة استخدامه.' };
  }
  if (rec.status === 'revoked') {
    return { ok: false, code: 'OTP_REVOKED', error: 'تم إبطال هذا الرابط من قبل الإدارة.' };
  }
  if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= Date.now()) {
    if (rec.status === 'pending') {
      await securityStore.upsertOtpToken({ ...rec, status: 'expired' }).catch(() => {});
      await securityStore.appendAuditLog({
        actorId: rec.userId,
        actorName: rec.userName,
        action: 'TELEGRAM_OTP_EXPIRED',
        category: 'otp',
        targetId: rec.otpId,
        targetLabel: rec.actionLabel
      }).catch(() => {});
    }
    return { ok: false, code: 'OTP_EXPIRED', error: 'انتهت صلاحية رابط التحقق. يرجى إنشاء طلب تحقق جديد من لوحة التحكم.' };
  }
  const cleanTok = String(rawToken || '').trim();
  if (!cleanTok || cleanTok.length < 16) {
    return { ok: false, code: 'OTP_INVALID_TOKEN', error: 'رمز التحقق غير صالح.' };
  }
  const candidateHash = deviceCrypto.sha256Hex(cleanTok);
  if (!deviceCrypto.timingSafeEqualHexOrStr(candidateHash, rec.tokenHash)) {
    return { ok: false, code: 'OTP_INVALID_TOKEN', error: 'رمز التحقق غير مطابق.' };
  }
  return { ok: true, record: rec };
}

async function confirmAndConsumeToken({ otpId, rawToken, nonce, requestIp = '', settings = {}, botToken = '' }) {
  if (!consumeConfirmNonce(nonce, otpId)) {
    return {
      ok: false,
      status: 400,
      code: 'OTP_NONCE_INVALID',
      error: 'انتهت صلاحية صفحة التأكيد أو تم إرسال الطلب مسبقاً. يرجى إعادة فتح الرابط أو طلب رمز جديد.'
    };
  }

  const cleanTok = String(rawToken || '').trim();
  if (!cleanTok || cleanTok.length < 16) {
    return { ok: false, status: 400, code: 'OTP_INVALID_TOKEN', error: 'رمز التحقق غير صالح.' };
  }
  const tokenHash = deviceCrypto.sha256Hex(cleanTok);
  const consumed = await securityStore.consumeOtpTokenAtomic(otpId, tokenHash);

  if (!consumed.ok) {
    await securityStore.appendAuditLog({
      actorId: 'unknown',
      actorName: 'تحقق Telegram OTP',
      ip: requestIp,
      action: 'TELEGRAM_OTP_VERIFY_FAILED',
      category: 'otp',
      targetId: otpId,
      details: { code: consumed.code }
    }).catch(() => {});
    return { ok: false, status: 400, code: consumed.code, error: consumed.error };
  }

  const rec = consumed.record;
  let messageDeleted = false;

  // محاولة حذف رسالة Telegram التي تحتوي على الرابط بعد نجاح التحقق (إن سمحت صلاحيات البوت)
  const shouldDelete = settings.telegramOtpDeleteMessage !== false;
  const effToken = String(botToken || settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (shouldDelete && effToken && rec.telegramChatId && rec.telegramMessageId) {
    const delRes = await telegramService.deleteMessage(effToken, rec.telegramChatId, rec.telegramMessageId).catch(() => ({ ok: false }));
    messageDeleted = Boolean(delRes && delRes.ok);
  }

  await securityStore.appendAuditLog({
    actorId: rec.userId,
    actorName: rec.userName,
    ip: requestIp,
    action: 'TELEGRAM_OTP_VERIFIED',
    category: 'otp',
    targetId: rec.otpId,
    targetLabel: rec.actionLabel,
    details: { action: rec.action, messageDeleted }
  }).catch(() => {});

  return { ok: true, record: rec, messageDeleted };
}

async function revokeOtpToken(otpId, actor = {}, reason = 'MANUAL_REVOKE') {
  const rec = await securityStore.getOtpTokenById(otpId);
  if (!rec) return { ok: false, status: 404, error: 'طلب التحقق غير موجود.' };
  if (rec.status === 'verified') return { ok: false, status: 400, error: 'تم استخدام هذا الرمز بالفعل.' };
  const updated = await securityStore.upsertOtpToken({
    ...rec,
    status: 'revoked',
    revokedAt: new Date().toISOString(),
    revokedReason: String(reason || 'MANUAL_REVOKE')
  });
  await securityStore.appendAuditLog({
    ...actor,
    action: 'TELEGRAM_OTP_REVOKED',
    category: 'otp',
    targetId: rec.otpId,
    targetLabel: rec.actionLabel,
    details: { reason }
  }).catch(() => {});
  return { ok: true, record: updated };
}

function sanitizeOtpForDisplay(rec) {
  if (!rec) return null;
  // لا يُرجع tokenHash أو أي قيمة سرية للواجهة
  return {
    otpId: rec.otpId,
    userId: rec.userId,
    userName: rec.userName,
    action: rec.action,
    actionLabel: rec.actionLabel,
    status: rec.status === 'pending' && rec.expiresAt && new Date(rec.expiresAt).getTime() <= Date.now() ? 'expired' : rec.status,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
    usedAt: rec.usedAt || null,
    revokedAt: rec.revokedAt || null
  };
}

function renderOtpConfirmationPageHtml({ record = null, rawToken = '', nonce = '', errorMsg = null, doneMsg = null }) {
  const body = doneMsg
    ? `<div style="font-size:3rem;margin-bottom:0.75rem;">✅</div>
       <h2 style="color:#065f46;margin:0 0 0.6rem;font-size:1.25rem;">تم تأكيد التحقق بنجاح</h2>
       <p style="color:#334155;font-size:0.95rem;line-height:1.7;">${escHtml(doneMsg)}</p>
       <p style="color:#64748b;font-size:0.82rem;margin-top:1rem;">تم إبطال هذا الرابط نهائياً ولا يمكن إعادة استخدامه.</p>`
    : errorMsg
    ? `<div style="font-size:3rem;margin-bottom:0.75rem;">⛔</div>
       <h2 style="color:#991b1b;margin:0 0 0.6rem;font-size:1.25rem;">تعذر إتمام التحقق</h2>
       <p style="color:#475569;font-size:0.95rem;line-height:1.7;">${escHtml(errorMsg)}</p>`
    : `<div style="font-size:2.8rem;margin-bottom:0.65rem;">🔐</div>
       <h2 style="color:#0f172a;margin:0 0 0.5rem;font-size:1.25rem;">تأكيد عملية التحقق عبر Telegram</h2>
       <p style="color:#475569;font-size:0.9rem;line-height:1.65;margin:0 0 1.25rem;">
         حفاظاً على أمان حسابك، لا تُنفَّذ العملية بمجرد فتح الرابط. اضغط الزر أدناه لتأكيد هويتك وإتمام التحقق لمرة واحدة.
       </p>
       <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:0.95rem;text-align:right;margin-bottom:1.25rem;font-size:0.88rem;line-height:1.8;">
         <div><strong>المستخدم:</strong> ${escHtml(record?.userName || '—')}</div>
         <div><strong>العملية:</strong> ${escHtml(record?.actionLabel || record?.action || '—')}</div>
         <div><strong>معرّف الطلب:</strong> <code>${escHtml(record?.otpId || '—')}</code></div>
         <div><strong>ينتهي في:</strong> ${escHtml(record?.expiresAt ? new Date(record.expiresAt).toLocaleString('ar-EG', { hour12: true }) : '—')}</div>
       </div>
       <form method="POST" action="/api/auth/telegram-otp/verify">
         <input type="hidden" name="id" value="${escHtml(record?.otpId || '')}">
         <input type="hidden" name="t" value="${escHtml(rawToken)}">
         <input type="hidden" name="nonce" value="${escHtml(nonce)}">
         <button type="submit" style="width:100%;padding:0.85rem 1.25rem;background:#059669;color:#fff;border:none;border-radius:10px;font-size:1rem;font-weight:800;cursor:pointer;">
           ✅ نعم، أؤكد هذه العملية الآن
         </button>
       </form>`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="robots" content="noindex,nofollow">
  <title>التحقق الآمن لمرة واحدة</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1.25rem;background:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:460px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:2rem 1.6rem;box-shadow:0 12px 32px rgba(15,23,42,0.08);text-align:center;">
    ${body}
    <div style="margin-top:1.5rem;padding-top:1rem;border-top:1px solid #e2e8f0;font-size:0.75rem;color:#94a3b8;">
      نظام التحقق الآمن — صالح لمرة واحدة عبر HTTPS
    </div>
  </div>
</body>
</html>`;
}

module.exports = {
  createConfirmNonce,
  consumeConfirmNonce,
  getOtpTtlMs,
  createAndSendVerificationToken,
  verifyTokenHashMatch,
  confirmAndConsumeToken,
  revokeOtpToken,
  sanitizeOtpForDisplay,
  renderOtpConfirmationPageHtml
};
