/* =========================================================
   device-identity.js
   هوية الجهاز التشفيرية عبر Web Crypto API + IndexedDB
   - الخوارزمية: ECDSA P-256 (SHA-256)
   - المفتاح الخاص: non-extractable CryptoKey مخزّن في IndexedDB فقط
   - المفتاح العام (JWK): فقط هو ما يُرسل إلى الخادم
   - تنويه أمني مهم: هذه الهوية تخص ملف المتصفح على هذا الجهاز
     وليست MAC Address أو هوية مادية غير قابلة للاستنساخ على مستوى النظام.
     عند مسح بيانات المتصفح/الموقع أو تغيير المتصفح تُولَّد هوية جديدة
     ويُطلب اعتماد الجهاز مجدداً عبر Telegram.
   ========================================================= */

(function (global) {
  'use strict';

  const DB_NAME = 'aboramez_device_keystore_v1';
  const DB_VERSION = 1;
  const STORE_NAME = 'device_keys';
  const RECORD_KEY = 'primary_identity';

  let _identityPromise = null;
  let _cachedMeta = null;

  function arrayBufferToBase64Url(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function generateRandomDeviceId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return 'dev_' + global.crypto.randomUUID().replace(/-/g, '');
    }
    const arr = new Uint8Array(16);
    global.crypto.getRandomValues(arr);
    return 'dev_' + Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
  }

  function detectClientMeta() {
    const ua = String((global.navigator && global.navigator.userAgent) || '');
    let deviceType = 'حاسوب مكتبي / لابتوب';
    if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
      deviceType = 'جهاز لوحي (Tablet)';
    } else if (/Mobi|iPhone|iPod|Android/i.test(ua)) {
      deviceType = 'هاتف ذكي (Mobile)';
    }
    return {
      deviceType,
      platform: String((global.navigator && global.navigator.platform) || '').slice(0, 64),
      language: String((global.navigator && global.navigator.language) || '').slice(0, 32),
      screen: global.screen ? `${global.screen.width}x${global.screen.height}` : ''
    };
  }

  function openKeyStoreDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        return reject(new Error('المتصفح لا يدعم IndexedDB لتخزين مفتاح الجهاز'));
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('تعذر فتح IndexedDB'));
    });
  }

  function idbGet(db, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('تعذر قراءة مفتاح الجهاز'));
    });
  }

  function idbPut(db, key, val) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(val, key);
      tx.oncomplete = () => resolve(val);
      tx.onerror = () => reject(tx.error || new Error('تعذر حفظ مفتاح الجهاز'));
      req.onerror = () => reject(req.error || new Error('تعذر كتابة مفتاح الجهاز'));
    });
  }

  function idbDelete(db, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('تعذر حذف مفتاح الجهاز'));
    });
  }

  async function computePublicThumbprint(publicKeyJwk) {
    const canonical = JSON.stringify({
      crv: publicKeyJwk.crv,
      kty: publicKeyJwk.kty,
      x: publicKeyJwk.x,
      y: publicKeyJwk.y
    });
    const data = new TextEncoder().encode(canonical);
    const hash = await global.crypto.subtle.digest('SHA-256', data);
    return arrayBufferToBase64Url(hash);
  }

  function isValidCryptoIdentityRecord(rec) {
    return Boolean(
      rec &&
      typeof rec.deviceId === 'string' &&
      rec.deviceId.length >= 16 &&
      rec.privateKey instanceof CryptoKey &&
      rec.privateKey.extractable === false &&
      rec.publicKeyJwk &&
      rec.publicKeyJwk.kty === 'EC' &&
      rec.publicKeyJwk.crv === 'P-256' &&
      rec.publicKeyJwk.x &&
      rec.publicKeyJwk.y &&
      !rec.publicKeyJwk.d
    );
  }

  async function generateAndPersistIdentity(db) {
    if (!global.crypto || !global.crypto.subtle) {
      throw new Error('المتصفح لا يدعم Web Crypto API (تأكد من استخدام HTTPS أو localhost)');
    }

    // توليد زوج مفاتيح ECDSA P-256 — المفتاح الخاص غير قابل للاستخراج (extractable: false)
    const keyPair = await global.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, // non-extractable private key!
      ['sign', 'verify']
    );

    // تصدير المفتاح العام فقط (Public Key JWK) — لا يُصدَّر المفتاح الخاص أبداً
    const rawPublicJwk = await global.crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const publicKeyJwk = {
      kty: rawPublicJwk.kty,
      crv: rawPublicJwk.crv,
      x: rawPublicJwk.x,
      y: rawPublicJwk.y
    };

    const deviceId = generateRandomDeviceId();
    const thumbprint = await computePublicThumbprint(publicKeyJwk);
    const record = {
      deviceId,
      algorithm: 'ECDSA-P256',
      publicKeyJwk,
      thumbprint,
      privateKey: keyPair.privateKey,
      createdAt: new Date().toISOString()
    };

    await idbPut(db, RECORD_KEY, record);
    return record;
  }

  async function loadOrCreateIdentity(forceRegenerate = false) {
    const db = await openKeyStoreDb();
    try {
      if (!forceRegenerate) {
        const existing = await idbGet(db, RECORD_KEY);
        if (isValidCryptoIdentityRecord(existing)) {
          _cachedMeta = {
            deviceId: existing.deviceId,
            algorithm: existing.algorithm,
            publicKeyJwk: existing.publicKeyJwk,
            thumbprint: existing.thumbprint,
            createdAt: existing.createdAt
          };
          return existing;
        }
      }
      const fresh = await generateAndPersistIdentity(db);
      _cachedMeta = {
        deviceId: fresh.deviceId,
        algorithm: fresh.algorithm,
        publicKeyJwk: fresh.publicKeyJwk,
        thumbprint: fresh.thumbprint,
        createdAt: fresh.createdAt
      };
      return fresh;
    } finally {
      try { db.close(); } catch (_) {}
    }
  }

  async function ensureIdentity() {
    if (!_identityPromise) {
      _identityPromise = loadOrCreateIdentity(false).catch(err => {
        _identityPromise = null;
        throw err;
      });
    }
    return _identityPromise;
  }

  async function getPublicIdentity() {
    const id = await ensureIdentity();
    return {
      deviceId: id.deviceId,
      algorithm: id.algorithm,
      publicKeyJwk: { ...id.publicKeyJwk },
      thumbprint: id.thumbprint,
      createdAt: id.createdAt,
      clientMeta: detectClientMeta()
    };
  }

  async function signChallengeMessage(message) {
    const id = await ensureIdentity();
    const encoded = new TextEncoder().encode(String(message || ''));
    const sigBuffer = await global.crypto.subtle.sign(
      { name: 'ECDSA', hash: { name: 'SHA-256' } },
      id.privateKey,
      encoded
    );
    return arrayBufferToBase64Url(sigBuffer);
  }

  /**
   * Request a short-lived server challenge and sign it with the non-extractable private key.
   */
  async function requestAndSignChallenge(purpose = 'login', requestId = '') {
    const pub = await getPublicIdentity();
    const res = await global.fetch('/api/auth/challenge', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: pub.deviceId,
        publicKeyJwk: pub.publicKeyJwk,
        purpose,
        requestId: requestId || undefined
      })
    });
    const data = await res.json();
    if (!res.ok || !data || !data.success || !data.challengeId || !data.message) {
      const err = new Error((data && data.error) || 'تعذر الحصول على تحدي التحقق من الخادم');
      err.code = data && data.code;
      throw err;
    }
    const signature = await signChallengeMessage(data.message);
    return {
      ...pub,
      challengeId: data.challengeId,
      nonce: data.nonce,
      expiresAt: data.expiresAt,
      signature
    };
  }

  async function resetLocalIdentity() {
    _identityPromise = null;
    _cachedMeta = null;
    const db = await openKeyStoreDb();
    try {
      await idbDelete(db, RECORD_KEY);
    } finally {
      try { db.close(); } catch (_) {}
    }
    return getPublicIdentity();
  }

  function getCachedDeviceId() {
    return _cachedMeta ? _cachedMeta.deviceId : '';
  }

  function isSupported() {
    return Boolean(global.crypto && global.crypto.subtle && global.indexedDB);
  }

  global.DeviceIdentity = {
    isSupported,
    getPublicIdentity,
    signChallengeMessage,
    requestAndSignChallenge,
    resetLocalIdentity,
    getCachedDeviceId,
    detectClientMeta
  };
})(window);
