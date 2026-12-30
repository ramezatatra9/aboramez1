'use strict';

const supabaseClient = require('./supabaseClient');

/**
 * SecurityStore — طبقة تخزين أمان مركزية وموثوقة
 * - تحاول أولاً استخدام الجداول المعيارية المنفصلة من migrations/004_trusted_device_crypto_auth.sql
 * - إذا لم تُنفَّذ المايجريشن بعد في Supabase (خطأ جدول غير موجود)، تتراجع بأمان إلى صفوف settings مخصصة
 *   مع تسلسل الكتابة (Mutex) لمنع Lost Updates.
 * - لا تعتمد على SWR Stale Cache في أي قرار أمني.
 * - Fail-closed: عند حدوث خطأ غير متوقع في قاعدة البيانات يُرمى استثناء بدلاً من إرجاع [].
 */

const SETTINGS_KEYS = {
  devices: 'trusted_devices',
  requests: 'device_approval_requests',
  challenges: 'device_challenges',
  sessions: 'auth_sessions',
  auditLogs: 'audit_logs',
  otpTokens: 'telegram_otp_tokens'
};

const TABLES = {
  devices: 'trusted_devices',
  requests: 'device_approval_requests',
  challenges: 'device_challenges',
  sessions: 'auth_sessions',
  auditLogs: 'security_audit_logs',
  otpTokens: 'telegram_otp_tokens'
};

const _tableMode = {
  devices: 'unknown', // 'unknown' | 'table' | 'fallback'
  requests: 'unknown',
  challenges: 'unknown',
  sessions: 'unknown',
  auditLogs: 'unknown',
  otpTokens: 'unknown'
};

const _warnedFallback = {};
const _mutexChains = new Map();
const _inflightReads = new Map();
const _readEpoch = { devices: 0, requests: 0, sessions: 0 };

function bumpReadEpoch(key) {
  if (Object.prototype.hasOwnProperty.call(_readEpoch, key)) {
    _readEpoch[key] += 1;
  }
  const prefix = key + ':';
  for (const k of _inflightReads.keys()) {
    if (k === key || k.startsWith(prefix)) {
      _inflightReads.delete(k);
    }
  }
}

/**
 * Coalesces simultaneous identical reads strictly while the DB query is in flight.
 * Never caches past completion (zero stale cache) and invalidates whenever a write starts/finishes.
 */
function coalesceRead(domain, cacheKey, fetcher) {
  const epoch = _readEpoch[domain] || 0;
  const fullKey = `${domain}:${epoch}:${cacheKey}`;
  const existing = _inflightReads.get(fullKey);
  if (existing) return existing;
  const p = Promise.resolve()
    .then(fetcher)
    .finally(() => {
      if (_inflightReads.get(fullKey) === p) {
        _inflightReads.delete(fullKey);
      }
    });
  _inflightReads.set(fullKey, p);
  return p;
}

function getSb() {
  return supabaseClient.supabase;
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('relation') && msg.includes('not exist')
  );
}

function warnFallbackOnce(key, tableName) {
  if (!_warnedFallback[key]) {
    _warnedFallback[key] = true;
    console.warn(`⚠️ [SecurityStore] جدول "${tableName}" غير موجود بعد — يعمل النظام مؤقتاً بالوضع الاحتياطي الآمن في settings. شغّل migrations/004_trusted_device_crypto_auth.sql في Supabase.`);
  }
}

