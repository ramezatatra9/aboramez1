-- Rollback for 005_rbac_2fa_telegram_otp.sql
DROP TABLE IF EXISTS public.telegram_otp_tokens;
DROP TABLE IF EXISTS public.rbac_roles;
