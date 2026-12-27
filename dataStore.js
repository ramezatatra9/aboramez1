const fs = require('fs');
const path = require('path');
const supabaseClient = require('./supabaseClient');
const { categorizeProduct, getDefaultImageForCategory, detectBrand } = require('./categoryHelper');

function getSb() {
  return supabaseClient.supabase;
}

// ملاحظة معمارية: جميع البيانات تأتي حصرياً من جداول قاعدة بيانات Supabase المنفصلة
// (products, invoices, receipts, customers, suppliers, warranties)
// بدون الاعتماد على صفوف settings الضخمة أو أي ملفات محلية
const BACKUPS_DIR = process.env.VERCEL ? path.join('/tmp', 'backups') : path.join(__dirname, 'backups');
try {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('Could not create BACKUPS_DIR:', e.message);
}

// ====================================================================
// تعريف الأعمدة الدقيقة للجداول المنفصلة + آلية التوافق مع المخطط الأساسي
// ====================================================================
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

const _useBaseSchema = {
  customers: false,
  suppliers: false,
  invoices: false,
  receipts: false
};
const _schemaWarned = {};

function isMissingColumnError(err) {
  if (!err) return false;
  const msg = String(err.message || err.details || '');
  return err.code === '42703' || err.code === 'PGRST204' || msg.includes('Could not find') || (msg.includes('column') && msg.includes('does not exist'));
}

