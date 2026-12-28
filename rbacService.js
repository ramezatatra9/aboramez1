'use strict';

/**
 * RBAC Service — نظام الأدوار والصلاحيات الشامل (Full System Permissions)
 * - يغطي جميع أقسام وصفحات ومعلومات وبطاقات وأزرار النظام دون استثناء
 * - يدعم الأدوار الأساسية: super_admin, admin, manager, employee, cashier, inventory
 * - يدعم الأدوار المخصصة (Custom Roles) + التخصيص الفردي لكل مستخدم (grant/deny أو قائمة مستقلة)
 * - يدعم صلاحيات حساسة على مستوى الحقل (Field-Level) تُفرض فعلياً في Backend قبل إرسال البيانات
 * - الرفض الافتراضي (Default Deny) لأي قسم أو صلاحية جديدة تُضاف مستقبلاً لغير Super Admin
 */

const PERMISSION_GROUPS = [
  // ── 1. الرئيسية / اليوم ──
  {
    id: 'home',
    label: 'الرئيسية / اليوم',
    icon: '🏠',
    tabId: 'home',
    desc: 'لوحة الملخص اليومي والإجراءات السريعة',
    permissions: [
      { key: 'home.view', label: 'مشاهدة الصفحة الرئيسية', desc: 'إظهار تبويب الرئيسية وملخص اليوم', kind: 'section' },
      { key: 'home.kpi_sales', label: 'مشاهدة بطاقة مبيعات اليوم', desc: 'عرض إجمالي المبيعات في البطاقات العلوية', kind: 'field', sensitive: true },
      { key: 'home.kpi_orders', label: 'مشاهدة بطاقة الطلبات المعلّقة', desc: 'عرض عدد طلبات المتجر المعلّقة', kind: 'field' },
      { key: 'home.kpi_debts', label: 'مشاهدة بطاقة الديون والذمم', desc: 'عرض إجمالي ديون الزبائن في الرئيسية', kind: 'field', sensitive: true },
      { key: 'home.kpi_stock', label: 'مشاهدة بطاقة تنبيهات المخزون', desc: 'عرض عدد الأصناف المنخفضة أو النافدة', kind: 'field' },
      { key: 'home.quick_actions', label: 'أزرار الإجراءات السريعة', desc: 'إظهار أزرار فاتورة جديدة / سند قبض السريعة', kind: 'action' }
    ]
  },

  // ── 2. كتالوج المنتجات ──
  {
    id: 'catalog',
    label: 'كتالوج المنتجات',
    icon: '📦',
    tabId: 'catalog',
    desc: 'عرض المنتجات، الأسعار، التكاليف، الصور، والباركود',
    permissions: [
      { key: 'catalog.view', label: 'مشاهدة قسم الكتالوج', desc: 'الدخول إلى صفحة المنتجات والبحث فيها', kind: 'section' },
      { key: 'products.view_price', label: 'مشاهدة سعر البيع', desc: 'عرض أسعار البيع النقدي والتقسيط للمنتجات', kind: 'field' },
      { key: 'products.view_cost', label: 'مشاهدة تكلفة شراء المنتج', desc: 'معلومة حساسة: سعر التكلفة ورأس المال للصنف (تُحجب من API عند المنع)', kind: 'field', sensitive: true },
      { key: 'products.view_stock', label: 'مشاهدة كميات المنتجات', desc: 'عرض الكمية المتوفرة لكل منتج في الكتالوج', kind: 'field' },
      { key: 'products.create', label: 'إضافة منتج جديد', desc: 'إنشاء أصناف جديدة في الكتالوج', kind: 'action' },
      { key: 'products.edit', label: 'تعديل بيانات وأسعار المنتجات', desc: 'تحديث الاسم، السعر، المواصفات، أو التكلفة', kind: 'action' },
      { key: 'products.delete', label: 'حذف منتج', desc: 'حذف صنف نهائياً من النظام', kind: 'action', sensitive: true },
      { key: 'products.manage_barcodes', label: 'إدارة الباركود', desc: 'ربط، إعادة تعيين، أو حذف باركود المنتجات', kind: 'action' },
      { key: 'products.upload_images', label: 'رفع وتحسين صور المنتجات', desc: 'رفع الصور واستخدام استوديو تحسين الصور', kind: 'action' },
      { key: 'products.purge_suspended', label: 'تنظيف الأصناف المجمّدة والملغية', desc: 'حذف جماعي للأصناف المجمّدة من قاعدة البيانات', kind: 'action', sensitive: true }
    ]
  },

  // ── 3. الفواتير ──
  {
    id: 'invoices',
    label: 'الفواتير والمبيعات',
    icon: '🧾',
    tabId: 'invoices-list',
    desc: 'إنشاء الفواتير، السجل، التفاصيل، الأرباح، الطباعة والتصدير',
    permissions: [
      { key: 'invoices.view', label: 'مشاهدة سجل الفواتير', desc: 'الدخول إلى قائمة الفواتير والبحث فيها', kind: 'section' },
      { key: 'invoices.view_details', label: 'مشاهدة تفاصيل وبنود الفاتورة', desc: 'فتح الفاتورة ورؤية الأصناف والكميات والأسعار', kind: 'field' },
      { key: 'invoices.view_profit', label: 'مشاهدة الربح والتكلفة لكل فاتورة', desc: 'معلومة حساسة: تُحجب التكلفة وصافي الربح من رد API تماماً عند المنع', kind: 'field', sensitive: true },
      { key: 'invoices.view_previous', label: 'مشاهدة الفواتير السابقة والأرشيف', desc: 'استعراض الفواتير المؤرشفة والتواريخ القديمة', kind: 'field' },
      { key: 'invoices.create', label: 'إنشاء فاتورة جديدة', desc: 'إظهار صفحة فاتورة جديدة وحفظ الفواتير وعروض الأسعار', kind: 'action' },
      { key: 'invoices.edit', label: 'تعديل فاتورة', desc: 'تحديث بيانات فاتورة مسجلة', kind: 'action' },
      { key: 'invoices.convert', label: 'تحويل عرض سعر إلى فاتورة', desc: 'تحويل عروض الأسعار إلى فواتير مبيعات فعلية', kind: 'action' },
      { key: 'invoices.delete', label: 'حذف فاتورة', desc: 'إلغاء أو حذف فاتورة من السجل', kind: 'action', sensitive: true },
      { key: 'invoices.print', label: 'طباعة فاتورة', desc: 'إظهار أزرار طباعة الفواتير', kind: 'action' },
      { key: 'invoices.export', label: 'تصدير وإرسال الفواتير', desc: 'تصدير PDF أو إرسال الفاتورة عبر Telegram', kind: 'action' },
      { key: 'invoices.resend_telegram', label: 'إعادة إرسال إشعار الفاتورة لتيليجرام', desc: 'إعادة إرسال رسالة الفاتورة إلى بوت الإدارة', kind: 'action' }
    ]
  },

  // ── 4. سندات القبض والصرف والشيكات ──
  {
    id: 'receipts',
    label: 'سندات القبض والصرف والشيكات',
    icon: '💰',
    tabId: 'receipts',
    desc: 'إدارة السندات المالية وصور الشيكات',
    permissions: [
      { key: 'receipts.view', label: 'مشاهدة قسم السندات', desc: 'الدخول إلى سجل سندات القبض والصرف', kind: 'section' },
      { key: 'receipts.view_details', label: 'مشاهدة تفاصيل ومبالغ السند', desc: 'فتح تفاصيل السند وطريقة الدفع والملاحظات', kind: 'field' },
      { key: 'receipts.create', label: 'إنشاء سند قبض أو صرف', desc: 'إضافة سندات مالية جديدة', kind: 'action' },
      { key: 'receipts.edit', label: 'تعديل سند', desc: 'تعديل بيانات سند مسجل', kind: 'action' },
      { key: 'receipts.delete', label: 'حذف سند', desc: 'حذف سند قبض أو صرف نهائياً', kind: 'action', sensitive: true },
      { key: 'receipts.print', label: 'طباعة سند', desc: 'طباعة السند المالي', kind: 'action' },
      { key: 'receipts.export', label: 'تصدير وإرسال السند', desc: 'تصدير PDF أو إرسال السند عبر Telegram', kind: 'action' },
      { key: 'checks.view', label: 'مشاهدة الشيكات وصورها', desc: 'عرض تفاصيل الشيكات المرفقة والصور المحفوظة', kind: 'field', sensitive: true },
      { key: 'checks.manage', label: 'إضافة ورفع صور وحذف الشيكات', desc: 'إدارة الشيكات المرفقة بسندات القبض', kind: 'action' }
    ]
  },

  // ── 5. إدارة العملاء والديون ──
  {
    id: 'customers',
    label: 'إدارة العملاء والديون',
    icon: '🧑‍🤝‍🧑',
    tabId: 'customers',
    desc: 'بيانات العملاء، أرقام الهواتف، العناوين، الذمم، وكشف الحساب',
    permissions: [
      { key: 'customers.view', label: 'مشاهدة قسم وقائمة العملاء', desc: 'الدخول إلى صفحة الزبائن والأرصدة', kind: 'section' },
      { key: 'customers.view_names', label: 'مشاهدة أسماء العملاء', desc: 'عرض الاسم الصريح للعميل (عند المنع يُحجب الاسم)', kind: 'field' },
      { key: 'customers.view_phones', label: 'مشاهدة أرقام هواتف العملاء', desc: 'معلومة حساسة: تُحجب أرقام الهواتف من API عند المنع', kind: 'field', sensitive: true },
      { key: 'customers.view_addresses', label: 'مشاهدة العناوين والملاحظات', desc: 'تُحجب العناوين والملاحظات من API عند المنع', kind: 'field', sensitive: true },
      { key: 'customers.view_financial', label: 'مشاهدة الأرصدة والتفاصيل المالية', desc: 'معلومة حساسة: الديون، الرصيد، والفرق المالي', kind: 'field', sensitive: true },
      { key: 'customers.view_history', label: 'مشاهدة سجل مشتريات العميل وكشف الحساب', desc: 'عرض الفواتير السابقة وحركة الرصيد', kind: 'field' },
      { key: 'customers.create', label: 'إضافة عميل جديد', desc: 'تسجيل زبون جديد في النظام', kind: 'action' },
      { key: 'customers.edit', label: 'تعديل بيانات العميل', desc: 'تحديث بيانات وتفاصيل العميل', kind: 'action' },
      { key: 'customers.delete', label: 'حذف عميل', desc: 'حذف ملف عميل من النظام', kind: 'action', sensitive: true },
      { key: 'customers.import', label: 'استيراد العملاء (Bulk / Excel)', desc: 'إضافة جماعية أو رفع ملف Excel للعملاء', kind: 'action' },
      { key: 'customers.export', label: 'تصدير وإرسال كشوفات وتذكير الديون', desc: 'إرسال كشف الحساب وتقارير الذمم عبر Telegram', kind: 'action' },
      { key: 'customers.print', label: 'طباعة كشف حساب العميل', desc: 'طباعة كشف الحساب والذمم', kind: 'action' }
    ]
  },

  // ── 6. الموردون والمشتريات ──
  {
    id: 'suppliers',
    label: 'الموردون وحساباتهم',
    icon: '🏭',
    tabId: 'customers',
    desc: 'بيانات الموردين وأرصدتهم وكشوفات الحساب',
    permissions: [
      { key: 'suppliers.view', label: 'مشاهدة قائمة الموردين', desc: 'عرض الموردين داخل الحسابات', kind: 'section' },
      { key: 'suppliers.view_phones', label: 'مشاهدة هواتف الموردين', desc: 'تُحجب أرقام هواتف الموردين من API عند المنع', kind: 'field', sensitive: true },
      { key: 'suppliers.view_financial', label: 'مشاهدة أرصدة ومستحقات الموردين', desc: 'معلومة حساسة: المستحقات الدائنة للموردين', kind: 'field', sensitive: true },
      { key: 'suppliers.view_statement', label: 'مشاهدة كشف حساب المورد', desc: 'عرض حركات وفواتير المورد التفصيلية', kind: 'field' }
    ]
  },

  // ── 7. المخزون والجرد ──
  {
    id: 'inventory',
    label: 'إدارة المخزون والجرد',
    icon: '📋',
    tabId: 'inventory',
    desc: 'الجرد، كميات المنتجات، قيمة المخزون المالية، والتقارير',
    permissions: [
      { key: 'inventory.view', label: 'مشاهدة قسم الجرد والمخزون', desc: 'الدخول إلى صفحة الجرد والمخزون', kind: 'section' },
      { key: 'inventory.view_quantities', label: 'مشاهدة كميات المنتجات', desc: 'عرض الأعداد والكميات الفعلية في المستودع', kind: 'field' },
      { key: 'inventory.view_value', label: 'مشاهدة القيمة المالية للمخزون', desc: 'معلومة حساسة: رأس المال وقيمة المخزون بسعر التكلفة/البيع', kind: 'field', sensitive: true },
      { key: 'inventory.stocktake', label: 'إجراء الجرد وتعديل الكميات', desc: 'تنفيذ عمليات الجرد وحفظ تعديلات الكميات', kind: 'action' },
      { key: 'inventory.view_movements', label: 'عرض حركات وتغييرات المخزون', desc: 'الاطلاع على سجل تعديلات الكميات', kind: 'field' },
      { key: 'inventory.reports', label: 'إرسال وتصدير تقارير الجرد', desc: 'إرسال تقارير الجرد (Excel / PDF / Telegram)', kind: 'action' },
      { key: 'inventory.print', label: 'طباعة تقارير الجرد', desc: 'طباعة كشوفات الجرد والمخزون', kind: 'action' }
    ]
  },

  // ── 8. الأرباح والمحاسبة والتقارير ──
  {
    id: 'profits',
    label: 'الأرباح والمحاسبة والتقارير المالية',
    icon: '📈',
    tabId: 'dashboard',
    desc: 'لوحة الإحصائيات، الأرباح، التكاليف، المصروفات، الإيرادات والرسوم البيانية',
    permissions: [
      { key: 'dashboard.view', label: 'مشاهدة صفحة الإحصائيات', desc: 'الدخول إلى لوحة التحكم والإحصائيات المالية', kind: 'section' },
      { key: 'profits.view', label: 'مشاهدة الأرباح', desc: 'معلومة حساسة: إجمالي الأرباح وأرباح المبيعات (تُحجب من API عند المنع)', kind: 'field', sensitive: true },
      { key: 'profits.view_net', label: 'مشاهدة صافي الأرباح وهامش الربح', desc: 'معلومة حساسة: هامش الربح والأرباح المتوقعة للمخزون', kind: 'field', sensitive: true },
      { key: 'profits.view_costs', label: 'مشاهدة التكاليف والمشتريات', desc: 'معلومة حساسة: إجمالي التكلفة وفواتير المشتريات والموردين', kind: 'field', sensitive: true },
      { key: 'profits.view_expenses', label: 'مشاهدة المصروفات وسندات الصرف', desc: 'عرض سندات الصرف وصافي التدفق النقدي', kind: 'field', sensitive: true },
      { key: 'profits.view_revenue', label: 'مشاهدة الإيرادات وإجمالي المبيعات', desc: 'عرض إجمالي المبيعات النقدية والأقساط والشيكات', kind: 'field', sensitive: true },
      { key: 'profits.view_charts', label: 'مشاهدة الرسوم البيانية المالية', desc: 'عرض السلاسل الزمنية والمخططات التحليلية', kind: 'field' },
      { key: 'profits.reports_export', label: 'تصدير وإرسال التقارير المالية', desc: 'إرسال تقرير مالي PDF إلى Telegram أو تنزيله', kind: 'action', sensitive: true },
      { key: 'profits.print', label: 'طباعة التقارير المالية', desc: 'طباعة صفحة الإحصائيات والتقارير', kind: 'action' }
    ]
  },

  // ── 9. المتجر الإلكتروني والطلبات ──
  {
    id: 'store',
    label: 'إدارة المتجر والطلبات',
    icon: '🛍️',
    tabId: 'store-manager',
    desc: 'الطلبات الواردة، تنبيهات التوفر، وإعدادات وتصنيفات المتجر',
    permissions: [
      { key: 'store.view', label: 'مشاهدة قسم إدارة المتجر', desc: 'الدخول إلى لوحة إدارة المتجر الإلكتروني', kind: 'section' },
      { key: 'store.orders_view', label: 'مشاهدة طلبات المتجر الواردة', desc: 'استعراض تفاصيل الطلبات المرسلة من العملاء', kind: 'field' },
      { key: 'store.orders_approve', label: 'اعتماد الطلبات', desc: 'الموافقة على طلبات المتجر وتنفيذها', kind: 'action' },
      { key: 'store.orders_cancel', label: 'إلغاء الطلبات', desc: 'رفض أو إلغاء طلبات المتجر', kind: 'action', sensitive: true },
      { key: 'store.restock_view', label: 'مشاهدة تنبيهات إعادة التوفر', desc: 'رؤية قائمة الزبائن المنتظرين للمنتجات النافدة', kind: 'field' },
      { key: 'store.restock_manage', label: 'إدارة تنبيهات التوفر وإشعار العملاء', desc: 'تحديث حالة التنبيه وتعليم العملاء كـ "تم إشعارهم"', kind: 'action' },
      { key: 'store.config_manage', label: 'إدارة إعدادات وتصنيفات المتجر', desc: 'تعديل الأسماء والتصنيفات المخصصة وإظهار/إخفاء الأصناف', kind: 'action' },
      { key: 'store.sync_taxonomy', label: 'مزامنة تصنيفات المتجر', desc: 'تشغيل مزامنة شجرة التصنيفات والماركات', kind: 'action' }
    ]
  },

  // ── 10. الكفالات ──
  {
    id: 'warranties',
    label: 'إدارة الكفالات',
    icon: '🛡️',
    tabId: 'warranties',
    desc: 'إصدار ومتابعة وطباعة شهادات الضمان والكفالة',
    permissions: [
      { key: 'warranties.view', label: 'مشاهدة قسم الكفالات', desc: 'استعراض قائمة الكفالات وتفاصيلها', kind: 'section' },
      { key: 'warranties.create', label: 'إصدار كفالة جديدة', desc: 'إنشاء كفالة يدوياً أو من فاتورة مبيعات', kind: 'action' },
      { key: 'warranties.edit', label: 'تعديل بيانات الكفالة', desc: 'تحديث مدة أو حالة أو تفاصيل الكفالة', kind: 'action' },
      { key: 'warranties.delete', label: 'حذف كفالة', desc: 'حذف سجل كفالة من النظام', kind: 'action', sensitive: true },
      { key: 'warranties.print', label: 'طباعة شهادة الكفالة', desc: 'طباعة وتصدير شهادة الكفالة', kind: 'action' }
    ]
  },

  // ── 11. أدوات تدقيق الماركات ──
  {
    id: 'brands_audit',
    label: 'أدوات تدقيق الماركات',
    icon: '🏷️',
    tabId: 'brands-audit',
    desc: 'فحص تصنيف الماركات وقاموس الكلمات المفتاحية',
    permissions: [
      { key: 'brands_audit.view', label: 'مشاهدة قسم تدقيق الماركات', desc: 'استعراض نتائج التدقيق والسجل والقاموس', kind: 'section' },
      { key: 'brands_audit.apply', label: 'تطبيق التصنيفات الجديدة', desc: 'اعتماد تصنيف الماركات على المنتجات', kind: 'action' },
      { key: 'brands_audit.rollback', label: 'التراجع عن آخر تصنيف', desc: 'استرجاع التصنيف السابق للماركات', kind: 'action', sensitive: true },
      { key: 'brands_audit.dictionary', label: 'إدارة قاموس الماركات', desc: 'تعديل قواعد وقاموس مطابقة الماركات', kind: 'action' }
    ]
  },

  // ── 12. الإعدادات العامة ──
  {
    id: 'settings',
    label: 'إعدادات النظام العامة',
    icon: '⚙️',
    tabId: 'settings',
    desc: 'بيانات الشركة والشعار والعملة وإعدادات النظام المتقدمة',
    permissions: [
      { key: 'settings.view', label: 'مشاهدة الإعدادات', desc: 'الدخول إلى لوحة الإعدادات وعرض البيانات غير السرية', kind: 'section' },
      { key: 'settings.edit', label: 'حفظ وتعديل الإعدادات العامة', desc: 'تعديل بيانات الشركة والشعار والعملة وذيل الفاتورة', kind: 'action' },
      { key: 'settings.system_admin', label: 'إعدادات النظام المتقدمة', desc: 'عرض معلومات الخادم والتشخيص والتحكم المركزي', kind: 'action', sensitive: true }
    ]
  },

  // ── 13. Telegram Bot ──
  {
    id: 'telegram',
    label: 'إعدادات Telegram Bot',
    icon: '✈️',
    tabId: 'settings',
    desc: 'ربط البوت، فحص الاتصال، وWebhook',
    permissions: [
      { key: 'telegram.view', label: 'مشاهدة حالة الاتصال والبيانات', desc: 'رؤية حالة بوت تيليجرام ومعرّف المحادثة دون كشف التوكن السري', kind: 'section' },
      { key: 'telegram.edit', label: 'تعديل رمز البوت وبيانات الربط', desc: 'تحديث Bot Token و Chat ID والمعرّفات المصرح لها', kind: 'action', sensitive: true },
      { key: 'telegram.test', label: 'فحص الاتصال وإرسال رسالة تجربة', desc: 'تشغيل اختبار الاتصال مع بوت تيليجرام', kind: 'action' },
      { key: 'telegram.webhook', label: 'إدارة وتفعيل Telegram Webhook', desc: 'ضبط أزرار الموافقة الفورية (Inline Keyboard)', kind: 'action', sensitive: true }
    ]
  },

  // ── 14. الإشعارات والرسائل ──
  {
    id: 'notifications',
    label: 'الإشعارات والرسائل',
    icon: '🔔',
    tabId: 'settings',
    desc: 'تفضيلات التنبيهات وإرسال الملخص اليومي وتقارير الشيكات',
    permissions: [
      { key: 'notifications.view', label: 'مشاهدة إعدادات الإشعارات', desc: 'عرض قنوات الإشعارات وحالتها', kind: 'section' },
      { key: 'notifications.edit', label: 'تعديل تفضيلات الإشعارات', desc: 'تشغيل أو إيقاف أنواع التنبيهات', kind: 'action' },
      { key: 'notifications.send', label: 'إرسال التقارير الفورية', desc: 'إرسال الملخص اليومي وتقرير استحقاق الشيكات لتيليجرام', kind: 'action' }
    ]
  },

  // ── 15. الأتمتة والمهام التلقائية ──
  {
    id: 'automation',
    label: 'الأتمتة والمهام التلقائية',
    icon: '⏱️',
    tabId: 'settings',
    desc: 'النسخ الاحتياطي التلقائي وجدولة المهام الدورية',
    permissions: [
      { key: 'automation.view', label: 'مشاهدة المهام التلقائية', desc: 'عرض حالة الجدولة والمهام الدورية', kind: 'section' },
      { key: 'automation.edit', label: 'التحكم في الأتمتة', desc: 'تعديل خيارات النسخ التلقائي والتحديثات الدورية', kind: 'action' }
    ]
  },

  // ── 16. الاتصال والتكاملات الخارجية ──
  {
    id: 'integrations',
    label: 'الاتصال والتكاملات الخارجية',
    icon: '🔌',
    tabId: 'settings',
    desc: 'رابط المعاينة المستقل ومراقبة مزامنة ShamelSyncPro',
    permissions: [
      { key: 'integrations.view', label: 'مشاهدة التكاملات', desc: 'عرض رابط المعاينة وحالة الخدمات الخارجية', kind: 'section' },
      { key: 'integrations.edit', label: 'تعديل إعدادات التكاملات', desc: 'تحديث نطاق المعاينة المستقل وروابط التكامل', kind: 'action' },
      { key: 'integrations.sync_view', label: 'مراقبة المزامنة (ShamelSyncPro)', desc: 'الاطلاع على حالة قنوات المزامنة', kind: 'field' }
    ]
  },

  // ── 17. إدارة المستخدمين والصلاحيات ──
  {
    id: 'users',
    label: 'إدارة المستخدمين والصلاحيات',
    icon: '👥',
    tabId: 'settings',
    desc: 'حسابات الموظفين، الأدوار المخصصة، ونسخ الصلاحيات',
    permissions: [
      { key: 'users.view', label: 'مشاهدة قائمة المستخدمين', desc: 'استعراض المستخدمين وحالتهم وآخر تسجيل دخول', kind: 'section' },
      { key: 'users.create', label: 'إضافة مستخدم جديد', desc: 'إنشاء حسابات جديدة وتعيين أدوارها', kind: 'action' },
      { key: 'users.edit', label: 'تعديل بيانات المستخدمين', desc: 'تعديل الأسماء والحالة (تفعيل/تعطيل) وربط تيليجرام', kind: 'action' },
      { key: 'users.reset_pin', label: 'إعادة تعيين رمز PIN', desc: 'تعيين رمز دخول جديد لمستخدم آخر', kind: 'action', sensitive: true },
      { key: 'users.delete', label: 'حذف المستخدمين', desc: 'حذف الحسابات مع الحفاظ على سجل التدقيق', kind: 'action', sensitive: true },
      { key: 'users.manage_roles', label: 'إدارة الأدوار والصلاحيات', desc: 'إنشاء وتعديل الأدوار المخصصة وتحديد صلاحيات المستخدمين', kind: 'action', sensitive: true }
    ]
  },

  // ── 18. مركز الأمان والمصادقة ──
  {
    id: 'security',
    label: 'مركز الأمان والمصادقة',
    icon: '🛡️',
    tabId: 'settings',
    desc: 'الأجهزة الموثوقة، الجلسات النشطة، 2FA، Telegram OTP، والسياسات',
    permissions: [
      { key: 'security.view', label: 'مشاهدة مركز الأمان', desc: 'استعراض الأجهزة والجلسات وحالة المصادقة', kind: 'section' },
      { key: 'security.manage_devices', label: 'إدارة الأجهزة الموثوقة', desc: 'اعتماد، رفض، إلغاء ثقة، وإعادة تسجيل الأجهزة', kind: 'action', sensitive: true },
      { key: 'security.manage_sessions', label: 'إدارة الجلسات النشطة', desc: 'إنهاء جلسات مستخدم أو تسجيل الخروج من جميع الأجهزة', kind: 'action', sensitive: true },
      { key: 'security.manage_2fa', label: 'التحكم في المصادقة الثنائية (2FA)', desc: 'تفعيل/إعادة تعيين 2FA وتحديد سياسة الإلزام', kind: 'action', sensitive: true },
      { key: 'security.manage_telegram_otp', label: 'التحكم في رموز التحقق عبر Telegram', desc: 'ضبط وإدارة وإلغاء روابط التحقق لمرة واحدة', kind: 'action', sensitive: true },
      { key: 'security.manage_policies', label: 'تعديل سياسات الأمان', desc: 'ضبط قفل PIN، قفل الأجهزة، مهل الجلسات، وسياسة المحاولات', kind: 'action', sensitive: true }
    ]
  },

  // ── 19. قاعدة البيانات والنسخ الاحتياطي ──
  {
    id: 'backups',
    label: 'قاعدة البيانات والنسخ الاحتياطي',
    icon: '☁️',
    tabId: 'settings',
    desc: 'النسخ الاحتياطية JSON والإرسال لتيليجرام والاستعادة',
    permissions: [
      { key: 'backups.view', label: 'مشاهدة سجل النسخ الاحتياطية', desc: 'استعراض النسخ المتاحة وحجمها وتاريخها', kind: 'section' },
      { key: 'backups.create', label: 'إنشاء وتحميل نسخة احتياطية', desc: 'إنشاء نسخة جديدة وتنزيل ملف JSON', kind: 'action' },
      { key: 'backups.send_telegram', label: 'إرسال نسخة احتياطية لتيليجرام', desc: 'رفع نسخة فورية إلى قناة الإدارة', kind: 'action' },
      { key: 'backups.restore', label: 'استعادة البيانات من نسخة', desc: 'استبدال البيانات الحالية من نسخة احتياطية (عملية حساسة)', kind: 'action', sensitive: true }
    ]
  },

  // ── 20. سجل العمليات والأخطاء ──
  {
    id: 'audit',
    label: 'سجل العمليات والأخطاء',
    icon: '📜',
    tabId: 'settings',
    desc: 'سجل التدقيق والرقابة وتعديلات الصلاحيات والأمان',
    permissions: [
      { key: 'audit.view', label: 'الوصول إلى سجلات النظام', desc: 'عرض والبحث في سجل التدقيق ومحاولات الدخول وتعديلات الصلاحيات', kind: 'section' }
    ]
  },

  // ── 21. العمليات الخطرة والعامة ──
  {
    id: 'data',
    label: 'العمليات المركزية ومنطقة الخطر',
    icon: '⚠️',
    tabId: 'settings',
    desc: 'عمليات إعادة التعيين والصلاحيات العامة للتوافق',
    permissions: [
      { key: 'data.view', label: 'مشاهدة البيانات التشغيلية العامة', desc: 'صلاحية توافق خلفي للقراءة العامة', kind: 'field' },
      { key: 'data.add', label: 'إضافة بيانات عامة', desc: 'صلاحية توافق خلفي للإضافة', kind: 'action' },
      { key: 'data.edit', label: 'تعديل بيانات عامة', desc: 'صلاحية توافق خلفي للتعديل', kind: 'action' },
      { key: 'data.delete', label: 'حذف بيانات عامة', desc: 'صلاحية توافق خلفي للحذف', kind: 'action', sensitive: true },
      { key: 'data.reset_sales', label: 'إعادة تعيين المبيعات (منطقة الخطر)', desc: 'حذف جميع الفواتير والسندات وتصفير الإحصائيات نهائياً', kind: 'action', sensitive: true }
    ]
  }
];

