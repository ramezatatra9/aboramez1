/**
 * تعريفات الأعمدة ودوال تحويل الصفوف (Row Mappers) النقية الخاصة بقاعدة بيانات Supabase
 * مُستخرجة تدريجياً من dataStore.js لتقليل حجمه وتسهيل الصيانة بدون تغيير أي سلوك.
 */

const PRODUCT_COLS = 'id,code,name,category,subcategory,costPrice,sellPrice,stock,unit,image,images,description,barcode,isSuspended,brand,brandAr,lastStockUpdate,lastStockEditor,createdAt,updatedAt,lastSyncAt';
const CUSTOMER_BASE_COLS = 'id,systemNumber,shamelCode,name,phone,mobile,email,address,balance,shamelBalance,isStopped,notes,source,syncedAt,syncedBy,createdAt,updatedAt,lastSyncAt';
const CUSTOMER_EXT_COLS = CUSTOMER_BASE_COLS + ',lastBalanceDiffDate,lastBalanceChangeDate,previousBalance,balanceDifference,balanceHistory';
const SUPPLIER_BASE_COLS = 'id,shamelCode,name,phone,mobile,email,address,balance,shamelBalance,isStopped,notes,source,syncedAt,syncedBy,createdAt,updatedAt,lastSyncAt';
const SUPPLIER_EXT_COLS = SUPPLIER_BASE_COLS + ',lastBalanceDiffDate,lastBalanceChangeDate,previousBalance,balanceDifference,balanceHistory';
const INVOICE_BASE_COLS = 'id,invoiceNumber,invoiceType,isQuotation,createdAt,convertedAt,convertedBy,employeeName,customerName,customerPhone,customerAddress,customerId,customerSystemNumber,notes,items,summary,paymentMethod,installmentDetails,warrantyId,warrantyNumber,warrantyMonths,telegramStatus';
const INVOICE_EXT_COLS = INVOICE_BASE_COLS + ',shamelId,shamelNo,typeCode,invoiceTypeArabic,partyName,partyCode,partyType,supplierId,supplierShamelCode,supplierName,totalAmount,cashAmount,checkAmount,discountAmount,vatAmount,previousCustomerBalance,currentCustomerBalance,source,syncedAt,syncedBy,updatedAt';
const INVOICE_LIST_BASE_COLS = 'id,invoiceNumber,invoiceType,isQuotation,createdAt,convertedAt,convertedBy,employeeName,customerName,customerPhone,customerAddress,customerId,customerSystemNumber,notes,summary,paymentMethod,installmentDetails,warrantyId,warrantyNumber,warrantyMonths,telegramStatus';
const INVOICE_LIST_EXT_COLS = INVOICE_LIST_BASE_COLS + ',shamelId,shamelNo,typeCode,invoiceTypeArabic,partyName,partyCode,partyType,supplierId,supplierShamelCode,supplierName,totalAmount,cashAmount,checkAmount,discountAmount,vatAmount,source,syncedAt,syncedBy,updatedAt';
const RECEIPT_BASE_COLS = 'id,receiptNumber,createdAt,employeeName,customerName,customerPhone,amount,description,notes,paymentMethod';
const RECEIPT_EXT_COLS = RECEIPT_BASE_COLS + ',voucherType,typeCode,voucherTypeArabic,voucherNumber,shamelId,shamelNo,partyCode,partyName,partyType,customerId,customerSystemNumber,supplierId,supplierShamelCode,supplierName,isSupplier,accountType,previousBalance,remainingBalance,cashAmount,checkAmount,source,syncedAt,syncedBy,updatedAt';
const WARRANTY_COLS = 'id,warrantyNumber,invoiceId,invoiceNumber,createdAt,purchaseDate,durationMonths,expiryDate,customerName,customerPhone,customerAddress,items,status,customerId,customerSystemNumber,durationText,terms,companyName,companyPhone,companyAddress,notes,updatedAt';

function isMissingColumnError(err) {
  if (!err) return false;
  const msg = String(err.message || err.details || '');
  return err.code === '42703' || err.code === 'PGRST204' || msg.includes('Could not find') || (msg.includes('column') && msg.includes('does not exist'));
}

function withTimeout(promise, ms = 8000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout after ' + ms + 'ms')), ms))
  ]);
}

function dedupeById(items) {
  if (!Array.isArray(items) || items.length <= 1) return items || [];
  const map = new Map();
  for (const item of items) {
    if (item && item.id !== undefined && item.id !== null) {
      map.set(String(item.id), item);
    }
  }
  return Array.from(map.values());
}

function computeShortHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 5);
}

function deriveProductThumbUrl(imageUrl) {
  const s = String(imageUrl || '').trim();
  if (!s) return '';
  if (s.includes('-thumb.webp')) return s;
  if (/prod-wp-[^/?#]+\.webp(?:[?#]|$)/i.test(s)) {
    return s.replace(/(\.webp)([?#]|$)/i, '-thumb.webp$2');
  }
  return s;
}

function mapProductRow(p) {
  return {
    id: String(p.id),
    code: String(p.code || '').trim(),
    name: String(p.name || '').trim(),
    category: String(p.mainCategory || p.category || 'أجهزة كهربائية كبيرة'),
    subcategory: String(p.category || 'عام'),
    costPrice: Number(p.costPrice) || 0,
    sellPrice: Number(p.sellPrice) || 0,
    stock: parseInt(p.stock) || 0,
    unit: String(p.unit || 'قطعة'),
    image: String(p.image || ''),
    description: String(p.description || ''),
    barcode: String(p.barcode || ''),
    isSuspended: Boolean(p.isSuspended),
    brand: String(p.brand || 'أخرى'),
    brandAr: String(p.brandAr || 'أخرى / عام'),
    images: Array.isArray(p.images) ? p.images : (p.images ? [p.images] : []),
    lastStockUpdate: p.lastStockUpdate || null,
    lastStockEditor: p.lastStockEditor || null,
    updatedAt: p.updatedAt || new Date().toISOString(),
    lastSyncAt: p.lastSyncAt || null,
    createdAt: p.createdAt || new Date().toISOString()
  };
}

function normalizeProductFromRow(p) {
  const primaryImg = p.image || '';
  return {
    id: p.id,
    code: p.code || '',
    name: p.name || '',
    mainCategory: p.category || 'أجهزة كهربائية كبيرة',
    category: p.subcategory || p.category || 'عام',
    costPrice: Number(p.costPrice) || 0,
    sellPrice: Number(p.sellPrice) || 0,
    stock: parseInt(p.stock) || 0,
    unit: p.unit || 'قطعة',
    image: primaryImg,
    thumb: p.thumb || deriveProductThumbUrl(primaryImg),
    description: p.description || '',
    barcode: p.barcode || '',
    isSuspended: Boolean(p.isSuspended),
    brand: p.brand || 'أخرى',
    brandAr: p.brandAr || 'أخرى / عام',
    images: Array.isArray(p.images) ? p.images : [],
    lastStockUpdate: p.lastStockUpdate || null,
    lastStockEditor: p.lastStockEditor || null,
    createdAt: p.createdAt || new Date().toISOString(),
    updatedAt: p.updatedAt || null,
    lastSyncAt: p.lastSyncAt || null
  };
}

function mapCustomerRow(customer, useBase = false) {
  const base = {
    id: String(customer.id),
    systemNumber: String(customer.systemNumber || customer.shamelCode || '').trim() || null,
    shamelCode: String(customer.shamelCode || customer.systemNumber || '').trim() || null,
    name: String(customer.name || '').trim(),
    phone: String(customer.phone || '').trim(),
    mobile: String(customer.mobile || customer.phone || '').trim(),
    email: String(customer.email || '').trim(),
    address: String(customer.address || '').trim(),
    balance: parseFloat(customer.balance) || 0,
    shamelBalance: parseFloat(customer.shamelBalance !== undefined ? customer.shamelBalance : customer.balance) || 0,
    isStopped: Boolean(customer.isStopped),
    notes: String(customer.notes || '').trim(),
    source: String(customer.source || '').trim(),
    syncedAt: customer.syncedAt || null,
    syncedBy: String(customer.syncedBy || '').trim() || null,
    createdAt: customer.createdAt || new Date().toISOString(),
    updatedAt: customer.updatedAt || new Date().toISOString(),
    lastSyncAt: customer.lastSyncAt || null
  };
  if (useBase) return base;
  return {
    ...base,
    lastBalanceDiffDate: customer.lastBalanceDiffDate || customer.lastBalanceChangeDate || null,
    lastBalanceChangeDate: customer.lastBalanceChangeDate || customer.lastBalanceDiffDate || null,
    previousBalance: customer.previousBalance !== undefined ? (parseFloat(customer.previousBalance) || 0) : 0,
    balanceDifference: customer.balanceDifference !== undefined ? (parseFloat(customer.balanceDifference) || 0) : 0,
    balanceHistory: Array.isArray(customer.balanceHistory) ? customer.balanceHistory : []
  };
}

function mapSupplierRow(supplier, useBase = false) {
  const base = {
    id: String(supplier.id),
    shamelCode: String(supplier.shamelCode || '').trim() || null,
    name: String(supplier.name || '').trim(),
    phone: String(supplier.phone || '').trim(),
    mobile: String(supplier.mobile || supplier.phone || '').trim(),
    email: String(supplier.email || '').trim(),
    address: String(supplier.address || '').trim(),
    balance: parseFloat(supplier.balance) || 0,
    shamelBalance: parseFloat(supplier.shamelBalance !== undefined ? supplier.shamelBalance : supplier.balance) || 0,
    isStopped: Boolean(supplier.isStopped),
    notes: String(supplier.notes || '').trim(),
    source: String(supplier.source || '').trim(),
    syncedAt: supplier.syncedAt || null,
    syncedBy: String(supplier.syncedBy || '').trim() || null,
    createdAt: supplier.createdAt || new Date().toISOString(),
    updatedAt: supplier.updatedAt || new Date().toISOString(),
    lastSyncAt: supplier.lastSyncAt || null
  };
  if (useBase) return base;
  return {
    ...base,
    lastBalanceDiffDate: supplier.lastBalanceDiffDate || supplier.lastBalanceChangeDate || null,
    lastBalanceChangeDate: supplier.lastBalanceChangeDate || supplier.lastBalanceDiffDate || null,
    previousBalance: supplier.previousBalance !== undefined ? (parseFloat(supplier.previousBalance) || 0) : 0,
    balanceDifference: supplier.balanceDifference !== undefined ? (parseFloat(supplier.balanceDifference) || 0) : 0,
    balanceHistory: Array.isArray(supplier.balanceHistory) ? supplier.balanceHistory : []
  };
}

function mapInvoiceRow(invoice, useBase = false) {
  const cleanInvNum = parseInt(String(invoice.invoiceNumber || invoice.shamelNo || invoice.shamelId || '').replace(/\D/g, '')) || 0;
  const base = {
    id: String(invoice.id),
    invoiceNumber: cleanInvNum,
    invoiceType: invoice.invoiceType || 'sales',
    isQuotation: Boolean(invoice.isQuotation),
    createdAt: invoice.createdAt || new Date().toISOString(),
    convertedAt: invoice.convertedAt || null,
    convertedBy: invoice.convertedBy || null,
    employeeName: invoice.employeeName || '',
    customerName: invoice.customerName || '',
    customerPhone: invoice.customerPhone || '',
    customerAddress: invoice.customerAddress || null,
    customerId: invoice.customerId || null,
    customerSystemNumber: invoice.customerSystemNumber || null,
    notes: invoice.notes || '',
    items: Array.isArray(invoice.items) ? invoice.items : [],
    summary: invoice.summary || null,
    paymentMethod: invoice.paymentMethod || 'cash',
    installmentDetails: invoice.installmentDetails || null,
    warrantyId: invoice.warrantyId || null,
    warrantyNumber: invoice.warrantyNumber || null,
    warrantyMonths: invoice.warrantyMonths || 12,
    telegramStatus: invoice.telegramStatus || null
  };
  if (useBase) return base;
  return {
    ...base,
    shamelId: invoice.shamelId ? (Number(invoice.shamelId) || null) : null,
    shamelNo: invoice.shamelNo ? String(invoice.shamelNo) : null,
    typeCode: invoice.typeCode ? String(invoice.typeCode) : null,
    invoiceTypeArabic: invoice.invoiceTypeArabic ? String(invoice.invoiceTypeArabic) : null,
    partyName: invoice.partyName ? String(invoice.partyName) : null,
    partyCode: invoice.partyCode ? String(invoice.partyCode) : null,
    partyType: invoice.partyType ? String(invoice.partyType) : null,
    supplierId: invoice.supplierId ? String(invoice.supplierId) : null,
    supplierShamelCode: invoice.supplierShamelCode ? String(invoice.supplierShamelCode) : null,
    supplierName: invoice.supplierName ? String(invoice.supplierName) : null,
    totalAmount: Number(invoice.totalAmount ?? invoice.summary?.totalAmount) || 0,
    cashAmount: Number(invoice.cashAmount) || 0,
    checkAmount: Number(invoice.checkAmount) || 0,
    discountAmount: Number(invoice.discountAmount) || 0,
    vatAmount: Number(invoice.vatAmount) || 0,
    previousCustomerBalance: invoice.previousCustomerBalance !== undefined ? invoice.previousCustomerBalance : null,
    currentCustomerBalance: invoice.currentCustomerBalance !== undefined ? invoice.currentCustomerBalance : null,
    source: invoice.source ? String(invoice.source) : '',
    syncedAt: invoice.syncedAt || null,
    syncedBy: invoice.syncedBy ? String(invoice.syncedBy) : null,
    updatedAt: invoice.updatedAt || null
  };
}

function normalizeInvoiceFromRow(inv) {
  if (!inv) return inv;
  const totalAmount = Number(inv.totalAmount ?? inv.summary?.totalAmount) || 0;
  return {
    ...inv,
    invoiceNumber: inv.shamelNo || inv.invoiceNumber,
    totalAmount
  };
}

function mapReceiptRow(receipt, useBase = false) {
  const cleanRcpNum = parseInt(String(receipt.receiptNumber || receipt.voucherNumber || receipt.shamelNo || '').replace(/\D/g, '')) || 0;
  const base = {
    id: String(receipt.id),
    receiptNumber: cleanRcpNum,
    createdAt: receipt.createdAt || new Date().toISOString(),
    employeeName: receipt.employeeName || '',
    customerName: receipt.customerName || '',
    customerPhone: receipt.customerPhone || '',
    amount: Number(receipt.amount) || 0,
    description: receipt.description || '',
    notes: receipt.notes || '',
    paymentMethod: receipt.paymentMethod || 'cash'
  };
  if (useBase) return base;
  return {
    ...base,
    voucherType: receipt.voucherType || 'receipt',
    typeCode: receipt.typeCode || (receipt.voucherType === 'payment' ? 'P' : 'R'),
    voucherTypeArabic: receipt.voucherTypeArabic || null,
    voucherNumber: receipt.voucherNumber ? String(receipt.voucherNumber) : null,
    shamelId: receipt.shamelId ? (Number(receipt.shamelId) || null) : null,
    shamelNo: receipt.shamelNo ? String(receipt.shamelNo) : null,
    partyCode: receipt.partyCode ? String(receipt.partyCode) : null,
    partyName: receipt.partyName ? String(receipt.partyName) : null,
    partyType: receipt.partyType ? String(receipt.partyType) : null,
    customerId: receipt.customerId ? String(receipt.customerId) : null,
    customerSystemNumber: receipt.customerSystemNumber ? String(receipt.customerSystemNumber) : null,
    supplierId: receipt.supplierId ? String(receipt.supplierId) : null,
    supplierShamelCode: receipt.supplierShamelCode ? String(receipt.supplierShamelCode) : null,
    supplierName: receipt.supplierName ? String(receipt.supplierName) : null,
    isSupplier: Boolean(receipt.isSupplier),
    accountType: receipt.accountType || (receipt.isSupplier ? 'supplier' : 'customer'),
    previousBalance: Number(receipt.previousBalance) || 0,
    remainingBalance: Number(receipt.remainingBalance) || 0,
    cashAmount: Number(receipt.cashAmount) || 0,
    checkAmount: Number(receipt.checkAmount) || 0,
    source: receipt.source ? String(receipt.source) : '',
    syncedAt: receipt.syncedAt || null,
    syncedBy: receipt.syncedBy ? String(receipt.syncedBy) : null,
    updatedAt: receipt.updatedAt || null
  };
}

function normalizeReceiptFromRow(r) {
  if (!r) return r;
  return {
    ...r,
    receiptNumber: r.shamelNo || r.voucherNumber || r.receiptNumber
  };
}

module.exports = {
  PRODUCT_COLS,
  CUSTOMER_BASE_COLS,
  CUSTOMER_EXT_COLS,
  SUPPLIER_BASE_COLS,
  SUPPLIER_EXT_COLS,
  INVOICE_BASE_COLS,
  INVOICE_EXT_COLS,
  INVOICE_LIST_BASE_COLS,
  INVOICE_LIST_EXT_COLS,
  RECEIPT_BASE_COLS,
  RECEIPT_EXT_COLS,
  WARRANTY_COLS,
  isMissingColumnError,
  withTimeout,
  dedupeById,
  computeShortHash,
  deriveProductThumbUrl,
  mapProductRow,
  normalizeProductFromRow,
  mapCustomerRow,
  mapSupplierRow,
  mapInvoiceRow,
  normalizeInvoiceFromRow,
  mapReceiptRow,
  normalizeReceiptFromRow
};
