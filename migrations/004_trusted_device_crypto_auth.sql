-- ====================================================================
-- معرض أبو رامز للأجهزة الكهربائية
-- Migration: 004_trusted_device_crypto_auth.sql
-- الهدف: إنشاء الجداول المعيارية لنظام حماية الأجهزة التشفيري
--        والموافقة الإلزامية عبر Telegram والجلسات الآمنة وسجل التدقيق.
-- Rollback: migrations/004_trusted_device_crypto_auth.rollback.sql
-- ملاحظة: يحافظ النظام على التوافق التام أثناء الترقية، ويمكن الرجوع
--         بأمان دون حذف بيانات settings القديمة.
-- ====================================================================

-- 1. جدول الأجهزة الموثوقة والمعتمدة (trusted_devices)
-- الهوية الأساسية تشفيرية (ECDSA P-256 public key + random device_id)
-- لا يُستخدم IP أو MAC Address كهوية للجهاز (last_ip للعرض/التدقيق فقط).
CREATE TABLE IF NOT EXISTS public.trusted_devices (
  "deviceId" text PRIMARY KEY,
  id text UNIQUE NOT NULL,
  "shortCode" text NOT NULL,
  label text DEFAULT '',
  "publicKeyJwk" jsonb,
  "publicKeyThumbprint" text,
  "keyAlgorithm" text DEFAULT 'ECDSA-P256',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'revoked', 'expired')),
  "deviceType" text DEFAULT 'غير معروف',
  browser text DEFAULT 'متصفح غير معروف',
  os text DEFAULT 'نظام غير معروف',
  "userAgent" text DEFAULT '',
  "lastIp" text DEFAULT '',
  "firstSeenAt" timestamptz NOT NULL DEFAULT now(),
  "lastSeenAt" timestamptz NOT NULL DEFAULT now(),
  "approvedAt" timestamptz,
  "approvedBy" text,
  "rejectedAt" timestamptz,
  "rejectedBy" text,
  "revokedAt" timestamptz,
  "revokedBy" text,
  "expiredAt" timestamptz,
  "lastUserName" text,
  "lastRole" text,
  "lastAttemptUser" text,
  "reEnrollRequired" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_trusted_devices_thumbprint
  ON public.trusted_devices ("publicKeyThumbprint")
  WHERE "publicKeyThumbprint" IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_trusted_devices_status ON public.trusted_devices (status);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_short_code ON public.trusted_devices ("shortCode");
CREATE INDEX IF NOT EXISTS idx_trusted_devices_last_seen ON public.trusted_devices ("lastSeenAt" DESC);

-- 2. جدول طلبات الموافقة المركزية (device_approval_requests)
CREATE TABLE IF NOT EXISTS public.device_approval_requests (
  "requestId" text PRIMARY KEY,
  "deviceId" text NOT NULL,
  "deviceShortCode" text NOT NULL,
  "publicKeyJwk" jsonb,
  "publicKeyThumbprint" text,
  "keyAlgorithm" text DEFAULT 'ECDSA-P256',
  "deviceType" text DEFAULT 'غير معروف',
  browser text DEFAULT 'متصفح غير معروف',
  os text DEFAULT 'نظام غير معروف',
  "userAgent" text DEFAULT '',
  "requestIp" text DEFAULT '',
  "attemptUserId" text,
  "attemptUserName" text,
  "attemptUserRole" text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'revoked', 'expired')),
  "approvalTokenHash" text UNIQUE,
  "tokenUsedAt" timestamptz,
  "telegramMessageId" text,
  "telegramChatId" text,
  "lastNotifiedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "resolvedAt" timestamptz,
  "resolvedBy" text,
  "resolutionVia" text,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_approval_reqs_device_status
  ON public.device_approval_requests ("deviceId", status);
CREATE INDEX IF NOT EXISTS idx_approval_reqs_status_expires
  ON public.device_approval_requests (status, "expiresAt");
CREATE INDEX IF NOT EXISTS idx_approval_reqs_created_at
  ON public.device_approval_requests ("createdAt" DESC);