const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => p.key));
const ALL_PERMISSION_SET = new Set(ALL_PERMISSION_KEYS);

const SYSTEM_ROLES = {
  super_admin: {
    id: 'super_admin',
    name: 'مدير عام خارق (Super Admin)',
    shortName: 'Super Admin',
    description: 'تحكم كامل وغير مقيد في جميع أقسام ومعلومات وأزرار وإعدادات وأمان النظام.',
    rank: 100,
    isSystem: true,
    color: '#7c3aed',
    icon: '👑',
    permissions: [...ALL_PERMISSION_KEYS]
  },
  admin: {
    id: 'admin',
    name: 'مدير نظام (Admin)',
    shortName: 'Admin',
    description: 'صلاحيات إدارية شاملة على كل الأقسام والبيانات باستثناء إعادة تعيين المبيعات وحماية Super Admin.',
    rank: 80,
    isSystem: true,
    color: '#2563eb',
    icon: '🛡️',
    permissions: ALL_PERMISSION_KEYS.filter(k => k !== 'data.reset_sales')
  },
  manager: {
    id: 'manager',
    name: 'مشرف / مدير فرع (Manager)',
    shortName: 'Manager',
    description: 'متابعة تشغيلية شاملة للمبيعات والعملاء والمخزون والمتجر والكفالات دون حذف خطير أو تعديل أسرار النظام.',
    rank: 60,
    isSystem: true,
    color: '#059669',
    icon: '📊',
    permissions: [
      'home.view', 'home.kpi_sales', 'home.kpi_orders', 'home.kpi_debts', 'home.kpi_stock', 'home.quick_actions',
      'catalog.view', 'products.view_price', 'products.view_stock', 'products.create', 'products.edit', 'products.manage_barcodes', 'products.upload_images',
      'invoices.view', 'invoices.view_details', 'invoices.view_previous', 'invoices.create', 'invoices.edit', 'invoices.convert', 'invoices.print', 'invoices.export', 'invoices.resend_telegram',
      'receipts.view', 'receipts.view_details', 'receipts.create', 'receipts.edit', 'receipts.print', 'receipts.export', 'checks.view', 'checks.manage',
      'customers.view', 'customers.view_names', 'customers.view_phones', 'customers.view_addresses', 'customers.view_financial', 'customers.view_history', 'customers.create', 'customers.edit', 'customers.export', 'customers.print',
      'suppliers.view', 'suppliers.view_phones', 'suppliers.view_financial', 'suppliers.view_statement',
      'inventory.view', 'inventory.view_quantities', 'inventory.stocktake', 'inventory.view_movements', 'inventory.reports', 'inventory.print',
      'dashboard.view', 'profits.view_revenue', 'profits.view_charts', 'profits.print',
      'store.view', 'store.orders_view', 'store.orders_approve', 'store.orders_cancel', 'store.restock_view', 'store.restock_manage',
      'warranties.view', 'warranties.create', 'warranties.edit', 'warranties.print',
      'brands_audit.view',
      'settings.view', 'telegram.view', 'notifications.view', 'notifications.send', 'automation.view', 'integrations.view', 'integrations.sync_view', 'users.view', 'security.view', 'backups.view', 'audit.view',
      'data.view', 'data.add', 'data.edit'
    ]
  },
  employee: {
    id: 'employee',
    name: 'موظف (Employee)',
    shortName: 'Employee',
    description: 'وصول تشغيلي محدود لإصدار الفواتير والسندات والكتالوج دون رؤية التكاليف أو الأرباح أو الإعدادات.',
    rank: 40,
    isSystem: true,
    color: '#0284c7',
    icon: '👤',
    permissions: [
      'home.view', 'home.kpi_orders', 'home.kpi_stock', 'home.quick_actions',
      'catalog.view', 'products.view_price', 'products.view_stock',
      'invoices.view', 'invoices.view_details', 'invoices.create', 'invoices.print',
      'receipts.view', 'receipts.view_details', 'receipts.create', 'receipts.print',
      'customers.view', 'customers.view_names', 'customers.create',
      'warranties.view', 'warranties.create', 'warranties.print',
      'data.add', 'data.edit'
    ]
  },
  cashier: {
    id: 'cashier',
    name: 'كاشير / مبيعات (Cashier)',
    shortName: 'Cashier',
    description: 'إصدار الفواتير وسندات القبض ومتابعة الكتالوج والزبائن دون رؤية التكلفة أو الأرباح أو الإعدادات.',
    rank: 35,
    isSystem: true,
    color: '#0d9488',
    icon: '💼',
    permissions: [
      'home.view', 'home.kpi_sales', 'home.kpi_orders', 'home.quick_actions',
      'catalog.view', 'products.view_price', 'products.view_stock',
      'invoices.view', 'invoices.view_details', 'invoices.create', 'invoices.convert', 'invoices.print', 'invoices.export',
      'receipts.view', 'receipts.view_details', 'receipts.create', 'receipts.print', 'receipts.export', 'checks.view', 'checks.manage',
      'customers.view', 'customers.view_names', 'customers.view_phones', 'customers.view_financial', 'customers.view_history', 'customers.create', 'customers.print',
      'warranties.view', 'warranties.create', 'warranties.print',
      'store.view', 'store.orders_view', 'store.restock_view',
      'data.add', 'data.edit'
    ]
  },
  inventory: {
    id: 'inventory',
    name: 'أمين مستودع وجرد (Inventory)',
    shortName: 'Inventory',
    description: 'إدارة الجرد والمخزون والباركود وتعديل الكميات دون رؤية التكاليف أو الأرباح أو القيمة المالية للمخزون.',
    rank: 35,
    isSystem: true,
    color: '#d97706',
    icon: '📦',
    permissions: [
      'home.view', 'home.kpi_stock',
      'catalog.view', 'products.view_stock', 'products.manage_barcodes', 'products.upload_images',
      'inventory.view', 'inventory.view_quantities', 'inventory.stocktake', 'inventory.view_movements', 'inventory.reports', 'inventory.print',
      'store.restock_view', 'store.restock_manage',
      'data.add', 'data.edit'
    ]
  }
};

