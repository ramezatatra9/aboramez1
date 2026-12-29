'use strict';

const assert = require('assert');
const deviceCrypto = require('../deviceCrypto');

// ── In-memory mocks for dataStore, securityStore, telegramService ──
const state = {
  settings: {},
  devices: new Map(),
  sessions: new Map(),
  auditLogs: [],
  sentMessages: [],
  deletedMessages: []
};

const fakeDataStore = {
  getSettings: () => state.settings,
  getSettingsAsync: async () => state.settings,
  saveSettings: async (patch) => {
    state.settings = { ...state.settings, ...patch };
    return state.settings;
  }
};

const fakeSecurityStore = {
  listDevices: async () => Array.from(state.devices.values()),
  getDeviceById: async (id) => state.devices.get(id) || null,
  upsertDevice: async (dev) => {
    state.devices.set(dev.deviceId, dev);
    return dev;
  },
  listApprovalRequests: async () => [],
  saveSession: async (sess) => {
    state.sessions.set(sess.tokenHash, sess);
    return sess;
  },
  getSessionByTokenHash: async (h) => state.sessions.get(h) || null,
  revokeSessionByTokenHash: async (h) => {
    state.sessions.delete(h);
  },
  appendAuditLog: async (entry) => {
    state.auditLogs.push(entry);
    return entry;
  }
};

let nextMsgId = 100;
const fakeTelegramService = {
  sendHtmlWithFallback: async (token, chatId, html) => {
    const messageId = ++nextMsgId;
    state.sentMessages.push({ token, chatId, html, messageId });
    return { ok: true, data: { result: { message_id: messageId } } };
  },
  deleteMessage: async (token, chatId, messageId) => {
    state.deletedMessages.push({ token, chatId, messageId });
    return { ok: true };
  }
};

