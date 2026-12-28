'use strict';

/**
 * Permission Redactor — طبقة حجب البيانات الحساسة في الخادم (Server-Side Field Redaction)
 * تضمن عدم وصول أي معلومة غير مصرح بها (تكلفة، ربح، هاتف، عنوان، رصيد، قيمة مخزون...)
 * إلى متصفح المستخدم أصلاً، وليس مجرد إخفائها بـ CSS أو JavaScript.
 */

const rbacService = require('./rbacService');

function can(perms, key) {
  return rbacService.hasPermission(perms, key);
}

function canAny(perms, keys) {
  return rbacService.hasAnyPermission(perms, keys);
}

function stripKeys(obj, keys) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = Array.isArray(obj) ? [...obj] : { ...obj };
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(copy, k)) delete copy[k];
  }
  return copy;
}

/**
 * حجب حقول المنتج الحساسة وفق الصلاحيات الفعلية للمستخدم
 */
function redactProduct(product, perms) {
  if (!product || typeof product !== 'object') return product;
  const p = { ...product };
  if (!can(perms, 'products.view_cost')) {
    delete p.costPrice;
    delete p.cost_price;
    delete p.purchasePrice;
    delete p.wholesaleCost;
    delete p.unitCost;
    delete p.profit;
    delete p.margin;
    delete p.profitMargin;
  }
  if (!can(perms, 'products.view_price')) {
    delete p.price;
    delete p.sellPrice;
    delete p.cashPrice;
    delete p.retailPrice;
    delete p.installmentPrice;
    delete p.originalPrice;
    delete p.salePrice;
  }
  if (!canAny(perms, ['products.view_stock', 'inventory.view_quantities'])) {
    delete p.quantity;
    delete p.stock;
    delete p.qty;
    delete p.stockQuantity;
    delete p.availableQuantity;
  }
  return p;
}

/**
 * حجب حقول الربح والتكلفة (وتفاصيل البنود عند المنع) من الفاتورة
 */
function redactInvoice(invoice, perms, { isDetail = false } = {}) {
  if (!invoice || typeof invoice !== 'object') return invoice;
  const inv = { ...invoice };
  const canProfit = canAny(perms, ['invoices.view_profit', 'profits.view']);
  const canDetails = can(perms, 'invoices.view_details');
  const canCustomerPhone = can(perms, 'customers.view_phones');
  const canCustomerAddress = can(perms, 'customers.view_addresses');

  if (!canProfit) {
    delete inv.totalCost;
    delete inv.totalProfit;
    delete inv.netProfit;
    delete inv.profit;
    delete inv.profitMargin;
    delete inv.cost;
    if (inv.summary && typeof inv.summary === 'object') {
      inv.summary = stripKeys(inv.summary, [
        'totalCost', 'totalProfit', 'netProfit', 'profit', 'profitMargin', 'margin', 'cost'
      ]);
    }
    if (Array.isArray(inv.items)) {
      inv.items = inv.items.map(it => stripKeys(it, [
        'costPrice', 'cost_price', 'unitCost', 'totalCost', 'cost', 'profit', 'netProfit', 'margin'
      ]));
    }
  }

  if (!canDetails && !isDetail) {
    delete inv.items;
    delete inv.notes;
    delete inv.installments;
  } else if (!canDetails && isDetail) {
    delete inv.items;
    delete inv.notes;
  }

  if (!canCustomerPhone) {
    delete inv.customerPhone;
    if (inv.customer && typeof inv.customer === 'object') {
      inv.customer = stripKeys(inv.customer, ['phone', 'mobile', 'tel', 'whatsapp']);
    }
  }

  if (!canCustomerAddress) {
    delete inv.customerAddress;
    if (inv.customer && typeof inv.customer === 'object') {
      inv.customer = stripKeys(inv.customer, ['address', 'city', 'location']);
    }
  }

  return inv;
}

/**
 * حجب حقول العميل أو المورد الحساسة (الاسم، الهاتف، العنوان، الأرصدة، السجل)
 */
function redactContact(record, perms, { isSupplier = false } = {}) {
  if (!record || typeof record !== 'object') return record;
  const c = { ...record };
  const prefix = isSupplier ? 'suppliers' : 'customers';

  if (!isSupplier && !can(perms, 'customers.view_names')) {
    c.name = 'عميل محجوب';
  }
  if (!can(perms, `${prefix}.view_phones`)) {
    delete c.phone;
    delete c.mobile;
    delete c.tel;
    delete c.whatsapp;
  }
  if (!isSupplier && !can(perms, 'customers.view_addresses')) {
    delete c.address;
    delete c.city;
    delete c.location;
    delete c.notes;
  }
  if (!can(perms, `${prefix}.view_financial`)) {
    delete c.balance;
    delete c.shamelBalance;
    delete c.previousBalance;
    delete c.balanceDifference;
    delete c.lastBalanceDiffDate;
    delete c.lastBalanceChangeDate;
    delete c.debt;
    delete c.totalDebt;
    delete c.totalPurchases;
    delete c.totalPaid;
    delete c.creditLimit;
    if (isSupplier) delete c.notes;
  }
  if (!isSupplier && !can(perms, 'customers.view_history')) {
    delete c.history;
    delete c.balanceHistory;
    delete c.purchases;
    delete c.invoices;
  }
  return c;
}

function redactReceipt(receipt, perms) {
  if (!receipt || typeof receipt !== 'object') return receipt;
  const r = { ...receipt };
  if (!can(perms, 'receipts.view_details')) {
    delete r.notes;
    delete r.details;
    delete r.description;
  }
  if (!can(perms, 'customers.view_phones')) {
    delete r.customerPhone;
    delete r.phone;
  }
  if (!can(perms, 'checks.view')) {
    delete r.checks;
    delete r.checkImage;
    delete r.checkImages;
  }
  return r;
}

