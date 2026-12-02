/**
 * dashboardStats.js
 * حساب إحصائيات لوحة التحكم والأرباح والمبيعات النقدية والأقساط والمشتريات حسب المورد والسندات المقبوضة.
 */

function toYmd(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseTimestamp(dateVal) {
  if (!dateVal) return NaN;
  if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal.trim())) {
    return new Date(`${dateVal.trim()}T12:00:00`).getTime();
  }
  return new Date(dateVal).getTime();
}

function resolvePeriodRange(period = 'all', startDate = null, endDate = null, nowDate = new Date()) {
  const p = String(period || 'all').toLowerCase();
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  let effectiveStartDate = null;
  let effectiveEndDate = null;

  if (p === 'today') {
    const todayStr = toYmd(now);
    effectiveStartDate = todayStr;
    effectiveEndDate = todayStr;
  } else if (p === 'week') {
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
    effectiveStartDate = toYmd(weekStart);
    effectiveEndDate = toYmd(now);
  } else if (p === 'month') {
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    effectiveStartDate = toYmd(monthStart);
    effectiveEndDate = toYmd(now);
  } else if (p === 'year') {
    const yearStart = new Date(now.getFullYear(), 0, 1);
    effectiveStartDate = toYmd(yearStart);
    effectiveEndDate = toYmd(now);
  } else if (p === 'custom') {
    effectiveStartDate = startDate ? String(startDate).trim() : null;
    effectiveEndDate = endDate ? String(endDate).trim() : null;
  }

  let startMs = -Infinity;
  let endMs = Infinity;

  if (effectiveStartDate) {
    const parsed = new Date(`${effectiveStartDate}T00:00:00`).getTime();
    if (!Number.isNaN(parsed)) startMs = parsed;
  }
  if (effectiveEndDate) {
    const parsed = new Date(`${effectiveEndDate}T23:59:59.999`).getTime();
    if (!Number.isNaN(parsed)) endMs = parsed;
  }

  return {
    period: p,
    startMs,
    endMs,
    effectiveStartDate,
    effectiveEndDate
  };
}

function isInRange(dateVal, range) {
  if (range.period === 'all' || (range.startMs === -Infinity && range.endMs === Infinity)) {
    return true;
  }
  const t = parseTimestamp(dateVal);
  if (Number.isNaN(t)) return false;
  return t >= range.startMs && t <= range.endMs;
}

function isQuotationInvoice(inv) {
  return Boolean(inv?.isQuotation) || inv?.invoiceType === 'quotation';
}

function isPurchaseInvoice(inv) {
  return !isQuotationInvoice(inv) && (inv?.invoiceType === 'purchase' || inv?.typeCode === 'H');
}

function isSalesReturnInvoice(inv) {
  return !isQuotationInvoice(inv) && (inv?.invoiceType === 'sales_return' || inv?.typeCode === 'S');
}

function isPurchaseReturnInvoice(inv) {
  return !isQuotationInvoice(inv) && (inv?.invoiceType === 'purchase_return' || inv?.typeCode === 'M');
}

function isSalesInvoice(inv) {
  return !isQuotationInvoice(inv) &&
    !isPurchaseInvoice(inv) &&
    !isSalesReturnInvoice(inv) &&
    !isPurchaseReturnInvoice(inv);
}

function getInvoiceAmount(inv) {
  return Number(inv?.summary?.totalAmount ?? inv?.totalAmount) || 0;
}

function getInvoiceCost(inv) {
  return Number(inv?.summary?.totalCost ?? inv?.totalCost) || 0;
}

function getInvoiceProfit(inv) {
  if (inv?.summary?.totalProfit !== undefined && inv?.summary?.totalProfit !== null) {
    return Number(inv.summary.totalProfit) || 0;
  }
  return getInvoiceAmount(inv) - getInvoiceCost(inv);
}

