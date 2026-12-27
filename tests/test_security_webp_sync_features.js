/**
 * tests/test_security_webp_sync_features.js
 * اختبارات شاملة ومعزولة تماماً عن الإنتاج لـ:
 * 1. نظام قفل الأجهزة المعتمدة ومنع دخول أي جهاز جديد + إشعار تيليجرام + الطرد الفوري والحظر + روابط تيليجرام
 * 2. تعدد حسابات الموظفين، إخفاء الأسرار من /api/settings، وسجل التدقيق Audit Log
 * 3. تحويل الصور المرفوعة إلى WebP + إنشاء Thumbnails + تمريرها في المتجر
 * 4. لوحة مراقبة حالة المزامنة ShamelSyncPro (/api/admin/sync-monitor)
 * 5. كشف حساب الموردين الدقيق (/api/suppliers/:id/statement + renderStatementPreviewHtml)
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function createTinyPngBuffer(width = 64, height = 64) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcBuf), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowLen] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * rowLen + 1 + x * 3;
      raw[idx] = (x * 4) & 255;
      raw[idx + 1] = (y * 4) & 255;
      raw[idx + 2] = 180;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function createStatefulMockSupabase(seed = {}) {
  const db = {
    products: JSON.parse(JSON.stringify(seed.products || [])),
    customers: JSON.parse(JSON.stringify(seed.customers || [])),
    suppliers: JSON.parse(JSON.stringify(seed.suppliers || [])),
    invoices: JSON.parse(JSON.stringify(seed.invoices || [])),
    receipts: JSON.parse(JSON.stringify(seed.receipts || [])),
    warranties: JSON.parse(JSON.stringify(seed.warranties || [])),
    settings: JSON.parse(JSON.stringify(seed.settings || []))
  };
  const uploadedStorageFiles = new Map();

  class QueryBuilder {
    constructor(table) {
      this.table = table;
      this.op = 'select';
      this.filters = [];
      this.orderBy = null;
      this.orderAsc = true;
      this.rangeBounds = null;
      this.payload = null;
      this.singleMode = null;
      this.selectCols = '*';
    }
    select(cols = '*') {
      if (this.op === 'select') this.selectCols = cols;
      return this;
    }
    eq(col, val) { this.filters.push({ type: 'eq', col, val }); return this; }
    in(col, vals) { this.filters.push({ type: 'in', col, vals: Array.isArray(vals) ? vals : [] }); return this; }
    limit(n) { this.rangeBounds = [0, Math.max(0, Number(n) - 1)]; return this; }
    order(col, opts = {}) { this.orderBy = col; this.orderAsc = opts.ascending !== false; return this; }
    range(from, to) { this.rangeBounds = [from, to]; return this; }
    maybeSingle() { this.singleMode = 'maybe'; return this; }
    upsert(rows) {
      this.op = 'upsert';
      this.payload = Array.isArray(rows) ? rows : [rows];
      return this;
    }
    delete() { this.op = 'delete'; return this; }
    _matchRows() {
      let rows = [...(db[this.table] || [])];
      for (const f of this.filters) {
        if (f.type === 'eq') rows = rows.filter(r => String(r[f.col]) === String(f.val));
        if (f.type === 'in') {
          const s = new Set(f.vals.map(v => String(v)));
          rows = rows.filter(r => s.has(String(r[f.col])));
        }
      }
      if (this.orderBy) {
        rows.sort((a, b) => {
          const va = a[this.orderBy], vb = b[this.orderBy];
          if (va === vb) return 0;
          return (va > vb ? 1 : -1) * (this.orderAsc ? 1 : -1);
        });
      }
      if (this.rangeBounds) {
        const [from, to] = this.rangeBounds;
        rows = rows.slice(from, to + 1);
      }
      return rows;
    }
    then(resolve, reject) {
      try {
        if (this.op === 'select') {
          const rows = this._matchRows();
          if (this.singleMode === 'maybe') {
            return Promise.resolve({ data: rows[0] || null, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: rows, error: null, count: (db[this.table] || []).length }).then(resolve, reject);
        }
        if (this.op === 'upsert') {
          const tableRows = db[this.table];
          for (const item of this.payload) {
            const copy = JSON.parse(JSON.stringify(item));
            const idx = tableRows.findIndex(r => String(r.id) === String(copy.id));
            if (idx >= 0) tableRows[idx] = { ...tableRows[idx], ...copy };
            else tableRows.push(copy);
          }
          return Promise.resolve({ data: this.payload, error: null }).then(resolve, reject);
        }
        if (this.op === 'delete') {
          const toDel = new Set(this._matchRows().map(r => String(r.id)));
          db[this.table] = db[this.table].filter(r => !toDel.has(String(r.id)));
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      } catch (e) {
        return Promise.resolve({ data: null, error: { message: e.message } }).then(resolve, reject);
      }
    }
  }

  return {
    _db: db,
    _storage: uploadedStorageFiles,
    from(table) { return new QueryBuilder(table); },
    storage: {
      async listBuckets() { return { data: [{ name: 'product-images' }], error: null }; },
      async createBucket() { return { data: { name: 'product-images' }, error: null }; },
      from() {
        return {
          async upload(name, buf, opts) {
            uploadedStorageFiles.set(name, { buf, contentType: opts?.contentType });
            return { data: { path: name }, error: null };
          },
          getPublicUrl(name) {
            return { data: { publicUrl: `https://mock-cdn.supabase.co/storage/v1/object/public/product-images/${name}` } };
          }
        };
      }
    }
  };
}

function httpRequest(port, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const isBuffer = Buffer.isBuffer(body);
    const payload = isBuffer ? body : (body ? JSON.stringify(body) : null);
    const reqHeaders = {
      'x-forwarded-proto': 'https',
      host: 'aboramez1.onrender.com',
      ...headers
    };
    if (payload && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(raw); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('====================================================================');
  console.log('🧪 اختبارات الميزات الأمنية والتشغيلية الشاملة (معزولة تماماً عن الإنتاج)');
  console.log('====================================================================\n');

  const telegramService = require('../telegramService');
  const { renderStatementPreviewHtml } = require('../standaloneViews');

  const sentTelegramMessages = [];
  telegramService.sendHtmlWithFallback = async (token, chatId, html) => {
    sentTelegramMessages.push({ token, chatId, html });
    return { ok: true };
  };

  const mockSb = createStatefulMockSupabase({
    products: [
      {
        id: 'prod-1',
        code: 'LG-100',
        name: 'غسالة LG أوتوماتيك',
        category: 'غسالات',
        subcategory: 'غسالات',
        costPrice: 1200,
        sellPrice: 1650,
        stock: 6,
        image: 'https://mock-cdn.supabase.co/storage/v1/object/public/product-images/prod-wp-999-1.webp',
        images: ['https://mock-cdn.supabase.co/storage/v1/object/public/product-images/prod-wp-999-1.webp']
      }
    ],
    suppliers: [
      {
        id: 'supp-1',
        shamelCode: 'S0000010',
        name: 'شركة المورد الحديث',
        balance: 600,
        shamelBalance: 600
      }
    ],
    invoices: [
      {
        id: 'inv-supp-1',
        invoiceNumber: 5001,
        invoiceType: 'purchase',
        typeCode: 'H',
        partyCode: 'S0000010',
        partyName: 'شركة المورد الحديث',
        supplierShamelCode: 'S0000010',
        supplierName: 'شركة المورد الحديث',
        totalAmount: 1000,
        summary: { totalAmount: 1000, totalCost: 1000, totalProfit: 0 },
        createdAt: '2026-12-01T10:00:00.000Z',
        items: [{ productName: 'غسالة LG', quantity: 1, costPrice: 1000 }]
      }
    ],
    receipts: [
      {
        id: 'rcp-supp-1',
        receiptNumber: 7001,
        voucherNumber: 'P7001',
        voucherType: 'payment',
        typeCode: 'P',
        isSupplier: true,
        accountType: 'supplier',
        partyCode: 'S0000010',
        partyName: 'شركة المورد الحديث',
        supplierShamelCode: 'S0000010',
        customerName: 'شركة المورد الحديث',
        amount: 400,
        createdAt: '2026-12-02T12:00:00.000Z'
      }
    ],
    settings: [
      {
        id: 'general',
        data: {
          companyName: 'معرض أبو رامز التجريبي',
          telegramBotToken: 'secret_bot_token_123',
          telegramChatId: '999888777',
          settingsPassword: 'super_secret_password',
          pinLockEnabled: true,
          deviceLockEnabled: true,
          hideCostsFromCashier: true,
          securityUsers: [
            { id: 'u-admin', name: 'المدير العام', pin: '1234', role: 'admin', active: true },
            { id: 'u-cashier-1', name: 'أحمد كاشير', pin: '2222', role: 'cashier', active: true, hideCosts: true }
          ]
        }
      }
    ]
  });

  // حقن عميل Supabase المحاكى قبل تحميل systemMode / dataStore / server
  const scPath = require.resolve('../supabaseClient');
  require.cache[scPath] = {
    id: scPath,
    filename: scPath,
    loaded: true,
    exports: {
      supabase: mockSb,
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_KEY_SOURCE: 'MOCK_SERVICE_ROLE',
      writeCapable: true,
      keySource: 'MOCK_SERVICE_ROLE',
      testSupabaseConnection: async () => ({ ok: true, readOk: true, writeOk: true }),
      getSafeKeyMetadata: () => ({ writeCapable: true }),
      refreshSupabaseClient: () => mockSb
    }
  };

  delete require.cache[require.resolve('../systemMode')];
  delete require.cache[require.resolve('../dataStore')];
  const systemMode = require('../systemMode');
  const dataStore = require('../dataStore');
  await dataStore.initFromSupabase();
  systemMode.setSystemMode('read-write');

  const uploadsDir = path.join(__dirname, '..', 'uploads');
  const beforeUploads = new Set(fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []);

  process.env.PORT = '0';
  const app = require('../server.js');
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    // ------------------------------------------------------------------
    // [1] منع تسريب الأسرار (PINs / Bot Token) من /api/settings قبل الدخول
    // ------------------------------------------------------------------
    const publicSettingsRes = await httpRequest(port, 'GET', '/api/settings');
    assert.strictEqual(publicSettingsRes.status, 200);
    assert.strictEqual(publicSettingsRes.json.settings.telegramBotToken, undefined, 'لا يتسرب Bot Token قبل الدخول');
    assert.strictEqual(publicSettingsRes.json.settings.securityUsers, undefined, 'لا تتسرب رموز PIN قبل الدخول');
    assert.strictEqual(publicSettingsRes.json.settings.settingsPassword, undefined, 'لا تتسرب كلمة سر الإعدادات');
    assert.strictEqual(publicSettingsRes.json.settings.telegramConfigured, true);
    console.log('✅ [1] حماية /api/settings: صفر تسريب لرموز PIN أو توكن تيليجرام قبل المصادقة');

    // ------------------------------------------------------------------
    // [2] تهيئة الجهاز الرئيسي الأول + رفض أي جهاز جديد وإرسال إشعار تيليجرام + اعتماد / طرد / حظر
    // ------------------------------------------------------------------
    const deviceA = 'device-primary-admin-0001';
    const deviceB = 'device-intruder-mobile-0002';

    // رفض دخول الكاشير قبل تهيئة أول جهاز مدير
    const preCashier = await httpRequest(port, 'POST', '/api/auth/login', { pin: '2222', deviceId: deviceA });
    assert.strictEqual(preCashier.status, 403);
    assert.strictEqual(preCashier.json.code, 'ADMIN_BOOTSTRAP_REQUIRED');

    // دخول المدير العام الأول -> يعتمد Device A تلقائياً
    const bootLogin = await httpRequest(port, 'POST', '/api/auth/login', { pin: '1234', deviceId: deviceA });
    assert.strictEqual(bootLogin.status, 200);
    assert.strictEqual(bootLogin.json.success, true);
    assert.strictEqual(bootLogin.json.bootstrapped, true);
    const adminToken = bootLogin.json.token;
    assert(adminToken && adminToken.length >= 32);

    // جهاز جديد Device B يحاول الدخول بالرمز الصحيح 1234 -> يُقفل فوراً ويبعث تنبيه تيليجرام
    const beforeTgCount = sentTelegramMessages.length;
    const bAttempt = await httpRequest(
      port,
      'POST',
      '/api/auth/login',
      { pin: '1234', deviceId: deviceB },
      { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' }
    );
    assert.strictEqual(bAttempt.status, 403);
    assert.strictEqual(bAttempt.json.code, 'DEVICE_PENDING');
    assert.strictEqual(bAttempt.json.deviceStatus, 'pending');
    assert(sentTelegramMessages.length > beforeTgCount, 'أُرسل إشعار فوري لتيليجرام عند دخول جهاز جديد');
    const tgAlert = sentTelegramMessages[sentTelegramMessages.length - 1].html;
    assert(tgAlert.includes('محاولة دخول من جهاز جديد'), 'نص إشعار تيليجرام واضح');
    assert(tgAlert.includes('device-telegram-action'), 'يحتوي رابط الاعتماد المباشر في تيليجرام');

    // Device B أو مستخدم بدون جلسة يُرفض على مسارات الإدارة والتعديل
    const unauthProd = await httpRequest(port, 'POST', '/api/products', { name: 'صنف تسلل', sellPrice: 10 }, { 'x-device-id': deviceB });
    assert.strictEqual(unauthProd.status, 403);
    const unauthSettings = await httpRequest(port, 'POST', '/api/settings', { companyName: 'اختراق' });
    assert.strictEqual(unauthSettings.status, 401);

    // المدير يعتمد Device B من لوحة الإعدادات
    const approveRes = await httpRequest(
      port,
      'POST',
      `/api/admin/devices/${deviceB}/approve`,
      { label: 'هاتف الكاشير' },
      { 'x-device-id': deviceA, 'x-session-token': adminToken }
    );
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(approveRes.json.device.status, 'approved');

    // Device B الآن يستطيع تسجيل الدخول (ككاشير 2222)
    const bLogin = await httpRequest(port, 'POST', '/api/auth/login', { pin: '2222', deviceId: deviceB });
    assert.strictEqual(bLogin.status, 200);
    assert.strictEqual(bLogin.json.user.role, 'cashier');
    const cashierToken = bLogin.json.token;

    // المدير يطرد Device B لحظياً -> جلسة Device B تتوقف فوراً وتُرجع 403 DEVICE_REVOKED!
    const revokeRes = await httpRequest(
      port,
      'POST',
      `/api/admin/devices/${deviceB}/revoke`,
      {},
      { 'x-device-id': deviceA, 'x-session-token': adminToken }
    );
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.json.sessionsTerminated, 1);

    const kickedReq = await httpRequest(
      port,
      'POST',
      '/api/products',
      { name: 'صنف بعد الطرد', sellPrice: 50 },
      { 'x-device-id': deviceB, 'x-session-token': cashierToken }
    );
    assert.strictEqual(kickedReq.status, 403);
    assert.strictEqual(kickedReq.json.code, 'DEVICE_REVOKED');

    // اختبار رابط الموافقة من تيليجرام (استخدام لمرة واحدة فقط)
    const bDevRecord = mockSb._db.settings.find(r => r.id === 'trusted_devices').data.find(d => d.deviceId === deviceB);
    // عند الطرد إذا أُعيد فحص status يتولد توكن أو بعد BLOCK
    const blockRes = await httpRequest(
      port,
      'POST',
      `/api/admin/devices/${deviceB}/block`,
      {},
      { 'x-device-id': deviceA, 'x-session-token': adminToken }
    );
    assert.strictEqual(blockRes.status, 200);
    const blockedAttempt = await httpRequest(port, 'POST', '/api/auth/login', { pin: '1234', deviceId: deviceB });
    assert.strictEqual(blockedAttempt.status, 403);
    assert.strictEqual(blockedAttempt.json.code, 'DEVICE_BLOCKED');

    // فحص اعتماد عبر رابط تيليجرام لجهاز ثالث C
    const deviceC = 'device-telegram-test-0003';
    await httpRequest(port, 'GET', `/api/auth/device-status?deviceId=${deviceC}&notify=1`);
    const cDev = mockSb._db.settings.find(r => r.id === 'trusted_devices').data.find(d => d.deviceId === deviceC);
    assert(cDev && cDev.telegramToken);
    const tgLinkOk = await httpRequest(port, 'GET', `/api/auth/device-telegram-action?deviceId=${deviceC}&action=approve&token=${cDev.telegramToken}`);
    assert.strictEqual(tgLinkOk.status, 200);
    const tgLinkReuse = await httpRequest(port, 'GET', `/api/auth/device-telegram-action?deviceId=${deviceC}&action=approve&token=${cDev.telegramToken}`);
    assert.strictEqual(tgLinkReuse.status, 403, 'رابط تيليجرام يُستخدم لمرة واحدة فقط');

    // فحص أن الجهاز المعتمد C لا يرسل أي طلب موافقة مرة أخرى عند فحص الحالة أو إعادة تسجيل الدخول أو استعادة الكوكي
    const tgCountAfterCApprove = sentTelegramMessages.length;
    const cStatusAfterApprove = await httpRequest(port, 'GET', `/api/auth/device-status?deviceId=${deviceC}&notify=1`);
    assert.strictEqual(cStatusAfterApprove.status, 200);
    assert.strictEqual(cStatusAfterApprove.json.deviceStatus, 'approved');
    assert.strictEqual(sentTelegramMessages.length, tgCountAfterCApprove, 'الجهاز المعتمد لا يعيد إرسال طلب موافقة لتيليجرام');

    // حتى لو تم مسح localStorage وتوليد x-device-id جديد مع بقاء كوكي aboramez_dev_id المعتمد -> يتعرف الخادم على الجهاز فوراً
    const wipedStorageRes = await httpRequest(
      port,
      'GET',
      `/api/auth/device-status?deviceId=device-new-ephemeral-9999&notify=1`,
      null,
      { cookie: `aboramez_dev_id=${encodeURIComponent(deviceC)}`, 'x-device-id': 'device-new-ephemeral-9999' }
    );
    assert.strictEqual(wipedStorageRes.status, 200);
    assert.strictEqual(wipedStorageRes.json.deviceStatus, 'approved');
    assert.strictEqual(wipedStorageRes.json.canonicalDeviceId, deviceC);
    assert.strictEqual(sentTelegramMessages.length, tgCountAfterCApprove, 'استعادة الكوكي للجهاز المعتمد لا تطلب موافقة جديدة');

    console.log('✅ [2] نظام قفل الأجهزة المعتمدة: إشعار تيليجرام + اعتماد + طرد لحظي + حظر دائم + عدم تكرار الموافقة + استعادة الكوكي');

    // ------------------------------------------------------------------
    // [3] تعدد حسابات الموظفين، منع الكاشير من صلاحيات الأدمن، وسجل التدقيق Audit Log
    // ------------------------------------------------------------------
    // إعادة اعتماد Device C ودخول كاشير عليه
    const cLogin = await httpRequest(port, 'POST', '/api/auth/login', { pin: '2222', deviceId: deviceC });
    assert.strictEqual(cLogin.status, 200);
    const cToken = cLogin.json.token;

    // الكاشير محجوب عن إدارة الموظفين والإعدادات
    const cashierToUsers = await httpRequest(port, 'GET', '/api/admin/users', null, { 'x-device-id': deviceC, 'x-session-token': cToken });
    assert.strictEqual(cashierToUsers.status, 403);
    assert.strictEqual(cashierToUsers.json.code, 'ADMIN_ROLE_REQUIRED');

    // الكاشير ينشئ فاتورة -> الخادم يربطها باسمه الحقيقي 'أحمد كاشير' حتى لو أرسل اسماً مزيفاً
    const invCreateRes = await httpRequest(
      port,
      'POST',
      '/api/invoices',
      {
        invoiceType: 'sales',
        employeeName: 'اسم مزيف',
        customerName: 'زبون فحص الصلاحيات',
        items: [{ id: 'prod-1', name: 'غسالة LG أوتوماتيك', costPrice: 1200, sellPrice: 1650, quantity: 1 }]
      },
      { 'x-device-id': deviceC, 'x-session-token': cToken }
    );
    assert.strictEqual(invCreateRes.status, 200);
    assert.strictEqual(invCreateRes.json.invoice.employeeName, 'أحمد كاشير', 'الخادم يفرض اسم الموظف الحقيقي المسجل');

    // المدير يعدّل سعر المنتج -> يُسجل PRODUCT_PRICE_CHANGE في Audit Log
    const priceEditRes = await httpRequest(
      port,
      'POST',
      '/api/products',
      { id: 'prod-1', name: 'غسالة LG أوتوماتيك', costPrice: 1200, sellPrice: 1790, stock: 5 },
      { 'x-device-id': deviceA, 'x-session-token': adminToken }
    );
    assert.strictEqual(priceEditRes.status, 200);

    const auditRes = await httpRequest(port, 'GET', '/api/admin/audit-logs?limit=50', null, { 'x-device-id': deviceA, 'x-session-token': adminToken });
    assert.strictEqual(auditRes.status, 200);
    const actions = auditRes.json.logs.map(l => l.action);
    assert(actions.includes('DEVICE_PENDING'));
    assert(actions.includes('DEVICE_APPROVED'));
    assert(actions.includes('DEVICE_REVOKED'));
    assert(actions.includes('DEVICE_BLOCKED'));
    assert(actions.includes('INVOICE_CREATE'));
    assert(actions.includes('PRODUCT_PRICE_CHANGE'));
    console.log('✅ [3] تعدد الموظفين وسجل التدقيق Audit Log: ربط الموظف الحقيقي وحماية صلاحيات الأدمن وتسجيل تغييرات الأسعار');

    // ------------------------------------------------------------------
    // [4] تحويل الصور تلقائياً إلى WebP + Thumbnails عبر /api/upload و/api/public/store-data
    // ------------------------------------------------------------------
    const pngBuf = createTinyPngBuffer(600, 600);
    const boundary = '----AboramezTestBoundary' + Date.now();
    const headPart = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="image"; filename="washer.png"\r\n` +
      `Content-Type: image/png\r\n\r\n`,
      'utf8'
    );
    const tailPart = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const multiBody = Buffer.concat([headPart, pngBuf, tailPart]);

    const uploadRes = await httpRequest(
      port,
      'POST',
      '/api/upload',
      multiBody,
      {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': multiBody.length,
        'x-device-id': deviceA,
        'x-session-token': adminToken
      }
    );
    assert.strictEqual(uploadRes.status, 200);
    assert.strictEqual(uploadRes.json.success, true);
    assert.strictEqual(uploadRes.json.format, 'webp');
    assert(uploadRes.json.imageUrl.includes('.webp'), 'الصورة الأساسية بصيغة WebP');
    assert(uploadRes.json.thumbUrl.includes('-thumb.webp'), 'الصورة المصغّرة بصيغة -thumb.webp');
    assert(uploadRes.json.thumbSizeBytes <= uploadRes.json.sizeBytes, 'حجم المصغّرة أصغر أو مساوٍ للأساسية');

    const storeDataRes = await httpRequest(port, 'GET', '/api/public/store-data');
    assert.strictEqual(storeDataRes.status, 200);
    const storeProd = storeDataRes.json.products.find(p => p.id === 'prod-1');
    assert(storeProd && storeProd.thumb.includes('-thumb.webp'), 'واجهة المتجر تتسلم رابط thumb المصغّر');
    console.log('✅ [4] الصور المحسّنة: تحويل تلقائي إلى WebP + توليد Thumbnail وربطه بالمتجر');

    // ------------------------------------------------------------------
    // [5] لوحة مراقبة حالة المزامنة ShamelSyncPro (/api/admin/sync-monitor)
    // ------------------------------------------------------------------
    await dataStore.syncBatchProducts([{ code: 'LG-100', name: 'غسالة LG أوتوماتيك', price: 1790, stock: 5 }]);
    mockSb._db.customers = null; // تعمد خطأ على customers
    const badCustSync = await dataStore.syncBatchCustomers([{ shamelCode: 'C-ERR', name: 'عميل خطأ', balance: 100 }]);
    assert.strictEqual(badCustSync.success, false);
    mockSb._db.customers = [];

    const monitorRes = await httpRequest(port, 'GET', '/api/admin/sync-monitor', null, { 'x-device-id': deviceA, 'x-session-token': adminToken });
    assert.strictEqual(monitorRes.status, 200);
    const prodCh = monitorRes.json.channels.find(c => c.key === 'products');
    const custCh = monitorRes.json.channels.find(c => c.key === 'customers');
    assert.strictEqual(prodCh.status, 'ok');
    assert.strictEqual(custCh.status, 'error');
    assert(custCh.lastError, 'يرصد سبب فشل آخر محاولة دون اعتبار المزامنة ناجحة');
    console.log('✅ [5] لوحة مراقبة ShamelSyncPro: تعرض حالة المزامنة الناجحة والفاشلة بدقة');

    // ------------------------------------------------------------------
    // [6] كشف حساب الموردين التفصيلي (Supplier Statement + Standalone HTML)
    // ------------------------------------------------------------------
    const suppStmtUnauth = await httpRequest(port, 'GET', '/api/suppliers/S0000010/statement');
    assert.strictEqual(suppStmtUnauth.status, 401, 'يجب منع الوصول غير المصرح لكشف حساب المورد');
    const suppStmtRes = await httpRequest(port, 'GET', '/api/suppliers/S0000010/statement', null, { 'x-device-id': deviceA, 'x-session-token': adminToken });
    assert.strictEqual(suppStmtRes.status, 200);
    const stmt = suppStmtRes.json.statement;
    assert.strictEqual(stmt.isSupplier, true);
    assert.strictEqual(stmt.summary.totalInvoiced, 1000, 'إجمالي فواتير المشتريات للمورد = 1000');
    assert.strictEqual(stmt.summary.totalPaid, 400, 'إجمالي سندات الصرف للمورد = 400');
    assert.strictEqual(stmt.movements[0].balanceAfter, 600, 'الرصيد التراكمي للمورد = 600 بعد السداد');

    const suppHtml = renderStatementPreviewHtml(stmt, { companyName: 'معرض أبو رامز', currency: 'شيكل' }, { headers: {}, get: () => '' });
    assert(suppHtml.includes('كشف حساب مورد تفصيلي'));
    assert(suppHtml.includes('الشركة / المورد:'));
    assert(suppHtml.includes('مستحق للمورد (بذمتنا): 600'));
    console.log('✅ [6] كشف حساب الموردين التفصيلي: دقة الحسابات والتراكمي والعرض المستقل');

    console.log('\n🎉 نجحت جميع اختبارات الميزات الأمنية والتشغيلية (6/6 مجموعات) بنسبة 100%!');
  } finally {
    server.close();
    if (fs.existsSync(uploadsDir)) {
      for (const f of fs.readdirSync(uploadsDir)) {
        if (!beforeUploads.has(f)) {
          try { fs.unlinkSync(path.join(uploadsDir, f)); } catch (_) {}
        }
      }
    }
  }
}

runTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('❌ فشل الاختبار:', err);
    process.exit(1);
  });