// Inject mocks before requiring authSecurity
function mockModule(relPath, exportsObj) {
  const full = require.resolve(relPath);
  require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
mockModule('../dataStore', fakeDataStore);
mockModule('../securityStore', fakeSecurityStore);
mockModule('../telegramService', fakeTelegramService);

const authSecurity = require('../authSecurity');
const totpSecurity = require('../totpSecurity');

function makeReq(ip = '127.0.0.1') {
  return {
    headers: { 'user-agent': 'Mozilla/5.0 Chrome/120.0 Windows NT 10.0', host: 'localhost:3000' },
    socket: { remoteAddress: ip },
    ip,
    cookies: {}
  };
}

function makeRes() {
  const headers = {};
  return {
    setHeader: (k, v) => { headers[k] = v; },
    getHeader: (k) => headers[k],
    append: (k, v) => { headers[k] = v; }
  };
}

function extractCodeFromHtml(html) {
  const m = String(html || '').match(/<code>(\d{6})<\/code>/);
  assert.ok(m, `Expected 6-digit code in Telegram HTML, got: ${html}`);
  return m[1];
}

function toArabicDigits(str) {
  const map = '٠١٢٣٤٥٦٧٨٩';
  return String(str).replace(/\d/g, d => map[Number(d)]);
}

async function run() {
  const pinHash = deviceCrypto.hashPin('4321');
  const baseUser = {
    id: 'u-admin',
    name: 'رامز المدير',
    pin: pinHash,
    pinLength: 4,
    role: 'admin',
    active: true,
    telegramChatId: '777111222'
  };

  const resetState = (settingsOverrides = {}) => {
    state.sentMessages = [];
    state.deletedMessages = [];
    state.auditLogs = [];
    state.sessions.clear();
    state.settings = {
      pinLockEnabled: true,
      deviceLockEnabled: false,
      telegramBotToken: 'TEST_BOT_TOKEN',
      telegramChatId: '999000111',
      telegramLoginOtpEnabled: true,
      telegramOtpDeleteMessage: true,
      securityUsers: [baseUser],
      ...settingsOverrides
    };
  };

  // 1) Happy path: login sends 6-digit code to user's personal chatId valid for 60s, no plaintext leak
  resetState();
  const login1 = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  assert.strictEqual(login1.requires2FA, true);
  assert.strictEqual(login1.code, 'TELEGRAM_OTP_REQUIRED');
  assert.strictEqual(login1.telegramOtpSent, true);
  assert.strictEqual(login1.otpExpiresInSec, 60);
  assert.strictEqual(state.sentMessages.length, 1);
  assert.strictEqual(state.sentMessages[0].chatId, '777111222', 'Should prefer personal user.telegramChatId');
  const code1 = extractCodeFromHtml(state.sentMessages[0].html);
  assert.ok(!JSON.stringify(login1).includes(code1), 'HTTP login response must never leak plaintext OTP');

  // Wrong code rejected
  const wrongCode = code1 === '000000' ? '111111' : '000000';
  const badVerify = await authSecurity.verifyTwoFactorLogin({
    req: makeReq(), res: makeRes(), twoFactorToken: login1.twoFactorToken, code: wrongCode
  });
  assert.strictEqual(badVerify.ok, false);
  assert.strictEqual(badVerify.code, 'TELEGRAM_OTP_INVALID');

  // Arabic-Indic digits accepted and message auto-deleted after success
  const goodVerify = await authSecurity.verifyTwoFactorLogin({
    req: makeReq(), res: makeRes(), twoFactorToken: login1.twoFactorToken, code: toArabicDigits(code1)
  });
  assert.strictEqual(goodVerify.ok, true);
  assert.strictEqual(goodVerify.verifiedMethod, 'telegram_otp');
  assert.strictEqual(goodVerify.user.id, 'u-admin');
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(state.deletedMessages.length, 1, 'OTP message should be deleted after successful login');

  // Replay rejected
  const replay = await authSecurity.verifyTwoFactorLogin({
    req: makeReq(), res: makeRes(), twoFactorToken: login1.twoFactorToken, code: code1
  });
  assert.strictEqual(replay.ok, false);
  assert.strictEqual(replay.code, 'TWO_FACTOR_EXPIRED');

  // 2) Strict 1-minute expiry test
  const realDateNow = Date.now;
  let fakeNow = realDateNow();
  Date.now = () => fakeNow;
  try {
    resetState();
    const login2 = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
    const code2 = extractCodeFromHtml(state.sentMessages[0].html);
    fakeNow += 61 * 1000; // 61 seconds later!
    const expiredRes = await authSecurity.verifyTwoFactorLogin({
      req: makeReq(), res: makeRes(), twoFactorToken: login2.twoFactorToken, code: code2
    });
    assert.strictEqual(expiredRes.ok, false);
    assert.strictEqual(expiredRes.code, 'TELEGRAM_OTP_EXPIRED', 'Code must expire strictly after 1 minute');

    // 3) Resend flow: cooldown enforced, then fresh code replaces old one and deletes old msg
    const login3 = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
    const oldCode = extractCodeFromHtml(state.sentMessages[1].html);
    const tooSoon = await authSecurity.resendTwoFactorLoginOtp({ req: makeReq(), twoFactorToken: login3.twoFactorToken });
    assert.strictEqual(tooSoon.ok, false);
    assert.strictEqual(tooSoon.code, 'TELEGRAM_OTP_COOLDOWN');

    fakeNow += 16 * 1000;
    const resent = await authSecurity.resendTwoFactorLoginOtp({ req: makeReq(), twoFactorToken: login3.twoFactorToken });
    assert.strictEqual(resent.ok, true);
    assert.strictEqual(resent.otpExpiresInSec, 60);
    const newCode = extractCodeFromHtml(state.sentMessages[2].html);
    assert.strictEqual(state.deletedMessages.length, 1, 'Previous OTP message should be deleted on resend');

    if (oldCode !== newCode) {
      const oldTry = await authSecurity.verifyTwoFactorLogin({
        req: makeReq(), res: makeRes(), twoFactorToken: login3.twoFactorToken, code: oldCode
      });
      assert.strictEqual(oldTry.ok, false, 'Old code must be invalidated after resend');
    }
    const newTry = await authSecurity.verifyTwoFactorLogin({
      req: makeReq(), res: makeRes(), twoFactorToken: login3.twoFactorToken, code: newCode
    });
    assert.strictEqual(newTry.ok, true);
    assert.strictEqual(newTry.verifiedMethod, 'telegram_otp');
  } finally {
    Date.now = realDateNow;
  }

  // 4) Brute-force lock after 5 wrong attempts
  resetState();
  const login4 = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  const code4 = extractCodeFromHtml(state.sentMessages[0].html);
  const wrong4 = code4 === '222222' ? '333333' : '222222';
  for (let i = 0; i < 5; i++) {
    const r = await authSecurity.verifyTwoFactorLogin({
      req: makeReq(), res: makeRes(), twoFactorToken: login4.twoFactorToken, code: wrong4
    });
    assert.strictEqual(r.ok, false);
  }
  const lockedRes = await authSecurity.verifyTwoFactorLogin({
    req: makeReq(), res: makeRes(), twoFactorToken: login4.twoFactorToken, code: code4
  });
  assert.strictEqual(lockedRes.ok, false);
  assert.strictEqual(lockedRes.code, 'TWO_FACTOR_LOCKED');

  // 5) Policy disabled -> skips Telegram OTP
  resetState({ telegramLoginOtpEnabled: false });
  const loginOff = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  assert.strictEqual(loginOff.ok, true);
  assert.strictEqual(state.sentMessages.length, 0);

  // 6) Fallback to global chatId when user has no personal telegramChatId
  resetState({ securityUsers: [{ ...baseUser, telegramChatId: '' }] });
  const loginGlobal = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  assert.strictEqual(loginGlobal.requires2FA, true);
  assert.strictEqual(state.sentMessages[0].chatId, '999000111');

  // 7) Coexistence with TOTP: Google Authenticator code works even when Telegram OTP is also active
  const totpSecret = totpSecurity.generateTotpSecret(20);
  const masterKey = authSecurity.getTotpMasterKey(state.settings);
  const totpEnc = totpSecurity.encryptSecret(totpSecret, masterKey);
  resetState({
    securityUsers: [{ ...baseUser, totpEnabled: true, totpSecretEnc: totpEnc }]
  });
  const loginBoth = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  assert.strictEqual(loginBoth.requires2FA, true);
  assert.deepStrictEqual(loginBoth.channels.sort(), ['telegram', 'totp']);
  const totpCode = totpSecurity.generateTotpCode(totpSecret);
  const verifyTotp = await authSecurity.verifyTwoFactorLogin({
    req: makeReq(), res: makeRes(), twoFactorToken: loginBoth.twoFactorToken, code: totpCode
  });
  assert.strictEqual(verifyTotp.ok, true);
  assert.strictEqual(verifyTotp.verifiedMethod, 'totp');

  // 8) Ensure plaintext OTP never appears in any audit log entry
  const auditJson = JSON.stringify(state.auditLogs);
  assert.ok(!auditJson.includes(code1), 'Audit log must not contain plaintext OTP');
  assert.ok(!auditJson.includes(code4), 'Audit log must not contain plaintext OTP');

  // 9) Per-user telegramLoginOtpEnabled: enabled user gets OTP, disabled user logs in directly,
  //    and disabled Telegram OTP does NOT bypass Google Authenticator TOTP
  const cashierPinHash = deviceCrypto.hashPin('2222');
  const totpOnlyPinHash = deviceCrypto.hashPin('5555');
  resetState({
    telegramLoginOtpEnabled: true,
    securityUsers: [
      { ...baseUser, telegramLoginOtpEnabled: true },
      {
        id: 'u-cashier-no-otp',
        name: 'كاشير بدون OTP',
        pin: cashierPinHash,
        pinLength: 4,
        role: 'cashier',
        active: true,
        telegramLoginOtpEnabled: false
      },
      {
        id: 'u-totp-only',
        name: 'مستخدم TOTP فقط',
        pin: totpOnlyPinHash,
        pinLength: 4,
        role: 'admin',
        active: true,
        telegramLoginOtpEnabled: false,
        totpEnabled: true,
        totpSecretEnc: totpEnc
      }
    ]
  });

  // Admin with telegramLoginOtpEnabled: true -> receives Telegram OTP
  const adminRes = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  assert.strictEqual(adminRes.requires2FA, true);
  assert.strictEqual(adminRes.code, 'TELEGRAM_OTP_REQUIRED');
  assert.strictEqual(state.sentMessages.length, 1);

  // Cashier with telegramLoginOtpEnabled: false -> logs in directly without Telegram OTP
  const cashierRes = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '2222' });
  assert.strictEqual(cashierRes.ok, true, 'User with telegramLoginOtpEnabled=false should bypass Telegram OTP');
  assert.strictEqual(cashierRes.user.telegramLoginOtpEnabled, false);
  assert.strictEqual(state.sentMessages.length, 1, 'No Telegram message should be sent for opted-out user');

  // User with TOTP enabled and Telegram OTP disabled -> still requires TOTP only (no Telegram message)
  const totpOnlyRes = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '5555' });
  assert.strictEqual(totpOnlyRes.requires2FA, true);
  assert.deepStrictEqual(totpOnlyRes.channels, ['totp']);
  assert.strictEqual(state.sentMessages.length, 1, 'No Telegram message when user opted out of Telegram OTP');

  // Global policy OFF overrides per-user ON
  state.settings.telegramLoginOtpEnabled = false;
  const globalOffRes = await authSecurity.authenticatePinLogin({ req: makeReq(), res: makeRes(), pin: '4321' });
  assert.strictEqual(globalOffRes.ok, true);
  assert.strictEqual(state.sentMessages.length, 1);

  console.log('✅ All Telegram Login OTP tests passed!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
