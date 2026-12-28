# سجل تقدم تطوير نظام حماية الأجهزة والموافقة عبر Telegram

> يُحدّث هذا الملف ويُرفع إلى GitHub بعد **كل خطوة** لمتابعة ما أُنجز وما تبقى من عمل.

**آخر تحديث:** 2026-12-28 (المراحل 3 + 5 + 7 الخلفية — إتمام Backend Approval Workflow + Telegram Webhook + Session/CSRF/API Hardening)

---

## ✅ ما تم إنجازه

- [x] **المرحلة الأولى: Audit كامل للنظام الحالي**
  - [`docs/SECURITY_AUDIT_REPORT.md`](docs/SECURITY_AUDIT_REPORT.md).
- [x] **المرحلة الثانية: Cryptographic Device Identity (Backend + Browser + Docs)**
  - [`migrations/004_trusted_device_crypto_auth.sql`](migrations/004_trusted_device_crypto_auth.sql) + [`migrations/004_trusted_device_crypto_auth.rollback.sql`](migrations/004_trusted_device_crypto_auth.rollback.sql).
  - [`deviceCrypto.js`](deviceCrypto.js)، [`securityStore.js`](securityStore.js)، [`public/js/device-identity.js`](public/js/device-identity.js)، و [`docs/SECURITY_ARCHITECTURE.md`](docs/SECURITY_ARCHITECTURE.md).
- [x] **المرحلة الثالثة: Approval Workflow المركزي على Backend**
  - حالات `pending` / `approved` / `rejected` / `revoked` / `expired` مع قيود منع تكرار طلب `pending` لنفس الجهاز.
  - حقول كاملة لكل طلب (`requestId`, `deviceId`, `publicKeyJwk`, `publicKeyThumbprint`, `createdAt`, `expiresAt`, `status`, `approvalTokenHash`, `tokenUsedAt`).
- [x] **المرحلة الرابعة (الجزء الخلفي): إصلاح Refresh عبر الخادم**
  - كوكي `HttpOnly` موقّع (`aboramez_pending_req`) يربط المتصفح بطلب الموافقة، وقراءة مباشرة من قاعدة البيانات دون كاش قديم.
  - إكمال الدخول بعد الموافقة (`POST /api/auth/complete-approval`) يشترط توقيع تحدٍّ جديد بالمفتاح الخاص.
- [x] **المرحلة الخامسة: تكامل Telegram الاحترافي**
  - تطوير [`telegramService.js`](telegramService.js) بـ `sendHtmlWithInlineKeyboard` و `answerCallbackQuery` و `editMessageText` و `setWebhook`.
  - إشعار مفصّل يتضمن: نوع الجهاز، نظام التشغيل، المتصفح، التاريخ والوقت، Device ID مختصر، Request ID، حالة الموافقة، وقت الانتهاء.
  - `POST /api/telegram/webhook` مع التحقق من `Secret Token` و `Telegram User ID` المصرح له.
  - روابط تأكيد آمنة `GET -> POST` (`Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `CSRF nonce`, توكن مشفّر `SHA-256` وأحادي الاستخدام) وإلغاء التنفيذ المباشر على GET.
- [x] **المرحلة السابعة: Session Security & API Hardening**
  - جلسات `HttpOnly` مجزّأة (`SHA-256`) ومربوطة بـ `deviceId` و `publicKeyThumbprint` مع تدوير الجلسة عند الدخول.
  - راية `Secure` عند HTTPS و `SameSite=Lax` و `Idle Timeout` و `Absolute Timeout` و `CSRF` Double-Submit + `Origin` check.
  - تجزئة رموز PIN بـ `scrypt` وقفل مؤقت بعد 5 محاولات خاطئة وتشديد Rate Limit إلى 10/دقيقة.
  - حماية المسارات الحساسة المكتشفة في الفحص (`/api/admin/store-config`, `/api/store-config`, `/api/invoices/:id`, `/api/backups`, `/api/telegram/test`, `/api/internal/orders/receive`, `/api/brands-classification/*`, وإخفاء `costPrice` عن غير المصرح لهم في `/api/products`).
  - تحديث [`public/sw.js`](public/sw.js) لاستبعاد كافة مسارات الإدارة والأمان والمالية من الكاش.

---

## ⏳ ما تبقى من عمل

- [ ] **المرحلة الرابعة (المتصفح):** تحديث `public/js/pin-barcode.js` و `public/js/app.js` لإزالة الاعتماد على `localStorage` للمصادقة، وربط `Web Crypto DeviceIdentity`، وإضافة `X-CSRF-Token` تلقائياً، وعرض حالات `pending / approved / rejected / revoked / expired` بشكل صارم عند Refresh.
- [ ] **المرحلة السادسة:** ترقية واجهة **Security Center** داخل لوحة الإدارة (`public/index.html` + `public/js/pin-barcode.js`) لعرض جميع الحالات الـ 5، الفلاتر، KPIs، إلغاء جهاز، إلغاء جميع الأجهزة، إعادة تسجيل جهاز، إعدادات Telegram Webhook و Timeouts، توثيق حدود مفاتيح المتصفح، وسجل النشاط الأمني.
- [ ] **المرحلة الثامنة:** إنشاء وتشغيل اختبارات الأمان الفعلية الـ 15+ على Backend وقاعدة البيانات، وتشغيل `npm run check` وبقية الاختبارات الموجودة، ثم إصدار التقرير النهائي.