/**
 * حجب المؤشرات والإحصائيات المالية الحساسة من رد /api/dashboard
 */
function redactDashboardStats(stats, perms) {
  if (!stats || typeof stats !== 'object') return stats;
  const s = { ...stats };
  const allowProfit = can(perms, 'profits.view');
  const allowNetProfit = can(perms, 'profits.view_net');
  const allowCosts = can(perms, 'profits.view_costs');
  const allowExpenses = can(perms, 'profits.view_expenses');
  const allowRevenue = can(perms, 'profits.view_revenue');
  const allowInvValue = can(perms, 'inventory.view_value');
  const allowInvQty = can(perms, 'inventory.view_quantities');
  const allowDebts = can(perms, 'customers.view_financial');
  const allowCharts = can(perms, 'profits.view_charts');

  if (!allowProfit) {
    delete s.totalProfit;
    delete s.cashSalesProfit;
    delete s.installmentsProfit;
    delete s.expectedInventoryProfit;
  }
  if (!allowNetProfit) {
    delete s.profitMarginPercentage;
    delete s.expectedInventoryProfit;
  }
  if (!allowCosts) {
    delete s.totalCost;
    delete s.cashSalesCost;
    delete s.totalPurchases;
    delete s.purchaseInvoicesCount;
    delete s.purchaseReturnsTotal;
    delete s.purchaseReturnsCount;
    delete s.netPurchases;
    delete s.purchasesBySupplier;
  }
  if (!allowExpenses) {
    delete s.paymentVouchersTotal;
    delete s.paymentVouchersCount;
    delete s.netVouchersCashFlow;
  }
  if (!allowRevenue) {
    delete s.totalSales;
    delete s.avgInvoiceValue;
    delete s.cashSales;
    delete s.cashSalesPercentage;
    delete s.installmentsTotal;
    delete s.installmentsDownPayments;
    delete s.installmentsRemaining;
    delete s.installmentsPercentage;
    delete s.checkSalesTotal;
    delete s.checkSalesPercentage;
    delete s.salesReturnsTotal;
    delete s.receivedVouchersTotal;
    delete s.receivedCashTotal;
    delete s.receivedCheckTotal;
    delete s.receivedTransferTotal;
    delete s.receivedMixedTotal;
  }
  if (!allowInvValue) {
    delete s.totalInventoryCapital;
    delete s.totalInventoryRetail;
    delete s.expectedInventoryProfit;
  }
  if (!allowInvQty) {
    delete s.totalStockUnits;
    delete s.stockHealth;
  }
  if (!allowDebts) {
    delete s.debtsOverview;
  }
  if (s.last24h && typeof s.last24h === 'object') {
    const l = { ...s.last24h };
    if (!allowProfit) delete l.salesProfit;
    if (!allowCosts) delete l.salesCost;
    if (!allowRevenue) {
      delete l.sales;
      delete l.receipts;
    }
    if (!allowDebts) delete l.debts;
    s.last24h = l;
  }
  if (!allowCharts) {
    delete s.charts;
  } else if (s.charts && typeof s.charts === 'object') {
    const c = { ...s.charts };
    const stripSeries = (arr) => Array.isArray(arr)
      ? arr.map(pt => {
          const item = { ...pt };
          if (!allowProfit) delete item.profit;
          if (!allowRevenue) {
            delete item.sales;
            delete item.receipts;
          }
          if (!allowDebts) delete item.debts;
          return item;
        })
      : arr;
    if (c.daily) c.daily = stripSeries(c.daily);
    if (c.monthly) c.monthly = stripSeries(c.monthly);
    if (c.hourly24h) c.hourly24h = stripSeries(c.hourly24h);
    s.charts = c;
  }

  return s;
}

/**
 * حجب البيانات الحساسة في كشف حساب عميل أو مورد
 */
function redactStatement(statement, perms, { isSupplier = false } = {}) {
  if (!statement || typeof statement !== 'object') return statement;
  const s = { ...statement };
  const finPerm = isSupplier ? 'suppliers.view_financial' : 'customers.view_financial';
  const histPerm = isSupplier ? 'suppliers.view_statement' : 'customers.view_history';
  const allowFin = can(perms, finPerm);
  const allowHist = can(perms, histPerm);
  const allowChecks = can(perms, 'checks.view');

  if (s.customer && typeof s.customer === 'object') {
    s.customer = redactContact(s.customer, perms, { isSupplier: false });
  }
  if (s.supplier && typeof s.supplier === 'object') {
    s.supplier = redactContact(s.supplier, perms, { isSupplier: true });
  }
  if (!allowFin) {
    delete s.summary;
    delete s.balance;
    delete s.currentBalance;
    delete s.openingBalance;
    delete s.closingBalance;
    delete s.totalDebit;
    delete s.totalCredit;
  }
  if (!allowHist) {
    delete s.movements;
  } else if (Array.isArray(s.movements)) {
    s.movements = s.movements.map(m => {
      if (!m || typeof m !== 'object') return m;
      const item = { ...m };
      if (!allowFin) {
        delete item.balanceAfter;
        delete item.debit;
        delete item.credit;
        delete item.amount;
        delete item.cashAmount;
        delete item.checkAmount;
      }
      if (!allowChecks) {
        delete item.checks;
        delete item.checksCount;
        delete item.checkAmount;
        delete item.hasChecks;
        delete item.isCheckVoucher;
        delete item.checksRequired;
        delete item.needsCheckImages;
      }
      return item;
    });
  }
  return s;
}

module.exports = {
  redactProduct,
  redactInvoice,
  redactContact,
  redactReceipt,
  redactStatement,
  redactDashboardStats
};