function sanitizePermissionList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const key = String(item || '').trim();
    if (key === '*') return [...ALL_PERMISSION_KEYS];
    if (ALL_PERMISSION_SET.has(key) && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function getAllRoles(customRoles = []) {
  const custom = Array.isArray(customRoles) ? customRoles : [];
  const formattedCustom = custom
    .filter(r => r && r.id && !SYSTEM_ROLES[r.id])
    .map(r => ({
      id: String(r.id).trim(),
      name: String(r.name || r.id).trim(),
      shortName: String(r.shortName || r.name || r.id).trim(),
      description: String(r.description || 'دور مخصص').trim(),
      rank: Math.min(70, Math.max(10, parseInt(r.rank) || 45)),
      isSystem: false,
      color: String(r.color || '#64748b'),
      icon: String(r.icon || '🏷️'),
      permissions: sanitizePermissionList(r.permissions),
      createdAt: r.createdAt || null,
      updatedAt: r.updatedAt || null
    }));
  return [...Object.values(SYSTEM_ROLES), ...formattedCustom];
}

function getRoleDefinition(roleId, customRoles = []) {
  const key = String(roleId || 'cashier').trim();
  if (SYSTEM_ROLES[key]) return SYSTEM_ROLES[key];
  const found = (Array.isArray(customRoles) ? customRoles : []).find(r => r && r.id === key);
  if (found) {
    return {
      ...found,
      isSystem: false,
      rank: Math.min(70, Math.max(10, parseInt(found.rank) || 45)),
      permissions: sanitizePermissionList(found.permissions)
    };
  }
  return SYSTEM_ROLES.cashier;
}

function getRoleRank(roleId, customRoles = []) {
  return getRoleDefinition(roleId, customRoles).rank || 0;
}

/**
 * تحديد ما إذا كان المستخدم يملك صلاحية Super Admin.
 */
function isSuperAdminUser(user, allUsers = []) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'admin') return false;
  const users = Array.isArray(allUsers) ? allUsers : [];
  if (users.length === 0) return false;
  const hasExplicitSuper = users.some(u => u && u.active !== false && u.role === 'super_admin');
  if (hasExplicitSuper) return false;
  const activeAdmins = users.filter(u => u && u.active !== false && u.role === 'admin');
  if (activeAdmins.length === 0) return false;
  return activeAdmins[0].id === user.id;
}

