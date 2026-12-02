-- ====================================================================
-- مَعْرِض أَبُو رَامِز لِلأَجْهِزَة الكَهْرَبَائِيّة
-- Migration: 002_performance_indexes_and_columns.sql
-- الهدف: استكمال الأعمدة الناقصة في الجداول المستقلة وإضافة فهارس createdAt
--       لدعم الاستعلام المباشر والـ Pagination السريع وإلغاء الاعتماد على
--       صفوف settings الضخمة.
-- ====================================================================

-- 1. جدول المنتجات (products) - فهارس الترتيب والبحث السريع
CREATE INDEX IF NOT EXISTS idx_products_created_at ON public.products ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_products_active_created_at ON public.products ("isSuspended", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_products_updated_at ON public.products ("updatedAt" DESC);

-- 2. جدول الزبائن (customers) - أعمدة تتبع الرصيد وفهارس الأداء
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS "lastBalanceDiffDate" timestamptz;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS "lastBalanceChangeDate" timestamptz;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS "previousBalance" numeric DEFAULT 0;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS "balanceDifference" numeric DEFAULT 0;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS "balanceHistory" jsonb DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_customers_created_at ON public.customers ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_customers_name ON public.customers (name);
CREATE INDEX IF NOT EXISTS idx_customers_balance ON public.customers (balance);

-- 3. جدول الموردين (suppliers) - أعمدة تتبع الرصيد وفهارس الأداء
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS "lastBalanceDiffDate" timestamptz;
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS "lastBalanceChangeDate" timestamptz;
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS "previousBalance" numeric DEFAULT 0;
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS "balanceDifference" numeric DEFAULT 0;
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS "balanceHistory" jsonb DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_suppliers_created_at ON public.suppliers ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_suppliers_name ON public.suppliers (name);

-- 4. جدول الفواتير (invoices) - أعمدة المزامنة والموردين وفهارس createdAt
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "shamelId" bigint;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "shamelNo" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "typeCode" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "invoiceTypeArabic" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "partyName" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "partyCode" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "partyType" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "supplierId" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "supplierShamelCode" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "supplierName" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "totalAmount" numeric DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "cashAmount" numeric DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "checkAmount" numeric DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "discountAmount" numeric DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "vatAmount" numeric DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "previousCustomerBalance" numeric;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "currentCustomerBalance" numeric;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS source text DEFAULT '';
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "syncedAt" timestamptz;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "syncedBy" text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON public.invoices ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_type_created_at ON public.invoices ("invoiceType", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_customer_id ON public.invoices ("customerId");
CREATE INDEX IF NOT EXISTS idx_invoices_shamel_no ON public.invoices ("shamelNo");

-- 5. جدول سندات القبض والصرف (receipts) - أعمدة السندات والموردين وفهارس createdAt
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "voucherType" text DEFAULT 'receipt';
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "typeCode" text DEFAULT 'R';
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "voucherTypeArabic" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "voucherNumber" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "shamelId" bigint;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "shamelNo" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "partyCode" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "partyName" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "partyType" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "customerId" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "customerSystemNumber" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "supplierId" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "supplierShamelCode" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "supplierName" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "isSupplier" boolean DEFAULT false;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "accountType" text DEFAULT 'customer';
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "previousBalance" numeric DEFAULT 0;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "remainingBalance" numeric DEFAULT 0;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "cashAmount" numeric DEFAULT 0;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "checkAmount" numeric DEFAULT 0;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS source text DEFAULT '';
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "syncedAt" timestamptz;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "syncedBy" text;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_receipts_created_at ON public.receipts ("createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_voucher_type_created_at ON public.receipts ("voucherType", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_customer_id ON public.receipts ("customerId");

-- 6. جدول الضمانات (warranties) - فهرس createdAt
CREATE INDEX IF NOT EXISTS idx_warranties_created_at ON public.warranties ("createdAt" DESC);

-- ====================================================================
-- ملاحظة اختيارية بعد التأكد من اكتمال البيانات في الجداول المنفصلة:
-- يمكن حذف الصفوف الضخمة القديمة من جدول settings لتخفيف حجم قاعدة البيانات:
-- DELETE FROM public.settings
-- WHERE id IN ('products_snapshot', 'invoices', 'receipts', 'customers', 'suppliers', 'warranties');
-- ====================================================================
