-- ====================================================================
-- معرض أبو رامز للأجهزة الكهربائية
-- Rollback for Migration: 004_trusted_device_crypto_auth.sql
-- تحذير: يحذف هذا الملف الجداول الجديدة فقط ولا يمسّ جدول settings القديم
--         أو أي بيانات تجارية (products, invoices, receipts, customers...).
-- يُنصح بأخذ نسخة احتياطية قبل التنفيذ.
-- ====================================================================

DROP TABLE IF EXISTS public.device_challenges;
DROP TABLE IF EXISTS public.auth_sessions;
DROP TABLE IF EXISTS public.device_approval_requests;
DROP TABLE IF EXISTS public.security_audit_logs;
DROP TABLE IF EXISTS public.trusted_devices;
