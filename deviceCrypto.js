'use strict';

const crypto = require('crypto');

const BASE64URL_RE = /^[A-Za-z0-9\-_]+$/;

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input == null ? '' : input), 'utf8').digest('hex');
}

function timingSafeEqualHexOrStr(a, b) {
  const bufA = Buffer.from(String(a == null ? '' : a), 'utf8');
  const bufB = Buffer.from(String(b == null ? '' : b), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  try {
    return crypto.timingSafeEqual(bufA, bufB);
  } catch (_) {
    return false;
  }
}

function randomTokenHex(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomBase64Url(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function generateRequestId() {
  return 'req_' + crypto.randomBytes(12).toString('hex');
}

function generateChallengeId() {
  return 'chl_' + crypto.randomBytes(12).toString('hex');
}

function generateSessionId() {
  return 'ses_' + crypto.randomBytes(12).toString('hex');
}

function computeDeviceShortCode(deviceId) {
  const h = sha256Hex('aboramez-dev-code:' + String(deviceId || ''));
  return 'DEV-' + h.slice(0, 6).toUpperCase();
}

/**
 * Validate and sanitize an ECDSA P-256 public key JWK sent by Web Crypto API.
 * Strictly rejects any JWK containing private key material ("d").
 */
function sanitizePublicKeyJwk(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'المفتاح العام غير صالح' };
  }
  if (raw.d !== undefined) {
    return { ok: false, error: 'مرفوض: لا يُسمح بإرسال المفتاح الخاص إلى الخادم' };
  }
  const kty = String(raw.kty || '').trim();
  const crv = String(raw.crv || '').trim();
  const x = String(raw.x || '').trim();
  const y = String(raw.y || '').trim();
  if (kty !== 'EC' || crv !== 'P-256') {
    return { ok: false, error: 'خوارزمية المفتاح غير مدعومة (المطلوب ECDSA P-256)' };
  }
  if (!x || !y || !BASE64URL_RE.test(x) || !BASE64URL_RE.test(y)) {
    return { ok: false, error: 'إحداثيات المفتاح العام غير صالحة' };
  }
  const xBuf = Buffer.from(x, 'base64url');
  const yBuf = Buffer.from(y, 'base64url');
  if (xBuf.length !== 32 || yBuf.length !== 32) {
    return { ok: false, error: 'طول إحداثيات المفتاح العام لا يطابق منحنى P-256' };
  }

  const jwk = { kty: 'EC', crv: 'P-256', x, y };
  try {
    crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch (err) {
    return { ok: false, error: 'تعذر تحليل المفتاح العام: ' + err.message };
  }
  return { ok: true, jwk };
}

/**
 * Compute RFC 7638 canonical SHA-256 thumbprint for an EC P-256 public JWK.
 */
function computeJwkThumbprint(jwk) {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('base64url');
}

/**
 * Canonical challenge payload signed by browser Web Crypto ECDSA P-256 key.
 */
function buildChallengeMessage({ purpose, deviceId, requestId = '', nonce, expiresAt }) {
  return [
    'aboramez-device-v1',
    String(purpose || '').trim(),
    String(deviceId || '').trim(),
    String(requestId || '').trim(),
    String(nonce || '').trim(),
    String(expiresAt || '').trim()
  ].join('|');
}

/**
 * Verify an ECDSA P-256 SHA-256 signature produced by Web Crypto API (IEEE P1363 raw r||s).
 */
function verifyEcdsaSignature({ publicKeyJwk, message, signatureBase64Url }) {
  try {
    const clean = sanitizePublicKeyJwk(publicKeyJwk);
    if (!clean.ok) return { ok: false, error: clean.error };
    const sigStr = String(signatureBase64Url || '').trim();
    if (!sigStr || !BASE64URL_RE.test(sigStr)) {
      return { ok: false, error: 'صيغة التوقيع الرقمي غير صالحة' };
    }
    const sigBuf = Buffer.from(sigStr, 'base64url');
    if (sigBuf.length !== 64) {
      return { ok: false, error: 'طول التوقيع الرقمي لا يطابق ECDSA P-256' };
    }
    const keyObj = crypto.createPublicKey({ key: clean.jwk, format: 'jwk' });
    const msgBuf = Buffer.from(String(message || ''), 'utf8');
    const valid = crypto.verify('sha256', msgBuf, { key: keyObj, dsaEncoding: 'ieee-p1363' }, sigBuf);
    if (!valid) return { ok: false, error: 'التوقيع الرقمي غير مطابق للمفتاح العام' };
    return { ok: true, jwk: clean.jwk, thumbprint: computeJwkThumbprint(clean.jwk) };
  } catch (err) {
    return { ok: false, error: 'خطأ في التحقق من التوقيع الرقمي: ' + err.message };
  }
}

/**
 * Secure PIN hashing using scrypt with per-user random salt.
 * Supports verifying legacy plaintext PINs seamlessly during migration.
 */
function hashPin(plainPin) {
  const clean = String(plainPin || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function isHashedPin(pinValue) {
  return typeof pinValue === 'string' && pinValue.startsWith('scrypt$');
}

function verifyPin(plainPin, storedValue) {
  const candidate = String(plainPin || '').trim();
  const stored = String(storedValue || '').trim();
  if (!candidate || !stored) return false;

  if (isHashedPin(stored)) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const derivedHex = crypto.scryptSync(candidate, salt, 32).toString('hex');
      return timingSafeEqualHexOrStr(derivedHex, expectedHex);
    } catch (_) {
      return false;
    }
  }
  // Legacy plaintext compatibility with constant-time comparison
  return timingSafeEqualHexOrStr(candidate, stored);
}

/**
 * Sign/verify opaque cookie values (e.g., pending request ID bound to browser).
 */
function signCookieValue(value, secret) {
  const payload = String(value || '');
  const sig = crypto.createHmac('sha256', String(secret)).update(payload).digest('base64url').slice(0, 32);
  return `${payload}.${sig}`;
}

function verifySignedCookieValue(signed, secret) {
  const raw = String(signed || '');
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = crypto.createHmac('sha256', String(secret)).update(payload).digest('base64url').slice(0, 32);
  if (!timingSafeEqualHexOrStr(sig, expected)) return null;
  return payload;
}

module.exports = {
  sha256Hex,
  timingSafeEqualHexOrStr,
  randomTokenHex,
  randomBase64Url,
  generateRequestId,
  generateChallengeId,
  generateSessionId,
  computeDeviceShortCode,
  sanitizePublicKeyJwk,
  computeJwkThumbprint,
  buildChallengeMessage,
  verifyEcdsaSignature,
  hashPin,
  isHashedPin,
  verifyPin,
  signCookieValue,
  verifySignedCookieValue
};
