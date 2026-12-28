# تقرير الفحص الأمني الشامل — المرحلة الأولى (Phase 1 Audit Report)

**المشروع:** `ramezatatra9/aboramez1`  
**تاريخ الفحص:** 2026-12-28  
**النطاق:** نظام تسجيل الدخول (PIN)، حماية الأجهزة المعتمدة، API Endpoints، التخزين على المتصفح (LocalStorage / SessionStorage / Cookies / Service Worker)، تكامل Telegram، روابط الموافقة والرفض، وبنية قاعدة البيانات (Supabase).

---

## 1. ملخص تنفيذي: لماذا يتجاوز الجهاز الجديد الموافقة عند Refresh؟

تم تحديد **السبب الجذري الدقيق** (عدة ثغرات متداخلة معاً):

1. **هوية جهاز نصّية قابلة للتزوير ولا يوجد إثبات ملكية تشفيري (`pin-barcode.js` + `authSecurity.js`)**:
   - يتم توليد `deviceId` كنص عشوائي عادي في المتصفح وتخزينه في `localStorage` (`aboramez_device_id`) وملف تعريف ارتباط غير محمي (`aboramez_client_dev`).
   - يقبل الخادم أي قيمة في ترويسة `x-device-id` أو `body.deviceId` أو الكوكي **دون أي مفتاح تشفيري أو تحدّي/توقيع رقمي (Challenge-Response)**.
   - الدالة `resolveEffectiveDeviceId()` في `authSecurity.js:116-138` تقبل أي `x-device-id` أو تستعيد كوكي المتصفح تلقائياً، وبالتالي يمكن انتحال أي جهاز معتمد بمجرد إرسال معرّفه.

2. **اعتماد الكاش المؤقت (SWR Stale Cache) في قرارات الأمان (`dataStore.js:5985-6083`)**:
   - الدالة `resolveRequestAuth()` تستدعي `dataStore.getTrustedDevicesAsync()` و `getAuthSessionsAsync()` **دون `force = true`**.
   - النتيجة: عند الموافقة أو الحظر أو الإلغاء، قد يقرأ الخادم نسخة قديمة من الذاكرة المؤقتة (أو نسخة مختلفة بين عدة Instances على Render/Vercel).

3. **تجاوز التمهيد التلقائي (`!hasAnyApproved`) وسباق الكتابة على صف JSON واحد (`authSecurity.js:343-346, 573-617`)**:
   - يتم تخزين **جميع** الأجهزة و**جميع** الجلسات و**جميع** السجلات داخل صفوف JSON واحدة داخل جدول `settings` (`trusted_devices`, `auth_sessions`, `audit_logs`).
   - عند حدوث تحديث متزامن (مثلاً Refresh أثناء ضغط المدير على رابط الموافقة)، يحدث **Lost Update**.
   - إذا رجعت قائمة الأجهزة فارغة أو تعذّر تحميلها (تُهيّأ كـ `[]`)، يصبح `hasAnyApproved = false`، فيسمح النظام لأي دخول بحساب `admin` أن يُعتمد تلقائياً كـ **Bootstrap** دون موافقة Telegram!

4. **عدم وجود كوكي HttpOnly لربط طلب الموافقة المعلّق (`server.js:319-399`)**:
   - عند Refresh، إذا فُقد `localStorage` أو تغيّر `deviceId`، يرسل العميل معرّفاً جديداً فيُنشئ الخادم طلباً معلّقاً مكرراً أو يعيد عرض لوحة إدخال PIN بدلاً من قراءة حالة الطلب المركزي من الخادم.
   - لا يوجد قيد فريد يربط المتصفح بطلب `pending` واحد عبر كوكي `HttpOnly`.

5. **تخزين توكن الجلسة وحالة المصادقة داخل `localStorage` (`pin-barcode.js:14-16, 99-108, 448-450`)**:
   - يُخزَّن `aboramez_session_token` و `aboramez_auth_session` في `localStorage`، ويُعاد توكن الجلسة الخام داخل JSON للاستجابة `/api/auth/login`.
   - يُخزَّن توكن الجلسة الخام في قاعدة البيانات دون تجزئة (`SHA-256`).

---

## 2. نتائج فحص محاور المرحلة الأولى