function withTimeout(promise, ms = 7000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`SecurityStore timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function runSerialized(key, fn) {
  bumpReadEpoch(key);
  const prev = _mutexChains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn).finally(() => bumpReadEpoch(key));
  _mutexChains.set(key, next.catch(() => {}));
  return next;
}

function resetModeCache() {
  Object.keys(_tableMode).forEach(k => { _tableMode[k] = 'unknown'; });
  Object.keys(_warnedFallback).forEach(k => { delete _warnedFallback[k]; });
  _inflightReads.clear();
}

// ── Fallback JSON-in-settings helpers (always fresh read + serialized write) ──
async function readSettingsArray(settingsId) {
  const sb = getSb();
  if (!sb) throw new Error('قاعدة البيانات غير متاحة للتحقق الأمني');
  const { data, error } = await withTimeout(
    sb.from('settings').select('data').eq('id', settingsId).maybeSingle(),
    6000
  );
  if (error) {
    throw new Error(`فشل قراءة ${settingsId}: ${error.message}`);
  }
  return data && Array.isArray(data.data) ? data.data.map(x => ({ ...x })) : [];
}

async function writeSettingsArray(settingsId, list) {
  const sb = getSb();
  if (!sb) throw new Error('قاعدة البيانات غير متاحة لحفظ البيانات الأمنية');
  const { error } = await withTimeout(
    sb.from('settings').upsert({ id: settingsId, data: list, updatedAt: new Date().toISOString() }, { onConflict: 'id' }),
    7000
  );
  // Some schemas don't have updatedAt or accept it; retry cleanly without updatedAt if missing col
  if (error && String(error.message || '').toLowerCase().includes('updatedat')) {
    const retry = await withTimeout(
      sb.from('settings').upsert({ id: settingsId, data: list }, { onConflict: 'id' }),
      7000
    );
    if (retry.error) throw new Error(`فشل حفظ ${settingsId}: ${retry.error.message}`);
    return list;
  }
  if (error) throw new Error(`فشل حفظ ${settingsId}: ${error.message}`);
  return list;
}

function isNormalizedTableReady(res) {
  if (!res || !res.error) return true;
  if (isMissingTableError(res.error)) return false;
  return true; // Real error — throw instead of falling back silently
}

// ── Helper to normalize legacy device statuses ──
function normalizeDeviceRecord(d) {
  if (!d || typeof d !== 'object') return null;
  let status = String(d.status || 'pending').toLowerCase();
  if (status === 'blocked') status = 'rejected';
  if (!['pending', 'approved', 'rejected', 'revoked', 'expired'].includes(status)) {
    status = 'pending';
  }
  return {
    ...d,
    status,
    lastIp: d.lastIp || d.ip || '',
    ip: d.lastIp || d.ip || '',
    deviceType: d.deviceType || 'حاسوب',
    browser: d.browser || 'متصفح غير معروف',
    os: d.os || 'نظام غير معروف',
    publicKeyJwk: d.publicKeyJwk || null,
    publicKeyThumbprint: d.publicKeyThumbprint || null,
    keyAlgorithm: d.keyAlgorithm || 'ECDSA-P256',
    reEnrollRequired: Boolean(d.reEnrollRequired)
  };
}

// ── Trusted Devices ──
async function listDevices() {
  return coalesceRead('devices', 'all', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة للتحقق من الأجهزة');
    if (_tableMode.devices !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.devices).select('*').order('lastSeenAt', { ascending: false }), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل قراءة الأجهزة: ${res.error.message}`);
        _tableMode.devices = 'table';
        return (res.data || []).map(normalizeDeviceRecord).filter(Boolean);
      }
      _tableMode.devices = 'fallback';
      warnFallbackOnce('devices', TABLES.devices);
    }
    const rows = await readSettingsArray(SETTINGS_KEYS.devices);
    return rows.map(normalizeDeviceRecord).filter(Boolean);
  });
}