function isAdminTierRole(roleId) {
  return roleId === 'super_admin' || roleId === 'admin';
}

/**
 * حساب الصلاحيات الفعلية للمستخدم:
 * - Super Admin يحصل دائماً على كامل الصلاحيات (حتى الجديدة مستقبلاً)
 * - إذا كان useCustomPermissions مفعلاً -> تُستخدم القائمة الفردية بدقة (مع الرفض الافتراضي للباقي)
 * - وإلا تُستخدم صلاحيات الدور + (grant / deny) إن وُجدت
 */
function getUserEffectivePermissions(user, customRoles = [], allUsers = []) {
  if (!user) return [];
  if (user.role === 'super_admin' || isSuperAdminUser(user, allUsers)) {
    return [...ALL_PERMISSION_KEYS];
  }
  if (user.useCustomPermissions && Array.isArray(user.permissions)) {
    return sanitizePermissionList(user.permissions);
  }
  const roleDef = getRoleDefinition(user.role, customRoles);
  const base = new Set(roleDef.permissions || []);

  if (user.customPermissions && typeof user.customPermissions === 'object' && !Array.isArray(user.customPermissions)) {
    const grant = sanitizePermissionList(user.customPermissions.grant || []);
    const deny = new Set(sanitizePermissionList(user.customPermissions.deny || []));
    grant.forEach(p => base.add(p));
    deny.forEach(p => base.delete(p));
  }
  // احترام خيار hideCosts القديم تلقائياً إن لم تُمنح صلاحية صريحة بالتجاوز
  if (user.hideCosts === true && !isAdminTierRole(user.role) && !(user.customPermissions?.grant || []).includes('products.view_cost')) {
    base.delete('products.view_cost');
    base.delete('invoices.view_profit');
    base.delete('profits.view');
    base.delete('profits.view_net');
    base.delete('profits.view_costs');
    base.delete('inventory.view_value');
  }
  return Array.from(base);
}