function buildSupplierLookup(suppliers = []) {
  const byId = new Map();
  const byCode = new Map();
  const byName = new Map();

  suppliers.forEach(s => {
    if (!s) return;
    if (s.id) byId.set(String(s.id).trim().toUpperCase(), s);
    if (s.shamelCode) byCode.set(String(s.shamelCode).trim().toUpperCase(), s);
    if (s.systemNumber) byCode.set(String(s.systemNumber).trim().toUpperCase(), s);
    if (s.name) byName.set(String(s.name).trim().toLowerCase(), s);
  });

  return { byId, byCode, byName };
}

function matchSupplierForInvoice(inv, lookup) {
  const idCandidates = [inv.supplierId, inv.customerId];
  for (const cand of idCandidates) {
    if (cand) {
      const hit = lookup.byId.get(String(cand).trim().toUpperCase());
      if (hit) return hit;
    }
  }

  const codeCandidates = [inv.supplierShamelCode, inv.partyCode, inv.customerSystemNumber];
  for (const cand of codeCandidates) {
    if (cand) {
      const hit = lookup.byCode.get(String(cand).trim().toUpperCase());
      if (hit) return hit;
    }
  }

  const nameCandidates = [inv.supplierName, inv.partyName, inv.customerName];
  for (const cand of nameCandidates) {
    if (cand) {
      const hit = lookup.byName.get(String(cand).trim().toLowerCase());
      if (hit) return hit;
    }
  }

  return null;
}

