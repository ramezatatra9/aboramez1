// ====================================================================
// اختبارات سلامة البيانات والمزامنة الشاملة (Data Integrity & Sync Suite)
// معزولة بالكامل عبر محاكاة عميل Supabase دون أي اتصال أو تعديل على الإنتاج
// ====================================================================

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const REPO_ROOT = path.join(__dirname, '..');
const BACKUPS_DIR = path.join(REPO_ROOT, 'backups');

function snapshotBackupFiles() {
  try {
    return new Set(fs.existsSync(BACKUPS_DIR) ? fs.readdirSync(BACKUPS_DIR) : []);
  } catch (_) {
    return new Set();
  }
}

function cleanupNewBackupFiles(beforeSet) {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) return;
    for (const f of fs.readdirSync(BACKUPS_DIR)) {
      if (!beforeSet.has(f)) {
        try { fs.unlinkSync(path.join(BACKUPS_DIR, f)); } catch (_) {}
      }
    }
  } catch (_) {}
}

function createStatefulMockSupabase(initialDb = {}) {
  const db = {
    settings: [
      { id: 'general', data: { companyName: 'معرض اختبار', currency: 'شيكل', pinLockEnabled: false } },
      { id: 'store_config', data: { storeSettings: {}, categories: [], brands: [], offers: [] } },
      { id: 'orders', data: [] }
    ],
    products: [
      {
        id: 'prod-init-1',
        code: 'INIT-001',
        name: 'غسالة أساس',
        category: 'غسالات',
        subcategory: 'غسالات',
        costPrice: 1000,
        sellPrice: 1300,
        stock: 10,
        unit: 'قطعة',
        image: 'img.jpg',
        images: ['img.jpg'],
        description: 'غسالة أساس',
        barcode: '6290001',
        isSuspended: false,
        brand: 'LG',
        brandAr: 'ال جي',
        createdAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    customers: [
      {
        id: 'cust-init-1',
        systemNumber: 'C0001',
        shamelCode: 'C0001',
        name: 'زبون أساس',
        phone: '0599111111',
        mobile: '0599111111',
        balance: 200,
        shamelBalance: 200,
        createdAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    suppliers: [
      {
        id: 'supp-init-1',
        shamelCode: 'S0001',
        name: 'مورد أساس',
        phone: '0599222222',
        mobile: '0599222222',
        balance: 500,
        shamelBalance: 500,
        createdAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    invoices: [],
    receipts: [],
    warranties: [],
    ...initialDb
  };

  const fault = {
    mode: null, // 'error' | 'reject' | 'partial_upsert' | 'fail_meta' | 'fail_delete'
    targetTable: null,
    errorMessage: 'Simulated Supabase failure',
    upsertCallCountByTable: {},
    failOnUpsertCall: 2,
    delayMs: 15
  };

  const log = [];

  function resetFault() {
    fault.mode = null;
    fault.targetTable = null;
    fault.errorMessage = 'Simulated Supabase failure';
    fault.upsertCallCountByTable = {};
    fault.failOnUpsertCall = 2;
    fault.delayMs = 15;
  }

  function checkUniqueViolation(table, row) {
    const existingIdx = db[table].findIndex(r => String(r.id) === String(row.id));
    if (table === 'products' && row.code) {
      const conflict = db.products.find(r => String(r.code).toUpperCase() === String(row.code).toUpperCase() && String(r.id) !== String(row.id));
      if (conflict) return 'duplicate key value violates unique constraint "products_code_key"';
    }
    if (table === 'customers' && row.systemNumber) {
      const conflict = db.customers.find(r => String(r.systemNumber || '').toUpperCase() === String(row.systemNumber).toUpperCase() && String(r.id) !== String(row.id));
      if (conflict) return 'duplicate key value violates unique constraint "customers_systemNumber_key"';
    }
    if (table === 'suppliers' && row.shamelCode) {
      const conflict = db.suppliers.find(r => String(r.shamelCode || '').toUpperCase() === String(row.shamelCode).toUpperCase() && String(r.id) !== String(row.id));
      if (conflict) return 'duplicate key value violates unique constraint "suppliers_shamelCode_key"';
    }
    return existingIdx >= 0 ? null : null;
  }

  function applyUpsert(table, payload) {
    const rows = Array.isArray(payload) ? payload : [payload];
    for (const r of rows) {
      const uniqErr = checkUniqueViolation(table, r);
      if (uniqErr) return { error: { message: uniqErr } };
    }
    for (const r of rows) {
      const idx = db[table].findIndex(existing => String(existing.id) === String(r.id));
      const cloned = JSON.parse(JSON.stringify(r));
      if (idx !== -1) db[table][idx] = cloned;
      else db[table].push(cloned);
    }
    return { error: null };
  }

  function makeBuilder(table) {
    const state = {
      table,
      op: 'select',
      cols: '*',
      filters: [],
      rangeFrom: null,
      rangeTo: null,
      single: false,
      countMode: null,
      payload: null
    };

    const builder = {
      select(cols, opts) {
        if (state.op !== 'delete' && state.op !== 'upsert') state.op = 'select';
        state.cols = cols || '*';
        if (opts && opts.count) state.countMode = opts.count;
        return builder;
      },
      upsert(payload) {
        state.op = 'upsert';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push(r => String(r[col]) === String(val));
        return builder;
      },
      neq(col, val) {
        state.filters.push(r => String(r[col]) !== String(val));
        return builder;
      },
      in(col, vals) {
        const set = new Set((vals || []).map(v => String(v).toUpperCase()));
        state.filters.push(r => set.has(String(r[col] || '').toUpperCase()));
        return builder;
      },
      gt(col, val) {
        state.filters.push(r => Number(r[col]) > Number(val));
        return builder;
      },
      gte(col, val) {
        state.filters.push(r => String(r[col] || '') >= String(val));
        return builder;
      },
      lte(col, val) {
        state.filters.push(r => String(r[col] || '') <= String(val));
        return builder;
      },
      or() { return builder; },
      order() { return builder; },
      range(from, to) { state.rangeFrom = from; state.rangeTo = to; return builder; },
      limit(n) { state.rangeFrom = 0; state.rangeTo = n - 1; return builder; },
      maybeSingle() { state.single = true; return builder; },
      then(resolve, reject) {
        return new Promise(r => setTimeout(r, fault.delayMs)).then(() => {
          log.push({ table: state.table, op: state.op, ts: Date.now() });

          const tableMatches = !fault.targetTable || fault.targetTable === state.table;

          if (state.op === 'upsert') {
            fault.upsertCallCountByTable[state.table] = (fault.upsertCallCountByTable[state.table] || 0) + 1;
            const callNum = fault.upsertCallCountByTable[state.table];

            if (fault.mode === 'reject' && tableMatches) {
              return reject(new Error(fault.errorMessage || 'ECONNRESET connection lost'));
            }
            if (fault.mode === 'error' && tableMatches) {
              return resolve({ data: null, error: { message: fault.errorMessage } });
            }
            if (fault.mode === 'partial_upsert' && tableMatches && callNum === fault.failOnUpsertCall) {
              return resolve({ data: null, error: { message: fault.errorMessage || 'Chunk 2 write failed' } });
            }
            if (fault.mode === 'fail_meta' && state.table === 'settings') {
              const rows = Array.isArray(state.payload) ? state.payload : [state.payload];
              if (rows.some(r => String(r.id || '').startsWith('sync_'))) {
                return resolve({ data: null, error: { message: fault.errorMessage || 'Metadata upsert failed' } });
              }
            }
            const res = applyUpsert(state.table, state.payload);
            if (res.error) return resolve({ data: null, error: res.error });
            return resolve({ data: state.payload, error: null });
          }

          if (state.op === 'delete') {
            if (fault.mode === 'fail_delete' && tableMatches) {
              return resolve({ data: null, error: { message: fault.errorMessage || 'Delete failed' } });
            }
            const rows = db[state.table] || [];
            const kept = [];
            const deleted = [];
            for (const row of rows) {
              const matched = state.filters.length > 0 && state.filters.every(f => f(row));
              if (matched) deleted.push(row);
              else kept.push(row);
            }
            db[state.table] = kept;
            return resolve({ data: deleted, error: null });
          }

          let rows = [...(db[state.table] || [])];
          for (const f of state.filters) rows = rows.filter(f);
          const total = rows.length;
          if (state.rangeFrom !== null && state.rangeTo !== null) {
            rows = rows.slice(state.rangeFrom, state.rangeTo + 1);
          }
          if (state.single) return resolve({ data: rows[0] || null, error: null });
          return resolve({ data: rows, error: null, count: state.countMode ? total : undefined });
        }).catch(reject);
      }
    };
    return builder;
  }

  return {
    from: (table) => makeBuilder(table),
    _db: db,
    _fault: fault,
    _log: log,
    _resetFault: resetFault
  };
}

async function runTests() {
  const backupSnapshot = snapshotBackupFiles();
  const prevVercel = process.env.VERCEL;
  // محاكاة بيئة Render صراحةً (بدون VERCEL=1)
  delete process.env.VERCEL;

  console.log('====================================================================');
  console.log('🧪 اختبارات سلامة البيانات والمزامنة الشاملة (معزولة تماماً عن الإنتاج)');
  console.log('====================================================================\n');

  try {
    // 1. فحص الكود المصدري لعدم وجود عمليات كتابة غير منتظرة
    const dsSrc = fs.readFileSync(path.join(REPO_ROOT, 'dataStore.js'), 'utf8');
    const srvSrc = fs.readFileSync(path.join(REPO_ROOT, 'server.js'), 'utf8');
    assert(!dsSrc.includes('safeBg('), 'ممنوع وجود safeBg في dataStore.js');
    assert(!dsSrc.includes('Promise.resolve().then(persistInvoices)'), 'ممنوع كتابة الفواتير في الخلفية بدون await');
    assert(!dsSrc.includes('Promise.resolve().then(persistVouchers)'), 'ممنوع كتابة السندات في الخلفية بدون await');
    assert(!srvSrc.match(/[^t]\s+dataStore\.restoreBackup\(/), 'يجب استخدام await مع dataStore.restoreBackup');
    assert(!srvSrc.match(/const result\s*=\s*dataStore\.approveOrder\(/), 'يجب استخدام await مع dataStore.approveOrder');
    assert(!srvSrc.match(/const result\s*=\s*dataStore\.importCustomersBulk\(/), 'يجب استخدام await مع dataStore.importCustomersBulk');
    console.log('✅ [1] التحقق الثابت: صفر عمليات safeBg وصفر عمليات كتابة سحابية غير منتظرة بـ await');

    // حقن عميل Supabase المحاكى
    const scPath = require.resolve('../supabaseClient');
    const mockSb = createStatefulMockSupabase();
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

    delete require.cache[require.resolve('../dataStore')];
    const dataStore = require('../dataStore');
    await dataStore.initFromSupabase();

    // تعقب استدعاءات إشعار المتاجر
    let notifyCount = 0;
    dataStore.notifyStoreServers = async () => {
      notifyCount++;
      return [];
    };

    // ------------------------------------------------------------------
    // [2] اختبار نجاح Supabase لجميع أنواع المزامنة (بوضع Render بدون VERCEL)
    // ------------------------------------------------------------------
    notifyCount = 0;
    const pOk = await dataStore.syncBatchProducts([
      { code: 'PRD-NEW-1', name: 'ثلاجة سامسونج', sellPrice: 2400, costPrice: 1900, stock: 7 }
    ]);
    assert.strictEqual(pOk.success, true);
    assert.strictEqual(pOk.persisted, true);
    assert.strictEqual(mockSb._db.products.length, 2, 'تم حفظ الصنف فعلياً في جدول products');
    assert(mockSb._db.settings.some(s => s.id === 'sync_meta'), 'تم حفظ sync_meta بعد نجاح الأصناف');
    assert.strictEqual(notifyCount, 1, 'تم إشعار المتجر مرة واحدة بعد نجاح حفظ الأصناف');

    notifyCount = 0;
    const cOk = await dataStore.syncBatchCustomers([
      { shamelCode: 'C0099', name: 'خالد النجاح', phone: '0599555555', balance: 450 }
    ]);
    assert.strictEqual(cOk.success, true);
    assert.strictEqual(cOk.persisted, true);
    assert.strictEqual(mockSb._db.customers.length, 2, 'تم حفظ الزبون فعلياً في جدول customers');
    assert(mockSb._db.settings.some(s => s.id === 'sync_customers_meta'), 'تم حفظ sync_customers_meta');
    assert.strictEqual(notifyCount, 1, 'تم إشعار المتجر بعد نجاح حفظ الزبائن');

    notifyCount = 0;
    const sOk = await dataStore.syncBatchSuppliers([
      { shamelCode: 'S0099', name: 'شركة المورد التجريبي', balance: 1200 }
    ]);
    assert.strictEqual(sOk.success, true);
    assert.strictEqual(sOk.persisted, true);
    assert.strictEqual(mockSb._db.suppliers.length, 2, 'تم حفظ المورد فعلياً في جدول suppliers');
    assert(mockSb._db.settings.some(s => s.id === 'sync_suppliers_meta'), 'تم حفظ sync_suppliers_meta');
    assert.strictEqual(notifyCount, 1);

    notifyCount = 0;
    const invOk = await dataStore.syncBatchInvoices([
      {
        shamelId: 77001,
        invoiceNumber: 'I-77001',
        typeCode: 'I',
        partyCode: 'C0099',
        partyName: 'خالد النجاح',
        totalAmount: 1000,
        cashAmount: 1000,
        items: [{ code: 'PRD-NEW-1', productName: 'ثلاجة سامسونج', quantity: 1, unitPrice: 1000, costPrice: 800 }]
      }
    ]);
    assert.strictEqual(invOk.success, true);
    assert.strictEqual(invOk.persisted, true);
    assert.strictEqual(mockSb._db.invoices.length, 1, 'تم await لحفظ الفواتير في Render وحُفظت فعلياً قبل الرد');
    assert(mockSb._db.settings.some(s => s.id === 'sync_invoices_meta'), 'تم حفظ sync_invoices_meta');
    assert.strictEqual(notifyCount, 1);

    notifyCount = 0;
    const vchOk = await dataStore.syncBatchVouchers([
      {
        shamelId: 88001,
        voucherNumber: 'R-88001',
        typeCode: 'R',
        partyCode: 'C0099',
        partyName: 'خالد النجاح',
        amount: 250,
        cashAmount: 250
      }
    ]);
    assert.strictEqual(vchOk.success, true);
    assert.strictEqual(vchOk.persisted, true);
    assert.strictEqual(mockSb._db.receipts.length, 1, 'تم await لحفظ السندات في Render وحُفظت فعلياً قبل الرد');
    assert(mockSb._db.settings.some(s => s.id === 'sync_vouchers_meta'), 'تم حفظ sync_vouchers_meta');
    assert.strictEqual(notifyCount, 1);
    console.log('✅ [2] نجاح Supabase: جميع دفعات المزامنة (أصناف، زبائن، موردين، فواتير، سندات) تُحفظ مع await قبل إرجاع success:true/persisted:true');

    // ------------------------------------------------------------------
    // [3] اختبار فشل Supabase (رفض كتابة الجدول أو الميتاداتا أو غياب العميل)
    // ------------------------------------------------------------------
    const prevProdCount = dataStore.getProducts().length;
    const prevCustCount = dataStore.getCustomers().length;
    const prevSuppCount = dataStore.getSuppliers().length;
    const prevInvCount = dataStore.getInvoices().length;
    const prevVchCount = dataStore.getReceipts().length;
    const prevProdMeta = dataStore.getLastSyncMeta().lastSyncAt;
    const prevCustMeta = dataStore.getLastCustomersSyncMeta().lastSyncAt;
    const prevSuppMeta = dataStore.getLastSuppliersSyncMeta().lastSyncAt;
    const prevInvMeta = dataStore.getLastInvoicesSyncMeta().lastSyncAt;
    const prevVchMeta = dataStore.getLastVouchersSyncMeta().lastSyncAt;

    mockSb._fault.mode = 'error';
    mockSb._fault.errorMessage = 'permission denied for table';
    notifyCount = 0;

    const pFail = await dataStore.syncBatchProducts([{ code: 'FAIL-P1', name: 'صنف فاشل', sellPrice: 100, stock: 5 }]);
    assert.strictEqual(pFail.success, false);
    assert.strictEqual(pFail.persisted, false);
    assert(pFail.error && pFail.error.includes('permission denied'));
    assert.strictEqual(dataStore.getProducts().length, prevProdCount, 'يجب عدم تلويث كاش الأصناف عند الفشل');
    assert.strictEqual(dataStore.getLastSyncMeta().lastSyncAt, prevProdMeta, 'يجب عدم تحديث sync_meta عند الفشل');

    const cFail = await dataStore.syncBatchCustomers([{ shamelCode: 'C-FAIL', name: 'زبون فاشل', balance: 50 }]);
    assert.strictEqual(cFail.success, false);
    assert.strictEqual(cFail.persisted, false);
    assert(cFail.error);
    assert.strictEqual(dataStore.getCustomers().length, prevCustCount);
    assert.strictEqual(dataStore.getLastCustomersSyncMeta().lastSyncAt, prevCustMeta);

    const sFail = await dataStore.syncBatchSuppliers([{ shamelCode: 'S-FAIL', name: 'مورد فاشل', balance: 50 }]);
    assert.strictEqual(sFail.success, false);
    assert.strictEqual(sFail.persisted, false);
    assert(sFail.error);
    assert.strictEqual(dataStore.getSuppliers().length, prevSuppCount);
    assert.strictEqual(dataStore.getLastSuppliersSyncMeta().lastSyncAt, prevSuppMeta);

    const invFail = await dataStore.syncBatchInvoices([{ shamelId: 77999, invoiceNumber: 'I-FAIL', totalAmount: 90 }]);
    assert.strictEqual(invFail.success, false);
    assert.strictEqual(invFail.persisted, false);
    assert(invFail.error);
    assert.strictEqual(dataStore.getInvoices().length, prevInvCount);
    assert.strictEqual(dataStore.getLastInvoicesSyncMeta().lastSyncAt, prevInvMeta);

    const vchFail = await dataStore.syncBatchVouchers([{ shamelId: 88999, voucherNumber: 'R-FAIL', amount: 90 }]);
    assert.strictEqual(vchFail.success, false);
    assert.strictEqual(vchFail.persisted, false);
    assert(vchFail.error);
    assert.strictEqual(dataStore.getReceipts().length, prevVchCount);
    assert.strictEqual(dataStore.getLastVouchersSyncMeta().lastSyncAt, prevVchMeta);
    assert.strictEqual(notifyCount, 0, 'ممنوع إشعار المتاجر عند فشل الحفظ السحابي');

    // فشل حفظ الميتاداتا بعد الجدول يجب أن يفشل المزامنة أيضاً
    mockSb._resetFault();
    mockSb._fault.mode = 'fail_meta';
    mockSb._fault.errorMessage = 'settings sync_meta write failed';
    notifyCount = 0;
    const metaFailRes = await dataStore.syncBatchCustomers([{ shamelCode: 'C0099', name: 'خالد النجاح', balance: 555 }]);
    assert.strictEqual(metaFailRes.success, false);
    assert.strictEqual(metaFailRes.persisted, false);
    assert(metaFailRes.error.includes('Metadata') || metaFailRes.error.includes('settings'));
    assert.strictEqual(notifyCount, 0);
    assert.strictEqual(dataStore.getCustomers().find(c => c.shamelCode === 'C0099').balance, 450, 'الكاش لم يتغير بعد فشل الميتاداتا');

    // اختبار غياب عميل Supabase تماماً (null client)
    mockSb._resetFault();
    require.cache[scPath].exports.supabase = null;
    notifyCount = 0;
    const noSbRes = await dataStore.syncBatchSuppliers([{ shamelCode: 'S0099', name: 'شركة المورد التجريبي', balance: 2000 }]);
    assert.strictEqual(noSbRes.success, false);
    assert.strictEqual(noSbRes.persisted, false);
    assert.strictEqual(notifyCount, 0);
    require.cache[scPath].exports.supabase = mockSb;
    console.log('✅ [3] فشل Supabase + فشل الميتاداتا + انعدام العميل: إرجاع success:false وpersisted:false بدون إشعار أو تلويث للكاش');

    // ------------------------------------------------------------------
    // [4] انقطاع الاتصال أثناء الحفظ (Network Reject / Interruption)
    // ------------------------------------------------------------------
    mockSb._fault.mode = 'reject';
    mockSb._fault.errorMessage = 'read ECONNRESET network socket disconnected';
    notifyCount = 0;

    const netInvRes = await dataStore.syncBatchInvoices([{ shamelId: 77002, invoiceNumber: 'I-77002', totalAmount: 300 }]);
    assert.strictEqual(netInvRes.success, false);
    assert.strictEqual(netInvRes.persisted, false);
    assert(netInvRes.error.includes('ECONNRESET'));
    assert.strictEqual(notifyCount, 0);
    assert.strictEqual(dataStore.getInvoices().length, prevInvCount);

    const netCustRes = await dataStore.syncBatchCustomers([{ shamelCode: 'C0100', name: 'عميل منقطع', balance: 100 }]);
    assert.strictEqual(netCustRes.success, false);
    assert.strictEqual(netCustRes.persisted, false);
    assert(netCustRes.error.includes('ECONNRESET'));
    assert.strictEqual(notifyCount, 0);

    // اختبار فشل تعديل المخزون والطلبات والنسخة الاحتياطية عند انقطاع الاتصال
    await assert.rejects(
      () => dataStore.updateInventoryBulk([{ id: 'prod-init-1', stock: 99 }], 'جرد'),
      /ECONNRESET|تعذر/
    );
    assert.strictEqual(dataStore.getProductById('prod-init-1').stock, 10, 'المخزون المحلي لم يتلوث عند انقطاع الاتصال');

    await assert.rejects(
      () => dataStore.createOrder({ customer: { name: 'طلب اختبار', phone: '059', address: 'جنين' }, items: [{ id: 'prod-init-1', name: 'غسالة', price: 1300, qty: 1 }] }),
      /ECONNRESET|تعذر/
    );
    assert.strictEqual(dataStore.getOrders().length, 0, 'الطلب لم يُسجل في الكاش بعد فشل Supabase');
    mockSb._resetFault();
    console.log('✅ [4] انقطاع الاتصال أثناء الحفظ: معالجة آمنة بلا سقوط وبلا حفظ وهمي في المزامنة والمخزون والطلبات');

    // ------------------------------------------------------------------
    // [5] إعادة إرسال الدفعة (Idempotency) + استرداد قيد UNIQUE
    // ------------------------------------------------------------------
    // 5a. إعادة إرسال الدفعة الفاشلة سابقاً بعد عودة الاتصال
    const retryInv = await dataStore.syncBatchInvoices([{ shamelId: 77002, invoiceNumber: 'I-77002', totalAmount: 300 }]);
    assert.strictEqual(retryInv.success, true);
    assert.strictEqual(retryInv.persisted, true);
    const invCountBeforeResend = mockSb._db.invoices.length;

    // 5b. إعادة إرسال نفس الدفعات عدة مرات -> صفر تكرار
    await dataStore.syncBatchInvoices([{ shamelId: 77002, invoiceNumber: 'I-77002', totalAmount: 300 }]);
    await dataStore.syncBatchInvoices([{ shamelId: 77002, invoiceNumber: 'I-77002', totalAmount: 300 }]);
    assert.strictEqual(mockSb._db.invoices.length, invCountBeforeResend, 'إعادة إرسال الفاتورة لا ينشئ تكراراً');

    const vchCountBeforeResend = mockSb._db.receipts.length;
    await dataStore.syncBatchVouchers([{ shamelId: 88001, voucherNumber: 'R-88001', typeCode: 'R', partyCode: 'C0099', amount: 250 }]);
    await dataStore.syncBatchVouchers([{ shamelId: 88001, voucherNumber: 'R-88001', typeCode: 'R', partyCode: 'C0099', amount: 250 }]);
    assert.strictEqual(mockSb._db.receipts.length, vchCountBeforeResend, 'إعادة إرسال السند لا ينشئ تكراراً');

    const custCountBeforeResend = mockSb._db.customers.length;
    const resendCust = await dataStore.syncBatchCustomers([
      { shamelCode: 'C0101', name: 'زبون مكرر', balance: 300 },
      { shamelCode: 'C0101', name: 'زبون مكرر', balance: 300 }
    ]);
    assert.strictEqual(resendCust.success, true);
    assert.strictEqual(mockSb._db.customers.length, custCountBeforeResend + 1, 'تكرار نفس الزبون بنفس الدفعة لا يكرر الصف في DB');

    // 5c. استرداد تعارض UNIQUE عندما يحتوي جدول DB على سجل أقدم بـ id قديم (مثلاً cust-legacy-...) بنفس systemNumber
    mockSb._db.customers.push({
      id: 'cust-legacy-999999',
      systemNumber: 'C0777',
      shamelCode: 'C0777',
      name: 'زبون قديم من الشامل',
      balance: 100
    });
    // نُبقي الكاش لا يرى C0777 ونرسل C0777 كجديد -> سيصطدم بالـ unique constraint في DB ثم يوائم الـ id ويكمل دون تكرار
    const recoverCust = await dataStore.syncBatchCustomers([{ shamelCode: 'C0777', name: 'زبون قديم محدث', balance: 220 }]);
    assert.strictEqual(recoverCust.success, true);
    assert.strictEqual(recoverCust.persisted, true);
    assert.strictEqual(mockSb._db.customers.filter(c => c.systemNumber === 'C0777').length, 1, 'مواءمة UNIQUE بدون تكرار السجل');
    assert.strictEqual(mockSb._db.customers.find(c => c.systemNumber === 'C0777').balance, 220);
    console.log('✅ [5] التماثل Idempotency وإعادة الإرسال: صفر تكرار واسترداد آمن لتعارض UNIQUE');

    // ------------------------------------------------------------------
    // [6] فشل جزء من الدفعة (Chunk 1 ينجح و Chunk 2 يفشل) ثم إعادة المحاولة بنجاح
    // ------------------------------------------------------------------
    const dbProdsBeforePartial = mockSb._db.products.length;
    const partialItems = Array.from({ length: 120 }, (_, i) => ({
      code: `PART-P-${String(i + 1).padStart(3, '0')}`,
      name: `صنف جزئي ${i + 1}`,
      sellPrice: 150 + i,
      costPrice: 100,
      stock: 5
    }));
    mockSb._fault.mode = 'partial_upsert';
    mockSb._fault.targetTable = 'products';
    mockSb._fault.failOnUpsertCall = 2; // Chunk 1 (100 items) succeeds, Chunk 2 (20 items) fails
    mockSb._fault.errorMessage = 'Chunk 2 connection timeout';
    notifyCount = 0;

    const partialRes = await dataStore.syncBatchProducts(partialItems);
    assert.strictEqual(partialRes.success, false, 'فشل الجزء الثاني يجب أن يُفشل الدفعة كلها');
    assert.strictEqual(partialRes.persisted, false);
    assert(partialRes.error.includes('Chunk 2'));
    assert.strictEqual(notifyCount, 0, 'ممنوع إشعار المتاجر عند فشل جزئي');
    assert.strictEqual(mockSb._db.products.length, dbProdsBeforePartial + 100);
    assert(!dataStore.getProducts().some(p => p.code.startsWith('PART-P-')), 'الكاش لم يتحدث بالدفعة الفاشلة جزئياً حتى تعيد المحاولة كلها');

    // إعادة المحاولة بعد زوال العطل
    mockSb._resetFault();
    const retryPartial = await dataStore.syncBatchProducts(partialItems);
    assert.strictEqual(retryPartial.success, true);
    assert.strictEqual(retryPartial.persisted, true);
    assert.strictEqual(mockSb._db.products.length, dbProdsBeforePartial + 120, 'إعادة المحاولة استكملت الـ 20 المتبقية بدون أي تكرار للـ 100 الأولى');
    assert.strictEqual(dataStore.getProducts().filter(p => p.code.startsWith('PART-P-')).length, 120);
    console.log('✅ [6] فشل جزء من الدفعة: رُفض النجاح الوهمي ثم نجحت إعادة الإرسال بلا تكرار');

    // ------------------------------------------------------------------
    // [7] نجاح الحفظ مع فشل إشعار المتجر (notifyStoreServers throw & reject)
    // ------------------------------------------------------------------
    dataStore.notifyStoreServers = () => {
      throw new Error('Sync throw from notifyStoreServers');
    };
    const resSyncThrow = await dataStore.syncBatchCustomers([{ shamelCode: 'C0099', name: 'خالد النجاح', balance: 700 }]);
    assert.strictEqual(resSyncThrow.success, true, 'فشل إشعار المتجر المتزامن يجب ألا يُفشل حفظاً مكتملًا في Supabase');
    assert.strictEqual(resSyncThrow.persisted, true);

    dataStore.notifyStoreServers = () => Promise.reject(new Error('Async reject from notifyStoreServers'));
    const resAsyncRej = await dataStore.syncBatchVouchers([{ shamelId: 88002, voucherNumber: 'P-88002', typeCode: 'P', partyCode: 'S0099', amount: 400 }]);
    assert.strictEqual(resAsyncRej.success, true, 'رفض إشعار المتجر غير المتزامن يجب ألا يسبب فشلاً أو unhandledRejection');
    assert.strictEqual(resAsyncRej.persisted, true);

    // إعادة إشعار آمن لبقية الاختبارات
    dataStore.notifyStoreServers = async () => { notifyCount++; return []; };
    console.log('✅ [7] نجاح الحفظ مع فشل إشعار المتجر (throw/reject): الحفظ يبقى success:true وpersisted:true');

    // ------------------------------------------------------------------
    // [8] اختبار مسارات Express HTTP الفعلية على السيرفر (/api/sync/*, /api/admin/orders/:id/approve, /api/backups/restore)
    // ------------------------------------------------------------------
    delete require.cache[require.resolve('../server')];
    const app = require('../server');
    const server = http.createServer(app);
    await new Promise(res => server.listen(0, '127.0.0.1', res));
    const port = server.address().port;

    const apiKey = process.env.SYNC_API_KEY || 'shamel_sync_secret_key_2026';
    const postJson = (p, body, extraHeaders = {}) => new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: p,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-api-key': apiKey,
          ...extraHeaders
        }
      }, res => {
        let txt = '';
        res.on('data', d => txt += d);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(txt) }); }
          catch (e) { resolve({ status: res.statusCode, raw: txt }); }
        });
      });
      req.on('error', reject);
      req.write(payload);
      req.end();
    });

    try {
      // طلب ناجح لـ /api/sync/invoices يجب أن ينتظر الحفظ في DB حتى في وضع Render (بدون VERCEL)
      mockSb._resetFault();
      const invBeforeHttp = mockSb._db.invoices.length;
      const httpInvOk = await postJson('/api/sync/invoices', {
        items: [{ shamelId: 91001, invoiceNumber: 'I-91001', totalAmount: 850 }]
      });
      assert.strictEqual(httpInvOk.status, 200);
      assert.strictEqual(httpInvOk.data.success, true);
      assert.strictEqual(httpInvOk.data.persisted, true);
      assert.strictEqual(mockSb._db.invoices.length, invBeforeHttp + 1, 'لحظة عودة HTTP 200 كانت الفاتورة محفوظة فعلاً في Supabase');

      // طلب فاشل لـ /api/sync/vouchers عند عطل Supabase
      mockSb._fault.mode = 'error';
      mockSb._fault.errorMessage = 'HTTP sync storage error';
      const httpVchFail = await postJson('/api/sync/vouchers', {
        items: [{ shamelId: 92001, voucherNumber: 'R-92001', amount: 300 }]
      });
      assert.strictEqual(httpVchFail.data.success, false);
      assert.strictEqual(httpVchFail.data.persisted, false);
      assert(httpVchFail.data.error.includes('HTTP sync storage error'));

      // إنشاء واعتماد طلب عبر HTTP ثم فحص اعتماد فاشل مع تراجع عن خصم المخزون
      mockSb._resetFault();
      const orderRes = await postJson('/api/public/orders', {
        customer: { name: 'زبون HTTP', phone: '0599000', address: 'نابلس' },
        items: [{ id: 'prod-init-1', name: 'غسالة أساس', price: 1300, qty: 2 }]
      });
      assert.strictEqual(orderRes.status, 200);
      assert.strictEqual(orderRes.data.success, true);
      const oid = orderRes.data.orderId;

      // محاكاة فشل حفظ الطلبات عند الاعتماد مع نجاح تعديل الصنف -> يجب التراجع التلقائي!
      mockSb._fault.mode = 'error';
      mockSb._fault.targetTable = 'settings';
      const appFail = await postJson(`/api/admin/orders/${oid}/approve`, { approvedBy: 'مدير' });
      assert.strictEqual(appFail.status, 400);
      assert.strictEqual(appFail.data.success, false);
      assert.strictEqual(dataStore.getProductById('prod-init-1').stock, 10, 'تراجع عن خصم المخزون بالكاش');
      assert.strictEqual(mockSb._db.products.find(p => p.id === 'prod-init-1').stock, 10, 'تراجع عن خصم المخزون في Supabase');

      // اعتماد ناجح بعد زوال العطل
      mockSb._resetFault();
      const appOk = await postJson(`/api/admin/orders/${oid}/approve`, { approvedBy: 'مدير' });
      assert.strictEqual(appOk.status, 200);
      assert.strictEqual(appOk.data.success, true);
      assert.strictEqual(dataStore.getProductById('prod-init-1').stock, 8);
      assert.strictEqual(mockSb._db.products.find(p => p.id === 'prod-init-1').stock, 8);

      // فحص await على /api/backups/restore عند الفشل
      mockSb._fault.mode = 'error';
      const restFail = await postJson('/api/backups/restore', {
        data: { products: mockSb._db.products, invoices: [], customers: [], receipts: [] }
      });
      assert.strictEqual(restFail.status, 400);
      assert.strictEqual(restFail.data.success, false);
      mockSb._resetFault();

      console.log('✅ [8] اختبارات مسارات Express HTTP (/api/sync/*, orders/approve, backups/restore) نجحت بالكامل');
    } finally {
      server.close();
    }

    console.log('\n🎉 نجحت جميع اختبارات سلامة البيانات والمزامنة (8/8 مجموعات سيناريو شاملة) بنسبة 100%!');
  } finally {
    if (prevVercel !== undefined) process.env.VERCEL = prevVercel;
    else delete process.env.VERCEL;
    cleanupNewBackupFiles(backupSnapshot);
  }
}

runTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('❌ فشل اختبار سلامة البيانات:', err);
    process.exit(1);
  });
