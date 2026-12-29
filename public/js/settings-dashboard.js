/* =====================================================================
   Abu Ramez Admin — Redesigned Settings Dashboard Module
   Handles 10-section RTL navigation, dirty tracking, RBAC users/roles,
   2FA TOTP, Telegram OTP, active sessions, diagnostics, and modals.
   Strictly preserves all existing backend API contracts & DB keys.
   ===================================================================== */
(function () {
  'use strict';

  const sdState = {
    activeSection: 'general',
    activeSubTabs: {
      users: 'users-list',
      security: 'devices-sessions'
    },
    dirtyGroups: new Set(),
    users: [],
    roles: [],
    permissionGroups: [],
    allPermissions: [],
    policy: {},
    systemInfo: null,
    sessions: [],
    twoFA: null,
    otpTokens: [],
    loaded: {},
    initialized: false
  };

  const SECTION_DIRTY_GROUP = {
    general: 'general',
    telegram: 'telegram',
    notifications: 'notifications',
    automation: 'automation',
    integrations: 'integrations',
    security: 'policies'
  };

  const SECTION_LABELS = {
    general: 'الإعدادات العامة',
    telegram: 'Telegram Bot',
    notifications: 'الإشعارات والرسائل',
    automation: 'الأتمتة والمهام',
    integrations: 'التكاملات الخارجية',
    users: 'المستخدمون والصلاحيات',
    security: 'مركز الأمان',
    backups: 'النسخ الاحتياطي',
    advanced: 'إعدادات متقدمة',
    audit: 'سجل العمليات'
  };

  // ── Utilities ──
  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('ar-EG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
    } catch (_) {
      return String(iso);
    }
  }

  function fmtDuration(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d} يوم و ${h} ساعة`;
    if (h > 0) return `${h} ساعة و ${m} دقيقة`;
    return `${Math.max(1, m)} دقيقة`;
  }

  function formatArabicError(err, fallback = 'تعذر تنفيذ العملية حالياً، يرجى المحاولة مجدداً.') {
    const raw = typeof err === 'string' ? err : (err && err.message ? err.message : '');
    if (!raw) return fallback;
    if (/Failed to fetch|NetworkError|fetch failed/i.test(raw)) {
      return 'تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت وحاول مرة أخرى.';
    }
    if (/Unexpected token|JSON/i.test(raw)) {
      return 'استجاب الخادم ببيانات غير متوقعة. أعد تحميل الصفحة وحاول مجدداً.';
    }
    if (/403|Forbidden/i.test(raw) && !/[\u0600-\u06FF]/.test(raw)) {
      return 'ليس لديك الصلاحية الكافية لتنفيذ هذا الإجراء.';
    }
    return raw;
  }

  async function apiJson(url, opts = {}) {
    const fetchOpts = { cache: 'no-store', ...opts };
    if (fetchOpts.body && typeof fetchOpts.body === 'object' && !(fetchOpts.body instanceof FormData)) {
      fetchOpts.headers = { 'Content-Type': 'application/json', ...(fetchOpts.headers || {}) };
      fetchOpts.body = JSON.stringify(fetchOpts.body);
    }
    const res = await fetch(url, fetchOpts);
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok || (data && data.success === false)) {
      const msg = (data && data.error) || (res.status === 403 ? 'ليس لديك الصلاحية الكافية لهذا الإجراء.' : `فشل الطلب (${res.status})`);
      const err = new Error(msg);
      err.status = res.status;
      err.code = data && data.code;
      err.data = data;
      throw err;
    }
    return data || { success: true };
  }

  async function withLoading(btn, loadingLabel, fn) {
    if (btn && btn.dataset.sdBusy === '1') return;
    const origHtml = btn ? btn.innerHTML : '';
    const origDisabled = btn ? btn.disabled : false;
    if (btn) {
      btn.dataset.sdBusy = '1';
      btn.disabled = true;
      btn.classList.add('sd-btn-loading');
      if (loadingLabel) btn.innerHTML = `<span>⏳</span><span>${esc(loadingLabel)}</span>`;
    }
    try {
      return await fn();
    } finally {
      if (btn) {
        delete btn.dataset.sdBusy;
        btn.disabled = origDisabled;
        btn.classList.remove('sd-btn-loading');
        btn.innerHTML = origHtml;
      }
    }
  }

  function hasPerm(perm) {
    const u = window.currentUser;
    if (!u) return false;
    if (u.isSuperAdmin || u.role === 'super_admin') return true;
    if (Array.isArray(u.permissions)) {
      return u.permissions.includes('*') || u.permissions.includes(perm);
    }
    return u.role === 'admin' || u.role === 'super_admin';
  }

  function hasAnyPerm(perms) {
    return perms.some(p => hasPerm(p));
  }

  function isAdminTier(role) {
    return role === 'super_admin' || role === 'admin';
  }

  function copyText(text, successMsg = 'تم النسخ بنجاح') {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(successMsg, 'success')).catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(successMsg, 'success');
    } catch (_) {
      toast('تعذر النسخ التلقائي، يرجى النسخ يدوياً', 'warning');
    }
  }

  // ── Modal System ──
  function getModalRoot() {
    let root = document.getElementById('sdModalRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'sdModalRoot';
      document.body.appendChild(root);
    }
    return root;
  }

  function openModal({ title, bodyHtml, footHtml = '', large = false, closeOnBackdrop = true }) {
    const root = getModalRoot();
    root.innerHTML = `
      <div class="sd-modal-backdrop" id="sdActiveModalBackdrop">
        <div class="sd-modal-dialog ${large ? 'is-lg' : ''}" role="dialog" aria-modal="true">
          <div class="sd-modal-head">
            <h3>${title}</h3>
            <button type="button" class="sd-modal-close" aria-label="إغلاق" onclick="SettingsDashboard.closeModal()">✕</button>
          </div>
          <div class="sd-modal-body">${bodyHtml}</div>
          ${footHtml ? `<div class="sd-modal-foot">${footHtml}</div>` : ''}
        </div>
      </div>
    `;
    const backdrop = document.getElementById('sdActiveModalBackdrop');
    if (backdrop && closeOnBackdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal();
      });
    }
  }

  function closeModal() {
    const root = document.getElementById('sdModalRoot');
    if (root) root.innerHTML = '';
  }

  function confirmModal({ title, message, confirmText = 'تأكيد', cancelText = 'إلغاء', isDanger = false, onConfirm }) {
    openModal({
      title: esc(title),
      bodyHtml: `<div style="font-size:0.9rem; line-height:1.7; color:var(--adm-text-secondary, #334155);">${message}</div>`,
      footHtml: `
        <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">${esc(cancelText)}</button>
        <button type="button" class="btn ${isDanger ? 'btn-danger' : 'btn-primary'}" id="sdConfirmModalOkBtn">${esc(confirmText)}</button>
      `
    });
    const okBtn = document.getElementById('sdConfirmModalOkBtn');
    if (okBtn) {
      okBtn.addEventListener('click', async () => {
        await withLoading(okBtn, 'جاري التنفيذ...', async () => {
          await onConfirm();
        });
      });
    }
  }

  // ── Dirty Tracking ──
  function setDirty(group, dirty) {
    if (!group) return;
    if (dirty) sdState.dirtyGroups.add(group);
    else sdState.dirtyGroups.delete(group);
    updateDirtyUI();
  }

  function clearAllDirty() {
    sdState.dirtyGroups.clear();
    updateDirtyUI();
  }

  function updateDirtyUI() {
    const hasAny = sdState.dirtyGroups.size > 0;
    const headerPill = document.getElementById('sdDirtyHeaderPill');
    if (headerPill) headerPill.style.display = hasAny ? 'inline-flex' : 'none';

    document.querySelectorAll('#tab-settings .sd-nav-item').forEach(btn => {
      const sec = btn.getAttribute('data-sd-section');
      const grp = SECTION_DIRTY_GROUP[sec];
      btn.classList.toggle('is-dirty', Boolean(grp && sdState.dirtyGroups.has(grp)));
    });

    const activeGrp = SECTION_DIRTY_GROUP[sdState.activeSection];
    const bar = document.getElementById('sdDirtyBar');
    const txt = document.getElementById('sdDirtyText');
    if (bar) {
      const showBar = hasAny;
      bar.classList.toggle('is-visible', showBar);
      if (txt && showBar) {
        if (activeGrp && sdState.dirtyGroups.has(activeGrp)) {
          txt.textContent = `لديك تعديلات غير محفوظة في قسم "${SECTION_LABELS[sdState.activeSection] || activeGrp}".`;
        } else {
          const names = Array.from(sdState.dirtyGroups).map(g => {
            const sec = Object.keys(SECTION_DIRTY_GROUP).find(k => SECTION_DIRTY_GROUP[k] === g);
            return SECTION_LABELS[sec] || g;
          });
          txt.textContent = `لديك تعديلات غير محفوظة في: ${names.join('، ')}.`;
        }
      }
    }
  }

  function discardDirtyChanges() {
    clearAllDirty();
    if (typeof window.applySettingsToUI === 'function') window.applySettingsToUI();
    if (typeof window.loadSecuritySettingsTab === 'function') window.loadSecuritySettingsTab();
    toast('تم تجاهل التغييرات واسترجاع آخر قيم محفوظة', 'info');
  }

  function saveActiveSection() {
    const activeGrp = SECTION_DIRTY_GROUP[sdState.activeSection];
    const targetGrp = (activeGrp && sdState.dirtyGroups.has(activeGrp))
      ? activeGrp
      : Array.from(sdState.dirtyGroups)[0];
    if (targetGrp === 'general') return saveGeneralSettings(document.getElementById('btnSaveGeneralSettings'));
    if (targetGrp === 'telegram') return saveTelegramSettings(document.getElementById('btnSaveTelegramSettings'));
    if (targetGrp === 'notifications') return saveNotificationSettings(document.getElementById('btnSaveNotifications'));
    if (targetGrp === 'automation') return saveAutomationSettings(document.getElementById('btnSaveAutomation'));
    if (targetGrp === 'integrations') return saveIntegrationSettings(document.getElementById('btnSaveIntegrations'));
    if (targetGrp === 'policies') return saveSecurityPolicies(document.getElementById('btnSaveSecurityPolicies'));
  }

  function requestLockSettings() {
    if (sdState.dirtyGroups.size > 0) {
      confirmModal({
        title: 'تغييرات غير محفوظة',
        message: 'لديك تعديلات لم يتم حفظها بعد. هل تريد تجاهلها وقفل الإعدادات الآن؟',
        confirmText: 'تجاهل وقفل الإعدادات',
        cancelText: 'العودة للحفظ',
        isDanger: true,
        onConfirm: () => {
          closeModal();
          clearAllDirty();
          if (typeof window.lockSettings === 'function') window.lockSettings();
        }
      });
      return;
    }
    if (typeof window.lockSettings === 'function') window.lockSettings();
  }

  // ── Header Meta & Field Sync ──
  function updateSettingsMetaUI(settings = {}) {
    const textEl = document.getElementById('sdLastUpdatedText');
    if (textEl) {
      if (settings.settingsUpdatedAt) {
        const by = settings.settingsUpdatedBy ? ` • ${settings.settingsUpdatedBy}` : '';
        textEl.textContent = `آخر تحديث: ${fmtDate(settings.settingsUpdatedAt)}${by}`;
      } else {
        textEl.textContent = 'آخر تحديث: لم يُسجّل بعد';
      }
    }

    const isTgOk = Boolean((settings.telegramBotToken && settings.telegramChatId) || settings.telegramConfigured);
    const tgNavBadge = document.getElementById('sdNavBadgeTelegram');
    if (tgNavBadge) {
      tgNavBadge.textContent = isTgOk ? 'متصل' : 'غير مهيأ';
      tgNavBadge.className = `sd-nav-badge ${isTgOk ? 'is-ok' : 'is-warn'}`;
    }
    const tgBadge = document.getElementById('sdTelegramStatusBadge');
    if (tgBadge) {
      tgBadge.textContent = isTgOk ? '🟢 البوت متصل ومهيأ' : '⚠️ يحتاج إعداد';
      tgBadge.className = `sd-badge ${isTgOk ? 'is-success' : 'is-warning'}`;
    }
    const notifBadge = document.getElementById('sdNotifChannelBadge');
    if (notifBadge) {
      notifBadge.textContent = isTgOk ? 'قناة Telegram متصلة ✅' : 'قناة Telegram غير مهيأة ⚠️';
      notifBadge.className = `sd-badge ${isTgOk ? 'is-success' : 'is-warning'}`;
    }
    const tgHint = document.getElementById('sdTelegramTokenHint');
    if (tgHint) {
      if (settings.telegramBotTokenMasked && !settings.telegramBotToken) {
        tgHint.innerHTML = `🔒 الرمز محفوظ بأمان: <code dir="ltr">${esc(settings.telegramBotTokenMasked)}</code> — اترك الحقل فارغاً للإبقاء عليه.`;
      } else if (settings.telegramConfigured) {
        tgHint.innerHTML = '✅ الرمز محفوظ في النظام. يتم الحصول عليه من بوت <strong>@BotFather</strong>.';
      } else {
        tgHint.innerHTML = 'يتم الحصول عليه من بوت <strong>@BotFather</strong> على تيليجرام.';
      }
    }

    // Sync new settings checkboxes without marking dirty
    const setCb = (id, val) => { const el = document.getElementById(id); if (el) el.checked = Boolean(val); };
    if (settings.notifyOnNewOrder !== undefined) setCb('chkNotifyOnNewOrder', settings.notifyOnNewOrder !== false);
    if (settings.notifyOnLowStock !== undefined) setCb('chkNotifyOnLowStock', settings.notifyOnLowStock !== false);
    if (settings.autoBackupEnabled !== undefined) setCb('chkAutoBackupEnabled', settings.autoBackupEnabled !== false);
    if (settings.autoBackupSendTelegram !== undefined) setCb('chkAutoBackupSendTelegram', settings.autoBackupSendTelegram !== false);

    updateLogoPreview(settings.companyLogo);
    updateBackupBanner(settings);
  }

  function updateBackupBanner(settings = {}) {
    const banner = document.getElementById('sdBackupStatusBanner');
    const txt = document.getElementById('sdBackupStatusText');
    if (!banner || !txt) return;
    const enabled = settings.autoBackupEnabled !== false;
    const sendTg = settings.autoBackupSendTelegram !== false;
    if (!enabled) {
      banner.className = 'sd-alert is-warning';
      txt.textContent = 'النسخ الاحتياطي التلقائي معطّل حالياً. يمكنك تفعيله من قسم الأتمتة والمهام أو أخذ نسخة يدوياً أدناه.';
    } else if (sendTg) {
      banner.className = 'sd-alert is-success';
      txt.textContent = 'مفعّلة — يأخذ النظام نسخة كاملة كل 24 ساعة ويرسلها تلقائياً إلى Telegram.';
    } else {
      banner.className = 'sd-alert is-info';
      txt.textContent = 'مفعّلة محلياً كل 24 ساعة (إرسال النسخة التلقائية إلى Telegram معطّل حالياً).';
    }
  }

  function updateLogoPreview(urlOverride) {
    const wrap = document.getElementById('sdCompanyLogoPreview');
    const input = document.getElementById('cfgCompanyLogo');
    if (!wrap) return;
    const url = (urlOverride != null ? String(urlOverride) : (input ? input.value : '')).trim() || '/images/company-logo.png?v=2';
    wrap.innerHTML = `<img src="${esc(url)}" alt="شعار الشركة" onerror="this.src='/images/company-logo.png?v=2';">`;
  }

  function toggleSecretInput(inputId, btn) {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    const isPass = inp.type === 'password';
    inp.type = isPass ? 'text' : 'password';
    if (btn) btn.textContent = isPass ? '🙈' : '👁️';
  }

  const SECTION_PERMS = {
    general: ['settings.view', 'settings.edit'],
    telegram: ['telegram.view', 'telegram.edit', 'telegram.test', 'telegram.webhook'],
    notifications: ['notifications.view', 'notifications.edit', 'notifications.send'],
    automation: ['automation.view', 'automation.edit'],
    integrations: ['integrations.view', 'integrations.edit', 'integrations.sync_view'],
    users: ['users.view', 'users.create', 'users.edit', 'users.manage_roles'],
    security: ['security.view', 'security.manage_devices', 'security.manage_sessions', 'security.manage_2fa', 'security.manage_telegram_otp', 'security.manage_policies'],
    backups: ['backups.view', 'backups.create', 'backups.send_telegram', 'backups.restore'],
    advanced: ['settings.system_admin', 'settings.view', 'data.reset_sales'],
    audit: ['audit.view']
  };

  function getFirstAllowedSection() {
    for (const sec of Object.keys(SECTION_PERMS)) {
      if (hasAnyPerm(SECTION_PERMS[sec]) && document.getElementById(`sd-section-${sec}`)) return sec;
    }
    return null;
  }

  // ── Navigation ──
  function switchSection(sectionId, savePref = true) {
    const reqs = SECTION_PERMS[sectionId];
    if (window.currentUser && reqs && !hasAnyPerm(reqs)) {
      const fallback = getFirstAllowedSection();
      if (fallback && fallback !== sectionId) {
        sectionId = fallback;
      } else {
        toast('ليس لديك صلاحية للوصول إلى هذا القسم 🔒', 'warning');
        return;
      }
    }
    const panel = document.getElementById(`sd-section-${sectionId}`);
    if (!panel) return;
    sdState.activeSection = sectionId;

    document.querySelectorAll('#tab-settings .sd-nav-item').forEach(btn => {
      btn.classList.toggle('is-active', btn.getAttribute('data-sd-section') === sectionId);
    });
    document.querySelectorAll('#tab-settings .sd-section').forEach(sec => {
      sec.classList.toggle('is-active', sec.id === `sd-section-${sectionId}`);
    });

    if (savePref) {
      try { sessionStorage.setItem('sd_last_section', sectionId); } catch (_) {}
    }

    updateDirtyUI();
    ensureSectionDataLoaded(sectionId);
  }

  function switchSubTab(group, subtab) {
    sdState.activeSubTabs[group] = subtab;
    document.querySelectorAll(`[data-sd-subtab-group="${group}"]`).forEach(btn => {
      btn.classList.toggle('is-active', btn.getAttribute('data-sd-subtab') === subtab);
    });
    document.querySelectorAll(`[data-sd-subpanel-group="${group}"]`).forEach(panel => {
      panel.classList.toggle('is-active', panel.getAttribute('data-sd-subpanel') === subtab);
    });

    if (group === 'users') {
      if (!sdState.loaded.users) loadUsersAndRoles(false);
    } else if (group === 'security') {
      if (subtab === 'devices-sessions') {
        if (typeof window.loadTrustedDevices === 'function') window.loadTrustedDevices(false);
        loadSessions(false);
      } else if (subtab === 'two-factor') {
        load2FAStatus(false);
      } else if (subtab === 'telegram-otp') {
        if (!sdState.loaded.users) loadUsersAndRoles(false);
        else renderTelegramOtpUsersTable();
        loadTelegramOtpTokens(false);
      } else if (subtab === 'policies') {
        if (!sdState.loaded.users && typeof window.loadSecuritySettingsTab === 'function') window.loadSecuritySettingsTab();
        loadSecurityMiniLogs();
      }
    }
  }

  function ensureSectionDataLoaded(sectionId) {
    if (sectionId === 'automation' || sectionId === 'integrations' || sectionId === 'backups' || sectionId === 'advanced') {
      loadSystemInfo(false);
    }
    if (sectionId === 'integrations') {
      if (typeof window.loadSyncMonitor === 'function') window.loadSyncMonitor(false);
    }
    if (sectionId === 'users') {
      loadUsersAndRoles(false);
    }
    if (sectionId === 'security') {
      switchSubTab('security', sdState.activeSubTabs.security || 'devices-sessions');
    }
    if (sectionId === 'backups') {
      if (typeof window.loadBackupsList === 'function') window.loadBackupsList();
    }
    if (sectionId === 'audit') {
      if (typeof window.loadAuditLogs === 'function') window.loadAuditLogs(false);
    }
  }

  function applyRBACNavHints() {
    document.querySelectorAll('#tab-settings .sd-nav-item').forEach(btn => {
      const sec = btn.getAttribute('data-sd-section');
      const reqs = SECTION_PERMS[sec];
      if (!reqs) return;
      const allowed = hasAnyPerm(reqs);
      btn.classList.toggle('is-restricted', !allowed);
    });
  }

  function bindDirtyListeners() {
    const root = document.getElementById('tab-settings');
    if (!root || root.dataset.sdListeners === '1') return;
    root.dataset.sdListeners = '1';
    const handler = (e) => {
      const target = e.target;
      if (!target || !target.dataset || !target.dataset.sdDirtyGroup) return;
      setDirty(target.dataset.sdDirtyGroup, true);
    };
    root.addEventListener('input', handler);
    root.addEventListener('change', handler);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.getElementById('sdActiveModalBackdrop')) {
        closeModal();
      }
    });
  }

  function onSettingsOpened() {
    bindDirtyListeners();
    applyRBACNavHints();
    if (!sdState.initialized) {
      sdState.initialized = true;
      let initial = getFirstAllowedSection() || 'general';
      try {
        const saved = sessionStorage.getItem('sd_last_section');
        if (saved && document.getElementById(`sd-section-${saved}`) && hasAnyPerm(SECTION_PERMS[saved] || [])) {
          initial = saved;
        }
      } catch (_) {}
      sdState.activeSection = initial;
    }
    if (typeof window.state !== 'undefined' && window.state.settings) {
      updateSettingsMetaUI(window.state.settings);
    }
    switchSection(sdState.activeSection, false);
    // Warm up key badges quietly based on permissions
    if (!sdState.loaded.users && hasAnyPerm(SECTION_PERMS.users)) loadUsersAndRoles(false).catch(() => {});
    if (hasAnyPerm(['security.view', 'security.manage_devices']) && typeof window.loadTrustedDevices === 'function') window.loadTrustedDevices(false);
    if (hasAnyPerm(SECTION_PERMS.backups) && typeof window.loadBackupsList === 'function') window.loadBackupsList();
  }

  // ── Partial Settings Savers (preserves /api/settings contract) ──
  async function saveSettingsPatch(payload, dirtyGroup, btn, successMsg, afterFn) {
    return withLoading(btn, 'جاري الحفظ...', async () => {
      try {
        const data = await apiJson('/api/settings', { method: 'POST', body: payload });
        if (data.settings && typeof window.state !== 'undefined') {
          window.state.settings = data.settings;
        }
        setDirty(dirtyGroup, false);
        if (typeof window.applySettingsToUI === 'function') window.applySettingsToUI();
        if (data.settings) updateSettingsMetaUI(data.settings);
        if (typeof afterFn === 'function') afterFn(data.settings);
        toast(successMsg, 'success');
      } catch (err) {
        toast(formatArabicError(err, 'تعذر حفظ الإعدادات'), 'error');
      }
    });
  }

  function saveGeneralSettings(btn) {
    const payload = {
      companyName: document.getElementById('cfgCompanyName')?.value?.trim() || '',
      companyPhone: document.getElementById('cfgCompanyPhone')?.value?.trim() || '',
      companyAddress: document.getElementById('cfgCompanyAddress')?.value?.trim() || '',
      currency: document.getElementById('cfgCurrency')?.value || 'شيكل',
      invoiceFooterText: document.getElementById('cfgInvoiceFooter')?.value?.trim() || '',
      companyLogo: document.getElementById('cfgCompanyLogo')?.value?.trim() || ''
    };
    return saveSettingsPatch(payload, 'general', btn, 'تم حفظ الإعدادات العامة بنجاح ✅', () => {
      if (typeof window.renderCatalog === 'function') window.renderCatalog();
      if (typeof window.updateInvoiceSummary === 'function') window.updateInvoiceSummary();
    });
  }

  function saveTelegramSettings(btn) {
    const token = document.getElementById('cfgTelegramBotToken')?.value?.trim() || '';
    const chatId = document.getElementById('cfgTelegramChatId')?.value?.trim() || '';
    const allowedIds = document.getElementById('secTelegramAllowedUserIds')?.value?.trim() || '';
    const payload = {
      telegramAllowedUserIds: allowedIds
    };
    // Avoid clearing persisted credentials with empty values
    if (token) payload.telegramBotToken = token;
    if (chatId) payload.telegramChatId = chatId;
    return saveSettingsPatch(payload, 'telegram', btn, 'تم حفظ إعدادات Telegram بنجاح ✅', () => {
      sdState.loaded.systemInfo = false;
      loadSystemInfo(true).catch(() => {});
    });
  }

  async function testTelegram(btn) {
    const token = document.getElementById('cfgTelegramBotToken')?.value?.trim() || '';
    const chatId = document.getElementById('cfgTelegramChatId')?.value?.trim() || '';
    const companyName = document.getElementById('cfgCompanyName')?.value?.trim() || '';
    const configured = Boolean(window.state && window.state.settings && window.state.settings.telegramConfigured);
    if ((!token || !chatId) && !configured) {
      toast('يرجى إدخال رمز البوت (Token) ومعرّف المحادثة (Chat ID) أولاً', 'warning');
      return;
    }
    await withLoading(btn, 'جاري الفحص...', async () => {
      try {
        await apiJson('/api/telegram/test', {
          method: 'POST',
          body: { telegramBotToken: token, telegramChatId: chatId, companyName }
        });
        toast('🎉 نجح الاتصال! تم إرسال رسالة تجريبية إلى Telegram بنجاح.', 'success');
        if (token || chatId) {
          await saveTelegramSettings(null);
        }
      } catch (err) {
        toast(`فشل الاتصال بـ Telegram: ${formatArabicError(err)}`, 'error');
      }
    });
  }

  async function setupWebhook(btn) {
    await withLoading(btn, 'جاري التفعيل...', async () => {
      try {
        const data = await apiJson('/api/admin/telegram/setup-webhook', { method: 'POST', body: {} });
        toast(data.message || 'تم تفعيل أزرار Telegram Webhook بنجاح ✅', 'success');
        if (typeof window.loadTrustedDevices === 'function') window.loadTrustedDevices(true);
        loadSystemInfo(true).catch(() => {});
      } catch (err) {
        toast(formatArabicError(err, 'تعذر تفعيل Webhook'), 'error');
      }
    });
  }

  function saveNotificationSettings(btn) {
    const payload = {
      notifyOnNewOrder: Boolean(document.getElementById('chkNotifyOnNewOrder')?.checked),
      notifyOnLowStock: Boolean(document.getElementById('chkNotifyOnLowStock')?.checked)
    };
    return saveSettingsPatch(payload, 'notifications', btn, 'تم حفظ تفضيلات الإشعارات بنجاح ✅');
  }

  async function dispatchReport(btn, url, loadingText) {
    const box = document.getElementById('sdNotifDispatchResult');
    await withLoading(btn, loadingText, async () => {
      try {
        const data = await apiJson(url, { method: 'POST', body: {} });
        const msg = data.message || 'تم إرسال التقرير إلى Telegram بنجاح.';
        toast(msg, 'success');
        if (box) {
          box.style.display = 'flex';
          box.className = 'sd-alert is-success';
          box.innerHTML = `<span>✅</span><div>${esc(msg)}</div>`;
        }
      } catch (err) {
        const msg = formatArabicError(err, 'تعذر إرسال التقرير');
        toast(msg, 'error');
        if (box) {
          box.style.display = 'flex';
          box.className = 'sd-alert is-danger';
          box.innerHTML = `<span>❌</span><div>${esc(msg)}</div>`;
        }
      }
    });
  }

  function sendDailySummaryTelegram(btn) {
    return dispatchReport(btn, '/api/admin/reports/send-daily-summary-telegram', 'جاري الإرسال...');
  }

  function sendChecksDueTelegram(btn) {
    return dispatchReport(btn, '/api/admin/reports/send-checks-due-telegram', 'جاري الإرسال...');
  }

  function saveAutomationSettings(btn) {
    const payload = {
      autoBackupEnabled: Boolean(document.getElementById('chkAutoBackupEnabled')?.checked),
      autoBackupSendTelegram: Boolean(document.getElementById('chkAutoBackupSendTelegram')?.checked)
    };
    return saveSettingsPatch(payload, 'automation', btn, 'تم حفظ إعدادات الأتمتة بنجاح ✅', () => {
      loadSystemInfo(true).catch(() => {});
    });
  }

  function saveIntegrationSettings(btn) {
    const payload = {
      previewBaseUrl: document.getElementById('cfgPreviewBaseUrl')?.value?.trim() || ''
    };
    return saveSettingsPatch(payload, 'integrations', btn, 'تم حفظ رابط خدمة المعاينة بنجاح ✅', () => {
      renderExternalServicesGrid();
    });
  }

  function refreshIntegrations() {
    loadSystemInfo(true);
    if (typeof window.loadSyncMonitor === 'function') window.loadSyncMonitor(true);
  }

  // ── System Info / Automation / Integrations / Diagnostics ──
  async function loadSystemInfo(force = false) {
    if (!force && sdState.loaded.systemInfo && sdState.systemInfo) {
      renderSystemInfoViews(sdState.systemInfo);
      return;
    }
    try {
      const data = await apiJson(`/api/admin/system-info${force ? '?force=1' : ''}`);
      sdState.systemInfo = data.system || {};
      sdState.loaded.systemInfo = true;
      renderSystemInfoViews(sdState.systemInfo);
    } catch (err) {
      const msg = esc(formatArabicError(err, 'تعذر قراءة معلومات النظام'));
      ['sdAutomationJobsGrid', 'sdExternalServicesGrid', 'sdSystemDiagnosticsGrid'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = `<div class="sd-alert is-warning" style="grid-column:1/-1;"><span>⚠️</span><div>${msg}</div></div>`;
      });
    }
  }

  function renderSystemInfoViews(sys) {
    // 1) Automation Jobs Grid
    const jobsEl = document.getElementById('sdAutomationJobsGrid');
    if (jobsEl) {
      const auto = sys.automation || {};
      jobsEl.innerHTML = `
        <div class="sd-service-item">
          <div class="sd-service-head">
            <span class="sd-service-name">☁️ النسخ الاحتياطي اليومي</span>
            <span class="sd-badge ${auto.autoBackupEnabled ? 'is-success' : 'is-warning'}">${auto.autoBackupEnabled ? 'مفعّل' : 'متوقف'}</span>
          </div>
          <p class="sd-service-desc">الدورية: كل 24 ساعة<br>إرسال لـ Telegram: <strong>${auto.autoBackupSendTelegram ? 'نعم' : 'لا'}</strong></p>
        </div>
        <div class="sd-service-item">
          <div class="sd-service-head">
            <span class="sd-service-name">🔄 مزامنة السحابة (Supabase)</span>
            <span class="sd-badge is-info">نشطة</span>
          </div>
          <p class="sd-service-desc">الدورية: كل <strong>${esc(auto.cloudRefreshIntervalMinutes || 3)} دقائق</strong><br>تحديث البيانات تلقائياً في الخلفية.</p>
        </div>
        <div class="sd-service-item">
          <div class="sd-service-head">
            <span class="sd-service-name">💓 فحص جاهزية قاعدة البيانات</span>
            <span class="sd-badge ${sys.isWriteReady ? 'is-success' : 'is-danger'}">${sys.isWriteReady ? 'جاهز' : 'قراءة فقط'}</span>
          </div>
          <p class="sd-service-desc">الدورية: كل <strong>${esc(auto.healthCheckIntervalSeconds || 30)} ثانية</strong><br>آخر فحص: ${esc(fmtDate(sys.lastCheckedAt))}</p>
        </div>
      `;
    }

    // 2) External Services Grid
    renderExternalServicesGrid(sys);

    // 3) DB Readiness inside Backups section
    const dbGrid = document.getElementById('sdDbReadinessGrid');
    if (dbGrid) {
      const modeText = sys.mode === 'normal' ? 'تشغيل طبيعي (قراءة وكتابة)' : (sys.mode || 'غير معروف');
      dbGrid.innerHTML = `
        <div class="sd-kv"><div class="sd-kv-label">حالة قاعدة البيانات</div><div class="sd-kv-val">${sys.isWriteReady ? '🟢 متصلة وجاهزة للكتابة' : '🟡 وضع قراءة فقط'}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">وضع النظام</div><div class="sd-kv-val">${esc(modeText)}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">آخر فحص اتصال</div><div class="sd-kv-val">${esc(fmtDate(sys.lastCheckedAt))}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">حالة إرسال Telegram</div><div class="sd-kv-val">${sys.telegramConfigured ? '🟢 مهيأ' : '⚠️ غير مهيأ'}</div></div>
      `;
    }

    // 4) Advanced Diagnostics Grid
    const diagEl = document.getElementById('sdSystemDiagnosticsGrid');
    if (diagEl) {
      diagEl.innerHTML = `
        <div class="sd-kv"><div class="sd-kv-label">إصدار Node.js</div><div class="sd-kv-val" dir="ltr">${esc(sys.nodeVersion || '—')}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">مدة تشغيل الخادم</div><div class="sd-kv-val">${esc(fmtDuration(sys.uptimeSeconds))}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">بيئة التشغيل</div><div class="sd-kv-val" dir="ltr">${esc(sys.env || '—')}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">وضع التطبيق (APP_MODE)</div><div class="sd-kv-val" dir="ltr">${esc(sys.appMode || 'full')}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">آخر تحديث للإعدادات</div><div class="sd-kv-val">${esc(fmtDate(sys.settingsUpdatedAt))}</div></div>
        <div class="sd-kv"><div class="sd-kv-label">بواسطة</div><div class="sd-kv-val">${esc(sys.settingsUpdatedBy || '—')}</div></div>
      `;
    }

    // 5) Security Storage Modes & Migrations notice
    const modesEl = document.getElementById('sdStorageModesGrid');
    const noticeEl = document.getElementById('sdMigrationNotice');
    if (modesEl && sys.storageModes) {
      const entries = Object.entries(sys.storageModes);
      const labelMap = {
        devices: 'الأجهزة الموثوقة',
        sessions: 'الجلسات النشطة',
        approvals: 'طلبات الاعتماد',
        auditLogs: 'سجل التدقيق',
        otpTokens: 'رموز Telegram OTP',
        loginAttempts: 'محاولات الدخول'
      };
      modesEl.innerHTML = entries.map(([k, v]) => `
        <div class="sd-kv">
          <div class="sd-kv-label">${esc(labelMap[k] || k)}</div>
          <div class="sd-kv-val">${v === 'table' ? '🟢 جدول SQL معياري' : '🟡 تخزين احتياطي آمن'}</div>
        </div>
      `).join('');

      if (noticeEl) {
        const allTable = entries.length > 0 && entries.every(([, v]) => v === 'table');
        noticeEl.innerHTML = allTable
          ? `<div class="sd-alert is-success"><span>✅</span><div>جميع جداول الأمان المعيارية (الترحيلات <code>004</code> و <code>005</code>) مفعّلة وتعمل بكفاءة.</div></div>`
          : `<div class="sd-alert is-warning"><span>ℹ️</span><div>بعض الجداول تعمل بالوضع الاحتياطي الآمن. للحصول على أداء مثالي وتخزين SQL معياري، يُنصح بتشغيل ملفات الترحيل <code>004</code> و <code>005</code> في Supabase.</div></div>`;
      }
    }

    if (sys.settingsUpdatedAt || sys.settingsUpdatedBy) {
      const textEl = document.getElementById('sdLastUpdatedText');
      if (textEl) {
        const by = sys.settingsUpdatedBy ? ` • ${sys.settingsUpdatedBy}` : '';
        textEl.textContent = `آخر تحديث: ${fmtDate(sys.settingsUpdatedAt)}${by}`;
      }
    }
  }

  function renderExternalServicesGrid(sysArg) {
    const el = document.getElementById('sdExternalServicesGrid');
    if (!el) return;
    const sys = sysArg || sdState.systemInfo || {};
    const previewUrl = (document.getElementById('cfgPreviewBaseUrl')?.value || window.state?.settings?.previewBaseUrl || '').trim();
    el.innerHTML = `
      <div class="sd-service-item">
        <div class="sd-service-head">
          <span class="sd-service-name">🗄️ قاعدة بيانات Supabase</span>
          <span class="sd-badge ${sys.isWriteReady ? 'is-success' : 'is-warning'}">${sys.isWriteReady ? 'متصلة وجاهزة' : 'وضع احتياطي / قراءة'}</span>
        </div>
        <p class="sd-service-desc">آخر فحص: ${esc(fmtDate(sys.lastCheckedAt))}</p>
      </div>
      <div class="sd-service-item">
        <div class="sd-service-head">
          <span class="sd-service-name">✈️ Telegram Bot API</span>
          <span class="sd-badge ${sys.telegramConfigured ? 'is-success' : 'is-warning'}">${sys.telegramConfigured ? 'مهيأ' : 'غير مهيأ'}</span>
        </div>
        <p class="sd-service-desc">حالة Webhook: <strong>${sys.webhookConfigured ? 'مفعّل 🟢' : 'غير مفعّل'}</strong></p>
      </div>
      <div class="sd-service-item">
        <div class="sd-service-head">
          <span class="sd-service-name">🌐 خدمة المعاينة المستقلة</span>
          <span class="sd-badge ${previewUrl ? 'is-info' : 'is-neutral'}">${previewUrl ? 'نطاق مخصص' : 'الرابط الافتراضي'}</span>
        </div>
        <p class="sd-service-desc" dir="ltr" style="text-align:right;">${previewUrl ? esc(previewUrl) : 'لم يتم تعيين نطاق خارجي منفصل'}</p>
      </div>
      <div class="sd-service-item">
        <div class="sd-service-head">
          <span class="sd-service-name">🔐 تشفير الهوية (Web Crypto)</span>
          <span class="sd-badge is-success">نشط</span>
        </div>
        <p class="sd-service-desc">توقيع <code>ECDSA P-256</code> وجلسات <code>HttpOnly</code> محمية بـ CSRF.</p>
      </div>
    `;
  }

  // ── Users & RBAC ──
  async function loadUsersAndRoles(force = false) {
    if (!force && sdState.loaded.users && sdState.users.length > 0) {
      renderUsersSummary();
      renderUsersList();
      renderRolesGrid();
      return;
    }
    try {
      const [usersRes, rolesRes] = await Promise.all([
        apiJson(`/api/admin/users${force ? '?force=1' : ''}`),
        apiJson(`/api/admin/roles${force ? '?force=1' : ''}`).catch(() => null)
      ]);
      sdState.users = Array.isArray(usersRes.users) ? usersRes.users : [];
      sdState.roles = (rolesRes && Array.isArray(rolesRes.roles)) ? rolesRes.roles : (Array.isArray(usersRes.roles) ? usersRes.roles : []);
      sdState.permissionGroups = (rolesRes && Array.isArray(rolesRes.permissionGroups)) ? rolesRes.permissionGroups : (Array.isArray(usersRes.permissionGroups) ? usersRes.permissionGroups : []);
      sdState.allPermissions = (rolesRes && Array.isArray(rolesRes.allPermissions)) ? rolesRes.allPermissions : [];
      sdState.policy = usersRes;
      sdState.loaded.users = true;

      // Sync policy inputs cleanly
      syncPolicyInputs(usersRes);
      updateRoleFilterOptions();
      updateOtpUserSelect();
      renderUsersSummary();
      renderUsersList();
      renderRolesGrid();

      const uBadge = document.getElementById('sdNavBadgeUsers');
      if (uBadge) {
        const activeCount = sdState.users.filter(u => u.effectiveActive !== false && u.active !== false).length;
        uBadge.textContent = String(activeCount);
        uBadge.className = 'sd-nav-badge is-ok';
      }
    } catch (err) {
      const msg = esc(formatArabicError(err, 'تعذر تحميل المستخدمين والأدوار'));
      const uc = document.getElementById('sdUsersContainer');
      if (uc) uc.innerHTML = `<div class="sd-alert is-danger"><span>❌</span><div>${msg}</div></div>`;
    }
  }

  function syncPolicyInputs(data) {
    const setCb = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.checked = Boolean(v); };
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined && v !== null) el.value = v; };
    setCb('chkPinLockEnabled', data.pinLockEnabled !== false);
    setCb('chkDeviceLockEnabled', data.deviceLockEnabled !== false);
    setCb('chkHideCostsFromCashier', data.hideCostsFromCashier !== false);
    setCb('chkRequire2FAForAll', data.require2FAForAll);
    setCb('chkRequire2FAForAdmins', data.require2FAForAdmins);
    setCb('chkTelegramOtpEnabled', data.telegramOtpEnabled !== false);
    setCb('chkTelegramLoginOtpEnabled', data.telegramLoginOtpEnabled !== false);
    setCb('chkTelegramOtpDeleteMessage', data.telegramOtpDeleteMessage !== false);
    setVal('secPinMinLength', data.pinMinLength || 4);
    setVal('secMaxLoginAttempts', data.maxLoginAttempts || 5);
    setVal('secLockoutMinutes', data.lockoutMinutes || 10);
    setVal('secSessionIdleMinutes', data.sessionIdleTimeoutMinutes || 30);
    setVal('secSessionAbsHours', data.sessionAbsoluteTimeoutHours || 12);
    setVal('secApprovalExpiryMinutes', data.approvalExpiryMinutes || 15);
    setVal('secTelegramOtpTtlMinutes', data.telegramOtpTtlMinutes || 5);
    if (data.telegramAllowedUserIds !== undefined) {
      setVal('secTelegramAllowedUserIds', data.telegramAllowedUserIds || '');
    }
    if (typeof window.handlePinLockToggle === 'function') {
      window.handlePinLockToggle(data.pinLockEnabled !== false);
    }
  }

  function updateRoleFilterOptions() {
    const sel = document.getElementById('sdUsersRoleFilter');
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.innerHTML = `<option value="all">جميع الأدوار</option>` +
      sdState.roles.map(r => `<option value="${esc(r.id)}">${esc(r.icon || '🏷️')} ${esc(r.shortName || r.name)}</option>`).join('');
    if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  function updateOtpUserSelect() {
    const sel = document.getElementById('sdOtpTargetUserSelect');
    if (sel) {
      sel.innerHTML = `<option value="">حسابي الحالي</option>` +
        sdState.users.map(u => `<option value="${esc(u.id)}">${esc(u.name)} ${u.telegramChatId ? '(مربوط بـ Telegram)' : ''}</option>`).join('');
    }
    if (typeof renderTelegramOtpUsersTable === 'function') renderTelegramOtpUsersTable();
  }

  function getRoleObj(roleId) {
    return sdState.roles.find(r => r.id === roleId) || { id: roleId, name: roleId, shortName: roleId, icon: '👤', color: '#64748b' };
  }

  function renderUsersSummary() {
    const el = document.getElementById('sdUsersSummary');
    if (!el) return;
    const total = sdState.users.length;
    const active = sdState.users.filter(u => u.active !== false).length;
    const admins = sdState.users.filter(u => isAdminTier(u.role) || u.isSuperAdmin).length;
    const with2FA = sdState.users.filter(u => u.totpEnabled).length;
    el.innerHTML = `
      <div class="sd-kpi-tile"><div class="sd-kpi-value">${total}</div><div class="sd-kpi-label">إجمالي المستخدمين</div></div>
      <div class="sd-kpi-tile"><div class="sd-kpi-value" style="color:var(--sd-success);">${active}</div><div class="sd-kpi-label">نشط</div></div>
      <div class="sd-kpi-tile"><div class="sd-kpi-value" style="color:var(--sd-info);">${admins}</div><div class="sd-kpi-label">إدارة عليا</div></div>
      <div class="sd-kpi-tile"><div class="sd-kpi-value" style="color:var(--sd-primary);">${with2FA}</div><div class="sd-kpi-label">مفعّل لهم 2FA</div></div>
    `;
  }

  function renderUsersList() {
    const box = document.getElementById('sdUsersContainer');
    if (!box) return;
    const q = (document.getElementById('sdUsersSearchInput')?.value || '').trim().toLowerCase();
    const roleFilter = document.getElementById('sdUsersRoleFilter')?.value || 'all';
    const filtered = sdState.users.filter(u => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return `${u.name || ''} ${u.phone || ''} ${u.jobTitle || ''} ${u.roleName || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      box.innerHTML = `<div class="sd-empty"><div class="sd-empty-icon">👤</div>لا يوجد مستخدمون مطابقون للبحث الحالي.</div>`;
      return;
    }

    const canEdit = hasPerm('users.edit');
    const canResetPin = hasPerm('users.reset_pin');
    const canDelete = hasPerm('users.delete');
    const canManageRoles = hasPerm('users.manage_roles');

    box.innerHTML = filtered.map(u => {
      const r = getRoleObj(u.role);
      const isActive = u.active !== false;
      const isSelf = window.currentUser && window.currentUser.id === u.id;
      const initials = String(u.name || '?').trim().slice(0, 1);
      const isSuper = Boolean(u.isSuperAdmin || u.role === 'super_admin');
      return `
        <div class="sd-user-card ${isActive ? '' : 'is-inactive'}">
          <div class="sd-user-info">
            <div class="sd-user-avatar">${esc(initials)}</div>
            <div style="min-width:0;">
              <div class="sd-user-name-row">
                <span class="sd-user-name">${esc(u.name)}</span>
                <span class="sd-badge is-info">${esc(r.icon || '👤')} ${esc(u.roleName || r.shortName || r.name)}</span>
                ${isSuper ? '<span class="sd-badge is-warning">🛡️ محمي</span>' : ''}
                ${isSelf ? '<span class="sd-badge is-neutral">حسابك</span>' : ''}
                <span class="sd-badge ${isActive ? 'is-success' : 'is-danger'}">${isActive ? 'نشط' : 'معطّل'}</span>
                ${u.totpEnabled ? '<span class="sd-badge is-success">2FA مفعّل</span>' : '<span class="sd-badge is-neutral">بدون 2FA</span>'}
                ${u.telegramLoginOtpEnabled !== false ? '<span class="sd-badge is-info">تيليجرام OTP</span>' : '<span class="sd-badge is-neutral">بدون تيليجرام OTP</span>'}
                ${u.telegramChatId ? '<span class="sd-badge is-info">Telegram مربوط</span>' : ''}
              </div>
              <div class="sd-user-meta">
                ${u.jobTitle ? `<span>💼 ${esc(u.jobTitle)}</span>` : ''}
                ${u.phone ? `<span dir="ltr">📞 ${esc(u.phone)}</span>` : ''}
                <span>🔒 PIN: ${u.pinIsHashed ? 'مشفّر' : 'معيّن'} (${u.pinLength || 4} أرقام)</span>
                <span>🕒 آخر دخول: ${u.lastLoginAt ? esc(fmtDate(u.lastLoginAt)) : 'لم يسجل بعد'}</span>
              </div>
            </div>
          </div>
          <div class="sd-user-actions">
            <button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.openUserActivityModal('${esc(u.id)}')" title="سجل نشاط المستخدم">📜 النشاط</button>
            ${canResetPin ? `<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.openResetPinModal('${esc(u.id)}')" title="إعادة تعيين رمز PIN">🔑 PIN</button>` : ''}
            ${canManageRoles && !isSuper ? `<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.openCopyPermissionsModal('${esc(u.id)}')" title="نسخ الصلاحيات من مستخدم آخر">📋 نسخ</button>` : ''}
            ${canEdit || canManageRoles ? `<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.openUserModal('${esc(u.id)}')">✏️ تعديل</button>` : ''}
            ${canEdit && !isSuper && !isSelf ? `<button type="button" class="btn btn-xs ${isActive ? 'btn-warning' : 'btn-success'}" onclick="SettingsDashboard.toggleUserActive('${esc(u.id)}', ${!isActive})">${isActive ? '⏸️ تعطيل' : '▶️ تفعيل'}</button>` : ''}
            ${canDelete && !isSuper && !isSelf ? `<button type="button" class="btn btn-xs btn-danger" onclick="SettingsDashboard.confirmDeleteUser('${esc(u.id)}')" title="حذف آمن">🗑️</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  const PERM_KIND_LABELS = {
    section: { text: 'قسم', cls: 'is-section' },
    field: { text: 'معلومة/حقل', cls: 'is-field' },
    action: { text: 'عملية', cls: '' }
  };

  function renderPermMatrixHtml(selectedSet, prefix = 'perm', opts = {}) {
    const previewBoxId = (opts && opts.previewBoxId) || '';
    if (!sdState.permissionGroups.length) {
      return '<div class="sd-empty">لم يتم تحميل قائمة الصلاحيات بعد.</div>';
    }
    const totalAll = sdState.permissionGroups.reduce((acc, g) => acc + ((g.permissions || []).length), 0);
    const selectedCount = sdState.permissionGroups.reduce((acc, g) => acc + ((g.permissions || []).filter(p => selectedSet.has(p.key)).length), 0);
    const treeId = 'sdPermTree_' + prefix;
    const countId = 'sdPermCount_' + prefix;

    const groupsHtml = sdState.permissionGroups.map((g, gi) => {
      const perms = Array.isArray(g.permissions) ? g.permissions : [];
      const grpSelected = perms.filter(p => selectedSet.has(p.key)).length;
      const openByDefault = grpSelected > 0 && gi < 4;
      const badgeCls = (grpSelected === perms.length && perms.length > 0) ? 'is-success' : (grpSelected > 0 ? 'is-info' : 'is-neutral');
      const itemsHtml = perms.map(p => {
        const km = PERM_KIND_LABELS[p.kind] || PERM_KIND_LABELS.action;
        const searchTxt = esc((p.label + ' ' + (p.desc || '') + ' ' + p.key + ' ' + (g.label || '')).toLowerCase());
        const checkedAttr = selectedSet.has(p.key) ? ' checked' : '';
        const sensTag = p.sensitive ? '<span class="sd-perm-kind-tag is-sensitive">حساس 🔒</span>' : '';
        const descHtml = p.desc ? ('<span class="sd-perm-desc">' + esc(p.desc) + '</span>') : '';
        return '<label class="sd-perm-check" data-perm-search="' + searchTxt + '" style="align-items:flex-start;">' +
          '<input type="checkbox" data-sd-perm-prefix="' + esc(prefix) + '" data-sd-perm-group="' + gi + '" value="' + esc(p.key) + '"' + checkedAttr + ' onchange="SettingsDashboard.refreshPermCounters(\'' + esc(prefix) + '\')" style="margin-top:0.2rem;">' +
          '<span style="flex:1; min-width:0;">' +
            '<span style="display:flex; align-items:center; gap:0.3rem; flex-wrap:wrap;">' +
              '<strong>' + esc(p.label || p.key) + '</strong>' +
              '<span class="sd-perm-kind-tag ' + km.cls + '">' + km.text + '</span>' + sensTag +
            '</span>' + descHtml +
          '</span>' +
        '</label>';
      }).join('');
      const gDescHtml = g.desc ? ('<div style="font-size:0.75rem; color:var(--adm-text-muted,#64748b); margin-bottom:0.55rem;">' + esc(g.desc) + '</div>') : '';
      return '<details class="sd-perm-accordion" data-perm-tree="' + esc(prefix) + '" data-group-idx="' + gi + '"' + (openByDefault ? ' open' : '') + '>' +
        '<summary>' +
          '<span style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">' +
            '<span>' + esc(g.icon || '🔹') + ' ' + esc(g.label || g.id) + '</span>' +
            '<span class="sd-badge ' + badgeCls + '" data-grp-counter="' + esc(prefix) + '_' + gi + '">' + grpSelected + ' / ' + perms.length + '</span>' +
          '</span>' +
          '<span style="display:flex; gap:0.3rem;" onclick="event.stopPropagation();">' +
            '<button type="button" class="btn btn-xs btn-secondary" onclick="event.preventDefault(); event.stopPropagation(); SettingsDashboard.toggleGroupPerms(\'' + esc(prefix) + '\', ' + gi + ', true)">تحديد القسم</button>' +
            '<button type="button" class="btn btn-xs btn-secondary" onclick="event.preventDefault(); event.stopPropagation(); SettingsDashboard.toggleGroupPerms(\'' + esc(prefix) + '\', ' + gi + ', false)">مسح</button>' +
          '</span>' +
        '</summary>' +
        '<div class="sd-perm-accordion-body">' + gDescHtml + '<div class="sd-perm-grid">' + itemsHtml + '</div></div>' +
      '</details>';
    }).join('');

    const previewBtn = previewBoxId ? ('<button type="button" class="btn btn-xs btn-primary" onclick="SettingsDashboard.previewPermissionsBeforeSave(\'' + esc(prefix) + '\', \'' + esc(previewBoxId) + '\')">👁️ معاينة ما سيراه المستخدم</button>') : '';
    const previewBox = previewBoxId ? ('<div id="' + esc(previewBoxId) + '" style="display:none;"></div>') : '';

    return '<div class="sd-perm-tree-toolbar">' +
      '<input type="search" class="form-control form-control-sm" placeholder="🔍 ابحث عن صلاحية (مثال: الأرباح، الهواتف، الجرد، حذف...)" oninput="SettingsDashboard.filterPermTree(\'' + esc(prefix) + '\', this.value)" style="flex:1; min-width:210px;">' +
      '<span class="sd-badge is-info" id="' + esc(countId) + '">' + selectedCount + ' / ' + totalAll + ' صلاحية</span>' +
      '<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.toggleAllTreePerms(\'' + esc(prefix) + '\', true)">✅ تحديد الكل</button>' +
      '<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.toggleAllTreePerms(\'' + esc(prefix) + '\', false)">⬜ إلغاء الكل</button>' +
      '<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.expandCollapsePermTree(\'' + esc(prefix) + '\', true)">📂 فتح الكل</button>' +
      '<button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.expandCollapsePermTree(\'' + esc(prefix) + '\', false)">📁 طي الكل</button>' +
      previewBtn +
    '</div>' +
    '<div id="' + esc(treeId) + '">' + groupsHtml + '</div>' + previewBox;
  }

  function refreshPermCounters(prefix) {
    let totalAll = 0;
    let totalSel = 0;
    sdState.permissionGroups.forEach((g, gi) => {
      const boxes = document.querySelectorAll('input[data-sd-perm-prefix="' + prefix + '"][data-sd-perm-group="' + gi + '"]');
      const sel = Array.from(boxes).filter(cb => cb.checked).length;
      const tot = boxes.length;
      totalAll += tot;
      totalSel += sel;
      const badge = document.querySelector('[data-grp-counter="' + prefix + '_' + gi + '"]');
      if (badge) {
        badge.textContent = sel + ' / ' + tot;
        badge.className = 'sd-badge ' + (sel === tot && tot > 0 ? 'is-success' : (sel > 0 ? 'is-info' : 'is-neutral'));
      }
    });
    const totalEl = document.getElementById('sdPermCount_' + prefix);
    if (totalEl) totalEl.textContent = totalSel + ' / ' + totalAll + ' صلاحية';
  }

  function toggleGroupPerms(prefix, groupIdx, checked) {
    document.querySelectorAll('input[data-sd-perm-prefix="' + prefix + '"][data-sd-perm-group="' + groupIdx + '"]').forEach(cb => {
      cb.checked = checked;
    });
    refreshPermCounters(prefix);
  }

  function toggleAllTreePerms(prefix, checked) {
    document.querySelectorAll('input[data-sd-perm-prefix="' + prefix + '"]').forEach(cb => {
      const label = cb.closest('label.sd-perm-check');
      if (!checked || !label || label.style.display !== 'none') cb.checked = checked;
    });
    refreshPermCounters(prefix);
  }

  function expandCollapsePermTree(prefix, open) {
    document.querySelectorAll('details[data-perm-tree="' + prefix + '"]').forEach(d => {
      d.open = Boolean(open);
    });
  }

  function filterPermTree(prefix, rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    document.querySelectorAll('details[data-perm-tree="' + prefix + '"]').forEach(details => {
      let matches = 0;
      details.querySelectorAll('label.sd-perm-check').forEach(lbl => {
        const hay = lbl.getAttribute('data-perm-search') || '';
        const show = !q || hay.includes(q);
        lbl.style.display = show ? '' : 'none';
        if (show) matches++;
      });
      details.style.display = (!q || matches > 0) ? '' : 'none';
      if (q && matches > 0) details.open = true;
    });
  }

  function buildLocalPreviewFromSelected(selectedArr) {
    const set = new Set(selectedArr);
    const groups = sdState.permissionGroups.map(g => {
      const perms = g.permissions || [];
      const allowed = perms.filter(p => set.has(p.key));
      const denied = perms.filter(p => !set.has(p.key));
      const hiddenSensitive = denied.filter(p => p.sensitive).map(p => p.label);
      const sectionPerm = perms.find(p => p.kind === 'section');
      const visible = sectionPerm ? set.has(sectionPerm.key) : allowed.length > 0;
      return { id: g.id, label: g.label, icon: g.icon, tabId: g.tabId || null, visible, allowedCount: allowed.length, totalCount: perms.length, hiddenSensitive };
    });
    const totalPermissions = sdState.permissionGroups.reduce((a, g) => a + (g.permissions || []).length, 0);
    const hiddenSensitive = groups.flatMap(g => g.hiddenSensitive);
    return {
      totalPermissions,
      grantedCount: set.size,
      deniedCount: Math.max(0, totalPermissions - set.size),
      visibleTabs: Array.from(new Set(groups.filter(g => g.visible && g.tabId).map(g => g.tabId))),
      hiddenSensitiveCount: hiddenSensitive.length,
      hiddenSensitive,
      groups
    };
  }

  async function previewPermissionsBeforeSave(prefix, targetId) {
    const box = document.getElementById(targetId);
    if (!box) return;
    const selected = Array.from(document.querySelectorAll('input[data-sd-perm-prefix="' + prefix + '"]:checked')).map(cb => cb.value);
    box.style.display = 'block';
    box.innerHTML = '<div class="sd-preview-panel">⏳ جاري تجهيز معاينة واجهة المستخدم...</div>';
    let preview = null;
    try {
      const res = await apiJson('/api/admin/permissions/preview', {
        method: 'POST',
        body: { useCustomPermissions: true, permissions: selected }
      });
      preview = res.preview;
    } catch (_) {
      preview = buildLocalPreviewFromSelected(selected);
    }
    const tabNames = {
      home: 'الرئيسية', catalog: 'الكتالوج', 'create-invoice': 'فاتورة جديدة', 'invoices-list': 'سجل الفواتير',
      receipts: 'السندات', customers: 'العملاء والموردون', inventory: 'الجرد والمخزون', 'store-manager': 'إدارة المتجر',
      warranties: 'الكفالات', dashboard: 'الإحصائيات والأرباح', 'brands-audit': 'تدقيق الماركات', settings: 'الإعدادات'
    };
    const visibleTabsHtml = preview.visibleTabs.length
      ? preview.visibleTabs.map(t => '<span class="sd-badge is-success">✅ ' + esc(tabNames[t] || t) + '</span>').join(' ')
      : '<span class="sd-badge is-danger">لا توجد صفحات متاحة لهذا المستخدم!</span>';
    const hiddenSensHtml = preview.hiddenSensitive.length
      ? preview.hiddenSensitive.slice(0, 24).map(s => '<span class="sd-badge is-danger" style="margin:2px;">🔒 ' + esc(s) + '</span>').join(' ') + (preview.hiddenSensitive.length > 24 ? ' <span class="sd-badge is-neutral">+' + (preview.hiddenSensitive.length - 24) + ' أخرى</span>' : '')
      : '<span class="sd-badge is-warning">⚠️ لا توجد بيانات حساسة محجوبة (وصول كامل للمعلومات الحساسة)</span>';
    const gridHtml = preview.groups.map(g =>
      '<div class="sd-preview-card ' + (g.visible ? '' : 'is-hidden') + '">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; gap:0.3rem; font-weight:800;">' +
          '<span>' + esc(g.icon || '🔹') + ' ' + esc(g.label) + '</span>' +
          '<span class="sd-badge ' + (g.visible ? 'is-success' : 'is-danger') + '">' + (g.visible ? 'ظاهر' : 'مخفي') + '</span>' +
        '</div>' +
        '<div style="font-size:0.74rem; color:var(--adm-text-muted,#64748b); margin-top:0.25rem;">' + g.allowedCount + ' / ' + g.totalCount + ' صلاحية مسموحة</div>' +
      '</div>'
    ).join('');
    box.innerHTML =
      '<div class="sd-preview-panel">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem;">' +
          '<strong>👁️ معاينة فورية لما يستطيع المستخدم مشاهدته (قبل الحفظ)</strong>' +
          '<div style="display:flex; gap:0.4rem; flex-wrap:wrap;">' +
            '<span class="sd-badge is-success">مسموح: ' + preview.grantedCount + '</span>' +
            '<span class="sd-badge is-neutral">ممنوع: ' + preview.deniedCount + '</span>' +
            '<span class="sd-badge is-danger">حساس محجوب: ' + preview.hiddenSensitiveCount + '</span>' +
          '</div>' +
        '</div>' +
        '<div style="font-size:0.8rem; margin-bottom:0.5rem;"><strong>الأقسام الظاهرة في القائمة الجانبية:</strong><div style="margin-top:0.35rem; display:flex; gap:0.35rem; flex-wrap:wrap;">' + visibleTabsHtml + '</div></div>' +
        '<div style="font-size:0.8rem; margin-bottom:0.5rem;"><strong>المعلومات والعمليات الحساسة المخفية عن هذا المستخدم:</strong><div style="margin-top:0.35rem;">' + hiddenSensHtml + '</div></div>' +
        '<div class="sd-preview-grid">' + gridHtml + '</div>' +
      '</div>';
  }

  function applyCopyFromUserInModal(sourceUserId, prefix = 'userperm') {
    if (!sourceUserId) return;
    const srcUser = sdState.users.find(x => x.id === sourceUserId);
    if (!srcUser || !Array.isArray(srcUser.effectivePermissions)) {
      toast('لم يتم العثور على صلاحيات المستخدم المحدد', 'warning');
      return;
    }
    const toggle = document.getElementById('sdModalUserUseCustomPerms');
    const wrap = document.getElementById('sdUserCustomPermsWrap');
    if (toggle) toggle.checked = true;
    if (wrap) wrap.style.display = 'block';
    const set = new Set(srcUser.effectivePermissions);
    document.querySelectorAll('input[data-sd-perm-prefix="' + prefix + '"]').forEach(cb => {
      cb.checked = set.has(cb.value);
    });
    const hideCostsCb = document.getElementById('sdModalUserHideCosts');
    if (hideCostsCb) hideCostsCb.checked = !set.has('products.view_cost');
    refreshPermCounters(prefix);
    toast('تم نسخ ' + set.size + ' صلاحية من "' + srcUser.name + '" — راجعها ثم اضغط حفظ', 'success');
  }

  function openCopyPermissionsModal(targetUserId) {
    const target = sdState.users.find(x => x.id === targetUserId);
    if (!target) return;
    const sources = sdState.users.filter(x => x.id !== targetUserId);
    if (!sources.length) {
      toast('لا يوجد مستخدمون آخرون لنسخ الصلاحيات منهم', 'warning');
      return;
    }
    openModal({
      title: '📋 نسخ الصلاحيات إلى: ' + esc(target.name),
      bodyHtml:
        '<div class="sd-alert is-info" style="margin-bottom:0.85rem;">' +
          '<span>ℹ️</span><div>سيتم استبدال الصلاحيات الفردية للمستخدم <strong>' + esc(target.name) + '</strong> بنسخة مطابقة من صلاحيات المستخدم المصدر، مع تسجيل العملية كاملة في سجل التدقيق.</div>' +
        '</div>' +
        '<div class="sd-field">' +
          '<label class="sd-label"><span class="sd-req">*</span> اختر المستخدم المصدر</label>' +
          '<select id="sdCopySourceUserSelect" class="form-control">' +
            sources.map(s => '<option value="' + esc(s.id) + '">' + esc(s.name) + ' — ' + esc(s.roleName || s.role) + ' (' + ((s.effectivePermissions || []).length) + ' صلاحية)</option>').join('') +
          '</select>' +
        '</div>' +
        '<div id="sdCopyPermErr" style="display:none; margin-top:0.65rem;"></div>',
      footHtml:
        '<button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>' +
        '<button type="button" class="btn btn-primary" id="sdConfirmCopyPermsBtn">📋 تنفيذ النسخ الآن</button>'
    });
    document.getElementById('sdConfirmCopyPermsBtn')?.addEventListener('click', function () {
      withLoading(this, 'جاري النسخ...', async () => {
        const srcId = document.getElementById('sdCopySourceUserSelect')?.value || '';
        const errBox = document.getElementById('sdCopyPermErr');
        try {
          const data = await apiJson('/api/admin/users/' + encodeURIComponent(target.id) + '/copy-permissions', {
            method: 'POST',
            body: { sourceUserId: srcId }
          });
          toast(data.message || 'تم نسخ الصلاحيات بنجاح ✅', 'success');
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          if (errBox) {
            errBox.style.display = 'flex';
            errBox.className = 'sd-alert is-danger';
            errBox.innerHTML = '<span>❌</span><div>' + esc(formatArabicError(err)) + '</div>';
          }
        }
      });
    });
  }

  function openUserModal(userId) {
    const isEdit = Boolean(userId);
    const u = isEdit ? sdState.users.find(x => x.id === userId) : null;
    if (isEdit && !u) return;

    const currentRole = u ? u.role : 'cashier';
    const selectedPerms = new Set(u && Array.isArray(u.effectivePermissions) ? u.effectivePermissions : ((sdState.roles.find(r => r.id === currentRole) || {}).permissions || []));
    const roleOptions = sdState.roles.map(r => `<option value="${esc(r.id)}" ${r.id === currentRole ? 'selected' : ''}>${esc(r.icon || '👤')} ${esc(r.name)}</option>`).join('');
    const minLen = sdState.policy.pinMinLength || 4;

    openModal({
      title: isEdit ? `✏️ تعديل المستخدم: ${esc(u.name)}` : '➕ إضافة مستخدم جديد',
      large: true,
      bodyHtml: `
        <div class="sd-grid-2">
          <div class="sd-field">
            <label class="sd-label"><span class="sd-req">*</span> اسم الموظف</label>
            <input type="text" id="sdModalUserName" class="form-control" value="${esc(u ? u.name : '')}" placeholder="الاسم الكامل">
          </div>
          <div class="sd-field">
            <label class="sd-label">الدور الوظيفي (Role)</label>
            <select id="sdModalUserRole" class="form-control" ${u && u.isSuperAdmin ? 'disabled' : ''}>${roleOptions}</select>
          </div>
          <div class="sd-field">
            <label class="sd-label">المسمى الوظيفي</label>
            <input type="text" id="sdModalUserJob" class="form-control" value="${esc(u ? (u.jobTitle || '') : '')}" placeholder="مثال: مسؤول مبيعات">
          </div>
          <div class="sd-field">
            <label class="sd-label">رقم الهاتف</label>
            <input type="text" id="sdModalUserPhone" class="form-control" value="${esc(u ? (u.phone || '') : '')}" placeholder="059xxxxxxx" dir="ltr" style="text-align:right;">
          </div>
          <div class="sd-field">
            <label class="sd-label">معرّف Telegram الشخصي (اختياري)</label>
            <input type="text" id="sdModalUserTg" class="form-control" value="${esc(u ? (u.telegramChatId || '') : '')}" placeholder="مثال: 123456789" dir="ltr" style="text-align:right;">
          </div>
          ${!isEdit ? `
            <div class="sd-field">
              <label class="sd-label"><span class="sd-req">*</span> رمز PIN (${minLen}–6 أرقام)</label>
              <input type="password" inputmode="numeric" maxlength="6" id="sdModalUserPin" class="form-control" placeholder="أدخل أرقاماً فقط">
            </div>
          ` : `
            <div class="sd-field">
              <label class="sd-label">رمز PIN</label>
              <div class="sd-hint" style="padding:0.55rem 0.7rem; background:var(--adm-bg-subtle,#f8fafc); border:1px solid var(--adm-border,#e2e8f0); border-radius:8px;">لتغيير الرمز استخدم زر <strong>🔑 PIN</strong> من بطاقة المستخدم.</div>
            </div>
          `}
        </div>

        <div class="sd-toggle-list" style="margin:0.85rem 0;">
          <div class="sd-toggle-row">
            <div class="sd-toggle-info"><strong>الحساب مفعّل</strong><span>يمكن للمستخدم تسجيل الدخول عند تفعيل هذا الخيار.</span></div>
            <label class="switch-toggle-wrap"><input type="checkbox" id="sdModalUserActive" ${(!u || u.active !== false) ? 'checked' : ''} ${u && u.isSuperAdmin ? 'disabled' : ''}><span class="toggle-slider"></span></label>
          </div>
          <div class="sd-toggle-row">
            <div class="sd-toggle-info"><strong>إخفاء أسعار التكلفة والأرباح</strong><span>يطبق تلقائياً للحسابات غير الإدارية.</span></div>
            <label class="switch-toggle-wrap"><input type="checkbox" id="sdModalUserHideCosts" ${(!u || u.hideCosts !== false) ? 'checked' : ''}><span class="toggle-slider"></span></label>
          </div>
          <div class="sd-toggle-row">
            <div class="sd-toggle-info"><strong>كود تحقق عبر تيليجرام عند الدخول (دقيقة)</strong><span>يرسل البوت كود 6 أرقام لهذا المستخدم عند كل تسجيل دخول (عندما تكون الميزة مفعّلة عاماً).</span></div>
            <label class="switch-toggle-wrap"><input type="checkbox" id="sdModalUserTgOtp" ${(!u || u.telegramLoginOtpEnabled !== false) ? 'checked' : ''}><span class="toggle-slider"></span></label>
          </div>
          <div class="sd-toggle-row">
            <div class="sd-toggle-info"><strong>تخصيص صلاحيات دقيقة لهذا المستخدم</strong><span>يتجاوز صلاحيات الدور الافتراضي عند التفعيل.</span></div>
            <label class="switch-toggle-wrap"><input type="checkbox" id="sdModalUserUseCustomPerms" ${u && u.useCustomPermissions ? 'checked' : ''} onchange="document.getElementById('sdUserCustomPermsWrap').style.display = this.checked ? 'block' : 'none';"><span class="toggle-slider"></span></label>
          </div>
        </div>

        <div class="sd-perm-copy-box">
          <span style="font-size:0.8rem; font-weight:700;">📋 نسخ صلاحيات جاهزة من مستخدم آخر:</span>
          <select id="sdUserModalCopySelect" class="form-control form-control-sm" style="max-width:260px;">
            <option value="">— اختر مستخدماً للنسخ —</option>
            ${sdState.users.filter(x => !u || x.id !== u.id).map(x => `<option value="${esc(x.id)}">${esc(x.name)} (${(x.effectivePermissions || []).length} صلاحية)</option>`).join('')}
          </select>
          <button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.applyCopyFromUserInModal(document.getElementById('sdUserModalCopySelect')?.value, 'userperm')">نسخ إلى الشجرة</button>
        </div>
        <div id="sdUserCustomPermsWrap" style="display:${u && u.useCustomPermissions ? 'block' : 'none'};">
          ${renderPermMatrixHtml(selectedPerms, 'userperm', { previewBoxId: 'sdUserPermPreviewBox' })}
        </div>
        <div id="sdModalUserError" style="display:none; margin-top:0.65rem;"></div>
      `,
      footHtml: `
        <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>
        <button type="button" class="btn btn-primary" id="sdSaveUserModalBtn">💾 ${isEdit ? 'حفظ التعديلات' : 'إنشاء المستخدم'}</button>
      `
    });

    document.getElementById('sdSaveUserModalBtn')?.addEventListener('click', function () {
      withLoading(this, 'جاري الحفظ...', async () => {
        const errBox = document.getElementById('sdModalUserError');
        const useCustom = Boolean(document.getElementById('sdModalUserUseCustomPerms')?.checked);
        const perms = useCustom
          ? Array.from(document.querySelectorAll('input[data-sd-perm-prefix="userperm"]:checked')).map(cb => cb.value)
          : undefined;
        const payload = {
          name: document.getElementById('sdModalUserName')?.value?.trim() || '',
          jobTitle: document.getElementById('sdModalUserJob')?.value?.trim() || '',
          phone: document.getElementById('sdModalUserPhone')?.value?.trim() || '',
          telegramChatId: document.getElementById('sdModalUserTg')?.value?.trim() || '',
          telegramLoginOtpEnabled: Boolean(document.getElementById('sdModalUserTgOtp')?.checked),
          role: document.getElementById('sdModalUserRole')?.value || 'cashier',
          active: Boolean(document.getElementById('sdModalUserActive')?.checked),
          hideCosts: Boolean(document.getElementById('sdModalUserHideCosts')?.checked),
          useCustomPermissions: useCustom
        };
        if (useCustom) payload.permissions = perms;
        if (!isEdit) payload.pin = document.getElementById('sdModalUserPin')?.value?.trim() || '';

        try {
          if (isEdit) {
            const saveRes = await apiJson(`/api/admin/users/${encodeURIComponent(u.id)}`, { method: 'PATCH', body: payload });
            if (window.currentUser && window.currentUser.id === u.id && saveRes && saveRes.user) {
              window.currentUser = { ...window.currentUser, permissions: saveRes.user.effectivePermissions, role: saveRes.user.role, isSuperAdmin: saveRes.user.isSuperAdmin };
              if (window.PermissionGuard && typeof window.PermissionGuard.applyToUI === 'function') window.PermissionGuard.applyToUI(window.currentUser);
            }
            toast('تم تحديث بيانات المستخدم بنجاح ✅', 'success');
          } else {
            await apiJson('/api/admin/users/create', { method: 'POST', body: payload });
            toast('تم إنشاء المستخدم الجديد بنجاح ✅', 'success');
          }
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          if (errBox) {
            errBox.style.display = 'flex';
            errBox.className = 'sd-alert is-danger';
            errBox.innerHTML = `<span>❌</span><div>${esc(formatArabicError(err))}</div>`;
          }
        }
      });
    });
  }

  function openResetPinModal(userId) {
    const u = sdState.users.find(x => x.id === userId);
    if (!u) return;
    const minLen = sdState.policy.pinMinLength || 4;
    openModal({
      title: `🔑 إعادة تعيين PIN: ${esc(u.name)}`,
      bodyHtml: `
        <div class="sd-alert is-warning" style="margin-bottom:0.85rem;">
          <span>⚠️</span><div>سيتم إنهاء جلسات المستخدم الأخرى فوراً بعد تغيير رمز الدخول.</div>
        </div>
        <div class="sd-field">
          <label class="sd-label"><span class="sd-req">*</span> رمز PIN الجديد (${minLen}–6 أرقام)</label>
          <input type="password" inputmode="numeric" maxlength="6" id="sdResetPinInput" class="form-control" placeholder="أدخل رمزاً رقمياً جديداً">
        </div>
        <div id="sdResetPinErr" style="display:none; margin-top:0.65rem;"></div>
      `,
      footHtml: `
        <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>
        <button type="button" class="btn btn-primary" id="sdResetPinSaveBtn">حفظ الرمز الجديد</button>
      `
    });
    document.getElementById('sdResetPinSaveBtn')?.addEventListener('click', function () {
      withLoading(this, 'جاري التحديث...', async () => {
        const pin = document.getElementById('sdResetPinInput')?.value?.trim() || '';
        const errBox = document.getElementById('sdResetPinErr');
        try {
          const data = await apiJson(`/api/admin/users/${encodeURIComponent(u.id)}/reset-pin`, {
            method: 'POST',
            body: { pin }
          });
          toast(data.message || 'تم إعادة تعيين الرمز بنجاح', 'success');
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          if (errBox) {
            errBox.style.display = 'flex';
            errBox.className = 'sd-alert is-danger';
            errBox.innerHTML = `<span>❌</span><div>${esc(formatArabicError(err))}</div>`;
          }
        }
      });
    });
  }

  function toggleUserActive(userId, nextActive) {
    const u = sdState.users.find(x => x.id === userId);
    if (!u) return;
    confirmModal({
      title: nextActive ? `تفعيل حساب ${u.name}` : `تعطيل حساب ${u.name}`,
      message: nextActive
        ? `هل تريد إعادة تفعيل حساب <strong>${esc(u.name)}</strong> والسماح له بتسجيل الدخول؟`
        : `سيتم تعطيل حساب <strong>${esc(u.name)}</strong> وإنهاء جميع جلساته النشطة فوراً. هل تريد المتابعة؟`,
      confirmText: nextActive ? 'نعم، تفعيل الحساب' : 'نعم، تعطيل الحساب',
      isDanger: !nextActive,
      onConfirm: async () => {
        try {
          const data = await apiJson(`/api/admin/users/${encodeURIComponent(userId)}/toggle-active`, {
            method: 'POST',
            body: { active: nextActive }
          });
          toast(data.message || 'تم تحديث حالة الحساب', 'success');
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  function confirmDeleteUser(userId) {
    const u = sdState.users.find(x => x.id === userId);
    if (!u) return;
    confirmModal({
      title: `حذف المستخدم: ${u.name}`,
      message: `سيتم حذف حساب <strong>${esc(u.name)}</strong> وإنهاء جلساته مع <strong>الاحتفاظ الكامل بسجلات الفواتير والتدقيق السابقة</strong>. هل أنت متأكد؟`,
      confirmText: 'حذف المستخدم',
      isDanger: true,
      onConfirm: async () => {
        try {
          const data = await apiJson(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
          toast(data.message || 'تم حذف المستخدم بنجاح', 'success');
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  async function openUserActivityModal(userId) {
    const u = sdState.users.find(x => x.id === userId);
    openModal({
      title: `📜 سجل نشاط: ${esc(u ? u.name : userId)}`,
      large: true,
      bodyHtml: '<div class="sd-empty">جاري تحميل النشاط...</div>',
      footHtml: `<button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إغلاق</button>`
    });
    try {
      const data = await apiJson(`/api/admin/users/${encodeURIComponent(userId)}/activity`);
      const logs = data.logs || [];
      const body = document.querySelector('#sdModalRoot .sd-modal-body');
      if (!body) return;
      if (!logs.length) {
        body.innerHTML = '<div class="sd-empty">لا توجد عمليات مسجلة لهذا المستخدم حتى الآن.</div>';
        return;
      }
      body.innerHTML = `
        <div class="sd-table-wrap">
          <table class="table">
            <thead><tr><th>الوقت</th><th>العملية</th><th>العنصر</th><th>التفاصيل</th></tr></thead>
            <tbody>
              ${logs.map(l => `
                <tr>
                  <td style="white-space:nowrap;">${esc(fmtDate(l.timestamp))}</td>
                  <td><span class="sd-badge is-info">${esc(l.action || '')}</span></td>
                  <td>${esc(l.targetLabel || '—')}</td>
                  <td style="font-size:0.76rem; color:var(--sd-text-muted); max-width:240px; word-break:break-word;">${l.details ? esc(JSON.stringify(l.details)) : '—'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      const body = document.querySelector('#sdModalRoot .sd-modal-body');
      if (body) body.innerHTML = `<div class="sd-alert is-danger"><span>❌</span><div>${esc(formatArabicError(err))}</div></div>`;
    }
  }

  function renderRolesGrid() {
    const grid = document.getElementById('sdRolesGrid');
    if (!grid) return;
    if (!sdState.roles.length) {
      grid.innerHTML = '<div class="sd-empty" style="grid-column:1/-1;">لا توجد أدوار محملة حالياً.</div>';
      return;
    }
    const canManage = hasPerm('users.manage_roles');
    grid.innerHTML = sdState.roles.map(r => {
      const countUsers = sdState.users.filter(u => u.role === r.id).length;
      const permsCount = Array.isArray(r.permissions) ? r.permissions.length : 0;
      return `
        <div class="sd-role-card">
          <div class="sd-service-head">
            <span class="sd-service-name"><span>${esc(r.icon || '🏷️')}</span><span>${esc(r.name)}</span></span>
            <span class="sd-badge ${r.isSystem ? 'is-neutral' : 'is-info'}">${r.isSystem ? 'أساسي' : 'مخصص'}</span>
          </div>
          <p class="sd-service-desc">${esc(r.description || 'دور مخصص داخل النظام.')}</p>
          <div style="display:flex; gap:0.45rem; flex-wrap:wrap; margin-top:auto;">
            <span class="sd-badge is-neutral">👥 ${countUsers} مستخدم</span>
            <span class="sd-badge is-success">🔑 ${permsCount} صلاحية</span>
          </div>
          ${!r.isSystem && canManage ? `
            <div style="display:flex; gap:0.4rem; margin-top:0.35rem;">
              <button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.openRoleModal('${esc(r.id)}')">✏️ تعديل الصلاحيات</button>
              <button type="button" class="btn btn-xs btn-danger" onclick="SettingsDashboard.confirmDeleteRole('${esc(r.id)}')">🗑️ حذف</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  }

  function openRoleModal(roleId) {
    const isEdit = Boolean(roleId);
    const r = isEdit ? sdState.roles.find(x => x.id === roleId) : null;
    const selected = new Set(r && Array.isArray(r.permissions) ? r.permissions : []);

    openModal({
      title: isEdit ? `✏️ تعديل الدور: ${esc(r.name)}` : '➕ إنشاء دور مخصص جديد',
      large: true,
      bodyHtml: `
        <div class="sd-grid-2" style="margin-bottom:0.85rem;">
          <div class="sd-field">
            <label class="sd-label"><span class="sd-req">*</span> اسم الدور</label>
            <input type="text" id="sdRoleName" class="form-control" value="${esc(r ? r.name : '')}" placeholder="مثال: محاسب فرع">
          </div>
          <div class="sd-field">
            <label class="sd-label">الأيقونة</label>
            <input type="text" id="sdRoleIcon" class="form-control" value="${esc(r ? (r.icon || '🏷️') : '🏷️')}" maxlength="6">
          </div>
        </div>
        <div class="sd-field" style="margin-bottom:1rem;">
          <label class="sd-label">وصف الدور</label>
          <input type="text" id="sdRoleDesc" class="form-control" value="${esc(r ? (r.description || '') : '')}" placeholder="وصف مختصر لمسؤوليات هذا الدور">
        </div>
        <h4 style="font-size:0.9rem; font-weight:800; margin:0 0 0.65rem;">مصفوفة الصلاحيات</h4>
        ${renderPermMatrixHtml(selected, 'roleperm', { previewBoxId: 'sdRolePermPreviewBox' })}
        <div id="sdRoleModalErr" style="display:none; margin-top:0.65rem;"></div>
      `,
      footHtml: `
        <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>
        <button type="button" class="btn btn-primary" id="sdSaveRoleBtn">💾 ${isEdit ? 'حفظ الدور' : 'إنشاء الدور'}</button>
      `
    });

    document.getElementById('sdSaveRoleBtn')?.addEventListener('click', function () {
      withLoading(this, 'جاري الحفظ...', async () => {
        const errBox = document.getElementById('sdRoleModalErr');
        const permissions = Array.from(document.querySelectorAll('input[data-sd-perm-prefix="roleperm"]:checked')).map(cb => cb.value);
        try {
          await apiJson('/api/admin/roles', {
            method: 'POST',
            body: {
              id: isEdit ? r.id : undefined,
              name: document.getElementById('sdRoleName')?.value?.trim() || '',
              icon: document.getElementById('sdRoleIcon')?.value?.trim() || '🏷️',
              description: document.getElementById('sdRoleDesc')?.value?.trim() || '',
              permissions
            }
          });
          toast(isEdit ? 'تم تحديث الدور بنجاح ✅' : 'تم إنشاء الدور المخصص بنجاح ✅', 'success');
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          if (errBox) {
            errBox.style.display = 'flex';
            errBox.className = 'sd-alert is-danger';
            errBox.innerHTML = `<span>❌</span><div>${esc(formatArabicError(err))}</div>`;
          }
        }
      });
    });
  }

  function confirmDeleteRole(roleId) {
    const r = sdState.roles.find(x => x.id === roleId);
    if (!r) return;
    confirmModal({
      title: `حذف الدور: ${r.name}`,
      message: `هل تريد حذف الدور المخصص <strong>${esc(r.name)}</strong>؟ (لن يتم الحذف إذا كان مرتبطاً بأي مستخدم.)`,
      confirmText: 'حذف الدور',
      isDanger: true,
      onConfirm: async () => {
        try {
          await apiJson(`/api/admin/roles/${encodeURIComponent(roleId)}`, { method: 'DELETE' });
          toast('تم حذف الدور بنجاح', 'success');
          closeModal();
          await loadUsersAndRoles(true);
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  // ── Security Center: Sessions ──
  async function loadSessions(force = false) {
    const box = document.getElementById('sdSessionsContainer');
    if (!box) return;
    if (!force && sdState.loaded.sessions && sdState.sessions.length) {
      renderSessions();
      return;
    }
    try {
      const data = await apiJson('/api/admin/sessions');
      sdState.sessions = Array.isArray(data.sessions) ? data.sessions : [];
      sdState.loaded.sessions = true;
      renderSessions();
    } catch (err) {
      box.innerHTML = `<div class="sd-alert is-danger"><span>❌</span><div>${esc(formatArabicError(err, 'تعذر تحميل الجلسات النشطة'))}</div></div>`;
    }
  }

  function renderSessions() {
    const box = document.getElementById('sdSessionsContainer');
    const badge = document.getElementById('sdSessionsCountBadge');
    if (badge) badge.textContent = String(sdState.sessions.length);
    if (!box) return;
    if (!sdState.sessions.length) {
      box.innerHTML = '<div class="sd-empty">لا توجد جلسات نشطة مسجلة حالياً.</div>';
      return;
    }
    box.innerHTML = `
      <div class="sd-table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>المستخدم</th>
              <th>الجهاز / IP</th>
              <th>آخر نشاط</th>
              <th>الحالة</th>
              <th style="text-align:center;">إجراء</th>
            </tr>
          </thead>
          <tbody>
            ${sdState.sessions.map(s => `
              <tr>
                <td><strong>${esc(s.userName || '—')}</strong> <span class="sd-hint">(${esc(s.role || '')})</span></td>
                <td><code dir="ltr">${esc(s.deviceCode || '—')}</code><div class="sd-hint" dir="ltr">${esc(s.ipMeta || '')}</div></td>
                <td style="white-space:nowrap;">${esc(fmtDate(s.lastActivityAt))}</td>
                <td>${s.isCurrent ? '<span class="sd-badge is-success">جلستك الحالية</span>' : '<span class="sd-badge is-info">نشطة</span>'}</td>
                <td style="text-align:center;">
                  <button type="button" class="btn btn-xs btn-danger" onclick="SettingsDashboard.confirmTerminateSession('${esc(s.sessionId)}', ${Boolean(s.isCurrent)})">إنهاء</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function confirmTerminateSession(sessionId, isCurrent) {
    confirmModal({
      title: isCurrent ? 'إنهاء جلستك الحالية' : 'إنهاء جلسة نشطة',
      message: isCurrent
        ? 'سيتم تسجيل خروجك من هذا المتصفح فوراً. هل تريد المتابعة؟'
        : 'سيتم تسجيل خروج هذا الجهاز فوراً. هل أنت متأكد؟',
      confirmText: 'نعم، إنهاء الجلسة',
      isDanger: true,
      onConfirm: async () => {
        try {
          const data = await apiJson(`/api/admin/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
          toast(data.message || 'تم إنهاء الجلسة بنجاح', 'success');
          closeModal();
          if (data.loggedOutCurrent && typeof window.handleForcedLockout === 'function') {
            window.handleForcedLockout('SESSION_EXPIRED', 'revoked', 'تم إنهاء جلستك الحالية');
          } else {
            loadSessions(true);
            if (typeof window.loadTrustedDevices === 'function') window.loadTrustedDevices(true);
          }
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  function confirmRevokeAllSessions(includeCurrent) {
    confirmModal({
      title: includeCurrent ? 'تسجيل الخروج من جميع الأجهزة' : 'إنهاء الجلسات الأخرى',
      message: includeCurrent
        ? 'سيتم إنهاء <strong>جميع الجلسات النشطة بما فيها جهازك الحالي</strong> فوراً!'
        : 'سيتم تسجيل الخروج من جميع الأجهزة الأخرى مع إبقاء جلستك الحالية نشطة.',
      confirmText: includeCurrent ? 'خروج من الكل' : 'إنهاء الأخرى',
      isDanger: true,
      onConfirm: async () => {
        try {
          const data = await apiJson('/api/admin/sessions/revoke-all', {
            method: 'POST',
            body: { includeCurrent: Boolean(includeCurrent) }
          });
          toast(data.message || 'تم إنهاء الجلسات بنجاح', 'success');
          closeModal();
          if (data.loggedOutCurrent && typeof window.handleForcedLockout === 'function') {
            window.handleForcedLockout('SESSION_EXPIRED', 'revoked', 'تم تسجيل الخروج من جميع الأجهزة');
          } else {
            loadSessions(true);
          }
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  function confirmKickOtherDevices() {
    confirmModal({
      title: 'إنهاء جلسات الأجهزة الأخرى',
      message: 'سيتم إنهاء جلسات جميع الأجهزة الأخرى فوراً (مع بقائها معتمدة). هل تريد المتابعة؟',
      confirmText: 'نعم، إنهاء الجلسات',
      isDanger: false,
      onConfirm: async () => {
        closeModal();
        if (typeof window.kickAllOtherDevicesNow === 'function') {
          await window.kickAllOtherDevicesNow();
          loadSessions(true);
        }
      }
    });
  }

  function confirmRevokeAllDevices(includeCurrent) {
    confirmModal({
      title: 'إلغاء الثقة بجميع الأجهزة الأخرى',
      message: 'سيتم إلغاء الثقة بجميع الأجهزة الأخرى وإنهاء جلساتها فوراً وإلزامها بموافقة Telegram جديدة. هل تريد المتابعة؟',
      confirmText: 'نعم، إلغاء الثقة',
      isDanger: true,
      onConfirm: async () => {
        closeModal();
        try {
          const data = await apiJson('/api/admin/devices/revoke-all', {
            method: 'POST',
            body: { includeCurrent: Boolean(includeCurrent) }
          });
          toast(data.message || 'تم إلغاء الثقة بالأجهزة', 'success');
          if (data.loggedOutCurrent && typeof window.handleForcedLockout === 'function') {
            window.handleForcedLockout('DEVICE_REVOKED', 'revoked', 'تم إلغاء جميع الأجهزة');
          } else {
            if (typeof window.loadTrustedDevices === 'function') window.loadTrustedDevices(true);
            loadSessions(true);
          }
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  // ── Security Center: 2FA (TOTP) ──
  async function load2FAStatus(force = false) {
    const meBox = document.getElementById('sd2faStatusContainer');
    const tbody = document.getElementById('sd2faUsersTableBody');
    if (!meBox) return;
    if (!force && sdState.loaded.twoFA && sdState.twoFA) {
      render2FA(sdState.twoFA);
      return;
    }
    try {
      const data = await apiJson('/api/admin/2fa/status');
      sdState.twoFA = data;
      sdState.loaded.twoFA = true;
      render2FA(data);
    } catch (err) {
      meBox.innerHTML = `<div class="sd-alert is-danger"><span>❌</span><div>${esc(formatArabicError(err))}</div></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;">تعذر التحميل</td></tr>`;
    }
  }

  function render2FA(data) {
    const meBox = document.getElementById('sd2faStatusContainer');
    const tbody = document.getElementById('sd2faUsersTableBody');
    const me = data.me || {};
    if (meBox) {
      if (me.totpEnabled) {
        meBox.innerHTML = `
          <div class="sd-alert is-success" style="margin-bottom:0.9rem;">
            <span>✅</span>
            <div>
              <strong>المصادقة الثنائية (Google Authenticator) مفعّلة على حسابك.</strong>
              <div>تاريخ التفعيل: ${esc(fmtDate(me.totpEnabledAt))} | رموز الاسترداد المتبقية: <strong>${esc(me.recoveryCodesRemaining || 0)}</strong></div>
            </div>
          </div>
          <div style="display:flex; gap:0.55rem; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.open2FARegenerateRecoveryModal()">🔄 توليد رموز استرداد جديدة</button>
            <button type="button" class="btn btn-danger" onclick="SettingsDashboard.open2FADisableModal()">إلغاء تفعيل 2FA</button>
          </div>
        `;
      } else {
        meBox.innerHTML = `
          <div class="sd-alert is-info" style="margin-bottom:0.9rem;">
            <span>ℹ️</span>
            <div>
              <strong>المصادقة الثنائية غير مفعّلة على حسابك حالياً.</strong>
              <div>اربط تطبيق Google Authenticator أو Authy لإضافة رمز تحقق متجدد كل 30 ثانية.</div>
            </div>
          </div>
          <button type="button" class="btn btn-primary" onclick="SettingsDashboard.open2FASetupModal(this)">📱 بدء تفعيل المصادقة الثنائية (2FA)</button>
        `;
      }
    }

    if (tbody) {
      const users = Array.isArray(data.users) ? data.users : [];
      if (!users.length) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:1rem; color:var(--sd-text-muted);">لا تتوفر صلاحية عرض حالة المستخدمين الآخرين.</td></tr>`;
        return;
      }
      tbody.innerHTML = users.map(u => `
        <tr>
          <td><strong>${esc(u.name)}</strong></td>
          <td>${esc(getRoleObj(u.role).shortName || u.role)}</td>
          <td>${u.totpEnabled ? '<span class="sd-badge is-success">مفعّل</span>' : '<span class="sd-badge is-neutral">غير مفعّل</span>'}</td>
          <td>${u.totpEnabled ? esc(u.recoveryCodesRemaining || 0) : '—'}</td>
          <td style="text-align:center;">
            ${u.totpEnabled ? `<button type="button" class="btn btn-xs btn-warning" onclick="SettingsDashboard.confirmAdminReset2FA('${esc(u.id)}', '${esc(u.name)}')">إعادة تعيين</button>` : '—'}
          </td>
        </tr>
      `).join('');
    }
  }

  async function open2FASetupModal(btn) {
    await withLoading(btn, 'جاري التجهيز...', async () => {
      try {
        const data = await apiJson('/api/admin/2fa/setup', { method: 'POST', body: {} });
        openModal({
          title: '📱 تفعيل Google Authenticator (2FA)',
          closeOnBackdrop: false,
          bodyHtml: `
            <p class="sd-hint" style="font-size:0.84rem; margin-top:0;">
              1) امسح رمز QR أدناه بتطبيق Google Authenticator أو أدخل المفتاح يدوياً.
            </p>
            <div class="sd-qr-wrap">
              <div>${data.qrSvg || ''}</div>
              <div class="sd-manual-key">${esc(data.manualKey || '')}</div>
              <button type="button" class="btn btn-xs btn-secondary" onclick="SettingsDashboard.copyText('${esc(String(data.manualKey || '').replace(/\s+/g, ''))}', 'تم نسخ المفتاح السري')">📋 نسخ المفتاح</button>
            </div>
            <div class="sd-field">
              <label class="sd-label"><span class="sd-req">*</span> 2) أدخل رمز التحقق المكوّن من 6 أرقام للتأكيد:</label>
              <input type="text" inputmode="numeric" maxlength="6" id="sd2faConfirmCode" class="form-control" placeholder="123456" style="text-align:center; font-size:1.15rem; letter-spacing:0.3em; font-weight:800; direction:ltr;">
            </div>
            <div id="sd2faSetupErr" style="display:none; margin-top:0.6rem;"></div>
          `,
          footHtml: `
            <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>
            <button type="button" class="btn btn-primary" id="sd2faConfirmBtn">✅ تأكيد وتفعيل</button>
          `
        });

        document.getElementById('sd2faConfirmBtn')?.addEventListener('click', function () {
          withLoading(this, 'جاري التحقق...', async () => {
            const code = document.getElementById('sd2faConfirmCode')?.value?.trim() || '';
            const errBox = document.getElementById('sd2faSetupErr');
            try {
              const res = await apiJson('/api/admin/2fa/confirm', { method: 'POST', body: { code } });
              showRecoveryCodesModal(res.recoveryCodes || [], res.message);
              load2FAStatus(true);
            } catch (err) {
              if (errBox) {
                errBox.style.display = 'flex';
                errBox.className = 'sd-alert is-danger';
                errBox.innerHTML = `<span>❌</span><div>${esc(formatArabicError(err))}</div>`;
              }
            }
          });
        });
      } catch (err) {
        toast(formatArabicError(err), 'error');
      }
    });
  }

  function showRecoveryCodesModal(codes, message) {
    const joined = codes.join('\n');
    openModal({
      title: '🔐 رموز الاسترداد (احفظها الآن)',
      closeOnBackdrop: false,
      bodyHtml: `
        <div class="sd-alert is-warning" style="margin-bottom:0.8rem;">
          <span>⚠️</span><div>${esc(message || 'تظهر هذه الرموز مرة واحدة فقط! احتفظ بها في مكان آمن.')}</div>
        </div>
        <div class="sd-recovery-grid">
          ${codes.map(c => `<div class="sd-recovery-code">${esc(c)}</div>`).join('')}
        </div>
        <button type="button" class="btn btn-secondary btn-block" id="sdCopyAllRecoveryBtn">📋 نسخ جميع رموز الاسترداد</button>
      `,
      footHtml: `<button type="button" class="btn btn-primary" onclick="SettingsDashboard.closeModal()">حفظت الرموز بأمان</button>`
    });
    document.getElementById('sdCopyAllRecoveryBtn')?.addEventListener('click', () => copyText(joined, 'تم نسخ رموز الاسترداد'));
  }

  function open2FADisableModal() {
    openModal({
      title: 'إلغاء تفعيل المصادقة الثنائية',
      bodyHtml: `
        <p class="sd-hint" style="font-size:0.85rem;">أدخل رمز Google Authenticator المكوّن من 6 أرقام أو أحد رموز الاسترداد لتأكيد الإلغاء.</p>
        <div class="sd-field">
          <label class="sd-label">رمز التحقق أو رمز الاسترداد</label>
          <input type="text" id="sd2faDisableCode" class="form-control" placeholder="123456" dir="ltr" style="text-align:center;">
        </div>
        <label class="sd-perm-check" style="margin-top:0.35rem;">
          <input type="checkbox" id="sd2faDisableIsRecovery">
          <span>هذا رمز استرداد للطوارئ (Recovery Code)</span>
        </label>
        <div id="sd2faDisableErr" style="display:none; margin-top:0.65rem;"></div>
      `,
      footHtml: `
        <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>
        <button type="button" class="btn btn-danger" id="sd2faDisableConfirmBtn">تعطيل 2FA</button>
      `
    });
    document.getElementById('sd2faDisableConfirmBtn')?.addEventListener('click', function () {
      withLoading(this, 'جاري التعطيل...', async () => {
        const code = document.getElementById('sd2faDisableCode')?.value?.trim() || '';
        const isRecoveryCode = Boolean(document.getElementById('sd2faDisableIsRecovery')?.checked);
        const errBox = document.getElementById('sd2faDisableErr');
        try {
          const data = await apiJson('/api/admin/2fa/disable', { method: 'POST', body: { code, isRecoveryCode } });
          toast(data.message || 'تم إلغاء تفعيل 2FA', 'success');
          closeModal();
          load2FAStatus(true);
        } catch (err) {
          if (errBox) {
            errBox.style.display = 'flex';
            errBox.className = 'sd-alert is-danger';
            errBox.innerHTML = `<span>❌</span><div>${esc(formatArabicError(err))}</div>`;
          }
        }
      });
    });
  }

  function open2FARegenerateRecoveryModal() {
    openModal({
      title: '🔄 توليد رموز استرداد جديدة',
      bodyHtml: `
        <div class="sd-alert is-warning" style="margin-bottom:0.8rem;"><span>⚠️</span><div>توليد رموز جديدة سيُبطل جميع رموز الاسترداد القديمة فوراً.</div></div>
        <div class="sd-field">
          <label class="sd-label">أدخل رمز التحقق (6 أرقام)</label>
          <input type="text" inputmode="numeric" maxlength="6" id="sd2faRegenCode" class="form-control" placeholder="123456" dir="ltr" style="text-align:center;">
        </div>
        <div id="sd2faRegenErr" style="display:none; margin-top:0.65rem;"></div>
      `,
      footHtml: `
        <button type="button" class="btn btn-secondary" onclick="SettingsDashboard.closeModal()">إلغاء</button>
        <button type="button" class="btn btn-primary" id="sd2faRegenBtn">توليد رموز جديدة</button>
      `
    });
    document.getElementById('sd2faRegenBtn')?.addEventListener('click', function () {
      withLoading(this, 'جاري التوليد...', async () => {
        const code = document.getElementById('sd2faRegenCode')?.value?.trim() || '';
        const errBox = document.getElementById('sd2faRegenErr');
        try {
          const data = await apiJson('/api/admin/2fa/regenerate-recovery', { method: 'POST', body: { code } });
          showRecoveryCodesModal(data.recoveryCodes || [], data.message);
          load2FAStatus(true);
        } catch (err) {
          if (errBox) {
            errBox.style.display = 'flex';
            errBox.className = 'sd-alert is-danger';
            errBox.innerHTML = `<span>❌</span><div>${esc(formatArabicError(err))}</div>`;
          }
        }
      });
    });
  }

  function confirmAdminReset2FA(userId, userName) {
    confirmModal({
      title: `إعادة تعيين 2FA: ${userName}`,
      message: `سيتم إلغاء تفعيل المصادقة الثنائية للمستخدم <strong>${esc(userName)}</strong> ليتمكن من ربط هاتف جديد. هل أنت متأكد؟`,
      confirmText: 'إعادة تعيين',
      isDanger: true,
      onConfirm: async () => {
        try {
          const data = await apiJson(`/api/admin/2fa/admin-reset/${encodeURIComponent(userId)}`, { method: 'POST', body: {} });
          toast(data.message || 'تم إعادة تعيين 2FA', 'success');
          closeModal();
          load2FAStatus(true);
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  // ── Security Center: Telegram OTP ──
  function renderTelegramOtpUsersTable() {
    const tbody = document.getElementById('sdTelegramOtpUsersTableBody');
    if (!tbody) return;
    if (!Array.isArray(sdState.users) || sdState.users.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--sd-text-muted); padding:1rem;">لا يوجد مستخدمون مسجلون حالياً.</td></tr>`;
      return;
    }
    const canManage = hasPerm('security.manage_telegram_otp') || hasPerm('users.edit');
    const isSelfSuper = Boolean(window.currentUser && window.currentUser.isSuperAdmin);
    tbody.innerHTML = sdState.users.map(u => {
      const r = getRoleObj(u.role);
      const isEnabled = u.telegramLoginOtpEnabled !== false;
      const isProtected = Boolean(u.isSuperAdmin && !isSelfSuper);
      const disabled = !canManage || isProtected;
      const tgInfo = u.telegramChatId
        ? `<code dir="ltr">${esc(u.telegramChatId)}</code>`
        : `<span class="sd-badge is-neutral">المعرّف العام</span>`;
      return `
        <tr>
          <td><strong>${esc(u.name)}</strong>${u.isSuperAdmin ? ' <span class="sd-badge is-warning">🛡️ محمي</span>' : ''}</td>
          <td><span class="sd-badge is-info">${esc(r.icon || '👤')} ${esc(u.roleName || r.shortName || r.name)}</span></td>
          <td>${tgInfo}</td>
          <td style="text-align:center;">
            <label class="switch-toggle-wrap" title="${disabled ? 'غير مصرح بالتعديل' : (isEnabled ? 'إلغاء كود تيليجرام لهذا المستخدم' : 'تفعيل كود تيليجرام لهذا المستخدم')}">
              <input type="checkbox" ${isEnabled ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="SettingsDashboard.toggleUserTelegramOtp('${esc(u.id)}', this.checked, this)">
              <span class="toggle-slider"></span>
            </label>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function toggleUserTelegramOtp(userId, enabled, checkboxEl) {
    if (checkboxEl) checkboxEl.disabled = true;
    try {
      const data = await apiJson(`/api/admin/telegram-otp/user/${encodeURIComponent(userId)}`, {
        method: 'POST',
        body: { enabled: Boolean(enabled) }
      });
      if (data && data.user) {
        const idx = sdState.users.findIndex(u => u.id === userId);
        if (idx !== -1) sdState.users[idx] = { ...sdState.users[idx], ...data.user };
      }
      renderUsers();
      renderTelegramOtpUsersTable();
      toast(data.message || (enabled ? 'تم تفعيل كود تيليجرام للمستخدم' : 'تم إلغاء كود تيليجرام للمستخدم'), 'success');
    } catch (err) {
      if (checkboxEl) checkboxEl.checked = !enabled;
      toast(formatArabicError(err, 'تعذر تحديث إعداد Telegram OTP للمستخدم'), 'error');
    } finally {
      if (checkboxEl) checkboxEl.disabled = false;
    }
  }

  async function loadTelegramOtpTokens(force = false) {
    const tbody = document.getElementById('sdOtpTokensTableBody');
    if (!tbody) return;
    if (!force && sdState.loaded.otp && sdState.otpTokens.length) {
      renderOtpTokens();
      return;
    }
    try {
      const data = await apiJson('/api/admin/telegram-otp/tokens');
      sdState.otpTokens = Array.isArray(data.tokens) ? data.tokens : [];
      sdState.loaded.otp = true;
      renderOtpTokens();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--sd-danger); padding:1rem;">${esc(formatArabicError(err))}</td></tr>`;
    }
  }

  function renderOtpTokens() {
    const tbody = document.getElementById('sdOtpTokensTableBody');
    if (!tbody) return;
    if (!sdState.otpTokens.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--sd-text-muted); padding:1.25rem;">لا توجد طلبات تحقق مسجلة حالياً.</td></tr>`;
      return;
    }
    const statusMap = {
      pending: ['is-warning', 'معلّق'],
      active: ['is-warning', 'نشط'],
      used: ['is-success', 'مُستخدم'],
      verified: ['is-success', 'مؤكد'],
      revoked: ['is-danger', 'مُبطل'],
      expired: ['is-neutral', 'منتهي']
    };
    tbody.innerHTML = sdState.otpTokens.map(t => {
      const st = String(t.status || 'pending').toLowerCase();
      const [cls, lbl] = statusMap[st] || ['is-neutral', st];
      const canRevoke = st === 'pending' || st === 'active';
      return `
        <tr>
          <td><code dir="ltr">${esc(t.otpId || t.id || '—')}</code></td>
          <td>${esc(t.userName || t.userId || '—')}</td>
          <td>${esc(t.actionLabel || t.action || '—')}</td>
          <td><span class="sd-badge ${cls}">${esc(lbl)}</span></td>
          <td style="white-space:nowrap;">${esc(fmtDate(t.expiresAt))}</td>
          <td style="text-align:center;">
            ${canRevoke ? `<button type="button" class="btn btn-xs btn-danger" onclick="SettingsDashboard.revokeTelegramOtp('${esc(t.otpId || t.id)}')">إبطال</button>` : '—'}
          </td>
        </tr>
      `;
    }).join('');
  }

  async function requestTelegramOtp(btn) {
    const userId = document.getElementById('sdOtpTargetUserSelect')?.value || undefined;
    const actionLabel = document.getElementById('sdOtpActionLabel')?.value?.trim() || 'تحقق أمني إضافي عبر Telegram';
    await withLoading(btn, 'جاري الإرسال...', async () => {
      try {
        const data = await apiJson('/api/admin/telegram-otp/request', {
          method: 'POST',
          body: { userId, action: 'manual_security_check', actionLabel }
        });
        toast(data.message || 'تم إنشاء طلب التحقق', data.telegramSent ? 'success' : 'warning');
        loadTelegramOtpTokens(true);
      } catch (err) {
        toast(formatArabicError(err), 'error');
      }
    });
  }

  function revokeTelegramOtp(otpId) {
    confirmModal({
      title: 'إبطال رابط التحقق',
      message: `هل تريد إبطال طلب التحقق <code>${esc(otpId)}</code> فوراً؟`,
      confirmText: 'إبطال الرابط',
      isDanger: true,
      onConfirm: async () => {
        try {
          const data = await apiJson(`/api/admin/telegram-otp/${encodeURIComponent(otpId)}/revoke`, { method: 'POST', body: {} });
          toast(data.message || 'تم إبطال الرابط', 'success');
          closeModal();
          loadTelegramOtpTokens(true);
        } catch (err) {
          toast(formatArabicError(err), 'error');
        }
      }
    });
  }

  // ── Security Center: Save Policies ONLY (doesn't touch users array) ──
  async function saveSecurityPolicies(btn) {
    const alertBox = document.getElementById('pinSettingsAlertMsg');
    await withLoading(btn, 'جاري الحفظ...', async () => {
      try {
        const payload = {
          pinLockEnabled: Boolean(document.getElementById('chkPinLockEnabled')?.checked),
          deviceLockEnabled: Boolean(document.getElementById('chkDeviceLockEnabled')?.checked),
          hideCostsFromCashier: Boolean(document.getElementById('chkHideCostsFromCashier')?.checked),
          require2FAForAll: Boolean(document.getElementById('chkRequire2FAForAll')?.checked),
          require2FAForAdmins: Boolean(document.getElementById('chkRequire2FAForAdmins')?.checked),
          pinMinLength: parseInt(document.getElementById('secPinMinLength')?.value, 10) || 4,
          maxLoginAttempts: parseInt(document.getElementById('secMaxLoginAttempts')?.value, 10) || 5,
          lockoutMinutes: parseInt(document.getElementById('secLockoutMinutes')?.value, 10) || 10,
          sessionIdleTimeoutMinutes: parseInt(document.getElementById('secSessionIdleMinutes')?.value, 10) || 30,
          sessionAbsoluteTimeoutHours: parseInt(document.getElementById('secSessionAbsHours')?.value, 10) || 12,
          approvalExpiryMinutes: parseInt(document.getElementById('secApprovalExpiryMinutes')?.value, 10) || 15,
          telegramOtpEnabled: Boolean(document.getElementById('chkTelegramOtpEnabled')?.checked),
          telegramLoginOtpEnabled: Boolean(document.getElementById('chkTelegramLoginOtpEnabled')?.checked),
          telegramOtpTtlMinutes: parseInt(document.getElementById('secTelegramOtpTtlMinutes')?.value, 10) || 5,
          telegramOtpDeleteMessage: Boolean(document.getElementById('chkTelegramOtpDeleteMessage')?.checked)
        };
        const data = await apiJson('/api/admin/users', { method: 'POST', body: payload });
        setDirty('policies', false);
        sdState.policy = { ...sdState.policy, ...payload };
        if (alertBox) {
          alertBox.style.display = 'block';
          alertBox.style.background = 'var(--adm-success-soft, #ecfdf5)';
          alertBox.style.color = 'var(--adm-success-text, #059669)';
          alertBox.style.border = '1px solid var(--adm-success-border, #86efac)';
          alertBox.textContent = '✅ تم حفظ سياسات الأمان والتحقق بنجاح!';
        }
        if (data.settingsUpdatedAt) {
          const textEl = document.getElementById('sdLastUpdatedText');
          if (textEl) textEl.textContent = `آخر تحديث: ${fmtDate(data.settingsUpdatedAt)}${data.settingsUpdatedBy ? ' • ' + data.settingsUpdatedBy : ''}`;
        }
        toast('تم حفظ سياسات الأمان بنجاح ✅', 'success');
      } catch (err) {
        const msg = formatArabicError(err, 'تعذر حفظ السياسات');
        if (alertBox) {
          alertBox.style.display = 'block';
          alertBox.style.background = 'var(--adm-danger-soft, #fef2f2)';
          alertBox.style.color = 'var(--adm-danger-text, #dc2626)';
          alertBox.style.border = '1px solid var(--adm-danger-border, #fca5a5)';
          alertBox.textContent = '❌ ' + msg;
        }
        toast(msg, 'error');
      }
    });
  }

  async function loadSecurityMiniLogs() {
    const tbody = document.getElementById('sdSecurityMiniLogsBody');
    if (!tbody) return;
    try {
      const data = await apiJson('/api/admin/audit-logs?category=security');
      const logs = (data.logs || []).slice(0, 12);
      if (!logs.length) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:1rem; color:var(--sd-text-muted);">لا توجد أحداث أمنية حديثة.</td></tr>';
        return;
      }
      tbody.innerHTML = logs.map(l => `
        <tr>
          <td style="white-space:nowrap;">${esc(fmtDate(l.timestamp))}</td>
          <td><strong>${esc(l.actorName || '—')}</strong></td>
          <td><span class="sd-badge is-info">${esc(l.action || '')}</span></td>
          <td style="font-size:0.76rem; color:var(--sd-text-muted); max-width:220px; word-break:break-word;">${l.details ? esc(JSON.stringify(l.details)) : '—'}</td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--sd-danger); padding:1rem;">${esc(formatArabicError(err))}</td></tr>`;
    }
  }

  function filterAuditCategory(cat) {
    const sel = document.getElementById('auditLogCategoryFilter');
    if (sel) sel.value = cat;
    if (typeof window.loadAuditLogs === 'function') window.loadAuditLogs(true);
  }

  // ── Danger Zone Reset Sales with Custom Modal ──
  function confirmResetSalesModal() {
    const input = document.getElementById('resetConfirmInput');
    const resultBox = document.getElementById('resetSalesResult');
    const btn = document.getElementById('btnResetSales');
    const phrase = (input?.value || '').trim();
    if (phrase !== 'تأكيد الحذف') {
      if (input) {
        input.focus();
        input.style.borderColor = '#dc2626';
        input.style.boxShadow = '0 0 0 3px rgba(220,38,38,0.22)';
        setTimeout(() => { input.style.borderColor = ''; input.style.boxShadow = ''; }, 1500);
      }
      toast('⚠️ يجب كتابة عبارة "تأكيد الحذف" بالضبط للمتابعة', 'warning');
      return;
    }

    confirmModal({
      title: '⚠️ تحذير نهائي: إعادة تعيين المبيعات',
      message: 'سيتم حذف <strong>جميع الفواتير وسندات القبض</strong> وتصفير الإحصائيات المالية بشكل نهائي لا يمكن التراجع عنه.<br>لن تتأثر المنتجات أو الإعدادات.<br><br>هل أنت متأكد تماماً من المتابعة؟',
      confirmText: 'نعم، حذف المبيعات نهائياً',
      cancelText: 'تراجع وإلغاء',
      isDanger: true,
      onConfirm: async () => {
        closeModal();
        await withLoading(btn, 'جاري الحذف...', async () => {
          try {
            const data = await apiJson('/api/reset-sales', {
              method: 'POST',
              body: { confirmPhrase: 'تأكيد الحذف' }
            });
            if (typeof window.state !== 'undefined') {
              window.state.invoices = [];
              window.state.receipts = [];
            }
            if (typeof window.renderInvoicesTable === 'function') window.renderInvoicesTable();
            if (typeof window.loadDashboard === 'function') window.loadDashboard();
            if (typeof window.renderReceiptsTable === 'function') window.renderReceiptsTable();
            if (input) input.value = '';
            if (resultBox) {
              resultBox.style.display = 'block';
              resultBox.style.background = 'var(--adm-success-soft, #d1fae5)';
              resultBox.style.color = 'var(--adm-success-text, #065f46)';
              resultBox.textContent = `✅ ${data.message || 'تم إعادة تعيين بيانات المبيعات والإحصائيات بنجاح.'}`;
            }
            toast('تم إعادة تعيين المبيعات والإحصائيات بنجاح', 'success');
          } catch (err) {
            const msg = formatArabicError(err, 'تعذر إعادة تعيين المبيعات');
            if (resultBox) {
              resultBox.style.display = 'block';
              resultBox.style.background = 'var(--adm-danger-soft, #fee2e2)';
              resultBox.style.color = 'var(--adm-danger-text, #991b1b)';
              resultBox.textContent = `❌ ${msg}`;
            }
            toast(msg, 'error');
          }
        });
      }
    });
  }

  function updateDevicesBadge(summary) {
    const badge = document.getElementById('sdNavBadgeDevices');
    if (!badge || !summary) return;
    const pending = Number(summary.pending || 0);
    if (pending > 0) {
      badge.textContent = `${pending} معلّق`;
      badge.className = 'sd-nav-badge is-warn';
    } else {
      badge.textContent = String(summary.approved || 0);
      badge.className = 'sd-nav-badge is-ok';
    }
  }

  function updateBackupsBadge(count) {
    const badge = document.getElementById('sdNavBadgeBackups');
    if (!badge) return;
    badge.textContent = String(count || 0);
    badge.className = `sd-nav-badge ${count > 0 ? 'is-ok' : 'is-neutral'}`;
  }

  window.SettingsDashboard = {
    onSettingsOpened,
    switchSection,
    switchSubTab,
    saveActiveSection,
    discardDirtyChanges,
    requestLockSettings,
    updateSettingsMetaUI,
    updateLogoPreview,
    toggleSecretInput,
    saveGeneralSettings,
    saveTelegramSettings,
    testTelegram,
    setupWebhook,
    saveNotificationSettings,
    sendDailySummaryTelegram,
    sendChecksDueTelegram,
    saveAutomationSettings,
    saveIntegrationSettings,
    refreshIntegrations,
    loadSystemInfo,
    loadUsersAndRoles,
    renderUsersList,
    openUserModal,
    openResetPinModal,
    toggleUserActive,
    confirmDeleteUser,
    openUserActivityModal,
    openCopyPermissionsModal,
    applyCopyFromUserInModal,
    openRoleModal,
    confirmDeleteRole,
    toggleGroupPerms,
    toggleAllTreePerms,
    expandCollapsePermTree,
    filterPermTree,
    refreshPermCounters,
    previewPermissionsBeforeSave,
    applyRBACNavHints,
    loadSessions,
    confirmTerminateSession,
    confirmRevokeAllSessions,
    confirmKickOtherDevices,
    confirmRevokeAllDevices,
    load2FAStatus,
    open2FASetupModal,
    open2FADisableModal,
    open2FARegenerateRecoveryModal,
    confirmAdminReset2FA,
    loadTelegramOtpTokens,
    renderTelegramOtpUsersTable,
    toggleUserTelegramOtp,
    requestTelegramOtp,
    revokeTelegramOtp,
    saveSecurityPolicies,
    filterAuditCategory,
    confirmResetSalesModal,
    updateDevicesBadge,
    updateBackupsBadge,
    copyText,
    openModal,
    closeModal,
    confirmModal,
    clearAllDirty
  };
})();
