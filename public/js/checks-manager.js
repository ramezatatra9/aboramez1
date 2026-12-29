/* ============================================================
   مدير الشيكات وصورها المضغوطة بصيغة WebP
   معرض أبو رامز - لوحة التحكم
   ============================================================ */
(function () {
  'use strict';

  const _esc = (val) => {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(String(val ?? ''));
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const _toast = (msg, type = 'info') => {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
    else console.log(`[${type}] ${msg}`);
  };

  const _cur = () => (window.state && window.state.settings && window.state.settings.currency) || 'شيكل';

  const _fmtBytes = (bytes) => {
    const b = Number(bytes) || 0;
    if (b <= 0) return '0 KB';
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  };

  // الحالة الداخلية لمدير الشيكات
  const chkState = {
    // شيكات السند الجديد قيد الإنشاء
    draftChecks: [],
    // حالة النافذة المنبثقة
    modalMode: 'create', // 'create' | 'attach'
    targetReceiptId: null,
    targetReceiptLabel: '',
    targetCustomerName: '',
    targetPaymentMethod: 'check',
    targetTotalAmount: 0,
    targetCashAmount: 0,
    targetCheckAmount: 0,
    isMandatory: true,
    workingChecks: [],
    onConfirmCreate: null,
    isSaving: false,
    // حالة عارض الصور المكبر
    lightbox: {
      items: [],
      index: 0,
      zoom: 1,
      rotate: 0,
      title: ''
    },
    // قائمة السندات الجديدة الناقصة لصور الشيكات
    pendingQueue: []
  };

  function makeEmptyCheck(defaultAmount = '') {
    return {
      id: `CHK-${Date.now()}-${Math.round(Math.random() * 1e5)}`,
      checkNumber: '',
      bankName: '',
      dueDate: '',
      amount: defaultAmount !== '' && Number(defaultAmount) > 0 ? String(defaultAmount) : '',
      notes: '',
      fileName: '',
      thumbFileName: '',
      imageUrl: '',
      thumbUrl: '',
      inlineDataUrl: '',
      thumbDataUrl: '',
      sizeBytes: 0,
      originalSizeBytes: 0,
      width: 0,
      height: 0,
      format: 'webp',
      uploading: false,
      error: ''
    };
  }

  // ==========================================================
  // ضغط وتصغير صورة الشيك داخل المتصفح وتحويلها إلى WebP فائق الخفة
  // ==========================================================
  function compressCheckImageClient(file, maxDim = 1280, quality = 0.72) {
    return new Promise((resolve) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        return resolve({ file, originalBytes: file ? file.size : 0 });
      }
      const originalBytes = file.size || 0;
      const reader = new FileReader();
      reader.onerror = () => resolve({ file, originalBytes });
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => resolve({ file, originalBytes });
        img.onload = async () => {
          const canvasEncode = (dim, q, mime, ext) => new Promise((res) => {
            let w = img.width || 1;
            let h = img.height || 1;
            if (w > h && w > dim) {
              h = Math.round((h * dim) / w);
              w = dim;
            } else if (h >= w && h > dim) {
              w = Math.round((w * dim) / h);
              h = dim;
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob((blob) => res(blob ? { blob, ext, w, h } : null), mime, q);
          });

          let out = await canvasEncode(maxDim, quality, 'image/webp', '.webp');
          if (!out || out.blob.type !== 'image/webp') {
            out = await canvasEncode(maxDim, quality, 'image/jpeg', '.jpg');
          }
          if (out && out.blob.size > 160 * 1024) {
            const tighter = await canvasEncode(1080, 0.56, out.blob.type, out.ext);
            if (tighter && tighter.blob.size < out.blob.size) out = tighter;
          }
          if (!out || !out.blob) return resolve({ file, originalBytes });
          const baseName = (file.name || 'check').replace(/\.[^/.]+$/, '');
          const compressed = new File([out.blob], `${baseName}${out.ext}`, {
            type: out.blob.type || 'image/webp',
            lastModified: Date.now()
          });
          resolve({ file: compressed, originalBytes });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ==========================================================
  // التحكم بحقول نموذج سند القبض (كاش / تحويل / شيك / مختلط)
  // ==========================================================
  function getReceiptPaymentInfo() {
    const methodEl = document.getElementById('rcpPaymentMethod');
    const amountEl = document.getElementById('rcpAmount');
    const cashEl = document.getElementById('rcpCashAmount');
    const checkEl = document.getElementById('rcpCheckAmount');
    const method = (methodEl ? methodEl.value : 'cash') || 'cash';
    const total = parseFloat(amountEl ? amountEl.value : 0) || 0;
    let cashAmount = 0;
    let checkAmount = 0;
    if (method === 'cash') {
      cashAmount = total;
    } else if (method === 'check') {
      checkAmount = total;
    } else if (method === 'mixed') {
      cashAmount = Math.max(0, parseFloat(cashEl ? cashEl.value : 0) || 0);
      checkAmount = Math.max(0, parseFloat(checkEl ? checkEl.value : 0) || 0);
    }
    return { method, total, cashAmount, checkAmount, involvesChecks: method === 'check' || method === 'mixed' };
  }

  function handleReceiptPaymentMethodChange() {
    const method = (document.getElementById('rcpPaymentMethod')?.value) || 'cash';
    const total = parseFloat(document.getElementById('rcpAmount')?.value) || 0;
    const splitBox = document.getElementById('rcpMixedSplitBox');
    const banner = document.getElementById('rcpCheckAttachBanner');
    const cashEl = document.getElementById('rcpCashAmount');
    const checkEl = document.getElementById('rcpCheckAmount');

    if (splitBox) {
      if (method === 'mixed') {
        splitBox.style.display = 'block';
        const curCash = parseFloat(cashEl?.value) || 0;
        const curCheck = parseFloat(checkEl?.value) || 0;
        if (total > 0 && (curCash + curCheck === 0 || Math.abs((curCash + curCheck) - total) > 0.01)) {
          if (checkEl) checkEl.value = total;
          if (cashEl) cashEl.value = 0;
        }
      } else {
        splitBox.style.display = 'none';
      }
    }

    if (banner) {
      banner.style.display = (method === 'check' || method === 'mixed') ? 'flex' : 'none';
    }
    renderReceiptCheckBanner();
  }

  function handleReceiptMixedSplitInput(changedField) {
    const totalEl = document.getElementById('rcpAmount');
    const cashEl = document.getElementById('rcpCashAmount');
    const checkEl = document.getElementById('rcpCheckAmount');
    const total = parseFloat(totalEl?.value) || 0;
    const cash = Math.max(0, parseFloat(cashEl?.value) || 0);
    const check = Math.max(0, parseFloat(checkEl?.value) || 0);

    if (changedField === 'total') {
      if (total >= cash) {
        if (checkEl) checkEl.value = parseFloat((total - cash).toFixed(2));
      } else {
        if (cashEl) cashEl.value = total;
        if (checkEl) checkEl.value = 0;
      }
    } else if (changedField === 'cash') {
      if (total > 0 && cash <= total) {
        if (checkEl) checkEl.value = parseFloat((total - cash).toFixed(2));
      } else if (cash > total) {
        if (totalEl) totalEl.value = parseFloat((cash + check).toFixed(2));
      }
    } else if (changedField === 'check') {
      if (total > 0 && check <= total) {
        if (cashEl) cashEl.value = parseFloat((total - check).toFixed(2));
      } else if (check > total) {
        if (totalEl) totalEl.value = parseFloat((cash + check).toFixed(2));
      }
    }

    if (typeof window.handleReceiptAmountChange === 'function' && changedField !== 'total') {
      window.handleReceiptAmountChange(document.getElementById('rcpAmount')?.value || '0');
    }
    renderReceiptCheckBanner();
  }

  function renderReceiptCheckBanner() {
    const banner = document.getElementById('rcpCheckAttachBanner');
    if (!banner) return;
    const info = getReceiptPaymentInfo();
    if (!info.involvesChecks) {
      banner.style.display = 'none';
      return;
    }
    banner.style.display = 'flex';
    const valid = chkState.draftChecks.filter(c => c && (c.imageUrl || c.fileName || c.inlineDataUrl));
    const isReady = valid.length > 0;
    banner.classList.toggle('is-ready', isReady);

    const cur = _cur();
    const checkAmtLabel = info.checkAmount > 0 ? ` (${info.checkAmount.toLocaleString('en-US')} ${cur})` : '';
    const thumbsHtml = valid.map((c, idx) =>
      `<img class="rcp-banner-thumb" src="${_esc(c.thumbUrl || c.imageUrl || c.inlineDataUrl)}" alt="شيك ${idx + 1}" title="معاينة الشيك" onclick="window.checksManager.openDraftLightbox(${idx})">`
    ).join('');

    banner.innerHTML = `
      <div class="rcp-check-banner-info">
        <strong>${isReady ? `✅ تم إرفاق (${valid.length}) صورة شيك جاهزة للحفظ${checkAmtLabel}` : `⚠️ إجباري: يجب رفع صورة كل شيك قبل حفظ السند${checkAmtLabel}`}</strong>
        <span>${isReady ? 'الصور مضغوطة بصيغة WebP خفيفة جداً وآمنة.' : 'عند الضغط على حفظ ستظهر نافذة رفع صور الشيكات الإجبارية تلقائياً.'}</span>
      </div>
      <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
        ${thumbsHtml ? `<div class="rcp-check-banner-thumbs">${thumbsHtml}</div>` : ''}
        <button type="button" class="btn btn-sm ${isReady ? 'btn-success' : 'btn-warning'}" onclick="window.checksManager.openForNewReceipt()">
          <span>${isReady ? '✏️ تعديل الشيكات' : '📸 رفع صور الشيكات الآن'}</span>
        </button>
      </div>
    `;
  }

  function getDraftChecks() {
    return chkState.draftChecks
      .filter(c => c && (c.imageUrl || c.fileName || c.inlineDataUrl))
      .map(c => ({
        id: c.id,
        checkNumber: c.checkNumber,
        bankName: c.bankName,
        dueDate: c.dueDate,
        amount: parseFloat(c.amount) || 0,
        notes: c.notes,
        fileName: c.fileName,
        thumbFileName: c.thumbFileName,
        imageUrl: c.imageUrl,
        thumbUrl: c.thumbUrl,
        ...(c.inlineDataUrl ? { inlineDataUrl: c.inlineDataUrl } : {}),
        ...(c.thumbDataUrl ? { thumbDataUrl: c.thumbDataUrl } : {}),
        sizeBytes: c.sizeBytes,
        originalSizeBytes: c.originalSizeBytes,
        width: c.width,
        height: c.height,
        format: c.format
      }));
  }

  function clearDraftChecks() {
    chkState.draftChecks = [];
    const cashEl = document.getElementById('rcpCashAmount');
    const checkEl = document.getElementById('rcpCheckAmount');
    if (cashEl) cashEl.value = '';
    if (checkEl) checkEl.value = '';
    handleReceiptPaymentMethodChange();
  }

  // ==========================================================
  // فتح النافذة المنبثقة الإجبارية للشيكات (إنشاء سند جديد / إرفاق لسند موجود)
  // ==========================================================
  function ensureModalExists() {
    if (document.getElementById('checkUploadModal')) return;

    const modalHtml = `
      <div class="modal-backdrop" id="checkUploadModal" style="z-index: 9990;">
        <div class="modal-card">
          <div class="modal-header" style="background:#fffbeb; border-bottom:1.5px solid #fde68a;">
            <div style="display:flex;align-items:center;gap:0.65rem;flex-wrap:wrap;">
              <span style="font-size:1.45rem;">🧾</span>
              <div>
                <h3 id="chkModalTitle" style="margin:0;font-size:1.1rem;font-weight:900;color:#0f172a;">إرفاق صور الشيكات (ضغط WebP تلقائي)</h3>
                <div id="chkModalSubtitle" style="font-size:0.78rem;color:#64748b;">تتحول الصور تلقائياً إلى صيغة WebP بحجم صغير جداً للحفاظ على سرعة النظام</div>
              </div>
              <span id="chkModalPolicyBadge" class="chk-policy-badge is-mandatory">🔒 إجباري لهذا السند</span>
            </div>
            <button type="button" class="close-btn" onclick="window.checksManager.closeModal()">✕</button>
          </div>
          <div class="modal-body">
            <div id="chkModalSummary" class="chk-modal-summary"></div>
            <div id="chkModalList"></div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-top:0.5rem;">
              <button type="button" class="btn btn-secondary" onclick="window.checksManager.addCheckRow()">
                <span>➕ إضافة شيك آخر</span>
              </button>
              <span style="font-size:0.76rem;color:#64748b;">💡 يمكنك التصوير مباشرة بالكاميرا أو سحب وإفلات الصورة — كل شيك يُضغط غالباً إلى 30–80 KB فقط!</span>
            </div>
            <div id="chkModalTotalsBar" class="chk-totals-bar" style="display:none;"></div>
          </div>
          <div class="modal-footer" style="display:flex;justify-content:space-between;align-items:center;gap:0.65rem;flex-wrap:wrap;background:#fff;border-top:1px solid #e2e8f0;">
            <button type="button" class="btn btn-secondary" onclick="window.checksManager.closeModal()">إلغاء</button>
            <button type="button" class="btn btn-success btn-lg" id="btnConfirmChecksModal" onclick="window.checksManager.confirmModal()">
              <span>✅ اعتماد صور الشيكات والمتابعة</span>
            </button>
          </div>
        </div>
      </div>

      <div class="modal-backdrop" id="checkLightboxModal" onclick="if(event.target===this) window.checksManager.closeLightbox()">
        <div class="modal-card">
          <div class="chk-lb-header">
            <div style="display:flex;align-items:center;gap:0.6rem;">
              <span style="font-size:1.2rem;">🔍</span>
              <div>
                <div id="chkLbTitle" style="font-weight:800;font-size:0.98rem;">معاينة صورة الشيك</div>
                <div id="chkLbCounter" style="font-size:0.75rem;color:#94a3b8;">1 / 1</div>
              </div>
            </div>
            <button type="button" class="close-btn" style="color:#f8fafc;background:#1e293b;" onclick="window.checksManager.closeLightbox()">✕</button>
          </div>
          <div class="chk-lb-stage">
            <img id="chkLbImg" src="" alt="صورة الشيك">
          </div>
          <div class="chk-lb-controls">
            <div id="chkLbMeta" class="chk-lb-meta"></div>
            <div class="chk-lb-btns">
              <button type="button" class="chk-lb-btn" id="chkLbPrev" onclick="window.checksManager.stepLightbox(-1)">◀ السابق</button>
              <button type="button" class="chk-lb-btn" id="chkLbNext" onclick="window.checksManager.stepLightbox(1)">التالي ▶</button>
              <button type="button" class="chk-lb-btn" onclick="window.checksManager.zoomLightbox(0.25)">تكبير +</button>
              <button type="button" class="chk-lb-btn" onclick="window.checksManager.zoomLightbox(-0.25)">تصغير -</button>
              <button type="button" class="chk-lb-btn" onclick="window.checksManager.rotateLightbox()">↻ تدوير</button>
              <button type="button" class="chk-lb-btn" onclick="window.checksManager.resetLightboxView()">إعادة ضبط</button>
              <a id="chkLbDownload" class="chk-lb-btn" download="check.webp" style="text-decoration:none;background:#059669;border-color:#059669;">⬇ تحميل</a>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHtml);

    document.addEventListener('keydown', (e) => {
      const lb = document.getElementById('checkLightboxModal');
      if (!lb || !lb.classList.contains('active')) return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') stepLightbox(1);
      else if (e.key === 'ArrowRight') stepLightbox(-1);
    });
  }

  function openForNewReceipt(onConfirmCreate = null) {
    ensureModalExists();
    const info = getReceiptPaymentInfo();
    const custName = (document.getElementById('rcpCustomerName')?.value || '').trim() || 'الزبون';

    chkState.modalMode = 'create';
    chkState.targetReceiptId = null;
    chkState.targetReceiptLabel = 'سند قبض جديد';
    chkState.targetCustomerName = custName;
    chkState.targetPaymentMethod = info.method;
    chkState.targetTotalAmount = info.total;
    chkState.targetCashAmount = info.cashAmount;
    chkState.targetCheckAmount = info.checkAmount;
    chkState.isMandatory = true;
    chkState.onConfirmCreate = typeof onConfirmCreate === 'function' ? onConfirmCreate : null;
    chkState.workingChecks = chkState.draftChecks.length > 0
      ? chkState.draftChecks.map(c => ({ ...c, uploading: false, error: '' }))
      : [makeEmptyCheck(info.checkAmount || info.total || '')];

    showModalUI();
  }

  async function openForExistingReceipt(receiptId) {
    ensureModalExists();
    const allRcp = (window.state && Array.isArray(window.state.receipts)) ? window.state.receipts : [];
    let receipt = allRcp.find(r => String(r.id) === String(receiptId) || String(r.receiptNumber) === String(receiptId));

    try {
      const res = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}/checks`);
      const data = await res.json();
      if (data && data.success) {
        chkState.modalMode = 'attach';
        chkState.targetReceiptId = data.receiptId || receiptId;
        chkState.targetReceiptLabel = `#${receipt ? (receipt.voucherNumber || receipt.receiptNumber || receipt.id) : receiptId}`;
        chkState.targetCustomerName = receipt ? (receipt.partyName || receipt.customerName || '') : '';
        chkState.targetPaymentMethod = receipt ? (receipt.paymentMethod || 'check') : 'check';
        chkState.targetTotalAmount = receipt ? (parseFloat(receipt.amount) || 0) : 0;
        chkState.targetCashAmount = receipt ? (parseFloat(receipt.cashAmount) || 0) : 0;
        chkState.targetCheckAmount = receipt ? (parseFloat(receipt.checkAmount) || (receipt.paymentMethod === 'check' ? parseFloat(receipt.amount) || 0 : 0)) : 0;
        chkState.isMandatory = Boolean(data.checksRequired);
        chkState.onConfirmCreate = null;
        chkState.workingChecks = (Array.isArray(data.checks) && data.checks.length > 0)
          ? data.checks.map(c => ({ ...c, uploading: false, error: '' }))
          : [makeEmptyCheck(chkState.targetCheckAmount || chkState.targetTotalAmount || '')];
        showModalUI();
        return;
      }
    } catch (_) {}

    // احتياطي في حال فشل الطلب
    const existing = receipt && Array.isArray(receipt.checks) ? receipt.checks : [];
    chkState.modalMode = 'attach';
    chkState.targetReceiptId = receipt ? receipt.id : receiptId;
    chkState.targetReceiptLabel = `#${receipt ? (receipt.voucherNumber || receipt.receiptNumber || receipt.id) : receiptId}`;
    chkState.targetCustomerName = receipt ? (receipt.partyName || receipt.customerName || '') : '';
    chkState.targetPaymentMethod = receipt ? (receipt.paymentMethod || 'check') : 'check';
    chkState.targetTotalAmount = receipt ? (parseFloat(receipt.amount) || 0) : 0;
    chkState.targetCashAmount = receipt ? (parseFloat(receipt.cashAmount) || 0) : 0;
    chkState.targetCheckAmount = receipt ? (parseFloat(receipt.checkAmount) || (receipt.paymentMethod === 'check' ? parseFloat(receipt.amount) || 0 : 0)) : 0;
    chkState.isMandatory = Boolean(receipt && receipt.checksRequired);
    chkState.onConfirmCreate = null;
    chkState.workingChecks = existing.length > 0
      ? existing.map(c => ({ ...c, uploading: false, error: '' }))
      : [makeEmptyCheck(chkState.targetCheckAmount || chkState.targetTotalAmount || '')];
    showModalUI();
  }

  function showModalUI() {
    const modal = document.getElementById('checkUploadModal');
    if (!modal) return;
    const badge = document.getElementById('chkModalPolicyBadge');
    const title = document.getElementById('chkModalTitle');
    const confirmBtn = document.getElementById('btnConfirmChecksModal');

    if (title) {
      title.textContent = chkState.modalMode === 'create'
        ? '📸 إرفاق صور الشيكات للسند الجديد'
        : `📸 صور شيكات السند ${chkState.targetReceiptLabel}`;
    }
    if (badge) {
      badge.className = `chk-policy-badge ${chkState.isMandatory ? 'is-mandatory' : 'is-optional'}`;
      badge.textContent = chkState.isMandatory
        ? '🔒 إجباري (سند شيكات جديد)'
        : 'ℹ️ اختياري (سند قديم قبل التفعيل)';
    }
    if (confirmBtn) {
      confirmBtn.innerHTML = chkState.modalMode === 'create'
        ? (chkState.onConfirmCreate ? '<span>✅ اعتماد الصور وحفظ السند</span>' : '<span>✅ اعتماد صور الشيكات</span>')
        : '<span>💾 حفظ صور الشيكات</span>';
    }

    renderModalSummaryAndList();
    modal.classList.add('active');
  }

  function closeModal() {
    const modal = document.getElementById('checkUploadModal');
    if (modal) modal.classList.remove('active');
    chkState.onConfirmCreate = null;
    chkState.isSaving = false;
  }

  function renderModalSummaryAndList() {
    const cur = _cur();
    const summaryEl = document.getElementById('chkModalSummary');
    const listEl = document.getElementById('chkModalList');
    const totalsBar = document.getElementById('chkModalTotalsBar');

    if (summaryEl) {
      const methodAr = chkState.targetPaymentMethod === 'mixed'
        ? '💵+📝 مختلط (كاش + شيك)'
        : '📝 شيك مصرفي';
      summaryEl.innerHTML = `
        <div>
          <div style="font-size:0.78rem;color:#64748b;">الزبون / السند</div>
          <div style="font-weight:900;font-size:0.98rem;color:#0f172a;">${_esc(chkState.targetCustomerName || '--')} <span style="color:#64748b;font-weight:700;font-size:0.84rem;">(${_esc(chkState.targetReceiptLabel)})</span></div>
        </div>
        <div style="display:flex;gap:1rem;flex-wrap:wrap;font-size:0.84rem;">
          <div><span style="color:#64748b;">الطريقة:</span> <strong>${methodAr}</strong></div>
          <div><span style="color:#64748b;">إجمالي السند:</span> <strong>${chkState.targetTotalAmount.toLocaleString('en-US')} ${cur}</strong></div>
          ${chkState.targetPaymentMethod === 'mixed' ? `
            <div><span style="color:#166534;">كاش:</span> <strong>${chkState.targetCashAmount.toLocaleString('en-US')} ${cur}</strong></div>
            <div><span style="color:#b45309;">شيكات:</span> <strong>${chkState.targetCheckAmount.toLocaleString('en-US')} ${cur}</strong></div>
          ` : ''}
        </div>
      `;
    }

    if (listEl) {
      listEl.innerHTML = chkState.workingChecks.map((ch, idx) => {
        const previewSrc = ch.thumbUrl || ch.imageUrl || ch.inlineDataUrl || '';
        const hasImg = Boolean(previewSrc);
        const origB = Number(ch.originalSizeBytes) || 0;
        const finalB = Number(ch.sizeBytes) || 0;
        const pct = (origB > 0 && finalB > 0) ? Math.max(0, Math.round((1 - finalB / origB) * 1000) / 10) : 0;
        const statsText = finalB > 0
          ? `${origB > 0 ? _fmtBytes(origB) + ' → ' : ''}${_fmtBytes(finalB)} WebP${pct > 0 ? ` (-${pct}%)` : ''}`
          : 'WebP مضغوط جاهز';

        return `
          <div class="chk-card-item ${hasImg ? 'has-image' : ''} ${ch.error ? 'missing-image-err' : ''}" data-chk-idx="${idx}">
            <div class="chk-card-head">
              <div class="chk-card-title">
                <span>🧾 الشيك رقم ${idx + 1}</span>
                ${hasImg ? '<span class="badge badge-success" style="font-size:0.7rem;">✅ الصورة مرفقة</span>' : '<span class="badge badge-warning" style="font-size:0.7rem;">مطلوب رفع صورة</span>'}
              </div>
              ${chkState.workingChecks.length > 1 || !chkState.isMandatory ? `
                <button type="button" class="btn btn-xs btn-danger" onclick="window.checksManager.removeCheckRow(${idx})">🗑️ حذف</button>
              ` : ''}
            </div>

            <div class="chk-card-grid">
              <div class="chk-dropzone ${hasImg ? 'has-preview' : ''}"
                   ondragover="event.preventDefault(); this.classList.add('is-dragover');"
                   ondragleave="this.classList.remove('is-dragover');"
                   ondrop="window.checksManager.handleDrop(event, ${idx}, this)">
                ${ch.uploading ? `
                  <div style="padding:1rem 0;color:#2563eb;font-weight:800;font-size:0.84rem;">
                    ⏳ جاري تحويل الصورة إلى WebP وضغطها...
                  </div>
                ` : hasImg ? `
                  <img class="chk-preview-img" src="${_esc(previewSrc)}" alt="شيك ${idx + 1}" onclick="window.checksManager.openWorkingLightbox(${idx})">
                  <div class="chk-size-stats">${_esc(statsText)}</div>
                  <div class="chk-upload-btns">
                    <label class="chk-upload-btn is-camera">
                      📷 إعادة تصوير
                      <input type="file" accept="image/*" capture="environment" style="display:none;" onchange="window.checksManager.handleFileSelect(this, ${idx})">
                    </label>
                    <label class="chk-upload-btn">
                      🔄 تغيير
                      <input type="file" accept="image/*" style="display:none;" onchange="window.checksManager.handleFileSelect(this, ${idx})">
                    </label>
                  </div>
                ` : `
                  <div style="font-size:1.75rem;">📷</div>
                  <div style="font-size:0.78rem;color:#475569;font-weight:700;">اسحب صورة الشيك هنا أو اختر:</div>
                  <div class="chk-upload-btns">
                    <label class="chk-upload-btn is-camera">
                      📸 الكاميرا
                      <input type="file" accept="image/*" capture="environment" style="display:none;" onchange="window.checksManager.handleFileSelect(this, ${idx})">
                    </label>
                    <label class="chk-upload-btn">
                      🖼️ من الجهاز
                      <input type="file" accept="image/*" style="display:none;" onchange="window.checksManager.handleFileSelect(this, ${idx})">
                    </label>
                  </div>
                  ${ch.error ? `<div style="color:#b91c1c;font-size:0.74rem;font-weight:700;">${_esc(ch.error)}</div>` : ''}
                `}
              </div>

              <div class="chk-fields-grid">
                <div class="form-group">
                  <label>رقم الشيك (اختياري)</label>
                  <input type="text" value="${_esc(ch.checkNumber)}" placeholder="مثال: 00123456" oninput="window.checksManager.updateField(${idx}, 'checkNumber', this.value)">
                </div>
                <div class="form-group">
                  <label>اسم البنك (اختياري)</label>
                  <input type="text" value="${_esc(ch.bankName)}" placeholder="فلسطين، العربي، القاهرة عمان..." oninput="window.checksManager.updateField(${idx}, 'bankName', this.value)">
                </div>
                <div class="form-group">
                  <label>تاريخ الاستحقاق (اختياري)</label>
                  <input type="date" value="${_esc(ch.dueDate)}" oninput="window.checksManager.updateField(${idx}, 'dueDate', this.value)">
                </div>
                <div class="form-group">
                  <label>مبلغ الشيك (${cur})</label>
                  <input type="number" step="any" min="0" value="${_esc(ch.amount)}" placeholder="0.00" oninput="window.checksManager.updateField(${idx}, 'amount', this.value)">
                </div>
                <div class="form-group" style="grid-column: 1 / -1;">
                  <label>ملاحظة على الشيك (اختياري)</label>
                  <input type="text" value="${_esc(ch.notes)}" placeholder="مثال: شيك مؤجل باسم..." oninput="window.checksManager.updateField(${idx}, 'notes', this.value)">
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    updateTotalsBar();
  }

  function updateTotalsBar() {
    const totalsBar = document.getElementById('chkModalTotalsBar');
    if (!totalsBar) return;
    const cur = _cur();
    const enteredTotal = chkState.workingChecks.reduce((sum, c) => sum + (parseFloat(c.amount) || 0), 0);
    const totalBytes = chkState.workingChecks.reduce((sum, c) => sum + (Number(c.sizeBytes) || 0), 0);
    const expected = chkState.targetCheckAmount || chkState.targetTotalAmount || 0;
    const hasMismatch = enteredTotal > 0 && expected > 0 && Math.abs(enteredTotal - expected) > 0.5;

    totalsBar.style.display = 'flex';
    totalsBar.classList.toggle('is-mismatch', hasMismatch);
    totalsBar.innerHTML = `
      <div>
        <strong>عدد الشيكات:</strong> ${chkState.workingChecks.length}
        ${totalBytes > 0 ? ` • <strong>إجمالي الحجم بعد الضغط:</strong> <span dir="ltr">${_fmtBytes(totalBytes)}</span>` : ''}
      </div>
      <div>
        ${enteredTotal > 0 ? `<strong>مجموع مبالغ الشيكات:</strong> ${enteredTotal.toLocaleString('en-US')} ${cur}` : ''}
        ${hasMismatch ? ` <span style="color:#b45309;">(المطلوب: ${expected.toLocaleString('en-US')} ${cur})</span>` : ''}
      </div>
    `;
  }

  function addCheckRow() {
    chkState.workingChecks.push(makeEmptyCheck(''));
    renderModalSummaryAndList();
  }

  function removeCheckRow(idx) {
    chkState.workingChecks.splice(idx, 1);
    if (chkState.workingChecks.length === 0 && chkState.isMandatory) {
      chkState.workingChecks.push(makeEmptyCheck(chkState.targetCheckAmount || chkState.targetTotalAmount || ''));
    }
    renderModalSummaryAndList();
  }

  function updateField(idx, field, val) {
    if (!chkState.workingChecks[idx]) return;
    chkState.workingChecks[idx][field] = val;
    if (field === 'amount') updateTotalsBar();
  }

  function handleDrop(ev, idx, dropEl) {
    ev.preventDefault();
    if (dropEl) dropEl.classList.remove('is-dragover');
    const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (file) uploadCheckFileAtIndex(file, idx);
  }

  function handleFileSelect(input, idx) {
    const file = input && input.files && input.files[0];
    if (file) uploadCheckFileAtIndex(file, idx);
  }

  async function uploadCheckFileAtIndex(rawFile, idx) {
    const ch = chkState.workingChecks[idx];
    if (!ch) return;
    if (!rawFile.type || !rawFile.type.startsWith('image/')) {
      ch.error = 'يرجى اختيار ملف صورة صالح';
      renderModalSummaryAndList();
      return;
    }

    ch.uploading = true;
    ch.error = '';
    renderModalSummaryAndList();

    try {
      const { file: compressedFile, originalBytes } = await compressCheckImageClient(rawFile);
      const fd = new FormData();
      fd.append('image', compressedFile);
      const res = await fetch('/api/checks/upload-image', { method: 'POST', body: fd });
      const data = await res.json();
      if (!data || !data.success) {
        throw new Error((data && data.error) || 'فشل رفع صورة الشيك');
      }

      ch.uploading = false;
      ch.fileName = data.fileName || '';
      ch.thumbFileName = data.thumbFileName || '';
      ch.imageUrl = data.imageUrl || '';
      ch.thumbUrl = data.thumbUrl || data.imageUrl || '';
      ch.inlineDataUrl = data.inlineDataUrl || '';
      ch.thumbDataUrl = data.thumbDataUrl || '';
      ch.sizeBytes = data.sizeBytes || compressedFile.size || 0;
      ch.originalSizeBytes = originalBytes || data.originalSizeBytes || 0;
      ch.width = data.width || 0;
      ch.height = data.height || 0;
      ch.format = data.format || 'webp';
      ch.error = '';

      _toast(`✅ تم ضغط صورة الشيك إلى ${_fmtBytes(ch.sizeBytes)} (${ch.format.toUpperCase()})`, 'success');
    } catch (err) {
      ch.uploading = false;
      ch.error = err.message || 'تعذر معالجة ورفع الصورة';
      _toast(ch.error, 'error');
    }
    renderModalSummaryAndList();
  }

  async function confirmModal() {
    if (chkState.isSaving) return;
    if (chkState.workingChecks.some(c => c.uploading)) {
      _toast('يرجى الانتظار حتى يكتمل رفع وضغط جميع صور الشيكات', 'warning');
      return;
    }

    const withImages = chkState.workingChecks.filter(c => c && (c.imageUrl || c.fileName || c.inlineDataUrl));
    const missingRows = chkState.workingChecks.filter(c => !c || !(c.imageUrl || c.fileName || c.inlineDataUrl));

    if (chkState.isMandatory && (withImages.length === 0 || missingRows.length > 0)) {
      chkState.workingChecks.forEach(c => {
        if (!(c.imageUrl || c.fileName || c.inlineDataUrl)) {
          c.error = 'صورة الشيك إجبارية قبل الاعتماد';
        }
      });
      renderModalSummaryAndList();
      _toast('يجب رفع صورة كل شيك مضاف قبل اعتماد السند', 'error');
      return;
    }

    if (chkState.modalMode === 'create') {
      chkState.draftChecks = withImages.map(c => ({ ...c }));
      const cb = chkState.onConfirmCreate;
      closeModal();
      renderReceiptCheckBanner();
      if (typeof cb === 'function') {
        await cb(getDraftChecks());
      }
      return;
    }

    // وضع إرفاق/تحديث شيكات لسند موجود
    chkState.isSaving = true;
    const btn = document.getElementById('btnConfirmChecksModal');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ جاري حفظ صور الشيكات...';
    }
    try {
      const payloadChecks = withImages.map(c => ({
        id: c.id,
        checkNumber: c.checkNumber,
        bankName: c.bankName,
        dueDate: c.dueDate,
        amount: parseFloat(c.amount) || 0,
        notes: c.notes,
        fileName: c.fileName,
        thumbFileName: c.thumbFileName,
        imageUrl: c.imageUrl,
        thumbUrl: c.thumbUrl,
        ...(c.inlineDataUrl ? { inlineDataUrl: c.inlineDataUrl } : {}),
        ...(c.thumbDataUrl ? { thumbDataUrl: c.thumbDataUrl } : {}),
        sizeBytes: c.sizeBytes,
        originalSizeBytes: c.originalSizeBytes,
        width: c.width,
        height: c.height,
        format: c.format
      }));

      const res = await fetch(`/api/receipts/${encodeURIComponent(chkState.targetReceiptId)}/checks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checks: payloadChecks, replace: true })
      });
      const data = await res.json();
      if (!data || !data.success) {
        throw new Error((data && data.error) || 'تعذر حفظ صور الشيكات');
      }

      // تحديث السند في الذاكرة المحلية فوراً
      if (window.state && Array.isArray(window.state.receipts)) {
        const idx = window.state.receipts.findIndex(r => String(r.id) === String(data.receiptId) || String(r.id) === String(chkState.targetReceiptId));
        if (idx !== -1) {
          window.state.receipts[idx] = {
            ...window.state.receipts[idx],
            checks: data.checks,
            checksCount: data.checksCount,
            hasChecks: data.hasChecks,
            needsCheckImages: data.needsCheckImages
          };
        }
      }

      _toast(`✅ تم حفظ (${data.checksCount}) صورة شيك للسند ${chkState.targetReceiptLabel}`, 'success');
      closeModal();

      if (typeof window.renderReceiptsTable === 'function') window.renderReceiptsTable();
      // تحديث كشف الحساب إن كان مفتوحاً
      const stmtModal = document.getElementById('customerStatementModal');
      if (stmtModal && stmtModal.classList.contains('active') && typeof window._loadStatementData === 'function') {
        await window._loadStatementData();
      }
      // تحديث نافذة معاينة السند إن كانت مفتوحة
      const rcpModal = document.getElementById('receiptViewModal');
      if (rcpModal && rcpModal.classList.contains('active') && typeof window.viewReceipt === 'function') {
        window.viewReceipt(chkState.targetReceiptId);
      }
      renderPendingChecksAlert();
    } catch (err) {
      _toast(err.message || 'خطأ أثناء حفظ صور الشيكات', 'error');
    } finally {
      chkState.isSaving = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>💾 حفظ صور الشيكات</span>';
      }
    }
  }

  // ==========================================================
  // عارض صور الشيكات المكبّر (Lightbox with Zoom + Rotate)
  // ==========================================================
  function openCheckLightbox(checks, startIndex = 0, title = 'صور الشيكات') {
    if (!Array.isArray(checks) || checks.length === 0) return;
    ensureModalExists();
    chkState.lightbox = {
      items: checks.filter(c => c && (c.imageUrl || c.inlineDataUrl || c.thumbUrl)),
      index: Math.max(0, Math.min(startIndex, checks.length - 1)),
      zoom: 1,
      rotate: 0,
      title
    };
    if (chkState.lightbox.items.length === 0) return;
    renderLightbox();
    document.getElementById('checkLightboxModal').classList.add('active');
  }

  function openDraftLightbox(idx) {
    openCheckLightbox(getDraftChecks(), idx, 'معاينة شيك السند الجديد');
  }

  function openWorkingLightbox(idx) {
    const imgs = chkState.workingChecks.filter(c => c && (c.imageUrl || c.inlineDataUrl || c.thumbUrl));
    openCheckLightbox(imgs, Math.min(idx, Math.max(0, imgs.length - 1)), `شيكات ${chkState.targetReceiptLabel}`);
  }

  function openReceiptChecksLightbox(receiptId, startIndex = 0) {
    // ابحث أولاً في كشف الحساب الحالي ثم في جدول السندات
    let checks = [];
    let label = `سند #${receiptId}`;
    if (typeof window.currentStatementData !== 'undefined' && window.currentStatementData && Array.isArray(window.currentStatementData.movements)) {
      const m = window.currentStatementData.movements.find(x => String(x.id) === String(receiptId) || String(x.number) === String(receiptId));
      if (m && Array.isArray(m.checks) && m.checks.length > 0) {
        checks = m.checks;
        label = `سند #${m.number}`;
      }
    }
    if (checks.length === 0 && window.state && Array.isArray(window.state.receipts)) {
      const r = window.state.receipts.find(x => String(x.id) === String(receiptId) || String(x.receiptNumber) === String(receiptId));
      if (r && Array.isArray(r.checks) && r.checks.length > 0) {
        checks = r.checks;
        label = `سند #${r.voucherNumber || r.receiptNumber || r.id}`;
      }
    }
    if (checks.length === 0) {
      openForExistingReceipt(receiptId);
      return;
    }
    openCheckLightbox(checks, startIndex, `صور شيكات ${label}`);
  }

  function renderLightbox() {
    const lb = chkState.lightbox;
    const item = lb.items[lb.index];
    if (!item) return;
    const cur = _cur();
    const imgSrc = item.imageUrl || item.inlineDataUrl || item.thumbUrl;
    const imgEl = document.getElementById('chkLbImg');
    if (imgEl) {
      imgEl.src = imgSrc;
      imgEl.style.transform = `scale(${lb.zoom}) rotate(${lb.rotate}deg)`;
    }
    const titleEl = document.getElementById('chkLbTitle');
    if (titleEl) titleEl.textContent = lb.title || 'معاينة صورة الشيك';
    const counterEl = document.getElementById('chkLbCounter');
    if (counterEl) counterEl.textContent = `${lb.index + 1} / ${lb.items.length}`;
    const prevBtn = document.getElementById('chkLbPrev');
    const nextBtn = document.getElementById('chkLbNext');
    if (prevBtn) prevBtn.style.display = lb.items.length > 1 ? 'inline-block' : 'none';
    if (nextBtn) nextBtn.style.display = lb.items.length > 1 ? 'inline-block' : 'none';

    const dlEl = document.getElementById('chkLbDownload');
    if (dlEl) {
      dlEl.href = imgSrc;
      dlEl.download = item.fileName || `check-${item.checkNumber || lb.index + 1}.webp`;
    }

    const metaEl = document.getElementById('chkLbMeta');
    if (metaEl) {
      const parts = [];
      if (item.checkNumber) parts.push(`<span>🔢 رقم الشيك: <strong>${_esc(item.checkNumber)}</strong></span>`);
      if (item.bankName) parts.push(`<span>🏦 البنك: <strong>${_esc(item.bankName)}</strong></span>`);
      if (item.dueDate) parts.push(`<span>📅 الاستحقاق: <strong>${_esc(item.dueDate)}</strong></span>`);
      if (Number(item.amount) > 0) parts.push(`<span>💰 المبلغ: <strong>${Number(item.amount).toLocaleString('en-US')} ${cur}</strong></span>`);
      if (Number(item.sizeBytes) > 0) parts.push(`<span>📦 الحجم: <strong dir="ltr">${_fmtBytes(item.sizeBytes)} WebP</strong></span>`);
      if (item.notes) parts.push(`<span>📝 ${_esc(item.notes)}</span>`);
      metaEl.innerHTML = parts.length > 0 ? parts.join('') : '<span>صورة شيك محفوظة بصيغة WebP المضغوطة</span>';
    }
  }

  function stepLightbox(delta) {
    const lb = chkState.lightbox;
    if (lb.items.length <= 1) return;
    lb.index = (lb.index + delta + lb.items.length) % lb.items.length;
    lb.zoom = 1;
    lb.rotate = 0;
    renderLightbox();
  }

  function zoomLightbox(delta) {
    chkState.lightbox.zoom = Math.max(0.5, Math.min(3.5, chkState.lightbox.zoom + delta));
    renderLightbox();
  }

  function rotateLightbox() {
    chkState.lightbox.rotate = (chkState.lightbox.rotate + 90) % 360;
    renderLightbox();
  }

  function resetLightboxView() {
    chkState.lightbox.zoom = 1;
    chkState.lightbox.rotate = 0;
    renderLightbox();
  }

  function closeLightbox() {
    const el = document.getElementById('checkLightboxModal');
    if (el) el.classList.remove('active');
  }

  // ==========================================================
  // شارات ومصغرات عرض الشيكات داخل جدول السندات وكشف الحساب
  // ==========================================================
  function isEndorsedMissing(r) {
    if (!r) return false;
    const isCheck = Boolean(r.isCheckVoucher || r.paymentMethod === 'check' || r.paymentMethod === 'mixed' || Number(r.checkAmount) > 0);
    const checks = Array.isArray(r.checks) ? r.checks : [];
    return Boolean(r.isEndorsedCheck || r.checkStatus === 'endorsed' || (isCheck && checks.length === 0));
  }

  function getReceiptCheckBadgeHtml(r) {
    if (!r) return '';
    const isCheck = Boolean(r.isCheckVoucher || r.paymentMethod === 'check' || r.paymentMethod === 'mixed' || Number(r.checkAmount) > 0);
    const checks = Array.isArray(r.checks) ? r.checks : [];
    if (!isCheck && checks.length === 0) return '';

    if (checks.length > 0) {
      const endorsedBadge = r.isEndorsedCheck || checks.some(c => c && (c.isEndorsed || c.status === 'endorsed'))
        ? `<span class="chk-status-pill endorsed" title="شيك مجيّر / محوّل">🔁 مجيّر</span>`
        : '';
      return `
        ${endorsedBadge}
        <button type="button" class="chk-status-pill has-images" onclick="window.checksManager.openReceiptChecksLightbox('${_esc(r.id)}', 0)" title="معاينة صور الشيكات">
          🖼️ ${checks.length} شيك
        </button>
        <button type="button" class="chk-status-pill legacy-optional" onclick="window.checksManager.openForExistingReceipt('${_esc(r.id)}')" title="إضافة أو تعديل صور الشيكات">
          ✏️
        </button>
      `;
    }
    const endorsedPill = `<span class="chk-status-pill endorsed" title="الشيك غير موجود في النظام — يُعتبر شيكاً مجيّراً ومحولاً إلى مورد أو زبون">🔁 شيك مجيّر / محوّل</span>`;
    if (r.needsCheckImages) {
      return `
        ${endorsedPill}
        <button type="button" class="chk-status-pill needs-images" onclick="window.checksManager.openForExistingReceipt('${_esc(r.id)}')" title="سند شيكات جديد - يمكنك رفع صورة الشيك لتوثيقه">
          📸 رفع صورة
        </button>
      `;
    }
    return `
      ${endorsedPill}
      <button type="button" class="chk-status-pill legacy-optional" onclick="window.checksManager.openForExistingReceipt('${_esc(r.id)}')" title="إرفاق صورة الشيك اختياري">
        📎 أرفق شيك
      </button>
    `;
  }

  function getStatementCheckHtml(m) {
    if (!m) return '';
    const cur = _cur();
    const isCheck = Boolean(m.isCheckVoucher || m.paymentMethod === 'check' || m.paymentMethod === 'mixed' || Number(m.checkAmount) > 0);
    const checks = Array.isArray(m.checks) ? m.checks : [];
    if (!isCheck && checks.length === 0) return '';

    const splitNote = m.paymentMethod === 'mixed'
      ? `<div style="font-size:0.72rem;color:#0f766e;font-weight:700;margin-top:3px;">💵 كاش: ${(Number(m.cashAmount) || 0).toLocaleString('en-US')} ${cur} + 📝 شيك: ${(Number(m.checkAmount) || 0).toLocaleString('en-US')} ${cur}</div>`
      : (m.paymentMethod === 'check' ? `<div style="font-size:0.72rem;color:#b45309;font-weight:700;margin-top:3px;">📝 دفع بشيك</div>` : '');

    if (checks.length > 0) {
      const thumbs = checks.slice(0, 4).map((ch, idx) => {
        const src = ch.thumbUrl || ch.imageUrl || ch.inlineDataUrl || '';
        if (!src) return '';
        const tip = [ch.checkNumber ? `رقم: ${ch.checkNumber}` : '', ch.bankName || '', Number(ch.amount) > 0 ? `${ch.amount} ${cur}` : ''].filter(Boolean).join(' | ');
        return `<img class="stmt-check-thumb" src="${_esc(src)}" alt="شيك ${idx + 1}" title="${_esc(tip || 'انقر لتكبير صورة الشيك')}" onclick="window.checksManager.openReceiptChecksLightbox('${_esc(m.id)}', ${idx})">`;
      }).join('');
      const more = checks.length > 4 ? `<span style="font-size:0.72rem;color:#047857;font-weight:800;">+${checks.length - 4}</span>` : '';
      const endorsedNote = (m.isEndorsedCheck || checks.some(c => c && (c.isEndorsed || c.status === 'endorsed')))
        ? `<div style="font-size:0.72rem;color:#6d28d9;font-weight:800;margin-top:2px;">🔁 شيك مجيّر / محوّل إلى مورد أو زبون</div>`
        : '';
      return `
        ${splitNote}${endorsedNote}
        <div class="stmt-checks-strip">
          ${thumbs}${more}
          <button type="button" class="chk-status-pill has-images no-print chk-no-print" onclick="window.checksManager.openReceiptChecksLightbox('${_esc(m.id)}', 0)">
            🔍 عرض (${checks.length})
          </button>
          <button type="button" class="chk-status-pill legacy-optional no-print chk-no-print" onclick="window.checksManager.openForExistingReceipt('${_esc(m.id)}')" title="تعديل/إضافة صور الشيكات">
            ✏️
          </button>
        </div>
      `;
    }

    const endorsedNotice = `<div style="font-size:0.74rem;color:#5b21b6;font-weight:800;margin-top:3px;background:#f5f3ff;border:1px solid #c4b5fd;padding:2px 7px;border-radius:6px;display:inline-block;">🔁 شيك مجيّر / محوّل إلى مورد أو زبون</div>`;
    if (m.needsCheckImages) {
      return `
        ${splitNote}
        <div>${endorsedNotice}</div>
        <div class="stmt-checks-strip no-print chk-no-print">
          <button type="button" class="chk-status-pill needs-images" onclick="window.checksManager.openForExistingReceipt('${_esc(m.id)}')">
            📸 إرفاق صورة الشيك
          </button>
        </div>
      `;
    }

    return `
      ${splitNote}
      <div>${endorsedNotice}</div>
      <div class="stmt-checks-strip no-print chk-no-print">
        <button type="button" class="chk-status-pill legacy-optional" onclick="window.checksManager.openForExistingReceipt('${_esc(m.id)}')">
          📎 إرفاق صورة (اختياري)
        </button>
      </div>
    `;
  }

  function getPrintableReceiptChecksHtml(receipt) {
    if (!receipt) return '';
    const checks = Array.isArray(receipt.checks) ? receipt.checks : [];
    const endorsed = isEndorsedMissing(receipt);
    if (checks.length === 0) {
      if (!endorsed) return '';
      return `
        <div class="receipt-endorsed-check-box">
          <div>
            <div class="endorsed-title">🔁 شيك مجيّر / محوّل إلى مورد أو زبون</div>
            <div class="endorsed-desc">
              لا يتوفر هذا الشيك حالياً ضمن الشيكات المحفوظة في النظام، ولذلك يُعتبر تلقائياً <strong>شيكاً مجيّراً ومحوّلاً</strong> إلى مورد أو زبون.
              ${receipt.endorsedTo ? `<br>الجهة المحوّل إليها: <strong>${_esc(receipt.endorsedTo)}</strong>` : ''}
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-secondary no-print chk-no-print" onclick="window.checksManager.openForExistingReceipt('${_esc(receipt.id)}')">
            📸 إرفاق صورة الشيك
          </button>
        </div>
      `;
    }
    const cur = _cur();
    const tiles = checks.map((ch, idx) => {
      const src = ch.thumbUrl || ch.imageUrl || ch.inlineDataUrl || '';
      const chEndorsedTag = (ch.isEndorsed || ch.status === 'endorsed')
        ? `<div style="font-size:0.68rem;color:#6d28d9;font-weight:800;margin-top:2px;">🔁 شيك مجيّر${ch.endorsedTo ? ` ← ${_esc(ch.endorsedTo)}` : ''}</div>`
        : '';
      return `
        <div class="receipt-check-tile">
          ${src ? `<img src="${_esc(src)}" alt="شيك ${idx + 1}" onclick="window.checksManager.openReceiptChecksLightbox('${_esc(receipt.id)}', ${idx})">` : `<div style="padding:14px 8px;background:#f5f3ff;border-radius:6px;color:#6d28d9;font-size:0.74rem;font-weight:800;text-align:center;">🔁 شيك مجيّر</div>`}
          <div style="font-size:0.74rem;font-weight:800;color:#0f172a;margin-top:4px;">${ch.checkNumber ? `شيك #${_esc(ch.checkNumber)}` : `شيك ${idx + 1}`}</div>
          <div style="font-size:0.7rem;color:#475569;">${_esc(ch.bankName || '')}${ch.dueDate ? ` • ${_esc(ch.dueDate)}` : ''}</div>
          ${Number(ch.amount) > 0 ? `<div style="font-size:0.74rem;color:#047857;font-weight:800;">${Number(ch.amount).toLocaleString('en-US')} ${cur}</div>` : ''}
          ${chEndorsedTag}
        </div>
      `;
    }).join('');
    return `
      <div class="receipt-checks-preview-section">
        <div style="font-weight:800;font-size:0.86rem;color:#065f46;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
          <span>🧾 مرفقات الشيكات (${checks.length})${endorsed ? ' • <span style="color:#6d28d9;">🔁 مجيّر / محوّل</span>' : ''}</span>
          <button type="button" class="btn btn-xs btn-success no-print chk-no-print" onclick="window.checksManager.openForExistingReceipt('${_esc(receipt.id)}')">✏️ إدارة الشيكات</button>
        </div>
        <div class="receipt-checks-grid">${tiles}</div>
      </div>
    `;
  }

  function renderPendingChecksAlert() {
    const host = document.getElementById('pendingChecksAlertBar');
    if (!host) return;
    const allRcp = (window.state && Array.isArray(window.state.receipts)) ? window.state.receipts : [];
    const pending = allRcp.filter(r => r && r.needsCheckImages);
    chkState.pendingQueue = pending;
    if (pending.length === 0) {
      host.style.display = 'none';
      host.innerHTML = '';
      return;
    }
    const first = pending[0];
    host.style.display = 'flex';
    host.innerHTML = `
      <div>
        ⚠️ يوجد <strong>${pending.length}</strong> سند قبض شيكات جديد بحاجة لإرفاق صور الشيكات
        <span style="font-size:0.78rem;color:#92400e;">(السندات القديمة مستثناة تماماً من الإلزام)</span>
      </div>
      <button type="button" class="btn btn-sm btn-warning" onclick="window.checksManager.openForExistingReceipt('${_esc(first.id)}')">
        📸 إرفاق صور السند #${_esc(first.voucherNumber || first.receiptNumber || first.id)}
      </button>
    `;
  }

  window.checksManager = {
    getReceiptPaymentInfo,
    handleReceiptPaymentMethodChange,
    handleReceiptMixedSplitInput,
    renderReceiptCheckBanner,
    getDraftChecks,
    clearDraftChecks,
    openForNewReceipt,
    openForExistingReceipt,
    closeModal,
    addCheckRow,
    removeCheckRow,
    updateField,
    handleDrop,
    handleFileSelect,
    confirmModal,
    openCheckLightbox,
    openDraftLightbox,
    openWorkingLightbox,
    openReceiptChecksLightbox,
    stepLightbox,
    zoomLightbox,
    rotateLightbox,
    resetLightboxView,
    closeLightbox,
    getReceiptCheckBadgeHtml,
    getStatementCheckHtml,
    getPrintableReceiptChecksHtml,
    renderPendingChecksAlert
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      ensureModalExists();
      handleReceiptPaymentMethodChange();
    });
  } else {
    ensureModalExists();
    handleReceiptPaymentMethodChange();
  }
})();
