const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const { computeDashboardStats } = require('../dashboardStats');

console.log('====================================================');
console.log('🧪 اختبار إحصائيات المبيعات النقدية والأقساط والموردين والسندات');
console.log('====================================================\n');

const fixedNow = new Date('2026-12-01T15:00:00');

const sampleProducts = [
  { id: 'p1', name: 'ثلاجة', stock: 5, costPrice: 1000, sellPrice: 1400 },
  { id: 'p2', name: 'غسالة', stock: 2, costPrice: 800, sellPrice: 1100 }
];

const sampleSuppliers = [
  { id: 's1', shamelCode: 'S100', name: 'شركة النور للتوريد', shamelBalance: -4500 },
  { id: 's2', shamelCode: 'S200', name: 'مؤسسة الفجر', shamelBalance: -1200 }
];

const sampleInvoices = [
  // 1. مبيعات كاش محلية (اليوم)
  {
    id: 'inv-1',
    invoiceType: 'sales',
    paymentMethod: 'cash',
    createdAt: '2026-12-01T10:00:00.000Z',
    summary: { totalAmount: 1400, totalCost: 1000, totalProfit: 400 }
  },
  // 2. مبيعات كاش من الشامل (نفس الشهر)
  {
    id: 'inv-2',
    invoiceType: 'sales',
    typeCode: 'I',
    paymentMethod: 'cash',
    createdAt: '2026-12-01T11:00:00.000Z',
    totalAmount: 1100,
    summary: { totalAmount: 1100, totalCost: 800, totalProfit: 300 }
  },
  // 3. مبيعات أقساط (نفس الشهر)
  {
    id: 'inv-3',
    invoiceType: 'sales',
    paymentMethod: 'installments',
    createdAt: '2026-12-01T12:00:00.000Z',
    summary: { totalAmount: 3000, totalCost: 2200, totalProfit: 800 },
    installmentDetails: { downPayment: 1000, remainingAmount: 2000 }
  },
  // 4. مبيعات شيك (الشهر الماضي - لا تدخل في شهر ديسمبر)
  {
    id: 'inv-4',
    invoiceType: 'sales',
    paymentMethod: 'check',
    checkAmount: 500,
    createdAt: '2026-11-15T12:00:00.000Z',
    summary: { totalAmount: 500, totalCost: 350, totalProfit: 150 }
  },
  // 5. عرض سعر (يجب استبعاده من المبيعات تماماً)
  {
    id: 'inv-q1',
    invoiceType: 'quotation',
    isQuotation: true,
    paymentMethod: 'cash',
    createdAt: '2026-12-01T12:30:00.000Z',
    summary: { totalAmount: 9999, totalCost: 5000, totalProfit: 4999 }
  },
  // 6. فاتورة مشتريات من المورد الأول (شامل)
  {
    id: 'inv-p1',
    invoiceType: 'purchase',
    typeCode: 'H',
    paymentMethod: 'cash',
    partyCode: 'S100',
    supplierName: 'شركة النور للتوريد',
    createdAt: '2026-12-01T09:00:00.000Z',
    summary: { totalAmount: 5000, totalCost: 5000, totalProfit: 0 }
  },
  // 7. فاتورة مشتريات ثانية من المورد الأول (محلية)
  {
    id: 'inv-p2',
    invoiceType: 'purchase',
    paymentMethod: 'cash',
    supplierId: 's1',
    customerName: 'شركة النور للتوريد',
    createdAt: '2026-11-20T09:00:00.000Z',
    summary: { totalAmount: 2000, totalCost: 2000, totalProfit: 0 }
  },
  // 8. فاتورة مشتريات من المورد الثاني
  {
    id: 'inv-p3',
    invoiceType: 'purchase',
    typeCode: 'H',
    partyCode: 'S200',
    partyName: 'مؤسسة الفجر',
    createdAt: '2026-12-01T08:00:00.000Z',
    summary: { totalAmount: 3500, totalCost: 3500, totalProfit: 0 }
  },
  // 9. مردودات مشتريات من المورد الأول
  {
    id: 'inv-pr1',
    invoiceType: 'purchase_return',
    typeCode: 'M',
    partyCode: 'S100',
    partyName: 'شركة النور للتوريد',
    createdAt: '2026-12-01T13:00:00.000Z',
    summary: { totalAmount: 500, totalCost: 500, totalProfit: 0 }
  }
];

