-- ====================================================================
-- معرض أبو رامز للأجهزة الكهربائية
-- Migration: 005_rbac_2fa_telegram_otp.sql
-- الهدف: إضافة جداول رموز التحقق المؤقتة عبر Telegram (Hashed One-Time Tokens)
--        والأدوار المخصصة (RBAC) وتوسيع أعمدة الجلسات لدعم الأدوار الجديدة.
-- Rollback: migrations/005_rbac_2fa_telegram_otp.rollback.sql
-- ملاحظة: يحافظ النظام على التوافق التام ويعمل بأمان حتى قبل تشغيل الترحيل.
-- ====================================================================

-- 1. جدول رموز التحقق المؤقتة لمرة واحدة عبر Telegram (لا تُخزّن القيم الخام أبداً)
CREATE TABLE IF NOT EXISTS public.telegram_otp_tokens (
  "otpId" text PRIMARY KEY,
  "tokenHash" text UNIQUE NOT NULL,
  "userId" text NOT NULL,
  "userName" text DEFAULT '',
  action text NOT NULL,
  "actionLabel" text DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'expired', 'revoked')),
  "telegramChatId" text,
  "telegramMessageId" text,
  "requestIp" text DEFAULT '',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "usedAt" timestamptz,
  "revokedAt" timestamptz,
  "revokedReason" text,
  metadata jsonb
);

CREATE INDEX IF NOT EXISTS idx_tg_otp_user_status ON public.telegram_otp_tokens ("userId", status);
CREATE INDEX IF NOT EXISTS idx_tg_otp_expires ON public.telegram_otp_tokens ("expiresAt");
CREATE INDEX IF NOT EXISTS idx_tg_otp_created ON public.telegram_otp_tokens ("createdAt" DESC);

-- 2. جدول الأدوار المخصصة (RBAC Custom Roles)
CREATE TABLE IF NOT EXISTS public.rbac_roles (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text DEFAULT '',
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  "isSystem" boolean NOT NULL DEFAULT false,
  rank integer NOT NULL DEFAULT 40,
  "createdBy" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

-- 3. توسيع قيد الدور في جدول auth_sessions إن كان موجوداً لقبول super_admin, manager, employee والأدوار المخصصة
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'auth_sessions'
  ) THEN
    ALTER TABLE public.auth_sessions DROP CONSTRAINT IF EXISTS auth_sessions_role_check;
  END IF;
END $$;

-- 4. تفعيل Row Level Security (الوصول محصور بخادم Node.js فقط)
ALTER TABLE public.telegram_otp_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rbac_roles ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.telegram_otp_tokens IS 'رموز تحقق مؤقتة لمرة واحدة عبر Telegram مخزّنة كبصمة SHA-256 فقط';
COMMENT ON TABLE public.rbac_roles IS 'الأدوار المخصصة وصلاحياتها الدقيقة (RBAC)';
