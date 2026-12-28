# جرد مكونات النظام الكامل وخريطة الصلاحيات (Full System Permissions Inventory)

> مرجع مستخرج فعلياً من كود المشروع: `server.js`، `adminSecurityRoutes.js`، `authSecurity.js`، `rbacService.js`، `permissionRedactor.js`، `public/index.html`، وملفات `public/js/*`.

## 1. ملخص الأرقام الفعلية

| العنصر | العدد الفعلي |
|---|---|
| إجمالي مسارات Express (`server.js` + `adminSecurityRoutes.js`) | 172 مساراً (منها 158 مسار API) |
| الصفحات/التبويبات الرئيسية في لوحة الإدارة (`public/index.html`) | 12 تبويباً |
| أقسام لوحة الإعدادات (`#tab-settings`) | 10 أقسام |
| مجموعات الصلاحيات (`PERMISSION_GROUPS`) | 21 مجموعة |
| الصلاحيات التفصيلية (`ALL_PERMISSION_KEYS`) | 122 صلاحية مستقلة |
| الأدوار الأساسية (`SYSTEM_ROLES`) | 6 أدوار (`super_admin`, `admin`, `manager`, `employee`, `cashier`, `inventory`) + أدوار مخصصة غير محدودة |

---

## 2. الصفحات والتبويبات الرئيسية (12 تبويباً)

| التبويب (`tabId`) | الزر في القائمة الجانبية | الصلاحيات المطلوبة للوصول (`TAB_PERMISSIONS`) |
|---|---|---|
| `home` | الرئيسية / اليوم | `home.view` |
| `catalog` | كتالوج المنتجات | `catalog.view` |
| `create-invoice` | فاتورة جديدة | `invoices.create` |
| `invoices-list` | سجل الفواتير | `invoices.view` أو `invoices.view_previous` |
| `receipts` | سندات القبض والصرف | `receipts.view` أو `receipts.create` |
| `store-manager` | إدارة المتجر والطلبات | `store.view` / `store.orders_view` / `store.restock_view` / `store.config_manage` |
| `customers` | ديون وأرصدة الزبائن والموردين | `customers.view` أو `suppliers.view` |
| `inventory` | الجرد والمخزون | `inventory.view` |
| `warranties` | الكفالات | `warranties.view` |
| `dashboard` | الإحصائيات والأرباح | `dashboard.view` / `profits.view` / `profits.view_revenue` |
| `brands-audit` | أدوات تدقيق الماركات | `brands_audit.view` |
| `settings` | الإعدادات (10 أقسام فرعية) | أي صلاحية عرض/إدارة في الإعدادات أو الأمان أو المستخدمين أو النسخ أو السجل |

> **سياسة الرفض الافتراضي (Default Deny):** أي تبويب أو صلاحية جديدة تُضاف مستقبلاً تُمنع تلقائياً عن غير `Super Admin` حتى تُسجَّل وتُمنح صراحةً.

---

## 3. أقسام لوحة الإعدادات (10 أقسام فرعية)

| القسم (`data-sd-section`) | الصلاحيات الحاكمة |
|---|---|
| `general` | `settings.view`, `settings.edit` |
| `telegram` | `telegram.view`, `telegram.edit`, `telegram.test`, `telegram.webhook` |
| `notifications` | `notifications.view`, `notifications.edit`, `notifications.send` |
| `automation` | `automation.view`, `automation.edit` |
| `integrations` | `integrations.view`, `integrations.edit`, `integrations.sync_view` |
| `users` (المستخدمون + الأدوار المخصصة) | `users.view`, `users.create`, `users.edit`, `users.reset_pin`, `users.delete`, `users.manage_roles` |
| `security` (الأجهزة + الجلسات + 2FA + Telegram OTP + السياسات) | `security.view`, `security.manage_devices`, `security.manage_sessions`, `security.manage_2fa`, `security.manage_telegram_otp`, `security.manage_policies` |
| `backups` | `backups.view`, `backups.create`, `backups.send_telegram`, `backups.restore` |
| `advanced` (تشخيص الخادم + منطقة الخطر) | `settings.system_admin`, `settings.view`, `data.reset_sales` |
| `audit` (سجل العمليات والأخطاء وتغييرات الصلاحيات) | `audit.view` |

---

## 4. مجموعات الصلاحيات الـ 21 (122 صلاحية)