const sampleReceipts = [
  { id: 'r1', voucherType: 'receipt', typeCode: 'R', amount: 1500, paymentMethod: 'cash', createdAt: '2026-12-01T10:30:00.000Z' },
  { id: 'r2', voucherType: 'receipt', typeCode: 'R', amount: 750, paymentMethod: 'check', createdAt: '2026-12-01T11:30:00.000Z' },
  { id: 'r3', voucherType: 'receipt', typeCode: 'R', amount: 400, paymentMethod: 'transfer', createdAt: '2026-11-10T11:30:00.000Z' },
  { id: 'p1', voucherType: 'payment', typeCode: 'P', amount: 1200, paymentMethod: 'cash', createdAt: '2026-12-01T14:00:00.000Z' }
];

// 1. فحص حساب كل الأوقات
const allStats = computeDashboardStats({
  invoices: sampleInvoices,
  products: sampleProducts,
  receipts: sampleReceipts,
  suppliers: sampleSuppliers,
  period: 'all',
  now: fixedNow
});

assert.strictEqual(allStats.totalSales, 6000, 'إجمالي المبيعات لا يخلط المشتريات أو عروض الأسعار');
assert.strictEqual(allStats.salesInvoicesCount, 4, 'عدد فواتير المبيعات الفعلية');
assert.strictEqual(allStats.cashSales, 2500, 'مجموع فواتير الدفع الكاش لوحدها');
assert.strictEqual(allStats.cashInvoicesCount, 2, 'عدد فواتير الدفع الكاش لوحدها');
assert.strictEqual(allStats.cashSalesProfit, 700, 'أرباح المبيعات النقدية');
assert.strictEqual(allStats.installmentsTotal, 3000, 'إجمالي مبيعات الأقساط');
assert.strictEqual(allStats.installmentsCount, 1, 'عدد فواتير الأقساط');
assert.strictEqual(allStats.installmentsDownPayments, 1000, 'الدفوعات الأولى للأقساط');
assert.strictEqual(allStats.installmentsRemaining, 2000, 'الأقساط المتبقية للتحصيل');
assert.strictEqual(allStats.checkSalesTotal, 500, 'مبيعات الشيكات مفصولة عن الكاش');
assert.strictEqual(allStats.checkInvoicesCount, 1, 'عدد فواتير الشيكات');

assert.strictEqual(allStats.totalPurchases, 10500, 'إجمالي المشتريات الصحيح');
assert.strictEqual(allStats.purchaseInvoicesCount, 3, 'عدد فواتير المشتريات');
assert.strictEqual(allStats.purchaseReturnsTotal, 500, 'إجمالي مردودات المشتريات');
assert.strictEqual(allStats.netPurchases, 10000, 'صافي المشتريات');
assert.strictEqual(allStats.activeSuppliersCount, 2, 'عدد الموردين');
assert.strictEqual(allStats.purchasesBySupplier[0].supplierName, 'شركة النور للتوريد', 'المورد الأول مرتب حسب الأعلى');
assert.strictEqual(allStats.purchasesBySupplier[0].totalPurchases, 7000, 'مجموع مشتريات المورد الأول');
assert.strictEqual(allStats.purchasesBySupplier[0].invoicesCount, 2, 'عدد فواتير المورد الأول');
assert.strictEqual(allStats.purchasesBySupplier[0].netPurchases, 6500, 'صافي مشتريات المورد الأول بعد المردودات');
assert.strictEqual(allStats.purchasesBySupplier[1].supplierName, 'مؤسسة الفجر', 'المورد الثاني');
assert.strictEqual(allStats.purchasesBySupplier[1].totalPurchases, 3500, 'مجموع مشتريات المورد الثاني');

assert.strictEqual(allStats.receivedVouchersTotal, 2650, 'إجمالي مبلغ السندات المقبوضة');
assert.strictEqual(allStats.receivedVouchersCount, 3, 'عدد السندات المقبوضة');
assert.strictEqual(allStats.receivedCashTotal, 1500, 'مقبوضات كاش');
assert.strictEqual(allStats.receivedCheckTotal, 750, 'مقبوضات شيك');
assert.strictEqual(allStats.receivedTransferTotal, 400, 'مقبوضات تحويل بنكي');
assert.strictEqual(allStats.paymentVouchersTotal, 1200, 'إجمالي سندات الصرف');
assert.strictEqual(allStats.paymentVouchersCount, 1, 'عدد سندات الصرف');
assert.strictEqual(allStats.netVouchersCashFlow, 1450, 'صافي حركة السندات');