### 2.1 نظام تسجيل الدخول الحالي (`authSecurity.js`, `pin-barcode.js`, `app.js`)
- **[حرج]** رموز PIN محفوظة كنص صريح (`plaintext`) داخل `settings.securityUsers` وتُقارن بـ `===` بدلاً من Hashing ومقارنة ثابتة الزمن (`timingSafeEqual`).
- **[حرج]** حد المحاولات (Rate Limit) على `/api/auth/login` هو 25 طلباً/دقيقة لكل IP (`server.js:197`) — مرتفع جداً لرمز مكوّن من 4 أرقام (10,000 احتمال فقط).
- **[عالي]** لا يوجد تدوير صريح لمعرّف الجلسة (Session Rotation)، ولا `Idle Timeout`، ولا `Absolute Timeout`، ولا حماية `CSRF`.
- **[عالي]** كوكيز المصادقة `aboramez_sess` و `aboramez_dev_id` تفتقر إلى راية `Secure` عند HTTPS (`authSecurity.js:681`, `server.js:351`).
- **[متوسط]** لا توجد حالات `rejected` / `revoked` / `expired` مستقلة؛ عملية الطرد `revoke` تُعيد الجهاز إلى `pending` بدلاً من `revoked`.
- **[ملاحظة]** عند غياب `hasAnyApproved`، يسمح `requireTrustedSession` (`authSecurity.js:764`) بتمرير الطلبات غير المصنّفة ضمن `forceAlways`.

### 2.2 فحص API Endpoints المحمية وغير المحمية (`server.js`)
تم اكتشاف مسارات حساسة تفتقر إلى التحقق من الجلسة/الصلاحية:
| المسار | الخطورة | المشكلة |
|---|---|---|
| `POST /api/admin/store-config` و `/api/store-config` (سطر 1715) | **حرج** | تعديل إعدادات المتجر دون مصادقة |
| `GET /api/admin/store-config` و `/api/store-config` (سطر 1588) | **متوسط** | قراءة إعدادات الإدارة دون مصادقة |
| `POST /api/internal/orders/receive` (سطر 1131) | **حرج** | يسمح بحقن طلبات دون مفتاح إذا لم يُضبط `INTERNAL_SYNC_KEY` / `SYNC_API_KEY` |
| `GET /api/invoices/:id` (سطر 3208) | **عالي** | تسريب تفاصيل الفواتير وبيانات العملاء وأسعار التكلفة دون مصادقة |
| `GET /api/backups` (سطر 4818) | **عالي** | تسريب قائمة النسخ الاحتياطية دون صلاحية مدير |
| `POST /api/telegram/test` (سطر 3632) | **متوسط** | إمكانية إساءة استخدام إرسال رسائل Telegram دون صلاحية مدير |
| `GET /api/products` (سطر 1840) و `GET /api/products/:id` (سطر 2108) | **متوسط** | يُرجعان `costPrice` دون مصادقة (المتجر العام يستخدم `/api/public/store-data` أصلاً) |
| `GET /api/brands-classification/audit`, `/dictionary`, `/logs` | **منخفض/متوسط** | قراءة بيانات التدقيق والقاموس دون مصادقة |

### 2.3 فحص LocalStorage و SessionStorage و Cookies و Service Worker
- **`localStorage`**:
  - `aboramez_device_id`: معرّف نصّي غير مشفّر (يجب استبداله بمفتاح `ECDSA P-256` غير قابل للاستخراج داخل `IndexedDB`).
  - `aboramez_session_token`: توكن جلسة خام مكشوف لـ JavaScript (يجب حذفه والاعتماد على `HttpOnly` Cookie فقط).
  - `aboramez_auth_session`: كائن المستخدم مع `timestamp` (يجب التوقف عن الاعتماد عليه في الصلاحيات).
  - مفاتيح تفضيلات غير أمنية (تبقى كما هي): `last_employee_name`, `aboramez_display_prefs_v1`, `aboramez_catalog_view_mode`, `stocktake_table_size`, `aboramez_cached_build`.