function warnMissingSchemaOnce(table) {
  if (!_schemaWarned[table]) {
    _schemaWarned[table] = true;
    console.warn(`⚠️ بعض الأعمدة الموسّعة غير موجودة بعد في جدول ${table} — يُرجى تشغيل migrations/002_performance_indexes_and_columns.sql في Supabase`);
  }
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

function deriveProductThumbUrl(imageUrl) {
  const s = String(imageUrl || '').trim();
  if (!s) return '';
  if (s.includes('-thumb.webp')) return s;
  if (/prod-wp-[^/?#]+\.webp(?:[?#]|$)/i.test(s)) {
    return s.replace(/(\.webp)([?#]|$)/i, '-thumb.webp$2');
  }
  return s;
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

async function upsertRowsSafe(table, items, mapperFn, chunkSize = 100) {
  if (!Array.isArray(items) || items.length === 0) {
    return { success: true, count: 0 };
  }
  const sb = getSb();
  if (!sb) {
    return { success: false, error: 'عميل Supabase غير مهيأ — تعذر تأكيد الحفظ السحابي', count: 0 };
  }
  const deduped = dedupeById(items);
  let totalUpserted = 0;
  for (let i = 0; i < deduped.length; i += chunkSize) {
    const slice = deduped.slice(i, i + chunkSize);
    const useBase = Boolean(_useBaseSchema[table]);
    const payload = slice.map(item => mapperFn(item, useBase));
    try {
      const firstRes = await withTimeout(
        sb.from(table).upsert(payload, { onConflict: 'id' }),
        10000
      );
      let error = firstRes && firstRes.error ? firstRes.error : null;
      if (error && !useBase && isMissingColumnError(error)) {
        _useBaseSchema[table] = true;
        warnMissingSchemaOnce(table);
        const basePayload = slice.map(item => mapperFn(item, true));
        const retry = await withTimeout(
          sb.from(table).upsert(basePayload, { onConflict: 'id' }),
          10000
        );
        error = retry && retry.error ? retry.error : null;
      }
      if (error) {
        return {
          success: false,
          error: error.message || String(error),
          count: totalUpserted,
          failedAtIndex: i,
          totalRequested: deduped.length
        };
      }
      totalUpserted += slice.length;
    } catch (err) {
      return {
        success: false,
        error: err && err.message ? err.message : String(err),
        count: totalUpserted,
        failedAtIndex: i,
        totalRequested: deduped.length
      };
    }
  }
  return { success: true, count: totalUpserted };
}

async function upsertRowsWithUniqueRecovery(table, items, mapperFn, { uniqueCol, extractKey, chunkSize = 100 } = {}) {
  let res = await upsertRowsSafe(table, items, mapperFn, chunkSize);
  const sb = getSb();
  if (!res.success && sb && uniqueCol && res.error && (res.error.includes('unique') || res.error.includes('duplicate key'))) {
    const keys = Array.from(new Set(items.map(extractKey).map(k => String(k || '').trim()).filter(Boolean)));
    if (keys.length > 0) {
      try {
        const lookupRes = await withTimeout(
          sb.from(table).select(`id,${uniqueCol}`).in(uniqueCol, keys),
          8000
        );
        if (!lookupRes.error && Array.isArray(lookupRes.data) && lookupRes.data.length > 0) {
          const idByKey = new Map(lookupRes.data.map(r => [String(r[uniqueCol] || '').trim().toUpperCase(), r.id]));
          items.forEach(item => {
            const k = String(extractKey(item) || '').trim().toUpperCase();
            const matchedId = k ? idByKey.get(k) : null;
            if (matchedId) item.id = matchedId;
          });
          res = await upsertRowsSafe(table, items, mapperFn, chunkSize);
        }
      } catch (lookupErr) {
        return {
          success: false,
          error: lookupErr && lookupErr.message ? lookupErr.message : res.error,
          count: res.count || 0
        };
      }
    }
  }
  return res;
}

async function upsertSyncMeta(settingId, metaObj) {
  const sb = getSb();
  if (!sb) {
    return { success: false, error: 'عميل Supabase غير مهيأ — تعذر حفظ حالة المزامنة' };
  }
  try {
    const { error } = await withTimeout(
      sb.from('settings').upsert({ id: settingId, data: metaObj }, { onConflict: 'id' }),
      5000
    );
    if (error) {
      return { success: false, error: error.message || String(error) };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err && err.message ? err.message : String(err) };
  }
}

const META_ID_TO_CHANNEL = {
  sync_meta: 'products',
  sync_customers_meta: 'customers',
  sync_suppliers_meta: 'suppliers',
  sync_invoices_meta: 'invoices',
  sync_vouchers_meta: 'vouchers'
};

async function recordSyncChannelHealth(metaId, ok, info = {}) {
  const ch = META_ID_TO_CHANNEL[metaId];
  if (!ch) return;
  const prev = _syncHealthCache[ch] || {};
  const now = new Date().toISOString();
  _syncHealthCache[ch] = {
    ...prev,
    ok: Boolean(ok),
    lastAttemptAt: now,
    lastSuccessAt: ok ? now : (prev.lastSuccessAt || null),
    lastFailureAt: ok ? (prev.lastFailureAt || null) : now,
    lastError: ok ? null : String(info.error || 'خطأ غير معروف'),
    lastReceived: info.received ?? prev.lastReceived ?? 0
  };
  const sb = getSb();
  if (sb) {
    try {
      await withTimeout(
        sb.from('settings').upsert({ id: 'sync_health_status', data: _syncHealthCache }, { onConflict: 'id' }),
        3500
      );
    } catch (_) {}
  }
}

async function persistSyncBatch({
  table,
  itemsToPersist = [],
  mapperFn,
  uniqueCol = null,
  extractKey = null,
  deleteIds = [],
  metaId,
  metaObj,
  summary,
  chunkSize = 100
}) {
  const sb = getSb();
  if (!sb) {
    const errMsg = 'عميل Supabase غير مهيأ — تعذر تأكيد الحفظ السحابي';
    if (summary && Array.isArray(summary.errors)) summary.errors.push(errMsg);
    return { persisted: false, error: errMsg, upsertedCount: 0 };
  }

  let upsertedCount = 0;
  try {
    if (Array.isArray(deleteIds) && deleteIds.length > 0) {
      for (let i = 0; i < deleteIds.length; i += 50) {
        const chunk = deleteIds.slice(i, i + 50);
        const { error: delErr } = await withTimeout(
          sb.from(table).delete().in('id', chunk),
          8000
        );
        if (delErr) {
          const errMsg = `فشل حذف السجلات المتوقفة في جدول ${table}: ${delErr.message}`;
          if (summary && Array.isArray(summary.errors)) summary.errors.push(errMsg);
          await recordSyncChannelHealth(metaId, false, { error: errMsg, received: summary?.totalReceived });
          return { persisted: false, error: errMsg, upsertedCount };
        }
      }
    }

    if (Array.isArray(itemsToPersist) && itemsToPersist.length > 0) {
      const res = uniqueCol && extractKey
        ? await upsertRowsWithUniqueRecovery(table, itemsToPersist, mapperFn, { uniqueCol, extractKey, chunkSize })
        : await upsertRowsSafe(table, itemsToPersist, mapperFn, chunkSize);

      upsertedCount = res.count || 0;
      if (!res.success) {
        const errMsg = `فشل حفظ التعديلات في جدول ${table}: ${res.error}`;
        if (summary && Array.isArray(summary.errors)) summary.errors.push(errMsg);
        await recordSyncChannelHealth(metaId, false, { error: errMsg, received: summary?.totalReceived });
        return { persisted: false, error: errMsg, upsertedCount };
      }
    }

    if (metaId && metaObj) {
      const metaRes = await upsertSyncMeta(metaId, metaObj);
      if (!metaRes.success) {
        const errMsg = `فشل تحديث حالة المزامنة (${metaId}) في Supabase: ${metaRes.error}`;
        if (summary && Array.isArray(summary.errors)) summary.errors.push(errMsg);
        await recordSyncChannelHealth(metaId, false, { error: errMsg, received: summary?.totalReceived });
        return { persisted: false, error: errMsg, upsertedCount };
      }
    }

    await recordSyncChannelHealth(metaId, true, { received: summary?.totalReceived });
    return { persisted: true, error: null, upsertedCount };
  } catch (err) {
    const errMsg = `خطأ في الاتصال بقاعدة البيانات السحابية (${table}): ${err && err.message ? err.message : String(err)}`;
    if (summary && Array.isArray(summary.errors)) summary.errors.push(errMsg);
    await recordSyncChannelHealth(metaId, false, { error: errMsg, received: summary?.totalReceived });
    return { persisted: false, error: errMsg, upsertedCount };
  }
}

// مزامنة صنف مع قاعدة بيانات Supabase الدائمة مع الحفاظ الصارم على كافة الحقول
async function syncProductToSupabase(product) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير متصل' };
  try {
    const payload = {
      id: String(product.id),
      code: String(product.code || '').trim(),
      name: String(product.name || '').trim(),
      category: String(product.mainCategory || product.category || 'أجهزة كهربائية كبيرة'),
      subcategory: String(product.category || 'عام'),
      costPrice: Number(product.costPrice) || 0,
      sellPrice: Number(product.sellPrice) || 0,
      stock: parseInt(product.stock) || 0,
      unit: String(product.unit || 'قطعة'),
      image: String(product.image || ''),
      description: String(product.description || ''),
      barcode: String(product.barcode || ''),
      isSuspended: Boolean(product.isSuspended),
      brand: String(product.brand || 'أخرى'),
      brandAr: String(product.brandAr || 'أخرى / عام'),
      images: Array.isArray(product.images) ? product.images : (product.images ? [product.images] : []),
      lastStockUpdate: product.lastStockUpdate || null,
      lastStockEditor: product.lastStockEditor || null,
      updatedAt: product.updatedAt || new Date().toISOString(),
      lastSyncAt: product.lastSyncAt || null,
      createdAt: product.createdAt || new Date().toISOString()
    };
    const { error } = await withTimeout(sb.from('products').upsert(payload, { onConflict: 'id' }), 8000);
    if (error) {
      console.error('Supabase product sync error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase product sync error:', err.message);
    return { success: false, error: err.message };
  }
}

// مزامنة زبون مع جدول customers في Supabase
async function syncCustomerToSupabase(customer) {
  if (!getSb()) return { success: false, error: 'Supabase غير متصل' };
  try {
    const res = await upsertRowsSafe('customers', [customer], mapCustomerRow, 1);
    if (!res.success) {
      console.error('Supabase customer sync error:', res.error);
      return { success: false, error: res.error };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase customer sync exception:', err.message);
    return { success: false, error: err.message };
  }
}

async function deleteCustomerFromSupabase(id) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير متصل' };
  try {
    const { error } = await withTimeout(sb.from('customers').delete().eq('id', String(id)), 8000);
    if (error) {
      console.error('Supabase customer delete error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase customer delete error:', err.message);
    return { success: false, error: err.message };
  }
}

// مزامنة مورد مع جدول suppliers في Supabase (مع استبعاد مورد بضاعة قديمة)
async function syncSupplierToSupabase(supplier) {
  if (!getSb()) return { success: false, error: 'Supabase غير متصل' };
  const code = String(supplier.shamelCode || '').toUpperCase();
  const name = String(supplier.name || '');
  if (code === 'S00000003' || name.includes('بضاعة قديمة')) {
    return { success: true, excluded: true };
  }
  try {
    const res = await upsertRowsSafe('suppliers', [supplier], mapSupplierRow, 1);
    if (!res.success) {
      console.error('Supabase supplier sync error:', res.error);
      return { success: false, error: res.error };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase supplier sync exception:', err.message);
    return { success: false, error: err.message };
  }
}

async function deleteSupplierFromSupabase(id) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير متصل' };
  try {
    const { error } = await sb.from('suppliers').delete().eq('id', String(id));
    if (error) {
      console.error('Supabase supplier delete error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase supplier delete error:', err.message);
    return { success: false, error: err.message };
  }
}

async function deleteProductFromSupabase(id) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير متصل' };
  try {
    const { error } = await withTimeout(sb.from('products').delete().eq('id', String(id)), 8000);
    if (error) {
      console.error('Supabase product delete error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase product delete error:', err.message);
    return { success: false, error: err.message };
  }
}

async function syncInvoiceToSupabase(invoice) {
  if (!getSb()) return { success: false, error: 'Supabase غير متصل' };
  try {
    const res = await upsertRowsSafe('invoices', [invoice], mapInvoiceRow, 1);
    if (!res.success) {
      console.error('Supabase invoice sync error:', res.error);
      return { success: false, error: res.error };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase invoice sync error:', err.message);
    return { success: false, error: err.message };
  }
}

async function deleteInvoiceFromSupabase(id) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير متصل' };
  try {
    const { error } = await withTimeout(sb.from('invoices').delete().eq('id', String(id)), 8000);
    if (error) {
      console.error('Supabase invoice delete error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase invoice delete error:', err.message);
    return { success: false, error: err.message };
  }
}


async function syncReceiptToSupabase(receipt) {
  if (!getSb()) return { success: false, error: 'Supabase غير متصل' };
  try {
    const res = await upsertRowsSafe('receipts', [receipt], mapReceiptRow, 1);
    if (!res.success) {
      console.error('Supabase receipt sync error:', res.error);
      return { success: false, error: res.error };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase receipt sync error:', err.message);
    return { success: false, error: err.message };
  }
}

async function deleteReceiptFromSupabase(id) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير متصل' };
  try {
    const { error } = await withTimeout(sb.from('receipts').delete().eq('id', id), 8000);
    if (error) {
      console.error('Supabase receipt delete error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase receipt delete error:', err.message);
    return { success: false, error: err.message };
  }
}

function mapWarrantyRow(warranty) {
  return {
    id: String(warranty.id),
    warrantyNumber: warranty.warrantyNumber,
    invoiceId: String(warranty.invoiceId || ''),
    invoiceNumber: warranty.invoiceNumber || null,
    createdAt: warranty.createdAt,
    purchaseDate: warranty.purchaseDate,
    durationMonths: warranty.durationMonths,
    expiryDate: warranty.expiryDate,
    customerName: warranty.customerName,
    customerPhone: warranty.customerPhone,
    customerAddress: warranty.customerAddress,
    items: warranty.items,
    status: warranty.status,
    customerId: warranty.customerId ? String(warranty.customerId) : null,
    customerSystemNumber: warranty.customerSystemNumber ? String(warranty.customerSystemNumber) : null,
    durationText: warranty.durationText ? String(warranty.durationText) : null,
    terms: Array.isArray(warranty.terms) ? warranty.terms : [],
    companyName: warranty.companyName ? String(warranty.companyName) : null,
    companyPhone: warranty.companyPhone ? String(warranty.companyPhone) : null,
    companyAddress: warranty.companyAddress ? String(warranty.companyAddress) : null,
    notes: String(warranty.notes || '').trim(),
    updatedAt: warranty.updatedAt || new Date().toISOString()
  };
}

async function syncWarrantyToSupabase(warranty) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير مهيأ' };
  try {
    const { error } = await withTimeout(
      sb.from('warranties').upsert(mapWarrantyRow(warranty), { onConflict: 'id' }),
      8000
    );
    if (error) {
      console.error('Supabase warranty sync error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase warranty sync error:', err.message);
    return { success: false, error: err.message };
  }
}

async function deleteWarrantyFromSupabase(id) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير مهيأ' };
  try {
    const { error } = await withTimeout(sb.from('warranties').delete().eq('id', String(id)), 8000);
    if (error) {
      console.error('Supabase warranty delete error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase warranty delete error:', err.message);
    return { success: false, error: err.message };
  }
}

function calculateExpiryDate(startDateInput, durationMonths = 12) {
  const d = new Date(startDateInput || Date.now());
  if (isNaN(d.getTime())) {
    return new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
  }
  const months = parseInt(durationMonths) || 12;
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
}

async function syncSettingsToSupabase(settings) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير مهيأ' };
  try {
    const { error } = await withTimeout(sb.from('settings').upsert({
      id: 'general',
      data: settings
    }, { onConflict: 'id' }), 8000);
    if (error) {
      console.error('Supabase settings sync error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase settings sync error:', err.message);
    return { success: false, error: err.message };
  }
}

// مزامنة إعدادات المتجر (store_config) مع Supabase لمشاركتها بين عدة سيرفرات
// إشعار خادم متجر الزبائن فوراً لسحب التعديلات من Supabase دون انتظار
function notifyStoreServers() {
  const storeDomain = (process.env.STORE_DOMAIN || 'aboramez.ramez.pro').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const currentHost = (process.env.RENDER_EXTERNAL_HOSTNAME || process.env.VERCEL_URL || '').toLowerCase();
  const targets = [
    process.env.STORE_REFRESH_URL,
    `https://${storeDomain}/api/refresh-from-cloud`,
    `https://www.${storeDomain}/api/refresh-from-cloud`
  ].filter(Boolean);

  return Promise.allSettled(targets.map(urlStr => new Promise(resolve => {
    try {
      const u = new URL(urlStr);
      if (currentHost && u.hostname.toLowerCase() === currentHost) return resolve({ skipped: true });
      const httpModule = u.protocol === 'https:' ? require('https') : require('http');
      const req = httpModule.get(urlStr, (res) => {
        res.resume();
        resolve({ url: urlStr, statusCode: res.statusCode });
      });
      req.on('error', (err) => resolve({ url: urlStr, error: err.message }));
      req.setTimeout(3000, () => {
        req.destroy();
        resolve({ url: urlStr, error: 'timeout' });
      });
    } catch (e) {
      resolve({ url: urlStr, error: e.message });
    }
  })));
}

function safeNotifyStoreServers(label = 'notifyStoreServers') {
  try {
    const fn = (typeof dataStore !== 'undefined' && typeof dataStore.notifyStoreServers === 'function')
      ? dataStore.notifyStoreServers
      : notifyStoreServers;
    const maybePromise = fn();
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch(err => {
        console.warn(`⚠️ ${label} تعذر إشعار المتجر (الحفظ في Supabase مكتمل):`, err && err.message ? err.message : err);
      });
    }
  } catch (err) {
    console.warn(`⚠️ ${label} تعذر إشعار المتجر (الحفظ في Supabase مكتمل):`, err && err.message ? err.message : err);
  }
}

async function syncStoreConfigToSupabase(config) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير مهيأ' };
  try {
    const { error } = await withTimeout(sb.from('settings').upsert({
      id: 'store_config',
      data: config
    }, { onConflict: 'id' }), 8000);
    if (error) {
      console.error('Supabase store_config sync error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err) {
    console.error('Supabase store_config sync error:', err.message);
    return { success: false, error: err.message };
  }
}

// تأكد من وجود مجلد البيانات

// ================================================================
// مزامنة ودمج الطلبات الإلكترونية بين السيرفرات وقاعدة بيانات Supabase
// ================================================================
function mergeOrdersList(localList, remoteList) {
  const map = new Map();
  (localList || []).forEach(o => {
    if (o && o.id) map.set(String(o.id), o);
  });
  (remoteList || []).forEach(r => {
    if (!r || !r.id) return;
    const id = String(r.id);
    if (!map.has(id)) {
      map.set(id, r);
    } else {
      const loc = map.get(id);
      if (r.status !== 'pending' && loc.status === 'pending') {
        map.set(id, { ...loc, ...r });
      } else if (new Date(r.updatedAt || r.approvedAt || r.cancelledAt || 0) > new Date(loc.updatedAt || loc.approvedAt || loc.cancelledAt || 0)) {
        map.set(id, { ...loc, ...r });
      }
    }
  });
  return Array.from(map.values()).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

async function syncOrdersToSupabase(orders) {
  const sb = getSb();
  if (!sb) return { success: false, error: 'Supabase غير مهيأ' };
  try {
    const { error } = await withTimeout(sb.from('settings').upsert({
      id: 'orders',
      data: orders
    }, { onConflict: 'id' }), 8000);
    if (error) {
      console.error('Supabase orders sync error:', error.message);
      return { success: false, error: error.message };
    }
    console.log('✅ تم مزامنة الطلبات مع Supabase بنجاح (' + orders.length + ' طلب)');
    return { success: true };
  } catch (err) {
    console.error('Supabase orders sync error:', err.message);
    return { success: false, error: err.message };
  }
}

async function notifyAdminServerNewOrder(order) {
  const adminDomain = (process.env.ADMIN_DOMAIN || 'admin-aboramez.ramez.pro').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const adminUrl = process.env.ADMIN_URL || `https://${adminDomain}`;
  const currentHost = (process.env.RENDER_EXTERNAL_HOSTNAME || process.env.VERCEL_URL || '').toLowerCase();
  try {
    const u = new URL(adminUrl);
    if (currentHost && u.hostname.toLowerCase() === currentHost) return;
    const httpModule = u.protocol === 'https:' ? require('https') : require('http');
    const postData = JSON.stringify({ order });
    const req = httpModule.request(adminUrl + '/api/internal/orders/receive', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 6000
    }, (res) => { res.resume(); });
    req.on('error', (e) => {
      console.warn('⚠️ تعذر إشعار سيرفر الأدمن مباشرة:', e.message);
    });
    req.write(postData);
    req.end();
    console.log('📡 تم إرسال إشعار مباشر لسيرفر الأدمن بالطلب #' + order.id);
  } catch (e) {
    console.warn('⚠️ خطأ في notifyAdminServerNewOrder:', e.message);
  }
}

// تم إلغاء كافة دوال القراءة/الكتابة لملفات data/*.json والبيانات الافتراضية الثابتة
// الاعتماد الحصري هو على قاعدة بيانات Supabase الدائمة في الذاكرة المؤقتة
const defaultSettings = {};

let _productsCache = null;
let _productsCacheTime = 0;
let _invoicesCache = null;
let _invoicesCacheTime = 0;
let _receiptsCache = null;
let _receiptsCacheTime = 0;
let _customersCache = null;
let _customersCacheTime = 0;
let _suppliersCache = null;
let _suppliersCacheTime = 0;
let _warrantiesCache = null;
let _warrantiesCacheTime = 0;
let _restockAlertsCache = null;
let _restockAlertsCacheTime = 0;
let _ordersCache = null;
let _ordersCacheTime = 0;
let _storeConfigCache = null;
let _storeConfigCacheTime = 0;
let _settingsCache = null;
let _settingsCacheTime = 0;
let _trustedDevicesCache = null;
let _trustedDevicesCacheTime = 0;
let _auditLogsCache = null;
let _auditLogsCacheTime = 0;
let _authSessionsCache = null;
let _authSessionsCacheTime = 0;
let _receiptChecksCache = null;
let _receiptChecksCacheTime = 0;
const _syncHealthCache = {
  products: null,
  customers: null,
  suppliers: null,
  invoices: null,
  vouchers: null
};
const _syncMetaCache = {
  products: null,
  customers: null,
  suppliers: null,
  invoices: null,
  vouchers: null
};
let _initialized = false;
let _initPromise = null;
let _initInFlight = null;
let _refreshCloudPromise = null;

// مدد صلاحية الكاش للـ Stale-While-Revalidate (تُرجع الذاكرة فوراً وتُحدّث في الخلفية)
const CACHE_TTL_MS = 5 * 60 * 1000;          // 5 دقائق للمنتجات والكفالات
const LIST_CACHE_TTL_MS = 60 * 1000;         // 60 ثانية للفواتير والسندات والإعدادات
const CUSTOMERS_CACHE_TTL_MS = 30 * 1000;    // 30 ثانية للزبائن والموردين والطلبات

const _inflightFetch = {};
const _cacheVersion = {
  products: 0,
  invoices: 0,
  receipts: 0,
  customers: 0,
  suppliers: 0,
  warranties: 0,
  orders: 0,
  storeConfig: 0,
  settings: 0,
  trustedDevices: 0,
  auditLogs: 0,
  authSessions: 0,
  receiptChecks: 0
};

function bumpCacheVersion(key) {
  _cacheVersion[key] = (_cacheVersion[key] || 0) + 1;
  _inflightFetch[key] = null;
  return _cacheVersion[key];
}

// نمط Stale-While-Revalidate مع دمج الطلبات المتزامنة (Single-Flight) وحماية ترتيب الكتابة
async function swrFetch({ key, getCache, getTime, ttlMs, force = false, fetcher }) {
  const cached = getCache();
  const cacheTime = typeof getTime === 'function' ? getTime() : 0;
  // حماية حاسمة: المصفوفة الفارغة عند فشل الإقلاع (length === 0 && cacheTime === 0) ليست كاشاً صالحاً
  const isUnloadedEmpty = Array.isArray(cached) && cached.length === 0 && cacheTime === 0;
  const hasCached = cached !== null && cached !== undefined && !isUnloadedEmpty;
  const age = Date.now() - cacheTime;

  if (!force && hasCached) {
    if (age >= ttlMs && getSb() && !_inflightFetch[key]) {
      const startVer = _cacheVersion[key] || 0;
      _inflightFetch[key] = Promise.resolve()
        .then(() => fetcher(startVer))
        .catch(err => {
          console.warn(`⚠️ SWR background refresh (${key}) warn:`, err && err.message ? err.message : err);
        })
        .finally(() => {
          _inflightFetch[key] = null;
        });
    }
    return cached;
  }

  if (!getSb()) {
    return getCache();
  }

  if (!_inflightFetch[key]) {
    const startVer = _cacheVersion[key] || 0;
    _inflightFetch[key] = Promise.resolve()
      .then(() => fetcher(startVer))
      .catch(err => {
        console.warn(`⚠️ Fetch (${key}) warn:`, err && err.message ? err.message : err);
      })
      .finally(() => {
        _inflightFetch[key] = null;
      });
  }
  await _inflightFetch[key];
  return getCache();
}

const EXCLUDED_SUPPLIER_CODES = ['S00000003'];

function filterCleanSuppliers(list) {
  return (Array.isArray(list) ? list : []).filter(s => {
    if (!s) return false;
    const code = String(s.shamelCode || '').toUpperCase();
    const name = String(s.name || '');
    return !EXCLUDED_SUPPLIER_CODES.includes(code) && !name.includes('بضاعة قديمة');
  });
}

// جلب صفحات جدول مستقل بأعمدة محددة وترتيب مستقر
async function fetchPaginatedTable(table, { baseCols, extCols, orderBy = 'createdAt', ascending = false, pageSize = 1000, timeoutMs = 15000 } = {}) {
  const sb = getSb();
  if (!sb) return null;
  const useExt = extCols && !_useBaseSchema[table];
  let cols = useExt ? extCols : baseCols;
  let allRows = [];
  let page = 0;
  let hasMore = true;

  while (hasMore) {
    let q = sb.from(table).select(cols);
    if (orderBy) {
      q = q.order(orderBy, { ascending, nullsFirst: false });
    }
    q = q.range(page * pageSize, (page + 1) * pageSize - 1);

    const { data, error } = await withTimeout(q, timeoutMs);
    if (error) {
      if (useExt && cols === extCols && isMissingColumnError(error)) {
        _useBaseSchema[table] = true;
        warnMissingSchemaOnce(table);
        cols = baseCols;
        page = 0;
        allRows = [];
        continue;
      }
      throw new Error(error.message || `Supabase select error on ${table}`);
    }
    if (Array.isArray(data) && data.length > 0) {
      allRows = allRows.concat(data);
      page++;
      hasMore = data.length === pageSize;
    } else {
      hasMore = false;
    }
  }
  return allRows;
}

async function fetchProductsFromSupabase(startVer) {
  const rows = await fetchPaginatedTable('products', {
    baseCols: PRODUCT_COLS,
    orderBy: 'createdAt',
    ascending: false,
    pageSize: 1000,
    timeoutMs: 8000
  });
  if (!Array.isArray(rows)) return null;
  if (startVer !== undefined && startVer !== _cacheVersion.products) return null;
  const normalized = rows.map(normalizeProductFromRow).filter(isValidProduct);
  _productsCache = normalized;
  _productsCacheTime = Date.now();
  return normalized;
}

async function fetchInvoicesFromSupabase(startVer) {
  const rows = await fetchPaginatedTable('invoices', {
    baseCols: INVOICE_BASE_COLS,
    extCols: INVOICE_EXT_COLS,
    orderBy: 'createdAt',
    ascending: false,
    pageSize: 500,
    timeoutMs: 8000
  });
  if (!Array.isArray(rows)) return null;
  if (startVer !== undefined && startVer !== _cacheVersion.invoices) return null;
  const normalized = rows.map(normalizeInvoiceFromRow);
  _invoicesCache = normalized;
  _invoicesCacheTime = Date.now();
  return normalized;
}

async function fetchReceiptsFromSupabase(startVer) {
  const rows = await fetchPaginatedTable('receipts', {
    baseCols: RECEIPT_BASE_COLS,
    extCols: RECEIPT_EXT_COLS,
    orderBy: 'createdAt',
    ascending: false,
    pageSize: 1000,
    timeoutMs: 8000
  });
  if (!Array.isArray(rows)) return null;
  if (startVer !== undefined && startVer !== _cacheVersion.receipts) return null;
  const normalized = rows.map(normalizeReceiptFromRow);
  _receiptsCache = normalized;
  _receiptsCacheTime = Date.now();
  return normalized;
}

async function fetchCustomersFromSupabase(startVer) {
  const rows = await fetchPaginatedTable('customers', {
    baseCols: CUSTOMER_BASE_COLS,
    extCols: CUSTOMER_EXT_COLS,
    orderBy: 'name',
    ascending: true,
    pageSize: 1000,
    timeoutMs: 15000
  });
  if (!Array.isArray(rows)) return null;
  if (startVer !== undefined && startVer !== _cacheVersion.customers) return null;
  _customersCache = rows;
  _customersCacheTime = Date.now();
  return rows;
}

async function fetchSuppliersFromSupabase(startVer) {
  const rows = await fetchPaginatedTable('suppliers', {
    baseCols: SUPPLIER_BASE_COLS,
    extCols: SUPPLIER_EXT_COLS,
    orderBy: 'name',
    ascending: true,
    pageSize: 1000,
    timeoutMs: 15000
  });
  if (!Array.isArray(rows)) return null;
  if (startVer !== undefined && startVer !== _cacheVersion.suppliers) return null;
  const clean = filterCleanSuppliers(rows);
  _suppliersCache = clean;
  _suppliersCacheTime = Date.now();
  return clean;
}

async function fetchWarrantiesFromSupabase(startVer) {
  const rows = await fetchPaginatedTable('warranties', {
    baseCols: WARRANTY_COLS,
    orderBy: 'warrantyNumber',
    ascending: false,
    pageSize: 1000,
    timeoutMs: 8000
  });
  if (!Array.isArray(rows)) return null;
  if (startVer !== undefined && startVer !== _cacheVersion.warranties) return null;
  _warrantiesCache = rows;
  _warrantiesCacheTime = Date.now();
  return rows;
}

const SETTINGS_GROUP_IDS = [
  'general',
  'store_config',
  'orders',
  'restock_alerts',
  'sync_meta',
  'sync_customers_meta',
  'sync_suppliers_meta',
  'sync_invoices_meta',
  'sync_vouchers_meta',
  'sync_health_status',
  'trusted_devices',
  'audit_logs',
  'auth_sessions',
  'receipt_checks_map'
];

async function fetchSettingsGroupFromSupabase() {
  const sb = getSb();
  if (!sb) return {};
  const verSettings = _cacheVersion.settings;
  const verStoreCfg = _cacheVersion.storeConfig;
  const verOrders = _cacheVersion.orders;
  const verRestock = _cacheVersion.restockAlerts;
  const verDevices = _cacheVersion.trustedDevices;
  const verAudit = _cacheVersion.auditLogs;
  const verSessions = _cacheVersion.authSessions;
  const verReceiptChecks = _cacheVersion.receiptChecks;

  const { data: rows, error } = await withTimeout(
    sb.from('settings').select('id,data').in('id', SETTINGS_GROUP_IDS),
    6000
  );
  if (error) throw new Error(error.message);

  const map = new Map((rows || []).map(r => [r.id, r.data]));
  const updatedKeys = [];

  if (map.has('general') && map.get('general') && typeof map.get('general') === 'object') {
    if (verSettings === _cacheVersion.settings) {
      _settingsCache = { ...map.get('general') };
      _settingsCacheTime = Date.now();
      updatedKeys.push('settings');
    }
  } else if (_settingsCache === null) {
    _settingsCache = {};
    _settingsCacheTime = Date.now();
  }

  if (map.has('store_config') && map.get('store_config') && typeof map.get('store_config') === 'object') {
    if (verStoreCfg === _cacheVersion.storeConfig) {
      _storeConfigCache = map.get('store_config');
      _storeConfigCacheTime = Date.now();
      updatedKeys.push('store_config');
    }
  } else if (_storeConfigCache === null) {
    _storeConfigCache = {};
    _storeConfigCacheTime = Date.now();
  }

  if (map.has('orders') && Array.isArray(map.get('orders'))) {
    if (verOrders === _cacheVersion.orders) {
      _ordersCache = mergeOrdersList(_ordersCache || [], map.get('orders'));
      _ordersCacheTime = Date.now();
      updatedKeys.push('orders:' + _ordersCache.length);
    }
  } else if (_ordersCache === null) {
    _ordersCache = [];
    _ordersCacheTime = Date.now();
  }

  if (map.has('restock_alerts') && Array.isArray(map.get('restock_alerts'))) {
    if (verRestock === _cacheVersion.restockAlerts) {
      _restockAlertsCache = map.get('restock_alerts');
      _restockAlertsCacheTime = Date.now();
      updatedKeys.push('restock_alerts:' + _restockAlertsCache.length);
    }
  } else if (_restockAlertsCache === null) {
    _restockAlertsCache = [];
    _restockAlertsCacheTime = Date.now();
  }

  if (map.get('sync_meta')) _syncMetaCache.products = map.get('sync_meta');
  if (map.get('sync_customers_meta')) _syncMetaCache.customers = map.get('sync_customers_meta');
  if (map.get('sync_suppliers_meta')) _syncMetaCache.suppliers = map.get('sync_suppliers_meta');
  if (map.get('sync_invoices_meta')) _syncMetaCache.invoices = map.get('sync_invoices_meta');
  if (map.get('sync_vouchers_meta')) _syncMetaCache.vouchers = map.get('sync_vouchers_meta');
  if (map.get('sync_health_status') && typeof map.get('sync_health_status') === 'object') {
    Object.assign(_syncHealthCache, map.get('sync_health_status'));
  }

  if (map.has('trusted_devices') && Array.isArray(map.get('trusted_devices'))) {
    if (verDevices === _cacheVersion.trustedDevices) {
      _trustedDevicesCache = map.get('trusted_devices');
      _trustedDevicesCacheTime = Date.now();
      updatedKeys.push('trusted_devices:' + _trustedDevicesCache.length);
    }
  } else if (_trustedDevicesCache === null) {
    _trustedDevicesCache = [];
    _trustedDevicesCacheTime = Date.now();
  }

  if (map.has('audit_logs') && Array.isArray(map.get('audit_logs'))) {
    if (verAudit === _cacheVersion.auditLogs) {
      _auditLogsCache = map.get('audit_logs');
      _auditLogsCacheTime = Date.now();
      updatedKeys.push('audit_logs:' + _auditLogsCache.length);
    }
  } else if (_auditLogsCache === null) {
    _auditLogsCache = [];
    _auditLogsCacheTime = Date.now();
  }

  if (map.has('auth_sessions') && Array.isArray(map.get('auth_sessions'))) {
    if (verSessions === _cacheVersion.authSessions) {
      _authSessionsCache = map.get('auth_sessions');
      _authSessionsCacheTime = Date.now();
    }
  } else if (_authSessionsCache === null) {
    _authSessionsCache = [];
    _authSessionsCacheTime = Date.now();
  }

  if (map.has('receipt_checks_map') && map.get('receipt_checks_map') && typeof map.get('receipt_checks_map') === 'object') {
    if (verReceiptChecks === _cacheVersion.receiptChecks) {
      _receiptChecksCache = { ...map.get('receipt_checks_map') };
      _receiptChecksCacheTime = Date.now();
      updatedKeys.push('receipt_checks_map:' + Object.keys(_receiptChecksCache).length);
    }
  } else if (_receiptChecksCache === null) {
    _receiptChecksCache = {};
    _receiptChecksCacheTime = Date.now();
  }

  return { updatedKeys };
}

// دوال تقليص الحقول الثقيلة للقوائم العامة (List Slimming)
function slimProductForList(p, { full = false } = {}) {
  if (!p || full) return p;
  const desc = typeof p.description === 'string' ? p.description : '';
  const truncated = desc.length > 200;
  return {
    ...p,
    description: truncated ? desc.slice(0, 200) + '...' : desc,
    ...(truncated ? { _descTruncated: true } : {})
  };
}

function slimCustomerForList(c, { includeHistory = false } = {}) {
  if (!c) return c;
  if (includeHistory) return c;
  const { balanceHistory, ...rest } = c;
  return rest;
}

function slimInvoiceForList(inv, { light = false } = {}) {
  if (!inv || !light) return inv;
  const { items, ...rest } = inv;
  return {
    ...rest,
    itemsCount: Array.isArray(items) ? items.length : (inv.summary?.itemsCount || 0)
  };
}

const DEFAULT_CHECKS_POLICY_START_AT = '2026-12-27T00:00:00.000Z';

function getChecksPolicyStartAt() {
  const configured = _settingsCache && _settingsCache.checksPolicyStartAt;
  if (configured && !isNaN(new Date(configured).getTime())) {
    return String(configured);
  }
  return DEFAULT_CHECKS_POLICY_START_AT;
}

function isCheckVoucher(r) {
  if (!r) return false;
  const pm = String(r.paymentMethod || '').toLowerCase();
  return pm === 'check' || pm === 'mixed' || (Number(r.checkAmount) > 0);
}

function isVoucherCheckMandatory(r) {
  if (!isCheckVoucher(r)) return false;
  if (r.voucherType === 'payment' || r.typeCode === 'P') {
    // الإلزام على سندات القبض (والمختلط) التي تتكون من شيكات من اليوم فصاعداً
    return false;
  }
  const createdTs = new Date(r.createdAt || Date.now()).getTime();
  const policyTs = new Date(getChecksPolicyStartAt()).getTime();
  if (isNaN(createdTs) || isNaN(policyTs)) return false;
  return createdTs >= policyTs;
}

function sanitizeCheckRecord(ch, fallback = {}) {
  if (!ch || typeof ch !== 'object') return null;
  const rawFileName = String(ch.fileName || '').trim();
  const safeFileName = /^chk-[a-zA-Z0-9_-]+\.webp$/.test(rawFileName) ? rawFileName : '';
  const rawThumbFileName = String(ch.thumbFileName || '').trim();
  const safeThumbFileName = /^chk-[a-zA-Z0-9_-]+\.webp$/.test(rawThumbFileName) ? rawThumbFileName : '';

  const safeImgUrl = String(ch.imageUrl || '').trim();
  const safeThumbUrl = String(ch.thumbUrl || '').trim();
  const inlineDataUrl = (typeof ch.inlineDataUrl === 'string' && ch.inlineDataUrl.startsWith('data:image/')) ? ch.inlineDataUrl : '';
  const thumbDataUrl = (typeof ch.thumbDataUrl === 'string' && ch.thumbDataUrl.startsWith('data:image/')) ? ch.thumbDataUrl : '';

  const hasValidImage = Boolean(
    safeFileName ||
    safeImgUrl.startsWith('/api/checks/image/') ||
    safeImgUrl.startsWith('data:image/') ||
    inlineDataUrl
  );
  if (!hasValidImage) return null;

  const finalImageUrl = safeImgUrl.startsWith('/api/checks/image/')
    ? safeImgUrl
    : (safeFileName ? `/api/checks/image/${safeFileName}` : (safeImgUrl.startsWith('data:image/') ? safeImgUrl : inlineDataUrl));
  const finalThumbUrl = safeThumbUrl.startsWith('/api/checks/image/')
    ? safeThumbUrl
    : (safeThumbFileName ? `/api/checks/image/${safeThumbFileName}` : (safeThumbUrl.startsWith('data:image/') ? safeThumbUrl : (thumbDataUrl || finalImageUrl)));

  return {
    id: String(ch.id || `CHK-${Date.now()}-${Math.round(Math.random() * 1e5)}`),
    receiptId: String(ch.receiptId || fallback.receiptId || ''),
    checkNumber: String(ch.checkNumber || '').trim().slice(0, 64),
    bankName: String(ch.bankName || '').trim().slice(0, 120),
    dueDate: String(ch.dueDate || '').trim().slice(0, 20),
    amount: Math.max(0, Number(ch.amount) || 0),
    notes: String(ch.notes || '').trim().slice(0, 300),
    fileName: safeFileName,
    thumbFileName: safeThumbFileName,
    imageUrl: finalImageUrl,
    thumbUrl: finalThumbUrl,
    ...(inlineDataUrl ? { inlineDataUrl } : {}),
    ...(thumbDataUrl ? { thumbDataUrl } : {}),
    sizeBytes: Math.max(0, parseInt(ch.sizeBytes, 10) || 0),
    originalSizeBytes: Math.max(0, parseInt(ch.originalSizeBytes, 10) || 0),
    width: Math.max(0, parseInt(ch.width, 10) || 0),
    height: Math.max(0, parseInt(ch.height, 10) || 0),
    format: String(ch.format || 'webp').toLowerCase().slice(0, 12),
    storage: String(ch.storage || (safeFileName ? 'local' : 'inline')).slice(0, 20),
    uploadedBy: String(ch.uploadedBy || fallback.uploadedBy || '').trim().slice(0, 100),
    uploadedAt: ch.uploadedAt || new Date().toISOString()
  };
}

function getReceiptChecksSync(receiptId) {
  if (!receiptId || !_receiptChecksCache || typeof _receiptChecksCache !== 'object') return [];
  const list = _receiptChecksCache[String(receiptId)];
  return Array.isArray(list) ? list : [];
}

function enrichReceiptWithChecks(r, { stripInline = false } = {}) {
  if (!r) return r;
  const rawChecks = getReceiptChecksSync(r.id);
  const checks = stripInline
    ? rawChecks.map(c => {
        if (!c || (!c.inlineDataUrl && !c.thumbDataUrl)) return c;
        const { inlineDataUrl, ...rest } = c;
        // احتفظ بـ thumbDataUrl فقط إذا كان imageUrl ليس مسار خادم
        return rest;
      })
    : rawChecks;
  const isCheck = isCheckVoucher(r);
  const mandatory = isVoucherCheckMandatory(r);
  return {
    ...r,
    checks,
    checksCount: checks.length,
    hasChecks: checks.length > 0,
    isCheckVoucher: isCheck,
    checksRequired: mandatory,
    needsCheckImages: Boolean(mandatory && checks.length === 0)
  };
}

async function persistReceiptChecksMap(mapObj) {
  const sb = getSb();
  if (!sb) {
    return { success: true, localOnly: true };
  }
  try {
    const { error } = await withTimeout(
      sb.from('settings').upsert({ id: 'receipt_checks_map', data: mapObj }, { onConflict: 'id' }),
      10000
    );
    if (error) {
      return { success: false, error: error.message || String(error) };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err && err.message ? err.message : String(err) };
  }
}

function slimReceiptForList(r, { full = false } = {}) {
  if (!r) return r;
  const enriched = enrichReceiptWithChecks(r, { stripInline: !full });
  if (full) return enriched;
  const desc = typeof enriched.description === 'string' ? enriched.description : '';
  const notes = typeof enriched.notes === 'string' ? enriched.notes : '';
  if (desc.length <= 240 && notes.length <= 240) return enriched;
  return {
    ...enriched,
    description: desc.length > 240 ? desc.slice(0, 240) + '...' : desc,
    notes: notes.length > 240 ? notes.slice(0, 240) + '...' : notes
  };
}

function isValidProduct(p) {
  if (!p || !p.name) return false;
  if (p.isSuspended || (p.name && (p.name.includes("ملغي") || p.name.includes("مجمد")))) return false;
  return true;
}

const dataStore = {
  isInitialized() {
    return _initialized;
  },

  async ensureInitialized() {
    if (_initialized) return true;
    if (_initInFlight) {
      await _initInFlight.catch(() => {});
      return _initialized;
    }
    if (!_initPromise) {
      _initPromise = this.initFromSupabase().catch(err => {
        console.warn('⚠️ ensureInitialized error:', err.message);
      });
    }
    await _initPromise;
    return _initialized;
  },

  clearAllCaches() {
    bumpCacheVersion('products');
    bumpCacheVersion('invoices');
    bumpCacheVersion('receipts');
    bumpCacheVersion('customers');
    bumpCacheVersion('suppliers');
    bumpCacheVersion('warranties');
    _productsCache = [];
    _productsCacheTime = Date.now();
    _invoicesCache = [];
    _invoicesCacheTime = Date.now();
    _receiptsCache = [];
    _receiptsCacheTime = Date.now();
    _customersCache = [];
    _customersCacheTime = Date.now();
    _suppliersCache = [];
    _suppliersCacheTime = Date.now();
    _warrantiesCache = [];
    _warrantiesCacheTime = Date.now();
  },

  // المنتجات - SWR فوري من الذاكرة مع تحديث غير معطل بالخلفية من جدول products فقط
  async getProductsAsync(force = false) {
    const res = await swrFetch({
      key: 'products',
      getCache: () => _productsCache,
      getTime: () => _productsCacheTime,
      ttlMs: CACHE_TTL_MS,
      force,
      fetcher: fetchProductsFromSupabase
    });
    return Array.isArray(res) ? res.filter(isValidProduct) : this.getProducts();
  },

  async getProductByIdAsync(id) {
    const targetId = String(id || '').trim();
    if (!targetId) return null;
    const cached = this.getProductById(targetId);
    if (cached && !cached._descTruncated) return cached;
    const sb = getSb();
    if (sb) {
      try {
        const { data, error } = await withTimeout(
          sb.from('products').select(PRODUCT_COLS).eq('id', targetId).maybeSingle(),
          5000
        );
        if (!error && data) {
          return normalizeProductFromRow(data);
        }
      } catch (err) {
        console.warn('⚠️ getProductByIdAsync error:', err.message);
      }
    }
    return cached || null;
  },

  async queryProductsPaginated({ page = 1, limit = 50, search = '', category = '', brand = '', inStock = false, full = false, direct = false } = {}) {
    const safePage = Math.max(1, parseInt(page) || 1);
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit) || 50));
    const qStr = String(search || '').trim();
    const catStr = String(category || '').trim();
    const brandStr = String(brand || '').trim();

    const sb = getSb();
    if (direct && sb) {
      try {
        const from = (safePage - 1) * safeLimit;
        const to = from + safeLimit - 1;
        let query = sb
          .from('products')
          .select(PRODUCT_COLS, { count: 'exact' })
          .eq('isSuspended', false);
        if (catStr) query = query.or(`category.eq.${catStr},subcategory.eq.${catStr}`);
        if (brandStr) query = query.or(`brand.eq.${brandStr},brandAr.eq.${brandStr}`);
        if (inStock) query = query.gt('stock', 0);
        if (qStr) {
          const esc = qStr.replace(/[%_]/g, '');
          query = query.or(`name.ilike.%${esc}%,code.ilike.%${esc}%,barcode.ilike.%${esc}%`);
        }
        query = query.order('createdAt', { ascending: false }).range(from, to);
        const { data, error, count } = await withTimeout(query, 6000);
        if (!error && Array.isArray(data)) {
          const items = data.map(normalizeProductFromRow).filter(isValidProduct).map(p => slimProductForList(p, { full }));
          const total = typeof count === 'number' ? count : items.length;
          return {
            items,
            pagination: {
              page: safePage,
              limit: safeLimit,
              total,
              totalPages: Math.max(1, Math.ceil(total / safeLimit)),
              hasMore: (from + items.length) < total
            }
          };
        }
      } catch (err) {
        console.warn('⚠️ queryProductsPaginated direct fallback:', err.message);
      }
    }

    let list = await this.getProductsAsync();
    if (catStr) {
      const lc = catStr.toLowerCase();
      list = list.filter(p => String(p.category || '').toLowerCase() === lc || String(p.mainCategory || '').toLowerCase() === lc);
    }
    if (brandStr) {
      const lb = brandStr.toLowerCase();
      list = list.filter(p => String(p.brand || '').toLowerCase() === lb || String(p.brandAr || '').toLowerCase() === lb);
    }
    if (inStock) {
      list = list.filter(p => (parseInt(p.stock) || 0) > 0);
    }
    if (qStr) {
      const lq = qStr.toLowerCase();
      list = list.filter(p =>
        String(p.name || '').toLowerCase().includes(lq) ||
        String(p.code || '').toLowerCase().includes(lq) ||
        String(p.barcode || '').toLowerCase().includes(lq) ||
        String(p.brand || '').toLowerCase().includes(lq)
      );
    }
    const total = list.length;
    const start = (safePage - 1) * safeLimit;
    const items = list.slice(start, start + safeLimit).map(p => slimProductForList(p, { full }));
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        hasMore: (start + items.length) < total
      }
    };
  },

  getProducts() {
    if (Array.isArray(_productsCache)) {
      return _productsCache.filter(isValidProduct);
    }
    return [];
  },

  isCacheStale(maxAgeMs = 60000) {
    return !_productsCache || (Date.now() - _productsCacheTime) > maxAgeMs;
  },

  // تحديث الذاكرة المؤقتة دون مسح البيانات المتزامنة
  _invalidateCache() {
    _productsCacheTime = 0;
  },

  getProductById(id) {
    const products = this.getProducts();
    return products.find(p => p.id === id);
  },

  async saveProduct(productData) {
    const rawProducts = typeof this.getProductsAsync === 'function' ? await this.getProductsAsync() : this.getProducts();
    const products = rawProducts.map(p => ({ ...p }));
    let product;

    // معالجة مصفوفة الصور ودعم إضافة أكثر من صورة للصنف
    let images = [];
    if (Array.isArray(productData.images)) {
      images = productData.images.filter(img => typeof img === 'string' && img.trim() !== '');
    } else if (typeof productData.images === 'string' && productData.images.trim()) {
      try {
        const parsed = JSON.parse(productData.images);
        if (Array.isArray(parsed)) images = parsed.filter(img => typeof img === 'string' && img.trim() !== '');
        else images = [productData.images.trim()];
      } catch (e) {
        images = [productData.images.trim()];
      }
    }
    if (images.length === 0 && productData.image && typeof productData.image === 'string' && productData.image.trim()) {
      images = [productData.image.trim()];
    }
    const defaultPlaceholder = "https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80";
    const primaryImage = images.length > 0 ? images[0] : (productData.image || defaultPlaceholder);

    if (productData.id) {
      // تعديل
      const index = products.findIndex(p => p.id === productData.id);
      if (index !== -1) {
        let finalBrand = productData.brand || products[index].brand;
        let finalBrandAr = productData.brandAr || products[index].brandAr;
        if (!finalBrand || finalBrand === 'أخرى') {
          const detected = detectBrand(productData.name || products[index].name);
          finalBrand = detected.brand;
          finalBrandAr = detected.brandAr;
        }
        const incomingDesc = (productData._descTruncated || productData.description === undefined)
          ? (products[index].description || '')
          : productData.description;
        const { _descTruncated, ...cleanProductData } = productData;
        const preserveExistingImage = (productData.image === undefined && productData.images === undefined);
        const resolvedPrimaryImage = preserveExistingImage ? (products[index].image || primaryImage) : primaryImage;
        const resolvedImages = preserveExistingImage
          ? (Array.isArray(products[index].images) && products[index].images.length > 0 ? products[index].images : [resolvedPrimaryImage])
          : (images.length > 0 ? images : [resolvedPrimaryImage]);
        const resolvedThumb = preserveExistingImage
          ? (productData.thumb || products[index].thumb || deriveProductThumbUrl(resolvedPrimaryImage))
          : (productData.thumb || deriveProductThumbUrl(resolvedPrimaryImage));
        product = {
          ...products[index],
          ...cleanProductData,
          description: incomingDesc,
          brand: finalBrand,
          brandAr: finalBrandAr,
          costPrice: parseFloat(productData.costPrice) || 0,
          sellPrice: parseFloat(productData.sellPrice) || 0,
          stock: parseInt(productData.stock) || 0,
          image: resolvedPrimaryImage,
          thumb: resolvedThumb,
          images: resolvedImages,
          updatedAt: new Date().toISOString()
        };
        products[index] = product;
      }
    }

    if (!product) {
      // إضافة جديد
      let finalBrand = productData.brand;
      let finalBrandAr = productData.brandAr;
      if (!finalBrand || finalBrand === 'أخرى') {
        const detected = detectBrand(productData.name);
        finalBrand = detected.brand;
        finalBrandAr = detected.brandAr;
      }
      product = {
        id: "prod-" + Date.now(),
        code: productData.code || "PRD-" + Math.floor(100 + Math.random() * 900),
        barcode: productData.barcode ? String(productData.barcode).trim() : "",
        name: productData.name,
        brand: finalBrand,
        brandAr: finalBrandAr,
        mainCategory: productData.mainCategory || "أجهزة كهربائية كبيرة",
        category: productData.category || "عام",
        costPrice: parseFloat(productData.costPrice) || 0,
        sellPrice: parseFloat(productData.sellPrice) || 0,
        stock: parseInt(productData.stock) || 0,
        image: primaryImage,
        thumb: productData.thumb || deriveProductThumbUrl(primaryImage),
        images: images.length > 0 ? images : [primaryImage],
        description: productData.description || "",
        createdAt: new Date().toISOString()
      };
      products.unshift(product);
    }

    if (getSb()) {
      const res = await syncProductToSupabase(product);
      if (!res.success) {
        throw new Error('تعذر حفظ المنتج في قاعدة البيانات الدائمة (Supabase): ' + res.error);
      }
    }
    bumpCacheVersion('products');
    _productsCache = products;
    _productsCacheTime = Date.now();
    safeNotifyStoreServers('saveProduct');
    return product;
  },

  async deleteProduct(id) {
    const products = typeof this.getProductsAsync === 'function' ? await this.getProductsAsync() : this.getProducts();
    const toDelete = products.find(p => p.id === id);
    if (!toDelete) return false;
    if (getSb()) {
      const res = await deleteProductFromSupabase(id);
      if (!res.success) {
        throw new Error('تعذر حذف المنتج من قاعدة البيانات الدائمة (Supabase): ' + res.error);
      }
    }
    bumpCacheVersion('products');
    const filtered = products.filter(p => p.id !== id);
    _productsCache = filtered;
    _productsCacheTime = Date.now();
    safeNotifyStoreServers('deleteProduct');
    return true;
  },

  // تنظيف وحذف جميع الأصناف المجمدة والملغية
  async purgeSuspendedProducts() {
    const products = typeof this.getProductsAsync === 'function' ? await this.getProductsAsync() : this.getProducts();
    const suspended = products.filter(p => p.isSuspended || (p.name && (p.name.includes('ملغي') || p.name.includes('مجمد'))));
    const ids = suspended.map(p => String(p.id));
    let deletedFromCloud = 0;
    const sb = getSb();
    if (sb && ids.length > 0) {
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const { error } = await withTimeout(sb.from('products').delete().in('id', chunk), 8000);
        if (error) {
          throw new Error('تعذر حذف الأصناف المجمدة من قاعدة البيانات الدائمة (Supabase): ' + error.message);
        }
        deletedFromCloud += chunk.length;
      }
    }
    bumpCacheVersion('products');
    const cleanList = products.filter(p => !p.isSuspended && !(p.name && (p.name.includes('ملغي') || p.name.includes('مجمد'))));
    _productsCache = cleanList;
    _productsCacheTime = Date.now();
    safeNotifyStoreServers('purgeSuspendedProducts');
    return { success: true, purgedCount: ids.length, deletedFromCloud, activeCount: cleanList.length };
  },

  // خصم الكميات المباعة من المخزون عند إنشاء فاتورة
  async deductStockForInvoice(items, editorName) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const rawProducts = typeof this.getProductsAsync === 'function' ? await this.getProductsAsync() : this.getProducts();
    const products = rawProducts.map(p => ({ ...p }));
    const now = new Date().toISOString();
    const modifiedProducts = [];

    items.forEach(item => {
      const prodId = item.productId || item.id;
      const qty = Math.max(1, parseInt(item.quantity) || 1);
      const index = products.findIndex(p => p.id === prodId);
      if (index !== -1) {
        const currentStock = parseInt(products[index].stock) || 0;
        products[index].stock = Math.max(0, currentStock - qty);
        products[index].lastStockUpdate = now;
        products[index].lastStockEditor = editorName ? `فاتورة (${editorName.trim()})` : 'فاتورة مبيعات';
        modifiedProducts.push(products[index]);
      }
    });

    if (modifiedProducts.length > 0) {
      if (getSb()) {
        const res = await upsertRowsSafe('products', modifiedProducts, mapProductRow, 100);
        if (!res.success) {
          throw new Error('تعذر تحديث خصم المخزون في قاعدة البيانات الدائمة (Supabase): ' + res.error);
        }
      }
      bumpCacheVersion('products');
      _productsCache = products;
      _productsCacheTime = Date.now();
      safeNotifyStoreServers('deductStockForInvoice');
    }
    return modifiedProducts;
  },

  // زيادة كميات المخزون عند إنشاء فاتورة مشتريات / توريد
  async addStockForPurchaseInvoice(items, editorName) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const rawProducts = typeof this.getProductsAsync === 'function' ? await this.getProductsAsync() : this.getProducts();
    const products = rawProducts.map(p => ({ ...p }));
    const now = new Date().toISOString();
    const modifiedProducts = [];

    items.forEach(item => {
      const prodId = item.productId || item.id;
      const qty = Math.max(1, parseInt(item.quantity) || 1);
      const index = products.findIndex(p => p.id === prodId);
      if (index !== -1) {
        const currentStock = parseInt(products[index].stock) || 0;
        products[index].stock = currentStock + qty;
        // تحديث سعر التكلفة إذا ورد بسعر جديد
        if (item.costPrice && parseFloat(item.costPrice) > 0) {
          products[index].costPrice = parseFloat(item.costPrice);
        }
        products[index].lastStockUpdate = now;
        products[index].lastStockEditor = editorName ? `فاتورة مشتريات (${editorName.trim()})` : 'فاتورة مشتريات وتوريد';
        modifiedProducts.push(products[index]);
      }
    });

    if (modifiedProducts.length > 0) {
      if (getSb()) {
        const res = await upsertRowsSafe('products', modifiedProducts, mapProductRow, 100);
        if (!res.success) {
          throw new Error('تعذر حفظ زيادة المخزون في قاعدة البيانات الدائمة (Supabase): ' + res.error);
        }
      }
      bumpCacheVersion('products');
      _productsCache = products;
      _productsCacheTime = Date.now();
      safeNotifyStoreServers('addStockForPurchaseInvoice');
    }
    return modifiedProducts;
  },

  // الفواتير — SWR فوري + استعلام مباشر بأعمدة محددة وPagination من جدول invoices
  async getInvoicesAsync(force = false) {
    const res = await swrFetch({
      key: 'invoices',
      getCache: () => _invoicesCache,
      getTime: () => _invoicesCacheTime,
      ttlMs: LIST_CACHE_TTL_MS,
      force,
      fetcher: fetchInvoicesFromSupabase
    });
    return Array.isArray(res) ? res : this.getInvoices();
  },

  async getInvoiceByIdAsync(id) {
    const cached = this.getInvoiceById(id);
    if (cached) return cached;
    const sb = getSb();
    if (sb) {
      try {
        const useExt = !_useBaseSchema.invoices;
        const cols = useExt ? INVOICE_EXT_COLS : INVOICE_BASE_COLS;
        let query = sb.from('invoices').select(cols).eq('id', String(id)).maybeSingle();
        let { data, error } = await withTimeout(query, 5000);
        if (error && useExt && isMissingColumnError(error)) {
          _useBaseSchema.invoices = true;
          warnMissingSchemaOnce('invoices');
          ({ data, error } = await withTimeout(
            sb.from('invoices').select(INVOICE_BASE_COLS).eq('id', String(id)).maybeSingle(),
            5000
          ));
        }
        if (!error && data) return normalizeInvoiceFromRow(data);
      } catch (err) {
        console.warn('⚠️ getInvoiceByIdAsync error:', err.message);
      }
    }
    return null;
  },

  async queryInvoicesPaginated({ page = 1, limit = 50, type = 'all', search = '', from = '', to = '', sortOrder = 'desc', light = false, direct = false } = {}) {
    const safePage = Math.max(1, parseInt(page) || 1);
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit) || 50));
    const qStr = String(search || '').trim();
    const fStr = String(type || 'all').trim().toLowerCase();
    const fromStr = String(from || '').trim();
    const toStr = String(to || '').trim();
    const ascending = String(sortOrder || 'desc').toLowerCase() === 'asc';

    const sb = getSb();
    if (direct && sb) {
      try {
        const fromIdx = (safePage - 1) * safeLimit;
        const toIdx = fromIdx + safeLimit - 1;
        const useExt = !_useBaseSchema.invoices;
        const cols = light
          ? (useExt ? INVOICE_LIST_EXT_COLS : INVOICE_LIST_BASE_COLS)
          : (useExt ? INVOICE_EXT_COLS : INVOICE_BASE_COLS);

        let query = sb.from('invoices').select(cols, { count: 'exact' });
        if (fStr === 'quotation') query = query.eq('isQuotation', true);
        else if (fStr === 'purchase') query = query.eq('invoiceType', 'purchase');
        else if (fStr === 'sales') query = query.eq('invoiceType', 'sales').eq('isQuotation', false);
        else if (fStr === 'returns') query = query.in('invoiceType', ['sales_return', 'purchase_return']);
        else if (fStr === 'installments') query = query.in('paymentMethod', ['installments', 'credit']);

        if (fromStr) query = query.gte('createdAt', fromStr + 'T00:00:00.000Z');
        if (toStr) query = query.lte('createdAt', toStr + 'T23:59:59.999Z');
        if (qStr) {
          const esc = qStr.replace(/[%_]/g, '');
          query = query.or(`customerName.ilike.%${esc}%,employeeName.ilike.%${esc}%,customerPhone.ilike.%${esc}%,id.ilike.%${esc}%`);
        }

        query = query.order('createdAt', { ascending }).range(fromIdx, toIdx);
        let { data, error, count } = await withTimeout(query, 6000);
        if (error && useExt && isMissingColumnError(error)) {
          _useBaseSchema.invoices = true;
          warnMissingSchemaOnce('invoices');
          const fallbackCols = light ? INVOICE_LIST_BASE_COLS : INVOICE_BASE_COLS;
          let retryQ = sb.from('invoices').select(fallbackCols, { count: 'exact' })
            .order('createdAt', { ascending }).range(fromIdx, toIdx);
          ({ data, error, count } = await withTimeout(retryQ, 6000));
        }
        if (!error && Array.isArray(data)) {
          const items = data.map(normalizeInvoiceFromRow).map(inv => slimInvoiceForList(inv, { light }));
          const total = typeof count === 'number' ? count : items.length;
          return {
            items,
            pagination: {
              page: safePage,
              limit: safeLimit,
              total,
              totalPages: Math.max(1, Math.ceil(total / safeLimit)),
              hasMore: (fromIdx + items.length) < total
            }
          };
        }
      } catch (err) {
        console.warn('⚠️ queryInvoicesPaginated direct fallback:', err.message);
      }
    }

    let list = [...(await this.getInvoicesAsync())];
    if (fStr && fStr !== 'all') {
      const isSales = i => !i.isQuotation && i.invoiceType !== 'quotation' && i.invoiceType !== 'purchase' && i.typeCode !== 'H' && i.invoiceType !== 'sales_return' && i.typeCode !== 'S' && i.invoiceType !== 'purchase_return' && i.typeCode !== 'M';
      if (fStr === 'sales') list = list.filter(isSales);
      else if (fStr === 'sales_cash') list = list.filter(i => isSales(i) && String(i.paymentMethod || 'cash').toLowerCase() === 'cash' && !(Number(i.checkAmount) > 0));
      else if (fStr === 'purchase') list = list.filter(i => i.invoiceType === 'purchase' || i.typeCode === 'H');
      else if (fStr === 'returns') list = list.filter(i => i.invoiceType === 'sales_return' || i.invoiceType === 'purchase_return' || i.typeCode === 'S' || i.typeCode === 'M');
      else if (fStr === 'quotation') list = list.filter(i => i.isQuotation || i.invoiceType === 'quotation');
      else if (fStr === 'installments') list = list.filter(i => isSales(i) && (i.paymentMethod === 'installments' || i.paymentMethod === 'credit'));
      else if (fStr === 'check') list = list.filter(i => !i.isQuotation && i.invoiceType !== 'quotation' && (i.paymentMethod === 'check' || i.paymentMethod === 'mixed' || Number(i.checkAmount) > 0));
      else if (fStr === 'shamel') list = list.filter(i => i.source === 'shamel_sync' || i.shamelId || i.shamelNo);
      else if (fStr === 'local') list = list.filter(i => i.source !== 'shamel_sync' && !i.shamelId);
    }
    if (fromStr || toStr) {
      list = list.filter(inv => {
        const d = String(inv.createdAt || '').substring(0, 10);
        if (fromStr && d && d < fromStr) return false;
        if (toStr && d && d > toStr) return false;
        return true;
      });
    }
    if (qStr) {
      const s = qStr.toLowerCase();
      list = list.filter(i =>
        String(i.invoiceNumber || '').toLowerCase().includes(s) ||
        String(i.customerName || '').toLowerCase().includes(s) ||
        String(i.partyName || '').toLowerCase().includes(s) ||
        String(i.partyCode || '').toLowerCase().includes(s) ||
        String(i.supplierName || '').toLowerCase().includes(s) ||
        String(i.customerSystemNumber || '').toLowerCase().includes(s) ||
        String(i.employeeName || '').toLowerCase().includes(s) ||
        String(i.customerPhone || '').includes(s)
      );
    }
    list.sort((a, b) => {
      const tA = new Date(a.createdAt || 0).getTime();
      const tB = new Date(b.createdAt || 0).getTime();
      return ascending ? (tA - tB) : (tB - tA);
    });

    const total = list.length;
    const start = (safePage - 1) * safeLimit;
    const items = list.slice(start, start + safeLimit).map(inv => slimInvoiceForList(inv, { light }));
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        hasMore: (start + items.length) < total
      }
    };
  },

  getInvoices() {
    return Array.isArray(_invoicesCache) ? _invoicesCache : [];
  },

  getInvoiceById(id) {
    const invoices = this.getInvoices();
    return invoices.find(inv => inv.id === id || inv.invoiceNumber === parseInt(id));
  },

  async createInvoice(invoiceData) {
    const invoices = this.getInvoices();
    const nextNumber = invoices.length > 0 ? Math.max(...invoices.map(i => i.invoiceNumber || 1000)) + 1 : 1001;

    const isQuotation = !!invoiceData.isQuotation || invoiceData.invoiceType === 'quotation';
    const invoiceType = isQuotation ? 'quotation' : (invoiceData.invoiceType === 'purchase' ? 'purchase' : 'sales');

    const invoice = {
      id: "INV-" + nextNumber,
      invoiceNumber: nextNumber,
      invoiceType,
      isQuotation,
      createdAt: new Date().toISOString(),
      employeeName: invoiceData.employeeName?.trim() || "غير محدد",
      customerName: invoiceData.customerName?.trim() || (isQuotation ? "عرض سعر لزبون" : (invoiceType === 'purchase' ? "مورد بضاعة" : "زبون نقدي")),
      customerPhone: invoiceData.customerPhone?.trim() || "",
      customerAddress: invoiceData.customerAddress?.trim() || "",
      customerId: invoiceData.customerId || null,
      customerSystemNumber: invoiceData.customerSystemNumber || '',
      notes: invoiceData.notes || "",
      items: invoiceData.items || [],
      summary: invoiceData.summary || {
        totalQuantity: 0,
        totalCost: 0,
        totalAmount: 0,
        totalProfit: 0,
        profitMarginPercentage: 0
      },
      paymentMethod: invoiceData.paymentMethod || "cash", // 'cash' or 'installments'
      installmentDetails: invoiceData.paymentMethod === 'installments' ? {
        downPayment: parseFloat(invoiceData.installmentDetails?.downPayment) || 0,
        remainingAmount: parseFloat(invoiceData.installmentDetails?.remainingAmount) || 0,
        duration: invoiceData.installmentDetails?.duration || "",
        durationValue: parseInt(invoiceData.installmentDetails?.durationValue, 10) || null,
        durationType: invoiceData.installmentDetails?.durationType || "months",
        installmentMarkup: parseFloat(invoiceData.installmentDetails?.installmentMarkup) || 0,
        eligibleInstallmentAmount: parseFloat(invoiceData.installmentDetails?.eligibleInstallmentAmount) || 0,
        baseTotalBeforeInstallment: parseFloat(invoiceData.installmentDetails?.baseTotalBeforeInstallment) || 0,
        markupApplied: Boolean(invoiceData.installmentDetails?.markupApplied),
        scheduleNotes: invoiceData.installmentDetails?.scheduleNotes || ""
      } : null,
      warrantyMonths: parseInt(invoiceData.warrantyMonths) || 12,
      warrantyId: null,
      warrantyNumber: null,
      telegramStatus: {
        sent: false,
        sentAt: null,
        error: null
      }
    };

    // إذا كان Supabase متصلاً، نتحقق من نجاح الحفظ السحابي أولاً لمنع حفظ وهمي
    bumpCacheVersion('invoices');
    if (getSb()) {
      const sbRes = await syncInvoiceToSupabase(invoice);
      if (!sbRes || !sbRes.success) {
        throw new Error('تعذر حفظ الفاتورة في قاعدة البيانات الدائمة: ' + (sbRes?.error || 'خطأ غير معروف'));
      }
    }

    invoices.unshift(invoice);
    _invoicesCache = invoices;
    _invoicesCacheTime = Date.now();

    // إذا كانت فاتورة مبيعات فعلية (وليست للعرض فقط وليست مشتريات)
    if (!isQuotation && invoice.invoiceType === 'sales') {
      if (invoice.customerName && invoice.customerName !== 'زبون نقدي') {
        const customers = this.getCustomers();
        const existing = customers.find(c => 
          (invoice.customerId && c.id === invoice.customerId) ||
          (invoice.customerSystemNumber && c.systemNumber === invoice.customerSystemNumber) ||
          (c.name && c.name.trim().toLowerCase() === invoice.customerName.trim().toLowerCase())
        );
        const remainingToAdd = (invoice.paymentMethod === 'installments' && invoice.installmentDetails?.remainingAmount) ? invoice.installmentDetails.remainingAmount : 0;
        if (existing) {
          invoice.previousCustomerBalance = existing.balance || 0;
          if (remainingToAdd > 0) {
            try {
              await this.adjustCustomerBalance(existing.id, remainingToAdd);
            } catch (balErr) {
              if (getSb()) { await deleteInvoiceFromSupabase(invoice.id); }
              throw new Error('تعذر تحديث رصيد العميل في قاعدة البيانات، تم التراجع عن حفظ الفاتورة: ' + balErr.message);
            }
          }
          invoice.customerId = existing.id;
          invoice.customerSystemNumber = existing.systemNumber;
          invoice.currentCustomerBalance = (existing.balance || 0) + remainingToAdd;
          if (invoice.customerAddress && !existing.address) {
            await this.saveCustomer({ id: existing.id, address: invoice.customerAddress });
          }
        } else {
          const newCust = await this.saveCustomer({
            name: invoice.customerName,
            phone: invoice.customerPhone || '',
            address: invoice.customerAddress || '',
            balance: remainingToAdd,
            notes: 'أضيف تلقائياً من فاتورة مبيعات #' + invoice.invoiceNumber
          });
          invoice.previousCustomerBalance = 0;
          invoice.customerId = newCust.id;
          invoice.customerSystemNumber = newCust.systemNumber;
          invoice.currentCustomerBalance = remainingToAdd;
        }
      }

      // توليد الكفالة تلقائياً لكل عملية بيع جديدة
      try {
        const warranty = await this.createWarrantyFromInvoice(invoice, {
          durationMonths: invoice.warrantyMonths,
          customerAddress: invoice.customerAddress
        });
        invoice.warrantyId = warranty.id;
        invoice.warrantyNumber = warranty.warrantyNumber;
      } catch (warErr) {
        console.error('Error auto-generating warranty for invoice:', warErr.message);
      }

      if (getSb()) {
        const postRes = await syncInvoiceToSupabase(invoice);
        if (!postRes || !postRes.success) {
          throw new Error('تعذر تحديث بيانات الفاتورة بعد الكفالة في قاعدة البيانات الدائمة (Supabase): ' + (postRes?.error || 'خطأ غير معروف'));
        }
      }
      bumpCacheVersion('invoices');
      _invoicesCache = invoices;
      _invoicesCacheTime = Date.now();
    }

    return invoice;
  },

  async convertQuotationToSalesInvoice(invoiceId, employeeName = 'مسؤول المبيعات') {
    const invoices = this.getInvoices();
    const idx = invoices.findIndex(i => i.id === invoiceId || String(i.invoiceNumber) === String(invoiceId));
    if (idx === -1) {
      throw new Error('الفاتورة غير موجودة');
    }

    const inv = invoices[idx];
    if (!inv.isQuotation && inv.invoiceType !== 'quotation') {
      throw new Error('هذه الفاتورة معتمدة مسبقاً وليست للعرض فقط');
    }

    // 1. التحقق من الحفظ السحابي أولاً قبل أي خصم للمخزون أو الأرصدة
    inv.isQuotation = false;
    inv.invoiceType = 'sales';
    inv.convertedAt = new Date().toISOString();
    inv.convertedBy = employeeName;

    if (getSb()) {
      const sbRes = await syncInvoiceToSupabase(inv);
      if (!sbRes || !sbRes.success) {
        throw new Error('تعذر اعتماد الفاتورة في قاعدة البيانات الدائمة (Supabase): ' + (sbRes?.error || 'خطأ غير معروف'));
      }
    }

    // 2. خصم المخزون
    await this.deductStockForInvoice(inv.items, employeeName || inv.employeeName);

    // 3. ربط الزبون وتحديث الرصيد إذا كان هناك متبقي
    if (inv.customerName && inv.customerName !== 'زبون نقدي') {
      const customers = this.getCustomers();
      const existing = customers.find(c =>
        (inv.customerId && c.id === inv.customerId) ||
        (inv.customerSystemNumber && c.systemNumber === inv.customerSystemNumber) ||
        (c.name && c.name.trim().toLowerCase() === inv.customerName.trim().toLowerCase())
      );
      const remainingToAdd = (inv.paymentMethod === 'installments' && inv.installmentDetails?.remainingAmount)
        ? inv.installmentDetails.remainingAmount
        : 0;

      if (existing) {
        inv.previousCustomerBalance = existing.balance || 0;
        if (remainingToAdd > 0) {
          await this.adjustCustomerBalance(existing.id, remainingToAdd);
        }
        inv.customerId = existing.id;
        inv.customerSystemNumber = existing.systemNumber;
        inv.currentCustomerBalance = (existing.balance || 0) + remainingToAdd;
      } else {
        const newCust = await this.saveCustomer({
          name: inv.customerName,
          phone: inv.customerPhone || '',
          address: inv.customerAddress || '',
          balance: remainingToAdd,
          notes: 'أضيف تلقائياً عند اعتماد فاتورة العرض #' + inv.invoiceNumber
        });
        inv.previousCustomerBalance = 0;
        inv.customerId = newCust.id;
        inv.customerSystemNumber = newCust.systemNumber;
        inv.currentCustomerBalance = remainingToAdd;
      }
    }

    // 4. توليد الكفالة تلقائياً
    const warranty = await this.createWarrantyFromInvoice(inv, {
      durationMonths: inv.warrantyMonths || 12,
      customerAddress: inv.customerAddress || ''
    });
    inv.warrantyId = warranty.id;
    inv.warrantyNumber = warranty.warrantyNumber;

    if (getSb()) {
      const postRes = await syncInvoiceToSupabase(inv);
      if (!postRes || !postRes.success) {
        throw new Error('تعذر تثبيت بيانات الكفالة على الفاتورة في قاعدة البيانات الدائمة (Supabase): ' + (postRes?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('invoices');
    _invoicesCache = invoices;
    _invoicesCacheTime = Date.now();

    return { invoice: inv, warranty };
  },

  async updateInvoiceTelegramStatus(id, sent, error = null) {
    const rawInvoices = this.getInvoices();
    const invoices = rawInvoices.map(i => ({ ...i }));
    const index = invoices.findIndex(i => i.id === id);
    if (index !== -1) {
      invoices[index].telegramStatus = {
        sent: !!sent,
        sentAt: sent ? new Date().toISOString() : null,
        error: error || null
      };
      if (getSb()) {
        const res = await syncInvoiceToSupabase(invoices[index]);
        if (!res || !res.success) {
          throw new Error('تعذر حفظ حالة إرسال تيليجرام للفاتورة في Supabase: ' + (res?.error || 'خطأ غير معروف'));
        }
      }
      bumpCacheVersion('invoices');
      _invoicesCache = invoices;
      _invoicesCacheTime = Date.now();
      return invoices[index];
    }
    return null;
  },

  // تحديث الكميات دفعةً واحدة (الجرد)
  async updateInventoryBulk(updates, editorName) {
    const rawProducts = typeof this.getProductsAsync === 'function' ? await this.getProductsAsync() : this.getProducts();
    const products = rawProducts.map(p => ({ ...p }));
    const now = new Date().toISOString();
    let changedCount = 0;
    const modifiedProducts = [];
    const modifiedDetails = [];

    updates.forEach(({ id, stock }) => {
      const index = products.findIndex(p => p.id === id);
      if (index !== -1) {
        const newStock = parseInt(stock);
        if (!isNaN(newStock) && newStock !== products[index].stock) {
          const oldStock = products[index].stock || 0;
          products[index].stock = Math.max(0, newStock);
          products[index].lastStockUpdate = now;
          products[index].lastStockEditor = editorName || 'غير محدد';
          modifiedProducts.push(products[index]);
          modifiedDetails.push({
            id: products[index].id,
            code: products[index].code,
            name: products[index].name,
            oldStock,
            newStock: products[index].stock,
            diff: products[index].stock - oldStock
          });
          changedCount++;
        }
      }
    });

    if (modifiedProducts.length > 0) {
      if (getSb()) {
        const res = await upsertRowsSafe('products', modifiedProducts, mapProductRow, 100);
        if (!res.success) {
          throw new Error('تعذر حفظ تعديلات الجرد في قاعدة البيانات الدائمة (Supabase): ' + res.error);
        }
      }
      bumpCacheVersion('products');
      _productsCache = products;
      _productsCacheTime = Date.now();
      safeNotifyStoreServers('updateInventoryBulk');
    }

    return { changedCount, modifiedDetails };
  },

  // سندات القبض — SWR فوري + استعلام مباشر بأعمدة محددة وPagination من جدول receipts
  async getReceiptsAsync(force = false) {
    const res = await swrFetch({
      key: 'receipts',
      getCache: () => _receiptsCache,
      getTime: () => _receiptsCacheTime,
      ttlMs: LIST_CACHE_TTL_MS,
      force,
      fetcher: fetchReceiptsFromSupabase
    });
    return Array.isArray(res) ? res : this.getReceipts();
  },

  async queryReceiptsPaginated({ page = 1, limit = 50, type = 'all', search = '', from = '', to = '', sortOrder = 'desc', full = false, direct = false } = {}) {
    const safePage = Math.max(1, parseInt(page) || 1);
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit) || 50));
    const qStr = String(search || '').trim();
    const tStr = String(type || 'all').trim().toLowerCase();
    const fromStr = String(from || '').trim();
    const toStr = String(to || '').trim();
    const ascending = String(sortOrder || 'desc').toLowerCase() === 'asc';

    const sb = getSb();
    if (direct && sb) {
      try {
        const fromIdx = (safePage - 1) * safeLimit;
        const toIdx = fromIdx + safeLimit - 1;
        const useExt = !_useBaseSchema.receipts;
        const cols = useExt ? RECEIPT_EXT_COLS : RECEIPT_BASE_COLS;
        let query = sb.from('receipts').select(cols, { count: 'exact' });
        if (useExt) {
          if (tStr === 'payment' || tStr === 'p') query = query.eq('voucherType', 'payment');
          else if (tStr === 'receipt' || tStr === 'r') query = query.neq('voucherType', 'payment');
        }
        if (fromStr) query = query.gte('createdAt', fromStr + 'T00:00:00.000Z');
        if (toStr) query = query.lte('createdAt', toStr + 'T23:59:59.999Z');
        if (qStr) {
          const esc = qStr.replace(/[%_]/g, '');
          query = query.or(`customerName.ilike.%${esc}%,employeeName.ilike.%${esc}%,customerPhone.ilike.%${esc}%,description.ilike.%${esc}%`);
        }
        query = query.order('createdAt', { ascending }).range(fromIdx, toIdx);
        let { data, error, count } = await withTimeout(query, 6000);
        if (error && useExt && isMissingColumnError(error)) {
          _useBaseSchema.receipts = true;
          warnMissingSchemaOnce('receipts');
          let retryQ = sb.from('receipts').select(RECEIPT_BASE_COLS, { count: 'exact' })
            .order('createdAt', { ascending }).range(fromIdx, toIdx);
          ({ data, error, count } = await withTimeout(retryQ, 6000));
        }
        if (!error && Array.isArray(data)) {
          const items = data.map(normalizeReceiptFromRow).map(r => slimReceiptForList(r, { full }));
          const total = typeof count === 'number' ? count : items.length;
          return {
            items,
            pagination: {
              page: safePage,
              limit: safeLimit,
              total,
              totalPages: Math.max(1, Math.ceil(total / safeLimit)),
              hasMore: (fromIdx + items.length) < total
            }
          };
        }
      } catch (err) {
        console.warn('⚠️ queryReceiptsPaginated direct fallback:', err.message);
      }
    }

    let list = [...(await this.getReceiptsAsync())];
    if (tStr === 'receipt' || tStr === 'r') {
      list = list.filter(r => r.voucherType !== 'payment' && r.typeCode !== 'P');
    } else if (tStr === 'payment' || tStr === 'p') {
      list = list.filter(r => r.voucherType === 'payment' || r.typeCode === 'P');
    }
    if (fromStr || toStr) {
      list = list.filter(r => {
        const d = String(r.createdAt || '').substring(0, 10);
        if (fromStr && d && d < fromStr) return false;
        if (toStr && d && d > toStr) return false;
        return true;
      });
    }
    if (qStr) {
      const s = qStr.toLowerCase();
      list = list.filter(r =>
        (r.receiptNumber && String(r.receiptNumber).toLowerCase().includes(s)) ||
        (r.voucherNumber && String(r.voucherNumber).toLowerCase().includes(s)) ||
        (r.customerName && r.customerName.toLowerCase().includes(s)) ||
        (r.partyName && r.partyName.toLowerCase().includes(s)) ||
        (r.partyCode && r.partyCode.toLowerCase().includes(s)) ||
        (r.employeeName && r.employeeName.toLowerCase().includes(s)) ||
        (r.customerPhone && r.customerPhone.includes(s)) ||
        (r.description && r.description.toLowerCase().includes(s))
      );
    }
    list.sort((a, b) => {
      const tA = new Date(a.createdAt || 0).getTime();
      const tB = new Date(b.createdAt || 0).getTime();
      return ascending ? (tA - tB) : (tB - tA);
    });

    const total = list.length;
    const start = (safePage - 1) * safeLimit;
    const items = list.slice(start, start + safeLimit).map(r => slimReceiptForList(r, { full }));
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        hasMore: (start + items.length) < total
      }
    };
  },

  getReceipts() {
    return Array.isArray(_receiptsCache) ? _receiptsCache : [];
  },

  async createReceipt(data) {
    const receipts = this.getReceipts();
    const nextNumber = receipts.length > 0
      ? Math.max(...receipts.map(r => r.receiptNumber || 1)) + 1
      : 1001;

    const isSuppDeclared = Boolean(
      data.isSupplier ||
      data.accountType === 'supplier' ||
      (data.customerId && String(data.customerId).startsWith('supp-'))
    );

    let matchedSupplier = null;
    let matchedCustomer = null;

    const suppList = this.getSuppliers();
    const custNameNorm = String(data.customerName || '').trim().toLowerCase();
    const reqCustId = data.customerId ? String(data.customerId).trim() : '';
    const reqSysNum = data.customerSystemNumber ? String(data.customerSystemNumber).trim().toUpperCase() : '';

    if (isSuppDeclared || reqCustId.startsWith('supp-')) {
      matchedSupplier = suppList.find(s =>
        (reqCustId && s.id === reqCustId) ||
        (reqSysNum && String(s.shamelCode || '').trim().toUpperCase() === reqSysNum) ||
        (s.name && s.name.trim().toLowerCase() === custNameNorm)
      );
    } else {
      // فحص إذا كان يطابق مورداً بالاسم أو الكود أولاً لمنع إنشاء زبون مكرر
      matchedSupplier = suppList.find(s =>
        (reqCustId && s.id === reqCustId) ||
        (reqSysNum && String(s.shamelCode || '').trim().toUpperCase() === reqSysNum) ||
        (custNameNorm && custNameNorm !== 'زبون نقدي' && s.name && s.name.trim().toLowerCase() === custNameNorm)
      );
      if (!matchedSupplier && custNameNorm && custNameNorm !== 'زبون نقدي') {
        const custList = this.getCustomers();
        matchedCustomer = custList.find(c =>
          (reqCustId && c.id === reqCustId) ||
          (reqSysNum && String(c.systemNumber || c.shamelCode || '').trim().toUpperCase() === reqSysNum) ||
          (c.name && c.name.trim().toLowerCase() === custNameNorm)
        );
      }
    }

    const amt = parseFloat(data.amount) || 0;
    let prevBal = parseFloat(data.previousBalance) || 0;
    let remBal = parseFloat(data.remainingBalance) || 0;

    if (matchedSupplier) {
      prevBal = parseFloat(matchedSupplier.balance) || 0;
      remBal = parseFloat((prevBal - amt).toFixed(2));
    } else if (matchedCustomer) {
      prevBal = parseFloat(matchedCustomer.balance) || 0;
      remBal = parseFloat((prevBal - amt).toFixed(2));
    }

    const receipt = {
      id: 'RCP-' + nextNumber,
      receiptNumber: nextNumber,
      createdAt: new Date().toISOString(),
      employeeName: (data.employeeName || '').trim(),
      customerName: (data.customerName || (matchedSupplier ? matchedSupplier.name : '') || '').trim(),
      customerPhone: (data.customerPhone || (matchedSupplier ? (matchedSupplier.phone || matchedSupplier.mobile) : '') || '').trim(),
      customerId: matchedSupplier ? matchedSupplier.id : (matchedCustomer ? matchedCustomer.id : (data.customerId || null)),
      customerSystemNumber: matchedSupplier ? (matchedSupplier.shamelCode || '') : (matchedCustomer ? (matchedCustomer.systemNumber || '') : (data.customerSystemNumber || '')),
      isSupplier: Boolean(matchedSupplier),
      accountType: matchedSupplier ? 'supplier' : 'customer',
      previousBalance: prevBal,
      remainingBalance: remBal,
      amount: amt,
      cashAmount: data.cashAmount !== undefined ? Math.max(0, Number(data.cashAmount) || 0) : (data.paymentMethod === 'cash' ? amt : 0),
      checkAmount: data.checkAmount !== undefined ? Math.max(0, Number(data.checkAmount) || 0) : (data.paymentMethod === 'check' ? amt : 0),
      description: (data.description || '').trim(),
      notes: (data.notes || '').trim(),
      paymentMethod: data.paymentMethod || 'cash'  // cash | transfer | check | mixed
    };

    // التحقق من الحفظ السحابي أولاً لمنع حفظ مالي غير مؤكد
    if (getSb()) {
      const res = await syncReceiptToSupabase(receipt);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ سند القبض في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
      }
    }

    // ربط الحساب وتحديث رصيده بدقة (مورد أو زبون)
    if (matchedSupplier) {
      try {
        await this.adjustSupplierBalance(matchedSupplier.id, -receipt.amount);
      } catch (balErr) {
        if (getSb()) { await deleteReceiptFromSupabase(receipt.id); }
        throw new Error('فشل تحديث رصيد المورد بعد إصدار السند: ' + balErr.message);
      }
    } else if (matchedCustomer) {
      try {
        await this.adjustCustomerBalance(matchedCustomer.id, -receipt.amount);
      } catch (balErr) {
        if (getSb()) { await deleteReceiptFromSupabase(receipt.id); }
        throw new Error('فشل تحديث رصيد الزبون بعد إصدار السند، تم التراجع عن العملية: ' + balErr.message);
      }
    } else if (receipt.customerName && receipt.customerName !== 'زبون نقدي') {
      const newCust = await this.saveCustomer({
        name: receipt.customerName,
        phone: receipt.customerPhone || '',
        balance: 0,
        notes: 'أضيف تلقائياً عند إصدار سند قبض #' + receipt.receiptNumber
      });
      receipt.customerId = newCust.id;
      receipt.customerSystemNumber = newCust.systemNumber;
    }

    // حفظ صور وبيانات الشيكات إن وُجدت
    if (Array.isArray(data.checks) && data.checks.length > 0) {
      try {
        await this.saveReceiptChecks(receipt.id, data.checks, { uploadedBy: receipt.employeeName });
      } catch (chkErr) {
        console.warn('⚠️ تعذر حفظ مرفقات الشيكات للسند ' + receipt.id + ':', chkErr.message);
      }
    }

    bumpCacheVersion('receipts');
    receipts.unshift(receipt);
    _receiptsCache = receipts;
    _receiptsCacheTime = Date.now();
    return enrichReceiptWithChecks(receipt);
  },

  async getReceiptChecksMapAsync(force = false) {
    if (!force && _receiptChecksCache && typeof _receiptChecksCache === 'object' && (Date.now() - _receiptChecksCacheTime < LIST_CACHE_TTL_MS)) {
      return _receiptChecksCache;
    }
    const sb = getSb();
    if (!sb) {
      if (!_receiptChecksCache) _receiptChecksCache = {};
      _receiptChecksCacheTime = Date.now();
      return _receiptChecksCache;
    }
    const startVer = _cacheVersion.receiptChecks;
    try {
      const { data, error } = await withTimeout(
        sb.from('settings').select('data').eq('id', 'receipt_checks_map').maybeSingle(),
        8000
      );
      if (!error && startVer === _cacheVersion.receiptChecks) {
        _receiptChecksCache = (data && data.data && typeof data.data === 'object') ? { ...data.data } : {};
        _receiptChecksCacheTime = Date.now();
      }
    } catch (err) {
      console.warn('⚠️ تعذر جلب خريطة الشيكات:', err.message);
      if (!_receiptChecksCache) _receiptChecksCache = {};
    }
    return _receiptChecksCache || {};
  },

  getReceiptChecks(receiptId) {
    return getReceiptChecksSync(receiptId);
  },

  async saveReceiptChecks(receiptId, checksInput, { uploadedBy = '', replace = true } = {}) {
    const rid = String(receiptId || '').trim();
    if (!rid) throw new Error('رقم السند غير صالح');
    const existingMap = await this.getReceiptChecksMapAsync(false);
    const currentList = Array.isArray(existingMap[rid]) ? existingMap[rid] : [];
    const incoming = Array.isArray(checksInput) ? checksInput : [];
    const sanitized = incoming
      .map(ch => sanitizeCheckRecord(ch, { receiptId: rid, uploadedBy }))
      .filter(Boolean);

    const nextList = replace ? sanitized : [...currentList, ...sanitized];
    const nextMap = { ...existingMap };
    if (nextList.length > 0) {
      nextMap[rid] = nextList;
    } else {
      delete nextMap[rid];
    }

    const persistRes = await persistReceiptChecksMap(nextMap);
    if (!persistRes.success) {
      throw new Error('تعذر حفظ صور وبيانات الشيكات في قاعدة البيانات: ' + persistRes.error);
    }

    bumpCacheVersion('receiptChecks');
    _receiptChecksCache = nextMap;
    _receiptChecksCacheTime = Date.now();
    return nextList;
  },

  async deleteReceiptCheck(receiptId, checkId) {
    const rid = String(receiptId || '').trim();
    const cid = String(checkId || '').trim();
    if (!rid || !cid) return { deleted: false, removed: null };
    const existingMap = await this.getReceiptChecksMapAsync(false);
    const currentList = Array.isArray(existingMap[rid]) ? existingMap[rid] : [];
    const removed = currentList.find(c => c && String(c.id) === cid) || null;
    if (!removed) return { deleted: false, removed: null };
    const nextList = currentList.filter(c => c && String(c.id) !== cid);
    const nextMap = { ...existingMap };
    if (nextList.length > 0) nextMap[rid] = nextList;
    else delete nextMap[rid];

    const persistRes = await persistReceiptChecksMap(nextMap);
    if (!persistRes.success) {
      throw new Error('تعذر حذف الشيك من قاعدة البيانات: ' + persistRes.error);
    }
    bumpCacheVersion('receiptChecks');
    _receiptChecksCache = nextMap;
    _receiptChecksCacheTime = Date.now();
    return { deleted: true, removed, remaining: nextList };
  },

  async deleteReceipt(id) {
    const receipts = this.getReceipts();
    const toDelete = receipts.find(r => r.id === id);
    if (!toDelete) return false;

    // إذا كان Supabase متصلاً، نتأكد أولاً من نجاح الحذف السحابي
    bumpCacheVersion('receipts');
    if (getSb()) {
      const res = await deleteReceiptFromSupabase(id);
      if (!res.success) {
        throw new Error(`فشل حذف سند القبض من قاعدة البيانات السحابية: ${res.error}`);
      }
    }

    const filtered = receipts.filter(r => r.id !== id);
    _receiptsCache = filtered;
    _receiptsCacheTime = Date.now();

    // حذف مرفقات الشيكات المرتبطة بالسند (إن وجدت)
    try {
      const existingMap = _receiptChecksCache || {};
      if (existingMap[id]) {
        const nextMap = { ...existingMap };
        delete nextMap[id];
        await persistReceiptChecksMap(nextMap);
        bumpCacheVersion('receiptChecks');
        _receiptChecksCache = nextMap;
        _receiptChecksCacheTime = Date.now();
      }
    } catch (_) {}

    // إعادة عكس رصيد الزبون أو المورد بحذر
    if (toDelete && toDelete.customerId && toDelete.amount && toDelete.customerName !== 'زبون نقدي') {
      try {
        if (toDelete.isSupplier || toDelete.accountType === 'supplier' || String(toDelete.customerId).startsWith('supp-')) {
          await this.adjustSupplierBalance(toDelete.customerId, parseFloat(toDelete.amount) || 0);
        } else {
          await this.adjustCustomerBalance(toDelete.customerId, parseFloat(toDelete.amount) || 0);
        }
      } catch (_) {}
    }

    return true;
  },

  // -----------------------------------------------------------
  // الكفالات والضمان (Warranties & Serial Tracking)
  // -----------------------------------------------------------
  async getWarrantiesAsync(force = false) {
    const res = await swrFetch({
      key: 'warranties',
      getCache: () => _warrantiesCache,
      getTime: () => _warrantiesCacheTime,
      ttlMs: CACHE_TTL_MS,
      force,
      fetcher: fetchWarrantiesFromSupabase
    });
    return Array.isArray(res) ? res : this.getWarranties();
  },

  getWarranties() {
    return Array.isArray(_warrantiesCache) ? _warrantiesCache : [];
  },

  getWarrantyById(id) {
    const warranties = this.getWarranties();
    return warranties.find(w => w.id === id || String(w.warrantyNumber) === String(id));
  },

  getWarrantiesByInvoiceId(invoiceId) {
    const warranties = this.getWarranties();
    return warranties.filter(w => w.invoiceId === invoiceId);
  },

  async createWarrantyFromInvoice(invoice, opts) {
    if (!opts) opts = {};
    const warranties = this.getWarranties().map(w => ({ ...w }));
    const durationMonths = parseInt(opts.durationMonths) || 12;
    const nextNum = warranties.length > 0
      ? Math.max(...warranties.map(w => w.warrantyNumber || 5000)) + 1
      : 5001;

    const purchaseDate = invoice.createdAt || new Date().toISOString();
    const expiryDate = calculateExpiryDate(purchaseDate, durationMonths);
    const settings = this.getSettings();

    let durationText = durationMonths + ' شهراً';
    if (durationMonths === 12) durationText = 'سنة واحدة (12 شهراً)';
    else if (durationMonths === 24) durationText = 'سنتان (24 شهراً)';
    else if (durationMonths === 6) durationText = 'ستة أشهر';
    else if (durationMonths === 3) durationText = 'ثلاثة أشهر';

    const warranty = {
      id: 'WAR-' + nextNum,
      warrantyNumber: nextNum,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      createdAt: new Date().toISOString(),
      purchaseDate,
      durationMonths,
      durationText,
      expiryDate,
      customerName: invoice.customerName || '',
      customerId: invoice.customerId || null,
      customerSystemNumber: invoice.customerSystemNumber || '',
      customerPhone: invoice.customerPhone || '',
      customerAddress: (opts.customerAddress || invoice.customerAddress || ''),
      items: (invoice.items || []).map(function(item) {
        return {
          productId: item.productId || '',
          productName: item.productName || '',
          brand: item.brand || item.brandAr || '',
          code: item.code || '',
          quantity: item.quantity || 1,
          serialNumber: item.serialNumber || '',
          notes: item.warrantyNote || ''
        };
      }),
      terms: [
        'الرجاء قراءة الكفالة وكتيب التعليمات قبل الاستخدام.',
        'الكفالة لا تشمل الكسر وسوء الاستخدام للمنتج.',
        'هذا الضمان لا يغطي الفساد الذي يتسبب به المنتج من خلال النقل او التركيب والتشغيل بطريقة غير مطابقة لدليل الاستعمال.',
        'يلغى الضمان في حال تم تدخل اي مصلح خارجي بالمنتج وليس من طرف شركة ابو رامز للاجهزة الكهربائية.',
        'هذا المنتج مضمون من كل عيب مصنعي.',
        'الاصلاحات التي تتم في اطار مدة الكفالة تكون مجانا.',
        'القطع واليد العاملة بدون مقابل.'
      ],
      status: 'active',
      companyName: settings.companyName || '',
      companyPhone: settings.companyPhone || '',
      companyAddress: settings.companyAddress || '',
      notes: ''
    };

    if (getSb()) {
      const res = await syncWarrantyToSupabase(warranty);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ الكفالة في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('warranties');
    warranties.unshift(warranty);
    _warrantiesCache = warranties;
    _warrantiesCacheTime = Date.now();
    return warranty;
  },

  async createManualWarranty(data) {
    const warranties = this.getWarranties().map(w => ({ ...w }));
    const durationMonths = parseInt(data.durationMonths) || 12;
    const nextNum = warranties.length > 0
      ? Math.max(...warranties.map(w => w.warrantyNumber || 5000)) + 1
      : 5001;

    const purchaseDate = data.purchaseDate ? new Date(data.purchaseDate).toISOString() : new Date().toISOString();
    const expiryDate = calculateExpiryDate(purchaseDate, durationMonths);
    const settings = this.getSettings();

    let durationText = durationMonths + ' شهراً';
    if (durationMonths === 12) durationText = 'سنة واحدة (12 شهراً)';
    else if (durationMonths === 24) durationText = 'سنتان (24 شهراً)';
    else if (durationMonths === 36) durationText = '3 سنوات (36 شهراً)';
    else if (durationMonths === 6) durationText = 'ستة أشهر';
    else if (durationMonths === 3) durationText = 'ثلاثة أشهر';

    const warranty = {
      id: 'WAR-' + nextNum,
      warrantyNumber: nextNum,
      invoiceId: null,
      invoiceNumber: null,
      createdAt: new Date().toISOString(),
      purchaseDate,
      durationMonths,
      durationText,
      expiryDate,
      customerName: (data.customerName || '').trim(),
      customerId: data.customerId || null,
      customerSystemNumber: data.customerSystemNumber || '',
      customerPhone: (data.customerPhone || '').trim(),
      customerAddress: (data.customerAddress || '').trim(),
      items: (data.items || []).map(function(item) {
        return {
          productId: item.productId || '',
          productName: item.productName || '',
          brand: item.brand || '',
          code: item.code || '',
          quantity: parseInt(item.quantity) || 1,
          serialNumber: item.serialNumber || '',
          notes: item.notes || ''
        };
      }),
      terms: [
        'الرجاء قراءة الكفالة وكتيب التعليمات قبل الاستخدام.',
        'الكفالة لا تشمل الكسر وسوء الاستخدام للمنتج.',
        'هذا الضمان لا يغطي الفساد الذي يتسبب به المنتج من خلال النقل او التركيب والتشغيل بطريقة غير مطابقة لدليل الاستعمال.',
        'يلغى الضمان في حال تم تدخل اي مصلح خارجي بالمنتج وليس من طرف شركة ابو رامز للاجهزة الكهربائية.',
        'هذا المنتج مضمون من كل عيب مصنعي.',
        'الاصلاحات التي تتم في اطار مدة الكفالة تكون مجانا.',
        'القطع واليد العاملة بدون مقابل.'
      ],
      status: 'active',
      companyName: settings.companyName || '',
      companyPhone: settings.companyPhone || '',
      companyAddress: settings.companyAddress || '',
      notes: (data.notes || '').trim(),
      manual: true
    };

    if (getSb()) {
      const res = await syncWarrantyToSupabase(warranty);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ الكفالة اليدوية في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('warranties');
    warranties.unshift(warranty);
    _warrantiesCache = warranties;
    _warrantiesCacheTime = Date.now();
    return warranty;
  },

  async updateWarranty(id, updates) {
    const warranties = this.getWarranties().map(w => ({
      ...w,
      items: Array.isArray(w.items) ? w.items.map(it => ({ ...it })) : []
    }));
    const idx = warranties.findIndex(w => w.id === id || String(w.warrantyNumber) === String(id));
    if (idx === -1) return null;

    if (updates.purchaseDate) {
      warranties[idx].purchaseDate = new Date(updates.purchaseDate).toISOString();
    }

    if (updates.durationMonths !== undefined) {
      const months = parseInt(updates.durationMonths) || 12;
      warranties[idx].durationMonths = months;
      let durationText = months + ' شهراً';
      if (months === 12) durationText = 'سنة واحدة (12 شهراً)';
      else if (months === 24) durationText = 'سنتان (24 شهراً)';
      else if (months === 36) durationText = '3 سنوات (36 شهراً)';
      else if (months === 6) durationText = 'ستة أشهر';
      else if (months === 3) durationText = 'ثلاثة أشهر';
      warranties[idx].durationText = durationText;
      warranties[idx].expiryDate = calculateExpiryDate(warranties[idx].purchaseDate, months);
    }

    const allowed = ['customerName', 'customerAddress', 'customerPhone', 'notes', 'status', 'durationText'];
    allowed.forEach(function(k) {
      if (updates[k] !== undefined) warranties[idx][k] = updates[k];
    });

    if (Array.isArray(updates.items)) {
      updates.items.forEach(function(upd, i) {
        if (warranties[idx].items[i]) {
          if (upd.serialNumber !== undefined) warranties[idx].items[i].serialNumber = upd.serialNumber;
          if (upd.notes !== undefined) warranties[idx].items[i].notes = upd.notes;
          if (upd.productName !== undefined) warranties[idx].items[i].productName = upd.productName;
          if (upd.brand !== undefined) warranties[idx].items[i].brand = upd.brand;
        }
      });
    }

    warranties[idx].updatedAt = new Date().toISOString();
    if (getSb()) {
      const res = await syncWarrantyToSupabase(warranties[idx]);
      if (!res || !res.success) {
        throw new Error('تعذر تحديث الكفالة في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('warranties');
    _warrantiesCache = warranties;
    _warrantiesCacheTime = Date.now();
    return warranties[idx];
  },

  async deleteWarranty(id) {
    const warranties = this.getWarranties();
    const toDelete = warranties.find(w => w.id === id);
    if (!toDelete) return false;
    if (getSb()) {
      const res = await deleteWarrantyFromSupabase(id);
      if (!res.success) {
        throw new Error('تعذر حذف الكفالة من قاعدة البيانات الدائمة (Supabase): ' + res.error);
      }
    }
    bumpCacheVersion('warranties');
    const filtered = warranties.filter(w => w.id !== id);
    _warrantiesCache = filtered;
    _warrantiesCacheTime = Date.now();
    return true;
  },

  async checkWarrantyStatuses() {
    const warranties = this.getWarranties().map(w => ({ ...w }));
    const now = new Date();
    const expiredChanged = [];
    warranties.forEach(function(w) {
      if (w.status === 'active' && new Date(w.expiryDate) < now) {
        w.status = 'expired';
        w.updatedAt = now.toISOString();
        expiredChanged.push(w);
      }
    });
    if (expiredChanged.length > 0) {
      if (getSb()) {
        const res = await upsertRowsSafe('warranties', expiredChanged, mapWarrantyRow, 50);
        if (!res.success) {
          console.warn('⚠️ checkWarrantyStatuses تعذر تحديث حالة الكفالات في Supabase:', res.error);
          return [];
        }
      }
      bumpCacheVersion('warranties');
      _warrantiesCache = warranties;
      _warrantiesCacheTime = Date.now();
    }
    return expiredChanged;
  },

  // -------------------------------------------------------------
  // دليل وأرصدة ديون الزبائن (Customers & Outstanding Balances)
  // SWR فوري من الذاكرة مع قراءة حصرية من جدولي customers و suppliers
  // -------------------------------------------------------------

  async getCustomersAsync(force = false) {
    const res = await swrFetch({
      key: 'customers',
      getCache: () => _customersCache,
      getTime: () => _customersCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: fetchCustomersFromSupabase
    });
    return Array.isArray(res) ? res : this.getCustomers();
  },

  async getSuppliersAsync(force = false) {
    const res = await swrFetch({
      key: 'suppliers',
      getCache: () => _suppliersCache,
      getTime: () => _suppliersCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: fetchSuppliersFromSupabase
    });
    return Array.isArray(res) ? res : this.getSuppliers();
  },

  async queryCustomersPaginated({ page = 1, limit = 50, search = '', includeHistory = false, direct = false } = {}) {
    const safePage = Math.max(1, parseInt(page) || 1);
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit) || 50));
    const qStr = String(search || '').trim();

    const sb = getSb();
    if (direct && sb) {
      try {
        const fromIdx = (safePage - 1) * safeLimit;
        const toIdx = fromIdx + safeLimit - 1;
        const useExt = !_useBaseSchema.customers;
        const cols = useExt ? CUSTOMER_EXT_COLS : CUSTOMER_BASE_COLS;
        let query = sb.from('customers').select(cols, { count: 'exact' });
        if (qStr) {
          const esc = qStr.replace(/[%_]/g, '');
          query = query.or(`name.ilike.%${esc}%,phone.ilike.%${esc}%,systemNumber.ilike.%${esc}%,shamelCode.ilike.%${esc}%`);
        }
        query = query.order('name', { ascending: true }).range(fromIdx, toIdx);
        let { data, error, count } = await withTimeout(query, 6000);
        if (error && useExt && isMissingColumnError(error)) {
          _useBaseSchema.customers = true;
          warnMissingSchemaOnce('customers');
          ({ data, error, count } = await withTimeout(
            sb.from('customers').select(CUSTOMER_BASE_COLS, { count: 'exact' }).order('name', { ascending: true }).range(fromIdx, toIdx),
            6000
          ));
        }
        if (!error && Array.isArray(data)) {
          const items = data.map(c => slimCustomerForList(c, { includeHistory }));
          const total = typeof count === 'number' ? count : items.length;
          return {
            items,
            pagination: {
              page: safePage,
              limit: safeLimit,
              total,
              totalPages: Math.max(1, Math.ceil(total / safeLimit)),
              hasMore: (fromIdx + items.length) < total
            }
          };
        }
      } catch (err) {
        console.warn('⚠️ queryCustomersPaginated direct fallback:', err.message);
      }
    }

    await this.getCustomersAsync();
    let list = this.getCustomers();
    if (qStr) {
      const s = qStr.toLowerCase();
      list = list.filter(c =>
        String(c.name || '').toLowerCase().includes(s) ||
        String(c.phone || '').includes(s) ||
        String(c.systemNumber || '').toLowerCase().includes(s) ||
        String(c.shamelCode || '').toLowerCase().includes(s)
      );
    }
    const total = list.length;
    const start = (safePage - 1) * safeLimit;
    const items = list.slice(start, start + safeLimit).map(c => slimCustomerForList(c, { includeHistory }));
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        hasMore: (start + items.length) < total
      }
    };
  },

  getCustomers() {
    const list = Array.isArray(_customersCache) ? _customersCache : [];
    return list.map(function(c) {
      var rawBal = typeof c.balance === 'number' ? c.balance : (parseFloat(String(c.balance || '0').replace(/,/g, '')) || 0);
      var shamelBal = c.shamelBalance !== undefined
        ? (typeof c.shamelBalance === 'number' ? c.shamelBalance : (parseFloat(String(c.shamelBalance || '0').replace(/,/g, '')) || 0))
        : rawBal;
      return Object.assign({}, c, { shamelBalance: shamelBal, balance: shamelBal });
    });
  },

  async saveCustomer(custData) {
    const customers = this.getCustomers();
    let customer = null;

    if (custData.id) {
      const idx = customers.findIndex(c => c.id === custData.id);
      if (idx !== -1) {
        customer = {
          ...customers[idx],
          systemNumber: String(custData.systemNumber || customers[idx].systemNumber || '').trim(),
          name: String(custData.name || customers[idx].name).trim(),
          phone: String(custData.phone || customers[idx].phone || '').trim(),
          balance: parseFloat(custData.balance !== undefined ? custData.balance : customers[idx].balance) || 0,
          notes: String(custData.notes !== undefined ? custData.notes : (customers[idx].notes || '')).trim(),
          updatedAt: new Date().toISOString()
        };
        customers[idx] = customer;
      }
    }

    if (!customer) {
      customer = {
        id: custData.id || 'cust-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        systemNumber: String(custData.systemNumber || '').trim(),
        name: String(custData.name || '').trim(),
        phone: String(custData.phone || '').trim(),
        balance: parseFloat(custData.balance) || 0,
        notes: String(custData.notes || '').trim(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      customers.push(customer);
    }

    bumpCacheVersion('customers');
    if (getSb()) {
      const res = await syncCustomerToSupabase(customer);
      if (!res.success) {
        throw new Error('تعذر حفظ بيانات العميل في قاعدة البيانات الدائمة (Supabase): ' + res.error);
      }
    }
    _customersCache = customers;
    _customersCacheTime = Date.now();
    return customer;
  },

  async deleteCustomer(id) {
    const customers = this.getCustomers();
    const strId = String(id || '').trim();
    const toDelete = customers.find(c => {
      const matchId = String(c.id || '').trim() === strId;
      const matchSys = c.systemNumber && String(c.systemNumber).trim() === strId;
      return matchId || matchSys;
    });
    if (!toDelete) return false;
    bumpCacheVersion('customers');
    if (getSb()) {
      const res = await deleteCustomerFromSupabase(toDelete.id);
      if (!res.success) {
        throw new Error('تعذر حذف العميل من قاعدة البيانات الدائمة (Supabase): ' + res.error);
      }
    }
    const filtered = customers.filter(c => c.id !== toDelete.id);
    _customersCache = filtered;
    _customersCacheTime = Date.now();
    return true;
  },

  // تعديل رصيد زبون (مثلاً عند سداد سند قبض أو إضافة دين جديد)
  async adjustCustomerBalance(idOrSysNumOrName, deltaAmount) {
    const customers = this.getCustomers();
    const query = String(idOrSysNumOrName).trim().toLowerCase();
    const idx = customers.findIndex(c =>
      c.id === idOrSysNumOrName ||
      (c.systemNumber && String(c.systemNumber).trim() === query) ||
      (c.name && c.name.trim().toLowerCase() === query)
    );

    if (idx !== -1) {
      const current = parseFloat(customers[idx].balance) || 0;
      const delta = parseFloat(deltaAmount) || 0;
      const updated = parseFloat((current + delta).toFixed(2));
      const now = new Date().toISOString();
      const hasDiff = Math.abs(current - updated) > 0.01;

      let balanceHistory = Array.isArray(customers[idx].balanceHistory) ? [...customers[idx].balanceHistory] : [];
      if (hasDiff) {
        balanceHistory.unshift({
          date: now,
          oldBalance: current,
          newBalance: updated,
          difference: delta,
          source: 'balance_adjustment'
        });
        if (balanceHistory.length > 50) balanceHistory = balanceHistory.slice(0, 50);
      }

      const updatedCustomer = {
        ...customers[idx],
        balance: updated,
        shamelBalance: updated,
        lastBalanceDiffDate: hasDiff ? now : (customers[idx].lastBalanceDiffDate || null),
        lastBalanceChangeDate: hasDiff ? now : (customers[idx].lastBalanceChangeDate || null),
        previousBalance: hasDiff ? current : (customers[idx].previousBalance !== undefined ? customers[idx].previousBalance : current),
        balanceDifference: hasDiff ? delta : (customers[idx].balanceDifference || 0),
        balanceHistory,
        updatedAt: now
      };

      if (getSb()) {
        const res = await syncCustomerToSupabase(updatedCustomer);
        if (!res || !res.success) {
          throw new Error('تعذر تحديث رصيد الزبون في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
        }
      }
      bumpCacheVersion('customers');
      customers[idx] = updatedCustomer;
      _customersCache = customers;
      _customersCacheTime = Date.now();
      return customers[idx];
    }
    return null;
  },

  // تعديل رصيد مورد (مثلاً عند إصدار سند صرف أو تسديد دفعة)
  async adjustSupplierBalance(idOrCodeOrName, deltaAmount) {
    const suppliers = Array.isArray(_suppliersCache) ? _suppliersCache.map(s => ({ ...s })) : [];
    const query = String(idOrCodeOrName).trim().toLowerCase();
    const idx = suppliers.findIndex(s =>
      s.id === idOrCodeOrName ||
      (s.shamelCode && String(s.shamelCode).trim().toLowerCase() === query) ||
      (s.name && s.name.trim().toLowerCase() === query)
    );

    if (idx !== -1) {
      const current = parseFloat(suppliers[idx].balance) || 0;
      const updated = current + parseFloat(deltaAmount);
      const updatedSupplier = {
        ...suppliers[idx],
        balance: parseFloat(updated.toFixed(2)),
        shamelBalance: parseFloat(updated.toFixed(2)),
        updatedAt: new Date().toISOString()
      };
      if (getSb()) {
        const res = await syncSupplierToSupabase(updatedSupplier);
        if (!res || !res.success) {
          throw new Error('تعذر تحديث رصيد المورد في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
        }
      }
      bumpCacheVersion('suppliers');
      suppliers[idx] = updatedSupplier;
      _suppliersCache = suppliers;
      _suppliersCacheTime = Date.now();
      return suppliers[idx];
    }
    return null;
  },

  // استيراد جماعي للأرصدة من CSV أو مصفوفة
  async importCustomersBulk(importedList) {
    if (!Array.isArray(importedList) || importedList.length === 0) return { imported: 0, updated: 0 };
    const customers = this.getCustomers().map(c => ({ ...c }));
    let imported = 0;
    let updated = 0;
    const now = new Date().toISOString();
    const touched = [];

    importedList.forEach(item => {
      const name = String(item.name || item['اسم الزبون'] || item['الاسم'] || item['اسم الحساب'] || '').trim();
      if (!name) return;

      const sysNum = String(item.systemNumber || item.accountNo || item['رقم الزبون'] || item['رقم الحساب'] || item['رقم النظام'] || item['الرقم'] || '').trim();
      const rawBalance = item.balance !== undefined ? item.balance : (item['الرصيد'] || item['رصيد'] || item['الرصيد النهائي'] || item['المبلغ'] || 0);
      const cleanBalanceStr = String(rawBalance).replace(/,/g, '').replace(/[\sشيكل$]/g, '').trim();
      const balance = parseFloat(cleanBalanceStr) || 0;
      const phone = String(item.phone || item['الهاتف'] || item['الجوال'] || item['رقم الهاتف'] || '').trim();
      const notes = String(item.notes || item['ملاحظات'] || '').trim();

      // البحث إن كان الزبون موجوداً مسبقاً بالرقم أو الاسم
      const existingIdx = customers.findIndex(c =>
        (sysNum && c.systemNumber && c.systemNumber === sysNum) ||
        (c.name.toLowerCase() === name.toLowerCase())
      );

      if (existingIdx !== -1) {
        customers[existingIdx].systemNumber = sysNum || customers[existingIdx].systemNumber;
        customers[existingIdx].name = name;
        customers[existingIdx].balance = balance;
        if (phone) customers[existingIdx].phone = phone;
        if (notes) customers[existingIdx].notes = notes;
        customers[existingIdx].updatedAt = now;
        touched.push(customers[existingIdx]);
        updated++;
      } else {
        const newC = {
          id: 'cust-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
          systemNumber: sysNum,
          name,
          phone,
          balance,
          notes,
          createdAt: now,
          updatedAt: now
        };
        customers.push(newC);
        touched.push(newC);
        imported++;
      }
    });

    if (getSb() && touched.length > 0) {
      const res = await upsertRowsWithUniqueRecovery('customers', touched, mapCustomerRow, {
        uniqueCol: 'systemNumber',
        extractKey: c => c.systemNumber || c.shamelCode,
        chunkSize: 100
      });
      if (!res.success) {
        throw new Error('تعذر حفظ استيراد الزبائن في قاعدة البيانات الدائمة (Supabase): ' + res.error);
      }
    }
    bumpCacheVersion('customers');
    _customersCache = customers;
    _customersCacheTime = Date.now();
    return { imported, updated, total: customers.length };
  },

  // كشف حساب تفصيلي للزبون أو المورد يجمع الفواتير وسندات القبض وحركة الرصيد
  getCustomerStatement(id, options) {
    options = options || {};
    const fromDateStr = options.fromDate ? String(options.fromDate).substring(0, 10) : null;
    const toDateStr = options.toDate ? String(options.toDate).substring(0, 10) : null;
    const sortOrder = options.sortOrder || 'desc';
    const filterType = options.filterType || 'all';
    const customers = this.getCustomers();
    const strId = String(id || '').trim();
    let customer = customers.find(c =>
      String(c.id).trim() === strId ||
      String(c.systemNumber || '').trim() === strId ||
      (c.shamelCode && String(c.shamelCode).trim() === strId) ||
      c.name.trim().toLowerCase() === strId.toLowerCase()
    );

    let isSupplier = false;
    if (!customer) {
      const suppliers = this.getSuppliers();
      const supp = suppliers.find(s =>
        String(s.id).trim() === strId ||
        String(s.shamelCode || '').trim() === strId ||
        s.name.trim().toLowerCase() === strId.toLowerCase()
      );
      if (supp) {
        customer = {
          ...supp,
          systemNumber: supp.shamelCode || supp.id,
          isSupplier: true,
          accountType: 'supplier'
        };
        isSupplier = true;
      }
    } else {
      isSupplier = Boolean(customer.isSupplier || customer.accountType === 'supplier');
    }

    if (!customer) return null;

    const invoices = this.getInvoices();
    const receipts = this.getReceipts();

    const custCodes = new Set([
      String(customer.id || '').trim().toUpperCase(),
      String(customer.systemNumber || '').trim().toUpperCase(),
      String(customer.shamelCode || '').trim().toUpperCase()
    ].filter(Boolean));
    const custName = customer.name.trim().toLowerCase();

    // مطابقة كافة فواتير الزبون أو المورد
    const custInvoices = invoices.filter(inv => {
      if (inv.customerId && custCodes.has(String(inv.customerId).trim().toUpperCase())) return true;
      if (inv.customerSystemNumber && custCodes.has(String(inv.customerSystemNumber).trim().toUpperCase())) return true;
      if (inv.partyCode && custCodes.has(String(inv.partyCode).trim().toUpperCase())) return true;
      if (inv.supplierShamelCode && custCodes.has(String(inv.supplierShamelCode).trim().toUpperCase())) return true;
      if (inv.customerName && inv.customerName.trim().toLowerCase() === custName) return true;
      if (inv.partyName && inv.partyName.trim().toLowerCase() === custName) return true;
      if (inv.supplierName && inv.supplierName.trim().toLowerCase() === custName) return true;
      return false;
    });

    // مطابقة كافة سندات القبض والصرف
    const custReceipts = receipts.filter(rcp => {
      if (rcp.customerId && custCodes.has(String(rcp.customerId).trim().toUpperCase())) return true;
      if (rcp.customerSystemNumber && custCodes.has(String(rcp.customerSystemNumber).trim().toUpperCase())) return true;
      if (rcp.partyCode && custCodes.has(String(rcp.partyCode).trim().toUpperCase())) return true;
      if (rcp.supplierShamelCode && custCodes.has(String(rcp.supplierShamelCode).trim().toUpperCase())) return true;
      if (rcp.customerName && rcp.customerName.trim().toLowerCase() === custName) return true;
      if (rcp.partyName && rcp.partyName.trim().toLowerCase() === custName) return true;
      return false;
    });

    // بناء قائمة الحركات المدمجة
    const movements = [];

    custInvoices.forEach(inv => {
      const isPurchase = inv.invoiceType === 'purchase' || inv.typeCode === 'H';
      const isSalesReturn = inv.invoiceType === 'sales_return' || inv.typeCode === 'S';
      const isPurchaseReturn = inv.invoiceType === 'purchase_return' || inv.typeCode === 'M';
      const isSales = !isPurchase && !isSalesReturn && !isPurchaseReturn;
      const amount = Number(inv.summary?.totalAmount ?? inv.totalAmount) || 0;

      let type = 'sales_invoice';
      let typeTitle = 'فاتورة مبيعات';
      let debit = 0;
      let credit = 0;

      if (!isSupplier) {
        // حساب زبون: المبيعات تزيد الدين، والمردودات تنقصه
        if (isSales) {
          type = 'sales_invoice';
          typeTitle = 'فاتورة مبيعات';
          debit = amount;
        } else if (isSalesReturn) {
          type = 'sales_return';
          typeTitle = 'مردودات مبيعات';
          credit = amount;
        } else if (isPurchase) {
          type = 'purchase_invoice';
          typeTitle = 'فاتورة مشتريات';
          credit = amount;
        }
      } else {
        // حساب مورد: المشتريات تزيد حقه (دائن)، والمردودات تنقصه (مدين)
        if (isPurchase) {
          type = 'purchase_invoice';
          typeTitle = 'فاتورة مشتريات (توريد)';
          credit = amount;
        } else if (isPurchaseReturn) {
          type = 'purchase_return';
          typeTitle = 'مردودات مشتريات';
          debit = amount;
        } else if (isSales) {
          type = 'sales_invoice';
          typeTitle = 'فاتورة مبيعات';
          debit = amount;
        }
      }

      movements.push({
        type,
        typeTitle,
        title: `${typeTitle} #${inv.invoiceNumber || inv.id}`,
        id: inv.id,
        refNumber: inv.invoiceNumber || inv.id,
        number: inv.invoiceNumber || inv.id,
        date: inv.createdAt,
        employeeName: inv.employeeName || 'الشامل لايت',
        paymentMethod: inv.paymentMethod || 'cash',
        debit,
        credit,
        amount,
        notes: inv.notes || '',
        itemsCount: (inv.items || []).length,
        items: inv.items || [],
        summary: inv.summary || null,
        totalProfit: inv.summary?.totalProfit || 0
      });
    });

    custReceipts.forEach(vch => {
      const isPayment = vch.voucherType === 'payment' || vch.typeCode === 'P';
      const amount = Number(vch.amount) || 0;

      let type = isPayment ? 'payment' : 'receipt';
      let typeTitle = isPayment ? 'سند صرف مالي' : 'سند قبض مالي';
      let debit = 0;
      let credit = 0;

      if (!isSupplier) {
        // زبون: سند القبض يسدد الدين (دائن)، وسند الصرف يزيد الدين (مدين)
        if (!isPayment) {
          credit = amount;
        } else {
          debit = amount;
        }
      } else {
        // مورد: سند الصرف يسدد حقه (مدين)، وسند القبض يزيد حقه (دائن)
        if (isPayment) {
          debit = amount;
        } else {
          credit = amount;
        }
      }

      const enrichedVch = enrichReceiptWithChecks(vch);
      movements.push({
        type,
        typeTitle,
        title: `${typeTitle} #${vch.voucherNumber || vch.receiptNumber || vch.id}`,
        id: vch.id,
        refNumber: vch.voucherNumber || vch.receiptNumber || vch.id,
        number: vch.voucherNumber || vch.receiptNumber || vch.id,
        date: vch.createdAt,
        employeeName: vch.employeeName || 'الشامل لايت',
        paymentMethod: vch.paymentMethod || 'cash',
        cashAmount: Number(vch.cashAmount) || 0,
        checkAmount: Number(vch.checkAmount) || 0,
        checks: enrichedVch.checks || [],
        checksCount: enrichedVch.checksCount || 0,
        hasChecks: Boolean(enrichedVch.hasChecks),
        isCheckVoucher: Boolean(enrichedVch.isCheckVoucher),
        checksRequired: Boolean(enrichedVch.checksRequired),
        needsCheckImages: Boolean(enrichedVch.needsCheckImages),
        debit,
        credit,
        amount,
        notes: vch.description ? `${vch.description} ${vch.notes ? `(${vch.notes})` : ''}` : (vch.notes || ''),
        itemsCount: 0
      });
    });

    // ترتيب الحركات تصاعدياً حسب التاريخ لاحتساب الرصيد التراكمي بدقة
    movements.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // احتساب الرصيد التراكمي بدقة بعد كل حركة (للزبون: مدين-دائن، وللمورد: دائن-مدين ليتطابق مع رصيد الشامل)
    let running = 0;
    movements.forEach(m => {
      running += isSupplier ? (m.credit - m.debit) : (m.debit - m.credit);
      m.balanceAfter = Math.round(running * 100) / 100;
    });

    // دالة استخراج التاريخ YYYY-MM-DD بدقة ومناعة ضد فروق المناطق الزمنية
    const toDateYmd = (val) => {
      if (!val) return '';
      if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
        return val.substring(0, 10);
      }
      try {
        const d = new Date(val);
        if (isNaN(d.getTime())) return '';
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      } catch (_) {
        return '';
      }
    };

    // تطبيق فلتر الفترة الزمنية بدقة تامة (بعد احتساب الرصيد التراكمي حتى لا يتأثر)
    let filteredMovements = movements.filter(m => {
      const mDateStr = toDateYmd(m.date);
      if (fromDateStr && mDateStr && mDateStr < fromDateStr) return false;
      if (toDateStr && mDateStr && mDateStr > toDateStr) return false;
      return true;
    });

    // تطبيق فلتر نوع الحركة
    if (filterType !== 'all') {
      filteredMovements = filteredMovements.filter(m => {
        if (filterType === 'invoices') return m.type.includes('invoice') || m.type.includes('return');
        if (filterType === 'vouchers') return m.type === 'receipt' || m.type === 'payment';
        if (filterType === 'receipts') return m.type === 'receipt';
        if (filterType === 'payments') return m.type === 'payment';
        return true;
      });
    }

    // ترتيب الحركات المفلترة حسب خيار المستخدم (الأحدث أولاً افتراضياً)
    if (sortOrder === 'asc') {
      filteredMovements.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    } else {
      filteredMovements.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }

    const totalSales = movements.filter(m => m.type === 'sales_invoice').reduce((s, m) => s + m.amount, 0);
    const totalPurchased = movements.filter(m => m.type === 'purchase_invoice').reduce((s, m) => s + m.amount, 0);
    const totalPaid = movements.filter(m => m.type === 'receipt').reduce((s, m) => s + m.amount, 0);
    const totalPayments = movements.filter(m => m.type === 'payment').reduce((s, m) => s + m.amount, 0);
    const totalReturns = movements.filter(m => m.type.includes('return')).reduce((s, m) => s + m.amount, 0);
    const lastReceipt = [...movements].reverse().find(m => m.type === (isSupplier ? 'payment' : 'receipt'));
    const lastInvoice = [...movements].reverse().find(m => m.type.includes('invoice'));

    const balance = parseFloat(customer.balance) || Math.round(running * 100) / 100;

    const summary = {
      totalSales,
      totalPurchased,
      totalPaid: isSupplier ? totalPayments : totalPaid,
      totalInvoiced: isSupplier ? totalPurchased : totalSales,
      totalPayments,
      totalReturns,
      invoicesCount: custInvoices.length,
      receiptsCount: custReceipts.filter(r => r.voucherType !== 'payment' && r.typeCode !== 'P').length,
      paymentsCount: custReceipts.filter(r => r.voucherType === 'payment' || r.typeCode !== 'P').length,
      transactionsCount: movements.length,
      isDebtor: balance > 0,
      isCreditor: balance < 0,
      isSettled: balance === 0,
      lastReceiptDate: lastReceipt ? lastReceipt.date : null,
      lastReceiptAmount: lastReceipt ? lastReceipt.amount : 0,
      lastInvoiceDate: lastInvoice ? lastInvoice.date : null,
      lastInvoiceAmount: lastInvoice ? lastInvoice.amount : 0
    };

    // إحصائيات خاصة بالفترة المفلترة المحددة
    const periodDebit = filteredMovements.reduce((s, m) => s + (m.debit || 0), 0);
    const periodCredit = filteredMovements.reduce((s, m) => s + (m.credit || 0), 0);
    const periodSales = filteredMovements.filter(m => m.type === 'sales_invoice').reduce((s, m) => s + m.amount, 0);
    const periodPurchased = filteredMovements.filter(m => m.type === 'purchase_invoice').reduce((s, m) => s + m.amount, 0);
    const periodPaid = filteredMovements.filter(m => m.type === 'receipt').reduce((s, m) => s + m.amount, 0);
    const periodPayments = filteredMovements.filter(m => m.type === 'payment').reduce((s, m) => s + m.amount, 0);
    const periodReturns = filteredMovements.filter(m => m.type.includes('return')).reduce((s, m) => s + m.amount, 0);
    const periodInvoicesCount = filteredMovements.filter(m => m.type.includes('invoice') || m.type.includes('return')).length;
    const periodVouchersCount = filteredMovements.filter(m => m.type === 'receipt' || m.type === 'payment').length;

    const periodSummary = {
      periodDebit: Math.round(periodDebit * 100) / 100,
      periodCredit: Math.round(periodCredit * 100) / 100,
      periodNetChange: Math.round((isSupplier ? (periodCredit - periodDebit) : (periodDebit - periodCredit)) * 100) / 100,
      periodSales: Math.round((isSupplier ? periodPurchased : periodSales) * 100) / 100,
      periodPurchased: Math.round(periodPurchased * 100) / 100,
      periodPaid: Math.round((isSupplier ? periodPayments : periodPaid) * 100) / 100,
      periodPayments: Math.round(periodPayments * 100) / 100,
      periodReturns: Math.round(periodReturns * 100) / 100,
      periodInvoicesCount,
      periodVouchersCount,
      totalMovements: filteredMovements.length
    };

    return {
      customer,
      isSupplier,
      balance,
      summary,
      periodSummary,
      movements: filteredMovements,
      allMovementsCount: movements.length,
      filteredCount: filteredMovements.length,
      appliedFilters: { fromDate: fromDateStr, toDate: toDateStr, sortOrder, filterType },
      transactions: filteredMovements,
      invoices: custInvoices,
      receipts: custReceipts
    };
  },


  // الإعدادات — SWR فوري بدون أي إعدادات أو كلمات مرور ثابتة في الكود
  async getSettingsAsync(forceCloud = false) {
    const res = await swrFetch({
      key: 'settings',
      getCache: () => _settingsCache,
      getTime: () => _settingsCacheTime,
      ttlMs: LIST_CACHE_TTL_MS,
      force: forceCloud,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'general').maybeSingle(),
          5000
        );
        if (!error && data && data.data && typeof data.data === 'object') {
          if (startVer === _cacheVersion.settings) {
            _settingsCache = { ...data.data };
            _settingsCacheTime = Date.now();
          }
        }
      }
    });
    return res && typeof res === 'object' ? res : this.getSettings();
  },

  getSettings() {
    return _settingsCache && typeof _settingsCache === 'object' ? _settingsCache : {};
  },

  async saveSettings(newSettings) {
    const current = (await this.getSettingsAsync(true)) || {};
    const incoming = newSettings && typeof newSettings === 'object' ? { ...newSettings } : {};
    const allowClearTelegram = Boolean(incoming.clearTelegram);
    delete incoming.clearTelegram;

    if (typeof incoming.telegramBotToken === 'string') {
      incoming.telegramBotToken = incoming.telegramBotToken.trim();
      if (!incoming.telegramBotToken && !allowClearTelegram && current.telegramBotToken) {
        delete incoming.telegramBotToken;
      }
    }
    if (typeof incoming.telegramChatId === 'string') {
      incoming.telegramChatId = incoming.telegramChatId.trim();
      if (!incoming.telegramChatId && !allowClearTelegram && current.telegramChatId) {
        delete incoming.telegramChatId;
      }
    }

    const updated = {
      ...current,
      ...incoming
    };
    if (getSb()) {
      const res = await syncSettingsToSupabase(updated);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ الإعدادات في قاعدة البيانات الدائمة (Supabase): ' + (res?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('settings');
    _settingsCache = updated;
    _settingsCacheTime = Date.now();
    safeNotifyStoreServers('saveSettings');
    return updated;
  },

  // -----------------------------------------------------------
  // نظام النسخ الاحتياطي وحماية البيانات
  // -----------------------------------------------------------
  createBackup(label = 'manual') {
    const products = this.getProducts();
    const invoices = this.getInvoices();
    const customers = this.getCustomers();
    const receipts = this.getReceipts();
    const settings = this.getSettings();

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const dateStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const filename = `backup_${dateStr}_${label}.json`;
    const filePath = path.join(BACKUPS_DIR, filename);

    const payload = {
      system: 'شركة أبو رامز - نظام المبيعات والفواتير',
      version: '1.0',
      label,
      createdAt: now.toISOString(),
      counts: {
        products: products.length,
        invoices: invoices.length,
        customers: customers.length,
        receipts: receipts.length
      },
      data: {
        settings,
        products,
        invoices,
        customers,
        receipts
      }
    };

    const jsonStr = JSON.stringify(payload, null, 2);
    fs.writeFileSync(filePath, jsonStr, 'utf-8');

    // تدوير وحفظ آخر 30 نسخة احتياطية فقط لمنع امتلاء القرص
    try {
      const files = fs.readdirSync(BACKUPS_DIR)
        .filter(f => f.startsWith('backup_') && f.endsWith('.json'))
        .map(f => ({ name: f, time: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs }))
        .sort((a, b) => b.time - a.time);

      if (files.length > 30) {
        files.slice(30).forEach(oldF => {
          try { fs.unlinkSync(path.join(BACKUPS_DIR, oldF.name)); } catch (e) {}
        });
      }
    } catch (e) {
      console.warn('Backup cleanup warning:', e.message);
    }

    return {
      filename,
      filePath,
      sizeBytes: Buffer.byteLength(jsonStr),
      createdAt: now.toISOString(),
      counts: payload.counts
    };
  },

  getBackupList() {
    if (!fs.existsSync(BACKUPS_DIR)) return [];
    const files = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.startsWith('backup_') && f.endsWith('.json'))
      .map(filename => {
        const fullPath = path.join(BACKUPS_DIR, filename);
        const stats = fs.statSync(fullPath);
        return {
          filename,
          sizeBytes: stats.size,
          sizeFormatted: (stats.size / 1024).toFixed(1) + ' KB',
          createdAt: stats.mtime.toISOString(),
          isAuto: filename.includes('auto')
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return files;
  },

  getBackupFilePath(filename) {
    const safeName = path.basename(filename);
    const fullPath = path.join(BACKUPS_DIR, safeName);
    if (fs.existsSync(fullPath)) return fullPath;
    return null;
  },

  async restoreBackup(backupPayload) {
    if (!backupPayload || !backupPayload.data) {
      throw new Error('ملف النسخة الاحتياطية غير صالح أو تالف');
    }

    const { products, invoices, customers, receipts, settings } = backupPayload.data;

    // 1. أخذ نسخة أمان احترازية فورية قبل تطبيق الاستعادة
    this.createBackup('pre_restore_safety');

    // 2. تطبيق الاستعادة في Supabase أولاً قبل تثبيت الكاش
    const sb = getSb();
    if (sb) {
      if (Array.isArray(products) && products.length > 0) {
        const res = await upsertRowsSafe('products', products, mapProductRow, 100);
        if (!res.success) throw new Error('فشل استعادة الأصناف إلى Supabase: ' + res.error);
      }
      if (Array.isArray(invoices) && invoices.length > 0) {
        const res = await upsertRowsSafe('invoices', invoices, mapInvoiceRow, 100);
        if (!res.success) throw new Error('فشل استعادة الفواتير إلى Supabase: ' + res.error);
      }
      if (Array.isArray(customers) && customers.length > 0) {
        const res = await upsertRowsSafe('customers', customers, mapCustomerRow, 100);
        if (!res.success) throw new Error('فشل استعادة الزبائن إلى Supabase: ' + res.error);
      }
      if (Array.isArray(receipts) && receipts.length > 0) {
        const res = await upsertRowsSafe('receipts', receipts, mapReceiptRow, 100);
        if (!res.success) throw new Error('فشل استعادة السندات إلى Supabase: ' + res.error);
      }
      if (settings && typeof settings === 'object') {
        const currentSettings = (await this.getSettingsAsync(true).catch(() => this.getSettings())) || {};
        const mergedSettings = { ...settings };
        if (!mergedSettings.telegramBotToken && currentSettings.telegramBotToken) {
          mergedSettings.telegramBotToken = currentSettings.telegramBotToken;
        }
        if (!mergedSettings.telegramChatId && currentSettings.telegramChatId) {
          mergedSettings.telegramChatId = currentSettings.telegramChatId;
        }
        settings = mergedSettings;
        const res = await syncSettingsToSupabase(settings);
        if (!res || !res.success) throw new Error('فشل استعادة الإعدادات إلى Supabase: ' + (res?.error || 'خطأ غير معروف'));
      }
    }

    // 3. تثبيت الكاش في الذاكرة بعد نجاح الحفظ الدائم فقط
    if (Array.isArray(products)) {
      bumpCacheVersion('products');
      _productsCache = products;
      _productsCacheTime = Date.now();
    }
    if (Array.isArray(invoices)) {
      bumpCacheVersion('invoices');
      _invoicesCache = invoices;
      _invoicesCacheTime = Date.now();
    }
    if (Array.isArray(customers)) {
      bumpCacheVersion('customers');
      _customersCache = customers;
      _customersCacheTime = Date.now();
    }
    if (Array.isArray(receipts)) {
      bumpCacheVersion('receipts');
      _receiptsCache = receipts;
      _receiptsCacheTime = Date.now();
    }
    if (settings && typeof settings === 'object') {
      bumpCacheVersion('settings');
      _settingsCache = settings;
      _settingsCacheTime = Date.now();
    }
    safeNotifyStoreServers('restoreBackup');

    return {
      success: true,
      restoredAt: new Date().toISOString(),
      counts: {
        products: Array.isArray(products) ? products.length : 0,
        invoices: Array.isArray(invoices) ? invoices.length : 0,
        customers: Array.isArray(customers) ? customers.length : 0,
        receipts: Array.isArray(receipts) ? receipts.length : 0
      }
    };
  },

  async resetSales() {
    const sb = getSb();
    if (sb) {
      const [invDel, rcpDel] = await Promise.all([
        withTimeout(sb.from('invoices').delete().neq('id', '___non_existent___'), 10000),
        withTimeout(sb.from('receipts').delete().neq('id', '___non_existent___'), 10000)
      ]);
      if (invDel && invDel.error) {
        throw new Error('تعذر حذف الفواتير من قاعدة البيانات الدائمة (Supabase): ' + invDel.error.message);
      }
      if (rcpDel && rcpDel.error) {
        throw new Error('تعذر حذف السندات من قاعدة البيانات الدائمة (Supabase): ' + rcpDel.error.message);
      }
    }
    bumpCacheVersion('invoices');
    bumpCacheVersion('receipts');
    _invoicesCache = [];
    _invoicesCacheTime = Date.now();
    _receiptsCache = [];
    _receiptsCacheTime = Date.now();
    return { success: true };
  },

  // جلب معلومات آخر مزامنة من الذاكرة المؤقتة المربوطة بـ Supabase
  getLastSyncMeta() {
    return _syncMetaCache.products || { lastSyncAt: null, itemsCount: 0 };
  },

  // مزامنة دفعة أصناف من برنامج الشامل لايت
  async syncBatchProducts(items, options = {}) {
    const {
      mode = 'full',        // 'full', 'prices_only', 'stock_only'
      dryRun = false,       // وضع التجربة (بدون حفظ فعلي)
      editorName = 'مزامنة الشامل لايت'
    } = options;

    if (!Array.isArray(items) || items.length === 0) {
      return {
        success: false,
        error: 'دفعة الأصناف فارغة أو غير صالحة',
        summary: { totalReceived: 0, created: 0, updated: 0, unchanged: 0, suspended: 0, errors: [] }
      };
    }

    if (getSb() && (_productsCache === null || (_productsCacheTime === 0 && (!Array.isArray(_productsCache) || _productsCache.length === 0)))) {
      try { await this.getProductsAsync(true); } catch (_) {}
    }

    const products = this.getProducts().map(p => ({ ...p }));
    const now = new Date().toISOString();

    // إنشاء خريطة سريعة للأصناف الحالية بالكود (Case-insensitive) بربط مرجعي مباشر للكائن (تمنع أي خطأ إزاحة بالمصفوفة)
    const productMap = new Map();
    products.forEach((p) => {
      if (p.code) {
        productMap.set(String(p.code).trim().toUpperCase(), p);
      }
    });

    const summary = {
      totalReceived: items.length,
      created: 0,
      updated: 0,
      unchanged: 0,
      suspended: 0,
      errors: [],
      details: []
    };

    const updatedOrNewProducts = [];
    const suspendedIdsToDelete = [];

    for (const item of items) {
      try {
        if (!item || !item.code || !item.name) {
          summary.errors.push(`صنف غير مكتمل: ${JSON.stringify(item)}`);
          continue;
        }

        const cleanCode = String(item.code).trim();
        const codeKey = cleanCode.toUpperCase();
        const existing = productMap.get(codeKey);

        const newSellPrice = item.sellPrice !== undefined ? Math.max(0, parseFloat(item.sellPrice) || 0) : null;
        const newCostPrice = item.costPrice !== undefined ? Math.max(0, parseFloat(item.costPrice) || 0) : null;
        const newStock = item.stock !== undefined ? Math.max(0, parseInt(item.stock) || 0) : null;
        const isSuspended = Boolean(item.isSuspended) || 
          (item.name && (item.name.trim() === 'ملغي' || item.name.includes('ملغي') || item.name.includes('مجمد')));

        // إذا كان الصنف مجمداً أو ملغياً في الشامل، يجب حذفه إن كان موجوداً، وعدم إضافته نهائياً إذا كان جديداً
        if (isSuspended) {
          if (existing) {
            const idx = products.findIndex(p => p.id === existing.id);
            if (idx !== -1) products.splice(idx, 1);
            productMap.delete(codeKey);
            if (!dryRun && existing.id) {
              suspendedIdsToDelete.push(String(existing.id));
            }
            summary.details.push({ code: cleanCode, name: existing.name, action: 'purged_suspended' });
          }
          summary.suspended++;
          continue; // تخطي الصنف وعدم إضافته إطلاقاً لقاعدة البيانات أو الموقع
        }

        if (existing) {
          // --- الصنف موجود مسبقاً: تحديث آمن ودقيق للأسعار ورأس المال والكميات والاسم مع الحفاظ على الصور ---
          let changed = false;
          const changes = [];

          // 0. تحديث اسم الصنف إن تغير في الشامل
          if (item.name && String(item.name).trim()) {
            const cleanName = String(item.name).trim();
            if (existing.name !== cleanName) {
              changes.push(`اسم الصنف: من "${existing.name}" إلى "${cleanName}"`);
              existing.name = cleanName;
              changed = true;
            }
          }

          // 1. تحديث سعر البيع
          if (mode !== 'stock_only' && newSellPrice !== null) {
            if (existing.sellPrice !== newSellPrice) {
              changes.push(`سعر البيع: من ${existing.sellPrice} إلى ${newSellPrice}`);
              existing.sellPrice = newSellPrice;
              changed = true;
            }
          }

          // 2. تحديث رأس المال (التكلفة) داخلياً
          if (newCostPrice !== null && existing.costPrice !== newCostPrice) {
            changes.push(`رأس المال: من ${existing.costPrice} إلى ${newCostPrice}`);
            existing.costPrice = newCostPrice;
            changed = true;
          }

          // 3. تحديث كمية المخزون
          if (mode !== 'prices_only' && newStock !== null) {
            if (existing.stock !== newStock) {
              changes.push(`المخزون: من ${existing.stock} إلى ${newStock}`);
              existing.stock = newStock;
              existing.lastStockUpdate = now;
              existing.lastStockEditor = editorName;
              changed = true;
            }
          }

          // 4. حالة الإيقاف
          if (existing.isSuspended !== isSuspended) {
            existing.isSuspended = isSuspended;
            changes.push(`حالة التوفر: ${isSuspended ? 'متوقف' : 'متاح'}`);
            changed = true;
          }

          // 5. الباركود
          if (item.barcode && existing.barcode !== String(item.barcode).trim()) {
            existing.barcode = String(item.barcode).trim();
            changed = true;
          }

          if (changed) {
            existing.updatedAt = now;
            existing.lastSyncAt = now;
            if (!dryRun) {
              updatedOrNewProducts.push(existing);
            }
            summary.updated++;
            summary.details.push({ code: cleanCode, name: existing.name, action: 'updated', changes });
          } else {
            summary.unchanged++;
          }

          if (isSuspended) {
            summary.suspended++;
          }

        } else {
          // --- صنف جديد قادم من الشامل: إضافة في نهاية المصفوفة مع تصنيف تلقائي وصورة افتراضية ---
          const categoryResult = categorizeProduct(item.name);
          const defaultImage = getDefaultImageForCategory(categoryResult.sub);
          const cleanSlug = cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '') || 'item';
          const safeId = 'prod-' + cleanSlug + '-' + computeShortHash(codeKey);

          const newProduct = {
            id: safeId,
            code: cleanCode,
            name: String(item.name).trim(),
            brand: (item.brand && item.brand !== 'أخرى') ? item.brand : detectBrand(item.name).brand,
            brandAr: (item.brandAr && item.brandAr !== 'أخرى / عام') ? item.brandAr : detectBrand(item.name).brandAr,
            mainCategory: categoryResult.main,
            category: categoryResult.sub,
            costPrice: newCostPrice || 0,
            sellPrice: newSellPrice || 0,
            stock: (mode === 'prices_only') ? 0 : (newStock || 0),
            barcode: item.barcode ? String(item.barcode).trim() : '',
            unit: item.unit || 'قطعة',
            image: item.image || defaultImage,
            description: item.description || `${item.name} (كود: ${cleanCode})`,
            isSuspended: isSuspended,
            createdAt: now,
            updatedAt: now,
            lastSyncAt: now,
            lastStockUpdate: now,
            lastStockEditor: editorName
          };

          if (!dryRun) {
            products.push(newProduct);
            productMap.set(codeKey, newProduct);
            updatedOrNewProducts.push(newProduct);
          }
          summary.created++;
          if (isSuspended) summary.suspended++;
          summary.details.push({ code: cleanCode, name: newProduct.name, action: 'created', price: newSellPrice, stock: newStock });
        }
      } catch (err) {
        summary.errors.push(`خطأ في معالجة الصنف ${item?.code}: ${err.message}`);
      }
    }

    let persisted = false;
    let persistError = null;
    const sb = getSb();

    // إذا لم يكن الوضع تجريبياً، نثبت الحفظ في Supabase أولاً قبل تحديث الكاش أو حالة المزامنة
    if (!dryRun) {
      const validProcessed = summary.created + summary.updated + summary.unchanged + summary.suspended;
      if (validProcessed === 0 && summary.errors.length > 0) {
        persistError = summary.errors[0];
      } else {
        if (updatedOrNewProducts.length > 0) {
          this.createBackup('pre_sync_batch');
        }

        const syncMetaObj = {
          lastSyncAt: now,
          mode,
          itemsReceived: items.length,
          created: summary.created,
          updated: summary.updated,
          unchanged: summary.unchanged,
          suspended: summary.suspended,
          totalCatalogProducts: products.length,
          editorName
        };

        const persistRes = await persistSyncBatch({
          table: 'products',
          itemsToPersist: updatedOrNewProducts,
          mapperFn: mapProductRow,
          uniqueCol: 'code',
          extractKey: p => p.code,
          deleteIds: suspendedIdsToDelete,
          metaId: 'sync_meta',
          metaObj: syncMetaObj,
          summary,
          chunkSize: 100
        });

        persisted = persistRes.persisted;
        persistError = persistRes.error;

        if (persisted) {
          bumpCacheVersion('products');
          _productsCache = products;
          _productsCacheTime = Date.now();
          _syncMetaCache.products = syncMetaObj;
          safeNotifyStoreServers('syncBatchProducts');
        } else {
          console.warn('⚠️ فشل تأكيد حفظ دفعة الأصناف في Supabase:', persistError);
        }
      }
    }

    const totalCatalogCount = persisted ? products.length : this.getProducts().length;
    const successFlag = dryRun
      ? (summary.created + summary.updated + summary.unchanged + summary.suspended > 0 || summary.errors.length === 0)
      : persisted;

    return {
      success: successFlag,
      persisted,
      ...(persistError ? { error: persistError } : {}),
      verifiedSample: persisted
        ? updatedOrNewProducts.slice(0, 3).map(p => ({ code: p.code, name: p.name, sellPrice: p.sellPrice, stock: p.stock }))
        : [],
      storageType: sb ? 'Supabase Cloud PostgreSQL' : 'Unavailable',
      dryRun,
      summary,
      totalCatalogProducts: totalCatalogCount,
      timestamp: now
    };
  },

  // إعادة ضبط واستبدال جميع الأصناف بالكامل بنظافة تامة من الشامل
  async resetAllProducts(items, options = {}) {
    const { dryRun = false, editorName = 'إعادة بناء نظيفة من الشامل' } = options;
    if (!Array.isArray(items) || items.length === 0) {
      return { success: false, error: 'قائمة الأصناف فارغة' };
    }
    const current = this.getProducts();
    const curMap = new Map();
    current.forEach(p => { if (p.code) curMap.set(p.code.toUpperCase(), p); });

    this.createBackup('pre_reset_products');
    const now = new Date().toISOString();
    const rebuilt = [];

    for (const item of items) {
      if (!item || !item.code || !item.name) continue;
      const cleanCode = String(item.code).trim();
      const codeKey = cleanCode.toUpperCase();
      const existing = curMap.get(codeKey);

      const sellPrice = item.sellPrice !== undefined ? Math.max(0, parseFloat(item.sellPrice) || 0) : 0;
      const costPrice = item.costPrice !== undefined ? Math.max(0, parseFloat(item.costPrice) || 0) : 0;
      const stock = item.stock !== undefined ? Math.max(0, parseInt(item.stock) || 0) : 0;
      const isSuspended = Boolean(item.isSuspended);
      const barcode = item.barcode ? String(item.barcode).trim() : '';

      let mainCategory, category, image;
      if (existing && existing.category && existing.category !== 'عام') {
        mainCategory = existing.mainCategory || 'أجهزة كهربائية كبيرة';
        category = existing.category;
        image = existing.image;
      } else {
        const catRes = categorizeProduct(item.name);
        mainCategory = catRes.main;
        category = catRes.sub;
        image = (existing && existing.image) ? existing.image : getDefaultImageForCategory(catRes.sub);
      }

      rebuilt.push({
        id: existing ? existing.id : 'prod-' + cleanCode.toLowerCase().replace(/[^a-z0-9]/g, ''),
        code: cleanCode,
        name: String(item.name).trim(),
        brand: (existing && existing.brand && existing.brand !== 'أخرى') ? existing.brand : detectBrand(item.name).brand,
        brandAr: (existing && existing.brandAr && existing.brandAr !== 'أخرى / عام') ? existing.brandAr : detectBrand(item.name).brandAr,
        mainCategory,
        category,
        costPrice,
        sellPrice,
        stock,
        barcode,
        unit: item.unit || 'قطعة',
        image: image || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80',
        description: (existing && existing.description) ? existing.description : `${item.name} (كود: ${cleanCode})`,
        isSuspended,
        createdAt: existing && existing.createdAt ? existing.createdAt : now,
        updatedAt: now,
        lastSyncAt: now,
        lastStockUpdate: now,
        lastStockEditor: editorName
      });
    }

    let persisted = false;
    let persistError = null;
    const sb = getSb();

    if (!dryRun) {
      const syncMetaObj = {
        lastSyncAt: now,
        mode: 'reset_all',
        itemsReceived: items.length,
        totalCatalogProducts: rebuilt.length,
        editorName
      };

      const persistRes = await persistSyncBatch({
        table: 'products',
        itemsToPersist: rebuilt,
        mapperFn: mapProductRow,
        uniqueCol: 'code',
        extractKey: p => p.code,
        metaId: 'sync_meta',
        metaObj: syncMetaObj,
        chunkSize: 100
      });

      persisted = persistRes.persisted;
      persistError = persistRes.error;

      if (persisted) {
        bumpCacheVersion('products');
        _productsCache = rebuilt;
        _productsCacheTime = Date.now();
        _syncMetaCache.products = syncMetaObj;
        safeNotifyStoreServers('resetAllProducts');
      } else {
        console.error('Supabase resetAllProducts error:', persistError);
      }
    }

    return {
      success: dryRun ? true : persisted,
      persisted,
      ...(persistError ? { error: persistError } : {}),
      dryRun,
      totalCatalogProducts: persisted ? rebuilt.length : current.length,
      storageType: sb ? 'Supabase Cloud PostgreSQL' : 'Unavailable',
      timestamp: now
    };
  },

  // -------------------------------------------------------------
  // مزامنة دفعة زبائن من برنامج الشامل لايت (syncBatchCustomers)
  // -------------------------------------------------------------
  async syncBatchCustomers(items, options = {}) {
    const {
      dryRun = false,
      syncMode = 'upsert',
      editorName = 'مزامنة الشامل لايت'
    } = options;

    if (!Array.isArray(items) || items.length === 0) {
      return {
        success: false,
        error: 'قائمة الزبائن فارغة أو غير صالحة',
        summary: { totalReceived: 0, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] }
      };
    }

    if (items.length > 1000) {
      return {
        success: false,
        error: 'الحد الأقصى لدفعة الزبائن هو 1000 سجل',
        summary: { totalReceived: items.length, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] }
      };
    }

    const sb = getSb();
    if (sb && (_customersCache === null || (_customersCacheTime === 0 && (!Array.isArray(_customersCache) || _customersCache.length === 0)))) {
      try { await this.getCustomersAsync(true); } catch (_) {}
    }

    const customers = this.getCustomers().map(c => ({ ...c }));
    const now = new Date().toISOString();

    // خريطة سريعة بكود الزبون من الشامل وبكافة المفاتيح الممكنة
    const custLookup = new Map();
    customers.forEach((c, idx) => {
      if (c.systemNumber) custLookup.set(String(c.systemNumber).trim().toUpperCase(), idx);
      if (c.shamelCode) custLookup.set(String(c.shamelCode).trim().toUpperCase(), idx);
      if (c.id) custLookup.set(String(c.id).trim().toUpperCase(), idx);
    });

    const summary = { totalReceived: items.length, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] };
    const updatedCustomers = [...customers];
    const changedOrNewCustomers = [];

    for (const item of items) {
      try {
        const shamelCode = String(item?.shamelCode || item?.code || item?.systemNumber || '').trim();
        const name = String(item?.name || '').trim();
        if (!shamelCode || !name) {
          summary.failed++;
          summary.errors.push(`سجل ناقص: كود=${shamelCode} اسم=${name}`);
          continue;
        }

        const key = shamelCode.toUpperCase();
        let existingIdx = custLookup.get(key);
        if (existingIdx === undefined && name) {
          const matchIdx = updatedCustomers.findIndex(c => c.name && c.name.trim().toLowerCase() === name.toLowerCase());
          if (matchIdx !== -1) existingIdx = matchIdx;
        }
        const exists = existingIdx !== undefined;

        if (exists && syncMode === 'new_only') { summary.unchanged++; continue; }
        if (!exists && syncMode === 'update_only') { summary.unchanged++; continue; }

        const phone = String(item.phone || item.mobile || '').trim();
        const mobile = String(item.mobile || item.phone || '').trim();
        const email = String(item.email || '').trim();
        const address = String(item.address || '').trim();
        const notes = String(item.notes || '').trim();
        const isStopped = Boolean(item.isStopped);

        // استخراج الرصيد من مختلف الحقول المحتملة
        let rawBal = item.balance !== undefined ? item.balance : (item.currentBalance !== undefined ? item.currentBalance : (item.debt !== undefined ? item.debt : (item.totalBalance !== undefined ? item.totalBalance : item.shamelBalance)));
        let itemBal = undefined;
        if (rawBal !== undefined && rawBal !== null) {
          const parsed = typeof rawBal === 'number' ? rawBal : parseFloat(String(rawBal).replace(/,/g, '').trim());
          if (!isNaN(parsed)) itemBal = Math.round(parsed * 100) / 100;
        }

        if (exists) {
          const cur = updatedCustomers[existingIdx];
          const curShamelBal = parseFloat(cur.shamelBalance !== undefined ? cur.shamelBalance : cur.balance) || 0;
          // مقارنة الرصيد مع shamelBalance أيضاً لضمان عدم تجاهل التغييرات
          const hasBalDiff = itemBal !== undefined && Math.abs(curShamelBal - itemBal) > 0.01;
          const changed =
            cur.name !== name ||
            (phone && cur.phone !== phone) ||
            (email && cur.email !== email) ||
            (address && cur.address !== address) ||
            hasBalDiff ||
            Boolean(cur.isStopped) !== isStopped;

          if (!changed) { summary.unchanged++; continue; }

          if (!dryRun) {
            let lastBalanceDiffDate = cur.lastBalanceDiffDate || cur.lastBalanceChangeDate || null;
            let previousBalance = cur.previousBalance !== undefined ? cur.previousBalance : curShamelBal;
            let balanceDifference = cur.balanceDifference || 0;
            let balanceHistory = Array.isArray(cur.balanceHistory) ? [...cur.balanceHistory] : [];

            if (hasBalDiff) {
              lastBalanceDiffDate = now;
              previousBalance = curShamelBal;
              balanceDifference = Math.round((itemBal - curShamelBal) * 100) / 100;
              balanceHistory.unshift({
                date: now,
                oldBalance: curShamelBal,
                newBalance: itemBal,
                difference: balanceDifference,
                source: 'shamel_sync'
              });
              if (balanceHistory.length > 50) balanceHistory = balanceHistory.slice(0, 50);
            }

            // دائماً نحدّث shamelBalance و balance معاً من قيمة الشامل
            const newBal = itemBal !== undefined ? itemBal : curShamelBal;
            updatedCustomers[existingIdx] = {
              ...cur,
              name,
              phone: phone || cur.phone || '',
              mobile: mobile || cur.mobile || '',
              email: email || cur.email || '',
              address: address || cur.address || '',
              notes: notes || cur.notes || '',
              isStopped,
              shamelBalance: newBal,
              balance: newBal,
              lastBalanceDiffDate,
              lastBalanceChangeDate: lastBalanceDiffDate,
              previousBalance,
              balanceDifference,
              balanceHistory,
              shamelCode,
              systemNumber: cur.systemNumber || shamelCode,
              syncedAt: now,
              syncedBy: editorName,
              updatedAt: now
            };
            changedOrNewCustomers.push(updatedCustomers[existingIdx]);
          }
          summary.updated++;
        } else {
          if (!dryRun) {
            const initialBal = itemBal !== undefined ? itemBal : 0;
            const cleanSlug = shamelCode.toLowerCase().replace(/[^a-z0-9]/g, '') || 'cust';
            const deterministicId = 'cust-shamel-' + cleanSlug + '-' + computeShortHash(key);
            const newCustomer = {
              id: deterministicId,
              systemNumber: shamelCode,
              shamelCode,
              name,
              phone,
              mobile,
              email,
              address,
              notes,
              isStopped,
              shamelBalance: initialBal,
              balance: initialBal,
              lastBalanceDiffDate: initialBal !== 0 ? now : null,
              lastBalanceChangeDate: initialBal !== 0 ? now : null,
              previousBalance: 0,
              balanceDifference: initialBal,
              balanceHistory: initialBal !== 0 ? [{
                date: now,
                oldBalance: 0,
                newBalance: initialBal,
                difference: initialBal,
                source: 'shamel_sync'
              }] : [],
              createdAt: now,
              updatedAt: now,
              syncedAt: now,
              syncedBy: editorName,
              source: 'shamel_sync'
            };
            updatedCustomers.push(newCustomer);
            custLookup.set(key, updatedCustomers.length - 1);
            changedOrNewCustomers.push(newCustomer);
          }
          summary.created++;
        }
      } catch (err) {
        summary.failed++;
        summary.errors.push(`خطأ في معالجة زبون: ${err.message}`);
      }
    }

    let persisted = false;
    let persistError = null;

    if (!dryRun) {
      const validProcessed = summary.created + summary.updated + summary.unchanged;
      if (validProcessed === 0 && summary.errors.length > 0) {
        persistError = summary.errors[0];
      } else {
        const custMeta = {
          lastSyncAt: now,
          mode: syncMode,
          itemsReceived: items.length,
          created: summary.created,
          updated: summary.updated,
          unchanged: summary.unchanged,
          failed: summary.failed,
          totalCustomers: updatedCustomers.length,
          editorName
        };

        const persistRes = await persistSyncBatch({
          table: 'customers',
          itemsToPersist: changedOrNewCustomers,
          mapperFn: mapCustomerRow,
          uniqueCol: 'systemNumber',
          extractKey: c => c.systemNumber || c.shamelCode,
          metaId: 'sync_customers_meta',
          metaObj: custMeta,
          summary,
          chunkSize: 100
        });

        persisted = persistRes.persisted;
        persistError = persistRes.error;

        if (persisted) {
          bumpCacheVersion('customers');
          _customersCache = updatedCustomers;
          _customersCacheTime = Date.now();
          _syncMetaCache.customers = custMeta;
          safeNotifyStoreServers('syncBatchCustomers');
          if (changedOrNewCustomers.length > 0) {
            console.log(`✅ تم حفظ مزامنة ${persistRes.upsertedCount} زبون في جدول customers بنجاح`);
          }
        } else {
          console.warn('⚠️ فشل تأكيد حفظ الزبائن في Supabase:', persistError);
        }
      }
    }

    const successFlag = dryRun
      ? (summary.failed === 0 || (summary.created + summary.updated + summary.unchanged) > 0)
      : persisted;

    return {
      success: successFlag,
      persisted,
      ...(persistError ? { error: persistError } : {}),
      verifiedSample: persisted
        ? (changedOrNewCustomers.length > 0 ? changedOrNewCustomers : updatedCustomers).slice(0, 3).map(c => ({ code: c.systemNumber || c.shamelCode, name: c.name, balance: c.balance }))
        : [],
      storageType: sb ? 'Supabase Cloud PostgreSQL' : 'Unavailable',
      dryRun,
      summary,
      totalCustomers: persisted ? updatedCustomers.length : this.getCustomers().length,
      timestamp: now
    };
  },

  // -------------------------------------------------------------
  // مزامنة دفعة موردين من برنامج الشامل لايت (syncBatchSuppliers)
  // -------------------------------------------------------------
  getSuppliers() {
    const list = Array.isArray(_suppliersCache) ? _suppliersCache : [];
    // استبعاد "مورد بضاعة قديمة" (S00000003) - حساب جرد داخلي وليس موردًا حقيقيًا
    const EXCLUDED_SUPPLIER_CODES = ['S00000003'];
    return list
      .filter(function(s) { return !EXCLUDED_SUPPLIER_CODES.includes(String(s.shamelCode || '').toUpperCase()); })
      .map(function(s) {
        var rawBal = typeof s.balance === 'number' ? s.balance : (parseFloat(String(s.balance || '0').replace(/,/g, '')) || 0);
        var shamelBal = s.shamelBalance !== undefined
          ? (typeof s.shamelBalance === 'number' ? s.shamelBalance : (parseFloat(String(s.shamelBalance || '0').replace(/,/g, '')) || 0))
          : rawBal;
        return Object.assign({}, s, { shamelBalance: shamelBal, balance: shamelBal });
      });
  },

  getLastCustomersSyncMeta() {
    return _syncMetaCache.customers;
  },

  getLastSuppliersSyncMeta() {
    return _syncMetaCache.suppliers;
  },

  async syncBatchSuppliers(items, options = {}) {
    const {
      dryRun = false,
      syncMode = 'upsert',
      editorName = 'مزامنة الشامل لايت'
    } = options;

    if (!Array.isArray(items) || items.length === 0) {
      return {
        success: false,
        error: 'قائمة الموردين فارغة أو غير صالحة',
        summary: { totalReceived: 0, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] }
      };
    }

    if (items.length > 500) {
      return {
        success: false,
        error: 'الحد الأقصى لدفعة الموردين هو 500 سجل',
        summary: { totalReceived: items.length, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] }
      };
    }

    const sb = getSb();
    if (sb && (_suppliersCache === null || (_suppliersCacheTime === 0 && (!Array.isArray(_suppliersCache) || _suppliersCache.length === 0)))) {
      try { await this.getSuppliersAsync(true); } catch (_) {}
    }

    const suppliers = this.getSuppliers().map(s => ({ ...s }));
    const now = new Date().toISOString();

    const shamelCodeMap = new Map();
    suppliers.forEach((s, idx) => {
      if (s.shamelCode) shamelCodeMap.set(String(s.shamelCode).trim().toUpperCase(), idx);
      if (s.id) shamelCodeMap.set(String(s.id).trim().toUpperCase(), idx);
    });

    const summary = { totalReceived: items.length, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] };
    const updatedSuppliers = [...suppliers];
    const changedOrNewSuppliers = [];

    for (const item of items) {
      try {
        const shamelCode = String(item?.shamelCode || item?.code || '').trim();
        const name = String(item?.name || '').trim();
        if (!shamelCode || !name) {
          summary.failed++;
          summary.errors.push(`سجل مورد ناقص: كود=${shamelCode} اسم=${name}`);
          continue;
        }

        // استبعاد المورد الوهمي "مورد بضاعة قديمة" (S00000003) كـ unchanged دون التأثير على إجمالي الدفعة
        if (shamelCode.toUpperCase() === 'S00000003' || name.includes('بضاعة قديمة')) {
          summary.unchanged++;
          continue;
        }

        const key = shamelCode.toUpperCase();
        let existingIdx = shamelCodeMap.get(key);
        if (existingIdx === undefined && name) {
          const matchIdx = updatedSuppliers.findIndex(s => s.name && s.name.trim().toLowerCase() === name.toLowerCase());
          if (matchIdx !== -1) existingIdx = matchIdx;
        }
        const exists = existingIdx !== undefined;

        if (exists && syncMode === 'new_only') { summary.unchanged++; continue; }
        if (!exists && syncMode === 'update_only') { summary.unchanged++; continue; }

        const phone = String(item.phone || item.mobile || '').trim();
        const mobile = String(item.mobile || item.phone || '').trim();
        const email = String(item.email || '').trim();
        const address = String(item.address || '').trim();
        const notes = String(item.notes || '').trim();
        const isStopped = Boolean(item.isStopped);

        let rawBal = item.balance !== undefined ? item.balance : (item.currentBalance !== undefined ? item.currentBalance : (item.totalBalance !== undefined ? item.totalBalance : item.shamelBalance));
        let itemBal = undefined;
        if (rawBal !== undefined && rawBal !== null) {
          const parsed = typeof rawBal === 'number' ? rawBal : parseFloat(String(rawBal).replace(/,/g, '').trim());
          if (!isNaN(parsed)) itemBal = Math.round(parsed * 100) / 100;
        }

        if (exists) {
          const cur = updatedSuppliers[existingIdx];
          const curShamelBal = parseFloat(cur.shamelBalance !== undefined ? cur.shamelBalance : cur.balance) || 0;
          // مقارنة مع shamelBalance لضمان اكتشاف الفروقات الحقيقية من الشامل
          const hasBalDiff = itemBal !== undefined && Math.abs(curShamelBal - itemBal) > 0.01;
          const changed =
            cur.name !== name ||
            (phone && cur.phone !== phone) ||
            (email && cur.email !== email) ||
            (address && cur.address !== address) ||
            hasBalDiff ||
            Boolean(cur.isStopped) !== isStopped;

          if (!changed) { summary.unchanged++; continue; }

          if (!dryRun) {
            let lastBalanceDiffDate = cur.lastBalanceDiffDate || cur.lastBalanceChangeDate || null;
            let previousBalance = cur.previousBalance !== undefined ? cur.previousBalance : curShamelBal;
            let balanceDifference = cur.balanceDifference || 0;
            let balanceHistory = Array.isArray(cur.balanceHistory) ? [...cur.balanceHistory] : [];

            if (hasBalDiff) {
              lastBalanceDiffDate = now;
              previousBalance = curShamelBal;
              balanceDifference = Math.round((itemBal - curShamelBal) * 100) / 100;
              balanceHistory.unshift({
                date: now,
                oldBalance: curShamelBal,
                newBalance: itemBal,
                difference: balanceDifference,
                source: 'shamel_sync'
              });
              if (balanceHistory.length > 50) balanceHistory = balanceHistory.slice(0, 50);
            }

            // دائماً نحدّث shamelBalance و balance معاً بالقيمة القادمة من الشامل
            const newBal = itemBal !== undefined ? itemBal : curShamelBal;
            updatedSuppliers[existingIdx] = {
              ...cur,
              name,
              phone: phone || cur.phone || '',
              mobile: mobile || cur.mobile || '',
              email: email || cur.email || '',
              address: address || cur.address || '',
              notes: notes || cur.notes || '',
              isStopped,
              shamelBalance: newBal,
              balance: newBal,
              lastBalanceDiffDate,
              lastBalanceChangeDate: lastBalanceDiffDate,
              previousBalance,
              balanceDifference,
              balanceHistory,
              updatedAt: now,
              syncedAt: now,
              syncedBy: editorName
            };
            changedOrNewSuppliers.push(updatedSuppliers[existingIdx]);
          }
          summary.updated++;
        } else {
          if (!dryRun) {
            const initialBal = itemBal !== undefined ? itemBal : 0;
            const cleanSlug = shamelCode.toLowerCase().replace(/[^a-z0-9]/g, '') || 'supp';
            const deterministicId = 'supp-shamel-' + cleanSlug + '-' + computeShortHash(key);
            const newSupplier = {
              id: deterministicId,
              shamelCode,
              name,
              phone,
              mobile,
              email,
              address,
              notes,
              isStopped,
              shamelBalance: initialBal,
              balance: initialBal,
              lastBalanceDiffDate: initialBal !== 0 ? now : null,
              lastBalanceChangeDate: initialBal !== 0 ? now : null,
              previousBalance: 0,
              balanceDifference: initialBal,
              balanceHistory: initialBal !== 0 ? [{
                date: now,
                oldBalance: 0,
                newBalance: initialBal,
                difference: initialBal,
                source: 'shamel_sync'
              }] : [],
              createdAt: now,
              updatedAt: now,
              syncedAt: now,
              syncedBy: editorName,
              source: 'shamel_sync'
            };
            updatedSuppliers.push(newSupplier);
            shamelCodeMap.set(key, updatedSuppliers.length - 1);
            changedOrNewSuppliers.push(newSupplier);
          }
          summary.created++;
        }
      } catch (err) {
        summary.failed++;
        summary.errors.push(`خطأ في معالجة مورد: ${err.message}`);
      }
    }

    let persisted = false;
    let persistError = null;

    if (!dryRun) {
      const validProcessed = summary.created + summary.updated + summary.unchanged;
      if (validProcessed === 0 && summary.errors.length > 0) {
        persistError = summary.errors[0];
      } else {
        const suppMeta = {
          lastSyncAt: now,
          mode: syncMode,
          itemsReceived: items.length,
          created: summary.created,
          updated: summary.updated,
          unchanged: summary.unchanged,
          failed: summary.failed,
          totalSuppliers: updatedSuppliers.length,
          excludedDummyCount: 0,
          editorName
        };

        const persistRes = await persistSyncBatch({
          table: 'suppliers',
          itemsToPersist: changedOrNewSuppliers,
          mapperFn: mapSupplierRow,
          uniqueCol: 'shamelCode',
          extractKey: s => s.shamelCode,
          metaId: 'sync_suppliers_meta',
          metaObj: suppMeta,
          summary,
          chunkSize: 100
        });

        persisted = persistRes.persisted;
        persistError = persistRes.error;

        if (persisted) {
          bumpCacheVersion('suppliers');
          _suppliersCache = updatedSuppliers;
          _suppliersCacheTime = Date.now();
          _syncMetaCache.suppliers = suppMeta;
          safeNotifyStoreServers('syncBatchSuppliers');
          if (changedOrNewSuppliers.length > 0) {
            console.log(`✅ تم حفظ مزامنة ${persistRes.upsertedCount} مورد في جدول suppliers بنجاح`);
          }
        } else {
          console.warn('⚠️ فشل تأكيد حفظ الموردين في Supabase:', persistError);
        }
      }
    }

    const successFlag = dryRun
      ? (summary.failed === 0 || (summary.created + summary.updated + summary.unchanged) > 0)
      : persisted;

    return {
      success: successFlag,
      persisted,
      ...(persistError ? { error: persistError } : {}),
      verifiedSample: persisted
        ? (changedOrNewSuppliers.length > 0 ? changedOrNewSuppliers : updatedSuppliers).slice(0, 3).map(s => ({ code: s.shamelCode, name: s.name, balance: s.balance }))
        : [],
      storageType: sb ? 'Supabase Cloud PostgreSQL' : 'Unavailable',
      dryRun,
      summary,
      totalSuppliers: persisted ? updatedSuppliers.length : this.getSuppliers().length,
      timestamp: now
    };
  },

  // -------------------------------------------------------------
  // مزامنة الفواتير من برنامج الشامل لايت (Invoices Sync)
  // -------------------------------------------------------------
  getLastInvoicesSyncMeta() {
    return _syncMetaCache.invoices;
  },

  async syncBatchInvoices(items, options = {}) {
    const {
      dryRun = false,
      syncMode = 'upsert',
      editorName = 'برنامج مزامنة الشامل'
    } = options;

    if (!Array.isArray(items) || items.length === 0) {
      return {
        success: false,
        error: 'قائمة الفواتير فارغة أو غير صالحة',
        summary: { totalReceived: 0, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] }
      };
    }

    const sb = getSb();
    if (sb) {
      const loads = [];
      if (_invoicesCache === null || (_invoicesCacheTime === 0 && (!Array.isArray(_invoicesCache) || _invoicesCache.length === 0))) {
        loads.push(this.getInvoicesAsync(true).catch(() => {}));
      }
      if (_customersCache === null || (_customersCacheTime === 0 && (!Array.isArray(_customersCache) || _customersCache.length === 0))) {
        loads.push(this.getCustomersAsync(true).catch(() => {}));
      }
      if (_suppliersCache === null || (_suppliersCacheTime === 0 && (!Array.isArray(_suppliersCache) || _suppliersCache.length === 0))) {
        loads.push(this.getSuppliersAsync(true).catch(() => {}));
      }
      if (loads.length > 0) await Promise.all(loads);
    }

    const invoices = this.getInvoices().map(inv => ({ ...inv }));
    const customers = this.getCustomers();
    const suppliers = this.getSuppliers();
    const now = new Date().toISOString();

    const custByCode = new Map();
    customers.forEach(c => {
      if (c.systemNumber) custByCode.set(String(c.systemNumber).trim().toUpperCase(), c);
      if (c.shamelCode) custByCode.set(String(c.shamelCode).trim().toUpperCase(), c);
      if (c.id) custByCode.set(String(c.id).trim().toUpperCase(), c);
    });

    const suppByCode = new Map();
    suppliers.forEach(s => {
      if (s.shamelCode) suppByCode.set(String(s.shamelCode).trim().toUpperCase(), s);
      if (s.id) suppByCode.set(String(s.id).trim().toUpperCase(), s);
    });

    const invLookup = new Map();
    invoices.forEach((inv, idx) => {
      if (inv.id) invLookup.set(String(inv.id).trim().toUpperCase(), idx);
      if (inv.invoiceNumber) invLookup.set(String(inv.invoiceNumber).trim().toUpperCase(), idx);
      if (inv.shamelNo) invLookup.set(String(inv.shamelNo).trim().toUpperCase(), idx);
      if (inv.shamelId) invLookup.set(String(inv.shamelId).trim(), idx);
    });

    const summary = { totalReceived: items.length, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] };
    const updatedInvoices = [...invoices];
    const changedOrNewInvoices = [];

    for (const raw of items) {
      try {
        const shamelId = raw?.shamelId || raw?.voucherId || raw?.id;
        const invNo = String(raw?.invoiceNumber || raw?.no || shamelId || '').trim();
        if (!invNo) {
          summary.failed++;
          summary.errors.push('تخطي فاتورة مجهولة الرقم');
          continue;
        }

        const partyCode = String(raw.partyCode || raw.accountNo || '').trim();
        const partyName = String(raw.partyName || raw.customerName || raw.person_name || 'نقداً').trim();
        const partyType = raw.partyType || (partyCode.startsWith('S') ? 'supplier' : (partyCode.startsWith('C') ? 'customer' : 'cash'));

        const matchedCust = custByCode.get(partyCode.toUpperCase());
        const matchedSupp = suppByCode.get(partyCode.toUpperCase());

        const typeCode = (raw.typeCode || raw.type || 'I').toUpperCase();
        let invType = 'sales';
        let invTypeAr = 'فاتورة مبيعات';
        if (typeCode === 'H') {
          invType = 'purchase';
          invTypeAr = 'فاتورة مشتريات';
        } else if (typeCode === 'S') {
          invType = 'sales_return';
          invTypeAr = 'مردودات مبيعات';
        } else if (typeCode === 'M') {
          invType = 'purchase_return';
          invTypeAr = 'مردودات مشتريات';
        }

        const invTotal = Number(raw.totalAmount ?? raw.total_amount) || 0;
        const cashAmt = Number(raw.cashAmount ?? raw.cash_amount) || 0;
        const checkAmt = Number(raw.checkAmount ?? raw.check_amount) || 0;
        const discountAmt = Number(raw.discountAmount ?? raw.deduction_amount) || 0;
        const vatAmt = Number(raw.vatAmount ?? raw.vat) || 0;

        let payMethod = raw.paymentMethod || 'cash';
        if (checkAmt > 0 && cashAmt === 0) payMethod = 'check';
        else if (checkAmt > 0 && cashAmt > 0) payMethod = 'mixed';
        else if (cashAmt === 0 && checkAmt === 0 && partyCode && partyCode !== 'A11111000') payMethod = 'installments';

        // معالجة بنود الأصناف بدقة تامة
        const processedItems = (raw.items || []).map(it => {
          const qty = Number(it.quantity) || 1;
          const uPrice = Number(it.unitPrice ?? it.sellPrice ?? it.unit_price) || 0;
          const cPrice = Number(it.costPrice ?? it.cost) || 0;
          const disc = Number(it.discount ?? it.item_discount_amount) || 0;
          const tSell = (qty * uPrice) - disc;
          const tCost = qty * cPrice;
          const uProfit = uPrice - cPrice;
          const tProfit = tSell - tCost;

          return {
            itemId: it.itemId || it.item_service_id || null,
            code: it.code || it.item_no || '',
            productName: it.productName || it.name || it.item_print_name || 'صنف',
            quantity: qty,
            unitPrice: uPrice,
            sellPrice: uPrice,
            costPrice: cPrice,
            discount: disc,
            totalPrice: tSell,
            totalSell: tSell,
            totalCost: tCost,
            unitProfit: uProfit,
            totalProfit: tProfit,
            barcode: it.barcode || it.item_unit_bar_code || ''
          };
        });

        const totalItemsCost = processedItems.reduce((acc, it) => acc + (it.totalCost || 0), 0);
        const totalItemsQty = processedItems.reduce((acc, it) => acc + (it.quantity || 0), 0);
        const rawProfit = invType === 'purchase' ? 0 : (invTotal - totalItemsCost);
        const totalProfit = invType === 'sales_return' ? -Math.abs(rawProfit) : rawProfit;
        const marginPct = (invTotal > 0 && invType === 'sales') ? Math.round((totalProfit / invTotal) * 1000) / 10 : 0;

        const invSummary = {
          totalAmount: invTotal,
          totalCost: totalItemsCost,
          totalProfit: totalProfit,
          profitMarginPercentage: marginPct,
          totalQuantity: totalItemsQty,
          itemsCount: processedItems.length
        };

        const targetId = 'shamel-inv-' + (shamelId || invNo);
        const lookupKey = targetId.toUpperCase();
        const altKey = String(invNo).toUpperCase();

        const existingIdx = invLookup.has(lookupKey) ? invLookup.get(lookupKey) :
                           (invLookup.has(altKey) ? invLookup.get(altKey) : -1);
        const exists = existingIdx !== -1;

        if (exists && syncMode === 'new_only') { summary.unchanged++; continue; }
        if (!exists && syncMode === 'update_only') { summary.unchanged++; continue; }

        const invRecord = {
          id: targetId,
          shamelId: Number(shamelId) || null,
          shamelNo: invNo,
          invoiceNumber: invNo,
          invoiceType: invType,
          typeCode,
          invoiceTypeArabic: invTypeAr,
          createdAt: raw.createdAt || raw.date || now,
          customerName: partyName,
          partyName,
          partyCode,
          partyType,
          customerId: matchedCust ? matchedCust.id : (raw.customerId || null),
          customerSystemNumber: matchedCust ? (matchedCust.systemNumber || matchedCust.shamelCode) : (partyCode || null),
          customerPhone: matchedCust ? (matchedCust.mobile || matchedCust.phone) : (raw.customerPhone || ''),
          customerAddress: matchedCust ? (matchedCust.address || '') : '',
          supplierId: matchedSupp ? matchedSupp.id : (raw.supplierId || null),
          supplierShamelCode: matchedSupp ? matchedSupp.shamelCode : (partyType === 'supplier' ? partyCode : null),
          supplierName: matchedSupp ? matchedSupp.name : (partyType === 'supplier' ? partyName : ''),
          employeeName: raw.employeeName || 'الشامل لايت',
          paymentMethod: payMethod,
          totalAmount: invTotal,
          cashAmount: cashAmt,
          checkAmount: checkAmt,
          discountAmount: discountAmt,
          vatAmount: vatAmt,
          notes: raw.notes || '',
          source: 'shamel_sync',
          syncedAt: now,
          syncedBy: editorName,
          summary: invSummary,
          items: processedItems
        };

        if (exists) {
          const cur = updatedInvoices[existingIdx];
          if (!dryRun) {
            const mergedInv = {
              ...cur,
              ...invRecord,
              id: cur.id || targetId,
              warrantyId: cur.warrantyId || invRecord.warrantyId,
              warrantyNumber: cur.warrantyNumber || invRecord.warrantyNumber,
              telegramStatus: cur.telegramStatus || invRecord.telegramStatus,
              internalNotes: cur.internalNotes || '',
              updatedAt: now
            };
            updatedInvoices[existingIdx] = mergedInv;
            changedOrNewInvoices.push(mergedInv);
          }
          summary.updated++;
        } else {
          if (!dryRun) {
            updatedInvoices.push(invRecord);
            invLookup.set(lookupKey, updatedInvoices.length - 1);
            invLookup.set(altKey, updatedInvoices.length - 1);
            changedOrNewInvoices.push(invRecord);
          }
          summary.created++;
        }
      } catch (err) {
        summary.failed++;
        summary.errors.push(`خطأ في معالجة فاتورة: ${err.message}`);
      }
    }

    let persisted = false;
    let persistError = null;

    if (!dryRun) {
      const validProcessed = summary.created + summary.updated + summary.unchanged;
      if (validProcessed === 0 && summary.errors.length > 0) {
        persistError = summary.errors[0];
      } else {
        const invMeta = {
          lastSyncAt: now,
          mode: syncMode,
          itemsReceived: items.length,
          created: summary.created,
          updated: summary.updated,
          unchanged: summary.unchanged,
          failed: summary.failed,
          totalInvoices: updatedInvoices.length,
          editorName
        };

        const persistRes = await persistSyncBatch({
          table: 'invoices',
          itemsToPersist: changedOrNewInvoices,
          mapperFn: mapInvoiceRow,
          metaId: 'sync_invoices_meta',
          metaObj: invMeta,
          summary,
          chunkSize: 100
        });

        persisted = persistRes.persisted;
        persistError = persistRes.error;

        if (persisted) {
          bumpCacheVersion('invoices');
          _invoicesCache = updatedInvoices;
          _invoicesCacheTime = Date.now();
          _syncMetaCache.invoices = invMeta;
          safeNotifyStoreServers('syncBatchInvoices');
        } else {
          console.warn('⚠️ فشل تأكيد حفظ الفواتير في Supabase:', persistError);
        }
      }
    }

    const successFlag = dryRun
      ? (summary.failed === 0 || (summary.created + summary.updated + summary.unchanged) > 0)
      : persisted;

    return {
      success: successFlag,
      persisted,
      ...(persistError ? { error: persistError } : {}),
      storageType: sb ? 'Supabase Cloud PostgreSQL' : 'Unavailable',
      dryRun,
      summary,
      totalInvoices: persisted ? updatedInvoices.length : this.getInvoices().length,
      timestamp: now
    };
  },

  // -------------------------------------------------------------
  // مزامنة سندات القبض والصرف من الشامل (Vouchers Sync)
  // -------------------------------------------------------------
  getLastVouchersSyncMeta() {
    return _syncMetaCache.vouchers;
  },

  async syncBatchVouchers(items, options = {}) {
    const {
      dryRun = false,
      syncMode = 'upsert',
      editorName = 'برنامج مزامنة الشامل'
    } = options;

    if (!Array.isArray(items) || items.length === 0) {
      return {
        success: false,
        error: 'قائمة السندات فارغة أو غير صالحة',
        summary: { totalReceived: 0, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] }
      };
    }

    const sb = getSb();
    if (sb) {
      const loads = [];
      if (_receiptsCache === null || (_receiptsCacheTime === 0 && (!Array.isArray(_receiptsCache) || _receiptsCache.length === 0))) {
        loads.push(this.getReceiptsAsync(true).catch(() => {}));
      }
      if (_customersCache === null || (_customersCacheTime === 0 && (!Array.isArray(_customersCache) || _customersCache.length === 0))) {
        loads.push(this.getCustomersAsync(true).catch(() => {}));
      }
      if (_suppliersCache === null || (_suppliersCacheTime === 0 && (!Array.isArray(_suppliersCache) || _suppliersCache.length === 0))) {
        loads.push(this.getSuppliersAsync(true).catch(() => {}));
      }
      if (loads.length > 0) await Promise.all(loads);
    }

    const receipts = this.getReceipts().map(r => ({ ...r }));
    const customers = this.getCustomers();
    const suppliers = this.getSuppliers();
    const now = new Date().toISOString();

    const custByCode = new Map();
    customers.forEach(c => {
      if (c.systemNumber) custByCode.set(String(c.systemNumber).trim().toUpperCase(), c);
      if (c.shamelCode) custByCode.set(String(c.shamelCode).trim().toUpperCase(), c);
      if (c.id) custByCode.set(String(c.id).trim().toUpperCase(), c);
    });

    const suppByCode = new Map();
    suppliers.forEach(s => {
      if (s.shamelCode) suppByCode.set(String(s.shamelCode).trim().toUpperCase(), s);
      if (s.id) suppByCode.set(String(s.id).trim().toUpperCase(), s);
    });

    const vchLookup = new Map();
    receipts.forEach((r, idx) => {
      if (r.id) vchLookup.set(String(r.id).trim().toUpperCase(), idx);
      if (r.voucherNumber) vchLookup.set(String(r.voucherNumber).trim().toUpperCase(), idx);
      if (r.receiptNumber) vchLookup.set(String(r.receiptNumber).trim().toUpperCase(), idx);
      if (r.shamelNo) vchLookup.set(String(r.shamelNo).trim().toUpperCase(), idx);
      if (r.shamelId) vchLookup.set(String(r.shamelId).trim(), idx);
    });

    const summary = { totalReceived: items.length, created: 0, updated: 0, unchanged: 0, failed: 0, errors: [] };
    const updatedReceipts = [...receipts];
    const changedOrNewVouchers = [];

    for (const raw of items) {
      try {
        const shamelId = raw?.shamelId || raw?.voucherId || raw?.id;
        const vchNo = String(raw?.voucherNumber || raw?.receiptNumber || raw?.no || shamelId || '').trim();
        if (!vchNo) {
          summary.failed++;
          summary.errors.push('تخطي سند مجهول الرقم');
          continue;
        }

        const partyCode = String(raw.partyCode || raw.accountNo || '').trim();
        const partyName = String(raw.partyName || raw.customerName || raw.person_name || 'نقداً').trim();
        const partyType = raw.partyType || (partyCode.startsWith('S') ? 'supplier' : (partyCode.startsWith('C') ? 'customer' : 'other'));

        const typeCode = (raw.typeCode || raw.type || (vchNo.startsWith('P') ? 'P' : 'R')).toUpperCase();
        const isPayment = typeCode === 'P' || raw.voucherType === 'payment';
        const vchType = isPayment ? 'payment' : 'receipt';
        const vchTypeAr = isPayment ? 'سند صرف' : 'سند قبض';

        const matchedCust = custByCode.get(partyCode.toUpperCase());
        const matchedSupp = suppByCode.get(partyCode.toUpperCase());

        const amt = Number(raw.amount ?? raw.totalAmount ?? raw.total_amount) || 0;
        const cashAmt = Number(raw.cashAmount ?? raw.cash_amount) || 0;
        const checkAmt = Number(raw.checkAmount ?? raw.check_amount) || 0;

        let payMethod = raw.paymentMethod || 'cash';
        if (checkAmt > 0 && cashAmt === 0) payMethod = 'check';
        else if (checkAmt > 0 && cashAmt > 0) payMethod = 'mixed';

        const targetId = 'shamel-vch-' + (shamelId || vchNo);
        const lookupKey = targetId.toUpperCase();
        const altKey = String(vchNo).toUpperCase();

        const existingIdx = vchLookup.has(lookupKey) ? vchLookup.get(lookupKey) :
                           (vchLookup.has(altKey) ? vchLookup.get(altKey) : -1);
        const exists = existingIdx !== -1;

        if (exists && syncMode === 'new_only') { summary.unchanged++; continue; }
        if (!exists && syncMode === 'update_only') { summary.unchanged++; continue; }

        const vchRecord = {
          id: targetId,
          shamelId: Number(shamelId) || null,
          shamelNo: vchNo,
          voucherNumber: vchNo,
          receiptNumber: vchNo,
          voucherType: vchType,
          typeCode,
          voucherTypeArabic: vchTypeAr,
          createdAt: raw.createdAt || raw.date || now,
          customerName: partyName,
          partyName,
          partyCode,
          partyType,
          customerId: matchedCust ? matchedCust.id : (raw.customerId || null),
          customerSystemNumber: matchedCust ? (matchedCust.systemNumber || matchedCust.shamelCode) : (partyCode || null),
          customerPhone: matchedCust ? (matchedCust.mobile || matchedCust.phone) : (raw.customerPhone || ''),
          supplierId: matchedSupp ? matchedSupp.id : (raw.supplierId || null),
          supplierShamelCode: matchedSupp ? matchedSupp.shamelCode : (partyType === 'supplier' ? partyCode : null),
          supplierName: matchedSupp ? matchedSupp.name : (partyType === 'supplier' ? partyName : ''),
          employeeName: raw.employeeName || 'الشامل لايت',
          paymentMethod: payMethod,
          amount: amt,
          cashAmount: cashAmt,
          checkAmount: checkAmt,
          description: raw.description || (vchTypeAr + ' #' + vchNo),
          notes: raw.notes || '',
          source: 'shamel_sync',
          syncedAt: now,
          syncedBy: editorName
        };

        if (exists) {
          const cur = updatedReceipts[existingIdx];
          if (!dryRun) {
            const mergedVch = {
              ...cur,
              ...vchRecord,
              id: cur.id || targetId,
              updatedAt: now
            };
            updatedReceipts[existingIdx] = mergedVch;
            changedOrNewVouchers.push(mergedVch);
          }
          summary.updated++;
        } else {
          if (!dryRun) {
            updatedReceipts.push(vchRecord);
            vchLookup.set(lookupKey, updatedReceipts.length - 1);
            vchLookup.set(altKey, updatedReceipts.length - 1);
            changedOrNewVouchers.push(vchRecord);
          }
          summary.created++;
        }
      } catch (err) {
        summary.failed++;
        summary.errors.push(`خطأ في معالجة سند: ${err.message}`);
      }
    }

    let persisted = false;
    let persistError = null;

    if (!dryRun) {
      const validProcessed = summary.created + summary.updated + summary.unchanged;
      if (validProcessed === 0 && summary.errors.length > 0) {
        persistError = summary.errors[0];
      } else {
        const vchMeta = {
          lastSyncAt: now,
          mode: syncMode,
          itemsReceived: items.length,
          created: summary.created,
          updated: summary.updated,
          unchanged: summary.unchanged,
          failed: summary.failed,
          totalVouchers: updatedReceipts.length,
          editorName
        };

        const persistRes = await persistSyncBatch({
          table: 'receipts',
          itemsToPersist: changedOrNewVouchers,
          mapperFn: mapReceiptRow,
          metaId: 'sync_vouchers_meta',
          metaObj: vchMeta,
          summary,
          chunkSize: 100
        });

        persisted = persistRes.persisted;
        persistError = persistRes.error;

        if (persisted) {
          bumpCacheVersion('receipts');
          _receiptsCache = updatedReceipts;
          _receiptsCacheTime = Date.now();
          _syncMetaCache.vouchers = vchMeta;
          safeNotifyStoreServers('syncBatchVouchers');
        } else {
          console.warn('⚠️ فشل تأكيد حفظ السندات في Supabase:', persistError);
        }
      }
    }

    const successFlag = dryRun
      ? (summary.failed === 0 || (summary.created + summary.updated + summary.unchanged) > 0)
      : persisted;

    return {
      success: successFlag,
      persisted,
      ...(persistError ? { error: persistError } : {}),
      storageType: sb ? 'Supabase Cloud PostgreSQL' : 'Unavailable',
      dryRun,
      summary,
      totalVouchers: persisted ? updatedReceipts.length : this.getReceipts().length,
      timestamp: now
    };
  },

  // ---------------------------------------------------------------
  // استعادة وتحقق شامل من قاعدة بيانات الإنتاج الدائمة (Supabase)
  // يضمن بقاء كافة التعديلات والفواتير والزبائن والموردين والمنتجات
  // حتى بعد إعادة تشغيل الخادم أو إعادة نشره على Render
  // ---------------------------------------------------------------
  async initFromSupabase() {
    if (!getSb()) {
      console.log('⚠️ Supabase غير متصل - لا توجد بيانات متاحة للتحميل');
      return;
    }
    if (_initInFlight) {
      return _initInFlight;
    }

    _initInFlight = (async () => {
      const startedAt = Date.now();
      console.log('🔄 جاري تحميل البيانات بالتوازي من جداول Supabase المنفصلة...');

      // تشغيل جميع عمليات التحميل بالتوازي عبر Promise.allSettled مع إلغاء الجلب المكرر
      const runFetch = (key, fn) => {
        if (_inflightFetch[key]) return _inflightFetch[key];
        const startVer = _cacheVersion[key] || 0;
        const p = Promise.resolve()
          .then(() => fn(startVer))
          .finally(() => {
            _inflightFetch[key] = null;
          });
        _inflightFetch[key] = p;
        return p;
      };

      const [stRes, prodRes, custRes, suppRes, invRes, rcpRes, warRes] = await Promise.allSettled([
        fetchSettingsGroupFromSupabase(),
        runFetch('products', fetchProductsFromSupabase),
        runFetch('customers', fetchCustomersFromSupabase),
        runFetch('suppliers', fetchSuppliersFromSupabase),
        runFetch('invoices', fetchInvoicesFromSupabase),
        runFetch('receipts', fetchReceiptsFromSupabase),
        runFetch('warranties', fetchWarrantiesFromSupabase)
      ]);

      if (stRes.status === 'rejected') console.warn('⚠️ تعذر استعادة الإعدادات:', stRes.reason?.message);
      if (prodRes.status === 'rejected') console.warn('⚠️ تعذر استعادة المنتجات:', prodRes.reason?.message);
      if (custRes.status === 'rejected') console.warn('⚠️ تعذر استعادة الزبائن:', custRes.reason?.message);
      if (suppRes.status === 'rejected') console.warn('⚠️ تعذر استعادة الموردين:', suppRes.reason?.message);
      if (invRes.status === 'rejected') console.warn('⚠️ تعذر استعادة الفواتير:', invRes.reason?.message);
      if (rcpRes.status === 'rejected') console.warn('⚠️ تعذر استعادة السندات:', rcpRes.reason?.message);
      if (warRes.status === 'rejected') console.warn('⚠️ تعذر استعادة الكفالات:', warRes.reason?.message);

      // ضمان تهيئة مصفوفات فارغة عند تعذر القراءة حتى لا تبقى null
      if (_productsCache === null) _productsCache = [];
      if (_customersCache === null) _customersCache = [];
      if (_suppliersCache === null) _suppliersCache = [];
      if (_invoicesCache === null) _invoicesCache = [];
      if (_receiptsCache === null) _receiptsCache = [];
      if (_warrantiesCache === null) _warrantiesCache = [];

      console.log(
        `✅ اكتمل التهيئة المتوازية من Supabase خلال ${Date.now() - startedAt}ms | ` +
        `أصناف=${_productsCache.length}, زبائن=${_customersCache.length}, موردين=${_suppliersCache.length}, ` +
        `فواتير=${_invoicesCache.length}, سندات=${_receiptsCache.length}, كفالات=${_warrantiesCache.length}`
      );

      _initialized = true;
    })().finally(() => {
      _initInFlight = null;
    });

    _initPromise = _initInFlight;
    return _initInFlight;
  },

  /**
   * الاستعلام المباشر عن الموردين مع Pagination (يدعم فحص جدول suppliers المباشر)
   */
  async querySuppliersPaginated({ page = 1, limit = 50, search = '', includeHistory = false, direct = false } = {}) {
    const safePage = Math.max(1, parseInt(page) || 1);
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit) || 50));
    const qStr = String(search || '').trim();

    const sb = getSb();
    if (direct && sb) {
      try {
        const fromIdx = (safePage - 1) * safeLimit;
        const toIdx = fromIdx + safeLimit - 1;
        const useExt = !_useBaseSchema.suppliers;
        const cols = useExt ? SUPPLIER_EXT_COLS : SUPPLIER_BASE_COLS;
        let query = sb.from('suppliers').select(cols, { count: 'exact' });
        if (qStr) {
          const esc = qStr.replace(/[%_]/g, '');
          query = query.or(`name.ilike.%${esc}%,phone.ilike.%${esc}%,shamelCode.ilike.%${esc}%`);
        }
        query = query.order('name', { ascending: true }).range(fromIdx, toIdx);
        let { data, error, count } = await withTimeout(query, 6000);
        if (error && useExt && isMissingColumnError(error)) {
          _useBaseSchema.suppliers = true;
          warnMissingSchemaOnce('suppliers');
          ({ data, error, count } = await withTimeout(
            sb.from('suppliers').select(SUPPLIER_BASE_COLS, { count: 'exact' }).order('name', { ascending: true }).range(fromIdx, toIdx),
            6000
          ));
        }
        if (!error && Array.isArray(data)) {
          const items = filterCleanSuppliers(data).map(s => slimCustomerForList(s, { includeHistory }));
          const total = typeof count === 'number' ? count : items.length;
          return {
            items,
            pagination: { page: safePage, limit: safeLimit, total, totalPages: Math.max(1, Math.ceil(total / safeLimit)), hasMore: (fromIdx + items.length) < total }
          };
        }
      } catch (err) {
        console.warn('⚠️ querySuppliersPaginated direct fallback:', err.message);
      }
    }

    await this.getSuppliersAsync();
    let list = this.getSuppliers();
    if (qStr) {
      const s = qStr.toLowerCase();
      list = list.filter(sp => String(sp.name || '').toLowerCase().includes(s) || String(sp.shamelCode || '').toLowerCase().includes(s));
    }
    const total = list.length;
    const start = (safePage - 1) * safeLimit;
    const items = list.slice(start, start + safeLimit).map(s => slimCustomerForList(s, { includeHistory }));
    return {
      items,
      pagination: { page: safePage, limit: safeLimit, total, totalPages: Math.max(1, Math.ceil(total / safeLimit)), hasMore: (start + items.length) < total }
    };
  },

  async getWarrantyByIdAsync(id) {
    const cached = this.getWarrantyById(id);
    if (cached) return cached;
    const sb = getSb();
    if (sb) {
      try {
        const { data, error } = await withTimeout(
          sb.from('warranties').select(WARRANTY_COLS).eq('id', String(id)).maybeSingle(),
          5000
        );
        if (!error && data) return data;
      } catch (_) {}
    }
    return null;
  },

  /**
   * تحديث ماركات الأصناف بشكل مجمع وحفظها في Supabase
   */
  async bulkUpdateBrands(updates, editorName = 'مدير النظام') {
    const products = this.getProducts().map(p => ({ ...p }));
    const updateMap = new Map();
    (updates || []).forEach(u => {
      if (u.code) updateMap.set(String(u.code).toUpperCase(), u);
      if (u.id) updateMap.set(String(u.id), u);
    });

    let modifiedCount = 0;
    const modifiedProducts = [];
    const now = new Date().toISOString();

    products.forEach(p => {
      const u = (p.code && updateMap.get(String(p.code).toUpperCase())) || (p.id && updateMap.get(String(p.id)));
      if (u && (p.brand !== u.brand || p.brandAr !== u.brandAr)) {
        p.brand = u.brand;
        p.brandAr = u.brandAr;
        p.updatedAt = now;
        modifiedCount++;
        modifiedProducts.push(p);
      }
    });

    if (modifiedCount > 0) {
      if (getSb()) {
        const res = await upsertRowsSafe('products', modifiedProducts, mapProductRow, 50);
        if (!res.success) {
          throw new Error('تعذر حفظ تحديث الماركات في Supabase: ' + res.error);
        }
        console.log(`✅ تم حفظ تحديث ماركات ${modifiedCount} صنف في قاعدة بيانات Supabase الدائمة بنجاح.`);
      }
      bumpCacheVersion('products');
      _productsCache = products;
      _productsCacheTime = Date.now();
    }

    return { success: true, updatedCount: modifiedCount };
  },


  // ================================================================
  // إدارة إعدادات وتخصيص المتجر الإلكتروني العام (Store Config)
  // ================================================================
  async getStoreConfigAsync(forceCloud = false) {
    const res = await swrFetch({
      key: 'storeConfig',
      getCache: () => _storeConfigCache,
      getTime: () => _storeConfigCacheTime,
      ttlMs: LIST_CACHE_TTL_MS,
      force: forceCloud,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'store_config').maybeSingle(),
          5000
        );
        if (!error && data && data.data && typeof data.data === 'object') {
          if (startVer === _cacheVersion.storeConfig) {
            _storeConfigCache = data.data;
            _storeConfigCacheTime = Date.now();
          }
        }
      }
    });
    return (res && typeof res === 'object') ? res : this.getStoreConfig();
  },

  getStoreConfig() {
    if (_storeConfigCache && typeof _storeConfigCache === 'object') return _storeConfigCache;
    return {
      storeSettings: {},
      categories: [],
      brands: [],
      offers: [],
      bundles: [],
      faqItems: [],
      deliveryZones: [],
      featuredConfig: {
        enabled: true,
        mode: 'auto',
        eyebrow: 'مختارات المعرض',
        title: 'أجهزة مميزة مختارة لك',
        subtitle: 'أصناف مختارة من معرضنا جاهزة للطلب والتوصيل السريع',
        productIds: []
      },
      popupOffer: { enabled: false },
      customProductNames: {},
      customProductCategories: {},
      manuallyShownOutOfStock: []
    };
  },

  async saveStoreConfig(newConfig) {
    const current = await this.getStoreConfigAsync();
    const updated = {
      ...current,
      ...newConfig,
      storeSettings: {
        ...(current.storeSettings || {}),
        ...(newConfig.storeSettings || {})
      },
      featuredConfig: {
        ...(current.featuredConfig || {}),
        ...(newConfig.featuredConfig || {})
      },
      popupOffer: {
        ...(current.popupOffer || {}),
        ...(newConfig.popupOffer || {})
      },
      deliveryZones: Array.isArray(newConfig.deliveryZones)
        ? newConfig.deliveryZones
        : (Array.isArray(current.deliveryZones) ? current.deliveryZones : []),
      bundles: Array.isArray(newConfig.bundles)
        ? newConfig.bundles
        : (Array.isArray(current.bundles) ? current.bundles : []),
      faqItems: Array.isArray(newConfig.faqItems)
        ? newConfig.faqItems
        : (Array.isArray(current.faqItems) ? current.faqItems : []),
      customerReviews: Array.isArray(newConfig.customerReviews)
        ? newConfig.customerReviews
        : (Array.isArray(current.customerReviews) ? current.customerReviews : [])
    };
    if (getSb()) {
      const res = await syncStoreConfigToSupabase(updated);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ إعدادات المتجر في Supabase: ' + (res?.error || 'خطأ غير معروف'));
      }
      console.log('✅ تم حفظ وتثبيت إعدادات المتجر في Supabase بنجاح');
    }
    bumpCacheVersion('storeConfig');
    _storeConfigCache = updated;
    _storeConfigCacheTime = Date.now();
    safeNotifyStoreServers('saveStoreConfig');
    return updated;
  },

  async updateCustomProductCategory(productId, category) {
    const current = await this.getStoreConfigAsync();
    const config = {
      ...current,
      customProductCategories: { ...(current.customProductCategories || {}) },
      categories: Array.isArray(current.categories)
        ? current.categories.map(c => ({ ...c, customProductIds: Array.isArray(c.customProductIds) ? [...c.customProductIds] : [] }))
        : []
    };
    const pId = String(productId);
    const catName = category ? String(category).trim() : '';

    if (catName) {
      config.customProductCategories[pId] = catName;
    } else {
      delete config.customProductCategories[pId];
    }

    config.categories.forEach(c => {
      const isTargetCat = (c.name === catName || c.storeName === catName || c.id === catName);
      if (isTargetCat) {
        if (!c.customProductIds.includes(pId)) c.customProductIds.push(pId);
      } else {
        c.customProductIds = c.customProductIds.filter(id => String(id) !== pId);
      }
    });

    if (getSb()) {
      const res = await syncStoreConfigToSupabase(config);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ تخصيص القسم في Supabase: ' + (res?.error || 'خطأ غير معروف'));
      }
    }

    if (catName) {
      const products = this.getProducts().map(p => ({ ...p }));
      const prod = products.find(p => String(p.id) === pId || String(p.code) === pId);
      if (prod) {
        prod.category = catName;
        prod.updatedAt = new Date().toISOString();
        if (getSb()) {
          const pRes = await syncProductToSupabase(prod);
          if (!pRes || !pRes.success) {
            throw new Error('تعذر تحديث قسم الصنف في Supabase: ' + (pRes?.error || 'خطأ غير معروف'));
          }
        }
        bumpCacheVersion('products');
        _productsCache = products;
        _productsCacheTime = Date.now();
      }
    }

    bumpCacheVersion('storeConfig');
    _storeConfigCache = config;
    _storeConfigCacheTime = Date.now();
    safeNotifyStoreServers('updateCustomProductCategory');
    return config;
  },

  async updateCustomProductName(productId, customName) {
    const current = await this.getStoreConfigAsync();
    const config = {
      ...current,
      customProductNames: { ...(current.customProductNames || {}) }
    };
    if (customName && customName.trim()) {
      config.customProductNames[String(productId)] = customName.trim();
    } else {
      delete config.customProductNames[String(productId)];
    }
    if (getSb()) {
      const res = await syncStoreConfigToSupabase(config);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ الاسم المخصص للصنف في Supabase: ' + (res?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('storeConfig');
    _storeConfigCache = config;
    _storeConfigCacheTime = Date.now();
    safeNotifyStoreServers('updateCustomProductName');
    return config;
  },

  async toggleManualOutOfStock(productId, forceShow) {
    const current = await this.getStoreConfigAsync();
    const config = {
      ...current,
      manuallyShownOutOfStock: Array.isArray(current.manuallyShownOutOfStock) ? [...current.manuallyShownOutOfStock] : []
    };
    const pId = String(productId);
    const idx = config.manuallyShownOutOfStock.indexOf(pId);
    if (forceShow && idx === -1) {
      config.manuallyShownOutOfStock.push(pId);
    } else if (!forceShow && idx !== -1) {
      config.manuallyShownOutOfStock.splice(idx, 1);
    }
    if (getSb()) {
      const res = await syncStoreConfigToSupabase(config);
      if (!res || !res.success) {
        throw new Error('تعذر حفظ حالة إظهار الصنف في Supabase: ' + (res?.error || 'خطأ غير معروف'));
      }
    }
    bumpCacheVersion('storeConfig');
    _storeConfigCache = config;
    _storeConfigCacheTime = Date.now();
    safeNotifyStoreServers('toggleManualOutOfStock');
    return config;
  },

  // ================================================================
  // إدارة الطلبات الإلكترونية القادمة من المتجر (Web Store Orders)
  // ================================================================
  async getOrdersAsync(force = false) {
    await swrFetch({
      key: 'orders',
      getCache: () => _ordersCache,
      getTime: () => _ordersCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data: ordRow, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'orders').maybeSingle(),
          3500
        );
        if (!error && ordRow && Array.isArray(ordRow.data)) {
          if (startVer === _cacheVersion.orders) {
            _ordersCache = mergeOrdersList(_ordersCache || [], ordRow.data);
            _ordersCacheTime = Date.now();
          }
        }
      }
    });
    return this.getOrders();
  },

  getOrders() {
    const orders = Array.isArray(_ordersCache) ? [..._ordersCache] : [];
    return orders.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  },

  // ================================================================
  // إدارة طلبات "نبّهني عند التوفر" (Restock Alerts)
  // ================================================================
  async getRestockAlertsAsync(force = false) {
    await swrFetch({
      key: 'restockAlerts',
      getCache: () => _restockAlertsCache,
      getTime: () => _restockAlertsCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data: row, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'restock_alerts').maybeSingle(),
          3500
        );
        if (!error && row && Array.isArray(row.data)) {
          if (startVer === _cacheVersion.restockAlerts) {
            _restockAlertsCache = row.data;
            _restockAlertsCacheTime = Date.now();
          }
        }
      }
    });
    return this.getRestockAlerts();
  },

  getRestockAlerts() {
    const list = Array.isArray(_restockAlertsCache) ? [..._restockAlertsCache] : [];
    return list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  },

  async createRestockAlert(alertData) {
    const alerts = await this.getRestockAlertsAsync();
    const productId = String(alertData.productId || '').trim();
    const phone = String(alertData.phone || '').trim();
    const normalizedPhone = phone.replace(/[^\d]/g, '');

    // Avoid duplicate pending alerts for same product + phone
    const existing = alerts.find(a =>
      a.status !== 'notified' &&
      String(a.productId || '') === productId &&
      String(a.phone || '').replace(/[^\d]/g, '') === normalizedPhone
    );
    if (existing) {
      return { alert: existing, duplicate: true };
    }

    const alert = {
      id: 'RST-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
      productId,
      productName: String(alertData.productName || '').trim(),
      productCode: String(alertData.productCode || '').trim(),
      productBrand: String(alertData.productBrand || '').trim(),
      name: String(alertData.name || '').trim(),
      phone,
      notes: String(alertData.notes || '').trim(),
      status: 'pending',
      createdAt: new Date().toISOString()
    };

    const next = [alert, ...alerts].slice(0, 1000);
    bumpCacheVersion('restockAlerts');
    _restockAlertsCache = next;
    _restockAlertsCacheTime = Date.now();
    if (getSb()) {
      await syncRestockAlertsToSupabase(next);
    }
    return { alert, duplicate: false };
  },

  async updateRestockAlertStatus(id, status) {
    const alerts = await this.getRestockAlertsAsync();
    const idx = alerts.findIndex(a => String(a.id) === String(id));
    if (idx === -1) return null;
    const allowed = ['pending', 'notified', 'cancelled'];
    const nextStatus = allowed.includes(status) ? status : 'pending';
    alerts[idx] = {
      ...alerts[idx],
      status: nextStatus,
      updatedAt: new Date().toISOString()
    };
    bumpCacheVersion('restockAlerts');
    _restockAlertsCache = alerts;
    _restockAlertsCacheTime = Date.now();
    if (getSb()) {
      await syncRestockAlertsToSupabase(alerts);
    }
    return alerts[idx];
  },

  getOrderById(id) {
    const orders = this.getOrders();
    return orders.find(o => String(o.id) === String(id));
  },

  receiveExternalOrder(order) {
    const orders = this.getOrders();
    const existingIdx = orders.findIndex(o => String(o.id) === String(order.id));
    if (existingIdx !== -1) {
      orders[existingIdx] = { ...orders[existingIdx], ...order };
    } else {
      orders.unshift(order);
    }
    _ordersCache = orders;
    _ordersCacheTime = Date.now();
    return orders;
  },

  async createOrder(orderData) {
    const orders = this.getOrders().map(o => ({ ...o }));
    const currentYear = new Date().getFullYear();
    const prefix = 'ORD-' + currentYear + '-';

    // Find next order number
    let maxNum = 0;
    orders.forEach(o => {
      if (o.id && String(o.id).startsWith(prefix)) {
        const numPart = parseInt(String(o.id).replace(prefix, ''), 10);
        if (!isNaN(numPart) && numPart > maxNum) maxNum = numPart;
      }
    });
    const nextNum = maxNum + 1;
    const orderId = prefix + String(nextNum).padStart(4, '0');

    // Calculate items
    let totalAmount = 0;
    const sanitizedItems = (orderData.items || []).map(it => {
      const price = Math.round(parseFloat(it.price) || 0);
      const qty = Math.max(1, parseInt(it.qty) || 1);
      const lineTotal = price * qty;
      totalAmount += lineTotal;
      return {
        id: String(it.id),
        name: String(it.name || '').trim(),
        code: String(it.code || '').trim(),
        brand: String(it.brand || '').trim(),
        price: price,
        qty: qty,
        total: lineTotal,
        image: it.image || ''
      };
    });

    const deliveryFee = Math.max(0, Math.round(parseFloat(orderData.deliveryFee ?? orderData.customer?.deliveryFee) || 0));
    const deliveryZoneId = String(orderData.deliveryZoneId || orderData.customer?.deliveryZoneId || '').trim();
    const deliveryZoneName = String(orderData.deliveryZoneName || orderData.customer?.deliveryZoneName || '').trim();
    const deliveryCity = String(orderData.deliveryCity || orderData.customer?.deliveryCity || '').trim();
    const subtotal = Math.round(totalAmount);
    const grandTotal = subtotal + deliveryFee;

    const newOrder = {
      id: orderId,
      customer: {
        name: String(orderData.customer?.name || 'زبون المتجر').trim(),
        phone: String(orderData.customer?.phone || '').trim(),
        address: String(orderData.customer?.address || '').trim(),
        notes: String(orderData.customer?.notes || '').trim(),
        deliveryZoneId: deliveryZoneId || undefined,
        deliveryZoneName: deliveryZoneName || undefined,
        deliveryCity: deliveryCity || undefined
      },
      items: sanitizedItems,
      subtotal,
      deliveryFee,
      deliveryZoneId: deliveryZoneId || null,
      deliveryZoneName: deliveryZoneName || null,
      deliveryCity: deliveryCity || null,
      totalAmount: grandTotal,
      status: 'pending', // 'pending' | 'approved' | 'cancelled'
      createdAt: new Date().toISOString(),
      approvedAt: null,
      approvedBy: null,
      telegramSent: false,
      telegramError: null,
      source: 'web_store'
    };

    orders.unshift(newOrder);

    // تثبيت حفظ الطلب في Supabase أولاً قبل تحديث الكاش أو إرسال إشعار النجاح
    if (getSb()) {
      const sbRes = await syncOrdersToSupabase(orders);
      if (!sbRes || !sbRes.success) {
        throw new Error('تعذر حفظ الطلب الإلكتروني في Supabase: ' + (sbRes?.error || 'خطأ غير معروف'));
      }
    }

    bumpCacheVersion('orders');
    _ordersCache = orders;
    _ordersCacheTime = Date.now();

    // إشعار سيرفر الأدمن مباشرة لسحب الطلبات الجديدة (إشعار تكميلي بعد الحفظ)
    notifyAdminServerNewOrder(newOrder).catch(() => {});

    return newOrder;
  },

  async updateOrderTelegramStatus(orderId, sent, error = null) {
    const orders = this.getOrders().map(o => ({ ...o }));
    const idx = orders.findIndex(o => String(o.id) === String(orderId));
    if (idx !== -1) {
      orders[idx] = {
        ...orders[idx],
        telegramSent: Boolean(sent),
        telegramError: error ? String(error) : null
      };

      if (getSb()) {
        const sbRes = await syncOrdersToSupabase(orders);
        if (!sbRes || !sbRes.success) {
          throw new Error('تعذر حفظ حالة إشعار تيليجرام للطلب في Supabase: ' + (sbRes?.error || 'خطأ غير معروف'));
        }
      }

      bumpCacheVersion('orders');
      _ordersCache = orders;
      _ordersCacheTime = Date.now();
      return orders[idx];
    }
    return null;
  },

  async approveOrder(orderId, approvedBy = 'الإدارة') {
    const orders = this.getOrders().map(o => ({ ...o }));
    const orderIdx = orders.findIndex(o => String(o.id) === String(orderId));
    if (orderIdx === -1) {
      throw new Error('الطلب غير موجود في النظام: ' + orderId);
    }
    const order = { ...orders[orderIdx] };
    if (order.status === 'approved') {
      throw new Error('تم اعتماد هذا الطلب وخصم كمياته من المخزون مسبقاً.');
    }

    // Deduct stock for each item on cloned product objects
    const products = this.getProducts().map(p => ({ ...p }));
    const updatedProductsList = [];
    const originalProductsSnapshot = [];
    const nowIso = new Date().toISOString();

    for (const item of (order.items || [])) {
      const pIdx = products.findIndex(p => String(p.id) === String(item.id));
      if (pIdx !== -1) {
        originalProductsSnapshot.push({ ...products[pIdx] });
        const prod = products[pIdx];
        const prevStock = parseInt(prod.stock) || 0;
        const deductQty = parseInt(item.qty) || 1;
        prod.stock = Math.max(0, prevStock - deductQty);
        prod.lastStockUpdate = nowIso;
        prod.lastStockEditor = 'اعتماد طلب متجر #' + order.id + ' (' + (approvedBy || 'الإدارة') + ')';
        prod.updatedAt = nowIso;
        updatedProductsList.push(prod);
      }
    }

    order.status = 'approved';
    order.approvedAt = nowIso;
    order.updatedAt = nowIso;
    order.approvedBy = approvedBy || 'الإدارة';
    orders[orderIdx] = order;

    if (getSb()) {
      if (updatedProductsList.length > 0) {
        const prodRes = await upsertRowsSafe('products', updatedProductsList, mapProductRow, 50);
        if (!prodRes.success) {
          throw new Error('تعذر حفظ خصم مخزون الطلب في Supabase: ' + prodRes.error);
        }
      }
      const ordRes = await syncOrdersToSupabase(orders);
      if (!ordRes || !ordRes.success) {
        if (originalProductsSnapshot.length > 0) {
          await upsertRowsSafe('products', originalProductsSnapshot, mapProductRow, 50).catch(() => {});
        }
        throw new Error('تعذر تثبيت اعتماد الطلب في Supabase: ' + (ordRes?.error || 'خطأ غير معروف'));
      }
    }

    bumpCacheVersion('products');
    _productsCache = products;
    _productsCacheTime = Date.now();
    bumpCacheVersion('orders');
    _ordersCache = orders;
    _ordersCacheTime = Date.now();
    safeNotifyStoreServers('approveOrder');

    console.log(`✅ تم اعتماد الطلب #${order.id} بنجاح وخصم المخزون لـ ${updatedProductsList.length} صنف.`);
    return { success: true, order, updatedProductsCount: updatedProductsList.length };
  },

  async cancelOrder(orderId, reason = '', cancelledBy = 'الإدارة') {
    const orders = this.getOrders().map(o => ({ ...o }));
    const orderIdx = orders.findIndex(o => String(o.id) === String(orderId));
    if (orderIdx === -1) {
      throw new Error('الطلب غير موجود في النظام: ' + orderId);
    }
    const nowIso = new Date().toISOString();
    const order = {
      ...orders[orderIdx],
      status: 'cancelled',
      cancelledAt: nowIso,
      updatedAt: nowIso,
      cancelledBy: cancelledBy || 'الإدارة',
      cancelReason: reason || 'تم الإلغاء بواسطة الإدارة'
    };
    orders[orderIdx] = order;

    if (getSb()) {
      const ordRes = await syncOrdersToSupabase(orders);
      if (!ordRes || !ordRes.success) {
        throw new Error('تعذر حفظ إلغاء الطلب في Supabase: ' + (ordRes?.error || 'خطأ غير معروف'));
      }
    }

    bumpCacheVersion('orders');
    _ordersCache = orders;
    _ordersCacheTime = Date.now();
    safeNotifyStoreServers('cancelOrder');
    return { success: true, order };
  },

  // تحديث دوري متوازٍ وذكي من جداول Supabase المنفصلة (مع دمج الطلبات المتزامنة)
  async refreshFromCloud() {
    if (_refreshCloudPromise) {
      return _refreshCloudPromise;
    }

    _refreshCloudPromise = (async () => {
      const startedAt = Date.now();
      const results = { updated: [] };

      if (getSb()) {
        const runSync = (key, fn) => {
          if (_inflightFetch[key]) return _inflightFetch[key];
          const startVer = _cacheVersion[key] || 0;
          const p = Promise.resolve()
            .then(() => fn(startVer))
            .finally(() => {
              _inflightFetch[key] = null;
            });
          _inflightFetch[key] = p;
          return p;
        };

        const [stRes, prodRes, custRes, suppRes, invRes, rcpRes, warRes] = await Promise.allSettled([
          fetchSettingsGroupFromSupabase(),
          runSync('products', fetchProductsFromSupabase),
          runSync('customers', fetchCustomersFromSupabase),
          runSync('suppliers', fetchSuppliersFromSupabase),
          runSync('invoices', fetchInvoicesFromSupabase),
          runSync('receipts', fetchReceiptsFromSupabase),
          runSync('warranties', fetchWarrantiesFromSupabase)
        ]);

        if (stRes.status === 'fulfilled' && Array.isArray(stRes.value?.updatedKeys)) {
          results.updated.push(...stRes.value.updatedKeys);
        }
        if (prodRes.status === 'fulfilled' && Array.isArray(prodRes.value)) {
          results.updated.push('products:' + prodRes.value.length);
        }
        if (custRes.status === 'fulfilled' && Array.isArray(custRes.value)) {
          results.updated.push('customers:' + custRes.value.length);
        }
        if (suppRes.status === 'fulfilled' && Array.isArray(suppRes.value)) {
          results.updated.push('suppliers:' + suppRes.value.length);
        }
        if (invRes.status === 'fulfilled' && Array.isArray(invRes.value)) {
          results.updated.push('invoices:' + invRes.value.length);
        }
        if (rcpRes.status === 'fulfilled' && Array.isArray(rcpRes.value)) {
          results.updated.push('receipts:' + rcpRes.value.length);
        }
        if (warRes.status === 'fulfilled' && Array.isArray(warRes.value)) {
          results.updated.push('warranties:' + warRes.value.length);
        }
      }

      results.success = true;
      results.durationMs = Date.now() - startedAt;
      if (results.updated.length > 0) {
        console.log(`✅ تحديث متوازٍ ناجح (${results.durationMs}ms): ` + results.updated.join(', '));
      }
      return results;
    })().finally(() => {
      _refreshCloudPromise = null;
    });

    return _refreshCloudPromise;
  },

  // ================================================================
  // كشف حساب المورد + الأجهزة المعتمدة + الجلسات + سجل التدقيق + مراقبة المزامنة
  // ================================================================
  getSupplierStatement(id, options) {
    const strId = String(id || '').trim();
    const suppliers = this.getSuppliers();
    const supp = suppliers.find(s =>
      String(s.id).trim() === strId ||
      String(s.shamelCode || '').trim() === strId ||
      s.name.trim().toLowerCase() === strId.toLowerCase()
    );
    if (supp) {
      return this.getCustomerStatement(supp.shamelCode || supp.id, options);
    }
    return this.getCustomerStatement(strId, options);
  },

  async getTrustedDevicesAsync(force = false) {
    await swrFetch({
      key: 'trustedDevices',
      getCache: () => _trustedDevicesCache,
      getTime: () => _trustedDevicesCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'trusted_devices').maybeSingle(),
          4000
        );
        if (!error && data && Array.isArray(data.data) && startVer === _cacheVersion.trustedDevices) {
          _trustedDevicesCache = data.data;
          _trustedDevicesCacheTime = Date.now();
        } else if (!error && !data && _trustedDevicesCache === null) {
          _trustedDevicesCache = [];
          _trustedDevicesCacheTime = Date.now();
        }
      }
    });
    return this.getTrustedDevices();
  },

  getTrustedDevices() {
    return Array.isArray(_trustedDevicesCache) ? _trustedDevicesCache.map(d => ({ ...d })) : [];
  },

  async saveTrustedDevices(devices) {
    const list = Array.isArray(devices) ? devices.map(d => ({ ...d })) : [];
    const sb = getSb();
    if (sb) {
      const { error } = await withTimeout(
        sb.from('settings').upsert({ id: 'trusted_devices', data: list }, { onConflict: 'id' }),
        6000
      );
      if (error) {
        throw new Error('تعذر حفظ قائمة الأجهزة المعتمدة في Supabase: ' + error.message);
      }
    }
    bumpCacheVersion('trustedDevices');
    _trustedDevicesCache = list;
    _trustedDevicesCacheTime = Date.now();
    return list;
  },

  async getAuthSessionsAsync(force = false) {
    await swrFetch({
      key: 'authSessions',
      getCache: () => _authSessionsCache,
      getTime: () => _authSessionsCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'auth_sessions').maybeSingle(),
          4000
        );
        if (!error && data && Array.isArray(data.data) && startVer === _cacheVersion.authSessions) {
          _authSessionsCache = data.data;
          _authSessionsCacheTime = Date.now();
        } else if (!error && !data && _authSessionsCache === null) {
          _authSessionsCache = [];
          _authSessionsCacheTime = Date.now();
        }
      }
    });
    return this.getAuthSessions();
  },

  getAuthSessions() {
    return Array.isArray(_authSessionsCache) ? _authSessionsCache.map(s => ({ ...s })) : [];
  },

  async saveAuthSessions(sessions) {
    const nowMs = Date.now();
    const list = (Array.isArray(sessions) ? sessions : [])
      .filter(s => s && s.token && (!s.expiresAt || new Date(s.expiresAt).getTime() > nowMs))
      .slice(0, 100)
      .map(s => ({ ...s }));
    const sb = getSb();
    if (sb) {
      const { error } = await withTimeout(
        sb.from('settings').upsert({ id: 'auth_sessions', data: list }, { onConflict: 'id' }),
        6000
      );
      if (error) {
        throw new Error('تعذر حفظ جلسات الدخول في Supabase: ' + error.message);
      }
    }
    bumpCacheVersion('authSessions');
    _authSessionsCache = list;
    _authSessionsCacheTime = Date.now();
    return list;
  },

  async getAuditLogsAsync(force = false) {
    await swrFetch({
      key: 'auditLogs',
      getCache: () => _auditLogsCache,
      getTime: () => _auditLogsCacheTime,
      ttlMs: CUSTOMERS_CACHE_TTL_MS,
      force,
      fetcher: async (startVer) => {
        const sb = getSb();
        if (!sb) return;
        const { data, error } = await withTimeout(
          sb.from('settings').select('data').eq('id', 'audit_logs').maybeSingle(),
          4000
        );
        if (!error && data && Array.isArray(data.data) && startVer === _cacheVersion.auditLogs) {
          _auditLogsCache = data.data;
          _auditLogsCacheTime = Date.now();
        } else if (!error && !data && _auditLogsCache === null) {
          _auditLogsCache = [];
          _auditLogsCacheTime = Date.now();
        }
      }
    });
    return this.getAuditLogs();
  },

  getAuditLogs() {
    return Array.isArray(_auditLogsCache) ? _auditLogsCache.map(a => ({ ...a })) : [];
  },

  async appendAuditLog(entry) {
    try {
      const current = Array.isArray(_auditLogsCache) ? _auditLogsCache.map(a => ({ ...a })) : await this.getAuditLogsAsync();
      const record = {
        id: 'aud-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        timestamp: new Date().toISOString(),
        actorId: String(entry.actorId || 'system'),
        actorName: String(entry.actorName || 'النظام'),
        actorRole: String(entry.actorRole || 'system'),
        deviceId: entry.deviceId ? String(entry.deviceId) : null,
        deviceCode: entry.deviceCode ? String(entry.deviceCode) : null,
        ip: entry.ip ? String(entry.ip) : null,
        action: String(entry.action || 'UNKNOWN'),
        category: String(entry.category || 'general'),
        targetId: entry.targetId ? String(entry.targetId) : null,
        targetLabel: entry.targetLabel ? String(entry.targetLabel) : null,
        details: entry.details || null
      };
      const updated = [record, ...current].slice(0, 1000);
      const sb = getSb();
      if (sb) {
        const { error } = await withTimeout(
          sb.from('settings').upsert({ id: 'audit_logs', data: updated }, { onConflict: 'id' }),
          5000
        );
        if (error) {
          console.warn('⚠️ تعذر حفظ سجل التدقيق في Supabase:', error.message);
          return null;
        }
      }
      bumpCacheVersion('auditLogs');
      _auditLogsCache = updated;
      _auditLogsCacheTime = Date.now();
      return record;
    } catch (err) {
      console.warn('⚠️ استثناء حفظ سجل التدقيق:', err && err.message ? err.message : err);
      return null;
    }
  },

  getSyncMonitorSummary() {
    const nowMs = Date.now();
    const channels = [
      { key: 'products', label: 'الأصناف والمخزون', meta: _syncMetaCache.products, count: this.getProducts().length },
      { key: 'customers', label: 'الزبائن والأرصدة', meta: _syncMetaCache.customers, count: this.getCustomers().length },
      { key: 'suppliers', label: 'الموردون', meta: _syncMetaCache.suppliers, count: this.getSuppliers().length },
      { key: 'invoices', label: 'الفواتير', meta: _syncMetaCache.invoices, count: this.getInvoices().length },
      { key: 'vouchers', label: 'سندات القبض والصرف', meta: _syncMetaCache.vouchers, count: this.getReceipts().length }
    ].map(ch => {
      const m = ch.meta || null;
      const h = _syncHealthCache[ch.key] || null;
      const lastSuccessAt = (h && h.lastSuccessAt) || (m && m.lastSyncAt) || null;
      const lastSuccessMs = lastSuccessAt ? new Date(lastSuccessAt).getTime() : 0;
      const hoursAgo = lastSuccessMs ? Math.round(((nowMs - lastSuccessMs) / (3600 * 1000)) * 10) / 10 : null;
      let status = 'never';
      if (h && h.ok === false && (!lastSuccessMs || new Date(h.lastFailureAt || 0).getTime() >= lastSuccessMs)) {
        status = 'error';
      } else if (lastSuccessAt) {
        status = (hoursAgo !== null && hoursAgo > 24) ? 'stale' : 'ok';
      }
      return {
        key: ch.key,
        label: ch.label,
        status,
        dbCount: ch.count,
        lastSyncAt: m ? m.lastSyncAt : lastSuccessAt,
        hoursSinceSync: hoursAgo,
        mode: m ? (m.mode || 'batch') : null,
        received: m ? (m.received ?? m.itemsCount ?? 0) : 0,
        created: m ? (m.created ?? 0) : 0,
        updated: m ? (m.updated ?? 0) : 0,
        unchanged: m ? (m.unchanged ?? 0) : 0,
        failed: m ? (m.failed ?? 0) : 0,
        lastError: (h && h.ok === false) ? h.lastError : null,
        lastFailureAt: (h && h.ok === false) ? h.lastFailureAt : null
      };
    });
    return {
      channels,
      counts: {
        products: this.getProducts().length,
        customers: this.getCustomers().length,
        suppliers: this.getSuppliers().length,
        invoices: this.getInvoices().length,
        receipts: this.getReceipts().length,
        warranties: this.getWarranties().length
      },
      checkedAt: new Date().toISOString()
    };
  },

  // دوال مساعدة مكشوفة للتقليص والربط مع الخادم
  deriveProductThumbUrl,
  slimProductForList,
  slimCustomerForList,
  slimInvoiceForList,
  slimReceiptForList,
  upsertRowsSafe,
  upsertSyncMeta,
  persistSyncBatch,
  notifyStoreServers,
  mapCustomerRow,
  mapSupplierRow,
  mapInvoiceRow,
  mapReceiptRow,
  getChecksPolicyStartAt,
  isCheckVoucher,
  isVoucherCheckMandatory,
  enrichReceiptWithChecks,
  sanitizeCheckRecord

};

module.exports = dataStore;
