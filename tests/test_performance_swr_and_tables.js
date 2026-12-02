// ====================================================================
// اختبارات تحسينات الأداء (SWR، التوازي، Pagination، إلغاء لقطات settings)
// معزولة بالكامل عبر محاكاة عميل Supabase دون لمس بيانات الإنتاج
// ====================================================================

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const REPO_ROOT = path.join(__dirname, '..');

function createMockSupabase({ delayMs = 40, missingExtCols = false } = {}) {
  const calls = [];
  const upserts = [];

  const mockDb = {
    settings: [
      { id: 'general', data: { companyName: 'معرض اختبار', currency: 'شيكل', pinLockEnabled: false } },
      { id: 'store_config', data: { storeSettings: {}, categories: [], brands: [], offers: [] } },
      { id: 'orders', data: [] }
    ],
    products: Array.from({ length: 25 }, (_, i) => ({
      id: `p-${i + 1}`,
      code: `CODE-${i + 1}`,
      name: `غسالة تجربة ${i + 1}`,
      category: 'غسالات',
      subcategory: 'أوتوماتيك',
      costPrice: 1000,
      sellPrice: 1300,
      stock: 5,
      unit: 'قطعة',
      image: 'img.jpg',
      images: ['img.jpg'],
      description: i === 0 ? 'وصف طويل جداً '.repeat(40) : 'وصف قصير',
      barcode: `62900000000${i}`,
      isSuspended: false,
      brand: 'LG',
      brandAr: 'إل جي',
      createdAt: new Date(Date.now() - i * 60000).toISOString()
    })),
    customers: [
      {
        id: 'c-1',
        systemNumber: 'C0001',
        shamelCode: 'C0001',
        name: 'أحمد الاختبار',
        phone: '0599000001',
        balance: 500,
        shamelBalance: 500,
        lastBalanceDiffDate: '2026-12-01T10:00:00.000Z',
        previousBalance: 300,
        balanceDifference: 200,
        balanceHistory: [{ date: '2026-12-01T10:00:00.000Z', oldBalance: 300, newBalance: 500, difference: 200 }],
        createdAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    suppliers: [
      {
        id: 's-1',
        shamelCode: 'S0001',
        name: 'مورد الاختبار',
        balance: 1200,
        shamelBalance: 1200,
        balanceHistory: [{ date: '2026-12-01T10:00:00.000Z', oldBalance: 0, newBalance: 1200, difference: 1200 }],
        createdAt: '2026-12-01T10:00:00.000Z'
      },
      {
        id: 's-ghost',
        shamelCode: 'S00000003',
        name: 'مورد بضاعة قديمة',
        balance: 0,
        createdAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    invoices: Array.from({ length: 12 }, (_, i) => ({
      id: `INV-${2000 + i}`,
      invoiceNumber: 2000 + i,
      invoiceType: 'sales',
      isQuotation: false,
      createdAt: new Date(Date.now() - i * 3600000).toISOString(),
      employeeName: 'موظف',
      customerName: 'أحمد الاختبار',
      customerId: 'c-1',
      customerSystemNumber: 'C0001',
      items: [{ productId: 'p-1', productName: 'غسالة تجربة 1', quantity: 1, unitPrice: 1300, costPrice: 1000 }],
      summary: { totalAmount: 1300, totalCost: 1000, totalProfit: 300, itemsCount: 1 },
      paymentMethod: 'cash'
    })),
    receipts: Array.from({ length: 12 }, (_, i) => ({
      id: `RCP-${3000 + i}`,
      receiptNumber: 3000 + i,
      createdAt: new Date(Date.now() - i * 3600000).toISOString(),
      employeeName: 'موظف',
      customerName: 'أحمد الاختبار',
      amount: 100 + i,
      description: 'دفعة اختبار '.repeat(35),
      notes: 'ملاحظة',
      paymentMethod: 'cash'
    })),
    warranties: []
  };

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
        state.op = 'select';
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
        const set = new Set((vals || []).map(String));
        state.filters.push(r => set.has(String(r[col])));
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
      or() {
        return builder;
      },
      order() {
        return builder;
      },
      range(from, to) {
        state.rangeFrom = from;
        state.rangeTo = to;
        return builder;
      },
      limit(n) {
        state.rangeFrom = 0;
        state.rangeTo = n - 1;
        return builder;
      },
      maybeSingle() {
        state.single = true;
        return builder;
      },
      then(resolve, reject) {
        return new Promise(res => setTimeout(res, delayMs)).then(() => {
          calls.push({ table: state.table, op: state.op, cols: state.cols });

          if (state.op === 'upsert') {
            if (missingExtCols && Array.isArray(state.payload) && state.payload[0] && ('balanceHistory' in state.payload[0] || 'voucherType' in state.payload[0] || 'shamelNo' in state.payload[0])) {
              return resolve({ data: null, error: { code: 'PGRST204', message: `Could not find column in ${state.table}` } });
            }
            upserts.push({ table: state.table, payload: state.payload });
            return resolve({ data: state.payload, error: null });
          }

          if (state.op === 'delete') {
            return resolve({ data: [], error: null });
          }

          if (missingExtCols && state.cols.includes('balanceHistory')) {
            return resolve({ data: null, error: { code: '42703', message: 'column balanceHistory does not exist' } });
          }

          let rows = [...(mockDb[state.table] || [])];
          for (const f of state.filters) rows = rows.filter(f);
          const total = rows.length;
          if (state.rangeFrom !== null && state.rangeTo !== null) {
            rows = rows.slice(state.rangeFrom, state.rangeTo + 1);
          }
          if (state.single) {
            return resolve({ data: rows[0] || null, error: null });
          }
          return resolve({ data: rows, error: null, count: state.countMode ? total : undefined });
        }).catch(reject);
      }
    };
    return builder;
  }

  return {
    from: (table) => makeBuilder(table),
    _calls: calls,
    _upserts: upserts,
    _db: mockDb
  };
}

async function runTests() {
  console.log('====================================================================');
  console.log('🧪 اختبارات SWR والتوازي والـ Pagination وإلغاء لقطات settings الضخمة');
  console.log('====================================================================\n');

  // 1. فحص الكود المصدري لعدم وجود لقطات settings الضخمة
  const dsSrc = fs.readFileSync(path.join(REPO_ROOT, 'dataStore.js'), 'utf8');
  const srvSrc = fs.readFileSync(path.join(REPO_ROOT, 'server.js'), 'utf8');
  assert(!dsSrc.includes("id: 'products_snapshot'"), 'يجب إلغاء products_snapshot تماماً من dataStore.js');
  assert(!dsSrc.includes("eq('id', 'products_snapshot')"), 'يجب عدم قراءة products_snapshot من settings');
  assert(!dsSrc.includes("id: 'invoices'"), 'يجب عدم حفظ مصفوفة الفواتير في settings');
  assert(!dsSrc.includes("id: 'receipts'"), 'يجب عدم حفظ مصفوفة السندات في settings');
  assert(!dsSrc.includes("id: 'customers'"), 'يجب عدم حفظ مصفوفة الزبائن في settings');
  assert(!dsSrc.includes("id: 'suppliers'"), 'يجب عدم حفظ مصفوفة الموردين في settings');
  assert(!dsSrc.includes('debounceInvoicesSnapshotTimer'), 'يجب إزالة مؤقت لقطة الفواتير الضخمة');
  assert(!srvSrc.includes("id: 'customers'"), 'يجب عدم حفظ لقطة الزبائن في server.js');
  console.log('✅ [1] التحقق الثابت: تم إلغاء كافة صفوف settings الضخمة في dataStore.js و server.js');

  // 2. حقن عميل Supabase الوهمي لاختبار التوازي وSWR والـ Pagination
  const scPath = require.resolve('../supabaseClient');
  const mockSb = createMockSupabase({ delayMs: 60 });
  require.cache[scPath] = {
    id: scPath,
    filename: scPath,
    loaded: true,
    exports: {
      supabase: mockSb,
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_KEY_SOURCE: 'MOCK_SERVICE_ROLE',
      testSupabaseConnection: async () => ({ ok: true, readOk: true, writeOk: true }),
      getSafeKeyMetadata: () => ({ writeCapable: true }),
      refreshSupabaseClient: () => mockSb
    }
  };

  delete require.cache[require.resolve('../dataStore')];
  const dataStore = require('../dataStore');

  // 3. اختبار الإقلاع المتوازي initFromSupabase()
  const t0 = Date.now();
  await dataStore.initFromSupabase();
  const initElapsed = Date.now() - t0;
  // 7 جداول * 60ms = 420ms لو كانت متسلسلة؛ بالتوازي تكون ~70-150ms
  assert(initElapsed < 320, `initFromSupabase يجب أن يعمل بالتوازي (استغرق ${initElapsed}ms)`);
  assert.strictEqual(dataStore.getProducts().length, 25, 'تحميل 25 منتج');
  assert.strictEqual(dataStore.getCustomers().length, 1, 'تحميل الزبائن من جدول customers');
  assert.strictEqual(dataStore.getSuppliers().length, 1, 'تحميل الموردين مع استبعاد S00000003');
  assert.strictEqual(dataStore.getInvoices().length, 12, 'تحميل 12 فاتورة');
  assert.strictEqual(dataStore.getReceipts().length, 12, 'تحميل 12 سند');

  // التحقق من عدم طلب select('*') في الجلب العام
  const starCalls = mockSb._calls.filter(c => c.op === 'select' && c.cols === '*');
  assert.strictEqual(starCalls.length, 0, `لا يجوز استخدام select('*') — وُجد ${starCalls.length}`);
  console.log(`✅ [2] التهيئة المتوازية initFromSupabase اكتملت في ${initElapsed}ms مع أعمدة محددة (0 استعلامات select('*'))`);

  // 4. اختبار refreshFromCloud() المتوازي + دمج الطلبات المتزامنة (Deduplication)
  mockSb._calls.length = 0;
  const r0 = Date.now();
  const [r1, r2] = await Promise.all([dataStore.refreshFromCloud(), dataStore.refreshFromCloud()]);
  const refElapsed = Date.now() - r0;
  assert.strictEqual(r1.success, true);
  assert.strictEqual(r2.success, true);
  assert(refElapsed < 320, `refreshFromCloud يجب أن يعمل بالتوازي (استغرق ${refElapsed}ms)`);
  const settingsSelects = mockSb._calls.filter(c => c.table === 'settings' && c.op === 'select');
  assert.strictEqual(settingsSelects.length, 1, 'يجب دمج refreshFromCloud المتزامن واستخدام استعلام settings واحد');
  console.log(`✅ [3] refreshFromCloud المتوازي والـ Single-Flight Deduplication نجح في ${refElapsed}ms`);

  // 5. اختبار Stale-While-Revalidate (رجوع فوري < 5ms حتى بعد انتهاء TTL)
  dataStore._invalidateCache(); // يجعل كاش المنتجات منتهي الصلاحية
  mockSb._calls.length = 0;
  const swrStart = Date.now();
  const prodsFast = await dataStore.getProductsAsync();
  const swrElapsed = Date.now() - swrStart;
  assert.strictEqual(prodsFast.length, 25);
  assert(swrElapsed < 15, `SWR يجب أن يرجع البيانات فوراً دون انتظار Supabase (استغرق ${swrElapsed}ms)`);
  // انتظر قليلاً حتى ينتهي التحديث بالخلفية
  await new Promise(r => setTimeout(r, 120));
  assert(mockSb._calls.some(c => c.table === 'products' && c.op === 'select'), 'SWR يجب أن يحدّث الكاش بالخلفية');
  console.log(`✅ [4] Stale-While-Revalidate أرجع الكاش في ${swrElapsed}ms وحدّث في الخلفية`);

  // 6. اختبار مزامنة العملاء بالصف الواحد دون لقطات settings
  mockSb._upserts.length = 0;
  await dataStore.syncBatchCustomers([
    { shamelCode: 'C0001', name: 'أحمد الاختبار', balance: 750 }
  ]);
  assert(mockSb._upserts.some(u => u.table === 'customers'), 'syncBatchCustomers يجب أن يحفظ في جدول customers');
  assert(!mockSb._upserts.some(u => u.table === 'settings' && u.payload?.id === 'customers'), 'ممنوع حفظ لقطة customers في settings');
  console.log('✅ [5] syncBatchCustomers يحدّث الصفوف المتغيرة في جدول customers فقط');

  // 7. اختبار Pagination وتقليص الحقول الثقيلة في السيرفر
  process.env.VERCEL = '1';
  delete require.cache[require.resolve('../server')];
  const app = require('../server');
  const server = http.createServer(app);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;

  try {
    const fetchJson = (p) => new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}${p}`, res => {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(body) }); } catch (e) { reject(e); }
        });
      }).on('error', reject);
    });

    const pRes = await fetchJson('/api/products?page=1&limit=10');
    assert.strictEqual(pRes.status, 200);
    assert.strictEqual(pRes.data.products.length, 10, 'Pagination يجب أن يرجع 10 أصناف فقط');
    assert.strictEqual(pRes.data.pagination.total, 25);
    assert.strictEqual(pRes.data.pagination.totalPages, 3);
    const longProd = pRes.data.products.find(p => p.id === 'p-1');
    assert(longProd && longProd.description.length <= 203 && longProd._descTruncated === true, 'يجب تقليص الوصف الطويل في القائمة العامة');

    const fullProdRes = await fetchJson('/api/products/p-1');
    assert.strictEqual(fullProdRes.status, 200);
    assert(fullProdRes.data.product.description.length > 250, '/api/products/:id يرجع الوصف الكامل');

    const invRes = await fetchJson('/api/invoices?page=2&limit=5&light=1');
    assert.strictEqual(invRes.status, 200);
    assert.strictEqual(invRes.data.invoices.length, 5);
    assert.strictEqual(invRes.data.pagination.total, 12);
    assert.strictEqual(invRes.data.invoices[0].items, undefined, 'light=1 يجب أن يستبعد مصفوفة items');
    assert.strictEqual(invRes.data.invoices[0].itemsCount, 1);

    const invDirectRes = await fetchJson('/api/invoices?page=1&limit=4&light=1&direct=1');
    assert.strictEqual(invDirectRes.status, 200);
    assert.strictEqual(invDirectRes.data.invoices.length, 4);
    assert.strictEqual(invDirectRes.data.invoices[0].items, undefined);

    const rcpRes = await fetchJson('/api/receipts?page=1&limit=5');
    assert.strictEqual(rcpRes.status, 200);
    assert.strictEqual(rcpRes.data.receipts.length, 5);
    assert.strictEqual(rcpRes.data.pagination.total, 12);

    const custRes = await fetchJson('/api/customers');
    assert.strictEqual(custRes.status, 200);
    assert.strictEqual(custRes.data.customers[0].balanceHistory, undefined, 'يجب استبعاد balanceHistory الثقيل في /api/customers');
    assert.strictEqual(custRes.data.customers[0].balanceDifference, 250, 'يجب الحفاظ على الحقول الخفيفة لعرض فرق الرصيد');

    console.log('✅ [6] جميع نقاط API (/api/products, /api/invoices, /api/receipts, /api/customers) تدعم Pagination وتقليص الحقول الثقيلة');
  } finally {
    server.close();
  }

  // 8. اختبار التوافق التلقائي مع المخطط الأساسي (Base Schema Fallback) عند عدم تشغيل 002 بعد
  const fallbackSb = createMockSupabase({ delayMs: 5, missingExtCols: true });
  require.cache[scPath].exports.supabase = fallbackSb;
  delete require.cache[require.resolve('../dataStore')];
  const dsFallback = require('../dataStore');
  await dsFallback.initFromSupabase();
  assert.strictEqual(dsFallback.getCustomers().length, 1, 'يجب التراجع التلقائي للأعمدة الأساسية عند نقص أعمدة 002');
  await dsFallback.syncBatchCustomers([{ shamelCode: 'C0001', name: 'أحمد الاختبار', balance: 900 }]);
  assert(fallbackSb._upserts.some(u => u.table === 'customers'), 'يجب نجاح upsert في جدول customers بالمخطط الأساسي');
  console.log('✅ [7] آلية التوافق التلقائي مع المخطط الأساسي (001 Fallback) تعمل بنجاح');

  console.log('\n🎉 نجحت جميع اختبارات الأداء والـ SWR والـ Pagination والجداول المنفصلة بنسبة 100%!');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ فشل الاختبار:', err);
  process.exit(1);
});