- **`sessionStorage`**: غير مستخدم للمصادقة.
- **Cookies**:
  - `aboramez_sess`: `HttpOnly`, `SameSite=Lax`, **مفقود `Secure`**.
  - `aboramez_dev_id`: `HttpOnly`, `SameSite=Lax`, **مفقود `Secure`**.
  - `aboramez_client_dev`: غير `HttpOnly`، قابل للتعديل عبر JS.
- **Service Worker (`public/sw.js:86-96`)**:
  - يستثني `/api/auth/` و `/api/admin/devices` من الكاش (جيد!)، لكن يجب أيضاً استثناء `/api/admin/` بالكامل و `/api/telegram/` و `/api/settings` و `/api/backups` من `DYNAMIC_CACHE` حتى لا تُخزَّن بيانات حساسة في الكاش.

### 2.4 فحص آلية إرسال Telegram (`telegramService.js` + `authSecurity.js`)
- يستخدم البوت `sendHtmlWithFallback` ويدعم `TELEGRAM_BOT_TOKEN` و `TELEGRAM_CHAT_ID` من الإعدادات أو متغيرات البيئة.
- **[جيد]** لا يوجد Telegram Bot Token داخل ملفات JavaScript الخاصة بالمتصفح.
- **[نقص]** إشعار الجهاز الجديد لا يتضمن: نوع الجهاز، `Request ID`، حالة الموافقة، وقت انتهاء الصلاحية، أو `Inline Keyboard Callback`.
- **[نقص]** لا يوجد Webhook لمعالجة أزرار `Inline Keyboard` مع التحقق من `Telegram User ID` المصرح له.

### 2.5 فحص روابط الموافقة والرفض (`server.js:442-496`)
- **[حرج]** المسار `GET /api/auth/device-telegram-action` ينفذ الموافقة أو الحظر مباشرةً عند طلب **GET**! أي أداة فحص روابط أو معاينة Telegram (Link Preview Bot) يمكنها الموافقة أو الحظر تلقائياً!
- **[عالي]** التوكن `dev.telegramToken` مخزّن كنص صريح في قاعدة البيانات بدلاً من `SHA-256 Hash`.
- **[عالي]** مقارنة التوكن تستخدم `===` بدلاً من `crypto.timingSafeEqual`.
- **[متوسط]** لا يوجد `Referrer-Policy: no-referrer` ولا `Cache-Control: no-store` ولا `X-Robots-Tag: noindex` على صفحة الإجراء، وقد تتسرب التوكنات في السجلات.

### 2.6 فحص قاعدة البيانات الحالية (`migrations/001..003`, `dataStore.js`)
- الجداول الحالية المنفصلة: `products`, `settings`, `customers`, `suppliers`, `invoices`, `receipts`, `warranties`, `receipt_checks`.
- بيانات الأمان (`trusted_devices`, `auth_sessions`, `audit_logs`) كلها مخزّنة كـ JSON arrays داخل جدول `settings`!
- **لا توجد جداول**: `trusted_devices`, `device_approval_requests`, `device_challenges`, `auth_sessions`, `security_audit_logs`.
- **لا يوجد Rollback Migration**.
- عند استخدام `public_anon_key` في غياب `SUPABASE_SERVICE_ROLE_KEY`، تُرفض الكتابة عبر RLS ويدخل الخادم وضع Read-Only.

---

## 3. خطة المعالجة (المراحل 2–8)

1. إنشاء Migrations آمنة + Rollback (`migrations/004_trusted_device_crypto_auth.sql` & `.rollback.sql`).
2. بناء وحدة التشفير الخلفية (`deviceCrypto.js`) وواجهة `Web Crypto API + IndexedDB` (`public/js/device-identity.js`).
3. بناء دورة الحالات المركزية (`pending`, `approved`, `rejected`, `revoked`, `expired`) وإصلاح Refresh بالكامل.
4. تطوير تكامل Telegram (Inline Keyboard Callback + Webhook + Safe GET→POST Confirmation).
5. تطوير Security Center داخل لوحة الإدارة مع جميع الإجراءات والسجلات.
6. تقوية الجلسات و CSRF وإغلاق جميع API Endpoints غير المحمية + تحديث `sw.js`.
7. تنفيذ اختبارات أمنية فعلية تغطي السيناريوهات الـ 15+ وإصدار التقرير النهائي.
