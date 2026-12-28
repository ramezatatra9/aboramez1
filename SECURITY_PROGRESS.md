# سجل تقدم تطوير نظام حماية الأجهزة والموافقة عبر Telegram

> يُحدّث هذا الملف ويُرفع إلى GitHub بعد **كل خطوة** لمتابعة ما أُنجز وما تبقى من عمل.

**آخر تحديث:** 2026-12-28 (المرحلة 2A — قاعدة البيانات ووحدات التشفير والتخزين الأمني)

---

## ✅ ما تم إنجازه

- [x] **المرحلة الأولى: Audit كامل للنظام الحالي**
  - توثيق كافة الثغرات والسبب الجذري لتجاوز Refresh في [`docs/SECURITY_AUDIT_REPORT.md`](docs/SECURITY_AUDIT_REPORT.md).
- [x] **المرحلة الثانية (الجزء الخلفي): Safe DB Migration + Rollback + Crypto + SecurityStore**
  - إنشاء [`migrations/004_trusted_device_crypto_auth.sql`](migrations/004_trusted_device_crypto_auth.sql) بجداول معيارية منفصلة مع RLS صارم وقيود فرادة (منها قيد منع أكثر من طلب `pending` واحد لكل جهاز).
  - إنشاء [`migrations/004_trusted_device_crypto_auth.rollback.sql`](migrations/004_trusted_device_crypto_auth.rollback.sql) للرجوع الآمن.
  - إنشاء [`deviceCrypto.js`](deviceCrypto.js) لدعم التحقق من مفاتيح `ECDSA P-256` الجاهزة للويب (رفض أي مفتاح خاص `d`)، حساب RFC 7638 Thumbprint، التحقق من التوقيع الرقمي `ieee-p1363`، تجزئة PIN بـ `scrypt` مع توافق عكسي، وتوقيع الكوكيز الحساسة.
  - إنشاء [`securityStore.js`](securityStore.js) كطبقة تخزين أمان مركزية خالية من الكاش القديم (No stale SWR cache) مع وضع Fail-Closed وتسلسل Mutex احتياطي قبل تشغيل المايجريشن.

---

## ⏳ ما تبقى من عمل

- [ ] **المرحلة الثانية (المتصفح):** إنشاء `public/js/device-identity.js` لتوليد مفتاح `ECDSA P-256` غير قابل للاستخراج (`non-extractable CryptoKey`) في `IndexedDB` وتوقيع تحديات الخادم.
- [ ] **المرحلة الثانية (التوثيق):** توثيق حدود تخزين مفاتيح المتصفح في `docs/SECURITY_ARCHITECTURE.md` وفي واجهة Security Center.
- [ ] **المرحلة الثالثة:** إعادة بناء `authSecurity.js` بنظام الحالات المركزي (`pending`, `approved`, `rejected`, `revoked`, `expired`) وطلبات الموافقة ومنع التكرار عند Refresh.
- [ ] **المرحلة الرابعة:** إصلاح مشكلة Refresh نهائياً في `server.js` و `public/js/pin-barcode.js` عبر كوكي `HttpOnly` مرتبط بطلب الخادم + إثبات امتلاك المفتاح + إزالة `localStorage` للمصادقة.
- [ ] **المرحلة الخامسة:** تطوير `telegramService.js` و `POST /api/telegram/webhook` (Inline Keyboard Callback + تحقق User ID) + صفحة تأكيد `GET -> POST` آمنة بتوكن مشفّر `SHA-256`.
- [ ] **المرحلة السادسة:** إنشاء واجهة **Security Center** الكاملة داخل لوحة الإدارة (`public/index.html` + `public/js/pin-barcode.js`).
- [ ] **المرحلة السابعة:** تقوية أمن الجلسات و CSRF وإغلاق جميع API Endpoints غير المحمية وتحديث `public/sw.js`.
- [ ] **المرحلة الثامنة:** تنفيذ اختبارات الأمان الفعلية الـ 15+ على Backend وقاعدة البيانات + التسليم النهائي.