1. **الرئيسية / اليوم (`home`)**: `home.view`, `home.kpi_sales`, `home.kpi_orders`, `home.kpi_debts`, `home.kpi_stock`, `home.quick_actions`.
2. **كتالوج المنتجات (`catalog`)**: `catalog.view`, `products.view_price`, `products.view_cost` 🔒, `products.view_stock`, `products.create`, `products.edit`, `products.delete` 🔒, `products.manage_barcodes`, `products.upload_images`, `products.purge_suspended` 🔒.
3. **الفواتير والمبيعات (`invoices`)**: `invoices.view`, `invoices.view_details`, `invoices.view_profit` 🔒, `invoices.view_previous`, `invoices.create`, `invoices.edit`, `invoices.convert`, `invoices.delete` 🔒, `invoices.print`, `invoices.export`, `invoices.resend_telegram`.
4. **سندات القبض والصرف والشيكات (`receipts`)**: `receipts.view`, `receipts.view_details`, `receipts.create`, `receipts.edit`, `receipts.delete` 🔒, `receipts.print`, `receipts.export`, `checks.view` 🔒, `checks.manage`.
5. **إدارة العملاء والديون (`customers`)**: `customers.view`, `customers.view_names`, `customers.view_phones` 🔒, `customers.view_addresses` 🔒, `customers.view_financial` 🔒, `customers.view_history`, `customers.create`, `customers.edit`, `customers.delete` 🔒, `customers.import`, `customers.export`, `customers.print`.
6. **الموردون وحساباتهم (`suppliers`)**: `suppliers.view`, `suppliers.view_phones` 🔒, `suppliers.view_financial` 🔒, `suppliers.view_statement`.
7. **إدارة المخزون والجرد (`inventory`)**: `inventory.view`, `inventory.view_quantities`, `inventory.view_value` 🔒, `inventory.stocktake`, `inventory.view_movements`, `inventory.reports`, `inventory.print`.
8. **الأرباح والمحاسبة والتقارير المالية (`profits`)**: `dashboard.view`, `profits.view` 🔒, `profits.view_net` 🔒, `profits.view_costs` 🔒, `profits.view_expenses` 🔒, `profits.view_revenue` 🔒, `profits.view_charts`, `profits.reports_export` 🔒, `profits.print`.
9. **إدارة المتجر والطلبات (`store`)**: `store.view`, `store.orders_view`, `store.orders_approve`, `store.orders_cancel` 🔒, `store.restock_view`, `store.restock_manage`, `store.config_manage`, `store.sync_taxonomy`.
10. **إدارة الكفالات (`warranties`)**: `warranties.view`, `warranties.create`, `warranties.edit`, `warranties.delete` 🔒, `warranties.print`.
11. **أدوات تدقيق الماركات (`brands_audit`)**: `brands_audit.view`, `brands_audit.apply`, `brands_audit.rollback` 🔒, `brands_audit.dictionary`.
12. **إعدادات النظام العامة (`settings`)**: `settings.view`, `settings.edit`, `settings.system_admin` 🔒.
13. **إعدادات Telegram Bot (`telegram`)**: `telegram.view`, `telegram.edit` 🔒, `telegram.test`, `telegram.webhook` 🔒.
14. **الإشعارات والرسائل (`notifications`)**: `notifications.view`, `notifications.edit`, `notifications.send`.
15. **الأتمتة والمهام التلقائية (`automation`)**: `automation.view`, `automation.edit`.
16. **الاتصال والتكاملات الخارجية (`integrations`)**: `integrations.view`, `integrations.edit`, `integrations.sync_view`.
17. **إدارة المستخدمين والصلاحيات (`users`)**: `users.view`, `users.create`, `users.edit`, `users.reset_pin` 🔒, `users.delete` 🔒, `users.manage_roles` 🔒.
18. **مركز الأمان والمصادقة (`security`)**: `security.view`, `security.manage_devices` 🔒, `security.manage_sessions` 🔒, `security.manage_2fa` 🔒, `security.manage_telegram_otp` 🔒, `security.manage_policies` 🔒.
19. **قاعدة البيانات والنسخ الاحتياطي (`backups`)**: `backups.view`, `backups.create`, `backups.send_telegram`, `backups.restore` 🔒.
20. **سجل العمليات والأخطاء (`audit`)**: `audit.view`.
21. **العمليات المركزية ومنطقة الخطر (`data`)**: `data.view`, `data.add`, `data.edit`, `data.delete` 🔒, `data.reset_sales` 🔒.

*(ملاحظة: صلاحيات مثل `invoices.edit`، `invoices.delete`، و`receipts.edit` جاهزة في الكتالوج والواجهة؛ ولا توجد حالياً مسارات `PUT/DELETE` مقابلة لها في `server.js` — ستُفرض تلقائياً فور إضافة تلك المسارات.)*

---

## 5. حجب البيانات الحساسة في الخادم (`permissionRedactor.js` + `authSecurity.js`)