console.log('✅ [PASS] حسابات كل الأوقات دقيقة ومفصولة تماماً');

// 2. فحص فلترة الشهر الحالي (ديسمبر 2026)
const monthStats = computeDashboardStats({
  invoices: sampleInvoices,
  products: sampleProducts,
  receipts: sampleReceipts,
  suppliers: sampleSuppliers,
  period: 'month',
  now: fixedNow
});

assert.strictEqual(monthStats.totalSales, 5500, 'مبيعات الشهر تستبعد فواتير الشهر السابق');
assert.strictEqual(monthStats.cashSales, 2500, 'مبيعات الكاش للشهر');
assert.strictEqual(monthStats.installmentsTotal, 3000, 'مبيعات الأقساط للشهر');
assert.strictEqual(monthStats.totalPurchases, 8500, 'مشتريات الشهر');
assert.strictEqual(monthStats.receivedVouchersTotal, 2250, 'السندات المقبوضة للشهر');
assert.strictEqual(monthStats.receivedVouchersCount, 2, 'عدد السندات المقبوضة للشهر');
assert.strictEqual(monthStats.startDate, '2026-12-01', 'تاريخ بداية الفترة المرجع');
assert.strictEqual(monthStats.endDate, '2026-12-01', 'تاريخ نهاية الفترة المرجع');
console.log('✅ [PASS] فلترة الفترة الزمنية تطبق بدقة على المبيعات والمشتريات والسندات');

// 3. فحص واجهة HTML و JS و CSS
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');

const requiredHtmlIds = [
  'kpiCashOnlyTotal',
  'kpiReceivedVouchersTotal',
  'kpiInstallmentsSalesTotal',
  'kpiTotalPurchases',
  'dashCashSales',
  'dashInstallmentsTotal',
  'dashReceivedVouchersTotal',
  'dashSuppliersTableBody',
  'dashSupplierSearchInput',
  'receiptsFilterFrom',
  'receiptsFilterTo',
  'data-filter="sales_cash"'
];

for (const token of requiredHtmlIds) {
  assert(html.includes(token), `index.html يحتوي على ${token}`);
}

const requiredJsFns = [
  'function navigateFromDashboard(',
  'function navigateToSupplierPurchases(',
  'function renderDashboardSuppliersTable(',
  'function clearReceiptsDateFilter(',
  'function isSalesInvoiceRecord(',
  "f === 'sales_cash'"
];

for (const fn of requiredJsFns) {
  assert(js.includes(fn), `app.js يحتوي على ${fn}`);
}

assert(css.includes('.dash-breakdown-box') && css.includes('.dash-suppliers-summary-strip'), 'style.css يحتوي على تنسيقات لوحة الإحصائيات الجديدة');
console.log('✅ [PASS] جميع عناصر الواجهة والربط البرمجي موجودة ومتسقة');

// 4. فحص نقطة النهاية الحية /api/dashboard
async function testLiveEndpoint() {
  process.env.PORT = '5097';
  require('../server.js');
  await new Promise(r => setTimeout(r, 1200));

  const res = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: 5097,
      path: '/api/dashboard?period=all',
      method: 'GET'
    }, (r) => {
      let body = '';
      r.on('data', c => body += c);
      r.on('end', () => resolve({ status: r.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });

  assert.strictEqual(res.status, 200, '/api/dashboard يرجع حالة 200');
  const payload = JSON.parse(res.body);
  assert.strictEqual(payload.success, true, '/api/dashboard يرجع success: true');
  assert(payload.stats && Array.isArray(payload.stats.purchasesBySupplier), '/api/dashboard يرجع مصفوفة purchasesBySupplier');
  assert('receivedVouchersTotal' in payload.stats, '/api/dashboard يرجع receivedVouchersTotal');
  assert('cashInvoicesCount' in payload.stats, '/api/dashboard يرجع cashInvoicesCount');
  console.log('✅ [PASS] نقطة النهاية /api/dashboard تعمل وتعيد البنية الجديدة بنجاح');
  process.exit(0);
}

testLiveEndpoint().catch(err => {
  console.error('❌ فشل اختبار الخادم:', err);
  process.exit(1);
});