async function getDeviceById(deviceId) {
  if (!deviceId) return null;
  const idStr = String(deviceId);
  return coalesceRead('devices', `id:${idStr}`, async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    if (_tableMode.devices !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.devices).select('*').eq('deviceId', idStr).maybeSingle(), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل قراءة الجهاز: ${res.error.message}`);
        _tableMode.devices = 'table';
        return res.data ? normalizeDeviceRecord(res.data) : null;
      }
      _tableMode.devices = 'fallback';
      warnFallbackOnce('devices', TABLES.devices);
    }
    const rows = await readSettingsArray(SETTINGS_KEYS.devices);
    const found = rows.find(d => d && (d.deviceId === idStr || d.id === idStr));
    return found ? normalizeDeviceRecord(found) : null;
  });
}

async function upsertDevice(device) {
  return runSerialized('devices', async () => {
    const clean = normalizeDeviceRecord({
      ...device,
      updatedAt: new Date().toISOString()
    });
    if (!clean || !clean.deviceId) throw new Error('بيانات الجهاز غير صالحة');
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');

    if (_tableMode.devices !== 'fallback') {
      const dbRow = {
        deviceId: clean.deviceId,
        id: clean.id,
        shortCode: clean.shortCode,
        label: clean.label || '',
        publicKeyJwk: clean.publicKeyJwk || null,
        publicKeyThumbprint: clean.publicKeyThumbprint || null,
        keyAlgorithm: clean.keyAlgorithm || 'ECDSA-P256',
        status: clean.status,
        deviceType: clean.deviceType || 'حاسوب',
        browser: clean.browser || 'متصفح غير معروف',
        os: clean.os || 'نظام غير معروف',
        userAgent: String(clean.userAgent || '').slice(0, 350),
        lastIp: clean.lastIp || clean.ip || '',
        firstSeenAt: clean.firstSeenAt || new Date().toISOString(),
        lastSeenAt: clean.lastSeenAt || new Date().toISOString(),
        approvedAt: clean.approvedAt || null,
        approvedBy: clean.approvedBy || null,
        rejectedAt: clean.rejectedAt || null,
        rejectedBy: clean.rejectedBy || null,
        revokedAt: clean.revokedAt || null,
        revokedBy: clean.revokedBy || null,
        expiredAt: clean.expiredAt || null,
        lastUserName: clean.lastUserName || null,
        lastRole: clean.lastRole || null,
        lastAttemptUser: clean.lastAttemptUser || null,
        reEnrollRequired: Boolean(clean.reEnrollRequired),
        createdAt: clean.createdAt || clean.firstSeenAt || new Date().toISOString(),
        updatedAt: clean.updatedAt
      };
      const res = await withTimeout(sb.from(TABLES.devices).upsert(dbRow, { onConflict: 'deviceId' }), 7000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل حفظ الجهاز: ${res.error.message}`);
        _tableMode.devices = 'table';
        return clean;
      }
      _tableMode.devices = 'fallback';
      warnFallbackOnce('devices', TABLES.devices);
    }

    const current = await readSettingsArray(SETTINGS_KEYS.devices);
    const idx = current.findIndex(d => d && d.deviceId === clean.deviceId);
    const next = idx >= 0
      ? current.map((d, i) => (i === idx ? clean : d))
      : [clean, ...current];
    await writeSettingsArray(SETTINGS_KEYS.devices, next);
    return clean;
  });
}

async function deleteDevice(deviceId) {
  return runSerialized('devices', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    if (_tableMode.devices !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.devices).delete().eq('deviceId', String(deviceId)), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل حذف الجهاز: ${res.error.message}`);
        _tableMode.devices = 'table';
        return true;
      }
      _tableMode.devices = 'fallback';
      warnFallbackOnce('devices', TABLES.devices);
    }
    const current = await readSettingsArray(SETTINGS_KEYS.devices);
    await writeSettingsArray(SETTINGS_KEYS.devices, current.filter(d => d && d.deviceId !== String(deviceId)));
    return true;
  });
}

// ── Approval Requests ──
async function listApprovalRequests() {
  const sb = getSb();
  if (!sb) throw new Error('قاعدة البيانات غير متاحة');
  if (_tableMode.requests !== 'fallback') {
    const res = await withTimeout(sb.from(TABLES.requests).select('*').order('createdAt', { ascending: false }).limit(500), 6000);
    if (isNormalizedTableReady(res)) {
      if (res.error) throw new Error(`فشل قراءة طلبات الموافقة: ${res.error.message}`);
      _tableMode.requests = 'table';
      return res.data || [];
    }
    _tableMode.requests = 'fallback';
    warnFallbackOnce('requests', TABLES.requests);
  }
  return readSettingsArray(SETTINGS_KEYS.requests);
}

async function getApprovalRequestById(requestId) {
  if (!requestId) return null;
  const idStr = String(requestId);
  return coalesceRead('requests', `id:${idStr}`, async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    if (_tableMode.requests !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.requests).select('*').eq('requestId', idStr).maybeSingle(), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل قراءة طلب الموافقة: ${res.error.message}`);
        _tableMode.requests = 'table';
        return res.data || null;
      }
      _tableMode.requests = 'fallback';
      warnFallbackOnce('requests', TABLES.requests);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.requests);
    return all.find(r => r && r.requestId === idStr) || null;
  });
}