-- منع إنشاء أكثر من طلب pending نشط لنفس الجهاز
CREATE UNIQUE INDEX IF NOT EXISTS idx_approval_reqs_one_pending_per_device
  ON public.device_approval_requests ("deviceId")
  WHERE status = 'pending';

-- 3. جدول التحديات والـ Nonces لمنع Replay Attacks (device_challenges)
CREATE TABLE IF NOT EXISTS public.device_challenges (
  "challengeId" text PRIMARY KEY,
  "deviceId" text NOT NULL,
  "requestId" text,
  "nonceHash" text UNIQUE NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('enroll', 'login', 'complete_approval', 'verify')),
  "usedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_challenges_device ON public.device_challenges ("deviceId");
CREATE INDEX IF NOT EXISTS idx_device_challenges_expires ON public.device_challenges ("expiresAt");

-- 4. جدول الجلسات الآمنة على الخادم (auth_sessions)
CREATE TABLE IF NOT EXISTS public.auth_sessions (
  "sessionId" text PRIMARY KEY,
  "tokenHash" text UNIQUE NOT NULL,
  "csrfTokenHash" text NOT NULL,
  "userId" text NOT NULL,
  "userName" text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'cashier', 'inventory')),
  "hideCosts" boolean NOT NULL DEFAULT true,
  "deviceId" text,
  "deviceCode" text,
  "publicKeyThumbprint" text,
  "requestId" text,
  "ipMeta" text DEFAULT '',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "lastActivityAt" timestamptz NOT NULL DEFAULT now(),
  "idleExpiresAt" timestamptz NOT NULL,
  "absoluteExpiresAt" timestamptz NOT NULL,
  "revokedAt" timestamptz,
  "revokedReason" text
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_device ON public.auth_sessions ("deviceId");
CREATE INDEX IF NOT EXISTS idx_auth_sessions_active
  ON public.auth_sessions ("tokenHash")
  WHERE "revokedAt" IS NULL;
CREATE INDEX IF NOT EXISTS idx_auth_sessions_abs_exp ON public.auth_sessions ("absoluteExpiresAt");

-- 5. جدول سجل التدقيق والنشاط الأمني (security_audit_logs)
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
  id text PRIMARY KEY,
  timestamp timestamptz NOT NULL DEFAULT now(),
  "actorId" text DEFAULT 'system',
  "actorName" text DEFAULT 'النظام',
  "actorRole" text DEFAULT 'system',
  "deviceId" text,
  "deviceCode" text,
  "requestId" text,
  ip text,
  action text NOT NULL,
  category text NOT NULL DEFAULT 'security',
  "targetId" text,
  "targetLabel" text,
  details jsonb
);

CREATE INDEX IF NOT EXISTS idx_security_audit_logs_ts ON public.security_audit_logs (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_logs_category ON public.security_audit_logs (category, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_logs_device ON public.security_audit_logs ("deviceId");
CREATE INDEX IF NOT EXISTS idx_security_audit_logs_request ON public.security_audit_logs ("requestId");

-- ====================================================================
-- تفعيل Row Level Security (RLS) دون أي سياسات وصول عامة
-- الوصول محصور تماماً بخادم Node.js عبر SUPABASE_SERVICE_ROLE_KEY
-- ====================================================================
ALTER TABLE public.trusted_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_logs ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.trusted_devices IS 'الأجهزة المعتمدة بهوية تشفيرية ECDSA P-256 (مفاتيح المتصفح غير مساوية لـ MAC Address)';
COMMENT ON TABLE public.device_approval_requests IS 'طلبات موافقة الأجهزة الجديدة المرتبطة ببصمة التوكن SHA-256 وإشعارات Telegram';
COMMENT ON TABLE public.device_challenges IS 'تحديات Nonce قصيرة الصلاحية أحادية الاستخدام لمنع Replay Attacks';
COMMENT ON TABLE public.auth_sessions IS 'جلسات الدخول الخلفية المربوطة بالجهاز والمفتاح مع Idle & Absolute Timeouts';
COMMENT ON TABLE public.security_audit_logs IS 'سجل النشاط الأمني والرقابة الكامل';