function hasPermission(userPermissions, requiredPermission) {
  if (!requiredPermission) return true;
  if (!Array.isArray(userPermissions)) return false;
  if (userPermissions.includes('*')) return true;
  if (Array.isArray(requiredPermission)) {
    return requiredPermission.every(p => userPermissions.includes(p));
  }
  return userPermissions.includes(requiredPermission);
}

function hasAnyPermission(userPermissions, requiredPermissions = []) {
  if (!Array.isArray(requiredPermissions) || requiredPermissions.length === 0) return true;
  if (!Array.isArray(userPermissions)) return false;
  if (userPermissions.includes('*')) return true;
  return requiredPermissions.some(p => userPermissions.includes(p));
}

function isLegacyAdminCompatible(roleId, permissions = []) {
  if (isAdminTierRole(roleId)) return true;
  return hasAnyPermission(permissions, [
    'settings.view', 'users.view', 'security.view', 'audit.view', 'backups.view'
  ]);
}

/**
 * بناء معاينة منظمة لما يستطيع المستخدم مشاهدته وتنفيذه بناءً على قائمة صلاحياته
 */
function buildPermissionPreview(permissions = []) {
  const permSet = new Set(sanitizePermissionList(permissions));
  const groups = PERMISSION_GROUPS.map(g => {
    const allowed = [];
    const denied = [];
    const hiddenSensitive = [];
    for (const p of g.permissions) {
      if (permSet.has(p.key)) {
        allowed.push({ key: p.key, label: p.label, kind: p.kind || 'action' });
      } else {
        denied.push({ key: p.key, label: p.label, kind: p.kind || 'action', sensitive: Boolean(p.sensitive) });
        if (p.sensitive) hiddenSensitive.push(p.label);
      }
    }
    const sectionPerm = g.permissions.find(p => p.kind === 'section');
    const visible = sectionPerm ? permSet.has(sectionPerm.key) : allowed.length > 0;
    return {
      id: g.id,
      label: g.label,
      icon: g.icon,
      tabId: g.tabId || null,
      visible,
      allowedCount: allowed.length,
      totalCount: g.permissions.length,
      allowed,
      denied,
      hiddenSensitive
    };
  });

  const visibleTabs = Array.from(new Set(
    groups.filter(g => g.visible && g.tabId).map(g => g.tabId)
  ));
  const allHiddenSensitive = groups.flatMap(g => g.hiddenSensitive);

  return {
    totalPermissions: ALL_PERMISSION_KEYS.length,
    grantedCount: permSet.size,
    deniedCount: ALL_PERMISSION_KEYS.length - permSet.size,
    visibleTabs,
    hiddenSensitiveCount: allHiddenSensitive.length,
    hiddenSensitive: allHiddenSensitive,
    groups
  };
}

