-- ====================================================================
-- معرض أبو رامز للأجهزة الكهربائية
-- Migration: 003_receipt_checks.sql
-- الهدف: دعم أرشفة الشيكات وصورها المضغوطة بصيغة WebP لكل سند قبض
--        (شيكات أو مختلط كاش + شيك) مع إبقاء السندات القديمة غير متأثرة.
-- ملاحظة: يعمل النظام مباشرةً حتى قبل تشغيل هذا الملف بفضل التخزين
--         الاحتياطي الآمن في جدول settings (receipt_checks_map).
-- ====================================================================

-- 1. جدول أرشيف الشيكات (اختياري للفهرسة والاستعلام المتقدم مستقبلاً)
CREATE TABLE IF NOT EXISTS public.receipt_checks (
  id text PRIMARY KEY,
  "receiptId" text NOT NULL,
  "receiptNumber" text,
  "customerId" text,
  "customerName" text,
  "checkNumber" text DEFAULT '',
  "bankName" text DEFAULT '',
  "dueDate" text DEFAULT '',
  amount numeric DEFAULT 0,
  "imageUrl" text DEFAULT '',
  "thumbUrl" text DEFAULT '',
  "fileName" text DEFAULT '',
  "thumbFileName" text DEFAULT '',
  "sizeBytes" integer DEFAULT 0,
  "originalSizeBytes" integer DEFAULT 0,
  width integer DEFAULT 0,
  height integer DEFAULT 0,
  format text DEFAULT 'webp',
  notes text DEFAULT '',
  "uploadedBy" text DEFAULT '',
  "uploadedAt" timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_receipt_checks_receipt_id ON public.receipt_checks ("receiptId");
CREATE INDEX IF NOT EXISTS idx_receipt_checks_customer_id ON public.receipt_checks ("customerId");
CREATE INDEX IF NOT EXISTS idx_receipt_checks_due_date ON public.receipt_checks ("dueDate");
CREATE INDEX IF NOT EXISTS idx_receipt_checks_uploaded_at ON public.receipt_checks ("uploadedAt" DESC);

-- حماية RLS: محصور بخادم النظام فقط عبر service_role
ALTER TABLE public.receipt_checks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "receipt_checks_full_access" ON public.receipt_checks;

-- 2. أعمدة اختيارية على جدول receipts (للنسخ الاحتياطي والاستعلام السريع)
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "hasChecks" boolean DEFAULT false;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "checksCount" integer DEFAULT 0;
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS "checksRequired" boolean DEFAULT false;

-- 3. ملاحظة التخزين:
-- يقوم الخادم تلقائياً بإنشاء Bucket خاص (public: false) باسم check-images
-- لتخزين صور الشيكات بصيغة WebP خفيفة جداً وآمنة (تُعرض عبر مسار محمي بتسجيل الدخول).
