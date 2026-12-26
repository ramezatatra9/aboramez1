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

  if (p === '24h' || p === 'last24h') {
    const endDateObj = new Date(now.getTime());
    const startDateObj = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return {
      period: '24h',
      startMs: startDateObj.getTime(),
      endMs: endDateObj.getTime(),
      effectiveStartDate: toYmd(startDateObj),
      effectiveEndDate: toYmd(endDateObj)
    };
  } else if (p === 'today') {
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

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const ARABIC_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function getInvoiceRemainingDebt(inv) {
  const amount = getInvoiceAmount(inv);
  const method = String(inv?.paymentMethod || 'cash').toLowerCase();
  const isInstallment = method === 'installments' || method === 'credit';
  if (isInstallment) {
    const down = inv?.installmentDetails?.downPayment !== undefined
      ? (parseFloat(inv.installmentDetails.downPayment) || 0)
      : (parseFloat(inv?.cashAmount) || 0);
    const rem = inv?.installmentDetails?.remainingAmount !== undefined
      ? (parseFloat(inv.installmentDetails.remainingAmount) || 0)
      : Math.max(0, amount - down);
    return { isDebt: true, total: amount, down, remaining: Math.max(0, rem) };
  }
  const explicitRem = inv?.installmentDetails?.remainingAmount !== undefined
    ? (parseFloat(inv.installmentDetails.remainingAmount) || 0)
    : (parseFloat(inv?.remainingAmount ?? inv?.debtAmount) || 0);
  if (explicitRem > 0) {
    return { isDebt: true, total: amount, down: Math.max(0, amount - explicitRem), remaining: explicitRem };
  }
  return { isDebt: false, total: 0, down: 0, remaining: 0 };
}

function summarizeWindow(invoices, receipts, range) {
  let salesTotal = 0;
  let salesCount = 0;
  let salesCost = 0;
  let salesProfit = 0;
  let cashSales = 0;
  let cashCount = 0;
  let installmentsTotal = 0;
  let installmentsCount = 0;
  let installmentsDown = 0;
  let installmentsRemaining = 0;
  let checkSales = 0;
  let checkCount = 0;
  let salesReturnsTotal = 0;
  let salesReturnsCount = 0;
  let purchasesTotal = 0;
  let purchasesCount = 0;
  let debtInvoicesCount = 0;
  let debtTotalSales = 0;
  let debtDownPayments = 0;
  let debtRemaining = 0;

  (invoices || []).forEach(inv => {
    if (!inv || isQuotationInvoice(inv)) return;
    if (!isInRange(inv.createdAt, range)) return;
    const amt = getInvoiceAmount(inv);
    if (isPurchaseInvoice(inv)) {
      purchasesTotal += amt;
      purchasesCount++;
      return;
    }
    if (isPurchaseReturnInvoice(inv)) return;
    if (isSalesReturnInvoice(inv)) {
      salesReturnsTotal += amt;
      salesReturnsCount++;
      return;
    }
    const cost = getInvoiceCost(inv);
    const profit = getInvoiceProfit(inv);
    salesCount++;
    salesTotal += amt;
    salesCost += cost;
    salesProfit += profit;

    const method = String(inv.paymentMethod || 'cash').toLowerCase();
    const isInstallment = method === 'installments' || method === 'credit';
    const isCheckOrMixed = !isInstallment && (method === 'check' || method === 'mixed' || (Number(inv.checkAmount) || 0) > 0);
    const debtInfo = getInvoiceRemainingDebt(inv);
    if (debtInfo.isDebt) {
      debtInvoicesCount++;
      debtTotalSales += debtInfo.total;
      debtDownPayments += debtInfo.down;
      debtRemaining += debtInfo.remaining;
    }

    if (isInstallment) {
      installmentsCount++;
      installmentsTotal += amt;
      installmentsDown += debtInfo.down;
      installmentsRemaining += debtInfo.remaining;
    } else if (isCheckOrMixed) {
      checkCount++;
      checkSales += amt;
    } else {
      cashCount++;
      cashSales += amt;
    }
  });

  let receivedVouchersTotal = 0;
  let receivedVouchersCount = 0;
  let customerCollectedTotal = 0;
  let customerCollectedCount = 0;
  let paymentVouchersTotal = 0;
  let paymentVouchersCount = 0;

  (receipts || []).forEach(r => {
    if (!r || !isInRange(r.createdAt, range)) return;
    const amt = parseFloat(r.amount) || 0;
    const isPayment = r.voucherType === 'payment' || r.typeCode === 'P';
    const isSupp = Boolean(r.isSupplier || r.accountType === 'supplier');
    if (isPayment) {
      paymentVouchersTotal += amt;
      paymentVouchersCount++;
    } else {
      receivedVouchersTotal += amt;
      receivedVouchersCount++;
      if (!isSupp) {
        customerCollectedTotal += amt;
        customerCollectedCount++;
      }
    }
  });

  return {
    salesTotal,
    salesCount,
    salesCost,
    salesProfit,
    cashSales,
    cashCount,
    installmentsTotal,
    installmentsCount,
    installmentsDown,
    installmentsRemaining,
    checkSales,
    checkCount,
    salesReturnsTotal,
    salesReturnsCount,
    purchasesTotal,
    purchasesCount,
    receivedVouchersTotal,
    receivedVouchersCount,
    customerCollectedTotal,
    customerCollectedCount,
    paymentVouchersTotal,
    paymentVouchersCount,
    netCashFlow: receivedVouchersTotal - paymentVouchersTotal,
    debt: {
      invoicesCount: debtInvoicesCount,
      totalCreditSales: debtTotalSales,
      downPayments: debtDownPayments,
      remainingDebt: debtRemaining,
      collectedReceipts: customerCollectedTotal,
      collectedCount: customerCollectedCount,
      netDebtChange: debtRemaining - customerCollectedTotal
    }
  };
}

function buildChartSeries(invoices = [], receipts = [], nowDate = new Date()) {
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const nowMs = now.getTime();
  const msHour = 60 * 60 * 1000;

  // 1. Last 24h grouped into 6 buckets of 4 hours
  const start24h = nowMs - 24 * msHour;
  const hourly24h = [];
  for (let i = 0; i < 6; i++) {
    const bStart = start24h + i * 4 * msHour;
    const bEnd = i === 5 ? nowMs : start24h + (i + 1) * 4 * msHour - 1;
    const dEnd = new Date(bEnd);
    const label = `${String(dEnd.getHours()).padStart(2, '0')}:00`;
    hourly24h.push({ startMs: bStart, endMs: bEnd, label, sales: 0, profit: 0, receipts: 0, debts: 0 });
  }

  // 2. Last 7 calendar days
  const trend7d = [];
  const dayMap = new Map();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const ymd = toYmd(d);
    const entry = {
      date: ymd,
      label: ARABIC_WEEKDAYS[d.getDay()],
      shortDate: `${d.getDate()}/${d.getMonth() + 1}`,
      sales: 0,
      profit: 0,
      receipts: 0,
      purchases: 0,
      debts: 0
    };
    trend7d.push(entry);
    dayMap.set(ymd, entry);
  }

  // 3. Last 6 calendar months
  const trend6m = [];
  const monthMap = new Map();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const entry = {
      monthKey: key,
      label: ARABIC_MONTHS[d.getMonth()],
      sales: 0,
      profit: 0,
      receipts: 0,
      purchases: 0,
      debts: 0
    };
    trend6m.push(entry);
    monthMap.set(key, entry);
  }

  (invoices || []).forEach(inv => {
    if (!inv || isQuotationInvoice(inv) || isPurchaseReturnInvoice(inv) || isSalesReturnInvoice(inv)) return;
    const ts = parseTimestamp(inv.createdAt);
    if (Number.isNaN(ts)) return;
    const d = new Date(ts);
    const ymd = toYmd(d);
    const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const amt = getInvoiceAmount(inv);
    const isPurch = isPurchaseInvoice(inv);
    const profit = isPurch ? 0 : getInvoiceProfit(inv);
    const debtRem = isPurch ? 0 : getInvoiceRemainingDebt(inv).remaining;

    const dEntry = dayMap.get(ymd);
    if (dEntry) {
      if (isPurch) dEntry.purchases += amt;
      else {
        dEntry.sales += amt;
        dEntry.profit += profit;
        dEntry.debts += debtRem;
      }
    }
    const mEntry = monthMap.get(mKey);
    if (mEntry) {
      if (isPurch) mEntry.purchases += amt;
      else {
        mEntry.sales += amt;
        mEntry.profit += profit;
        mEntry.debts += debtRem;
      }
    }
    if (!isPurch && ts >= start24h && ts <= nowMs) {
      const idx = Math.min(5, Math.max(0, Math.floor((ts - start24h) / (4 * msHour))));
      hourly24h[idx].sales += amt;
      hourly24h[idx].profit += profit;
      hourly24h[idx].debts += debtRem;
    }
  });

  (receipts || []).forEach(r => {
    if (!r) return;
    const isPayment = r.voucherType === 'payment' || r.typeCode === 'P';
    if (isPayment) return;
    const ts = parseTimestamp(r.createdAt);
    if (Number.isNaN(ts)) return;
    const amt = parseFloat(r.amount) || 0;
    const d = new Date(ts);
    const ymd = toYmd(d);
    const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const dEntry = dayMap.get(ymd);
    if (dEntry) dEntry.receipts += amt;
    const mEntry = monthMap.get(mKey);
    if (mEntry) mEntry.receipts += amt;
    if (ts >= start24h && ts <= nowMs) {
      const idx = Math.min(5, Math.max(0, Math.floor((ts - start24h) / (4 * msHour))));
      hourly24h[idx].receipts += amt;
    }
  });

  return {
    hourly24h: hourly24h.map(({ label, sales, profit, receipts, debts }) => ({ label, sales, profit, receipts, debts })),
    trend7d,
    trend6m
  };
}