/**
 * التحقق من منع تصعيد الصلاحيات عند إنشاء أو تعديل مستخدم.
 */
function validatePrivilegeBoundaries({
  actor,
  actorPermissions,
  actorIsSuperAdmin,
  targetExisting,
  desiredRole,
  desiredPermissions,
  customRoles = []
}) {
  if (actorIsSuperAdmin) return { ok: true };

  if (targetExisting && targetExisting.role === 'super_admin') {
    return { ok: false, status: 403, error: 'محمي: لا يمكن تعديل أو حذف حساب Super Admin إلا من صاحب الحساب نفسه.' };
  }
  if (desiredRole === 'super_admin') {
    return { ok: false, status: 403, error: 'غير مصرح: فقط Super Admin يمكنه تعيين دور Super Admin.' };
  }

  const actorRank = getRoleRank(actor?.role, customRoles);
  const desiredRank = getRoleRank(desiredRole, customRoles);
  if (desiredRank > actorRank) {
    return { ok: false, status: 403, error: 'غير مصرح: لا يمكنك منح دور أعلى من مستواك الحالي.' };
  }
  if (targetExisting && getRoleRank(targetExisting.role, customRoles) > actorRank) {
    return { ok: false, status: 403, error: 'غير مصرح: لا يمكنك تعديل حساب أعلى من مستواك.' };
  }

  const actorPermSet = new Set(Array.isArray(actorPermissions) ? actorPermissions : []);
  if (Array.isArray(desiredPermissions)) {
    const unauthorized = desiredPermissions.filter(p => ALL_PERMISSION_SET.has(p) && !actorPermSet.has(p));
    if (unauthorized.length > 0) {
      return {
        ok: false,
        status: 403,
        error: `غير مصرح: لا يمكنك منح صلاحيات لا تملكها (${unauthorized.slice(0, 3).join(', ')}).`
      };
    }
  }

  return { ok: true };
}

module.exports = {
  PERMISSION_GROUPS,
  ALL_PERMISSION_KEYS,
  SYSTEM_ROLES,
  sanitizePermissionList,
  getAllRoles,
  getRoleDefinition,
  getRoleRank,
  isSuperAdminUser,
  isAdminTierRole,
  getUserEffectivePermissions,
  hasPermission,
  hasAnyPermission,
  isLegacyAdminCompatible,
  buildPermissionPreview,
  validatePrivilegeBoundaries
};