function computeDashboardStats({
  invoices = [],
  products = [],
  receipts = [],
  suppliers = [],
  period = 'all',
  startDate = null,
  endDate = null,
  now = new Date()
} = {}) {
  const range = resolvePeriodRange(period, startDate, endDate, now);

  // 1. تقييم المخزون ورأس المال الحالي
  let totalInventoryCapital = 0;
  let totalStockUnits = 0;
  let totalInventoryRetail = 0;

  (products || []).forEach(p => {
    const stock = Math.max(0, parseInt(p.stock, 10) || 0);
    const cost = Math.max(0, parseFloat(p.costPrice) || 0);
    const sell = Math.max(0, parseFloat(p.sellPrice) || 0);

    totalInventoryCapital += cost * stock;
    totalStockUnits += stock;
    totalInventoryRetail += sell * stock;
  });

  const expectedInventoryProfit = Math.max(0, totalInventoryRetail - totalInventoryCapital);

  // 2. فلترة الفواتير والسندات حسب الفترة الزمنية
  const filteredInvoices = (invoices || []).filter(inv => isInRange(inv.createdAt, range));
  const filteredReceipts = (receipts || []).filter(r => isInRange(r.createdAt, range));

  // 3. إحصائيات المبيعات (فواتير البيع الفعلية فقط بدون المشتريات أو عروض الأسعار)
  let totalSales = 0;
  let totalCost = 0;
  let totalProfit = 0;
  let salesInvoicesCount = 0;

  // المبيعات النقدية (فواتير الدفع الكاش لوحدها)
  let cashSales = 0;
  let cashInvoicesCount = 0;
  let cashSalesCost = 0;
  let cashSalesProfit = 0;

  // مبيعات الأقساط والذمم
  let installmentsTotal = 0;
  let installmentsCount = 0;
  let installmentsDownPayments = 0;
  let installmentsRemaining = 0;
  let installmentsProfit = 0;

  // مبيعات الشيكات والمختلطة (إن وجدت)
  let checkSalesTotal = 0;
  let checkInvoicesCount = 0;

  // مردودات المبيعات
  let salesReturnsTotal = 0;
  let salesReturnsCount = 0;

  // المشتريات ومردوداتها وتوزيعها حسب المورد
  let totalPurchases = 0;
  let purchaseInvoicesCount = 0;
  let purchaseReturnsTotal = 0;
  let purchaseReturnsCount = 0;
  let quotationsCount = 0;

  const supplierLookup = buildSupplierLookup(suppliers);
  const supplierAggMap = new Map();

  function getOrCreateSupplierEntry(inv) {
    const matched = matchSupplierForInvoice(inv, supplierLookup);
    const rawName = String(inv.supplierName || inv.partyName || inv.customerName || 'مورد غير محدد').trim() || 'مورد غير محدد';
    const rawCode = String(inv.supplierShamelCode || inv.partyCode || inv.customerSystemNumber || '').trim();

    let key;
    if (matched) {
      key = `supp:${matched.id}`;
    } else if (rawCode) {
      key = `code:${rawCode.toUpperCase()}`;
    } else {
      key = `name:${rawName.toLowerCase()}`;
    }

    if (!supplierAggMap.has(key)) {
      const bal = matched
        ? (matched.shamelBalance !== undefined ? (parseFloat(matched.shamelBalance) || 0) : (parseFloat(matched.balance) || 0))
        : null;
      supplierAggMap.set(key, {
        supplierId: matched ? matched.id : null,
        supplierName: matched ? matched.name : rawName,
        supplierCode: matched ? (matched.shamelCode || matched.systemNumber || rawCode) : rawCode,
        currentBalance: bal,
        invoicesCount: 0,
        totalPurchases: 0,
        returnsCount: 0,
        returnsTotal: 0,
        netPurchases: 0,
        lastPurchaseDate: null
      });
    }
    return supplierAggMap.get(key);
  }

  filteredInvoices.forEach(inv => {
    if (isQuotationInvoice(inv)) {
      quotationsCount++;
      return;
    }

    const amount = getInvoiceAmount(inv);

    if (isPurchaseInvoice(inv)) {
      totalPurchases += amount;
      purchaseInvoicesCount++;

      const entry = getOrCreateSupplierEntry(inv);
      entry.invoicesCount++;
      entry.totalPurchases += amount;
      if (inv.createdAt) {
        const invTs = parseTimestamp(inv.createdAt);
        const curTs = entry.lastPurchaseDate ? parseTimestamp(entry.lastPurchaseDate) : -Infinity;
        if (!Number.isNaN(invTs) && invTs >= curTs) {
          entry.lastPurchaseDate = inv.createdAt;
        }
      }
      return;
    }

    if (isPurchaseReturnInvoice(inv)) {
      purchaseReturnsTotal += amount;
      purchaseReturnsCount++;
      const entry = getOrCreateSupplierEntry(inv);
      entry.returnsCount++;
      entry.returnsTotal += amount;
      return;
    }

    if (isSalesReturnInvoice(inv)) {
      salesReturnsTotal += amount;
      salesReturnsCount++;
      return;
    }

    // فاتورة مبيعات فعلية
    const cost = getInvoiceCost(inv);
    const profit = getInvoiceProfit(inv);

    salesInvoicesCount++;
    totalSales += amount;
    totalCost += cost;
    totalProfit += profit;

    const method = String(inv.paymentMethod || 'cash').toLowerCase();
    const isInstallment = method === 'installments' || method === 'credit';
    const isCheckOrMixed = !isInstallment && (method === 'check' || method === 'mixed' || (Number(inv.checkAmount) || 0) > 0);

    if (isInstallment) {
      installmentsCount++;
      installmentsTotal += amount;
      installmentsProfit += profit;
      const down = inv.installmentDetails?.downPayment !== undefined
        ? (parseFloat(inv.installmentDetails.downPayment) || 0)
        : (parseFloat(inv.cashAmount) || 0);
      const rem = inv.installmentDetails?.remainingAmount !== undefined
        ? (parseFloat(inv.installmentDetails.remainingAmount) || 0)
        : Math.max(0, amount - down);
      installmentsDownPayments += down;
      installmentsRemaining += rem;
    } else if (isCheckOrMixed) {
      checkInvoicesCount++;
      checkSalesTotal += amount;
    } else {
      // فواتير الدفع الكاش لوحدها
      cashInvoicesCount++;
      cashSales += amount;
      cashSalesCost += cost;
      cashSalesProfit += profit;
    }
  });

  const purchasesBySupplier = Array.from(supplierAggMap.values())
    .map(entry => ({
      ...entry,
      netPurchases: Math.max(0, entry.totalPurchases - entry.returnsTotal),
      sharePercentage: totalPurchases > 0 ? Number(((entry.totalPurchases / totalPurchases) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => (b.totalPurchases - a.totalPurchases) || (b.invoicesCount - a.invoicesCount));

  // 4. إحصائيات السندات المقبوضة وسندات الصرف في الفترة المحددة
  let receivedVouchersTotal = 0;
  let receivedVouchersCount = 0;
  let receivedCashTotal = 0;
  let receivedCheckTotal = 0;
  let receivedTransferTotal = 0;
  let receivedMixedTotal = 0;

  let paymentVouchersTotal = 0;
  let paymentVouchersCount = 0;

  filteredReceipts.forEach(r => {
    const amt = parseFloat(r.amount) || 0;
    const isPayment = r.voucherType === 'payment' || r.typeCode === 'P';

    if (isPayment) {
      paymentVouchersTotal += amt;
      paymentVouchersCount++;
    } else {
      receivedVouchersTotal += amt;
      receivedVouchersCount++;
      const m = String(r.paymentMethod || 'cash').toLowerCase();
      if (m === 'check') receivedCheckTotal += amt;
      else if (m === 'transfer') receivedTransferTotal += amt;
      else if (m === 'mixed') receivedMixedTotal += amt;
      else receivedCashTotal += amt;
    }
  });

  const netVouchersCashFlow = receivedVouchersTotal - paymentVouchersTotal;
  const cashSalesPercentage = totalSales > 0 ? Number(((cashSales / totalSales) * 100).toFixed(1)) : 0;
  const installmentsPercentage = totalSales > 0 ? Number(((installmentsTotal / totalSales) * 100).toFixed(1)) : 0;

  return {
    // عدد الفواتير والمنتجات
    totalInvoicesCount: salesInvoicesCount,
    salesInvoicesCount,
    allInvoicesCount: (invoices || []).length,
    periodAllInvoicesCount: filteredInvoices.length,
    quotationsCount,
    totalProductsCount: (products || []).length,

    // إجمالي المبيعات والأرباح
    totalSales,
    totalCost,
    totalProfit,
    profitMarginPercentage: totalSales > 0 ? ((totalProfit / totalSales) * 100).toFixed(1) : 0,

    // المبيعات النقدية (فواتير الدفع الكاش لوحدها)
    cashSales,
    cashInvoicesCount,
    cashSalesCost,
    cashSalesProfit,
    cashSalesPercentage,

    // مبيعات الأقساط
    installmentsTotal,
    installmentsCount,
    installmentsDownPayments,
    installmentsRemaining,
    installmentsProfit,
    installmentsPercentage,

    // مبيعات الشيكات / المختلطة ومردودات المبيعات
    checkSalesTotal,
    checkInvoicesCount,
    salesReturnsTotal,
    salesReturnsCount,

    // المشتريات والموردون
    totalPurchases,
    purchaseInvoicesCount,
    purchaseReturnsTotal,
    purchaseReturnsCount,
    netPurchases: Math.max(0, totalPurchases - purchaseReturnsTotal),
    activeSuppliersCount: purchasesBySupplier.length,
    purchasesBySupplier,

    // السندات المقبوضة وسندات الصرف
    receivedVouchersTotal,
    receivedVouchersCount,
    receivedCashTotal,
    receivedCheckTotal,
    receivedTransferTotal,
    receivedMixedTotal,
    paymentVouchersTotal,
    paymentVouchersCount,
    netVouchersCashFlow,

    // إحصائيات رأس مال المخزون الحالي
    totalInventoryCapital,
    totalStockUnits,
    totalInventoryRetail,
    expectedInventoryProfit,

    // معلومات الفترة الزمنية الفعلية (لتوحيد الفلترة عند التوجه للتفاصيل)
    period: range.period,
    startDate: range.effectiveStartDate,
    endDate: range.effectiveEndDate
  };
}

module.exports = {
  computeDashboardStats,
  resolvePeriodRange,
  isSalesInvoice,
  isPurchaseInvoice,
  isSalesReturnInvoice,
  isPurchaseReturnInvoice,
  isQuotationInvoice
};