function computeDashboardStats({
  invoices = [],
  products = [],
  receipts = [],
  suppliers = [],
  customers = [],
  pendingOrdersCount = 0,
  period = 'all',
  startDate = null,
  endDate = null,
  now = new Date()
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const range = resolvePeriodRange(period, startDate, endDate, nowDate);

  // 1. تقييم المخزون ورأس المال الحالي + صحة المخزون
  let totalInventoryCapital = 0;
  let totalStockUnits = 0;
  let totalInventoryRetail = 0;
  let inStockCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  (products || []).forEach(p => {
    const stock = Math.max(0, parseInt(p.stock, 10) || 0);
    const cost = Math.max(0, parseFloat(p.costPrice) || 0);
    const sell = Math.max(0, parseFloat(p.sellPrice) || 0);

    totalInventoryCapital += cost * stock;
    totalStockUnits += stock;
    totalInventoryRetail += sell * stock;
    if (stock <= 0) outOfStockCount++;
    else if (stock <= 2) lowStockCount++;
    else inStockCount++;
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
  const checkSalesPercentage = totalSales > 0 ? Number(((checkSalesTotal / totalSales) * 100).toFixed(1)) : 0;
  const avgInvoiceValue = salesInvoicesCount > 0 ? Math.round(totalSales / salesInvoicesCount) : 0;

  // 5. ملخص آخر 24 ساعة المتدحرج (ليس فقط اليوم التقويمي) + نوافذ الديون (24 ساعة / أسبوع / شهر / سنة / الكل)
  const range24h = resolvePeriodRange('24h', null, null, nowDate);
  const rangeWeek = resolvePeriodRange('week', null, null, nowDate);
  const rangeMonth = resolvePeriodRange('month', null, null, nowDate);
  const rangeYear = resolvePeriodRange('year', null, null, nowDate);
  const rangeAll = resolvePeriodRange('all', null, null, nowDate);

  const last24h = summarizeWindow(invoices, receipts, range24h);
  const winWeek = summarizeWindow(invoices, receipts, rangeWeek);
  const winMonth = summarizeWindow(invoices, receipts, rangeMonth);
  const winYear = summarizeWindow(invoices, receipts, rangeYear);
  const winAll = summarizeWindow(invoices, receipts, rangeAll);
  const winSelected = summarizeWindow(invoices, receipts, range);

  // 6. الديون المستحقة حالياً للزبائن والالتزامات تجاه الموردين
  let totalCustomerDebt = 0;
  let debtorsCount = 0;
  let totalCustomerCredit = 0;
  const debtorsList = [];

  (customers || []).forEach(c => {
    if (!c || c.isSupplier || c.accountType === 'supplier') return;
    const rawBal = c.shamelBalance !== undefined ? parseFloat(c.shamelBalance) : parseFloat(c.balance ?? c.debt);
    const bal = Number.isFinite(rawBal) ? rawBal : 0;
    if (bal > 0) {
      totalCustomerDebt += bal;
      debtorsCount++;
      debtorsList.push({
        id: c.id || c.shamelCode || c.systemNumber || c.name,
        name: c.name || 'زبون غير محدد',
        code: c.shamelCode || c.systemNumber || '',
        balance: bal
      });
    } else if (bal < 0) {
      totalCustomerCredit += Math.abs(bal);
    }
  });

  const topDebtors = debtorsList
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 6);

  let totalSupplierDebt = 0;
  let creditorsCount = 0;
  (suppliers || []).forEach(s => {
    if (!s) return;
    const rawBal = s.shamelBalance !== undefined ? parseFloat(s.shamelBalance) : parseFloat(s.balance);
    const bal = Number.isFinite(rawBal) ? rawBal : 0;
    if (bal < 0) {
      totalSupplierDebt += Math.abs(bal);
      creditorsCount++;
    }
  });

  const debtsOverview = {
    totalCustomerDebt,
    debtorsCount,
    totalCustomerCredit,
    totalSupplierDebt,
    creditorsCount,
    netDebtPosition: totalCustomerDebt - totalSupplierDebt,
    topDebtors,
    periodDebt: winSelected.debt,
    windows: {
      last24h: last24h.debt,
      week: winWeek.debt,
      month: winMonth.debt,
      year: winYear.debt,
      all: winAll.debt
    }
  };

  const stockHealth = {
    inStockCount,
    lowStockCount,
    outOfStockCount,
    totalProducts: (products || []).length
  };

  const charts = buildChartSeries(invoices, receipts, nowDate);

  return {
    // عدد الفواتير والمنتجات
    totalInvoicesCount: salesInvoicesCount,
    salesInvoicesCount,
    allInvoicesCount: (invoices || []).length,
    periodAllInvoicesCount: filteredInvoices.length,
    quotationsCount,
    totalProductsCount: (products || []).length,
    avgInvoiceValue,
    pendingOrdersCount: Number(pendingOrdersCount) || 0,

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
    checkSalesPercentage,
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

    // إحصائيات رأس مال المخزون الحالي وصحة المخزون
    totalInventoryCapital,
    totalStockUnits,
    totalInventoryRetail,
    expectedInventoryProfit,
    stockHealth,

    // ملخص آخر 24 ساعة المتدحرج + الديون الشاملة + السلاسل الزمنية للرسوم البيانية
    last24h,
    debtsOverview,
    charts,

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