| نوع البيانات | الحقول المحجوبة من رد API قبل وصولها للمتصفح | الصلاحية المطلوبة |
|---|---|---|
| المنتجات (`redactProduct`) | `costPrice`, `cost_price`, `purchasePrice`, `wholesaleCost`, `unitCost`, `profit`, `margin`, `profitMargin` | `products.view_cost` |
| المنتجات (`redactProduct`) | `price`, `sellPrice`, `cashPrice`, `retailPrice`, `installmentPrice`, `originalPrice`, `salePrice` | `products.view_price` |
| المنتجات (`redactProduct`) | `quantity`, `stock`, `qty`, `stockQuantity`, `availableQuantity` | `products.view_stock` أو `inventory.view_quantities` |
| الفواتير (`redactInvoice`) | `totalCost`, `totalProfit`, `netProfit`, `profit`, `profitMargin`, `cost` (وفي `summary` و`items`) | `invoices.view_profit` أو `profits.view` |
| الفواتير (`redactInvoice`) | `items`, `notes`, `installments` | `invoices.view_details` |
| الفواتير (`redactInvoice`) | `customerPhone` / `customer.phone` و`customerAddress` / `customer.address` | `customers.view_phones` / `customers.view_addresses` |
| العملاء والموردون (`redactContact`) | `name` (يُستبدل بـ `عميل محجوب`)، الهواتف، العناوين/الملاحظات، الأرصدة/الديون، السجل | `customers.*` / `suppliers.*` |
| كشوفات الحساب (`redactStatement`) | `customer`/`supplier`، `summary`، `balanceAfter` في الحركات، `checks`/`checkAmount`، `movements` | `customers.view_history` / `customers.view_financial` / `suppliers.view_statement` / `suppliers.view_financial` / `checks.view` |
| السندات (`redactReceipt`) | `notes`, `details`, `description`, `customerPhone`, `checks`, `checkImage`, `checkImages` | `receipts.view_details` / `customers.view_phones` / `checks.view` |
| لوحة الإحصائيات (`redactDashboardStats`) | الأرباح، الهامش، التكاليف والمشتريات، المصروفات، الإيرادات والمبيعات، قيمة المخزون، كميات المخزون، الديون، الرسوم البيانية | `profits.*`, `inventory.*`, `customers.view_financial` |
| الإعدادات (`sanitizeSettingsForCaller`) | `telegramBotToken`, `telegramChatId`, `telegramAllowedUserIds`, `securityUsers`, `customRoles`, والأسرار المشفرة | `telegram.*`, `users.view`, `security.view`, `security.manage_policies` |

---

## 6. الثغرات التي تم اكتشافها وإصلاحها في هذه الدورة

1. `GET /api/barcodes/lookup`: إضافة التحقق من الصلاحية وحجب `costPrice`/`sellPrice`/`stock` عبر `redactProduct`.
2. `GET /api/products/search`: إضافة التحقق من الصلاحية وحجب الحقول الحساسة عبر `redactProduct`.
3. `GET /api/products/:id/barcodes`: إضافة التحقق من الصلاحية.
4. `GET /api/customers/download-template`: تقييده بصلاحية `customers.import`.
5. `POST /api/products`: التمييز الصارم بين `products.create` و`products.edit`، الحفاظ على `costPrice` الأصلي عند تعديل مستخدم لا يملك `products.view_cost`، وحجب الرد عبر `redactProduct`.
6. `POST /api/customers`: التمييز الصارم بين `customers.create` و`customers.edit`، الحفاظ على الهاتف/الملاحظات/الرصيد عند المنع، وحجب الرد عبر `redactContact`.
7. `POST /api/invoices`: حجب حقول الربح والتكلفة في رد الإنشاء عبر `redactInvoice`.
8. `POST /api/receipts`: حجب الحقول الحساسة في رد الإنشاء عبر `redactReceipt`.
9. `POST /api/telegram/send-pdf-document`: استبدال `requireAuth` بفحص صلاحيات التصدير والإرسال.
10. `POST /api/telegram/test`، `POST /api/inventory/update`، `DELETE /api/receipts/:id/checks/:checkId`، `POST /api/invoices`، `POST /api/receipts`: استبدال فحص `role === 'admin'` بـ `rbacService.isAdminTierRole(...)` ودعم صلاحيات `super_admin`.
11. `permissionRedactor.redactStatement`: حجب `balanceAfter` و`summary` و`checks` و`movements` في كشوفات الحساب.
12. `authSecurity.sanitizeSettingsForCaller`: حجب `securityUsers`، `customRoles`، `telegramChatId`، و`telegramAllowedUserIds` عمّن لا يملك صلاحياتها.
13. ربط `public/js/permission-guard.js` في `public/index.html` و`public/sw.js` ودمجه مع `applyUserRole` و`switchTab` و`SettingsDashboard`.
14. تطوير واجهة إدارة الصلاحيات في `settings-dashboard.js`: شجرة صلاحيات قابلة للفتح والإغلاق + بحث فوري + تحديد/مسح لكل قسم ولكل النظام + نسخ الصلاحيات من مستخدم لآخر + معاينة حية قبل الحفظ.
15. إضافة تسميات عربية واضحة لأحداث تدقيق الصلاحيات (`USER_PERMISSIONS_UPDATED`, `USER_PERMISSIONS_COPIED`, إلخ) في عارض سجل العمليات.