async function upsertApprovalRequest(reqObj) {
  return runSerialized('requests', async () => {
    const clean = { ...reqObj, updatedAt: new Date().toISOString() };
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');

    if (_tableMode.requests !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.requests).upsert(clean, { onConflict: 'requestId' }), 7000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل حفظ طلب الموافقة: ${res.error.message}`);
        _tableMode.requests = 'table';
        return clean;
      }
      _tableMode.requests = 'fallback';
      warnFallbackOnce('requests', TABLES.requests);
    }

    const all = await readSettingsArray(SETTINGS_KEYS.requests);
    const idx = all.findIndex(r => r && r.requestId === clean.requestId);
    const next = idx >= 0
      ? all.map((r, i) => (i === idx ? clean : r))
      : [clean, ...all].slice(0, 500);
    await writeSettingsArray(SETTINGS_KEYS.requests, next);
    return clean;
  });
}

// ── Challenges (Nonces) ──
async function saveChallenge(challenge) {
  return runSerialized('challenges', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    if (_tableMode.challenges !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.challenges).upsert(challenge, { onConflict: 'challengeId' }), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل حفظ التحدي: ${res.error.message}`);
        _tableMode.challenges = 'table';
        return challenge;
      }
      _tableMode.challenges = 'fallback';
      warnFallbackOnce('challenges', TABLES.challenges);
    }

    const nowMs = Date.now();
    const all = await readSettingsArray(SETTINGS_KEYS.challenges);
    const pruned = all.filter(c => c && c.expiresAt && new Date(c.expiresAt).getTime() > nowMs - 60000);
    const idx = pruned.findIndex(c => c && c.challengeId === challenge.challengeId);
    const next = idx >= 0
      ? pruned.map((c, i) => (i === idx ? challenge : c))
      : [challenge, ...pruned].slice(0, 500);
    await writeSettingsArray(SETTINGS_KEYS.challenges, next);
    return challenge;
  });
}

async function consumeChallenge({ challengeId, deviceId, purpose }) {
  return runSerialized('challenges', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (_tableMode.challenges !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.challenges).select('*').eq('challengeId', String(challengeId)).maybeSingle(), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل التحقق من التحدي: ${res.error.message}`);
        _tableMode.challenges = 'table';
        const c = res.data;
        if (!c) return { ok: false, error: 'التحدي غير موجود أو منتهي الصلاحية' };
        if (c.usedAt) return { ok: false, error: 'تم استخدام هذا التحدي مسبقاً (Replay Rejected)' };
        if (c.deviceId !== deviceId) return { ok: false, error: 'التحدي غير مرتبط بهذا الجهاز' };
        if (purpose && c.purpose !== purpose) return { ok: false, error: 'غرض التحدي غير مطابق' };
        if (!c.expiresAt || new Date(c.expiresAt).getTime() < nowMs) return { ok: false, error: 'انتهت صلاحية التحدي' };
        const upd = await withTimeout(
          sb.from(TABLES.challenges).upsert({ ...c, usedAt: nowIso }, { onConflict: 'challengeId' }),
          6000
        );
        if (upd.error) throw new Error(`تعذر استهلاك التحدي: ${upd.error.message}`);
        return { ok: true, challenge: { ...c, usedAt: nowIso } };
      }
      _tableMode.challenges = 'fallback';
      warnFallbackOnce('challenges', TABLES.challenges);
    }

    const all = await readSettingsArray(SETTINGS_KEYS.challenges);
    const idx = all.findIndex(c => c && c.challengeId === String(challengeId));
    if (idx === -1) return { ok: false, error: 'التحدي غير موجود أو منتهي الصلاحية' };
    const c = all[idx];
    if (c.usedAt) return { ok: false, error: 'تم استخدام هذا التحدي مسبقاً (Replay Rejected)' };
    if (c.deviceId !== deviceId) return { ok: false, error: 'التحدي غير مرتبط بهذا الجهاز' };
    if (purpose && c.purpose !== purpose) return { ok: false, error: 'غرض التحدي غير مطابق' };
    if (!c.expiresAt || new Date(c.expiresAt).getTime() < nowMs) return { ok: false, error: 'انتهت صلاحية التحدي' };
    const updated = { ...c, usedAt: nowIso };
    const next = all
      .map((item, i) => (i === idx ? updated : item))
      .filter(item => item && item.expiresAt && new Date(item.expiresAt).getTime() > nowMs - 60000);
    await writeSettingsArray(SETTINGS_KEYS.challenges, next);
    return { ok: true, challenge: updated };
  });
}

// ── Server-Side Sessions ──
async function listSessions() {
  const sb = getSb();
  if (!sb) throw new Error('قاعدة البيانات غير متاحة للتحقق من الجلسة');
  if (_tableMode.sessions !== 'fallback') {
    const res = await withTimeout(sb.from(TABLES.sessions).select('*').order('createdAt', { ascending: false }).limit(500), 6000);
    if (isNormalizedTableReady(res)) {
      if (res.error) throw new Error(`فشل قراءة الجلسات: ${res.error.message}`);
      _tableMode.sessions = 'table';
      return res.data || [];
    }
    _tableMode.sessions = 'fallback';
    warnFallbackOnce('sessions', TABLES.sessions);
  }
  return readSettingsArray(SETTINGS_KEYS.sessions);
}

async function getSessionByTokenHash(tokenHash) {
  if (!tokenHash) return null;
  const hashStr = String(tokenHash);
  return coalesceRead('sessions', `hash:${hashStr}`, async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة للتحقق من الجلسة');
    if (_tableMode.sessions !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.sessions).select('*').eq('tokenHash', hashStr).maybeSingle(), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل قراءة الجلسة: ${res.error.message}`);
        _tableMode.sessions = 'table';
        return res.data || null;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    return all.find(s => s && (s.tokenHash === hashStr || s.token === hashStr)) || null;
  });
}

async function saveSession(session) {
  return runSerialized('sessions', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة لحفظ الجلسة');
    if (_tableMode.sessions !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.sessions).upsert(session, { onConflict: 'sessionId' }), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل حفظ الجلسة: ${res.error.message}`);
        _tableMode.sessions = 'table';
        return session;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }

    const nowMs = Date.now();
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    const filtered = all.filter(s => {
      if (!s || s.revokedAt) return false;
      const exp = s.absoluteExpiresAt || s.expiresAt;
      return !exp || new Date(exp).getTime() > nowMs;
    });
    const idx = filtered.findIndex(s => s && (s.sessionId && s.sessionId === session.sessionId));
    const next = idx >= 0
      ? filtered.map((s, i) => (i === idx ? session : s))
      : [session, ...filtered].slice(0, 200);
    await writeSettingsArray(SETTINGS_KEYS.sessions, next);
    return session;
  });
}

async function revokeSessionByTokenHash(tokenHash, reason = 'LOGOUT') {
  return runSerialized('sessions', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowIso = new Date().toISOString();
    if (_tableMode.sessions !== 'fallback') {
      const existing = await withTimeout(sb.from(TABLES.sessions).select('*').eq('tokenHash', String(tokenHash)).maybeSingle(), 6000);
      if (isNormalizedTableReady(existing)) {
        if (existing.error) throw new Error(existing.error.message);
        _tableMode.sessions = 'table';
        if (!existing.data) return 0;
        await withTimeout(
          sb.from(TABLES.sessions).upsert({ ...existing.data, revokedAt: nowIso, revokedReason: reason }, { onConflict: 'sessionId' }),
          6000
        );
        return 1;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    const next = all.filter(s => s && s.tokenHash !== tokenHash && s.token !== tokenHash);
    await writeSettingsArray(SETTINGS_KEYS.sessions, next);
    return all.length - next.length;
  });
}

async function revokeSessionsByDevice(deviceId, reason = 'DEVICE_REVOKED') {
  return runSerialized('sessions', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowIso = new Date().toISOString();
    if (_tableMode.sessions !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.sessions).select('*').eq('deviceId', String(deviceId)), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(res.error.message);
        _tableMode.sessions = 'table';
        const rows = (res.data || []).filter(s => !s.revokedAt);
        if (rows.length > 0) {
          await withTimeout(
            sb.from(TABLES.sessions).upsert(rows.map(s => ({ ...s, revokedAt: nowIso, revokedReason: reason })), { onConflict: 'sessionId' }),
            7000
          );
        }
        return rows.length;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    const next = all.filter(s => s && s.deviceId !== String(deviceId));
    await writeSettingsArray(SETTINGS_KEYS.sessions, next);
    return all.length - next.length;
  });
}

async function revokeAllSessions({ exceptTokenHash = null, exceptDeviceId = null, reason = 'REVOKE_ALL' } = {}) {
  return runSerialized('sessions', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowIso = new Date().toISOString();
    if (_tableMode.sessions !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.sessions).select('*'), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(res.error.message);
        _tableMode.sessions = 'table';
        const toRevoke = (res.data || []).filter(s => {
          if (s.revokedAt) return false;
          if (exceptTokenHash && s.tokenHash === exceptTokenHash) return false;
          if (exceptDeviceId && s.deviceId === exceptDeviceId) return false;
          return true;
        });
        if (toRevoke.length > 0) {
          await withTimeout(
            sb.from(TABLES.sessions).upsert(toRevoke.map(s => ({ ...s, revokedAt: nowIso, revokedReason: reason })), { onConflict: 'sessionId' }),
            7000
          );
        }
        return toRevoke.length;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    const kept = all.filter(s => {
      if (!s) return false;
      if (exceptTokenHash && s.tokenHash === exceptTokenHash) return true;
      if (exceptDeviceId && s.deviceId === exceptDeviceId) return true;
      return false;
    });
    await writeSettingsArray(SETTINGS_KEYS.sessions, kept);
    return all.length - kept.length;
  });
}

// ── Security Audit Logs ──
async function appendAuditLog(entry) {
  return runSerialized('auditLogs', async () => {
    try {
      const record = {
        id: 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        timestamp: new Date().toISOString(),
        actorId: String(entry.actorId || 'system'),
        actorName: String(entry.actorName || 'النظام'),
        actorRole: String(entry.actorRole || 'system'),
        deviceId: entry.deviceId ? String(entry.deviceId) : null,
        deviceCode: entry.deviceCode ? String(entry.deviceCode) : null,
        requestId: entry.requestId ? String(entry.requestId) : null,
        ip: entry.ip ? String(entry.ip) : null,
        action: String(entry.action || 'UNKNOWN'),
        category: String(entry.category || 'security'),
        targetId: entry.targetId ? String(entry.targetId) : null,
        targetLabel: entry.targetLabel ? String(entry.targetLabel) : null,
        details: entry.details || null
      };
      const sb = getSb();
      if (!sb) return record;
      if (_tableMode.auditLogs !== 'fallback') {
        const res = await withTimeout(sb.from(TABLES.auditLogs).upsert(record, { onConflict: 'id' }), 6000);
        if (isNormalizedTableReady(res)) {
          if (!res.error) {
            _tableMode.auditLogs = 'table';
            return record;
          }
          console.warn('⚠️ [SecurityStore] تعذر كتابة security_audit_logs:', res.error.message);
          return null;
        }
        _tableMode.auditLogs = 'fallback';
        warnFallbackOnce('auditLogs', TABLES.auditLogs);
      }
      const current = await readSettingsArray(SETTINGS_KEYS.auditLogs);
      const updated = [record, ...current].slice(0, 1000);
      await writeSettingsArray(SETTINGS_KEYS.auditLogs, updated);
      return record;
    } catch (err) {
      console.warn('⚠️ [SecurityStore] استثناء سجل التدقيق:', err.message);
      return null;
    }
  });
}

async function listAuditLogs(limit = 200) {
  const sb = getSb();
  if (!sb) return [];
  if (_tableMode.auditLogs !== 'fallback') {
    const res = await withTimeout(
      sb.from(TABLES.auditLogs).select('*').order('timestamp', { ascending: false }).limit(Math.min(1000, limit)),
      6000
    );
    if (isNormalizedTableReady(res)) {
      if (res.error) throw new Error(res.error.message);
      _tableMode.auditLogs = 'table';
      return res.data || [];
    }
    _tableMode.auditLogs = 'fallback';
    warnFallbackOnce('auditLogs', TABLES.auditLogs);
  }
  const all = await readSettingsArray(SETTINGS_KEYS.auditLogs);
  return all.slice(0, limit);
}

function getStorageModeReport() {
  return { ..._tableMode };
}

async function revokeSessionById(sessionId, reason = 'ADMIN_REVOKED') {
  return runSerialized('sessions', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowIso = new Date().toISOString();
    if (_tableMode.sessions !== 'fallback') {
      const existing = await withTimeout(sb.from(TABLES.sessions).select('*').eq('sessionId', String(sessionId)).maybeSingle(), 6000);
      if (isNormalizedTableReady(existing)) {
        if (existing.error) throw new Error(existing.error.message);
        _tableMode.sessions = 'table';
        if (!existing.data || existing.data.revokedAt) return 0;
        await withTimeout(
          sb.from(TABLES.sessions).upsert({ ...existing.data, revokedAt: nowIso, revokedReason: reason }, { onConflict: 'sessionId' }),
          6000
        );
        return 1;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    const next = all.filter(s => s && s.sessionId !== String(sessionId));
    await writeSettingsArray(SETTINGS_KEYS.sessions, next);
    return all.length - next.length;
  });
}

async function revokeSessionsByUserId(userId, reason = 'USER_DISABLED', exceptSessionId = null) {
  return runSerialized('sessions', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowIso = new Date().toISOString();
    if (_tableMode.sessions !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.sessions).select('*').eq('userId', String(userId)), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(res.error.message);
        _tableMode.sessions = 'table';
        const rows = (res.data || []).filter(s => !s.revokedAt && (!exceptSessionId || s.sessionId !== exceptSessionId));
        if (rows.length > 0) {
          await withTimeout(
            sb.from(TABLES.sessions).upsert(rows.map(s => ({ ...s, revokedAt: nowIso, revokedReason: reason })), { onConflict: 'sessionId' }),
            7000
          );
        }
        return rows.length;
      }
      _tableMode.sessions = 'fallback';
      warnFallbackOnce('sessions', TABLES.sessions);
    }
    const all = await readSettingsArray(SETTINGS_KEYS.sessions);
    const next = all.filter(s => {
      if (!s) return false;
      if (s.userId === String(userId) && (!exceptSessionId || s.sessionId !== exceptSessionId)) return false;
      return true;
    });
    await writeSettingsArray(SETTINGS_KEYS.sessions, next);
    return all.length - next.length;
  });
}

// ── Telegram One-Time Verification Tokens (SHA-256 hash only!) ──
async function listOtpTokens(limit = 100) {
  const sb = getSb();
  if (!sb) throw new Error('قاعدة البيانات غير متاحة');
  if (_tableMode.otpTokens !== 'fallback') {
    const res = await withTimeout(
      sb.from(TABLES.otpTokens).select('*').order('createdAt', { ascending: false }).limit(Math.min(300, limit)),
      6000
    );
    if (isNormalizedTableReady(res)) {
      if (res.error) throw new Error(`فشل قراءة رموز التحقق: ${res.error.message}`);
      _tableMode.otpTokens = 'table';
      return res.data || [];
    }
    _tableMode.otpTokens = 'fallback';
    warnFallbackOnce('otpTokens', TABLES.otpTokens);
  }
  const all = await readSettingsArray(SETTINGS_KEYS.otpTokens);
  return all.slice(0, limit);
}

async function getOtpTokenById(otpId) {
  if (!otpId) return null;
  const sb = getSb();
  if (!sb) throw new Error('قاعدة البيانات غير متاحة');
  if (_tableMode.otpTokens !== 'fallback') {
    const res = await withTimeout(sb.from(TABLES.otpTokens).select('*').eq('otpId', String(otpId)).maybeSingle(), 6000);
    if (isNormalizedTableReady(res)) {
      if (res.error) throw new Error(res.error.message);
      _tableMode.otpTokens = 'table';
      return res.data || null;
    }
    _tableMode.otpTokens = 'fallback';
    warnFallbackOnce('otpTokens', TABLES.otpTokens);
  }
  const all = await readSettingsArray(SETTINGS_KEYS.otpTokens);
  return all.find(t => t && t.otpId === String(otpId)) || null;
}

async function upsertOtpToken(record) {
  return runSerialized('otpTokens', async () => {
    if (!record || !record.otpId || !record.tokenHash) {
      throw new Error('بيانات رمز التحقق غير مكتملة');
    }
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    if (_tableMode.otpTokens !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.otpTokens).upsert(record, { onConflict: 'otpId' }), 7000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(`فشل حفظ رمز التحقق: ${res.error.message}`);
        _tableMode.otpTokens = 'table';
        return record;
      }
      _tableMode.otpTokens = 'fallback';
      warnFallbackOnce('otpTokens', TABLES.otpTokens);
    }
    const current = await readSettingsArray(SETTINGS_KEYS.otpTokens);
    const idx = current.findIndex(t => t && t.otpId === record.otpId);
    const next = idx >= 0
      ? current.map((t, i) => (i === idx ? record : t))
      : [record, ...current].slice(0, 200);
    await writeSettingsArray(SETTINGS_KEYS.otpTokens, next);
    return record;
  });
}

async function consumeOtpTokenAtomic(otpId, tokenHash) {
  return runSerialized('otpTokens', async () => {
    const sb = getSb();
    if (!sb) throw new Error('قاعدة البيانات غير متاحة');
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();

    let rec = null;
    if (_tableMode.otpTokens !== 'fallback') {
      const res = await withTimeout(sb.from(TABLES.otpTokens).select('*').eq('otpId', String(otpId)).maybeSingle(), 6000);
      if (isNormalizedTableReady(res)) {
        if (res.error) throw new Error(res.error.message);
        _tableMode.otpTokens = 'table';
        rec = res.data || null;
      } else {
        _tableMode.otpTokens = 'fallback';
        warnFallbackOnce('otpTokens', TABLES.otpTokens);
      }
    }
    if (_tableMode.otpTokens === 'fallback') {
      const current = await readSettingsArray(SETTINGS_KEYS.otpTokens);
      rec = current.find(t => t && t.otpId === String(otpId)) || null;
      if (!rec) return { ok: false, code: 'OTP_NOT_FOUND', error: 'طلب التحقق غير موجود.' };
      if (rec.status === 'verified' || rec.usedAt) return { ok: false, code: 'OTP_ALREADY_USED', error: 'تم استخدام هذا الرابط مسبقاً ولا يمكن إعادة استخدامه.' };
      if (rec.status === 'revoked') return { ok: false, code: 'OTP_REVOKED', error: 'تم إبطال هذا الرابط.' };
      if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= nowMs) {
        const exp = { ...rec, status: 'expired' };
        await writeSettingsArray(SETTINGS_KEYS.otpTokens, current.map(t => (t && t.otpId === otpId ? exp : t)));
        return { ok: false, code: 'OTP_EXPIRED', error: 'انتهت صلاحية رابط التحقق. يرجى إنشاء طلب تحقق جديد.' };
      }
      if (rec.tokenHash !== tokenHash) return { ok: false, code: 'OTP_INVALID_TOKEN', error: 'رمز التحقق غير مطابق.' };
      const consumed = { ...rec, status: 'verified', usedAt: nowIso };
      await writeSettingsArray(SETTINGS_KEYS.otpTokens, current.map(t => (t && t.otpId === otpId ? consumed : t)));
      return { ok: true, record: consumed };
    }

    if (!rec) return { ok: false, code: 'OTP_NOT_FOUND', error: 'طلب التحقق غير موجود.' };
    if (rec.status === 'verified' || rec.usedAt) return { ok: false, code: 'OTP_ALREADY_USED', error: 'تم استخدام هذا الرابط مسبقاً ولا يمكن إعادة استخدامه.' };
    if (rec.status === 'revoked') return { ok: false, code: 'OTP_REVOKED', error: 'تم إبطال هذا الرابط.' };
    if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= nowMs) {
      await withTimeout(sb.from(TABLES.otpTokens).upsert({ ...rec, status: 'expired' }, { onConflict: 'otpId' }), 6000);
      return { ok: false, code: 'OTP_EXPIRED', error: 'انتهت صلاحية رابط التحقق. يرجى إنشاء طلب تحقق جديد.' };
    }
    if (rec.tokenHash !== tokenHash) return { ok: false, code: 'OTP_INVALID_TOKEN', error: 'رمز التحقق غير مطابق.' };
    const consumed = { ...rec, status: 'verified', usedAt: nowIso };
    await withTimeout(sb.from(TABLES.otpTokens).upsert(consumed, { onConflict: 'otpId' }), 6000);
    return { ok: true, record: consumed };
  });
}

module.exports = {
  listDevices,
  getDeviceById,
  upsertDevice,
  deleteDevice,
  listApprovalRequests,
  getApprovalRequestById,
  upsertApprovalRequest,
  saveChallenge,
  consumeChallenge,
  listSessions,
  getSessionByTokenHash,
  saveSession,
  revokeSessionByTokenHash,
  revokeSessionById,
  revokeSessionsByDevice,
  revokeSessionsByUserId,
  revokeAllSessions,
  listOtpTokens,
  getOtpTokenById,
  upsertOtpToken,
  consumeOtpTokenAtomic,
  appendAuditLog,
  listAuditLogs,
  getStorageModeReport,
  resetModeCache
};
