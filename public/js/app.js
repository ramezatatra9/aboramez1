
// ─── استوديو الذكاء الاصطناعي لصور المنتجات ───
function triggerManualAiStudioUpload() {
  const inp = document.getElementById('aiStudioUploadInput');
  if (inp) inp.click();
}

function handleManualAiStudioFile(input) {
  if (!input.files || input.files.length === 0) return;
  const file = input.files[0];
  if (window.aiImageStudio) {
    window.aiImageStudio.openAiStudioModal(file, -1);
  }
  input.value = '';
}

function openAiStudioForImage(index) {
  if (!Array.isArray(state.editingProductImages) || !state.editingProductImages[index]) return;
  const url = state.editingProductImages[index];
  if (window.aiImageStudio) {
    window.aiImageStudio.openAiStudioModal(url, index);
  }
}

// صورة المنتج الافتراضية الخفيفة المضمنة (تحميل فوري 0ms بدون استهلاك شبكة)
const DEFAULT_PRODUCT_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300'%3E%3Crect width='400' height='300' fill='%23f8fafc'/%3E%3Cg fill='%2394a3b8'%3E%3Cpath d='M150 110h100v80H150z' stroke='%23cbd5e1' stroke-width='6' fill='%23ffffff' rx='10'/%3E%3Ccircle cx='180' cy='150' r='16' fill='%23e2e8f0'/%3E%3Cpath d='M215 145h20M215 155h15' stroke='%2394a3b8' stroke-width='4' stroke-linecap='round'/%3E%3C/g%3E%3Ctext x='50%25' y='230' font-family='system-ui, sans-serif' font-size='14' font-weight='700' fill='%2394a3b8' text-anchor='middle'%3Eمعرض أبو رامز%3C/text%3E%3C/svg%3E";

/**
 * تطبيق نظام المبيعات وإصدار الفواتير
 * Front-end Application Logic
 */

// دالة حماية النصوص وتنسيق HTML
function escapeJsStr(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeAttr(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
window.escapeAttr = escapeAttr;

// ============================================================
// طباعة مضمونة على صفحة واحدة — Auto-Scale Single Page Print
// تحسب ارتفاع المحتوى تلقائياً وتطبق zoom مناسب قبل الطباعة
// ============================================================
function printSinglePage(preferredAreaId) {
  // تحديد منطقة الطباعة النشطة
  var areaIds = preferredAreaId
    ? [preferredAreaId]
    : ['printableArea', 'printableReceiptArea', 'printableInventoryReportArea', 'printableCustomerStatementArea'];

  var printEl = null;
  for (var i = 0; i < areaIds.length; i++) {
    var el = document.getElementById(areaIds[i]);
    if (el && el.innerHTML.trim().length > 20) { printEl = el; break; }
  }

  // A4 portrait: 297mm × 96dpi/25.4 ≈ 1123px | هوامش 8mm × 2 = 61px | صافي ≈ 1060px
  var A4_H = 1060;
  var scaleStyleEl = null;

  if (printEl) {
    var contentH = printEl.scrollHeight;
    if (contentH > A4_H) {
      var scale = A4_H / contentH;
      scale = Math.max(0.38, Math.min(1, scale)); // بين 38% و 100%
      scaleStyleEl = document.createElement('style');
      scaleStyleEl.id = '_singlepage_zoom';
      // zoom: يعمل بشكل مثالي في Chrome/Edge
      // transform: scale() احتياطي للمتصفحات الأخرى
      scaleStyleEl.textContent = [
        '@media print {',
        '  #' + printEl.id + ' {',
        '    zoom: ' + scale.toFixed(4) + ' !important;',
        '    -webkit-print-color-adjust: exact !important;',
        '    print-color-adjust: exact !important;',
        '  }',
        '}'
      ].join('\n');
      document.head.appendChild(scaleStyleEl);
    }
  }

  window.print();

  // تنظيف style المؤقت بعد إتمام الطباعة
  setTimeout(function() {
    var old = document.getElementById('_singlepage_zoom');
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }, 2500);
}

// تنسيق التواريخ بالصيغة المطلوبة تماماً بأرقام إنجليزية: 21-9-2026 الساعة 7:10 مسائاً
function formatAppDateTime(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);

  const day = d.getDate();
  const month = d.getMonth() + 1;
  const year = d.getFullYear();

  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, '0');
  const period = hours >= 12 ? 'مسائاً' : 'صباحاً';

  hours = hours % 12;
  if (hours === 0) hours = 12;

  return `${day}-${month}-${year} الساعة ${hours}:${minutes} ${period}`;
}

// -------------------------------------------------------------
// نافذة تأكيد آمنة وعصرية داخل التطبيق (تتوافق 100% مع بيئة الـ iFrame)
// -------------------------------------------------------------
function showConfirmDialog({ title, message, icon = '⚠️', confirmText = 'تأكيد', cancelText = 'إلغاء', isDanger = true, onConfirm }) {
  const modal = document.getElementById('universalConfirmModal');
  if (!modal) {
    if (onConfirm) onConfirm();
    return;
  }
  const iconEl = document.getElementById('confirmModalIcon');
  const titleEl = document.getElementById('confirmModalTitle');
  const msgEl = document.getElementById('confirmModalMessage');
  const actionBtn = document.getElementById('confirmModalActionBtn');
  const cancelBtn = document.getElementById('confirmModalCancelBtn');

  if (iconEl) iconEl.textContent = icon;
  if (titleEl) titleEl.textContent = title || 'تأكيد الإجراء';
  if (msgEl) msgEl.textContent = message || '';

  if (actionBtn) {
    actionBtn.textContent = confirmText;
    actionBtn.className = isDanger ? 'btn btn-danger' : 'btn btn-primary';
  }
  if (cancelBtn) {
    cancelBtn.textContent = cancelText;
  }

  const cleanup = () => {
    modal.classList.remove('active');
    if (actionBtn) actionBtn.onclick = null;
    if (cancelBtn) cancelBtn.onclick = null;
  };

  if (cancelBtn) cancelBtn.onclick = cleanup;
  if (actionBtn) {
    actionBtn.onclick = () => {
      cleanup();
      if (onConfirm) onConfirm();
    };
  }

  modal.classList.add('active');
}

// -------------------------------------------------------------
// محرك توليد ملفات PDF رسمي وموحد مع إرسال تيليجرام
// -------------------------------------------------------------

// دالة موحدة ومعتمدة للحصول على كائن jsPDF مستقل وموثوق 100%
async function getJsPdfInstance(options = { unit: 'mm', format: 'a4', orientation: 'portrait' }) {
  if (typeof window !== 'undefined') {
    if (typeof window.jsPDF === 'function') {
      return new window.jsPDF(options);
    }
    if (window.jspdf && typeof window.jspdf.jsPDF === 'function') {
      return new window.jspdf.jsPDF(options);
    }
  }

  if (typeof html2pdf !== 'undefined') {
    try {
      const dummy = document.createElement('div');
      dummy.innerHTML = '&nbsp;';
      dummy.style.cssText = 'width:20px;height:20px;position:absolute;left:0;top:0;opacity:0.01;pointer-events:none;z-index:-1;';
      document.body.appendChild(dummy);
      try {
        const worker = html2pdf().set({ jsPDF: options }).from(dummy);
        await worker.toPdf();
        const instance = await worker.get('pdf');
        if (instance && typeof instance.addImage === 'function') {
          return instance;
        }
      } finally {
        if (dummy.parentNode) dummy.parentNode.removeChild(dummy);
      }
    } catch (dummyErr) {
      console.warn('html2pdf worker dummy instance extraction error:', dummyErr);
    }
  }

  throw new Error('محرك إنشاء الـ PDF غير متوفر في المتصفح. يرجى إعادة تحميل الصفحة');
}

async function _inlineImagesForPdf(rootEl) {
  const imgs = Array.from(rootEl.querySelectorAll('img'));
  await Promise.all(imgs.map(async (img) => {
    try {
      const rawSrc = img.getAttribute('src') || '';
      if (!rawSrc || rawSrc.startsWith('data:')) return;
      const absUrl = new URL(rawSrc, window.location.origin).href;
      // Only inline same-origin or CORS-enabled images so canvas is never tainted
      const resp = await fetch(absUrl, { mode: 'cors', credentials: 'same-origin' });
      if (!resp.ok) return;
      const blob = await resp.blob();
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (dataUrl && typeof dataUrl === 'string') {
        img.setAttribute('src', dataUrl);
      }
    } catch (_) {
      // Keep original src if fetch/CORS fails
    }
  }));
}

function _isCanvasBlank(canvas) {
  try {
    if (!canvas || canvas.width < 50 || canvas.height < 50) return true;
    // Also reject default 300x150 empty canvas when target width >= 600
    if (canvas.width === 300 && canvas.height === 150) return true;
    const sampleW = Math.min(canvas.width, 600);
    const sampleH = Math.min(canvas.height, 600);
    const ctx = canvas.getContext('2d');
    if (!ctx) return true;
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    const totalPixels = sampleW * sampleH;
    let nonEmptyPixels = 0;
    let inkPixels = 0;
    // Step by 4 pixels for fast scanning
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a > 20) {
        nonEmptyPixels++;
        if (r < 245 || g < 245 || b < 245) {
          inkPixels++;
        }
      }
    }
    const sampled = totalPixels / 4;
    if (nonEmptyPixels / sampled < 0.05) return true;
    if (inkPixels / sampled < 0.001) return true;
    return false;
  } catch (_) {
    return false;
  }
}

async function generatePdfBlobFromHtml(htmlContent, fileName = 'document.pdf', options = {}) {
  if (typeof html2pdf === 'undefined') {
    throw new Error('مكتبة تصدير الـ PDF (html2pdf.js) غير محملة في المتصفح');
  }

  let resolvedHtml = '';
  if (htmlContent instanceof HTMLElement) {
    resolvedHtml = htmlContent.innerHTML;
  } else if (typeof htmlContent === 'string') {
    const trimmed = htmlContent.trim();
    if ((trimmed.startsWith('#') || trimmed.startsWith('.')) && !trimmed.includes('<')) {
      const el = document.querySelector(trimmed);
      resolvedHtml = el ? el.innerHTML : htmlContent;
    } else {
      resolvedHtml = htmlContent;
    }
  }

  if (!resolvedHtml || !resolvedHtml.trim()) {
    throw new Error('محتوى المستند المراد تصديره فارغ');
  }

  const isLandscape = options.orientation === 'landscape';
  const targetWidthPx = isLandscape ? 1122 : 794; // exact A4 @ 96dpi (297mm / 210mm)
  const pdfFormat = options.format || 'a4';
  const orientation = isLandscape ? 'landscape' : 'portrait';
  // Apply margins cleanly INSIDE #pdfRoot (margin:0 on html2pdf) so foreignObject never clips or shifts!
  const padPx = options.margin === 0 ? 0 : (typeof options.margin === 'number' ? Math.round(options.margin * 3.78) : 22);

  // Isolated off-screen iframe prevents parent RTL offset, scrollY clipping, zoom CSS, and modal overflow bugs
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText =
    `position:fixed;left:0;top:0;width:${targetWidthPx}px;height:1200px;` +
    `border:0;opacity:0.001;pointer-events:none;z-index:-9999;background:#ffffff;`;
  document.body.appendChild(iframe);

  try {
    const idoc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document);
    if (!idoc) throw new Error('تعذر إنشاء بيئة تصيير ملف الـ PDF');

    // Outer html/body MUST be dir="ltr" so html2canvas never shifts RTL documents off-canvas;
    // inner #pdfRoot carries dir="rtl" for natural Arabic layout and crisp right alignment.
    idoc.open();
    idoc.write(
      `<!DOCTYPE html><html lang="ar" dir="ltr"><head><meta charset="UTF-8">` +
      `<base href="${window.location.origin}/">` +
      `<link rel="stylesheet" href="/css/fonts.css?v=13.0.0">` +
      `<style>` +
      `html,body{margin:0!important;padding:0!important;background:#ffffff!important;color:#0f172a!important;direction:ltr!important;width:${targetWidthPx}px!important;min-width:${targetWidthPx}px!important;max-width:${targetWidthPx}px!important;overflow:visible!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}` +
      `*{box-sizing:border-box;}` +
      `#pdfRoot{width:${targetWidthPx}px!important;min-width:${targetWidthPx}px!important;max-width:${targetWidthPx}px!important;margin:0!important;padding:${padPx}px!important;background:#ffffff!important;color:#0f172a;direction:rtl;text-align:right;position:relative;left:0;top:0;font-family:'Thmanyah Sans','Inter Variable',Tahoma,Arial,sans-serif;line-height:1.55;-webkit-font-smoothing:antialiased;}` +
      `#pdfRoot h1,#pdfRoot h2,#pdfRoot h3{line-height:1.4!important;}` +
      `#pdfRoot .no-print,#pdfRoot button{display:none!important;}` +
      `#pdfRoot img{max-width:100%;}` +
      `#pdfRoot table{border-collapse:collapse;}` +
      `#pdfRoot tr,.pdf-no-break{break-inside:avoid;page-break-inside:avoid;}` +
      `#pdfRoot thead{display:table-header-group;}` +
      `#pdfRoot .modal,#pdfRoot .modal-backdrop,#pdfRoot .modal-card,#pdfRoot .modal-body,#pdfRoot .modal-content{display:block!important;visibility:visible!important;opacity:1!important;position:static!important;max-height:none!important;overflow:visible!important;margin:0!important;padding:0!important;box-shadow:none!important;border:none!important;}` +
      `</style></head><body><div id="pdfRoot" dir="rtl">${resolvedHtml}</div></body></html>`
    );
    idoc.close();

    // Wait briefly for stylesheet & DOM layout
    await new Promise(resolve => setTimeout(resolve, options.delay || 250));
    if (idoc.fonts && idoc.fonts.ready) {
      try { await Promise.race([idoc.fonts.ready, new Promise(r => setTimeout(r, 1500))]); } catch (_) {}
    }

    const root = idoc.getElementById('pdfRoot');
    if (!root) throw new Error('تعذر تهيئة محتوى المستند');

    // Strip non-printable UI controls and ensure hidden printable blocks are visible
    root.querySelectorAll('.no-print').forEach(el => el.remove());
    root.querySelectorAll('[style*="display: none"], [style*="display:none"], [hidden]').forEach(el => {
      el.style.display = 'block';
      el.removeAttribute('hidden');
    });

    // Inline images as base64 data URLs so SVG foreignObject renders logos/photos reliably
    await _inlineImagesForPdf(root);
    const images = Array.from(root.querySelectorAll('img'));
    if (images.length > 0) {
      await Promise.all(images.map(img => {
        if (img.complete && img.naturalHeight !== 0) return Promise.resolve();
        return new Promise(resolve => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          setTimeout(resolve, 1200);
        });
      }));
    }

    // Measure true rendered height after fonts & images load
    const contentHeight = Math.max(root.scrollHeight || 0, root.offsetHeight || 0, 200);
    iframe.style.height = (contentHeight + 40) + 'px';
    await new Promise(resolve => setTimeout(resolve, 80));

    // Smart scale keeps Arabic razor-sharp while respecting mobile GPU canvas limits
    let autoScale = 2;
    if (contentHeight > 9000) autoScale = 1.2;
    else if (contentHeight > 5000) autoScale = 1.5;
    else if (contentHeight > 3200) autoScale = 1.75;
    const renderScale = options.scale || autoScale;

    const buildOpt = (useForeignObject) => ({
      margin: 0,
      filename: fileName,
      image: { type: 'jpeg', quality: 0.96 },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.pdf-no-break'] },
      html2canvas: {
        scale: renderScale,
        foreignObjectRendering: useForeignObject,
        useCORS: true,
        allowTaint: false,
        letterRendering: false,
        backgroundColor: '#ffffff',
        logging: false,
        scrollX: 0,
        scrollY: 0,
        x: 0,
        y: 0,
        width: targetWidthPx,
        height: contentHeight,
        windowWidth: targetWidthPx,
        windowHeight: contentHeight,
        onclone: function(clonedDoc) {
          clonedDoc.documentElement.style.cssText = `margin:0!important;padding:0!important;width:${targetWidthPx}px!important;direction:ltr!important;overflow:visible!important;background:#fff!important;`;
          clonedDoc.body.style.cssText = `margin:0!important;padding:0!important;width:${targetWidthPx}px!important;direction:ltr!important;overflow:visible!important;background:#fff!important;`;
          clonedDoc.querySelectorAll('.html2pdf__overlay, .html2pdf__container').forEach(el => {
            el.style.cssText = `position:static!important;left:0!important;top:0!important;margin:0!important;padding:0!important;width:${targetWidthPx}px!important;max-width:${targetWidthPx}px!important;overflow:visible!important;opacity:1!important;visibility:visible!important;background:#fff!important;`;
          });
        },
        ...(options.html2canvas || {})
      },
      jsPDF: {
        unit: 'mm',
        format: pdfFormat,
        orientation,
        ...(options.jsPDF || {})
      }
    });

    // Attempt 1: Native browser SVG foreignObjectRendering (100% accurate Arabic ligatures, colons & RTL)
    // Attempt 2: Standard html2canvas fallback (for older iOS Safari WebViews that restrict foreignObject)
    let blob = null;
    const modes = options.forceLegacyCanvas ? [false] : [true, false];

    for (const useFO of modes) {
      try {
        const opt = buildOpt(useFO);
        const worker = html2pdf().set(opt).from(root);
        await worker.toCanvas();
        const canvas = await worker.get('canvas');
        if (_isCanvasBlank(canvas)) {
          console.warn(`[PDF] Rendered canvas was blank (foreignObject=${useFO}), trying fallback...`);
          continue;
        }
        let candidate = null;
        try {
          candidate = await worker.outputPdf('blob');
        } catch (_) {
          const dataUri = await worker.outputPdf('datauristring');
          if (dataUri && dataUri.startsWith('data:application/pdf')) {
            const base64 = dataUri.split(',')[1];
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            candidate = new Blob([bytes], { type: 'application/pdf' });
          }
        }
        if (candidate && candidate instanceof Blob && candidate.size >= 1500) {
          // Verify real PDF magic header "%PDF-"
          const hdr = new TextDecoder().decode(new Uint8Array(await candidate.slice(0, 5).arrayBuffer()));
          if (hdr === '%PDF-') {
            blob = candidate;
            break;
          }
        }
      } catch (modeErr) {
        console.warn(`[PDF] Mode foreignObject=${useFO} failed:`, modeErr);
      }
    }

    if (!blob) {
      throw new Error('تعذر توليد ملف PDF صالح (النتيجة فارغة). يرجى المحاولة مرة أخرى.');
    }

    return blob;
  } finally {
    if (iframe && iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}

// دالة لتنزيل تقرير الجرد مباشرة كملف PDF
async function downloadInventoryPdfDirectly() {
  const modal = document.getElementById('inventoryReportModal');
  const printableArea = document.getElementById('printableInventoryReportArea');
  if (!modal || !modal.classList.contains('active')) {
    openInventoryReportModal();
  }

  showToast('جاري تجهيز وتحميل ملف PDF لجرد المخزون...', 'info');

  try {
    const html = printableArea ? printableArea.innerHTML : '';
    if (!html) {
      showToast('تعذر استخراج بيانات التقرير', 'error');
      return;
    }
    const fileName = `تقرير_جرد_${Date.now()}.pdf`;
    const blob = await generatePdfBlobFromHtml(html, fileName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('🎉 تم تحميل ملف تقرير الجرد PDF بنجاح!', 'success');
  } catch (err) {
    showToast('خطأ أثناء تحميل ملف الجرد PDF: ' + err.message, 'error');
  }
}

async function downloadCurrentInvoicePdf() {
  if (!state.currentViewingInvoice) return;
  const inv = state.currentViewingInvoice;
  const fileName = `فاتورة_${inv.invoiceNumber || inv.id}.pdf`;
  showToast('جاري تجهيز وتحميل الفاتورة بصيغة PDF...', 'info');
  try {
    const html = buildPrintableInvoiceHtml(inv);
    const blob = await generatePdfBlobFromHtml(html, fileName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('🎉 تم تحميل ملف الفاتورة PDF بنجاح!', 'success');
  } catch (err) {
    showToast('خطأ أثناء تحميل ملف الفاتورة PDF: ' + err.message, 'error');
  }
}

async function downloadCurrentReceiptPdf() {
  if (!state.currentViewingReceipt) return;
  const r = state.currentViewingReceipt;
  const fileName = `سند_قبض_${r.receiptNumber}.pdf`;
  showToast('جاري تجهيز وتحميل سند القبض بصيغة PDF...', 'info');
  try {
    const html = buildPrintableReceiptHtml(r);
    const blob = await generatePdfBlobFromHtml(html, fileName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('🎉 تم تحميل سند القبض PDF بنجاح!', 'success');
  } catch (err) {
    showToast('خطأ أثناء تحميل سند القبض PDF: ' + err.message, 'error');
  }
}

async function sendPdfDocumentToTelegram(pdfBlob, fileName, caption) {
  try {
    if (!pdfBlob || !(pdfBlob instanceof Blob) || pdfBlob.size < 1500) {
      throw new Error('ملف الـ PDF غير صالح أو فارغ الحجم');
    }
    const hdr = new TextDecoder().decode(new Uint8Array(await pdfBlob.slice(0, 5).arrayBuffer()));
    if (hdr !== '%PDF-') {
      throw new Error('تنسيق ملف الـ PDF غير صالح');
    }

    const formData = new FormData();
    formData.append('pdfFile', pdfBlob, fileName);
    formData.append('fileName', fileName);
    formData.append('caption', caption || '');

    const res = await fetch('/api/telegram/send-pdf-document', {
      method: 'POST',
      body: formData
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, error: data.error || `خطأ من الخادم (${res.status})` };
    }
    return data;
  } catch (err) {
    console.error('sendPdfDocumentToTelegram error:', err);
    return { success: false, error: err.message };
  }
}

// بناء كشف رسمي لفاتورة مبيعات أو مشتريات بصيغة PDF معتمد ومتوافق 100% مع كافة المحركات
function buildPrintableInvoiceHtml(inv) {
  const cur = state.settings.currency || 'شيكل';
  const isPurchase = inv.invoiceType === 'purchase';
  const typeTitle = isPurchase ? 'فاتورة مشتريات وتوريد مخزون' : 'فاتورة مبيعات ضريبية';
  const dateStr = formatAppDateTime(inv.createdAt);

  const itemsHtml = (inv.items || []).map((item, idx) => {
    const qty = item.quantity || 1;
    const price = isPurchase ? (item.costPrice || 0) : (item.sellPrice || 0);
    const total = qty * price;
    return `
      <tr>
        <td style="border: 1px solid #cbd5e1; padding: 8px 10px; text-align: center; font-weight: 700; width: 40px;">${idx + 1}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px 10px; text-align: right;">
          <div style="font-weight: 800; color: #0f172a; font-size: 14px;">${escapeHtml(item.productName)}</div>
          ${item.code ? `<div style="font-size: 12px; color: #64748b; font-family: monospace;">كود: ${escapeHtml(item.code)}</div>` : ''}
        </td>
        <td style="border: 1px solid #cbd5e1; padding: 8px 10px; text-align: center; font-weight: 800; font-size: 15px; width: 80px;">${qty}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; font-weight: 700; width: 110px;">${price.toLocaleString('en-US')} ${cur}</td>
        <td style="border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; font-weight: 800; color: #0f172a; width: 130px;">${total.toLocaleString('en-US')} ${cur}</td>
      </tr>
    `;
  }).join('');

  const totalAmount = inv.summary?.totalAmount || 0;
  const words = tafqeetArabic(totalAmount, cur);

  let paymentBlock = '';
  if (!isPurchase && inv.paymentMethod === 'installments') {
    const inst = inv.installmentDetails || {};
    paymentBlock = `
      <table style="width: 100%; border-collapse: collapse; margin-top: 14px; background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 6px; font-size: 13px;">
        <tr>
          <td style="padding: 10px 14px;">
            <strong style="color: #b45309; display: block; margin-bottom: 6px;">⏳ تفاصيل نظام الأقساط المجدولة:</strong>
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 3px 0;">• الدفعة الأولى المسددة: <strong>${(inst.downPayment || 0).toLocaleString('en-US')} ${cur}</strong></td>
                <td style="padding: 3px 0;">• المبلغ المتبقي المستحق: <strong style="color: #dc2626;">${(inst.remainingAmount || 0).toLocaleString('en-US')} ${cur}</strong></td>
                <td style="padding: 3px 0;">• مدة السداد المتفق عليها: <strong>${escapeHtml(inst.duration || 'غير محدد')}</strong></td>
              </tr>
              ${Number(inst.installmentMarkup) > 0 ? `<tr><td colspan="3" style="padding: 3px 0; color: #92400e;">• إضافة التقسيط (10% تقريبية لأقرب 50، حد أدنى 100): <strong>+${Number(inst.installmentMarkup).toLocaleString('en-US')} ${cur}</strong></td></tr>` : ''}
            </table>
            ${inst.scheduleNotes ? `<div style="margin-top: 4px;">• ملاحظات الأقساط: ${escapeHtml(inst.scheduleNotes)}</div>` : ''}
          </td>
        </tr>
      </table>
    `;
  }

  return `
    <div style="padding: 24px; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.5; background: #ffffff;">
      <!-- Header -->
      <table style="width: 100%; border-collapse: collapse; border-bottom: 2.5px solid #0f172a; padding-bottom: 16px; margin-bottom: 16px;">
        <tr>
          <td style="vertical-align: middle; text-align: right; width: 66%; padding-left: 10px;">
            <table style="border-collapse: collapse; width: 100%;">
              <tr>
                <td style="vertical-align: middle; padding-left: 12px; width: 64px;"><img src="${escapeHtml(state.settings.companyLogo || '/images/company-logo.png?v=2')}" alt="شعار الشركة" style="width:52px;height:52px;border-radius:10px;background:#000;object-fit:contain;display:block;"></td>
                <td style="vertical-align: middle;">
                  <h1 style="font-size: 20px; font-weight: 900; line-height: 1.45; margin: 0 0 4px 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h1>
                  <div style="font-size: 12.5px; color: #475569; line-height: 1.5;">
                    ${escapeHtml(state.settings.companyAddress || 'المركز التجاري الرئيسي')} | هاتف: <span dir="ltr" style="display:inline-block;">${escapeHtml(state.settings.companyPhone || '')}</span>
                  </div>
                </td>
              </tr>
            </table>
          </td>
          <td style="vertical-align: middle; text-align: left; width: 34%;">
            <div style="display: inline-block; background: ${isPurchase ? '#ecfdf5' : '#eff6ff'}; color: ${isPurchase ? '#047857' : '#1d4ed8'}; border: 1.5px solid ${isPurchase ? '#a7f3d0' : '#bfdbfe'}; font-size: 13px; font-weight: 800; padding: 4px 12px; border-radius: 6px; white-space: nowrap;">
              ${typeTitle}
            </div>
            <div style="margin-top: 5px; font-weight: 900; font-family: monospace; font-size: 19px; color: #0f172a;" dir="ltr">
              #${inv.invoiceNumber || inv.id}
            </div>
            <div style="font-size: 12px; color: #64748b; margin-top: 2px;">${dateStr}</div>
          </td>
        </tr>
      </table>

      <!-- Customer & Invoice Info Table -->
      <table style="width: 100%; border-collapse: collapse; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 18px; font-size: 14px;">
        <tr>
          <td style="width: 50%; vertical-align: top; padding: 12px 14px; border-left: 1px solid #e2e8f0;">
            <div style="margin-bottom: 4px;">
              <span style="color: #64748b;">${isPurchase ? 'المورد / التوريد:' : 'الزبون / السيد:'}</span> 
              <strong style="font-size: 15px; color: #0f172a;">${escapeHtml(inv.customerName)}</strong>
            </div>
            ${inv.customerPhone ? `<div style="margin-bottom: 4px;"><span style="color: #64748b;">رقم الهاتف:</span> <strong dir="ltr" style="display: inline-block;">${escapeHtml(inv.customerPhone)}</strong></div>` : ''}
            ${inv.customerSystemNumber ? `<div><span style="color: #64748b;">رقم الحساب بالنظام:</span> <strong dir="ltr" style="display: inline-block;">#${escapeHtml(inv.customerSystemNumber)}</strong></div>` : ''}
          </td>
          <td style="width: 50%; vertical-align: top; padding: 12px 14px;">
            <div style="margin-bottom: 6px;"><span style="color: #64748b;">الموظف المحرر:</span> <strong>${escapeHtml(inv.employeeName || 'غير محدد')}</strong></div>
            <div><span style="color: #64748b;">طريقة الدفع:</span> <strong>${isPurchase ? 'نقداً (مشتريات)' : (inv.paymentMethod === 'installments' ? 'أقساط مجدولة' : 'نقداً (كاش)')}</strong></div>
          </td>
        </tr>
      </table>

      <!-- Items Table -->
      <table style="width: 100%; border-collapse: collapse; font-size: 13.5px; margin-bottom: 18px;">
        <thead>
          <tr style="background: #e2e8f0; color: #0f172a;">
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 40px; text-align: center;">#</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; text-align: right;">الصنف / المنتج</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 80px; text-align: center;">الكمية</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 110px; text-align: left;">السعر</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 130px; text-align: left;">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${itemsHtml}
        </tbody>
      </table>

      <!-- Total & Words Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
        <tr>
          <td style="vertical-align: top; padding-left: 14px; width: 58%;">
            <div style="padding: 12px 14px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13.5px;">
              <div style="color: #047857; font-weight: 700;">المبلغ كتابةً:</div>
              <div style="font-weight: 800; font-size: 14.5px; margin-top: 3px;">${words}</div>
              ${inv.notes ? `<div style="margin-top: 6px; color: #475569; font-size: 12.5px;"><strong>ملاحظات:</strong> ${escapeHtml(inv.notes)}</div>` : ''}
            </div>
          </td>
          <td style="vertical-align: top; width: 42%;">
            <table style="width: 100%; border-collapse: collapse; background: #f1f5f9; border: 1.5px solid #cbd5e1; border-radius: 8px;">
              <tr>
                <td style="padding: 8px 12px; font-weight: 700; font-size: 13px; border-bottom: 1px solid #cbd5e1;">عدد القطع الإجمالي:</td>
                <td style="padding: 8px 12px; text-align: left; font-weight: 800; font-size: 13.5px; border-bottom: 1px solid #cbd5e1;">${(inv.summary?.totalQuantity || 0)} قطعة</td>
              </tr>
              <tr style="background: #e2e8f0;">
                <td style="padding: 10px 12px; font-weight: 900; font-size: 15px; color: #047857;">المجموع النهائي:</td>
                <td style="padding: 10px 12px; text-align: left; font-weight: 900; font-size: 17px; color: #047857;">${totalAmount.toLocaleString('en-US')} ${cur}</td>
              </tr>
            </table>
          </td>
        </tr>
      </table>

      ${paymentBlock}

      <!-- Footer Signatures -->
      <table style="width: 100%; border-collapse: collapse; margin-top: 26px; border-top: 1px solid #cbd5e1; padding-top: 12px; font-size: 12.5px; color: #475569;">
        <tr>
          <td style="padding-top: 10px; width: 33.33%;">توقيع المستلم: _________________</td>
          <td style="padding-top: 10px; text-align: center; width: 33.33%;">اعتماد المحل / الشركة: _________________</td>
          <td style="padding-top: 10px; text-align: left; width: 33.33%;">${escapeHtml(state.settings.invoiceFooterText || 'بضاعة الشركة مكفولة')}</td>
        </tr>
      </table>
    </div>
  `;
}

// بناء كشف رسمي لسند قبض مالي بصيغة PDF معتمد ومتوافق 100%
function buildPrintableReceiptHtml(receipt) {
  const cur = state.settings.currency || 'شيكل';
  const words = tafqeetArabic(receipt.amount, cur);
  const dateStr = formatAppDateTime(receipt.createdAt);
  const methodLabel = {
    cash: 'نقداً (Cash)',
    transfer: 'تحويل بنكي (Bank Transfer)',
    check: 'شيك مصرفي (Bank Cheque)',
    mixed: `مختلط: كاش (${(Number(receipt.cashAmount) || 0).toLocaleString('en-US')} ${cur}) + شيك (${(Number(receipt.checkAmount) || 0).toLocaleString('en-US')} ${cur})`
  }[receipt.paymentMethod] || 'نقداً';

  const prevBal = parseFloat(receipt.previousBalance) || 0;
  const remBal = parseFloat(receipt.remainingBalance) || 0;

  return `
    <div style="padding: 24px; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.6; border: 2px solid #0f172a; border-radius: 8px; background: #ffffff;">
      <!-- Header -->
      <table style="width: 100%; border-collapse: collapse; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 18px;">
        <tr>
          <td style="vertical-align: middle; text-align: right; width: 66%; padding-left: 10px;">
            <table style="border-collapse: collapse; width: 100%;">
              <tr>
                <td style="vertical-align: middle; padding-left: 12px; width: 64px;"><img src="${escapeHtml(state.settings.companyLogo || '/images/company-logo.png?v=2')}" alt="شعار الشركة" style="width:52px;height:52px;border-radius:10px;background:#000;object-fit:contain;display:block;"></td>
                <td style="vertical-align: middle;">
                  <h1 style="font-size: 19px; font-weight: 900; line-height: 1.45; margin: 0 0 4px 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h1>
                  <div style="font-size: 12.5px; color: #475569; line-height: 1.5;">
                    ${escapeHtml(state.settings.companyAddress || 'المركز التجاري الرئيسي')} | هاتف: <span dir="ltr" style="display:inline-block;">${escapeHtml(state.settings.companyPhone || '')}</span>
                  </div>
                </td>
              </tr>
            </table>
          </td>
          <td style="vertical-align: middle; text-align: left; width: 34%;">
            <div style="display: inline-block; background: #ecfdf5; color: #047857; border: 1.5px solid #a7f3d0; padding: 5px 14px; border-radius: 6px; font-weight: 800; font-size: 13.5px; white-space: nowrap;">
              سند قبض مالي معتمد
            </div>
            <div style="margin-top: 6px; font-weight: 900; font-size: 18px; color: #0f172a;">
              رقم السند: <span dir="ltr" style="display:inline-block; font-family:monospace;">#${escapeHtml(String(receipt.receiptNumber))}</span>
            </div>
            <div style="font-size: 12px; color: #64748b; margin-top: 3px;">التاريخ: ${dateStr}</div>
          </td>
        </tr>
      </table>

      <!-- Big Amount Banner -->
      <table style="width: 100%; border-collapse: collapse; background: #f0fdf4; border: 1.5px solid #86efac; border-radius: 8px; margin-bottom: 18px;">
        <tr>
          <td style="padding: 12px 18px; font-size: 15px; font-weight: 700; color: #166534; text-align: right;">المبلغ المقبوض:</td>
          <td style="padding: 12px 18px; font-size: 22px; font-weight: 900; color: #15803d; text-align: left;">${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</td>
        </tr>
      </table>

      <!-- Receipt Details Table -->
      <table style="width: 100%; border-collapse: collapse; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 18px; font-size: 14px;">
        <tr>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; width: 170px; color: #64748b; font-weight: 700;">وصلنا من السيد / السادة:</td>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; font-weight: 800; color: #0f172a;">${escapeHtml(receipt.customerName)}${receipt.customerSystemNumber ? ` — حساب <span dir="ltr" style="display:inline-block; font-family:monospace;">#${escapeHtml(receipt.customerSystemNumber)}</span>` : ''}${receipt.customerPhone ? ` (هاتف: <span dir="ltr" style="display:inline-block;">${escapeHtml(receipt.customerPhone)}</span>)` : ''}</td>
        </tr>
        <tr>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; width: 170px; color: #64748b; font-weight: 700;">مبلغ وقدره بالأحرف:</td>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; font-weight: 800; color: #047857;">${words || `${receipt.amount} ${cur}`}</td>
        </tr>
        <tr>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; width: 170px; color: #64748b; font-weight: 700;">طريقة الدفع:</td>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; font-weight: 800;">${methodLabel}</td>
        </tr>
        ${((receipt.isCheckVoucher || receipt.paymentMethod === 'check' || receipt.paymentMethod === 'mixed' || Number(receipt.checkAmount) > 0) && (receipt.isEndorsedCheck || receipt.checkStatus === 'endorsed' || !Array.isArray(receipt.checks) || receipt.checks.length === 0)) ? `
        <tr style="background: #f5f3ff;">
          <td style="padding: 10px 14px; border-bottom: 1px dashed #a78bfa; width: 170px; color: #5b21b6; font-weight: 800;">حالة الشيك:</td>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #a78bfa; font-weight: 800; color: #4c1d95;">
            🔁 شيك مجيّر / محوّل إلى مورد أو زبون (غير موجود حالياً في النظام)${receipt.endorsedTo ? ` — الجهة المحوّل إليها: ${escapeHtml(receipt.endorsedTo)}` : ''}
          </td>
        </tr>` : ''}
        ${receipt.description ? `
        <tr>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; width: 170px; color: #64748b; font-weight: 700;">وذلك لقاء (البيان):</td>
          <td style="padding: 10px 14px; border-bottom: 1px dashed #cbd5e1; font-weight: 700; color: #0f172a;">${escapeHtml(receipt.description)}</td>
        </tr>` : ''}
        ${(prevBal > 0 || remBal >= 0) ? `
        <tr style="background: #f8fafc;">
          <td colspan="2" style="padding: 10px 14px; font-size: 13.5px;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td>الدين السابق قبل السند: <strong>${prevBal.toLocaleString('en-US')} ${cur}</strong></td>
                <td style="text-align: center;">المسدد الآن: <strong style="color: #047857;">-${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</strong></td>
                <td style="text-align: left;">الرصيد المتبقي بذمته: <strong style="color: ${remBal > 0 ? '#dc2626' : '#059669'}; font-size: 14.5px;">${remBal.toLocaleString('en-US')} ${cur}</strong></td>
              </tr>
            </table>
          </td>
        </tr>` : ''}
        ${receipt.notes ? `
        <tr>
          <td style="padding: 10px 14px; width: 170px; color: #64748b; font-weight: 700;">ملاحظات:</td>
          <td style="padding: 10px 14px; font-size: 13px; color: #475569;">${escapeHtml(receipt.notes)}</td>
        </tr>` : ''}
      </table>

      <!-- Signatures Table -->
      <table style="width: 100%; border-collapse: collapse; border-top: 1.5px solid #cbd5e1; margin-top: 26px; padding-top: 16px; text-align: center; font-size: 13px; color: #475569;">
        <tr>
          <td style="width: 33.33%; padding: 10px; vertical-align: top;">
            <div>اسم وتوقيع المستلم</div>
            <div style="margin-top: 20px; font-weight: 800; color: #0f172a;">${escapeHtml(receipt.employeeName || 'الموظف المسؤول')}</div>
          </td>
          <td style="width: 33.33%; padding: 10px; vertical-align: top;">
            <div>توقيع الزبون / المودع</div>
            <div style="margin-top: 20px;">_________________</div>
          </td>
          <td style="width: 33.33%; padding: 10px; vertical-align: top;">
            <div>ختم واعتماد الشركة</div>
            <div style="margin-top: 20px;">_________________</div>
          </td>
        </tr>
      </table>
    </div>
  `;
}

// بناء محضر جرد المخزون الفعلي وتعديل الكميات بصيغة PDF
function buildInventoryAuditHtml(modifiedItems, editorName) {
  const nowStr = formatAppDateTime(new Date());

  const rows = modifiedItems.map((item, idx) => {
    const diff = item.diff;
    const diffSign = diff > 0 ? `+${diff}` : `${diff}`;
    const diffColor = diff > 0 ? '#047857' : '#dc2626';
    return `
      <tr>
        <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: center; font-weight: 700;">${idx + 1}</td>
        <td style="border: 1px solid #cbd5e1; padding: 7px; font-family: monospace; font-weight: 800; text-align: center;">${escapeHtml(item.code || '--')}</td>
        <td style="border: 1px solid #cbd5e1; padding: 7px; font-weight: 800; color: #0f172a;">${escapeHtml(item.name)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: center; font-weight: 700; color: #64748b;">${item.oldStock}</td>
        <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: center; font-weight: 900; font-size: 1rem; color: #0f172a;">${item.newStock}</td>
        <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: center; font-weight: 800; color: ${diffColor};">${diffSign}</td>
      </tr>
    `;
  }).join('');

  return `
    <div style="padding: 2rem; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.6;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2.5px solid #0f172a; padding-bottom: 1.25rem; margin-bottom: 1.5rem;">
        <div>
          <h1 style="font-size: 1.6rem; font-weight: 900; margin: 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h1>
          <div style="font-size: 0.85rem; color: #475569; margin-top: 0.2rem;">محضر توثيق وتعديل جرد المخزون الفعلي</div>
        </div>
        <div style="text-align: left;">
          <div style="background: #f0fdf4; color: #166534; border: 1.5px solid #86efac; padding: 0.35rem 0.85rem; border-radius: 6px; font-weight: 800;">
            محضر جرد معتمد
          </div>
          <div style="font-size: 0.8rem; color: #64748b; margin-top: 0.3rem;">التاريخ: ${nowStr}</div>
        </div>
      </div>

      <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 1rem; margin-bottom: 1.25rem; font-size: 0.92rem; display: flex; justify-content: space-between;">
        <div>القائم بالجرد والتوثيق: <strong style="font-size: 1rem; color: #065f46;">${escapeHtml(editorName)}</strong></div>
        <div>عدد الأصناف المعدلة: <strong>${modifiedItems.length} صنف</strong></div>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem; margin-bottom: 1.5rem;">
        <thead>
          <tr style="background: #e2e8f0; color: #0f172a;">
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 40px; text-align: center;">#</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 110px; text-align: center;">كود الصنف</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; text-align: right;">اسم الصنف</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 90px; text-align: center;">الكمية السابقة</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 100px; text-align: center;">الكمية بعد الجرد</th>
            <th style="border: 1px solid #94a3b8; padding: 8px; width: 90px; text-align: center;">فارق الجرد</th>
          </tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>

      <div style="margin-top: 2.5rem; border-top: 1px solid #cbd5e1; padding-top: 1rem; display: flex; justify-content: space-between; font-size: 0.85rem; color: #475569;">
        <div>توقيع القائم بالجرد: <strong>${escapeHtml(editorName)}</strong></div>
        <div>اعتماد إدارة المستودع: _________________</div>
        <div>نظام إدارة المخزون والمبيعات</div>
      </div>
    </div>
  `;
}

// بناء التقرير المالي والأرباح التنفيذي بصيغة PDF
function buildFinancialReportHtml(stats, periodTitle) {
  const cur = state.settings.currency || 'شيكل';
  const nowStr = formatAppDateTime(new Date());

  return `
    <div style="padding: 2rem; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.6;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2.5px solid #0f172a; padding-bottom: 1.25rem; margin-bottom: 1.5rem;">
        <div>
          <h1 style="font-size: 1.6rem; font-weight: 900; margin: 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h1>
          <div style="font-size: 0.85rem; color: #475569; margin-top: 0.2rem;">التقرير المالي التنفيذي الشامل وحساب الأرباح والمبيعات</div>
        </div>
        <div style="text-align: left;">
          <div style="background: #eff6ff; color: #1d4ed8; border: 1.5px solid #bfdbfe; padding: 0.35rem 0.9rem; border-radius: 6px; font-weight: 800; font-size: 0.95rem;">
            فترة التقرير: ${escapeHtml(periodTitle || 'كل الأوقات')}
          </div>
          <div style="font-size: 0.8rem; color: #64748b; margin-top: 0.3rem;">تاريخ الاستخراج: ${nowStr}</div>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-bottom: 1.5rem;">
        <div style="background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 1rem;">
          <span style="font-size: 0.85rem; color: #64748b; font-weight: 700; display: block;">💵 إجمالي المبيعات المحققة</span>
          <strong style="font-size: 1.45rem; color: #0f172a; display: block; margin-top: 0.25rem;">${(stats.totalSales || 0).toLocaleString('en-US')} ${cur}</strong>
          <small style="color: #64748b;">من إجمالي ${stats.totalInvoicesCount || 0} فاتورة صادرة</small>
        </div>

        <div style="background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 1rem;">
          <span style="font-size: 0.85rem; color: #64748b; font-weight: 700; display: block;">📉 تكلفة البضاعة المباعة (رأس المال)</span>
          <strong style="font-size: 1.45rem; color: #475569; display: block; margin-top: 0.25rem;">${(stats.totalCost || 0).toLocaleString('en-US')} ${cur}</strong>
          <small style="color: #64748b;">رأس المال المسترد من المبيعات</small>
        </div>

        <div style="background: #ecfdf5; border: 1.5px solid #86efac; border-radius: 8px; padding: 1rem;">
          <span style="font-size: 0.85rem; color: #065f46; font-weight: 700; display: block;">📈 صافي الأرباح المحققة</span>
          <strong style="font-size: 1.45rem; color: #047857; display: block; margin-top: 0.25rem;">+${(stats.totalProfit || 0).toLocaleString('en-US')} ${cur}</strong>
          <small style="color: #059669; font-weight: 700;">هامش ربح: ${stats.profitMarginPercentage || 0}%</small>
        </div>
      </div>

      <div style="background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 1.25rem; margin-bottom: 1.5rem;">
        <h3 style="margin: 0 0 1rem 0; font-size: 1.05rem; font-weight: 800; color: #0f172a;">💳 تفاصيل التحصيل وطرق الدفع:</h3>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; font-size: 0.92rem;">
          <div style="background: #f8fafc; padding: 0.85rem; border-radius: 6px; border: 1px solid #e2e8f0;">
            <div>• مبيعات نقدية فورية (كاش): <strong>${(stats.cashSales || 0).toLocaleString('en-US')} ${cur}</strong></div>
            <div style="font-size: 0.8rem; color: #64748b; margin-top: 0.25rem;">تم استلامها بالكامل دون ديون</div>
          </div>
          <div style="background: #fffbeb; padding: 0.85rem; border-radius: 6px; border: 1px solid #fde68a;">
            <div>• إجمالي مبيعات الأقساط: <strong>${(stats.installmentsTotal || 0).toLocaleString('en-US')} ${cur}</strong></div>
            <div style="margin-top: 0.25rem;">  - الدفعة الأولى المحصلة: <strong>${(stats.installmentsDownPayments || 0).toLocaleString('en-US')} ${cur}</strong></div>
            <div style="color: #dc2626; font-weight: 700;">  - المتبقي للتحصيل بذمة الزبائن: <strong>${(stats.installmentsRemaining || 0).toLocaleString('en-US')} ${cur}</strong></div>
          </div>
        </div>
      </div>

      <div style="background: #f0fdfa; border: 1.5px solid #99f6e4; border-radius: 8px; padding: 1.25rem; margin-bottom: 1.5rem;">
        <h3 style="margin: 0 0 0.75rem 0; font-size: 1.05rem; font-weight: 800; color: #115e59;">🏬 تقييم رأس مال المخزون الحالي بالمستودع:</h3>
        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; font-size: 0.92rem;">
          <div>• إجمالي رأس المال المخزن: <strong style="color: #0f766e;">${(stats.totalInventoryCapital || 0).toLocaleString('en-US')} ${cur}</strong></div>
          <div>• عدد القطع المتوفرة: <strong>${(stats.totalStockUnits || 0).toLocaleString('en-US')} قطعة</strong></div>
          <div>• القيمة البيعية المتوقعة: <strong>${(stats.totalInventoryRetail || 0).toLocaleString('en-US')} ${cur}</strong></div>
        </div>
      </div>

      <div style="margin-top: 2.5rem; border-top: 1px solid #cbd5e1; padding-top: 1rem; display: flex; justify-content: space-between; font-size: 0.85rem; color: #475569;">
        <div>المسؤول المالي: _________________</div>
        <div>اعتماد المدير العام: _________________</div>
        <div>تاريخ الاعتماد: ${nowStr}</div>
      </div>
    </div>
  `;
}

// إرسال ملف PDF الفاتورة إلى تيليجرام
async function sendInvoicePdfToTelegram(invoice) {
  try {
    const isPurchase = invoice.invoiceType === 'purchase';
    const html = buildPrintableInvoiceHtml(invoice);
    const invoiceNum = invoice.invoiceNumber || invoice.id;
    const fileName = `فاتورة_${isPurchase ? 'مشتريات' : 'مبيعات'}_${invoiceNum}.pdf`;
    const pdfBlob = await generatePdfBlobFromHtml(html, fileName);
    const cur = state.settings.currency || 'شيكل';
    const totalAmount = invoice.summary?.totalAmount || 0;
    const totalQty = invoice.summary?.totalQuantity || (invoice.items || []).reduce((acc, it) => acc + (it.quantity || 1), 0);
    const itemsCount = (invoice.items || []).length;

    let profitText = '';
    if (!isPurchase && invoice.summary?.totalProfit) {
      profitText = `\n📈 <b>صافي الربح:</b> 🟢 <b>+${Number(invoice.summary.totalProfit).toLocaleString('en-US')} ${cur}</b> (${invoice.summary.profitMarginPercentage || 0}%)`;
    }

    let paymentText = '';
    if (!isPurchase) {
      paymentText = invoice.paymentMethod === 'installments'
        ? `\n💳 <b>طريقة السداد:</b> ⏳ أقساط (متبقي: ${Number(invoice.installmentDetails?.remainingAmount || 0).toLocaleString('en-US')} ${cur})`
        : `\n💳 <b>طريقة السداد:</b> 💵 نقداً (كاش مسدد بالكامل)`;
    }

    const caption = 
`📄 <b>فاتورة ${isPurchase ? 'مشتريات وتوريد' : 'مبيعات'} معتمدة #${invoiceNum} (ملف PDF رسمي)</b>
🏢 <b>${state.settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
👤 <b>${isPurchase ? 'المورد:' : 'الزبون:'}</b> <b>${invoice.customerName}</b>
👨‍💼 <b>الموظف:</b> ${invoice.employeeName || 'غير محدد'}
💰 <b>إجمالي الفاتورة:</b> <b>${totalAmount.toLocaleString('en-US')} ${cur}</b>${profitText}${paymentText}
📦 <b>الأصناف:</b> ${itemsCount} صنف (${totalQty} قطعة)
📅 <b>التاريخ:</b> ${formatAppDateTime(invoice.createdAt)}
<i>📎 مرفق أعلاه ملف الفاتورة الرسمي بصيغة PDF معتمد وقابل للمعاينة والطباعة والمشاركة.</i>`;

    await sendPdfDocumentToTelegram(pdfBlob, fileName, caption);
  } catch (err) {
    console.warn('sendInvoicePdfToTelegram error:', err);
  }
}

// إرسال ملف PDF سند القبض إلى تيليجرام
async function sendReceiptPdfToTelegram(receipt) {
  try {
    const html = buildPrintableReceiptHtml(receipt);
    const fileName = `سند_قبض_${receipt.receiptNumber}.pdf`;
    const pdfBlob = await generatePdfBlobFromHtml(html, fileName);
    const cur = state.settings.currency || 'شيكل';

    const caption = 
`📄 <b>سند قبض مالي معتمد #${receipt.receiptNumber} (ملف PDF رسمي)</b>
🏢 <b>${state.settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
👤 <b>الزبون:</b> ${receipt.customerName}
💰 <b>المبلغ المقبوض:</b> 🟢 <b>${Number(receipt.amount || 0).toLocaleString('en-US')} ${cur}</b>
📅 <b>التاريخ:</b> ${formatAppDateTime(receipt.createdAt)}
<i>📎 مرفق أعلاه ملف سند القبض الرسمي المعتمد بصيغة PDF.</i>`;

    await sendPdfDocumentToTelegram(pdfBlob, fileName, caption);
  } catch (err) {
    console.warn('sendReceiptPdfToTelegram error:', err);
  }
}

// إرسال ملف PDF محضر الجرد إلى تيليجرام
async function sendInventoryAuditPdfToTelegram(modifiedDetails, editorName) {
  try {
    const html = buildInventoryAuditHtml(modifiedDetails, editorName);
    const fileName = `محضر_جرد_${Date.now()}.pdf`;
    const pdfBlob = await generatePdfBlobFromHtml(html, fileName);

    const caption = 
`📄 <b>محضر جرد وتحديث كميات المخزون (ملف PDF رسمي)</b>
🏢 <b>${state.settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
👨‍💼 <b>القائم بالجرد:</b> <b>${editorName}</b>
🔢 <b>الأصناف المعدلة:</b> <b>${modifiedDetails.length} صنف</b>
🕐 <b>الوقت:</b> ${formatAppDateTime(new Date())}
<i>📎 مرفق أعلاه كشف الجرد التفصيلي بالكميات السابقة والفعلية والفروقات.</i>`;

    await sendPdfDocumentToTelegram(pdfBlob, fileName, caption);
  } catch (err) {
    console.warn('sendInventoryAuditPdfToTelegram error:', err);
  }
}

// -------------------------------------------------------------
// توحيد وتطبيع النصوص العربية والإنجليزية لمطابقة الماركات والبحث الذكي
// -------------------------------------------------------------
function normalizeArabic(text) {
  if (!text) return '';
  return String(text)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // إزالة الحركات والتنوين
    .replace(/[إأآا]/g, 'ا')               // توحيد أشكال الألف
    .replace(/ة/g, 'ه')                    // توحيد التاء المربوطة
    .replace(/ى/g, 'ي')                    // توحيد الياء
    // توحيد المرادفات والماركات المطلوبة بدقة تامة
    .replace(/سيمفير/g, 'سمفير')
    .replace(/simfer/gi, 'سمفير')
    .replace(/مانجر(\s*هوم)?/g, 'منجر هوم')
    .replace(/منجر(\s*هوم)?/g, 'منجر هوم')
    .replace(/manger(\s*home)?/gi, 'منجر هوم')
    .replace(/\braf\b/gi, 'راف')
    .replace(/لوكسور/g, 'لوكسر')
    .replace(/luxor/gi, 'لوكسر')
    .replace(/زاكاش/g, 'زكش')
    .replace(/زكاش/g, 'زكش')
    .replace(/zacash/gi, 'زكش')
    .replace(/لورنس/g, 'لورنس')
    .replace(/lawrence/gi, 'لورنس')
    .replace(/يونيفرسال/g, 'يونيفرسال')
    .replace(/universal/gi, 'يونيفرسال')
    .replace(/ال\s*جي/g, 'lg')
    .replace(/سامسونج/g, 'سامسونج')
    .replace(/samsung/gi, 'سامسونج')
    .replace(/\s+/g, ' ')
    .trim();
}

// دالة فحص مطابقة كلمة مع مراعاة حدود الكلمات العربية لعدم الخلط بين "راف" و "كرافيت/أطراف/كرافت"
function matchArabicTerm(target, term) {
  if (!target || !term) return false;
  if (term === 'راف') {
    return /(?:^|[^\u0621-\u064A])راف(?:[^\u0621-\u064A]|$)/i.test(target);
  }
  return target.includes(term);
}

// حالة التطبيق العامة (Global State)
const state = {
  products: [],
  cart: [],
  invoices: [],
  receipts: [],
  settings: {
    companyName: "",
    companyPhone: "",
    companyAddress: "",
    currency: "شيكل",
    telegramBotToken: "",
    telegramChatId: "",
    invoiceFooterText: "شكراً لتعاملكم معنا"
  },
  currentPaymentMethod: 'cash',
  invoiceType: 'sales', // 'sales' | 'purchase'
  isAddingProductForInvoice: false,
  customers: [],
  customerDebtsSearch: '',
  selectedInvoiceCustomer: null,
  activeMainCategory: 'all', // 'all' | 'أجهزة كهربائية كبيرة' | 'أدوات مطبخ' | 'أدوات منزل' | 'أدوات شخصية' | 'أخرى'
  activeCategory: 'all',     // التصنيف الفرعي أو 'all'
  activeBrand: 'all',        // فلتر الماركة بالكتالوج
  catalogBrandTabFilter: 'all', // 'all' | 'popular' | 'ar_1' | 'ar_2' | 'ar_3' | 'en'
  catalogBrandSearchTerm: '',
  catalogBrandsViewMode: 'ribbon', // 'ribbon' | 'grid'
  catalogSearch: '',
  invoicesSearch: '',
  invoicesFilter: 'all',
  invoicesSortOrder: 'desc',
  currentViewingInvoice: null,
  printMode: 'customer', // 'customer' أو 'internal'
  invoicesCurrentPage: 1,
  invoicesPageSize: 50,
  catalogPageSize: 24,
  catalogCurrentPage: 1,

  // سندات القبض
  currentViewingReceipt: null,
  receiptsSearch: '',
  receiptsCurrentPage: 1,
  receiptsPageSize: 50,

  // حسابات الزبائن والموردين
  customersCurrentPage: 1,
  customersPageSize: 50,

  // الجرد والمخزون
  inventorySearch: '',
  inventoryCategory: 'all',
  inventoryBrand: 'all',     // فلتر الماركة بالجرد
  inventoryBrandTabFilter: 'all',
  inventoryBrandSearchTerm: '',
  inventoryBrandsViewMode: 'ribbon',
  inventoryQuickFilter: 'all', // 'all' | 'modified' | 'zero' | 'low'
  inventorySort: 'code_asc',   // الترتيب: 'code_asc' | 'code_desc' | 'qty_desc' | 'qty_asc' | 'name_asc'
  inventoryPendingUpdates: new Map(), // productId -> newStock
  inventoryPageSize: 40,
  inventoryCurrentPage: 1,

  // حماية الإعدادات برمز الدخول المعتمد
  settingsUnlocked: false,

  // فلترة المدة الزمنية للإحصائيات
  dashboardPeriod: 'all',
  dashboardStartDate: '',
  dashboardEndDate: '',
  lastDashboardStats: null,

  // فلتر المخزون السريع في الكتالوج
  catalogStockFilter: 'all'
};
window.state = state;

// -------------------------------------------------------------
// =============================================================
// خريطة المسارات وعناوين الصفحات (SPA Router & Direct Page URLs)
// =============================================================
const ROUTE_MAP = {
  '': 'catalog',
  'home': 'catalog',
  'today': 'home',
  'catalog': 'catalog',
  'products': 'catalog',
  'pos': 'pos',
  'customers': 'customers',
  'suppliers': 'customers',
  'invoices': 'invoices-list',
  'invoices-list': 'invoices-list',
  'create-invoice': 'create-invoice',
  'new-invoice': 'create-invoice',
  'receipts': 'receipts',
  'vouchers': 'receipts',
  'inventory': 'inventory',
  'stocktake': 'inventory',
  'warranties': 'warranties',
  'dashboard': 'dashboard',
  'settings': 'settings',
  'brands-audit': 'brands-audit',
  'store': 'store-manager',
  'store-manager': 'store-manager',
  'orders': 'store-manager'
};

const TAB_TO_ROUTE = {
  'home': '/admin/today',
  'catalog': '/admin/home',
  'pos': '/admin/pos',
  'customers': '/admin/customers',
  'invoices-list': '/admin/invoices',
  'create-invoice': '/admin/create-invoice',
  'receipts': '/admin/receipts',
  'inventory': '/admin/inventory',
  'warranties': '/admin/warranties',
  'dashboard': '/admin/dashboard',
  'settings': '/admin/settings',
  'brands-audit': '/admin/brands-audit',
  'store-manager': '/admin/store-manager'
};

const PAGE_TITLES = {
  'home': 'الرئيسية / اليوم | رامز عطاطرة',
  'catalog': 'الكتالوج والأصناف | رامز عطاطرة',
  'pos': 'نقطة البيع السريعة | رامز عطاطرة',
  'customers': 'الزبائن والموردين | رامز عطاطرة',
  'invoices-list': 'أرشيف وسجل الفواتير | رامز عطاطرة',
  'create-invoice': 'إنشاء فاتورة جديدة | رامز عطاطرة',
  'receipts': 'سندات القبض والصرف | رامز عطاطرة',
  'inventory': 'إدارة الجرد والمخزون | رامز عطاطرة',
  'warranties': 'الكفالات والضمان | رامز عطاطرة',
  'dashboard': 'لوحة التحكم والتقارير | رامز عطاطرة',
  'settings': 'إعدادات النظام | رامز عطاطرة',
  'brands-audit': 'تدقيق الماركات | رامز عطاطرة',
  'store-manager': 'إدارة المتجر والطلبات | رامز عطاطرة'
};

// تشغيل عند تحميل الصفحة
document.addEventListener('DOMContentLoaded', () => {
  initApp();
});


// ─── فحص حالة قاعدة البيانات السحابية ووضع النظام ───
let isDatabaseWriteReady = true;

async function checkDatabaseStatus() {
  const dbBadge = document.getElementById('dbHeaderBadge');
  const dbText = document.getElementById('dbStatusText');
  const dbBanner = document.getElementById('dbAlertBanner');

  try {
    const res = await fetch('/api/ready');
    const data = await res.json();
    isDatabaseWriteReady = (data.isWriteReady === true);

    if (isDatabaseWriteReady) {
      if (dbBadge) {
        dbBadge.className = 'header-info-badge badge-success';
        dbBadge.style.background = '#e6f4ea';
        dbBadge.style.color = '#137333';
      }
      if (dbText) dbText.textContent = 'قاعدة البيانات: متصلة ✅';
      if (dbBanner) dbBanner.style.display = 'none';
    } else {
      if (dbBadge) {
        dbBadge.className = 'header-info-badge badge-warning';
        dbBadge.style.background = '#fef7e0';
        dbBadge.style.color = '#b06000';
      }
      if (dbText) dbText.textContent = 'قاعدة البيانات: قراءة فقط ⚠️';
      if (dbBanner) dbBanner.style.display = 'flex';
      // فحص سريع بعد ثانية ونصف لتنشيط الاتصال عند بدء التشغيل البارد (Cold Start)
      setTimeout(checkDatabaseStatus, 1500);
    }
  } catch (e) {
    isDatabaseWriteReady = false;
    if (dbBadge) {
      dbBadge.className = 'header-info-badge badge-danger';
      dbBadge.style.background = '#fce8e6';
      dbBadge.style.color = '#c5221f';
    }
    if (dbText) dbText.textContent = 'قاعدة البيانات: غير متصلة ❌';
    if (dbBanner) dbBanner.style.display = 'flex';
  }
}

function _canLoadPerm(perms) {
  if (!window.currentUser) return false;
  if (!window.PermissionGuard) return true;
  return Array.isArray(perms)
    ? window.PermissionGuard.canAny(perms, window.currentUser)
    : window.PermissionGuard.can(perms, window.currentUser);
}

let _ordersFetchPromise = null;
function fetchAdminOrdersOnce(force = false) {
  if (!force && _ordersFetchPromise) return _ordersFetchPromise;
  if (!_canLoadPerm(['store.orders_view', 'store.view'])) return Promise.resolve();
  _ordersFetchPromise = fetch('/api/admin/orders', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data && data.success && Array.isArray(data.orders)) {
        _storeManagerOrders = data.orders;
        state._ordersLoaded = true;
        if (typeof updatePendingOrdersBadges === 'function') updatePendingOrdersBadges();
      }
    })
    .catch(() => {})
    .finally(() => {
      _ordersFetchPromise = null;
    });
  return _ordersFetchPromise;
}

function hydrateAllPermittedDataInParallel({ force = false } = {}) {
  if (!window.currentUser) return;
  const tasks = [];
  if (force || !state._settingsLoadedAuth) {
    tasks.push(loadSettings(force));
  }
  if (_canLoadPerm(['invoices.view', 'invoices.view_previous', 'dashboard.view']) && (force || !state._invoicesLoaded)) {
    tasks.push(loadInvoices());
  }
  if (_canLoadPerm(['receipts.view', 'dashboard.view']) && (force || !state._receiptsLoaded)) {
    tasks.push(loadReceipts());
  }
  if (_canLoadPerm(['customers.view', 'invoices.create', 'receipts.create', 'dashboard.view']) && (force || !state._customersLoaded)) {
    tasks.push(loadCustomers());
  }
  if (_canLoadPerm(['dashboard.view', 'home.view', 'profits.view', 'profits.view_revenue']) && (force || !state._dashboardLoaded)) {
    tasks.push(loadDashboard());
  }
  if (_canLoadPerm(['store.orders_view', 'store.view']) && (force || !state._ordersLoaded)) {
    tasks.push(fetchAdminOrdersOnce(force));
  }
  if (tasks.length > 0) {
    Promise.allSettled(tasks).catch(() => {});
  }
}

window.onAuthUserReady = function onAuthUserReady(user, opts = {}) {
  const silentRestore = Boolean(opts && opts.silentRestore);
  const canSeeCost = _canLoadPerm('products.view_cost');
  const canSeeStock = _canLoadPerm(['products.view_stock', 'inventory.view_quantities']);
  const needsProductReload = !silentRestore
    || !state._productsLoaded
    || !state._productsLoadedAuth
    || (canSeeCost && !state._productsCostVisible)
    || (canSeeStock && !state._productsStockVisible);

  // Immediately re-render existing products with real permissions (0ms latency)
  if (Array.isArray(state.products) && state.products.length > 0) {
    renderCatalog(true);
    const isInvActive = document.getElementById('tab-inventory')?.classList.contains('active');
    if (isInvActive && typeof renderInventoryList === 'function') {
      renderInventoryList();
    }
  }

  // Reload products immediately if pre-auth fetch stripped costPrice/stock or this is a fresh login
  if (needsProductReload) {
    loadProducts({ force: true, immediate: true }).then(() => {
      const isInvActive = document.getElementById('tab-inventory')?.classList.contains('active');
      if (isInvActive && typeof renderInventoryList === 'function') {
        renderInventoryList();
      }
    }).catch(() => {});
  }

  // Fire all permitted secondary data endpoints concurrently without waiting on products/settings
  hydrateAllPermittedDataInParallel({ force: !silentRestore });
};

window.onAuthLocked = function onAuthLocked() {
  state._settingsLoadedAuth = false;
  state._productsLoadedAuth = false;
  state._productsCostVisible = false;
  state._invoicesLoaded = false;
  state._receiptsLoaded = false;
  state._customersLoaded = false;
  state._dashboardLoaded = false;
  state._ordersLoaded = false;
};

async function initApp() {
  updateDateTimeDisplay();
  setInterval(updateDateTimeDisplay, 60000);
  checkDatabaseStatus();
  setInterval(checkDatabaseStatus, 60000);

  // استرجاع اسم الموظف الأخير من الذاكرة المحلية للتسهيل
  const lastEmployee = localStorage.getItem('last_employee_name');
  if (lastEmployee) {
    const empInput = document.getElementById('invEmployeeName');
    if (empInput) empInput.value = lastEmployee;
    const rcpInput = document.getElementById('rcpEmployeeName');
    if (rcpInput) rcpInput.value = lastEmployee;
    const auditInput = document.getElementById('invAuditEmployeeName');
    if (auditInput) auditInput.value = lastEmployee;
    const floatingAuditInput = document.getElementById('floatingInvAuditEmployeeName');
    if (floatingAuditInput) floatingAuditInput.value = lastEmployee;
  }

  // تطبيق حالة طي شبكة الماركات المحفوظة
  applyStoredBrandCollapseStates();

  // إعداد التنقل بين التبويبات
  setupNavigation();

  // إعداد البحث في الكتالوج والفواتير
  setupSearchListeners();

  // إعداد البحث المرئي الذكي عن المنتجات
  setupLiveProductSearch();

  // تحديث شريط الفاتورة العائم
  updateFloatingCartUI();

  // قراءة المسار المباشر من المتصفح (SPA Router) لفتح الصفحة المطلوبة فوراً
  // دعم /admin/xxx أو /xxx (للتوافق مع الإصدارات القديمة)
  const pathParts = window.location.pathname.replace(/^\/+/, '').split('/');
  const isAdminPath = pathParts[0].toLowerCase() === 'admin';
  let initialPath = (isAdminPath ? (pathParts[1] || '') : pathParts[0]).toLowerCase();
  let initialSection = (isAdminPath ? (pathParts[1] || '') : pathParts[0]).toLowerCase();
  let initialEntityId = (isAdminPath ? (pathParts[2] || '') : pathParts[1]) || '';
  let initialSubTab = (isAdminPath ? (pathParts[2] || '') : '') || '';

  // دعم الاستعلامات عبر Hash أو Query Parameters (?tab=store-manager&sub=products أو #store-manager/products)
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const hashVal = (window.location.hash || '').replace(/^#\/?/, '').trim().toLowerCase();
    const hashParts = hashVal ? hashVal.split('/') : [];

    if (urlParams.get('tab')) {
      initialPath = urlParams.get('tab').toLowerCase();
      if (urlParams.get('sub')) initialSubTab = urlParams.get('sub').toLowerCase();
    } else if (hashParts[0]) {
      initialPath = hashParts[0];
      if (hashParts[1]) initialSubTab = hashParts[1];
    }
  } catch (e) {}

  let initialTab = ROUTE_MAP[initialPath] || 'catalog';

  // تحميل الإعدادات والمنتجات بالتوازي الفوري (بدون أي انتظار متسلسل!)
  const settingsPromise = loadSettings();

  // معالجة فتح صنف مباشر عبر الرابط: /product/:id أو /products/:id
  if (initialSection === 'product' || initialSection === 'products') {
    enterPublicViewMode();
    actuallySwitchTab('catalog', false);
    const productsPromise = loadProducts({ immediate: true });
    await Promise.allSettled([settingsPromise, productsPromise]);
    updateCatalogViewModeUI();
    if (initialEntityId) {
      const targetProd = (state.products || []).find(p =>
        String(p.id).toLowerCase() === initialEntityId.toLowerCase() ||
        String(p.code || '').toLowerCase() === initialEntityId.toLowerCase() ||
        String(p.barcode || '').toLowerCase() === initialEntityId.toLowerCase()
      );
      if (targetProd) {
        openProductDetailSheet(targetProd.id);
        document.title = targetProd.name + ' | ' + ((state.settings && state.settings.companyName) || 'رامز عطاطرة');
      } else {
        showToast('لم يتم العثور على الصنف المطلوب', 'warning');
      }
    }
    if (window.currentUser) hydrateAllPermittedDataInParallel();
  } else if (initialTab === 'customers') {
    if (initialEntityId) enterPublicViewMode();
    actuallySwitchTab('customers', false);
    const productsPromise = loadProducts({ immediate: true });
    if (window.currentUser || initialEntityId) {
      await Promise.allSettled([settingsPromise, loadCustomers(), productsPromise]);
      renderCustomerTab();
      if (initialEntityId) {
        setTimeout(() => openCustomerStatementModal(initialEntityId), 150);
      }
      if (window.currentUser) hydrateAllPermittedDataInParallel();
    } else {
      await Promise.allSettled([settingsPromise, productsPromise]);
    }
  } else if (initialTab === 'invoices-list') {
    if (initialEntityId) enterPublicViewMode();
    actuallySwitchTab('invoices-list', false);
    const productsPromise = loadProducts({ immediate: true });
    if (window.currentUser || initialEntityId) {
      await Promise.allSettled([settingsPromise, loadInvoices(), productsPromise]);
      if (initialEntityId) {
        setTimeout(() => openInvoiceViewModalById(initialEntityId), 150);
      }
      if (window.currentUser) hydrateAllPermittedDataInParallel();
    } else {
      await Promise.allSettled([settingsPromise, productsPromise]);
    }
  } else if (initialTab === 'receipts') {
    actuallySwitchTab('receipts', false);
    const productsPromise = loadProducts({ immediate: true });
    if (window.currentUser) {
      await Promise.allSettled([settingsPromise, loadReceipts(), productsPromise]);
      hydrateAllPermittedDataInParallel();
    } else {
      await Promise.allSettled([settingsPromise, productsPromise]);
    }
  } else if (initialTab === 'settings') {
    actuallySwitchTab('settings', false);
    await Promise.allSettled([settingsPromise, loadProducts({ immediate: true })]);
    if (window.currentUser) hydrateAllPermittedDataInParallel();
  } else if (initialTab === 'inventory') {
    actuallySwitchTab('inventory', false);
    await Promise.allSettled([settingsPromise, loadProducts({ immediate: true })]);
    renderInventoryList();
    if (window.currentUser) hydrateAllPermittedDataInParallel();
  } else if (initialTab === 'home') {
    actuallySwitchTab('home', false);
    const productsPromise = loadProducts({ immediate: true });
    if (window.currentUser) {
      await Promise.allSettled([settingsPromise, loadDashboard(), productsPromise]);
      hydrateAllPermittedDataInParallel();
    } else {
      await Promise.allSettled([settingsPromise, productsPromise]);
    }
  } else if (initialTab === 'dashboard') {
    actuallySwitchTab('dashboard', false);
    const productsPromise = loadProducts({ immediate: true });
    if (window.currentUser) {
      await Promise.allSettled([settingsPromise, loadDashboard(), productsPromise]);
      hydrateAllPermittedDataInParallel();
    } else {
      await Promise.allSettled([settingsPromise, productsPromise]);
    }
  } else if (initialTab === 'store-manager') {
    actuallySwitchTab('store-manager', false);
    const productsPromise = loadProducts({ immediate: true });
    if (window.currentUser) {
      await Promise.allSettled([settingsPromise, loadAdminStoreManager(), productsPromise]);
    } else {
      await Promise.allSettled([settingsPromise, productsPromise]);
    }
    if (initialSubTab) {
      setTimeout(() => switchStoreSubtab(initialSubTab, false), 100);
    }
  } else {
    // الكتالوج أو المبيعات الافتراضية — تحميل الإعدادات والمنتجات بالتوازي الفوري!
    updateCatalogViewModeUI();
    if (initialTab && initialTab !== 'catalog') {
      actuallySwitchTab(initialTab, false);
    } else {
      const cleanPath = window.location.pathname === '/' ? '/admin/home' : (window.location.pathname.startsWith('/admin') ? window.location.pathname : '/admin/home');
      window.history.replaceState({ tabId: 'catalog', page: cleanPath }, PAGE_TITLES['catalog'], cleanPath);
      document.title = PAGE_TITLES['catalog'];
    }
    await Promise.allSettled([settingsPromise, loadProducts({ immediate: true })]);
    if (window.currentUser) hydrateAllPermittedDataInParallel();
  }
}

// إدارة التبويبات والتاريخ مع حماية الإعدادات
// -------------------------------------------------------------
const SETTINGS_PASSWORD = '';

function openSettingsPasswordModal() {
  const modal = document.getElementById('settingsPasswordModal');
  const input = document.getElementById('settingsPasswordInput');
  const err = document.getElementById('settingsPasswordError');
  if (modal) modal.style.display = 'flex';
  if (err) err.style.display = 'none';
  if (input) {
    input.value = '';
    input.type = 'password';
    const btn = document.getElementById('btnToggleEye');
    if (btn) btn.textContent = '👁️';
    setTimeout(() => input.focus(), 150);
  }
}

function closeSettingsPasswordModal() {
  const modal = document.getElementById('settingsPasswordModal');
  if (modal) modal.style.display = 'none';
}

function _canUserAccessSettings(user) {
  if (!user) return false;
  if (user.isSuperAdmin || user.role === 'super_admin' || user.role === 'admin') return true;
  if (Array.isArray(user.permissions)) {
    const allowed = [
      'settings.view', 'settings.edit', 'settings.system_admin',
      'telegram.view', 'telegram.edit', 'notifications.view',
      'automation.view', 'integrations.view', 'users.view',
      'security.view', 'backups.view', 'audit.view'
    ];
    return allowed.some(p => user.permissions.includes(p));
  }
  return false;
}

async function verifySettingsPassword() {
  const input = document.getElementById('settingsPasswordInput');
  const err = document.getElementById('settingsPasswordError');
  if (!input) return;

  const entered = input.value.trim();
  if (_canUserAccessSettings(window.currentUser)) {
    state.settingsUnlocked = true;
    closeSettingsPasswordModal();
    actuallySwitchTab('settings');
    showToast('تم التحقق بنجاح! مرحباً بك في الإعدادات 🔓', 'success');
    return;
  }

  try {
    let payload = { pin: entered };
    if (window.DeviceIdentity && window.DeviceIdentity.isSupported()) {
      const proof = await window.DeviceIdentity.requestAndSignChallenge('login');
      payload = {
        pin: entered,
        deviceId: proof.deviceId,
        publicKeyJwk: proof.publicKeyJwk,
        challengeId: proof.challengeId,
        nonce: proof.nonce,
        signature: proof.signature
      };
    }
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success && data.user && _canUserAccessSettings(data.user)) {
      if (typeof applyUserRole === 'function') applyUserRole(data.user);
      state.settingsUnlocked = true;
      closeSettingsPasswordModal();
      actuallySwitchTab('settings');
      showToast('تم التحقق بنجاح! مرحباً بك في الإعدادات 🔓', 'success');
      return;
    }
    if (data && data.requires2FA && data.twoFactorToken) {
      closeSettingsPasswordModal();
      if (typeof showPinLockScreen === 'function') showPinLockScreen();
      if (typeof showLoginOtpChallenge === 'function') showLoginOtpChallenge(data);
      return;
    }
    if (data && data.code === 'DEVICE_PENDING') {
      closeSettingsPasswordModal();
      if (typeof showPinLockScreen === 'function') showPinLockScreen();
      if (typeof showDeviceBlockedState === 'function') showDeviceBlockedState('pending', data.device || null, false, data);
      return;
    }
  } catch (_) {}

  if (err) err.style.display = 'flex';
  input.classList.add('pin-shake');
  setTimeout(() => input.classList.remove('pin-shake'), 600);
  input.select();
}

function lockSettings() {
  state.settingsUnlocked = false;
  switchTab('catalog');
  showToast('تم قفل الإعدادات بنجاح 🔒', 'info');
}

function toggleSettingsPasswordVisibility() {
  const input = document.getElementById('settingsPasswordInput');
  const btn = document.getElementById('btnToggleEye');
  if (!input) return;
  if (input.type === 'password') {
    input.type = 'text';
    if (btn) btn.textContent = '🙈';
  } else {
    input.type = 'password';
    if (btn) btn.textContent = '👁️';
  }
}

function setupNavigation() {
  const tabBtns = document.querySelectorAll('.nav-tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-tab');
      switchTab(targetTab);
    });
  });
}

function switchTab(tabId, updateUrl = true) {
  // فحص صلاحيات المستخدم وفق RBAC (رفض افتراضي لأي تبويب غير مسموح به)
  if (window.currentUser) {
    if (window.PermissionGuard && typeof window.PermissionGuard.canAccessTab === 'function') {
      if (!window.PermissionGuard.canAccessTab(tabId, window.currentUser)) {
        showToast('عذراً، ليس لديك صلاحية للوصول إلى هذا القسم 🔒', 'warning');
        return;
      }
    } else {
      const canSettings = _canUserAccessSettings(window.currentUser);
      const isAdminTierUser = window.currentUser.isSuperAdmin || window.currentUser.role === 'super_admin' || window.currentUser.role === 'admin';
      if (tabId === 'settings' && !canSettings) {
        showToast('عذراً، هذا القسم متاح للمصرح لهم فقط 🔒', 'warning');
        return;
      }
      if (!isAdminTierUser && (tabId === 'dashboard' || tabId === 'brands-audit')) {
        showToast('عذراً، هذا القسم متاح للمدير العام فقط 🔒', 'warning');
        return;
      }
    }
  }
  // فحص حماية تبويب الإعدادات برمز الدخول المعتمد
  if (tabId === 'settings' && !state.settingsUnlocked) {
    openSettingsPasswordModal();
    return;
  }
  actuallySwitchTab(tabId, updateUrl);
}

function actuallySwitchTab(tabId, updateUrl = true) {
  if (window.currentUser && window.PermissionGuard && typeof window.PermissionGuard.canAccessTab === 'function') {
    if (!window.PermissionGuard.canAccessTab(tabId, window.currentUser)) {
      const fallback = window.PermissionGuard.getFirstAllowedTab(window.currentUser);
      if (fallback && fallback !== tabId) {
        tabId = fallback;
      } else {
        showToast('عذراً، ليس لديك صلاحية للوصول إلى هذا القسم 🔒', 'warning');
        return;
      }
    }
  }
  if (typeof window !== 'undefined' && window.navigator && window.navigator.vibrate) {
    try { window.navigator.vibrate(12); } catch (e) {}
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });

  // إلغاء وتفعيل أزرار التبويبات
  document.querySelectorAll('.nav-tab-btn, .mob-nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });

  // إخفاء وإظهار المحتوى للتبويب المحدد
  document.querySelectorAll('.tab-content').forEach(content => {
    content.classList.toggle('active', content.id === `tab-${tabId}`);
  });

  // تحديث الرابط النظيف في شريط عنوان المتصفح وعنوان الصفحة
  const routePath = TAB_TO_ROUTE[tabId] || ('/' + tabId);
  const pageTitle = PAGE_TITLES[tabId] || 'نظام أبو رامز للمبيعات';
  document.title = pageTitle;

  if (updateUrl && typeof window !== 'undefined' && window.history) {
    if (window.location.pathname !== routePath) {
      window.history.pushState({ tabId: tabId, page: routePath }, pageTitle, routePath);
    }
  }

  // تحديث البيانات بحسب التبويب
  if (tabId === 'store-manager') {
    loadAdminStoreManager();
  } else if (tabId === 'invoices-list') {
    loadInvoices();
  } else if (tabId === 'home' || tabId === 'dashboard') {
    loadDashboard();
  } else if (tabId === 'catalog') {
    if (Array.isArray(state.products) && state.products.length > 0) {
      renderBrandsRibbon('catalog');
      renderCatalog(true);
    }
    const isFresh = state._productsLoaded && state._productsLoadedAuth && (Date.now() - (state._productsLoadedAt || 0) < 60000);
    if (!isFresh) {
      loadProducts({ immediate: true }).then(() => {
        renderBrandsRibbon('catalog');
        renderCatalog(true);
      });
    }
  } else if (tabId === 'create-invoice') {
    updateInvoiceDropdown();
    setInvoiceType(state.invoiceType || 'sales');
  } else if (tabId === 'receipts') {
    loadReceipts();
    const lastEmp = localStorage.getItem('last_employee_name');
    const rcpEmp = document.getElementById('rcpEmployeeName');
    if (lastEmp && rcpEmp && !rcpEmp.value) rcpEmp.value = lastEmp;
  } else if (tabId === 'customers') {
    loadCustomers().then(() => renderCustomerTab());
  } else if (tabId === 'inventory') {
    if (Array.isArray(state.products) && state.products.length > 0) {
      renderBrandsRibbon('inventory');
      renderInventoryList();
    }
    const isFresh = state._productsLoaded && state._productsLoadedAuth && (Date.now() - (state._productsLoadedAt || 0) < 60000);
    if (!isFresh) {
      loadProducts({ immediate: true }).then(() => {
        renderBrandsRibbon('inventory');
        renderInventoryList();
      });
    }
    const lastEmp = localStorage.getItem('last_employee_name');
    const auditEmp = document.getElementById('invAuditEmployeeName');
    if (lastEmp && auditEmp && !auditEmp.value) auditEmp.value = lastEmp;
  } else if (tabId === 'settings') {
    if (window.SettingsDashboard && typeof window.SettingsDashboard.onSettingsOpened === 'function') {
      window.SettingsDashboard.onSettingsOpened();
    } else {
      loadBackupsList();
      if (typeof loadSecuritySettingsTab === 'function') loadSecuritySettingsTab();
      if (typeof loadSyncMonitor === 'function') loadSyncMonitor();
      if (typeof loadTrustedDevices === 'function') loadTrustedDevices();
      if (typeof loadAuditLogs === 'function') loadAuditLogs();
    }
  } else if (tabId === 'brands-audit') {
    if (typeof runBrandAudit === 'function') {
      runBrandAudit();
    }
  } else if (tabId === 'warranties') {
    onWarrantiesTabActivated();
  }

  // إظهار أو إخفاء شريط الجرد العائم
  const floatingBar = document.getElementById('inventoryFloatingBar');
  if (floatingBar) {
    const canStocktake = !window.PermissionGuard || window.PermissionGuard.can('inventory.stocktake');
    floatingBar.style.display = (tabId === 'inventory' && canStocktake) ? 'flex' : 'none';
  }
  if (window.PermissionGuard && typeof window.PermissionGuard.applyElementGuards === 'function' && window.currentUser) {
    window.PermissionGuard.applyElementGuards(window.currentUser);
  }
}

// -------------------------------------------------------------
// التحكم في قائمة "المزيد" السفلية للهواتف (Mobile Bottom Sheet)
// -------------------------------------------------------------
function toggleMobileMoreSheet() {
  const backdrop = document.getElementById('mobMoreBackdrop');
  const sheet = document.getElementById('mobMoreSheet');
  if (!sheet) return;
  const isOpen = sheet.classList.contains('active');
  if (isOpen) {
    closeMobileMoreSheet();
  } else {
    sheet.classList.add('active');
    if (backdrop) backdrop.classList.add('active');
  }
}

function closeMobileMoreSheet() {
  const backdrop = document.getElementById('mobMoreBackdrop');
  const sheet = document.getElementById('mobMoreSheet');
  if (sheet) sheet.classList.remove('active');
  if (backdrop) backdrop.classList.remove('active');
}

function switchTabAndCloseMore(tabId) {
  closeMobileMoreSheet();
  switchTab(tabId);
}

function updateDateTimeDisplay() {
  const el = document.getElementById('currentDateDisplay');
  if (el) el.textContent = formatAppDateTime(new Date());
}

// -------------------------------------------------------------
// إدارة الإعدادات والربط
// -------------------------------------------------------------
let _loadSettingsPromise = null;
async function loadSettings(force = false) {
  if (!force && _loadSettingsPromise) return _loadSettingsPromise;
  _loadSettingsPromise = (async () => {
    try {
      const res = await fetch('/api/settings' + (force ? '?force=1' : ''), { cache: 'no-store' });
      const data = await res.json();
      if (data.success && data.settings) {
        state.settings = data.settings;
        state._telegramTokenLoaded = Boolean(data.settings.telegramBotToken);
        if (window.currentUser) state._settingsLoadedAuth = true;
        applySettingsToUI();
      }
    } catch (err) {
      console.error('فشل جلب الإعدادات:', err);
    } finally {
      _loadSettingsPromise = null;
    }
  })();
  return _loadSettingsPromise;
}

function applySettingsToUI() {
  const { companyName, companyPhone, companyAddress, currency, telegramBotToken, telegramChatId, invoiceFooterText } = state.settings;

  // رأس الصفحة
  const brandEl = document.getElementById('headerCompanyName');
  if (brandEl) brandEl.textContent = companyName;

  const brandIconEl = document.getElementById('adminHeaderBrandIcon');
  if (brandIconEl) {
    const _hdrLogo = state.settings.companyLogo || '/images/company-logo.png?v=2';
    brandIconEl.style.background = _hdrLogo.includes('company-logo') ? '#000' : '';
    brandIconEl.innerHTML = '<img src="' + escapeHtml(_hdrLogo) + '" alt="معرض أبو رامز" style="max-height:36px; max-width:36px; object-fit:contain; border-radius:8px;">';
  }

  const logoInput = document.getElementById('cfgCompanyLogo');
  if (logoInput) logoInput.value = state.settings.companyLogo || '';

  // شارة تيليجرام
  const tgBadge = document.getElementById('telegramHeaderBadge');
  const tgText = document.getElementById('telegramStatusText');
  const tgBanner = document.getElementById('telegramAlertBanner');

  const isTgConfigured = Boolean((telegramBotToken && telegramChatId) || state.settings.telegramConfigured);

  if (isTgConfigured) {
    if (tgBadge) tgBadge.className = 'header-info-badge badge-telegram';
    if (tgText) tgText.textContent = 'تيليجرام: متصل وجاهز 🚀';
    if (tgBanner) tgBanner.style.display = 'none';
  } else {
    if (tgBadge) tgBadge.className = 'header-info-badge badge-warning';
    if (tgText) tgText.textContent = 'تيليجرام: غير مهيأ ⚠️';
    if (tgBanner) tgBanner.style.display = 'flex';
  }

  // حقول الإعدادات
  const botInput = document.getElementById('cfgTelegramBotToken');
  const chatInput = document.getElementById('cfgTelegramChatId');
  const compInput = document.getElementById('cfgCompanyName');
  const phoneInput = document.getElementById('cfgCompanyPhone');
  const addrInput = document.getElementById('cfgCompanyAddress');
  const currSelect = document.getElementById('cfgCurrency');
  const footerInput = document.getElementById('cfgInvoiceFooter');

  if (botInput) {
    botInput.value = telegramBotToken || '';
    botInput.placeholder = (!telegramBotToken && state.settings.telegramConfigured)
      ? '•••••• (محفوظ ومثبت في قاعدة البيانات)'
      : 'مثال: 7123456789:AAH...';
  }
  if (chatInput) chatInput.value = telegramChatId || '';
  if (compInput) compInput.value = companyName || '';
  if (phoneInput) phoneInput.value = companyPhone || '';
  if (addrInput) addrInput.value = companyAddress || '';
  if (currSelect) currSelect.value = currency || 'شيكل';
  if (footerInput) footerInput.value = invoiceFooterText || '';
  const previewInput = document.getElementById('cfgPreviewBaseUrl');
  if (previewInput) previewInput.value = state.settings.previewBaseUrl || '';

  if (window.SettingsDashboard && typeof window.SettingsDashboard.updateSettingsMetaUI === 'function') {
    window.SettingsDashboard.updateSettingsMetaUI(state.settings);
  }
}

async function saveCompanySettings() {
  const companyName = document.getElementById('cfgCompanyName').value.trim();
  const companyPhone = document.getElementById('cfgCompanyPhone').value.trim();
  const companyAddress = document.getElementById('cfgCompanyAddress').value.trim();
  const currency = document.getElementById('cfgCurrency').value;
  const invoiceFooterText = document.getElementById('cfgInvoiceFooter').value.trim();
  const telegramBotToken = document.getElementById('cfgTelegramBotToken').value.trim();
  const telegramChatId = document.getElementById('cfgTelegramChatId').value.trim();
  const previewInput = document.getElementById('cfgPreviewBaseUrl');
  const previewBaseUrl = previewInput ? previewInput.value.trim() : '';
  const logoInput = document.getElementById('cfgCompanyLogo');
  const companyLogo = logoInput ? logoInput.value.trim() : '';

  const payload = {
    companyName,
    companyPhone,
    companyAddress,
    currency,
    invoiceFooterText,
    previewBaseUrl,
    companyLogo
  };
  // لا ترسل قيماً فارغة لتيليجرام حتى لا تمسح الإعدادات المثبتة في قاعدة البيانات بالخطأ
  if (telegramBotToken) payload.telegramBotToken = telegramBotToken;
  if (telegramChatId) payload.telegramChatId = telegramChatId;

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      state.settings = data.settings;
      applySettingsToUI();
      renderCatalog();
      updateInvoiceSummary();
      showToast('تم حفظ الإعدادات بنجاح', 'success');
    } else {
      showToast(data.error || 'حدث خطأ أثناء الحفظ', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم', 'error');
  }
}

async function testTelegramConnection() {
  const telegramBotToken = document.getElementById('cfgTelegramBotToken').value.trim();
  const telegramChatId = document.getElementById('cfgTelegramChatId').value.trim();
  const companyName = document.getElementById('cfgCompanyName').value.trim();

  if ((!telegramBotToken || !telegramChatId) && !(state.settings && state.settings.telegramConfigured)) {
    showToast('يرجى ملء رمز البوت (Token) ومعرف المحادثة (Chat ID)', 'error');
    return;
  }

  showToast('جاري إرسال رسالة الاختبار عبر تيليجرام...', 'info');

  try {
    const res = await fetch('/api/telegram/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ telegramBotToken, telegramChatId, companyName })
    });
    const data = await res.json();
    if (data.success) {
      showToast('🎉 رائع! تم إرسال رسالة الاختبار لهاتفك بنجاح', 'success');
      // حفظ الإعدادات تلقائياً عند نجاح الاختبار
      saveCompanySettings();
    } else {
      showToast(`فشل الاختبار: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لفحص تيليجرام', 'error');
  }
}

// -------------------------------------------------------------
// إدارة النسخ الاحتياطي وحماية البيانات (Backup & Restore)
// -------------------------------------------------------------

async function loadBackupsList() {
  const tableBody = document.getElementById('backupsTableBody');
  if (!tableBody) return;

  try {
    tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1rem;">جاري جلب قائمة النسخ الاحتياطية...</td></tr>';
    const res = await fetch('/api/backups');
    const data = await res.json();

    if (data.success && Array.isArray(data.backups) && data.backups.length > 0) {
      if (window.SettingsDashboard && typeof window.SettingsDashboard.updateBackupsBadge === 'function') {
        window.SettingsDashboard.updateBackupsBadge(data.backups.length);
      }
      tableBody.innerHTML = data.backups.map((b, idx) => {
        const isAuto = b.isAuto || b.filename.includes('auto');
        const badge = isAuto 
          ? '<span class="badge" style="background: #e0f2fe; color: #0369a1;">تلقائي 🌙</span>'
          : '<span class="badge" style="background: #f1f5f9; color: #475569;">يدوي 👤</span>';

        return `
          <tr>
            <td style="font-weight: 700;">${idx + 1}</td>
            <td>
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 600; direction: ltr; text-align: right;">${escapeHtml(b.filename)}</div>
            </td>
            <td>${formatAppDateTime(b.createdAt)}</td>
            <td><span class="badge badge-primary">${b.sizeFormatted || (b.sizeBytes + ' B')}</span></td>
            <td>${badge}</td>
            <td style="text-align: center;">
              <a href="/api/backups/download/${encodeURIComponent(b.filename)}" class="btn btn-sm btn-secondary" title="تحميل ملف النسخة" download>
                <span>📥</span>
                <span>تحميل</span>
              </a>
              <button class="btn btn-sm btn-warning" onclick="restoreFromExistingBackup('${escapeHtml(b.filename)}')" title="استعادة هذه النسخة" style="margin-right: 4px;">
                <span>↩️</span>
                <span>استرجاع</span>
              </button>
            </td>
          </tr>
        `;
      }).join('');
    } else {
      if (window.SettingsDashboard && typeof window.SettingsDashboard.updateBackupsBadge === 'function') {
        window.SettingsDashboard.updateBackupsBadge(0);
      }
      tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">لا توجد نسخ احتياطية محفوظة حالياً على الخادم. اضغط "إنشاء نسخة جديدة" للبدء.</td></tr>';
    }
  } catch (err) {
    tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--danger); padding: 1rem;">تعذر جلب قائمة النسخ الاحتياطية</td></tr>';
  }
}

async function createAndDownloadBackup() {
  showToast('جاري إنشاء النسخة الاحتياطية الشاملة...', 'info');
  try {
    const res = await fetch('/api/backups/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'manual_download' })
    });
    const data = await res.json();
    if (data.success && data.backup) {
      showToast('✅ تم إنشاء النسخة بنجاح! جاري بدء التحميل...', 'success');
      const downloadUrl = `/api/backups/download/${encodeURIComponent(data.backup.filename)}`;
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = data.backup.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();

      loadBackupsList();
    } else {
      showToast(data.error || 'فشل إنشاء النسخة الاحتياطية', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لإنشاء النسخة الاحتياطية', 'error');
  }
}

async function sendBackupToTelegramNow() {
  const settings = state.settings || {};
  if (!settings.telegramConfigured && (!settings.telegramBotToken || !settings.telegramChatId)) {
    showToast('يرجى ضبط معرف ورمز بوت تيليجرام أولاً لإرسال النسخة الاحتياطية', 'error');
    return;
  }

  showToast('جاري إنشاء النسخة وإرسالها إلى تيليجرام...', 'info');
  try {
    const res = await fetch('/api/backups/send-telegram', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast('✈️ تم إرسال ملف النسخة الاحتياطية بنجاح إلى تيليجرام!', 'success');
      loadBackupsList();
    } else {
      showToast(`فشل الإرسال: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لإرسال النسخة الاحتياطية', 'error');
  }
}

async function handleRestoreFileInput(event) {
  const file = event.target.files[0];
  if (!file) return;

  if (!file.name.endsWith('.json')) {
    showToast('يرجى اختيار ملف نسخة احتياطية صالح بصيغة JSON (.json)', 'error');
    event.target.value = '';
    return;
  }

  showConfirmDialog({
    title: '⚠️ تأكيد استعادة النسخة الاحتياطية',
    message: `هل أنت متأكد من رغبتك في استعادة البيانات من الملف "${file.name}"؟ سيتم استبدال البيانات الحالية (مع حفظ نسخة أمان تلقائية قبل الاستعادة).`,
    confirmText: 'نعم، استعادة البيانات الآن',
    cancelText: 'إلغاء',
    isDanger: true,
    onConfirm: async () => {
      showToast('جاري استعادة البيانات والتحقق من سلامة الملف...', 'info');
      try {
        const formData = new FormData();
        formData.append('backupFile', file);

        const res = await fetch('/api/backups/restore', {
          method: 'POST',
          body: formData
        });

        const data = await res.json();
        if (data.success) {
          showToast(`🎉 تم استعادة البيانات بنجاح! (${data.counts.products} صنف، ${data.counts.invoices} فاتورة، ${data.counts.customers} زبون)`, 'success');
          await Promise.all([loadProducts(), loadInvoices(), loadCustomers(), loadReceipts(), loadDashboardStats()]);
          loadBackupsList();
        } else {
          showToast(data.error || 'فشلت عملية الاستعادة', 'error');
        }
      } catch (err) {
        showToast('تعذر رفع ملف الاستعادة إلى الخادم', 'error');
      } finally {
        event.target.value = '';
      }
    }
  });
}

function restoreFromExistingBackup(filename) {
  showConfirmDialog({
    title: '⚠️ استعادة نسخة احتياطية سابقة',
    message: `هل تريد استعادة البيانات المسجلة في ملف "${filename}"؟ سيتم تحديث المنتجات والفواتير والزبائن، مع الاحتفاظ بنسخة احتياطية احترازية.`,
    confirmText: 'استرجاع النسخة الآن',
    cancelText: 'إلغاء',
    isDanger: true,
    onConfirm: async () => {
      showToast('جاري استعادة النسخة...', 'info');
      try {
        const res = await fetch('/api/backups/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename })
        });
        const data = await res.json();
        if (data.success) {
          showToast('🎉 تم استرجاع النسخة الاحتياطية بنجاح!', 'success');
          await Promise.all([loadProducts(), loadInvoices(), loadCustomers(), loadReceipts(), loadDashboardStats()]);
          loadBackupsList();
        } else {
          showToast(data.error || 'فشلت الاستعادة', 'error');
        }
      } catch (e) {
        showToast('تعذر استعادة النسخة الاحتياطية', 'error');
      }
    }
  });
}

// -------------------------------------------------------------
// إدارة المنتجات والكتالوج
// -------------------------------------------------------------
let _loadProductsPromise = null;
let _loadProductsReqSeq = 0;
async function loadProducts(opts = {}) {
  const force = Boolean(opts && opts.force);
  const immediate = opts && opts.immediate !== undefined ? Boolean(opts.immediate) : true;
  if (!force && _loadProductsPromise) return _loadProductsPromise;

  const catalogEl = document.getElementById('productsGridContainer');
  if (catalogEl && (!state.products || state.products.length === 0) && !catalogEl.querySelector('.adm-skeleton-grid')) {
    catalogEl.innerHTML = `<div class="adm-skeleton-grid">${
      Array.from({ length: 8 }).map(() => `
        <div class="adm-skeleton-card">
          <div class="adm-skeleton-shimmer adm-sk-img"></div>
          <div class="adm-skeleton-shimmer adm-sk-line short"></div>
          <div class="adm-skeleton-shimmer adm-sk-line"></div>
          <div class="adm-skeleton-shimmer adm-sk-box"></div>
        </div>
      `).join('')
    }</div>`;
  }

  const reqSeq = ++_loadProductsReqSeq;
  const runPromise = (async () => {
    try {
      const res = await fetch('/api/products', { cache: 'no-store' });
      const data = await res.json();
      if (data.success && reqSeq === _loadProductsReqSeq) {
        const products = (data.products || []).filter(p => !p.isSuspended && !(p.name && (p.name.includes('ملغي') || p.name.includes('مجمد'))));
        // تسريع فوري للبحث: تجهيز نص الفهرسة لكل منتج مسبقاً (Instant Indexing)
        for (let i = 0; i < products.length; i++) {
          const p = products[i];
          const raw = (p.name + ' ' + (p.code || '') + ' ' + (p.brand || '') + ' ' + (p.brandAr || '') + ' ' + (p.category || '') + ' ' + (p.mainCategory || '')).toLowerCase();
          p._searchBlob = raw;
          p._searchBlobNorm = typeof normalizeArabic === 'function' ? normalizeArabic(raw) : raw;
        }
        state.products = products;
        state._productsLoaded = true;
        state._productsLoadedAt = Date.now();
        state._productsLoadedAuth = data.authenticated !== undefined ? Boolean(data.authenticated) : Boolean(window.currentUser);
        state._productsCostVisible = data.costVisible !== undefined
          ? Boolean(data.costVisible)
          : products.some(p => p.costPrice !== undefined);
        state._productsStockVisible = data.stockVisible !== undefined
          ? Boolean(data.stockVisible)
          : products.some(p => p.stock !== undefined);

        renderBrandsRibbon('catalog');
        const isInvActive = document.getElementById('tab-inventory')?.classList.contains('active');
        if (isInvActive) {
          renderBrandsRibbon('inventory');
        }
        renderCatalog(immediate);
        updateCategoryChips();
        updateInvoiceDropdown();
        populateSystemBrandsDatalist();
        if (typeof window.updateTodaySummary === 'function') window.updateTodaySummary();
      }
    } catch (err) {
      console.error('فشل تحميل المنتجات:', err);
    } finally {
      if (_loadProductsPromise === runPromise) {
        _loadProductsPromise = null;
      }
    }
  })();
  _loadProductsPromise = runPromise;
  return runPromise;
}

// -------------------------------------------------------------
// مزامنة الماركات في النظام وتوفيرها فوراً في القوائم الذكية
// -------------------------------------------------------------
function populateSystemBrandsDatalist() {
  const datalist = document.getElementById('systemBrandsList');
  if (!datalist) return;

  const brandsSet = new Set();

  if (Array.isArray(POPULAR_BRANDS)) {
    POPULAR_BRANDS.forEach(b => { if (b && b !== 'all') brandsSet.add(b); });
  }

  if (typeof BRAND_DETECT_RULES !== 'undefined' && Array.isArray(BRAND_DETECT_RULES)) {
    BRAND_DETECT_RULES.forEach(r => {
      if (r.brand && r.brand !== 'أخرى') brandsSet.add(r.brand);
      if (r.brandAr && r.brandAr !== 'أخرى / عام') brandsSet.add(r.brandAr);
    });
  }

  if (Array.isArray(state.products)) {
    state.products.forEach(p => {
      if (p.brand && p.brand !== 'أخرى') brandsSet.add(p.brand);
      if (p.brandAr && p.brandAr !== 'أخرى / عام') brandsSet.add(p.brandAr);
    });
  }

  const sorted = Array.from(brandsSet).sort((a, b) => a.localeCompare(b, 'ar'));
  datalist.innerHTML = sorted.map(b => `<option value="${escapeHtml(b)}"></option>`).join('');
}

// -------------------------------------------------------------
// الإدخال السريع لصنف وماركة جديدة داخل الفاتورة والمخزن
// -------------------------------------------------------------
function handleQnpNameInput(value) {
  const brandInput = document.getElementById('qnpBrand');
  if (brandInput && !brandInput.value.trim() && typeof detectBrandFromName === 'function') {
    const detected = detectBrandFromName(value);
    if (detected) {
      brandInput.value = detected.brand;
    }
  }
}

function handleQnpCostInput(value) {
  const cost = parseFloat(value);
  const sellInput = document.getElementById('qnpSell');
  if (!isNaN(cost) && cost > 0 && sellInput && (!sellInput.value || sellInput.dataset.autoFilled)) {
    sellInput.value = Math.round(cost * 1.15);
    sellInput.dataset.autoFilled = 'true';
  }
}

async function submitQuickNewProductForInvoice() {
  const nameInput = document.getElementById('qnpName');
  const brandInput = document.getElementById('qnpBrand');
  const costInput = document.getElementById('qnpCost');
  const sellInput = document.getElementById('qnpSell');
  const qtyInput = document.getElementById('qnpQty');

  if (!nameInput || !brandInput || !costInput) return;

  const name = nameInput.value.trim();
  const brand = brandInput.value.trim() || 'أخرى';
  const costPrice = parseFloat(costInput.value);
  let sellPrice = parseFloat(sellInput?.value);
  const qty = parseInt(qtyInput?.value) || 1;

  if (!name) {
    showToast('يرجى كتابة اسم الصنف الجديد', 'error');
    nameInput.focus();
    return;
  }

  if (isNaN(costPrice) || costPrice < 0) {
    showToast('يرجى تحديد سعر التكلفة (الشراء)', 'error');
    costInput.focus();
    return;
  }

  if (isNaN(sellPrice) || sellPrice <= 0) {
    sellPrice = costPrice > 0 ? Math.round(costPrice * 1.15) : 0;
  }

  const btn = document.getElementById('btnSubmitQuickProduct');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span> <span>جاري الحفظ...</span>';
  }

  try {
    const code = 'PRD-' + Math.floor(1000 + Math.random() * 9000);
    const isPurchase = state.invoiceType === 'purchase';

    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        name,
        brand,
        brandAr: brand,
        category: isPurchase ? 'مشتريات وتوريد' : 'أجهزة كهربائية وأدوات',
        costPrice,
        sellPrice,
        stock: isPurchase ? 0 : qty, // في المشتريات يزيد المخزون تلقائياً عند حفظ الفاتورة
        image: '',
        description: `صنف مضاف سريعاً - ماركة: ${brand}`
      })
    });

    const data = await res.json();
    if (data.success && data.product) {
      const newProd = data.product;

      // 1. تحديث قائمة المنتجات وشبكات الماركات فوراً
      await loadProducts();

      // 2. إدراج الصنف مباشرة في سلة الفاتورة الحالية
      const existing = state.cart.find(i => i.productId === newProd.id);
      if (existing) {
        existing.quantity += qty;
      } else {
        state.cart.push({
          productId: newProd.id,
          productName: newProd.name,
          productImage: newProd.image || '',
          costPrice: parseFloat(newProd.costPrice) || 0,
          sellPrice: parseFloat(newProd.sellPrice) || 0,
          quantity: qty
        });
      }

      updateCartUI();
      updateFloatingCartUI();

      // 3. إعادة تعيين الحقول وإبقاء التركيز لإدخال الصنف التالي مباشرة
      nameInput.value = '';
      costInput.value = '';
      if (sellInput) {
        sellInput.value = '';
        delete sellInput.dataset.autoFilled;
      }
      if (qtyInput) qtyInput.value = '1';

      showToast(`تم حفظ "${newProd.name}" (ماركة ${brand}) وإضافته للفاتورة!`, 'success');
      nameInput.focus();
    } else {
      showToast(data.error || 'فشل حفظ الصنف الجديد', 'error');
    }
  } catch (err) {
    console.error('Error adding quick product:', err);
    showToast('حدث خطأ أثناء حفظ الصنف', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>➕</span> <span>إضافة وحفظ (Enter)</span>';
    }
  }
}

// -------------------------------------------------------------
// الأيقونات المميزة للماركات
// -------------------------------------------------------------
// -------------------------------------------------------------
// قائمة الماركات الأكثر طلباً وشهرة للوصول الفوري
// -------------------------------------------------------------
const POPULAR_BRANDS = [
  'Simfer',
  'Manger Home',
  'RAF',
  'LG',
  'Samsung',
  'Beko',
  'Lawrence',
  'Luxor',
  'Universal',
  'Haier',
  'Midea',
  'Sharp',
  'TCL',
  'Bompani',
  'Crest',
  'Trust',
  'Zacash'
];

// الأيقونات المميزة والتسميات المعتمدة للماركات
const BRAND_ICONS = {
  'LG': { icon: '🔴', color: '#c41230', displayAr: 'ال جي (LG)' },
  'Samsung': { icon: '🔷', color: '#1428a0', displayAr: 'سامسونج' },
  'Beko': { icon: '🔵', color: '#0055a5', displayAr: 'بيكو' },
  'Universal': { icon: '⭐', color: '#0284c7', displayAr: 'يونيفرسال' },
  'Haier': { icon: '🌀', color: '#0066b2', displayAr: 'هاير' },
  'Midea': { icon: '❄️', color: '#008ad2', displayAr: 'ميديا' },
  'Sharp': { icon: '⚡', color: '#e60012', displayAr: 'شارب' },
  'TCL': { icon: '📺', color: '#e50012', displayAr: 'تي سي ال' },
  'Crest': { icon: '👑', color: '#d97706', displayAr: 'كريست' },
  'Trust': { icon: '🛡️', color: '#4f46e5', displayAr: 'ترست' },
  'Lawrence': { icon: '📻', color: '#7c3aed', displayAr: 'لورنس' },
  'Atlantic': { icon: '🌊', color: '#0891b2', displayAr: 'اتلانتيك' },
  'Samex': { icon: '🔥', color: '#ea580c', displayAr: 'سامكس' },
  'Molar': { icon: '🧊', color: '#059669', displayAr: 'مولار' },
  'General Lux': { icon: '✨', color: '#b45309', displayAr: 'جنرال لوكس' },
  'General Queen': { icon: '👑', color: '#ca8a04', displayAr: 'جنرال كوين' },
  'Bompani': { icon: '🍳', color: '#dc2626', displayAr: 'بومباني' },
  'Simfer': { icon: '🍲', color: '#b91c1c', displayAr: 'سيمفير / سمفير' },
  'Manger Home': { icon: '🏠', color: '#475569', displayAr: 'منجر هوم / مانجر' },
  'Luxor': { icon: '💡', color: '#f59e0b', displayAr: 'لوكسر' },
  'Zacash': { icon: '🍹', color: '#10b981', displayAr: 'زكش / زاكاش' },
  'Candy': { icon: '🍬', color: '#ec4899', displayAr: 'كاندي' },
  'Tefal': { icon: '🍳', color: '#e11d48', displayAr: 'تيفال' },
  'Matrix': { icon: '🖥️', color: '#6366f1', displayAr: 'ماتركس' },
  'Prestige': { icon: '🏆', color: '#8b5cf6', displayAr: 'برستيج' },
  'KMG': { icon: '🧊', color: '#0284c7', displayAr: 'كي ام جي' },
  'ADC': { icon: '🔌', color: '#64748b', displayAr: 'ADC' },
  'iPlug': { icon: '🔌', color: '#06b6d4', displayAr: 'ايبلوج' },
  'Dahua': { icon: '📹', color: '#0ea5e9', displayAr: 'دهوا' },
  'Hisense': { icon: '📺', color: '#0d9488', displayAr: 'هايسنس' },
  'RAF': { icon: '⚡', color: '#ea580c', displayAr: 'راف (RAF)' },
  'Mega': { icon: '⚡', color: '#0284c7', displayAr: 'ميجا' },
  'Yafa': { icon: '🍊', color: '#ea580c', displayAr: 'يافا' },
  'Magic': { icon: '🪄', color: '#9333ea', displayAr: 'ماجيك' },
  'Vision': { icon: '👁️', color: '#0d9488', displayAr: 'فيجين' },
  'Moulinex': { icon: '🥣', color: '#dc2626', displayAr: 'مولينكس' },
  'Jennar': { icon: '🔥', color: '#b91c1c', displayAr: 'جينار' },
  'Tiger': { icon: '🐅', color: '#d97706', displayAr: 'تايجر' },
  'Infinity': { icon: '♾️', color: '#7c3aed', displayAr: 'انفينيتي' },
  'Ariston': { icon: '🔥', color: '#e11d48', displayAr: 'اريستون' },
  'Konica': { icon: '❄️', color: '#2563eb', displayAr: 'كونيكا' },
  'Cravit': { icon: '🧊', color: '#0891b2', displayAr: 'كرافيت' },
  'BaByliss': { icon: '💇', color: '#ec4899', displayAr: 'بيبي ليس' },
  'Philips': { icon: '💡', color: '#1d4ed8', displayAr: 'فيليبس' }
};

function handleBrandSearchInput(context, val) {
  const term = (val || '').trim();
  if (context === 'catalog') {
    state.catalogBrandSearchTerm = term;
    const btnClear = document.getElementById('btnCatalogClearBrandSearch');
    if (btnClear) btnClear.style.display = term ? 'flex' : 'none';
    renderBrandsRibbon('catalog', term);
  } else {
    state.inventoryBrandSearchTerm = term;
    const btnClear = document.getElementById('btnInventoryClearBrandSearch');
    if (btnClear) btnClear.style.display = term ? 'flex' : 'none';
    renderBrandsRibbon('inventory', term);
  }
}

function clearBrandSearchInput(context) {
  if (context === 'catalog') {
    const input = document.getElementById('catalogBrandSearchInput');
    if (input) input.value = '';
    handleBrandSearchInput('catalog', '');
  } else {
    const input = document.getElementById('inventoryBrandSearchInput');
    if (input) input.value = '';
    handleBrandSearchInput('inventory', '');
  }
}

function setBrandTabFilter(context, tabName, btn) {
  if (context === 'catalog') {
    state.catalogBrandTabFilter = tabName;
    const parent = document.getElementById('catalogBrandTabs');
    if (parent) {
      parent.querySelectorAll('.brand-tab-btn').forEach(b => b.classList.remove('active'));
    }
  } else {
    state.inventoryBrandTabFilter = tabName;
    const parent = document.getElementById('inventoryBrandTabs');
    if (parent) {
      parent.querySelectorAll('.brand-tab-btn').forEach(b => b.classList.remove('active'));
    }
  }
  if (btn) btn.classList.add('active');
  const term = context === 'catalog' ? state.catalogBrandSearchTerm : state.inventoryBrandSearchTerm;
  renderBrandsRibbon(context, term);
}

function toggleBrandsViewMode(context) {
  const isCatalog = context === 'catalog';
  const displayArea = document.getElementById(isCatalog ? 'catalogBrandsDisplayArea' : 'inventoryBrandsDisplayArea');
  const iconEl = document.getElementById(isCatalog ? 'catalogBrandsViewIcon' : 'inventoryBrandsViewIcon');
  const textEl = document.getElementById(isCatalog ? 'catalogBrandsViewText' : 'inventoryBrandsViewText');

  if (!displayArea) return;

  const currentMode = isCatalog ? state.catalogBrandsViewMode : state.inventoryBrandsViewMode;
  const newMode = currentMode === 'ribbon' ? 'grid' : 'ribbon';

  if (isCatalog) {
    state.catalogBrandsViewMode = newMode;
  } else {
    state.inventoryBrandsViewMode = newMode;
  }

  if (newMode === 'grid') {
    displayArea.classList.remove('ribbon-mode');
    displayArea.classList.add('grid-mode');
    if (iconEl) iconEl.textContent = '⇄';
    if (textEl) textEl.textContent = 'عرض كشريط أفقي';
  } else {
    displayArea.classList.remove('grid-mode');
    displayArea.classList.add('ribbon-mode');
    if (iconEl) iconEl.textContent = '⊞';
    if (textEl) textEl.textContent = 'عرض كشبكة كاملة';
  }
}

// -------------------------------------------------------------
// زر طي وإخفاء شبكة الماركات الذكي (لتوفير المساحة)
// -------------------------------------------------------------
function toggleBrandsCollapse(context) {
  const isCatalog = context === 'catalog';
  const gridEl = document.getElementById(isCatalog ? 'catalogBrandsGrid' : 'inventoryBrandsGrid');
  const btnEl = document.getElementById(isCatalog ? 'btnToggleCatalogBrands' : 'btnToggleInventoryBrands');
  const noticeEl = document.getElementById(isCatalog ? 'catalogBrandsCollapsedNotice' : 'inventoryBrandsCollapsedNotice');

  if (!gridEl) return;

  const isCurrentlyCollapsed = gridEl.classList.contains('collapsed');
  const willCollapse = !isCurrentlyCollapsed;

  if (willCollapse) {
    gridEl.classList.add('collapsed');
    if (noticeEl) noticeEl.style.display = 'flex';
    if (btnEl) {
      btnEl.classList.add('collapsed-state');
      const icon = btnEl.querySelector('.toggle-icon');
      const text = btnEl.querySelector('.toggle-text');
      if (icon) icon.textContent = '🔽';
      if (text) text.textContent = 'إظهار الماركات';
      btnEl.title = 'إظهار شبكة الماركات لتصفحها واختيار الماركة';
    }
    localStorage.setItem(`${context}_brands_collapsed`, 'true');
    showToast('تم طي شبكة الماركات لتوفير مساحة العمل على الشاشة', 'info');
  } else {
    gridEl.classList.remove('collapsed');
    if (noticeEl) noticeEl.style.display = 'none';
    if (btnEl) {
      btnEl.classList.remove('collapsed-state');
      const icon = btnEl.querySelector('.toggle-icon');
      const text = btnEl.querySelector('.toggle-text');
      if (icon) icon.textContent = '🔼';
      if (text) text.textContent = 'إخفاء الماركات';
      btnEl.title = 'إخفاء شبكة الماركات لتوفير مساحة على الشاشة';
    }
    localStorage.removeItem(`${context}_brands_collapsed`);
  }
}

function applyStoredBrandCollapseStates() {
  // الماركات تظهر دائماً مفتوحة ومباشرة عند تحميل الصفحة
  try {
    localStorage.removeItem('catalog_brands_collapsed');
    localStorage.removeItem('inventory_brands_collapsed');
  } catch (e) {}

  ['catalog', 'inventory'].forEach(ctx => {
    const isCat = ctx === 'catalog';
    const gridEl = document.getElementById(isCat ? 'catalogBrandsGrid' : 'inventoryBrandsGrid');
    const btnEl = document.getElementById(isCat ? 'btnToggleCatalogBrands' : 'btnToggleInventoryBrands');
    const noticeEl = document.getElementById(isCat ? 'catalogBrandsCollapsedNotice' : 'inventoryBrandsCollapsedNotice');
    if (gridEl) gridEl.classList.remove('collapsed');
    if (noticeEl) noticeEl.style.display = 'none';
    if (btnEl) {
      btnEl.classList.remove('collapsed-state');
      const icon = btnEl.querySelector('.toggle-icon');
      const text = btnEl.querySelector('.toggle-text');
      if (icon) icon.textContent = '🔼';
      if (text) text.textContent = 'إخفاء الماركات';
    }
  });
}

// -------------------------------------------------------------
// إدارة وتوثيق اسم القائم على عملية الجرد
// -------------------------------------------------------------
function syncAuditEmployeeName(val) {
  const clean = (val || '').trim();
  const toolbarInput = document.getElementById('invAuditEmployeeName');
  const floatingInput = document.getElementById('invAuditEmployeeNameFloating');
  const modalInput = document.getElementById('modalAuditEmployeeInput');
  if (toolbarInput && toolbarInput.value !== val) toolbarInput.value = val;
  if (floatingInput && floatingInput.value !== val) floatingInput.value = val;
  if (modalInput && modalInput.value !== val) modalInput.value = val;
  if (clean) localStorage.setItem('last_employee_name', clean);
}

function openAuditEmployeeModal() {
  const modal = document.getElementById('auditEmployeeModal');
  const input = document.getElementById('modalAuditEmployeeInput');
  const saved = localStorage.getItem('last_employee_name') || '';
  if (input) {
    input.value = saved;
    setTimeout(() => input.focus(), 150);
  }
  if (modal) modal.classList.add('active');
}

function closeAuditEmployeeModal() {
  const modal = document.getElementById('auditEmployeeModal');
  if (modal) modal.classList.remove('active');
}

function confirmAuditEmployeeAndSave() {
  const input = document.getElementById('modalAuditEmployeeInput');
  const name = (input ? input.value : '').trim();
  if (!name) {
    showToast('⚠️ يرجى كتابة اسم القائم بالجرد للمتابعة', 'error');
    if (input) input.focus();
    return;
  }
  syncAuditEmployeeName(name);
  closeAuditEmployeeModal();
  saveInventoryBulkChanges();
}

// -------------------------------------------------------------
// إدارة شبكة الماركات الصغيرة الذكية (Compact Small Brands Grid)
// -------------------------------------------------------------
function renderBrandsRibbon(context, searchTerm = '') {
  const isCatalog = context === 'catalog';
  const gridEl = document.getElementById(isCatalog ? 'catalogBrandsGrid' : 'inventoryBrandsGrid') ||
                 document.getElementById(isCatalog ? 'catalogBrandsRibbon' : 'inventoryBrandsRibbon');
  if (!gridEl) return;

  const currentActive = isCatalog ? state.activeBrand : state.inventoryBrand;
  const term = (searchTerm || '').trim();

  // جمع إحصائيات الماركات بدقة
  const brandCounts = {};
  state.products.forEach(p => {
    const b = p.brand || 'أخرى';
    brandCounts[b] = (brandCounts[b] || 0) + 1;
  });

  const totalAll = state.products.length;

  // ترتيب جميع الماركات بحسب عدد الأصناف
  let sortedBrands = Object.entries(brandCounts)
    .filter(([b]) => b !== 'أخرى')
    .sort((a, b) => b[1] - a[1]);

  if (brandCounts['أخرى']) {
    sortedBrands.push(['أخرى', brandCounts['أخرى']]);
  }

  // تحديث شارة عدد الماركات
  const countBadge = document.getElementById(isCatalog ? 'catalogBrandsTotalCountBadge' : 'inventoryBrandsTotalCountBadge');
  if (countBadge) {
    countBadge.textContent = `(${sortedBrands.length} ماركة)`;
  }

  // تحديث زر "كل الماركات"
  const allBrandsBtn = document.getElementById(isCatalog ? 'btnCatalogAllBrands' : 'btnInventoryAllBrands');
  if (allBrandsBtn) {
    allBrandsBtn.classList.toggle('active', currentActive === 'all');
  }

  // تطبيق البحث الفوري إن وُجد
  if (term) {
    const termNorm = normalizeArabic(term);
    sortedBrands = sortedBrands.filter(([brandName]) => {
      const sample = state.products.find(p => p.brand === brandName);
      const meta = BRAND_ICONS[brandName];
      const arName = (meta && meta.displayAr) || (sample ? sample.brandAr : '') || '';

      const bNorm = normalizeArabic(brandName);
      const arNorm = normalizeArabic(arName);

      return matchArabicTerm(bNorm, termNorm) || matchArabicTerm(arNorm, termNorm);
    });
  }

  // بناء شبكة الماركات الصغيرة الحجم لسهولة الوصول المباشر
  let html = '';

  if (sortedBrands.length === 0) {
    html = `
      <div class="brand-no-results" style="padding: 0.6rem 1rem; color: var(--text-muted); display: inline-flex; align-items: center; gap: 0.5rem; font-size: 0.85rem;">
        <span>🔍 لا توجد ماركة مطابقة لـ "${escapeHtml(term)}"</span>
        <button type="button" class="btn btn-xs btn-secondary" onclick="clearBrandSearchInput('${context}')">مسح البحث</button>
      </div>
    `;
  } else {
    sortedBrands.forEach(([brandName, count]) => {
      const sample = state.products.find(p => p.brand === brandName);
      const meta = BRAND_ICONS[brandName] || { icon: '🏷️' };
      const isActive = currentActive === brandName;

      html += `
        <div class="brand-mini-chip ${isActive ? 'active' : ''}" onclick="selectBrandFilter('${context}', '${escapeHtml(brandName)}')" title="${escapeHtml(brandName)} (${count} صنف)">
          <span class="chip-icon">${meta.icon}</span>
          <span class="chip-name">${escapeHtml(brandName)}</span>
          <span class="chip-count">${count}</span>
        </div>
      `;
    });
  }

  gridEl.innerHTML = html;

  // تحديث شريط حالة الماركة المحددة (Brand Lock Banner)
  const hintEl = document.getElementById(isCatalog ? 'catalogBrandActiveHint' : 'invBrandActiveHint');
  const nameEl = document.getElementById(isCatalog ? 'catalogBrandActiveName' : 'invBrandActiveName');
  const countEl = document.getElementById(isCatalog ? 'catalogBrandActiveCount' : 'invBrandActiveCount');

  if (hintEl && nameEl) {
    if (currentActive && currentActive !== 'all') {
      const sample = state.products.find(p => p.brand === currentActive);
      const meta = BRAND_ICONS[currentActive];
      const title = meta && meta.displayAr ? `${currentActive} (${meta.displayAr})` : (sample && sample.brandAr ? `${sample.brand} (${sample.brandAr})` : currentActive);
      const brandItemCount = state.products.filter(p => (p.brand || 'أخرى') === currentActive).length;

      hintEl.style.display = 'flex';
      nameEl.textContent = title;
      if (countEl) countEl.textContent = `${brandItemCount.toLocaleString('en-US')} صنف`;
    } else {
      hintEl.style.display = 'none';
    }
  }
}

function selectBrandFilter(context, brandName) {
  if (context === 'catalog') {
    state.activeBrand = brandName;
    state.catalogCurrentPage = 1;
    // عند اختيار ماركة محددة، نصفر أي فلاتر تصنيفات كانت نشطة لكي تظهر جميع أصناف هذه الماركة
    state.activeMainCategory = 'all';
    state.activeCategory = 'all';
    renderHierarchicalCategories();

    // تحديث placeholder حقل البحث ليوضح للموظف أنه يبحث داخل هذه الماركة حصراً
    const searchInput = document.getElementById('catalogSearchInput');
    if (searchInput) {
      if (brandName !== 'all') {
        const meta = BRAND_ICONS[brandName];
        const sample = state.products.find(p => p.brand === brandName);
        const title = meta && meta.displayAr ? `${brandName} (${meta.displayAr})` : (sample && sample.brandAr ? `${sample.brand} (${sample.brandAr})` : brandName);
        searchInput.placeholder = `🔍 ابحث داخل منتجات ${title} فقط (مثال: غسالة، فرن، 50 بوصة)...`;
      } else {
        searchInput.placeholder = 'ابحث باسم المنتج، الموديل، أو الكود مع الماركة المختارة...';
      }
    }

    renderBrandsRibbon('catalog', state.catalogBrandSearchTerm);
    renderCatalog();
  } else if (context === 'inventory') {
    state.inventoryBrand = brandName;
    state.inventoryCurrentPage = 1;
    state.inventoryCategory = 'all';
    const catSelect = document.getElementById('invCategoryFilter');
    if (catSelect) catSelect.value = 'all';

    const invSearchInput = document.getElementById('inventorySearchInput');
    if (invSearchInput) {
      if (brandName !== 'all') {
        const meta = BRAND_ICONS[brandName];
        const sample = state.products.find(p => p.brand === brandName);
        const title = meta && meta.displayAr ? `${brandName} (${meta.displayAr})` : (sample && sample.brandAr ? `${sample.brand} (${sample.brandAr})` : brandName);
        invSearchInput.placeholder = `🔍 ابحث داخل مخزون ${title} فقط...`;
      } else {
        invSearchInput.placeholder = 'ابحث باسم الصنف، الموديل، الماركة، أو الكود...';
      }
    }

    renderBrandsRibbon('inventory', state.inventoryBrandSearchTerm);
    renderInventoryList();
  }
}

function scrollBrandsRibbon(context, offset) {
  const ribbon = document.getElementById(context === 'catalog' ? 'catalogBrandsRibbon' : 'inventoryBrandsRibbon');
  if (ribbon) {
    ribbon.scrollBy({ left: offset, behavior: 'smooth' });
  }
}

// الأيقونات والألوان لكل تصنيف رئيسي
const MAIN_CATEGORY_META = {
  'all': { icon: '🛍️', color: '#6366f1', label: 'جميع الأصناف' },
  'أجهزة كهربائية كبيرة': { icon: '🏠', color: '#2563eb', label: 'أجهزة كهربائية كبيرة' },
  'أدوات مطبخ': { icon: '🍳', color: '#d97706', label: 'أدوات مطبخ' },
  'أدوات منزل': { icon: '🧹', color: '#059669', label: 'أدوات منزل' },
  'أدوات شخصية': { icon: '💇', color: '#9333ea', label: 'أدوات شخصية' },
  'أخرى': { icon: '📦', color: '#64748b', label: 'أخرى' }
};

function updateCategoryChips() {
  renderHierarchicalCategories();
}

function renderHierarchicalCategories() {
  const mainContainer = document.getElementById('mainCategoriesContainer');
  const totalBadge = document.getElementById('categoriesHubTotalBadge');

  if (totalBadge) {
    const totalCount = Array.isArray(state.products) ? state.products.length : 0;
    if (state.activeMainCategory && state.activeMainCategory !== 'all') {
      const activeCount = state.products.filter(p => (p.mainCategory || 'أخرى') === state.activeMainCategory).length;
      totalBadge.textContent = `(${activeCount.toLocaleString('en-US')} من ${totalCount.toLocaleString('en-US')} صنف)`;
    } else {
      totalBadge.textContent = `(${totalCount.toLocaleString('en-US')} صنف)`;
    }
  }
  const subContainer = document.getElementById('subCategoriesContainer');
  const subWrapper = document.getElementById('subCategoriesWrapper');
  const subTitle = document.getElementById('subCategorySectionTitle');

  if (!mainContainer) return;

  // حساب عدد المنتجات في كل تصنيف رئيسي وفرعي
  const mainCounts = { all: state.products.length };
  const subCounts = {}; // { mainCat: { subCat: count } }

  state.products.forEach(p => {
    const mc = p.mainCategory || 'أخرى';
    const sc = p.category || 'أخرى متنوعة';
    mainCounts[mc] = (mainCounts[mc] || 0) + 1;
    subCounts[mc] = subCounts[mc] || {};
    subCounts[mc][sc] = (subCounts[mc][sc] || 0) + 1;
  });

  // رسم الأقسام الرئيسية (6 خانات: كل الأصناف + 5 أقسام)
  const mainOrder = ['all', 'أجهزة كهربائية كبيرة', 'أدوات مطبخ', 'أدوات منزل', 'أدوات شخصية', 'أخرى'];
  mainContainer.innerHTML = mainOrder.map(mc => {
    const meta = MAIN_CATEGORY_META[mc] || { icon: '📦', color: '#64748b', label: mc };
    const count = mainCounts[mc] || 0;
    const isActive = state.activeMainCategory === mc;
    return `
      <div class="main-cat-card ${isActive ? 'active' : ''}" onclick="selectMainCategory('${mc}')" 
           style="${isActive ? `border-color: ${meta.color}; background: linear-gradient(135deg, ${meta.color}10 0%, ${meta.color}20 100%);` : ''}">
        <span class="main-cat-icon">${meta.icon}</span>
        <div class="main-cat-info">
          <div class="main-cat-title" style="${isActive ? `color: ${meta.color};` : ''}">${meta.label}</div>
          <span class="main-cat-count" style="${isActive ? `background: ${meta.color}; color: white;` : ''}">${count.toLocaleString('en-US')} صنف</span>
        </div>
      </div>
    `;
  }).join('');

  // رسم التصنيفات الفرعية (إذا كان هناك قسم رئيسي مختار)
  if (state.activeMainCategory !== 'all' && subCounts[state.activeMainCategory]) {
    const subs = subCounts[state.activeMainCategory];
    const sortedSubs = Object.entries(subs).sort((a, b) => b[1] - a[1]);
    const meta = MAIN_CATEGORY_META[state.activeMainCategory] || { color: '#2563eb', label: state.activeMainCategory };

    if (subTitle) subTitle.textContent = `أقسام "${meta.label}" الفرعية:`;

    subContainer.innerHTML = [
      // زر "الكل" ضمن القسم الرئيسي
      `<button class="sub-chip ${state.activeCategory === 'all' ? 'active' : ''}" 
              onclick="setSubCategoryFilter('all')"
              style="${state.activeCategory === 'all' ? `background: ${meta.color}; border-color: ${meta.color};` : ''}">
        الكل
        <span class="sub-chip-count">(${(mainCounts[state.activeMainCategory] || 0).toLocaleString('en-US')})</span>
      </button>`,
      ...sortedSubs.map(([sub, cnt]) => `
        <button class="sub-chip ${state.activeCategory === sub ? 'active' : ''}" 
                onclick="setSubCategoryFilter('${sub}')"
                style="${state.activeCategory === sub ? `background: ${meta.color}; border-color: ${meta.color};` : ''}">
          ${sub}
          <span class="sub-chip-count">(${cnt.toLocaleString('en-US')})</span>
        </button>
      `)
    ].join('');

    if (subWrapper) subWrapper.style.display = 'flex';
  } else {
    if (subWrapper) subWrapper.style.display = state.activeMainCategory === 'all' ? 'none' : 'flex';
    if (subContainer) subContainer.innerHTML = '';
  }
}

function selectMainCategory(mainCat) {
  state.activeMainCategory = mainCat;
  state.activeCategory = 'all';
  state.catalogCurrentPage = 1;
  renderHierarchicalCategories();
  renderCatalog();
}

function setSubCategoryFilter(subCat) {
  state.activeCategory = subCat;
  state.catalogCurrentPage = 1;
  renderHierarchicalCategories();
  renderCatalog();
}

function setCategoryFilter(category) {
  state.activeCategory = category;
  state.catalogCurrentPage = 1;
  updateCategoryChips();
  renderCatalog();
}



// ═══════════════════════════════════════════════════════════════
// دوال التصفح بين صفحات الجداول (Pagination) - أداء فائق السرعة
// ═══════════════════════════════════════════════════════════════
function renderTablePagination(containerId, totalItems, currentPage, pageSize, goFnName, itemLabel) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (totalItems === 0) { container.innerHTML = ''; return; }
  const totalPages = Math.ceil(totalItems / pageSize);
  if (totalPages <= 1) {
    container.innerHTML = '<div style="text-align:center;color:var(--text-muted);font-size:0.85rem;padding:4px 0;">' + totalItems + ' ' + itemLabel + '</div>';
    return;
  }
  const start = (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, totalItems);
  let pages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || (p >= currentPage - 2 && p <= currentPage + 2)) {
      pages.push(p);
    } else if (pages[pages.length - 1] !== '...') {
      pages.push('...');
    }
  }
  const btns = pages.map(function(p) {
    if (p === '...') return '<span style="padding:4px 2px;color:var(--text-muted)">…</span>';
    const isActive = p === currentPage;
    return '<button onclick="' + goFnName + '(' + p + ')" style="padding:4px 10px;border-radius:6px;border:1px solid ' +
      (isActive ? 'var(--primary)' : 'var(--border)') + ';background:' +
      (isActive ? 'var(--primary)' : 'var(--bg-card)') + ';color:' +
      (isActive ? '#fff' : 'inherit') + ';cursor:pointer;font-size:0.82rem;font-weight:' +
      (isActive ? '700' : '400') + ';">' + p + '</button>';
  }).join('');
  container.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;gap:4px;padding:8px 0;flex-wrap:wrap;">' +
    '<span style="font-size:0.82rem;color:var(--text-muted);margin-left:8px;">' + start + '-' + end + ' من ' + totalItems + ' ' + itemLabel + '</span>' +
    '<button onclick="' + goFnName + '(' + (currentPage - 1) + ')"' + (currentPage <= 1 ? ' disabled' : '') + ' style="padding:4px 10px;border-radius:6px;border:1px solid var(--border);background:var(--bg-card);cursor:pointer;font-size:0.82rem;" title="السابق">‹ السابق</button>' +
    btns +
    '<button onclick="' + goFnName + '(' + (currentPage + 1) + ')"' + (currentPage >= totalPages ? ' disabled' : '') + ' style="padding:4px 10px;border-radius:6px;border:1px solid var(--border);background:var(--bg-card);cursor:pointer;font-size:0.82rem;" title="التالي">التالي ›</button>' +
    '</div>';
}

function goToInvoicesPage(page) {
  const totalPages = Math.ceil((state.invoices || []).length / (state.invoicesPageSize || 50));
  if (page < 1 || page > totalPages) return;
  state.invoicesCurrentPage = page;
  renderInvoicesTable();
  const tbl = document.getElementById('invoicesTableBody');
  if (tbl) tbl.closest('table') && tbl.closest('table').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function goToReceiptsPage(page) {
  const totalPages = Math.ceil((state.receipts || []).length / (state.receiptsPageSize || 50));
  if (page < 1 || page > totalPages) return;
  state.receiptsCurrentPage = page;
  renderReceiptsTable();
  const tbl = document.getElementById('receiptsTableBody');
  if (tbl) tbl.closest('table') && tbl.closest('table').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function goToCustomersPage(page) {
  const totalPages = Math.ceil((state.customers || []).length / (state.customersPageSize || 50));
  if (page < 1 || page > totalPages) return;
  state.customersCurrentPage = page;
  renderCustomerTab();
  const tbl = document.getElementById('customersMainTableBody');
  if (tbl) tbl.closest('table') && tbl.closest('table').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setupSearchListeners() {
  const catalogSearch = document.getElementById('catalogSearchInput');
  if (catalogSearch) {
    catalogSearch.addEventListener('input', (e) => {
      state.catalogSearch = e.target.value.trim().toLowerCase();
      state.catalogCurrentPage = 1;
      renderCatalog();
    });
  }

  let _invSearchTimer = null;
  const invoiceSearch = document.getElementById('invoicesSearchInput');
  if (invoiceSearch) {
    invoiceSearch.addEventListener('input', (e) => {
      clearTimeout(_invSearchTimer);
      _invSearchTimer = setTimeout(() => {
        state.invoicesSearch = e.target.value.trim().toLowerCase();
        state.invoicesCurrentPage = 1;
        renderInvoicesTable();
      }, 200);
    });
  }

}

// debounce helper فائق الأداء للكتالوج (مع دعم العرض الفوري 0ms عند التحميل الأولي وتحديث الصلاحيات)
let _renderCatalogTimer = null;
function renderCatalog(immediate = false) {
  if (_renderCatalogTimer) {
    clearTimeout(_renderCatalogTimer);
    _renderCatalogTimer = null;
  }
  if (immediate === true) {
    _doRenderCatalog();
    return;
  }
  _renderCatalogTimer = setTimeout(_doRenderCatalog, 160);
}

function updateCatalogQuickFilterCounts() {
  const all = state.products || [];
  let inStock = 0, lowStock = 0, outStock = 0, recent = 0;
  const recentCutoff = Date.now() - (14 * 24 * 60 * 60 * 1000);
  for (let i = 0; i < all.length; i++) {
    const p = all[i];
    const s = Math.max(0, parseInt(p.stock) || 0);
    if (s > 0) inStock++;
    else outStock++;
    if (s > 0 && s < 3) lowStock++;
    const ts = p.createdAt ? new Date(p.createdAt).getTime() : 0;
    if (ts && ts >= recentCutoff) recent++;
  }
  if (recent === 0 && all.length > 0) recent = Math.min(20, all.length);

  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
  setTxt('qfCountAll', all.length);
  setTxt('qfCountInStock', inStock);
  setTxt('qfCountLowStock', lowStock);
  setTxt('qfCountOutOfStock', outStock);
  setTxt('qfCountRecent', recent);

  document.querySelectorAll('#catalogQuickFilters .qf-chip').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-stock-filter') === (state.catalogStockFilter || 'all'));
  });
}

function setCatalogStockFilter(filter) {
  state.catalogStockFilter = filter || 'all';
  state.catalogCurrentPage = 1;
  updateCatalogQuickFilterCounts();
  renderCatalog();
  const bar = document.getElementById('catalogQuickFilters');
  if (bar && filter !== 'all') {
    bar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}
window.setCatalogStockFilter = setCatalogStockFilter;

function clearAllCatalogFilters() {
  state.catalogSearch = '';
  state.activeBrand = 'all';
  state.activeMainCategory = 'all';
  state.activeCategory = 'all';
  state.catalogStockFilter = 'all';
  state.catalogCurrentPage = 1;
  const input = document.getElementById('catalogSearchInput');
  if (input) input.value = '';
  if (typeof renderBrandsRibbon === 'function') renderBrandsRibbon('catalog');
  if (typeof updateCategoryChips === 'function') updateCategoryChips();
  updateCatalogQuickFilterCounts();
  renderCatalog();
}
window.clearAllCatalogFilters = clearAllCatalogFilters;

function _doRenderCatalog() {
  const container = document.getElementById('productsGridContainer');
  if (!container) return;

  updateCatalogQuickFilterCounts();

  // تطبيق نمط العرض المحفوظ (list | grid | table)
  const viewMode = state.catalogViewMode || 'list';
  container.classList.remove('view-list-mode', 'view-grid-mode', 'view-table-mode');
  container.classList.add(viewMode === 'table' ? 'view-table-mode' : (viewMode === 'grid' ? 'view-grid-mode' : 'view-list-mode'));

  const currency = state.settings.currency || 'شيكل';
  const stockFilter = state.catalogStockFilter || 'all';
  const recentCutoff = Date.now() - (14 * 24 * 60 * 60 * 1000);

  const catalogSearchWords = state.catalogSearch
    ? (typeof normalizeArabic === 'function' ? normalizeArabic(state.catalogSearch) : state.catalogSearch).split(/\s+/).filter(w => w.length > 0)
    : null;

  // تصفية المنتجات السريعة
  let filtered = state.products.filter(p => {
    // 1. فلتر الماركة
    if (state.activeBrand && state.activeBrand !== 'all') {
      if ((p.brand || 'أخرى') !== state.activeBrand) return false;
    }

    // 2. فلتر القسم الرئيسي
    if (state.activeMainCategory && state.activeMainCategory !== 'all') {
      if ((p.mainCategory || 'أخرى') !== state.activeMainCategory) return false;
    }

    // 3. فلتر القسم الفرعي
    if (state.activeCategory && state.activeCategory !== 'all') {
      if (p.category !== state.activeCategory) return false;
    }

    // 4. فلتر المخزون السريع
    const prodStock = Math.max(0, parseInt(p.stock) || 0);
    if (stockFilter === 'in_stock' && prodStock <= 0) return false;
    if (stockFilter === 'out_of_stock' && prodStock > 0) return false;
    if (stockFilter === 'low_stock' && !(prodStock > 0 && prodStock < 3)) return false;

    // 5. فلتر البحث السريع عالي الأداء (مُعالج مسبقاً بمطابقة كاملة للغة العربية)
    if (catalogSearchWords && catalogSearchWords.length > 0) {
      if (!p._searchBlobNorm) {
        p._searchBlobNorm = typeof normalizeArabic === 'function'
          ? normalizeArabic(p._searchBlob || (p.name + ' ' + (p.code || '') + ' ' + (p.brand || '') + ' ' + (p.brandAr || '') + ' ' + (p.category || '') + ' ' + (p.mainCategory || '')).toLowerCase())
          : (p._searchBlob || '').toLowerCase();
      }
      for (let i = 0; i < catalogSearchWords.length; i++) {
        if (!p._searchBlobNorm.includes(catalogSearchWords[i])) return false;
      }
    }

    return true;
  });

  if (stockFilter === 'recent') {
    const dated = filtered.filter(p => p.createdAt && new Date(p.createdAt).getTime() >= recentCutoff);
    if (dated.length > 0) {
      filtered = dated.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } else {
      filtered = [...filtered].sort((a, b) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        if (tb !== ta) return tb - ta;
        return String(b.id || '').localeCompare(String(a.id || ''));
      }).slice(0, 20);
    }
  } else {
    // فرز الأصناف: المتوفر أولاً
    filtered.sort((a, b) => {
      const stockA = Math.max(0, parseInt(a.stock) || 0);
      const stockB = Math.max(0, parseInt(b.stock) || 0);
      const aAvailable = stockA > 0;
      const bAvailable = stockB > 0;
      if (aAvailable && !bAvailable) return -1;
      if (!aAvailable && bAvailable) return 1;
      return stockB - stockA;
    });
  }

  const totalCount = filtered.length;

  if (totalCount === 0) {
    container.innerHTML = `
      <div class="adm-empty-state">
        <div class="adm-empty-icon">🔍</div>
        <h3>لم يتم العثور على أي منتجات مطابقة</h3>
        <p>جرب تغيير الماركة أو القسم أو فلتر المخزون أو البحث بكلمات أخرى</p>
        <button type="button" class="btn btn-primary btn-sm" style="margin-top:0.5rem;" onclick="clearAllCatalogFilters()">
          <span>↺</span>
          <span>مسح البحث والفلاتر</span>
        </button>
      </div>
    `;
    return;
  }

  const displayedCount = state.catalogCurrentPage * state.catalogPageSize;
  const pageProducts = filtered.slice(0, displayedCount);
  const zeroCount = filtered.reduce((acc, p) => acc + ((parseInt(p.stock) || 0) <= 0 ? 1 : 0), 0);

  // بناء شريط الصفحات المشترك
  let paginationHtml = '';
  if (displayedCount < totalCount) {
    paginationHtml = `
      <div class="catalog-pagination-box" style="grid-column: 1 / -1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 1.5rem; margin-top: 1rem; text-align: center; gap: 0.75rem;">
        <div style="font-size: 0.92rem;">
          تم عرض <strong>${Math.min(displayedCount, totalCount).toLocaleString('en-US')}</strong> من أصل <strong>${totalCount.toLocaleString('en-US')}</strong> منتج
        </div>
        <div style="display: flex; gap: 0.75rem; flex-wrap: wrap; justify-content: center;">
          <button class="btn btn-primary" onclick="loadMoreCatalogProducts()">
            <span>⬇️</span> عرض المزيد (24 منتج إضافي)
          </button>
          <button class="btn btn-secondary" onclick="loadAllCatalogProducts()">
            <span>👁️</span> عرض جميع المنتجات (${totalCount.toLocaleString('en-US')})
          </button>
        </div>
      </div>
    `;
  } else if (totalCount > state.catalogPageSize) {
    paginationHtml = `
      <div class="catalog-pagination-box" style="grid-column: 1 / -1; display: flex; justify-content: center; padding: 1.15rem; border-style: dashed; margin-top: 1rem; text-align: center;">
        <span style="font-size: 0.88rem;">✨ تم عرض جميع الأصناف المطابقة بالكامل (${totalCount.toLocaleString('en-US')} منتج)</span>
      </div>
    `;
  }

  // صلاحيات عرض الكمية ورأس المال مطابقة لحجب الخادم (تمنع إخفاء الكمية أثناء انتظار فحص الجلسة)
  const _hasAuthUser = Boolean(window.currentUser);
  const canSeeStock = _hasAuthUser
    ? (!window.PermissionGuard || window.PermissionGuard.canAny(['products.view_stock', 'inventory.view_quantities'], window.currentUser))
    : Boolean(state._productsStockVisible !== false);
  const canSeeCost = _hasAuthUser
    ? (!window.PermissionGuard || window.PermissionGuard.can('products.view_cost', window.currentUser))
    : Boolean(state._productsCostVisible);

  // نمط الجدول المضغوط (Table View Mode)
  if (viewMode === 'table') {
    const rowsHtml = pageProducts.map(prod => {
      const hasCostVal = prod.costPrice !== undefined && prod.costPrice !== null;
      const hasStockVal = prod.stock !== undefined && prod.stock !== null;
      const cost = parseFloat(prod.costPrice) || 0;
      const sell = parseFloat(prod.sellPrice) || 0;
      const profit = sell - cost;
      const profitMargin = sell > 0 ? ((profit / sell) * 100).toFixed(0) : 0;
      const cartItem = state.cart.find(item => item.productId === prod.id);
      const inCartQty = cartItem ? cartItem.quantity : 0;
      const currentStock = Math.max(0, parseInt(prod.stock) || 0);
      const isZeroStock = hasStockVal && currentStock === 0;
      const stockCls = isZeroStock ? 'zero' : (currentStock < 3 ? 'low' : 'ok');
      const imageUrl = prod.image || DEFAULT_PRODUCT_IMG;
      return `
        <tr class="${isZeroStock ? 'is-out-of-stock' : ''}" onclick="openProductDetailSheet('${prod.id}')">
          <td style="width:58px;"><img class="catalog-table-thumb" src="${imageUrl}" alt="${escapeHtml(prod.name)}" loading="lazy" onerror="this.src=DEFAULT_PRODUCT_IMG"></td>
          <td><span class="product-code">${escapeHtml(prod.code || '—')}</span></td>
          <td>
            <div class="catalog-table-name">${escapeHtml(prod.name)}</div>
            <div class="catalog-table-sub">${escapeHtml(prod.category || 'عام')}${prod.brand && prod.brand !== 'أخرى' ? ' • ' + escapeHtml(prod.brand) : ''}</div>
          </td>
          ${canSeeStock ? `<td>${hasStockVal ? `<span class="catalog-table-stock ${stockCls}">${isZeroStock ? 'نفد (0)' : currentStock}</span>` : '—'}</td>` : ''}
          ${canSeeCost ? `<td onclick="toggleCostPrice(event, '${prod.id}')" style="white-space:nowrap;">
            ${hasCostVal ? `<span class="cost-hidden-hint" id="costHint_${prod.id}" style="display:${_allCatalogCapitalVisible ? 'none' : 'inline-block'};">🔒 إظهار</span>
            <span class="cost-val" id="costVal_${prod.id}" style="display:${_allCatalogCapitalVisible ? 'inline-flex' : 'none'};">${cost.toLocaleString('en-US')} ${currency}</span>` : '—'}
          </td>` : ''}
          <td><span class="catalog-table-price">${sell.toLocaleString('en-US')} ${currency}</span></td>
          ${canSeeCost ? `<td style="white-space:nowrap;">
            ${hasCostVal ? `<div id="profitRow_${prod.id}" style="display:${_allCatalogCapitalVisible ? 'flex' : 'none'}; color:var(--adm-success-text); font-weight:800; font-size:0.8rem;">+${profit.toLocaleString('en-US')} (${profitMargin}%)</div>` : '—'}
          </td>` : ''}
          <td onclick="event.stopPropagation()" style="white-space:nowrap;">
            <div style="display:inline-flex; align-items:center; gap:0.35rem;">
              ${inCartQty > 0 ? `
                <button class="btn btn-xs btn-secondary" onclick="updateCartQuantity('${prod.id}', ${inCartQty - 1})">-</button>
                <strong style="min-width:20px; text-align:center;">${inCartQty}</strong>
                <button class="btn btn-xs btn-primary" onclick="updateCartQuantity('${prod.id}', ${inCartQty + 1})">+</button>
              ` : `
                <button class="btn btn-xs ${isZeroStock ? 'btn-outline-danger' : 'btn-primary'}" onclick="addToCart('${prod.id}')">➕ أضف</button>
              `}
              <button class="btn btn-xs btn-secondary" onclick="openEditProductModal('${prod.id}')" title="تعديل المنتج">✏️</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <div class="catalog-table-wrap">
        <table class="catalog-compact-table">
          <thead>
            <tr>
              <th>الصورة</th>
              <th>الكود</th>
              <th>اسم الصنف</th>
              ${canSeeStock ? '<th>المخزون</th>' : ''}
              ${canSeeCost ? '<th>رأس المال</th>' : ''}
              <th>سعر البيع</th>
              ${canSeeCost ? '<th>الربح</th>' : ''}
              <th>إجراء</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${paginationHtml}
    `;
    return;
  }

  let zeroDividerAdded = false;
  let cardsHtml = pageProducts.map(prod => {
    const hasCostVal = prod.costPrice !== undefined && prod.costPrice !== null;
    const hasStockVal = prod.stock !== undefined && prod.stock !== null;
    const cost = parseFloat(prod.costPrice) || 0;
    const sell = parseFloat(prod.sellPrice) || 0;
    const profit = sell - cost;
    const profitMargin = sell > 0 ? ((profit / sell) * 100).toFixed(0) : 0;

    const cartItem = state.cart.find(item => item.productId === prod.id);
    const inCartQty = cartItem ? cartItem.quantity : 0;

    const currentStock = Math.max(0, parseInt(prod.stock) || 0);
    const isZeroStock = hasStockVal && currentStock === 0;
    const isLowStock = hasStockVal && !isZeroStock && currentStock < 3;
    const imageUrl = prod.image || DEFAULT_PRODUCT_IMG;
    const stockStateClass = isZeroStock ? 'is-zero' : (isLowStock ? 'is-low' : 'is-ok');
    const stockLabelText = isZeroStock ? 'نفد (0)' : (isLowStock ? `منخفض: ${currentStock}` : `الكمية: ${currentStock}`);

    let dividerHtml = '';
    if (isZeroStock && !zeroDividerAdded) {
      zeroDividerAdded = true;
      dividerHtml = `
        <div class="zero-stock-divider">
          <div class="zero-title">
            <span style="font-size: 1.3rem;">⚠️</span>
            <span>أصناف نفدت كميتها من المخزون (الكمية = 0):</span>
          </div>
          <span class="zero-badge">${zeroCount} صنف نافد حالياً</span>
        </div>
      `;
    }

    return `
      ${dividerHtml}
      <div class="product-card ${isZeroStock ? 'is-out-of-stock' : ''}" onclick="openProductDetailSheet('${prod.id}')" style="cursor: pointer;">
        <div class="product-img-wrapper" title="انقر لعرض تفاصيل الصنف بالكامل">
          <img src="${imageUrl}" alt="${escapeHtml(prod.name)}" loading="lazy" onerror="this.src=DEFAULT_PRODUCT_IMG">
          <span class="product-category-tag">${escapeHtml(prod.category || 'عام')}</span>
          ${prod.brand && prod.brand !== 'أخرى' ? `<span class="product-brand-tag">🏷️ ${escapeHtml(prod.brand)}</span>` : ''}
          ${(Array.isArray(prod.images) && prod.images.length > 1) ? `<span class="product-photos-count-tag">📷 ${prod.images.length}</span>` : ''}
          ${(canSeeStock && hasStockVal) ? `<span class="product-stock-tag ${isZeroStock ? 'zero-stock-badge' : (isLowStock ? 'low-stock-badge' : 'in-stock-badge')}">${isZeroStock ? 'نفد (0)' : `المتوفر: ${currentStock}`}</span>` : ''}
          ${isZeroStock ? `<div class="zero-stock-overlay-badge"><span>نفد من المخزون</span></div>` : ''}
          <div class="product-img-preview-overlay">
            <span>👁️</span>
            <span>معاينة</span>
          </div>
        </div>

        <div class="product-content">
          <div class="product-code-row">
            <span class="product-code">${escapeHtml(prod.code || 'بدون كود')}</span>
            ${(canSeeStock && hasStockVal) ? `<span class="product-inline-qty ${stockStateClass}" title="الكمية المتوفرة في المخزون">📦 ${stockLabelText}</span>` : ''}
          </div>
          <h3 class="product-title" title="${escapeHtml(prod.name)}">${escapeHtml(prod.name)}</h3>

          <!-- مصفوفة الأسعار الشفافة للموظفين (متوافقة 100% مع كل الثيمات) -->
          <div class="employee-pricing-box">
            ${(canSeeCost && hasCostVal) ? `
            <div class="price-row prod-cost-field" data-sensitive="cost" onclick="toggleCostPrice(event, '${prod.id}')" title="انقر لإظهار أو إخفاء سعر رأس المال لهذا الصنف">
              <span class="price-label">
                <span>💰</span>
                <span>رأس المال:</span>
              </span>
              <div style="display: flex; align-items: center; gap: 6px;">
                <span class="cost-hidden-hint" id="costHint_${prod.id}" style="display: ${_allCatalogCapitalVisible ? 'none' : 'inline-block'};">🔒 اضغط للإظهار</span>
                <span class="price-val cost-val" id="costVal_${prod.id}" style="display: ${_allCatalogCapitalVisible ? 'inline-flex' : 'none'};">
                  ${cost.toLocaleString('en-US')} ${currency}
                  <span style="font-size: 0.7em; opacity: 0.75; margin-right: 4px;">(إخفاء)</span>
                </span>
              </div>
            </div>
            ` : ''}
            <div class="price-row">
              <span class="price-label">🏷️ سعر البيع:</span>
              <span class="price-val sell-val">${sell.toLocaleString('en-US')} ${currency}</span>
            </div>
            ${(canSeeCost && hasCostVal) ? `
            <div class="price-row col-profit" data-sensitive="profit" id="profitRow_${prod.id}" style="display: ${_allCatalogCapitalVisible ? 'flex' : 'none'};">
              <span class="price-label">🟢 الربح:</span>
              <span class="price-val profit-val">+${profit.toLocaleString('en-US')} ${currency} (${profitMargin}%)</span>
            </div>
            ` : ''}
          </div>

          <div class="product-actions" style="display: flex; gap: 0.35rem; flex-wrap: nowrap; align-items: center;" onclick="event.stopPropagation()">
            ${inCartQty > 0 ? `
              <div class="quantity-control" style="flex: 1; min-width: 0; justify-content: space-between;">
                <button class="quantity-btn" onclick="updateCartQuantity('${prod.id}', ${inCartQty - 1})">-</button>
                <span class="quantity-input" style="line-height: 32px;">${inCartQty} بالفاتورة</span>
                <button class="quantity-btn" onclick="updateCartQuantity('${prod.id}', ${inCartQty + 1})">+</button>
              </div>
            ` : `
              <button class="btn ${isZeroStock ? 'btn-outline-danger' : 'btn-primary'}" style="flex: 1; min-width: 0; white-space: nowrap;" onclick="addToCart('${prod.id}')">
                <span>➕</span>
                <span>${isZeroStock ? 'إضافة رغم النفاد' : 'إضافة للفاتورة'}</span>
              </button>
            `}
            <button class="btn btn-secondary btn-sm" onclick="openEditProductModal('${prod.id}')" title="تعديل المنتج">✏️</button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = cardsHtml + paginationHtml;
}



// 🔒 إظهار / إخفاء سعر رأس المال (التكلفة) في الكتالوج عند النقر على النص
// 🔒 إظهار / إخفاء سعر رأس المال لجميع الأصناف في الكتالوج دفعة واحدة
let _allCatalogCapitalVisible = false;
function toggleAllCatalogCapital() {
  _allCatalogCapitalVisible = !_allCatalogCapitalVisible;
  const costVals = document.querySelectorAll('.cost-val[id^="costVal_"], .cost-val[id^="invCostVal_"]');
  const costHints = document.querySelectorAll('.cost-hidden-hint[id^="costHint_"], .cost-hidden-hint[id^="invCostHint_"]');
  const profitRows = document.querySelectorAll('[id^="profitRow_"]');

  costVals.forEach(el => {
    el.style.display = _allCatalogCapitalVisible ? 'inline-flex' : 'none';
  });
  costHints.forEach(el => {
    el.style.display = _allCatalogCapitalVisible ? 'none' : 'inline-block';
  });
  profitRows.forEach(el => {
    el.style.display = _allCatalogCapitalVisible ? 'flex' : 'none';
  });

  const btnTexts = document.querySelectorAll('#btnToggleAllCapitalText, .btnToggleAllCapitalText');
  const btnIcons = document.querySelectorAll('#btnToggleAllCapitalIcon, .btnToggleAllCapitalIcon');
  btnTexts.forEach(el => { el.textContent = _allCatalogCapitalVisible ? 'إخفاء سعر رأس المال' : 'إظهار سعر رأس المال'; });
  btnIcons.forEach(el => { el.textContent = _allCatalogCapitalVisible ? '👁️' : '🔒'; });

  showToast(_allCatalogCapitalVisible ? '👁️ تم إظهار سعر رأس المال والربح لجميع أصناف الكتالوج' : '🔒 تم إخفاء سعر رأس المال والربح لجميع الأصناف', 'info');
}

function toggleCostPrice(event, productId) {
  if (event) event.stopPropagation();
  const valEls  = document.querySelectorAll(`#costVal_${productId}, #invCostVal_${productId}`);
  const hintEls = document.querySelectorAll(`#costHint_${productId}, #invCostHint_${productId}`);
  const profitEls = document.querySelectorAll(`#profitRow_${productId}`);
  if (!valEls || valEls.length === 0) return;
  const isVisible = valEls[0].style.display !== 'none';
  valEls.forEach(el => { el.style.display = isVisible ? 'none' : 'inline-flex'; });
  hintEls.forEach(el => { el.style.display = isVisible ? 'inline-block' : 'none'; });
  profitEls.forEach(el => { el.style.display = isVisible ? 'none' : 'flex'; });
}

function loadMoreCatalogProducts() {
  state.catalogCurrentPage++;
  renderCatalog();
}

function loadAllCatalogProducts() {
  state.catalogCurrentPage = 999;
  renderCatalog();
}

// -------------------------------------------------------------
// إدارة نافذة إضافة / تعديل منتج
// -------------------------------------------------------------
// ---------------------------------------------------------------
// كشف الماركة تلقائياً من اسم المنتج
// ---------------------------------------------------------------
const BRAND_DETECT_RULES = [
  { brand: 'LG',           brandAr: 'ال جي (LG)',           icon: '🔴', patterns: [/\bal\s*g[ei]\b/i, /\bال\s*جي\b/, /\blg\b/i] },
  { brand: 'Samsung',      brandAr: 'سامسونج',              icon: '🔷', patterns: [/samsung/i, /سامسونج/, /سامسونغ/] },
  { brand: 'Beko',         brandAr: 'بيكو',                 icon: '🔵', patterns: [/beko/i, /بيكو/] },
  { brand: 'Simfer',       brandAr: 'سيمفير / سمفير',       icon: '🍲', patterns: [/simfer/i, /سيمفير/, /سمفير/] },
  { brand: 'Manger Home',  brandAr: 'منجر هوم / مانجر',    icon: '🏠', patterns: [/manger\s*home/i, /منجر\s*هوم/, /مانجر\s*هوم/, /منجر\s*هوم/] },
  { brand: 'RAF',          brandAr: 'راف (RAF)',             icon: '⚡', patterns: [/\braf\b/i, /\bراف\b/] },
  { brand: 'Luxor',        brandAr: 'لوكسر',                icon: '💡', patterns: [/luxor/i, /لوكسر/, /لوكسور/] },
  { brand: 'Zacash',       brandAr: 'زكش / زاكاش',          icon: '🍹', patterns: [/zacash/i, /زكش/, /زاكاش/, /زكاش/] },
  { brand: 'Lawrence',     brandAr: 'لورنس',                icon: '📻', patterns: [/lawrence/i, /لورنس/] },
  { brand: 'Universal',    brandAr: 'يونيفرسال',            icon: '⭐', patterns: [/universal/i, /يونيفرسال/] },
  { brand: 'Haier',        brandAr: 'هاير',                 icon: '🌀', patterns: [/haier/i, /هاير/] },
  { brand: 'Midea',        brandAr: 'ميديا',                icon: '❄️', patterns: [/midea/i, /ميديا/] },
  { brand: 'Sharp',        brandAr: 'شارب',                 icon: '⚡', patterns: [/sharp/i, /شارب/] },
  { brand: 'TCL',          brandAr: 'تي سي ال',             icon: '📺', patterns: [/\btcl\b/i, /تي\s*سي\s*ال/] },
  { brand: 'Bompani',      brandAr: 'بومباني',              icon: '🍳', patterns: [/bompani/i, /بومباني/] },
  { brand: 'Crest',        brandAr: 'كريست',                icon: '👑', patterns: [/\bcrest\b/i, /كريست/] },
  { brand: 'Trust',        brandAr: 'ترست',                 icon: '🛡️', patterns: [/\btrust\b/i, /ترست/] },
  { brand: 'Candy',        brandAr: 'كاندي',                icon: '🍬', patterns: [/\bcandy\b/i, /كاندي/] },
  { brand: 'Tefal',        brandAr: 'تيفال',                icon: '🍳', patterns: [/tefal/i, /تيفال/] },
  { brand: 'Hisense',      brandAr: 'هايسنس',              icon: '📺', patterns: [/hisense/i, /هايسنس/] },
  { brand: 'Atlantic',     brandAr: 'اتلانتيك',            icon: '🌊', patterns: [/atlantic/i, /اتلانتيك/] },
  { brand: 'Dahua',        brandAr: 'دهوا',                 icon: '📹', patterns: [/dahua/i, /دهوا/] },
  { brand: 'KMG',          brandAr: 'كي ام جي',            icon: '🧊', patterns: [/\bkmg\b/i, /كي\s*ام\s*جي/] },
  { brand: 'Matrix',       brandAr: 'ماتركس',               icon: '🖥️', patterns: [/matrix/i, /ماتركس/] },
  { brand: 'Prestige',     brandAr: 'برستيج',               icon: '🏆', patterns: [/prestige/i, /برستيج/] },
  { brand: 'General Lux',  brandAr: 'جنرال لوكس',          icon: '✨', patterns: [/general\s*lux/i, /جنرال\s*لوكس/] },
  { brand: 'General Queen',brandAr: 'جنرال كوين',           icon: '👑', patterns: [/general\s*queen/i, /جنرال\s*كوين/] },
  { brand: 'Samex',        brandAr: 'سامكس',                icon: '🔥', patterns: [/samex/i, /سامكس/] },
  { brand: 'Molar',        brandAr: 'مولار',                icon: '🧊', patterns: [/molar/i, /مولار/] },
  { brand: 'ADC',          brandAr: 'ADC',                  icon: '🔌', patterns: [/\badc\b/i, /\bا\.د\.س\b/] },
  { brand: 'iPlug',        brandAr: 'ايبلوج',               icon: '🔌', patterns: [/iplug/i, /آي\s*بلوج/, /ايبلوج/] },
];

function detectBrandFromName(name) {
  if (!name || name.trim().length < 2) return null;
  const lower = name.toLowerCase();
  for (const rule of BRAND_DETECT_RULES) {
    for (const pat of rule.patterns) {
      if (pat.test(name) || pat.test(lower)) {
        return rule;
      }
    }
  }
  return null;
}

function handleProductNameInput(value) {
  const badge = document.getElementById('brandDetectBadge');
  const iconEl = document.getElementById('brandDetectIcon');
  const nameEl = document.getElementById('brandDetectName');
  const brandField = document.getElementById('prodDetectedBrand');
  const brandArField = document.getElementById('prodDetectedBrandAr');
  const brandInput = document.getElementById('prodBrandInput');

  const detected = detectBrandFromName(value);
  if (detected) {
    iconEl.textContent = detected.icon;
    const currentInputBrand = (brandInput ? brandInput.value : '').trim();
    const isConflict = currentInputBrand && currentInputBrand.toLowerCase() !== 'أخرى' && currentInputBrand.toLowerCase() !== detected.brand.toLowerCase();

    if (isConflict) {
      nameEl.innerHTML = `⚠️ <strong style="color:#d97706;">تنبيه تعارض الماركة:</strong> اسم الصنف يشير إلى <strong>${detected.brand} (${detected.brandAr})</strong> بينما الماركة المحددة هي "${currentInputBrand}". <button type="button" class="btn btn-xs btn-primary" onclick="document.getElementById('prodBrandInput').value='${detected.brand}'; handleProductNameInput(document.getElementById('prodName').value);" style="margin-right: 6px; padding: 2px 6px;">تصحيح لـ ${detected.brand}</button>`;
      badge.style.borderColor = '#f59e0b';
      badge.style.background = 'rgba(245, 158, 11, 0.12)';
    } else {
      nameEl.textContent = `سيُحفظ تحت: ${detected.brand} — ${detected.brandAr}`;
      badge.style.borderColor = '#0ea5e9';
      badge.style.background = 'linear-gradient(135deg,#1e3a5f22,#0ea5e922)';
    }

    badge.style.display = 'flex';
    brandField.value = detected.brand;
    brandArField.value = detected.brandAr;
    if (brandInput && !brandInput.value.trim()) {
      brandInput.value = detected.brand;
    }
  } else {
    badge.style.display = 'none';
    brandField.value = '';
    brandArField.value = '';
  }
}

function clearDetectedBrand() {
  document.getElementById('brandDetectBadge').style.display = 'none';
  document.getElementById('prodDetectedBrand').value = '';
  document.getElementById('prodDetectedBrandAr').value = '';
  const brandInput = document.getElementById('prodBrandInput');
  if (brandInput) brandInput.value = '';
}

function openAddProductModal() {
  document.getElementById('productModalTitle').textContent = 'إضافة منتج جديد للشركة';
  document.getElementById('editProductId').value = '';
  document.getElementById('prodCode').value = 'PRD-' + Math.floor(100 + Math.random() * 900);
  document.getElementById('prodName').value = '';
  const brandInput = document.getElementById('prodBrandInput');
  if (brandInput) brandInput.value = '';
  document.getElementById('prodCategory').value = '';
  document.getElementById('prodCostPrice').value = '';
  document.getElementById('prodSellPrice').value = '';
  document.getElementById('prodCalculatedProfit').value = '';
  document.getElementById('prodStock').value = '10';
  document.getElementById('prodDescription').value = '';
  
  // إعادة تعيين الماركة المكتشفة ومصفوفة الصور
  clearDetectedBrand();
  state.editingProductImages = [];
  renderProductModalImagesGrid();

  document.getElementById('productModal').classList.add('active');
}

function openEditProductModal(id) {
  const prod = state.products.find(p => p.id === id);
  if (!prod) return;

  document.getElementById('productModalTitle').textContent = 'تعديل بيانات المنتج';
  document.getElementById('editProductId').value = prod.id;
  document.getElementById('prodCode').value = prod.code || '';
  document.getElementById('prodName').value = prod.name || '';
  const brandInput = document.getElementById('prodBrandInput');
  if (brandInput) brandInput.value = prod.brand || '';
  document.getElementById('prodCategory').value = prod.category || '';
  document.getElementById('prodCostPrice').value = prod.costPrice || '';
  document.getElementById('prodSellPrice').value = prod.sellPrice || '';
  document.getElementById('prodStock').value = prod.stock ?? 10;
  document.getElementById('prodDescription').value = prod.description || '';

  // تجهيز مصفوفة الصور للصنف
  let imgs = [];
  if (Array.isArray(prod.images) && prod.images.length > 0) {
    imgs = prod.images.filter(img => typeof img === 'string' && img.trim());
  } else if (prod.image && typeof prod.image === 'string' && prod.image.trim()) {
    imgs = [prod.image.trim()];
  }
  state.editingProductImages = [...imgs];
  renderProductModalImagesGrid();

  // عرض الماركة المحفوظة مسبقاً أو إعادة الكشف
  clearDetectedBrand();
  if (prod.brand && prod.brand !== 'أخرى') {
    const rule = BRAND_DETECT_RULES.find(r => r.brand === prod.brand);
    const badge = document.getElementById('brandDetectBadge');
    if (rule) {
      document.getElementById('brandDetectIcon').textContent = rule.icon;
      document.getElementById('brandDetectName').textContent = `محفوظة: ${rule.brand} — ${rule.brandAr}`;
      badge.style.display = 'flex';
      document.getElementById('prodDetectedBrand').value = prod.brand;
      document.getElementById('prodDetectedBrandAr').value = prod.brandAr || rule.brandAr;
    }
  } else {
    handleProductNameInput(prod.name || '');
  }

  calcProductModalProfit();
  document.getElementById('productModal').classList.add('active');

  if (prod._descTruncated) {
    fetch('/api/products/' + encodeURIComponent(prod.id))
      .then(r => r.json())
      .then(data => {
        if (data && data.success && data.product) {
          prod.description = data.product.description || '';
          delete prod._descTruncated;
          if (document.getElementById('editProductId').value === prod.id) {
            document.getElementById('prodDescription').value = prod.description;
          }
        }
      })
      .catch(() => {});
  }
}

function closeProductModal() {
  document.getElementById('productModal').classList.remove('active');
}

function calcProductModalProfit() {
  const cost = parseFloat(document.getElementById('prodCostPrice').value) || 0;
  const sell = parseFloat(document.getElementById('prodSellPrice').value) || 0;
  const profit = sell - cost;
  const currency = state.settings.currency || 'شيكل';
  const profitMargin = sell > 0 ? ((profit / sell) * 100).toFixed(1) : 0;
  
  const el = document.getElementById('prodCalculatedProfit');
  if (el) {
    el.value = `+${profit.toLocaleString('en-US')} ${currency} (${profitMargin}%)`;
  }
}

// ضغط وتصغير الصور وتحويلها إلى WebP الخفيف قبل الرفع
function compressImageForUpload(file, maxWidth = 1400, maxHeight = 1400, quality = 0.84) {
  return new Promise((resolve) => {
    if (!file || !file.type || !file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      return resolve(file);
    }

    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const tryWebp = (mime, ext) => new Promise(res => {
          canvas.toBlob((blob) => res(blob ? { blob, ext, mime } : null), mime, quality);
        });

        tryWebp('image/webp', '.webp').then(async (out) => {
          const chosen = out && out.blob && out.blob.type === 'image/webp'
            ? out
            : await tryWebp('image/jpeg', '.jpg');
          if (!chosen || !chosen.blob) return resolve(file);
          const compressedFile = new File([chosen.blob], file.name.replace(/\.[^/.]+$/, '') + chosen.ext, {
            type: chosen.blob.type || chosen.mime,
            lastModified: Date.now()
          });
          resolve(compressedFile);
        });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// رفع ومعالجة صور متعددة للصنف
async function handleMultipleImagesUpload(input) {
  if (!input.files || input.files.length === 0) return;
  const files = Array.from(input.files);
  const isAutoAi = window.aiImageStudio && window.aiImageStudio.isAutoAiEnhanceActive();
  if (isAutoAi) {
    showToast(`✨ جاري تفريغ وتحسين (${files.length}) صورة بالذكاء الاصطناعي ووضعها في استوديو 1:1...`, 'info');
  } else {
    showToast(`جاري معالجة وضغط (${files.length}) صورة للأجهزة الذكية والأندرويد...`, 'info');
  }

  let uploadedCount = 0;
  let lastErrorMsg = '';
  for (const rawFile of files) {
    try {
      let file;
      if (isAutoAi && window.aiImageStudio) {
        try {
          const aiBlob = await window.aiImageStudio.processImageAI(rawFile, 'studio');
          file = new File([aiBlob], `prod-ai-${Date.now()}.webp`, { type: 'image/webp' });
        } catch (_) {
          file = await compressImageForUpload(rawFile);
        }
      } else {
        file = await compressImageForUpload(rawFile);
      }
      const formData = new FormData();
      formData.append('image', file);
      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success && data.imageUrl) {
        if (!Array.isArray(state.editingProductImages)) state.editingProductImages = [];
        state.editingProductImages.push(data.imageUrl);
        uploadedCount++;
      } else {
        lastErrorMsg = data.error || (data.code ? `خطأ: ${data.code}` : 'فشل رفع الصورة');
        console.error('فشل رفع الصورة:', data);
      }
    } catch (err) {
      lastErrorMsg = err.message;
      console.error('فشل رفع إحدى الصور:', err);
    }
  }
  input.value = '';
  renderProductModalImagesGrid();
  if (uploadedCount > 0) {
    showToast(`✅ تم رفع وإضافة (${uploadedCount}) صورة بنجاح!`, 'success');
  } else {
    showToast('فشل رفع الصور: ' + (lastErrorMsg || 'يرجى التحقق من اتصال الإنترنت والصيغة'), 'error');
  }
}

// إضافة رابط صورة URL يدوي
function addImageUrlToProductList() {
  const input = document.getElementById('prodAddImageUrlInput');
  if (!input) return;
  const url = input.value.trim();
  if (!url) {
    showToast('يرجى إدخال رابط صورة صالح', 'warning');
    return;
  }
  if (!Array.isArray(state.editingProductImages)) state.editingProductImages = [];
  state.editingProductImages.push(url);
  input.value = '';
  renderProductModalImagesGrid();
  showToast('تمت إضافة رابط الصورة بنجاح', 'success');
}

// حذف صورة محددة من قائمة صور الصنف
function removeProductImage(index) {
  if (!Array.isArray(state.editingProductImages)) return;
  state.editingProductImages.splice(index, 1);
  renderProductModalImagesGrid();
}

// تعيين الصورة كغلاف رئيسي
function setProductPrimaryImage(index) {
  if (!Array.isArray(state.editingProductImages) || index <= 0) return;
  const [chosen] = state.editingProductImages.splice(index, 1);
  state.editingProductImages.unshift(chosen);
  renderProductModalImagesGrid();
  showToast('تم تعيين الصورة كغلاف رئيسي للصنف ⭐', 'info');
}

// رسم وإدارة مصغرات الصور في نافذة تعديل المنتج
function renderProductModalImagesGrid() {
  const container = document.getElementById('prodImagesGridContainer');
  const countBadge = document.getElementById('prodImagesCountBadge');
  const hiddenUrl = document.getElementById('prodImageUrl');
  const imgs = state.editingProductImages || [];

  if (countBadge) countBadge.textContent = `${imgs.length} صورة مضافة`;
  if (hiddenUrl) hiddenUrl.value = imgs[0] || '';

  if (!container) return;

  if (imgs.length === 0) {
    container.innerHTML = `
      <div id="prodImagesEmptyHint" style="font-size: 0.82rem; color: #94a3b8; text-align: center; width: 100%; padding: 0.5rem;">
        📷 لم يتم إضافة صور بعد. اضغط "الاستوديو / الصور" لاختيار صورة أو أكثر، أو التقط صورة بالكاميرا.
      </div>
    `;
    return;
  }

  container.innerHTML = imgs.map((url, idx) => {
    const isPrimary = (idx === 0);
    return `
      <div class="prod-modal-thumb-item ${isPrimary ? 'is-primary' : ''}">
        <img src="${escapeHtml(url)}" alt="صورة ${idx + 1}" onerror="this.src='https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80'">
        <button type="button" class="prod-modal-thumb-ai" onclick="openAiStudioForImage(${idx})" title="تحسين وتفريغ الصورة بالذكاء الاصطناعي">✨ AI</button>
        <button type="button" class="prod-modal-thumb-del" onclick="removeProductImage(${idx})" title="حذف هذه الصورة">✕</button>
        <button type="button" class="prod-modal-thumb-star ${isPrimary ? 'active' : ''}" onclick="setProductPrimaryImage(${idx})" title="${isPrimary ? 'الصورة الرئيسية الحالية' : 'تعيين كصورة رئيسية'}">
          ${isPrimary ? '⭐ رئيسية' : '☆ رئيسية'}
        </button>
      </div>
    `;
  }).join('');
}

// =============================================================
// نافذة معاينة وعرض صور المنتج النقية بالكامل مع التكبير المباشر (Pure Lightbox & Zoom)
// =============================================================
let previewGallery = {
  images: [],
  currentIndex: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  isDragging: false,
  hasDragged: false,
  startX: 0,
  startY: 0
};

function openProductCustomerPreview(productId, initialIndex = 0) {
  const prod = state.products.find(p => String(p.id) === String(productId));
  if (!prod) {
    showToast('الصنف غير موجود', 'warning');
    return;
  }

  let imgs = [];
  if (Array.isArray(prod.images) && prod.images.length > 0) {
    imgs = prod.images.filter(img => typeof img === 'string' && img.trim());
  } else if (prod.image && typeof prod.image === 'string' && prod.image.trim()) {
    imgs = [prod.image.trim()];
  }

  if (imgs.length === 0) {
    imgs = ['https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80'];
  }

  previewGallery = {
    images: imgs,
    currentIndex: Math.max(0, Math.min(initialIndex, imgs.length - 1)),
    zoom: 1,
    panX: 0,
    panY: 0,
    isDragging: false,
    hasDragged: false,
    startX: 0,
    startY: 0
  };

  // فتح المودال فوراً بـ inline style بدون الاعتماد على CSS class
  const modal = document.getElementById('customerProductPreviewModal');
  if (modal) {
    modal.style.cssText = 'display: flex; position: fixed; inset: 0; background: rgba(5, 7, 12, 0.96); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); z-index: 99999; overflow: hidden; align-items: center; justify-content: center; user-select: none; touch-action: none;';
  }

  updateCustomerPreviewUi();

  // تسجيل مستمعات لوحة المفاتيح
  document.addEventListener('keydown', handlePreviewKeyDown);
  initPreviewInteraction();
}

function updateCustomerPreviewUi() {
  const imgEl = document.getElementById('custPrevImage');
  const counterEl = document.getElementById('custPrevGalleryCounter');
  const btnPrev = document.getElementById('custPrevBtnPrev');
  const btnNext = document.getElementById('custPrevBtnNext');
  const thumbStrip = document.getElementById('custPrevThumbStrip');

  const total = previewGallery.images.length;
  const current = previewGallery.currentIndex;
  const currentUrl = previewGallery.images[current];

  if (imgEl) {
    imgEl.src = currentUrl;
  }

  // إعادة ضبط التكبير عند تبديل الصورة
  previewGallery.zoom = 1;
  previewGallery.panX = 0;
  previewGallery.panY = 0;
  applyCustomerPreviewTransform();

  // عناصر التعدد (تظهر فقط إذا كان هناك أكثر من صورة)
  if (total > 1) {
    if (counterEl) {
      counterEl.style.display = 'block';
      counterEl.textContent = `${current + 1} / ${total}`;
    }
    if (btnPrev) btnPrev.style.display = 'flex';
    if (btnNext) btnNext.style.display = 'flex';
    if (thumbStrip) {
      thumbStrip.style.display = 'flex';
      thumbStrip.innerHTML = previewGallery.images.map((url, i) => `
        <div class="cust-prev-mini-thumb ${i === current ? 'active' : ''}" onclick="selectCustomerPreviewImage(${i})" title="صورة ${i + 1}">
          <img src="${escapeHtml(url)}" alt="صورة ${i + 1}">
        </div>
      `).join('');
    }
  } else {
    if (counterEl) counterEl.style.display = 'none';
    if (btnPrev) btnPrev.style.display = 'none';
    if (btnNext) btnNext.style.display = 'none';
    if (thumbStrip) thumbStrip.style.display = 'none';
  }
}

function selectCustomerPreviewImage(index) {
  if (index < 0 || index >= previewGallery.images.length) return;
  previewGallery.currentIndex = index;
  updateCustomerPreviewUi();
}

function nextCustomerPreviewImage(e) {
  if (e) e.stopPropagation();
  if (previewGallery.images.length <= 1) return;
  previewGallery.currentIndex = (previewGallery.currentIndex + 1) % previewGallery.images.length;
  updateCustomerPreviewUi();
}

function prevCustomerPreviewImage(e) {
  if (e) e.stopPropagation();
  if (previewGallery.images.length <= 1) return;
  previewGallery.currentIndex = (previewGallery.currentIndex - 1 + previewGallery.images.length) % previewGallery.images.length;
  updateCustomerPreviewUi();
}

function closeCustomerProductPreview() {
  const modal = document.getElementById('customerProductPreviewModal');
  if (modal) {
    modal.style.display = 'none';
  }
  document.removeEventListener('keydown', handlePreviewKeyDown);
}

function handlePreviewKeyDown(e) {
  if (e.key === 'Escape') {
    closeCustomerProductPreview();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
    prevCustomerPreviewImage();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
    nextCustomerPreviewImage();
  } else if (e.key === '+' || e.key === '=') {
    zoomInCustomerPreview();
  } else if (e.key === '-') {
    zoomOutCustomerPreview();
  } else if (e.key === '0') {
    resetCustomerPreviewZoom();
  }
}

function zoomInCustomerPreview(e) {
  if (e) e.stopPropagation();
  previewGallery.zoom = Math.min(6, Math.round((previewGallery.zoom + 0.35) * 100) / 100);
  applyCustomerPreviewTransform();
}

function zoomOutCustomerPreview(e) {
  if (e) e.stopPropagation();
  previewGallery.zoom = Math.max(0.7, Math.round((previewGallery.zoom - 0.35) * 100) / 100);
  if (previewGallery.zoom <= 1) {
    previewGallery.panX = 0;
    previewGallery.panY = 0;
  }
  applyCustomerPreviewTransform();
}

function resetCustomerPreviewZoom(e) {
  if (e) e.stopPropagation();
  previewGallery.zoom = 1;
  previewGallery.panX = 0;
  previewGallery.panY = 0;
  applyCustomerPreviewTransform();
}

function toggleFullscreenPreview(e) {
  if (e) e.stopPropagation();
  const modal = document.getElementById('customerProductPreviewModal');
  if (!modal) return;
  if (!document.fullscreenElement) {
    modal.requestFullscreen?.() || modal.webkitRequestFullscreen?.();
  } else {
    document.exitFullscreen?.() || document.webkitExitFullscreen?.();
  }
}

function applyCustomerPreviewTransform() {
  const img = document.getElementById('custPrevImage');
  const label = document.getElementById('custPrevZoomLabel');
  const wrapper = document.getElementById('custPrevImageWrapper');
  if (!img) return;

  img.style.transform = `translate(${previewGallery.panX}px, ${previewGallery.panY}px) scale(${previewGallery.zoom})`;

  if (label) {
    label.textContent = `${Math.round(previewGallery.zoom * 100)}%`;
  }

  if (wrapper) {
    wrapper.style.cursor = previewGallery.zoom > 1 ? (previewGallery.isDragging ? 'grabbing' : 'grab') : 'zoom-in';
  }
}

function handleImageWrapperClick(e) {
  if (e.target.id === 'custPrevImageWrapper' && !previewGallery.hasDragged) {
    closeCustomerProductPreview();
  }
}

let previewInteractionInitialized = false;
function initPreviewInteraction() {
  if (previewInteractionInitialized) return;
  previewInteractionInitialized = true;

  const wrapper = document.getElementById('custPrevImageWrapper');
  const img = document.getElementById('custPrevImage');
  if (!wrapper || !img) return;

  // تكبير بالنقر المزدوج على الصورة
  img.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (previewGallery.zoom > 1) {
      resetCustomerPreviewZoom();
    } else {
      previewGallery.zoom = 2.5;
      applyCustomerPreviewTransform();
    }
  });

  // تكبير/تصغير بعجلة الماوس في موضع المؤشر
  wrapper.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.deltaY < 0) {
      zoomInCustomerPreview();
    } else {
      zoomOutCustomerPreview();
    }
  }, { passive: false });

  // السحب بالماوس للتنقل داخل تفاصيل الصورة عند التكبير
  wrapper.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    previewGallery.isDragging = true;
    previewGallery.hasDragged = false;
    previewGallery.startX = e.clientX - previewGallery.panX;
    previewGallery.startY = e.clientY - previewGallery.panY;
    applyCustomerPreviewTransform();
  });

  window.addEventListener('mousemove', (e) => {
    if (!previewGallery.isDragging) return;
    if (previewGallery.zoom <= 1) return;
    previewGallery.hasDragged = true;
    previewGallery.panX = e.clientX - previewGallery.startX;
    previewGallery.panY = e.clientY - previewGallery.startY;
    applyCustomerPreviewTransform();
  });

  window.addEventListener('mouseup', () => {
    if (previewGallery.isDragging) {
      previewGallery.isDragging = false;
      applyCustomerPreviewTransform();
    }
  });

  // السحب والتكبير باللمس لشاشات الهواتف والأجهزة الذكية
  let touchStartDist = 0;
  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      previewGallery.isDragging = true;
      previewGallery.hasDragged = false;
      previewGallery.startX = e.touches[0].clientX - previewGallery.panX;
      previewGallery.startY = e.touches[0].clientY - previewGallery.panY;
    } else if (e.touches.length === 2) {
      touchStartDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    }
  }, { passive: true });

  wrapper.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1 && previewGallery.isDragging && previewGallery.zoom > 1) {
      previewGallery.hasDragged = true;
      previewGallery.panX = e.touches[0].clientX - previewGallery.startX;
      previewGallery.panY = e.touches[0].clientY - previewGallery.startY;
      applyCustomerPreviewTransform();
    } else if (e.touches.length === 2 && touchStartDist > 0) {
      const currentDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const diff = (currentDist - touchStartDist) / 150;
      previewGallery.zoom = Math.max(0.7, Math.min(6, previewGallery.zoom + diff));
      touchStartDist = currentDist;
      applyCustomerPreviewTransform();
    }
  }, { passive: true });

  wrapper.addEventListener('touchend', () => {
    previewGallery.isDragging = false;
    touchStartDist = 0;
  });
}

function openImageFullscreen(src) {
  if (!src) return;
  window.open(src, '_blank');
}

async function saveProductFromModal() {
  const id = document.getElementById('editProductId').value;
  const code = document.getElementById('prodCode').value.trim();
  const name = document.getElementById('prodName').value.trim();
  const category = document.getElementById('prodCategory').value.trim();
  const costPrice = parseFloat(document.getElementById('prodCostPrice').value);
  const sellPrice = parseFloat(document.getElementById('prodSellPrice').value);
  const stock = parseInt(document.getElementById('prodStock').value) || 0;
  const description = document.getElementById('prodDescription').value.trim();

  // تجميع مصفوفة الصور
  const images = state.editingProductImages || [];
  const image = images.length > 0 ? images[0] : (document.getElementById('prodImageUrl')?.value?.trim() || '');

  if (!name) {
    showToast('يرجى إدخال اسم المنتج', 'error');
    return;
  }

  if (isNaN(costPrice) || isNaN(sellPrice)) {
    showToast('يرجى إدخال رأس المال وسعر البيع بشكل صحيح', 'error');
    return;
  }

  // قراءة الماركة المكتوبة أو المكتشفة تلقائياً
  const brandInputVal = document.getElementById('prodBrandInput')?.value?.trim();
  const detectedBrand = document.getElementById('prodDetectedBrand')?.value?.trim();
  const detectedBrandAr = document.getElementById('prodDetectedBrandAr')?.value?.trim();
  const finalBrand = brandInputVal || detectedBrand || 'أخرى';
  const finalBrandAr = (finalBrand === detectedBrand && detectedBrandAr) ? detectedBrandAr : finalBrand;

  try {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id || undefined,
        code,
        name,
        category,
        brand: finalBrand,
        brandAr: finalBrandAr,
        costPrice,
        sellPrice,
        stock,
        image,
        images,
        description
      })
    });
    const data = await res.json();
    if (data.success) {
      showToast(id ? 'تم تعديل المنتج بنجاح' : 'تمت إضافة المنتج بنجاح', 'success');
      closeProductModal();
      await loadProducts();
      if (state.isAddingProductForInvoice && data.product) {
        addToCart(data.product.id);
        state.isAddingProductForInvoice = false;
        switchTab('create-invoice');
      }
    } else {
      showToast(data.error || 'فشل حفظ المنتج', 'error');
    }
  } catch (err) {
    showToast('حدث خطأ أثناء الاتصال بالخادم', 'error');
  }
}

async function confirmDeleteProduct(id) {
  const prod = state.products.find(p => p.id === id);
  if (!prod) return;

  if (!confirm(`هل أنت متأكد من حذف المنتج: "${prod.name}"؟`)) {
    return;
  }

  try {
    const res = await fetch(`/api/products/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('تم حذف المنتج بنجاح', 'success');
      removeFromCart(id);
      await loadProducts();
    } else {
      showToast('فشل حذف المنتج', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم', 'error');
  }
}

// -------------------------------------------------------------
// إدارة سلة وإنشاء الفاتورة والبحث المرئي الذكي
// -------------------------------------------------------------
function jumpToInvoiceDirectly() {
  switchTab('create-invoice');
  const table = document.getElementById('selectedItemsTable');
  if (table) {
    table.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function updateFloatingCartUI() {
  const floatingBar = document.getElementById('floatingCartBar');
  if (!floatingBar) return;

  const totalItemsCount = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  const mobCartBadge = document.getElementById('mobCartCountBadge');
  if (mobCartBadge) {
    mobCartBadge.style.display = totalItemsCount > 0 ? 'inline-flex' : 'none';
    mobCartBadge.textContent = totalItemsCount;
  }
  const totalAmount = state.cart.reduce((sum, i) => sum + (i.quantity * i.sellPrice), 0);
  const currency = state.settings.currency || 'شيكل';

  if (totalItemsCount > 0) {
    const badge = document.getElementById('floatingCartBadge');
    if (badge) badge.textContent = totalItemsCount;
    const countEl = document.getElementById('floatingCartItemsCount');
    if (countEl) countEl.textContent = totalItemsCount;
    const totalEl = document.getElementById('floatingCartTotal');
    if (totalEl) totalEl.textContent = totalAmount.toLocaleString('en-US');
    const currEl = document.getElementById('floatingCartCurrency');
    if (currEl) currEl.textContent = currency;

    floatingBar.style.display = 'flex';
    floatingBar.classList.add('pulse-highlight');
    setTimeout(() => floatingBar.classList.remove('pulse-highlight'), 1200);
  } else {
    floatingBar.style.display = 'none';
  }
}

// -------------------------------------------------------------
// البحث المرئي الذكي عن المنتجات (Visual Live Search)
// -------------------------------------------------------------
function setupLiveProductSearch() {
  const input = document.getElementById('quickProductSearchInput');
  const dropdown = document.getElementById('liveSearchDropdown');
  const list = document.getElementById('liveSearchResultsList');
  const clearBtn = document.getElementById('btnClearQuickSearch');

  if (!input || !dropdown || !list) return;

  let debounceTimer = null;

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const query = input.value.trim().toLowerCase();

    if (clearBtn) clearBtn.style.display = query ? 'block' : 'none';

    if (!query) {
      dropdown.style.display = 'none';
      return;
    }

    debounceTimer = setTimeout(() => {
      renderLiveSearchResults(query);
    }, 100);
  });

  input.addEventListener('focus', () => {
    const query = input.value.trim().toLowerCase();
    if (query) {
      renderLiveSearchResults(query);
    }
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // إذا كان هناك نتائج ظاهرة، أضف النتيجة الأولى فوراً
      const firstBtn = list.querySelector('.btn-live-add');
      if (firstBtn) {
        firstBtn.click();
      } else {
        addQuickSelectedProductFromSearch();
      }
    } else if (e.key === 'Escape') {
      dropdown.style.display = 'none';
    }
  });

  // إغلاق القائمة عند النقر خارج المربع
  document.addEventListener('click', (e) => {
    const wrapper = document.getElementById('visualSearchWrapper');
    if (wrapper && !wrapper.contains(e.target)) {
      dropdown.style.display = 'none';
    }
  });
}

function renderLiveSearchResults(query) {
  const dropdown = document.getElementById('liveSearchDropdown');
  const list = document.getElementById('liveSearchResultsList');
  const countEl = document.getElementById('liveSearchCount');
  const currency = state.settings.currency || 'شيكل';

  if (!dropdown || !list) return;

  const matches = state.products.filter(p => {
    const name = (p.name || '').toLowerCase();
    const code = (p.code || '').toLowerCase();
    const cat = (p.category || '').toLowerCase();
    const mainCat = (p.mainCategory || '').toLowerCase();
    return name.includes(query) || code.includes(query) || cat.includes(query) || mainCat.includes(query);
  });

  if (countEl) countEl.textContent = matches.length;

  if (matches.length === 0) {
    list.innerHTML = `
      <div class="live-search-empty">
        <span style="font-size: 1.8rem;">🔍</span>
        <div>لم يتم العثور على أي صنف يطابق: "<strong>${escapeHtml(query)}</strong>"</div>
        <div style="font-size: 0.82rem; color: var(--text-muted); margin-top: 0.35rem;">تأكد من كتابة جزء من اسم المنتج أو الكود أو الماركة</div>
      </div>
    `;
    dropdown.style.display = 'block';
    return;
  }

  const topMatches = matches.slice(0, 35);

  list.innerHTML = topMatches.map(prod => {
    const stock = parseInt(prod.stock) || 0;
    const cost = parseFloat(prod.costPrice) || 0;
    const sell = parseFloat(prod.sellPrice) || 0;
    const profit = sell - cost;
    const imageUrl = prod.image || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80';

    let stockBadgeClass = 'stock-ok';
    let stockBadgeText = `متوفر: ${stock}`;
    if (stock <= 0) {
      stockBadgeClass = 'stock-out';
      stockBadgeText = 'نفد المخزون';
    } else if (stock <= 3) {
      stockBadgeClass = 'stock-low';
      stockBadgeText = `متبقي: ${stock} فقط`;
    }

    return `
      <div class="live-search-item" onclick="selectLiveSearchResult('${prod.id}')" title="انقر لإضافة هذا الصنف فوراً للفاتورة">
        <div class="live-item-thumb">
          <img src="${imageUrl}" alt="${escapeHtml(prod.name)}" loading="lazy" onerror="this.src='https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80'">
        </div>
        <div class="live-item-info">
          <div class="live-item-top">
            <span class="live-item-code">[${escapeHtml(prod.code || 'كود')}]</span>
            <strong class="live-item-name">${escapeHtml(prod.name)}</strong>
          </div>
          <div class="live-item-meta">
            <span class="live-item-cat">📁 ${escapeHtml(prod.category || 'عام')}</span>
            <span class="live-item-stock ${stockBadgeClass}">${stockBadgeText}</span>
          </div>
        </div>
        <div class="live-item-pricing">
          <div class="live-item-price">${sell.toLocaleString('en-US')} <small>${currency}</small></div>
          <div class="live-item-profit">ربح: +${profit.toLocaleString('en-US')} ${currency}</div>
        </div>
        <div style="display: flex; gap: 0.35rem; align-items: center;">
          <button type="button" class="btn btn-sm btn-outline-primary" onclick="event.stopPropagation(); openProductCustomerPreview('${prod.id}')" title="معاينة وعرض صورة الصنف للعميل">
            <span>👁️</span>
          </button>
          <button type="button" class="btn btn-sm btn-primary btn-live-add" onclick="event.stopPropagation(); selectLiveSearchResult('${prod.id}')" title="إضافة للفاتورة">
            <span>➕</span>
            <span>إضافة</span>
          </button>
        </div>
      </div>
    `;
  }).join('');

  dropdown.style.display = 'block';
}

function selectLiveSearchResult(productId) {
  addToCart(productId);
  const input = document.getElementById('quickProductSearchInput');
  if (input) {
    input.focus();
  }
}

function clearQuickSearch() {
  const input = document.getElementById('quickProductSearchInput');
  const dropdown = document.getElementById('liveSearchDropdown');
  const clearBtn = document.getElementById('btnClearQuickSearch');
  if (input) {
    input.value = '';
    input.focus();
  }
  if (dropdown) dropdown.style.display = 'none';
  if (clearBtn) clearBtn.style.display = 'none';
}

function updateInvoiceDropdown() {
  const select = document.getElementById('quickProductSelect');
  const datalist = document.getElementById('productsDataList');
  const currency = state.settings.currency || 'شيكل';

  // تحسين كبير للذاكرة وسرعة المعالجة: تحديد القائمة المبدئية لأهم وأحدث الأصناف لتفادي تجميد DOM
  const topProducts = state.products.slice(0, 100);

  if (datalist) {
    datalist.innerHTML = topProducts.map(p => `
      <option value="${p.code} - ${p.name}">سعر: ${p.sellPrice.toLocaleString('en-US')} ${currency} (ربح: ${(p.sellPrice - p.costPrice).toLocaleString('en-US')})</option>
    `).join('');
  }

  if (select) {
    const currentVal = select.value;
    select.innerHTML = '<option value="">-- اختر من قائمة الأصناف (' + state.products.length.toLocaleString('en-US') + ' صنف) أو ابحث في المربع أعلاه --</option>' +
      topProducts.map(p => `
        <option value="${p.id}">[${p.code}] ${p.name} - سعر البيع: ${p.sellPrice.toLocaleString('en-US')} ${currency}</option>
      `).join('');
    select.value = currentVal;
  }
}

function addQuickSelectedProductFromSearch() {
  const input = document.getElementById('quickProductSearchInput');
  if (!input || !input.value.trim()) return;

  const val = input.value.trim().toLowerCase();
  const found = state.products.find(p => 
    val.includes(p.code.toLowerCase()) || 
    p.code.toLowerCase() === val || 
    p.name.toLowerCase() === val ||
    val.includes(p.name.toLowerCase()) ||
    p.name.toLowerCase().includes(val)
  );

  if (found) {
    addToCart(found.id);
    input.value = '';
    const dropdown = document.getElementById('liveSearchDropdown');
    if (dropdown) dropdown.style.display = 'none';
  } else {
    showToast('لم يتم العثور على منتج يطابق البحث', 'warning');
  }
}

function addQuickSelectedProduct() {
  const input = document.getElementById('quickProductSearchInput');
  if (input && input.value.trim()) {
    addQuickSelectedProductFromSearch();
    return;
  }

  const select = document.getElementById('quickProductSelect');
  if (!select || !select.value) {
    showToast('يرجى اختيار منتج أو كتابة اسمه في خانة البحث أولاً', 'info');
    return;
  }
  addToCart(select.value);
  select.value = '';
}

function addToCart(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;

  const existing = state.cart.find(item => item.productId === productId);
  if (existing) {
    existing.quantity += 1;
  } else {
    state.cart.push({
      productId: prod.id,
      productName: prod.name,
      productImage: prod.image || '',
      costPrice: parseFloat(prod.costPrice) || 0,
      sellPrice: parseFloat(prod.sellPrice) || 0,
      quantity: 1
    });
  }

  updateCartUI();
  updateFloatingCartUI();
  renderCatalog();
  showToast(`تمت إضافة "${prod.name}" للفاتورة`, 'success', 'الذهاب للفاتورة 🧾', () => jumpToInvoiceDirectly());
}

function updateCartQuantity(productId, newQty) {
  const itemIndex = state.cart.findIndex(i => i.productId === productId);
  if (itemIndex === -1) return;

  if (newQty <= 0) {
    state.cart.splice(itemIndex, 1);
  } else {
    state.cart[itemIndex].quantity = newQty;
  }

  updateCartUI();
  updateFloatingCartUI();
  renderCatalog();
}

function removeFromCart(productId) {
  state.cart = state.cart.filter(i => i.productId !== productId);
  updateCartUI();
  updateFloatingCartUI();
  renderCatalog();
}

function updateCartUI() {
  const tbody = document.getElementById('selectedItemsTableBody');
  const emptyMsg = document.getElementById('emptyCartMessage');
  const badge = document.getElementById('cartCountBadge');
  const currency = state.settings.currency || 'شيكل';
  const isPurchase = state.invoiceType === 'purchase';

  // ضبط ظهور أعمدة الجدول بحسب نوع الفاتورة
  const colSell = document.querySelectorAll('.col-sell-price');
  const colProfit = document.querySelectorAll('.col-profit');
  const thTotal = document.getElementById('thTotalItem');

  colSell.forEach(el => el.style.display = isPurchase ? 'none' : '');
  colProfit.forEach(el => el.style.display = isPurchase ? 'none' : '');
  if (thTotal) {
    thTotal.textContent = isPurchase ? 'إجمالي الشراء (التكلفة)' : 'إجمالي البيع';
  }

  const totalItemsCount = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  const mobCartBadge = document.getElementById('mobCartCountBadge');
  if (mobCartBadge) {
    mobCartBadge.style.display = totalItemsCount > 0 ? 'inline-flex' : 'none';
    mobCartBadge.textContent = totalItemsCount;
  }

  if (badge) {
    if (totalItemsCount > 0) {
      badge.style.display = 'inline-flex';
      badge.textContent = totalItemsCount;
    } else {
      badge.style.display = 'none';
    }
  }

  if (state.cart.length === 0) {
    if (tbody) tbody.innerHTML = '';
    if (emptyMsg) emptyMsg.style.display = 'block';
    updateInvoiceSummary();
    return;
  }

  if (emptyMsg) emptyMsg.style.display = 'none';

  if (tbody) {
    tbody.innerHTML = state.cart.map(item => {
      const lineCost = (item.costPrice || 0) * item.quantity;
      const unitProfit = (item.sellPrice || 0) - (item.costPrice || 0);
      const lineSell = (item.sellPrice || 0) * item.quantity;
      const lineProfit = unitProfit * item.quantity;

      if (isPurchase) {
        // في فاتورة المشتريات: فقط سعر الشراء (رأس المال) والكمية والإجمالي، بدون سعر البيع وبدون الربح
        return `
          <tr>
            <td>
              <div style="display: flex; align-items: center; gap: 0.75rem;">
                <img src="${item.productImage || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80'}" class="item-thumb" alt="${item.productName}">
                <div>
                  <strong style="display: block;">${item.productName}</strong>
                  <span style="font-size: 0.78rem; color: #047857; font-weight: 600;">📥 توريد بضاعة للمخزن</span>
                </div>
              </div>
            </td>
            <td>
              <div style="display: flex; align-items: center; gap: 0.25rem;">
                <input type="number" class="form-control" style="width: 105px; padding: 0.35rem 0.5rem; font-weight: 700; text-align: center; color: #475569;"
                       value="${item.costPrice}" min="0" step="any"
                       onchange="updateCartItemCostPrice('${item.productId}', parseFloat(this.value) || 0)"
                       title="تعديل سعر الشراء / التكلفة للقطعة">
                <span style="font-size: 0.8rem; color: var(--text-muted);">${currency}</span>
              </div>
            </td>
            <td>
              <div class="quantity-control">
                <button class="quantity-btn" onclick="updateCartQuantity('${item.productId}', ${item.quantity - 1})">-</button>
                <input type="number" class="quantity-input" value="${item.quantity}" min="1" onchange="updateCartQuantity('${item.productId}', parseInt(this.value) || 1)">
                <button class="quantity-btn" onclick="updateCartQuantity('${item.productId}', ${item.quantity + 1})">+</button>
              </div>
            </td>
            <td style="font-weight: 800; color: #0f172a;">${lineCost.toLocaleString('en-US')} ${currency}</td>
            <td>
              <button class="btn btn-danger btn-sm" onclick="removeFromCart('${item.productId}')">✕</button>
            </td>
          </tr>
        `;
      }

      // في فاتورة المبيعات: كامل التفاصيل وسعر البيع والربح
      return `
        <tr>
          <td>
            <div style="display: flex; align-items: center; gap: 0.75rem;">
              <img src="${item.productImage || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=600&auto=format&fit=crop&q=80'}" class="item-thumb" alt="${item.productName}">
              <div>
                <strong style="display: block;">${item.productName}</strong>
                <span style="font-size: 0.78rem; color: var(--text-muted);">ربح القطعة: +${unitProfit.toLocaleString('en-US')} ${currency}</span>
              </div>
            </div>
          </td>
          <td style="color: #475569; font-weight: 600;">${item.costPrice.toLocaleString('en-US')} ${currency}</td>
          <td>
            <div style="display: flex; align-items: center; gap: 0.25rem;">
              <input type="number" class="form-control" style="width: 105px; padding: 0.35rem 0.5rem; font-weight: 700; text-align: center; color: var(--primary-dark);"
                     value="${item.sellPrice}" min="0" step="any"
                     onchange="updateCartItemSellPrice('${item.productId}', parseFloat(this.value) || 0)"
                     title="تعديل سعر البيع المتفق عليه مع الزبون">
              <span style="font-size: 0.8rem; color: var(--text-muted);">${currency}</span>
            </div>
          </td>
          <td>
            <div class="quantity-control">
              <button class="quantity-btn" onclick="updateCartQuantity('${item.productId}', ${item.quantity - 1})">-</button>
              <input type="number" class="quantity-input" value="${item.quantity}" min="1" onchange="updateCartQuantity('${item.productId}', parseInt(this.value) || 1)">
              <button class="quantity-btn" onclick="updateCartQuantity('${item.productId}', ${item.quantity + 1})">+</button>
            </div>
          </td>
          <td style="font-weight: 800;">${lineSell.toLocaleString('en-US')} ${currency}</td>
          <td style="color: var(--success-dark); font-weight: 800;">+${lineProfit.toLocaleString('en-US')} ${currency}</td>
          <td>
            <button class="btn btn-danger btn-sm" onclick="removeFromCart('${item.productId}')">✕</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  updateInvoiceSummary();
}

function updateCartItemCostPrice(productId, newCost) {
  const item = state.cart.find(i => i.productId === productId);
  if (!item) return;
  item.costPrice = Math.max(0, newCost);
  updateCartUI();
}

function updateCartItemSellPrice(productId, newPrice) {
  const item = state.cart.find(i => i.productId === productId);
  if (!item) return;
  item.sellPrice = Math.max(0, newPrice);
  updateCartUI();
}

function updateInvoiceSummary() {
  const currency = state.settings.currency || 'شيكل';
  const isPurchase = state.invoiceType === 'purchase';

  let totalQty = 0;
  let totalCost = 0;
  let totalAmount = 0;

  state.cart.forEach(item => {
    totalQty += item.quantity;
    totalCost += item.costPrice * item.quantity;
    totalAmount += (isPurchase ? item.costPrice : item.sellPrice) * item.quantity;
  });

  // التحقق من وجود سعر مخصص يدوياً
  const overrideInput = document.getElementById('customTotalOverride');
  const overrideVal = overrideInput ? parseFloat(overrideInput.value) : NaN;
  const effectiveTotal = (!isPurchase && !isNaN(overrideVal) && overrideVal > 0) ? overrideVal : totalAmount;

  const totalProfit = isPurchase ? 0 : (effectiveTotal - totalCost);
  const profitMargin = (!isPurchase && effectiveTotal > 0) ? ((totalProfit / effectiveTotal) * 100).toFixed(1) : 0;

  // تحديث البطاقة الجانبية
  const elQty = document.getElementById('sumTotalQty');
  const elCost = document.getElementById('sumTotalCost');
  const elProfit = document.getElementById('sumTotalProfit');
  const elAmount = document.getElementById('sumTotalAmount');
  const rowCost = document.getElementById('rowSumCost');
  const rowProfit = document.getElementById('rowSumProfit');
  const sumLabelFinal = document.getElementById('sumLabelFinalAmount');
  const customPriceBlock = document.getElementById('customPriceBlock');

  if (elQty) elQty.textContent = `${totalQty} قطعة`;

  // إخفاء حقل التعديل في وضع المشتريات
  if (customPriceBlock) customPriceBlock.style.display = isPurchase ? 'none' : 'block';

  if (isPurchase) {
    if (rowCost) rowCost.style.display = 'none';
    if (rowProfit) rowProfit.style.display = 'none';
    if (sumLabelFinal) sumLabelFinal.textContent = 'إجمالي قيمة المشتريات (المضافة للمخزن):';
    if (elAmount) elAmount.textContent = `${totalCost.toLocaleString('en-US')} ${currency}`;
  } else {
    if (rowCost) rowCost.style.display = 'flex';
    if (rowProfit) rowProfit.style.display = 'flex';
    if (sumLabelFinal) sumLabelFinal.textContent = 'المبلغ النهائي للفاتورة:';
    if (elCost) elCost.textContent = `${totalCost.toLocaleString('en-US')} ${currency}`;
    // تلوين الربح تلقائياً (أخضر = ربح، أحمر = خسارة)
    if (elProfit) {
      elProfit.style.color = totalProfit >= 0 ? 'var(--success-dark)' : '#dc2626';
      elProfit.textContent = `${totalProfit >= 0 ? '+' : ''}${totalProfit.toLocaleString('en-US')} ${currency} (${profitMargin}%)`;
    }
    if (elAmount) {
      elAmount.textContent = `${effectiveTotal.toLocaleString('en-US')} ${currency}`;
      // إظهار فرق السعر المعدّل عن المحسوب
      const diffEl = document.getElementById('customPriceDiff');
      if (diffEl && !isNaN(overrideVal) && overrideVal > 0) {
        const diff = overrideVal - totalAmount;
        if (Math.abs(diff) > 0.01) {
          const sign = diff > 0 ? '+' : '';
          diffEl.style.color = diff > 0 ? '#16a34a' : '#dc2626';
          diffEl.textContent = `فرق التعديل: ${sign}${diff.toLocaleString('en-US')} ${currency} عن السعر المحسوب (${totalAmount.toLocaleString('en-US')} ${currency})`;
          diffEl.style.display = 'block';
        } else {
          diffEl.style.display = 'none';
        }
      } else if (diffEl) {
        diffEl.style.display = 'none';
      }
    }
  }

  // حساب الأقساط إذا كانت مختارة
  calculateInstallments(effectiveTotal);
}

function applyCustomTotal(val) {
  updateInvoiceSummary();
}

function clearCustomTotal() {
  const inp = document.getElementById('customTotalOverride');
  if (inp) inp.value = '';
  const diffEl = document.getElementById('customPriceDiff');
  if (diffEl) diffEl.style.display = 'none';
  updateInvoiceSummary();
}


// طريقة الدفع
function selectPaymentMethod(method) {
  state.currentPaymentMethod = method;

  const cashOpt = document.getElementById('payOptCash');
  const instOpt = document.getElementById('payOptInstallments');
  const instBlock = document.getElementById('installmentsDetailsBlock');
  const sumBreakdown = document.getElementById('summaryInstallmentBreakdown');

  if (method === 'installments') {
    cashOpt.classList.remove('active');
    instOpt.classList.add('active');
    instBlock.style.display = 'block';
    sumBreakdown.style.display = 'block';
  } else {
    cashOpt.classList.add('active');
    instOpt.classList.remove('active');
    instBlock.style.display = 'none';
    sumBreakdown.style.display = 'none';
  }

  calculateInstallments();
}

// getCartInstallmentCalc مُستخرجة إلى js/modules/installment-calc.js


function calculateInstallments(passedTotal = null) {
  const currency = state.settings.currency || 'شيكل';
  const durInput = document.getElementById('instDurationNumber');
  const durTypeSel = document.getElementById('instDurationType');
  const durType = durTypeSel ? durTypeSel.value : 'months';
  if (durInput) {
    durInput.max = durType === 'days' ? '365' : '12';
  }

  const instCalc = getCartInstallmentCalc();
  const overrideInput = document.getElementById('customTotalOverride');
  const overrideVal = overrideInput ? parseFloat(overrideInput.value) : NaN;
  const hasOverride = !isNaN(overrideVal) && overrideVal > 0;
  const isInstallments = state.currentPaymentMethod === 'installments';

  const baseAmount = passedTotal !== null ? passedTotal : instCalc.baseTotal;
  const appliedMarkup = (isInstallments && !hasOverride) ? instCalc.markup : 0;
  const effectiveWithMarkup = hasOverride ? overrideVal : (baseAmount + appliedMarkup);

  const downPaymentInput = document.getElementById('instDownPayment');
  const remainingInput = document.getElementById('instRemainingAmount');
  const sumDown = document.getElementById('sumInstDownPayment');
  const sumRem = document.getElementById('sumInstRemaining');
  const elEligible = document.getElementById('instEligibleAmount');
  const elMarkup = document.getElementById('instMarkupAmount');
  const elTotalWith = document.getElementById('instTotalWithMarkup');
  const elSumAmount = document.getElementById('sumTotalAmount');

  const downPayment = parseFloat(downPaymentInput ? downPaymentInput.value : 0) || 0;
  const remaining = Math.max(0, effectiveWithMarkup - downPayment);

  if (elEligible) elEligible.textContent = `${instCalc.eligibleAmount.toLocaleString('en-US')} ${currency}`;
  if (elMarkup) elMarkup.textContent = `+${instCalc.markup.toLocaleString('en-US')} ${currency}`;
  if (elTotalWith) elTotalWith.textContent = `${effectiveWithMarkup.toLocaleString('en-US')} ${currency}`;
  if (remainingInput) remainingInput.value = `${remaining.toLocaleString('en-US')} ${currency}`;
  if (sumDown) sumDown.textContent = `${downPayment.toLocaleString('en-US')} ${currency}`;
  if (sumRem) sumRem.textContent = `${remaining.toLocaleString('en-US')} ${currency}`;
  if (isInstallments && state.invoiceType !== 'purchase' && elSumAmount) {
    elSumAmount.textContent = `${effectiveWithMarkup.toLocaleString('en-US')} ${currency}${appliedMarkup > 0 ? ' (شامل التقسيط)' : ''}`;
  }
}

// إرسال وإنشاء الفاتورة
async function submitInvoice(isQuotation) {
  const employeeName = document.getElementById('invEmployeeName').value.trim();
  const customerName = document.getElementById('invCustomerName').value.trim();
  const customerPhone = document.getElementById('invCustomerPhone').value.trim();
  const notes = document.getElementById('invNotes').value.trim();

  // التحقق من المدخلات
  if (!employeeName) {
    showToast('يرجى كتابة اسم الموظف المسؤول أولاً', 'error');
    document.getElementById('invEmployeeName').focus();
    return;
  }

  if (!customerName) {
    showToast('يرجى كتابة اسم الزبون', 'error');
    document.getElementById('invCustomerName').focus();
    return;
  }

  if (state.cart.length === 0) {
    showToast('يرجى إضافة منتج واحد على الأقل للفاتورة', 'error');
    return;
  }

  // حفظ اسم الموظف في الذاكرة لتسهيل الفواتير القادمة
  localStorage.setItem('last_employee_name', employeeName);

  let installmentDetails = null;
  if (state.currentPaymentMethod === 'installments') {
    const downPayment = parseFloat(document.getElementById('instDownPayment').value) || 0;
    const durationNumber = document.getElementById('instDurationNumber').value.trim();
    const durationNumInt = parseInt(durationNumber, 10);
    const durationType = document.getElementById('instDurationType').value;
    const scheduleNotes = document.getElementById('instScheduleNotes').value.trim();

    if (!durationNumber || !durationNumInt || durationNumInt <= 0) {
      showToast('يرجى تحديد المدة التي سيدفع فيها الزبون باقي المبلغ', 'error');
      document.getElementById('instDurationNumber').focus();
      return;
    }

    if ((durationType === 'months' && durationNumInt > 12) || (durationType === 'days' && durationNumInt > 365)) {
      showToast('الحد الأقصى لمدة التقسيط هو عام واحد فقط (12 شهراً / 365 يوماً)', 'error');
      document.getElementById('instDurationNumber').focus();
      return;
    }

    const durationLabel = durationType === 'months' ? 'شهر' : 'يوم';
    const duration = `${durationNumInt} ${durationLabel}`;

    const instCalc = getCartInstallmentCalc();
    // استخدام السعر المعدّل إن وجد، وإلا إضافة زيادة التقسيط تلقائياً
    const overrideInput = document.getElementById('customTotalOverride');
    const overrideVal = overrideInput ? parseFloat(overrideInput.value) : NaN;
    const hasOverride = !isNaN(overrideVal) && overrideVal > 0;
    const totalAmount = hasOverride ? overrideVal : instCalc.totalWithMarkup;
    const remainingAmount = Math.max(0, totalAmount - downPayment);

    installmentDetails = {
      downPayment,
      remainingAmount,
      duration,
      durationValue: durationNumInt,
      durationType,
      installmentMarkup: instCalc.markup,
      eligibleInstallmentAmount: instCalc.eligibleAmount,
      baseTotalBeforeInstallment: instCalc.baseTotal,
      markupApplied: !hasOverride && instCalc.markup > 0,
      scheduleNotes
    };
  }

  const isPurchase = state.invoiceType === 'purchase';
  const isQuotationMode = !!isQuotation && !isPurchase;

  // قراءة السعر المعدّل يدوياً (إن وجد)
  const overrideInput = document.getElementById('customTotalOverride');
  const customTotalOverride = (!isPurchase && overrideInput && parseFloat(overrideInput.value) > 0)
    ? parseFloat(overrideInput.value)
    : null;

  // مدة الكفالة
  const warrantyMonthsEl = document.getElementById('warrantyMonthsSelect');
  const warrantyMonths = (warrantyMonthsEl && !isPurchase && !isQuotationMode)
    ? parseInt(warrantyMonthsEl.value) || 12
    : 0;

  const payload = {
    invoiceType: state.invoiceType || 'sales',
    isQuotation: isQuotationMode,
    warrantyMonths,
    employeeName,
    customerName,
    customerPhone,
    customerId: state.selectedInvoiceCustomer ? state.selectedInvoiceCustomer.id : undefined,
    customerSystemNumber: state.selectedInvoiceCustomer ? state.selectedInvoiceCustomer.systemNumber : undefined,
    notes,
    items: state.cart,
    paymentMethod: isPurchase ? 'cash' : state.currentPaymentMethod,
    installmentDetails: isPurchase ? null : installmentDetails,
    customTotalOverride  // السعر المعدّل يدوياً (null = استخدم المحسوب)
  };

  const btn = document.getElementById('btnSubmitInvoice');
  const btnQ = document.getElementById('btnSubmitQuotation');
  btn.disabled = true;
  if (btnQ) btnQ.disabled = true;
  btn.innerHTML = isPurchase
    ? '<span>⏳</span><span>جاري حفظ فاتورة المشتريات وزيادة المخزن وتيليجرام...</span>'
    : isQuotationMode
      ? '<span>⏳</span><span>جاري حفظ فاتورة العرض...</span>'
      : '<span>⏳</span><span>جاري حفظ الفاتورة وإرسال الإشعار لتيليجرام...</span>';

  try {
    const res = await fetch('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (data.success && data.invoice) {
      if (isPurchase) {
        showToast('🎉 تم إنشاء فاتورة المشتريات وزيادة كميات المخزن بنجاح!', 'success');
      } else if (isQuotationMode) {
        showToast('📄 تم حفظ فاتورة العرض للعرض فقط بنجاح! (لم يُخصَم من المخزون)', 'success');
      } else {
        showToast('🎉 تم إنشاء فاتورة المبيعات بنجاح!', 'success');
        // إشعار بإنشاء الكفالة
        if (warrantyMonths > 0) {
          setTimeout(() => showToast('🛡️ تم إنشاء وثيقة الكفالة تلقائياً في تبويب الكفالات', 'info'), 1500);
        }
      }

      // فحص نتيجة تيليجرام
      if (data.telegramNotification && data.telegramNotification.ok) {
        showToast('✈️ تم إرسال تفاصيل الفاتورة كاملة إلى تيليجرام بنجاح', 'success');
      } else if (data.invoice.telegramStatus && !data.invoice.telegramStatus.sent) {
        showToast(`⚠️ تنبيه تيليجرام: ${data.invoice.telegramStatus.error || 'لم يتم الإرسال'}`, 'warning');
      }

      // إرسال ملف الـ PDF الرسمي للفاتورة تلقائياً إلى تيليجرام
      try {
        await sendInvoicePdfToTelegram(data.invoice);
      } catch (pdfErr) {
        console.warn('Auto send invoice PDF to Telegram error:', pdfErr);
      }

      // تفريغ السلة والمدخلات مع الإبقاء على اسم الموظف
      state.cart = [];
      state.selectedInvoiceCustomer = null;
      const debtAlert = document.getElementById('invCustomerDebtAlert');
      if (debtAlert) debtAlert.style.display = 'none';

      updateCartUI();
      renderCatalog();
      document.getElementById('invCustomerName').value = '';
      document.getElementById('invCustomerPhone').value = '';
      document.getElementById('invNotes').value = '';
      if (document.getElementById('instDurationNumber')) document.getElementById('instDurationNumber').value = '';
      if (document.getElementById('instScheduleNotes')) document.getElementById('instScheduleNotes').value = '';
      if (document.getElementById('instDownPayment')) document.getElementById('instDownPayment').value = '0';
      selectPaymentMethod('cash');

      // تحديث السجل والمنتجات والمخزون والإحصائيات والزبائن
      await loadProducts();
      renderCatalog();
      loadInvoices();
      loadDashboard();
      await loadCustomers();

      // فتح نافذة المعاينة والطباعة مباشرة للفاتورة الجديدة
      openInvoiceViewModal(data.invoice);

    } else {
      showToast(data.error || 'فشل حفظ الفاتورة', 'error');
    }
  } catch (err) {
    showToast('حدث خطأ أثناء الاتصال بالخادم', 'error');
  } finally {
    btn.disabled = false;
    if (btnQ) btnQ.disabled = false;
    btn.innerHTML = isPurchase
      ? '<span>🚀</span><span>إنشاء فاتورة مشتريات وتوريد البضاعة للمخزن</span>'
      : '<span>🚀</span><span>إنشاء الفاتورة وإرسال لتيليجرام</span>';
  }
}

// -------------------------------------------------------------
// أرشيف وسجل الفواتير
// -------------------------------------------------------------
let _loadInvoicesPromise = null;
async function loadInvoices() {
  if (_loadInvoicesPromise) return _loadInvoicesPromise;
  window._latestInvoiceMap = null; // inv-invalidate
  _loadInvoicesPromise = (async () => {
    try {
      const res = await fetch('/api/invoices');
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        state.invoices = data.invoices || [];
        state._invoicesLoaded = true;
        renderInvoicesTable();
      }
    } catch (err) {
      console.error('فشل جلب الفواتير:', err);
    } finally {
      _loadInvoicesPromise = null;
    }
  })();
  return _loadInvoicesPromise;
}

function isSalesInvoiceRecord(inv) {
  if (!inv) return false;
  if (inv.isQuotation || inv.invoiceType === 'quotation') return false;
  if (inv.invoiceType === 'purchase' || inv.typeCode === 'H') return false;
  if (inv.invoiceType === 'sales_return' || inv.typeCode === 'S') return false;
  if (inv.invoiceType === 'purchase_return' || inv.typeCode === 'M') return false;
  return true;
}

function filterInvoicesByPayment(method, btn) {
  state.invoicesFilter = method;
  state.invoicesCurrentPage = 1;
  if (btn && btn.parentElement) {
    btn.parentElement.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
  } else {
    const chipsWrap = document.querySelector('#tab-invoices-list .category-chips');
    if (chipsWrap) {
      chipsWrap.querySelectorAll('.chip').forEach(c => {
        c.classList.toggle('active', c.dataset.filter === method);
      });
    }
  }
  renderInvoicesTable();
}

function toggleInvoicesSort() {
  state.invoicesSortOrder = (state.invoicesSortOrder === 'asc') ? 'desc' : 'asc';
  const label = document.getElementById('invoicesSortLabel');
  const btn = document.getElementById('invoicesSortBtn');
  if (label) label.textContent = state.invoicesSortOrder === 'desc' ? 'الأحدث أولاً' : 'الأقدم أولاً';
  if (btn) {
    const iconSpan = btn.querySelector('span:first-child');
    if (iconSpan) iconSpan.textContent = state.invoicesSortOrder === 'desc' ? '⬇️' : '⬆️';
  }
  renderInvoicesTable();
}

function clearInvoicesDateFilter() {
  const f = document.getElementById('invoicesFilterFrom');
  const t = document.getElementById('invoicesFilterTo');
  if (f) f.value = '';
  if (t) t.value = '';
  renderInvoicesTable();
}

function renderInvoicesTable() {
  const tbody = document.getElementById('invoicesTableBody');
  const emptyMsg = document.getElementById('emptyInvoicesMessage');
  const currency = state.settings.currency || 'شيكل';

  if (!tbody) return;

  state.invoicesCurrentPage = state.invoicesCurrentPage || 1;

  let filtered = state.invoices || [];

  // فلتر تصنيف وطريقة الدفع ومصدر الفاتورة
  if (state.invoicesFilter && state.invoicesFilter !== 'all') {
    const f = state.invoicesFilter;
    if (f === 'sales') {
      filtered = filtered.filter(i => isSalesInvoiceRecord(i));
    } else if (f === 'sales_cash') {
      filtered = filtered.filter(i =>
        isSalesInvoiceRecord(i) &&
        String(i.paymentMethod || 'cash').toLowerCase() === 'cash' &&
        !(Number(i.checkAmount) > 0)
      );
    } else if (f === 'purchase') {
      filtered = filtered.filter(i => i.invoiceType === 'purchase' || i.typeCode === 'H');
    } else if (f === 'returns') {
      filtered = filtered.filter(i => i.invoiceType === 'sales_return' || i.invoiceType === 'purchase_return' || i.typeCode === 'S' || i.typeCode === 'M');
    } else if (f === 'check') {
      filtered = filtered.filter(i => !i.isQuotation && i.invoiceType !== 'quotation' && (i.paymentMethod === 'check' || i.paymentMethod === 'mixed' || (Number(i.checkAmount) > 0)));
    } else if (f === 'installments') {
      filtered = filtered.filter(i => isSalesInvoiceRecord(i) && (i.paymentMethod === 'installments' || i.paymentMethod === 'credit'));
    } else if (f === 'shamel') {
      filtered = filtered.filter(i => i.source === 'shamel_sync' || (i.shamelId || i.shamelNo));
    } else if (f === 'local') {
      filtered = filtered.filter(i => i.source !== 'shamel_sync' && !i.shamelId);
    } else {
      filtered = filtered.filter(i => i.paymentMethod === f);
    }
  }

  // فلتر الفترة الزمنية (من تاريخ / إلى تاريخ)
  const fromEl = document.getElementById('invoicesFilterFrom');
  const toEl = document.getElementById('invoicesFilterTo');
  const fromDate = fromEl ? fromEl.value.trim() : '';
  const toDate = toEl ? toEl.value.trim() : '';

  if (fromDate || toDate) {
    filtered = filtered.filter(inv => {
      const d = String(inv.createdAt || '').substring(0, 10);
      if (fromDate && d && d < fromDate) return false;
      if (toDate && d && d > toDate) return false;
      return true;
    });
  }

  // البحث النصي الشامل
  if (state.invoicesSearch) {
    const s = state.invoicesSearch.toLowerCase();
    filtered = filtered.filter(i =>
      String(i.invoiceNumber || '').toLowerCase().includes(s) ||
      String(i.customerName || '').toLowerCase().includes(s) ||
      String(i.partyName || '').toLowerCase().includes(s) ||
      String(i.partyCode || '').toLowerCase().includes(s) ||
      String(i.supplierName || '').toLowerCase().includes(s) ||
      String(i.supplierShamelCode || '').toLowerCase().includes(s) ||
      String(i.customerSystemNumber || '').toLowerCase().includes(s) ||
      String(i.employeeName || '').toLowerCase().includes(s) ||
      String(i.customerPhone || '').includes(s) ||
      (i.items && i.items.some(it => String(it.productName || '').toLowerCase().includes(s) || String(it.code || '').toLowerCase().includes(s)))
    );
  }

  // ترتيب الفواتير (الأحدث أولاً افتراضياً حسب طلب المستخدم)
  const sortOrder = state.invoicesSortOrder || 'desc';
  filtered.sort((a, b) => {
    const tA = new Date(a.createdAt || 0).getTime();
    const tB = new Date(b.createdAt || 0).getTime();
    return sortOrder === 'asc' ? (tA - tB) : (tB - tA);
  });

  // تحديث شريط الإحصائيات السريع للفواتير المفلترة
  const statsBar = document.getElementById('invoicesStatsBar');
  if (statsBar) {
    const totalCount = filtered.length;
    const totalAmt = filtered.reduce((acc, i) => acc + (Number(i.totalAmount ?? i.summary?.totalAmount) || 0), 0);
    const totalProf = filtered.reduce((acc, i) => acc + (Number(i.summary?.totalProfit) || 0), 0);
    statsBar.innerHTML = `
      <span style="font-weight:700; color:#0f172a;">📊 إجمالي الفواتير: <strong>${totalCount}</strong></span>
      <span style="color:#cbd5e1;">|</span>
      <span style="font-weight:700; color:#2563eb;">💰 مجموع المبالغ: <strong>${Math.round(totalAmt).toLocaleString('en-US')}</strong> ${currency}</span>
      <span style="color:#cbd5e1;">|</span>
      <span style="font-weight:700; color:${totalProf >= 0 ? '#16a34a' : '#dc2626'};">📈 إجمالي الأرباح: <strong>${Math.round(totalProf).toLocaleString('en-US')}</strong> ${currency}</span>
      ${(fromDate || toDate) ? `<span style="margin-right:auto; background:#eff6ff; color:#1d4ed8; padding:2px 8px; border-radius:4px; font-size:0.75rem; border:1px solid #bfdbfe;">📅 فترة محددة: ${fromDate || 'البداية'} إلى ${toDate || 'الآن'}</span>` : ''}
    `;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    if (emptyMsg) emptyMsg.style.display = 'block';
    return;
  }

  if (emptyMsg) emptyMsg.style.display = 'none';

  // ★ Pagination: عرض 50 فاتورة فقط لكل صفحة
  const _invPage = state.invoicesCurrentPage || 1;
  const _invPageSize = state.invoicesPageSize || 50;
  const _invStart = (_invPage - 1) * _invPageSize;
  const _invFiltered = filtered;
  const _invPageItems = _invFiltered.slice(_invStart, _invStart + _invPageSize);

  tbody.innerHTML = _invPageItems.map(inv => {
    const dateStr = formatAppDateTime(inv.createdAt);

    const isQuotation = !!inv.isQuotation || inv.invoiceType === 'quotation';
    const isPurchase = inv.invoiceType === 'purchase' || inv.typeCode === 'H';
    const isSalesReturn = inv.invoiceType === 'sales_return' || inv.typeCode === 'S';
    const isPurchaseReturn = inv.invoiceType === 'purchase_return' || inv.typeCode === 'M';
    const isSales = !isQuotation && !isPurchase && !isSalesReturn && !isPurchaseReturn;

    let typeBadge = '';
    if (isQuotation) {
      typeBadge = '<span class="badge" style="background:#7c3aed;color:white;font-weight:700;">📄 عرض سعر</span>';
    } else if (isPurchase) {
      typeBadge = '<span class="badge" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-weight:700;">📦 مشتريات (H)</span>';
    } else if (isSalesReturn) {
      typeBadge = '<span class="badge" style="background:#fff7ed;color:#c2410c;border:1px solid #fed7aa;font-weight:700;">🔄 مردود مبيعات (S)</span>';
    } else if (isPurchaseReturn) {
      typeBadge = '<span class="badge" style="background:#f5f3ff;color:#6d28d9;border:1px solid #ddd6fe;font-weight:700;">↩️ مردود مشتريات (M)</span>';
    } else {
      typeBadge = '<span class="badge" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;font-weight:700;">🧾 مبيعات (I)</span>';
    }

    const isInstallments = inv.paymentMethod === 'installments' || inv.paymentMethod === 'credit';
    const payBadge = isQuotation ? `
      <span class="badge" style="background:#7c3aed;color:white;font-weight:700;">تقديري</span>
    ` : (inv.paymentMethod === 'check' || (inv.checkAmount > 0 && !inv.cashAmount)) ? `
      <span class="badge" style="background:#fef3c7;color:#b45309;border:1px solid #fde68a;font-weight:700;">📝 شيك</span>
    ` : (inv.paymentMethod === 'mixed' || (inv.checkAmount > 0 && inv.cashAmount > 0)) ? `
      <span class="badge" style="background:#f0fdf4;color:#15803d;border:1px solid #bbf7d0;font-weight:700;">💵 كاش + شيك</span>
    ` : isInstallments ? `
      <span class="badge badge-warning" title="الدفعة الأولى: ${inv.installmentDetails?.downPayment || 0} | المتبقي: ${inv.installmentDetails?.remainingAmount || inv.totalAmount || 0}">
        ⏳ أقساط / ذمم
      </span>
    ` : `<span class="badge badge-success">💵 كاش</span>`;

    const tgSent = inv.telegramStatus && inv.telegramStatus.sent;
    const tgBadge = inv.source === 'shamel_sync' ? `
      <span class="badge" style="background:#e0f2fe;color:#0369a1;font-weight:700;">🔄 الشامل</span>
    ` : tgSent ? `
      <span class="badge badge-telegram" title="تم الإرسال بنجاح">✈️ تم الإرسال</span>
    ` : `
      <span class="badge badge-secondary" title="${inv.telegramStatus?.error || 'محلي'}">📄 محلي</span>
    `;

    const totalProf = inv.summary?.totalProfit || 0;
    let profitDisplay = '';
    if (isQuotation) {
      profitDisplay = '<span style="font-size:0.8rem;color:#7c3aed;">تقديري</span>';
    } else if (isPurchase) {
      profitDisplay = '<span style="font-size:0.8rem;color:#64748b;">توريد بضاعة</span>';
    } else if (isSalesReturn) {
      profitDisplay = `<span style="color:#c2410c;font-weight:800;">${totalProf.toLocaleString('en-US')} ${currency}</span>`;
    } else {
      profitDisplay = totalProf >= 0
        ? `<span style="color:var(--success-dark);font-weight:800;">+${totalProf.toLocaleString('en-US')} ${currency}</span>`
        : `<span style="color:#dc2626;font-weight:800;">${totalProf.toLocaleString('en-US')} ${currency}</span>`;
    }

    const partyDisplay = inv.customerName || inv.partyName || inv.supplierName || 'غير محدد';
    const partyCode = inv.partyCode || inv.customerSystemNumber || inv.supplierShamelCode;
    const partyCodeBadge = partyCode ? `<span style="font-family:monospace;font-size:0.75rem;color:#64748b;background:#f1f5f9;padding:1px 5px;border-radius:4px;margin-right:4px;">${escapeHtml(partyCode)}</span>` : '';

    const invTotal = Number(inv.summary?.totalAmount ?? inv.totalAmount) || 0;

    return `
      <tr style="${isQuotation ? 'background:#faf5ff;' : (isPurchase ? 'background:#f0fdf4;' : (isSalesReturn ? 'background:#fff7ed;' : ''))}">
        <td data-label="رقم الفاتورة">
          <strong style="color: ${isQuotation ? '#7c3aed' : 'var(--primary-dark)'};">#${inv.invoiceNumber || inv.id}</strong>
          <div style="margin-top: 3px;">${typeBadge}</div>
        </td>
        <td data-label="التاريخ والوقت" style="font-size: 0.82rem; color: var(--text-muted);">${dateStr}</td>
        <td data-label="الموظف"><strong>${escapeHtml(inv.employeeName || 'الشامل لايت')}</strong></td>
        <td data-label="الزبون">
          <div>${partyCodeBadge}<strong>${escapeHtml(partyDisplay)}</strong></div>
          ${inv.customerPhone ? `<div style="font-size: 0.78rem; color: var(--text-muted); direction: ltr; text-align: right;">${escapeHtml(inv.customerPhone)}</div>` : ''}
        </td>
        <td data-label="طريقة الدفع">${payBadge}</td>
        <td data-label="إجمالي الفاتورة" style="font-weight: 800; font-size: 1.05rem;">${invTotal.toLocaleString('en-US')} ${currency}</td>
        <td data-label="صافي الربح">${profitDisplay}</td>
        <td data-label="تيليجرام">${tgBadge}</td>
        <td data-label="إجراءات">
          <div style="display: flex; gap: 0.35rem; align-items: center; flex-wrap: wrap;">
            <button class="btn btn-sm btn-primary" onclick="openInvoiceViewModalById('${inv.id}')" title="معاينة وطباعة">
              🖨️ عرض (${(inv.items || []).length})
            </button>
            ${isQuotation ? `
              <button class="btn btn-sm" style="background:#7c3aed;color:white;border:none;border-radius:6px;padding:4px 8px;cursor:pointer;font-size:0.78rem;font-weight:700;" onclick="convertQuotationToSales('${inv.id}')" title="تحويل العرض إلى مبيعات فعلية وخصم المخزون">
                🔄 اعتماد ومبيعات
              </button>
            ` : ''}
            ${isSales ? `
              <button class="btn btn-sm" style="background:#1d4ed8;color:white;border:none;border-radius:6px;padding:4px 8px;cursor:pointer;font-size:0.78rem;font-weight:700;" onclick="openWarrantyByInvoiceId('${inv.id}')" title="عرض وطباعة وثيقة الكفالة">
                🛡️ كفالة
              </button>
            ` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
  // ★ تنقل صفحات الفواتير
  renderTablePagination('invoicesPagination', _invFiltered.length, _invPage, _invPageSize, 'goToInvoicesPage', 'فاتورة');
}

function openInvoiceViewModalById(id) {
  const inv = (state.invoices || []).find(i =>
    String(i.id) === String(id) ||
    String(i.invoiceNumber) === String(id) ||
    String(i.shamelNo) === String(id) ||
    String(i.shamelId) === String(id)
  );
  if (inv) openInvoiceViewModal(inv);
}

function openInvoiceViewModal(invoice) {
  state.currentViewingInvoice = invoice;
  setInvoicePrintMode('customer'); // الافتراضي نسخة الزبون
  const btnWar = document.getElementById('btnModalInvoiceWarranty');
  const btnConv = document.getElementById('btnModalInvoiceConvertToSales');
  const isQuotation = !!invoice.isQuotation || invoice.invoiceType === 'quotation';
  const isSales = !isQuotation && (invoice.invoiceType === 'sales');

  if (btnWar) {
    btnWar.style.display = isSales ? 'inline-flex' : 'none';
  }
  if (btnConv) {
    btnConv.style.display = isQuotation ? 'inline-flex' : 'none';
  }
  document.getElementById('invoiceViewModal').classList.add('active');
}

function closeInvoiceModal() {
  document.getElementById('invoiceViewModal').classList.remove('active');
}

function setInvoicePrintMode(mode) {
  state.printMode = mode;

  const btnCustomer = document.getElementById('btnCopyCustomer');
  const btnInternal = document.getElementById('btnCopyInternal');

  if (mode === 'customer') {
    btnCustomer.className = 'btn btn-sm btn-primary';
    btnInternal.className = 'btn btn-sm btn-secondary';
  } else {
    btnCustomer.className = 'btn btn-sm btn-secondary';
    btnInternal.className = 'btn btn-sm btn-primary';
  }

  renderPrintableInvoice();
}

function renderPrintableInvoice() {
  const container = document.getElementById('printableArea');
  const inv = state.currentViewingInvoice;
  if (!container || !inv) return;

  const currency = state.settings.currency || 'شيكل';
  const isInternal = state.printMode === 'internal';

  const dateStr = formatAppDateTime(inv.createdAt);

  const isInstallments = inv.paymentMethod === 'installments';
  const inst = inv.installmentDetails || {};

  const isQuotation = !!inv.isQuotation || inv.invoiceType === 'quotation';

  container.innerHTML = `
    <div class="inv-header">
      <div>
        <div class="inv-company-title">${state.settings.companyName || 'شركة المبيعات'}</div>
        <div class="inv-company-sub">${state.settings.companyAddress || ''} | هاتف: ${state.settings.companyPhone || ''}</div>
        <div style="font-size: 0.8rem; font-weight: 700; color: ${isInternal ? 'var(--primary)' : (isQuotation ? '#7c3aed' : '#059669')}; margin-top: 0.25rem;">
          ${isInternal ? '🔒 نسخة الإدارة والمحاسبة (تتضمن رأس المال والأرباح)' : (isQuotation ? '📄 عرض سعر تقديري رسمي (Quotation) — الأصناف للعرض فقط وغير مخصومة من المخزون' : '📄 فاتورة مبيعات رسمية - نسخة الزبون')}
        </div>
      </div>
      <div class="inv-number-badge" style="${isQuotation ? 'border-color:#c4b5fd; background:#faf5ff;' : ''}">
        <div class="inv-number-title" style="${isQuotation ? 'color:#7c3aed;' : ''}">${isQuotation ? 'عرض سعر' : 'فاتورة'} #${inv.invoiceNumber || inv.id}</div>
        <div style="font-size: 0.85rem; color: var(--text-muted);">${dateStr}</div>
      </div>
    </div>

    <div class="inv-details-grid">
      <div>
        <strong>👤 العميل / الزبون:</strong> ${inv.customerName}<br>
        ${inv.customerPhone ? `<strong>📞 الهاتف:</strong> ${inv.customerPhone}<br>` : ''}
        ${inv.notes ? `<strong>📝 ملاحظات:</strong> ${inv.notes}` : ''}
      </div>
      <div>
        <strong>👨‍💼 الموظف المسؤول:</strong> ${inv.employeeName || 'غير محدد'}<br>
        <strong>💳 طريقة الدفع:</strong> ${isInstallments ? 'أقساط مجدولة' : 'نقداً (كاش)'}<br>
        <strong>📅 تاريخ الفاتورة:</strong> ${dateStr}
      </div>
    </div>

    <!-- جدول المنتجات -->
    <table class="inv-table">
      <thead>
        <tr>
          <th style="width: 40px;">#</th>
          <th>المنتج / الصنف</th>
          ${isInternal ? '<th>رأس المال (التكلفة)</th>' : ''}
          <th>سعر الوحدة</th>
          <th style="text-align: center;">الكمية</th>
          <th style="text-align: left;">الإجمالي</th>
          ${isInternal ? '<th style="text-align: left;">ربح البند</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${(inv.items || []).map((item, idx) => {
          const totalSell = (item.sellPrice || 0) * (item.quantity || 1);
          const unitProfit = (item.sellPrice || 0) - (item.costPrice || 0);
          const totalItemProfit = unitProfit * (item.quantity || 1);

          return `
            <tr>
              <td>${idx + 1}</td>
              <td><strong>${item.productName}</strong></td>
              ${isInternal ? `<td style="color: #64748b;">${(item.costPrice || 0).toLocaleString('en-US')} ${currency}</td>` : ''}
              <td>${(item.sellPrice || 0).toLocaleString('en-US')} ${currency}</td>
              <td style="text-align: center; font-weight: 700;">${item.quantity || 1}</td>
              <td style="text-align: left; font-weight: 700;">${totalSell.toLocaleString('en-US')} ${currency}</td>
              ${isInternal ? `<td style="text-align: left; color: #047857; font-weight: 800;">+${totalItemProfit.toLocaleString('en-US')} ${currency}</td>` : ''}
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>

    <!-- الأقساط إذا وجدت -->
    ${isInstallments ? `
      <div class="inv-installment-schedule">
        <h4 style="font-weight: 800; color: #92400e; margin-bottom: 0.4rem;">⏳ تفاصيل وجدول سداد الأقساط:</h4>
        <div style="display: flex; gap: 2rem; flex-wrap: wrap;">
          <div><strong>الدفعة الأولى المدفوعة:</strong> ${(inst.downPayment || 0).toLocaleString('en-US')} ${currency}</div>
          <div><strong>المبلغ المتبقي للتقسيط:</strong> ${(inst.remainingAmount || 0).toLocaleString('en-US')} ${currency}</div>
          <div><strong>مدة سداد باقي المبلغ:</strong> ${inst.duration || 'حسب الاتفاق'}</div>
          ${Number(inst.installmentMarkup) > 0 ? `<div><strong>إضافة التقسيط (10% تقريبية):</strong> +${Number(inst.installmentMarkup).toLocaleString('en-US')} ${currency}</div>` : ''}
        </div>
        ${inst.scheduleNotes ? `<div style="margin-top: 0.4rem;"><strong>ملاحظات السداد:</strong> ${inst.scheduleNotes}</div>` : ''}
      </div>
    ` : ''}

    <!-- الملخص المالي -->
    <div class="inv-totals-box">
      <table class="inv-totals-table">
        ${isInternal ? `
          <tr>
            <td style="color: #64748b;">إجمالي التكلفة (رأس المال):</td>
            <td style="text-align: left; font-weight: 700; color: #64748b;">${(inv.summary?.totalCost || 0).toLocaleString('en-US')} ${currency}</td>
          </tr>
          <tr style="background: #f0fdf4;">
            <td style="color: #047857; font-weight: 800;">صافي أرباح الفاتورة:</td>
            <td style="text-align: left; font-weight: 800; color: #047857;">+${(inv.summary?.totalProfit || 0).toLocaleString('en-US')} ${currency} (${inv.summary?.profitMarginPercentage || 0}%)</td>
          </tr>
        ` : ''}
        <tr class="total-row">
          <td>المبلغ الإجمالي النهائي:</td>
          <td style="text-align: left;">${(inv.summary?.totalAmount || 0).toLocaleString('en-US')} ${currency}</td>
        </tr>
      </table>
    </div>

    <div class="inv-footer">
      <p>${state.settings.invoiceFooterText || 'شكراً لتعاملكم معنا'}</p>
    </div>
  `;
}

async function resendCurrentInvoiceTelegram() {
  if (!state.currentViewingInvoice) return;
  await resendInvoiceTelegram(state.currentViewingInvoice.id);
}

async function resendInvoiceTelegram(invoiceId) {
  showToast('جاري إرسال الفاتورة وملف الـ PDF لتيليجرام...', 'info');
  try {
    const res = await fetch(`/api/invoices/${invoiceId}/resend-telegram`, { method: 'POST' });
    const data = await res.json();
    if (data.success && data.result && data.result.ok) {
      await loadInvoices();
      const updated = state.invoices.find(i => i.id === invoiceId);
      if (updated) {
        if (state.currentViewingInvoice && state.currentViewingInvoice.id === invoiceId) {
          state.currentViewingInvoice = updated;
        }
        await sendInvoicePdfToTelegram(updated);
        showToast('✈️ تم إرسال الفاتورة وملف الـ PDF بنجاح لتيليجرام!', 'success');
      } else {
        showToast('✈️ تم إرسال الفاتورة بنجاح لتيليجرام!', 'success');
      }
    } else {
      showToast(`فشل الإرسال: ${data.result?.error || data.error || 'خطأ غير معروف'}`, 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم', 'error');
  }
}

// -------------------------------------------------------------
// لوحة الإحصائيات (Dashboard) وإدارة الفترات الزمنية ورأس المال
// -------------------------------------------------------------
function selectDashboardPeriod(period, btn) {
  state.dashboardPeriod = period;
  document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');

  const customForm = document.getElementById('customPeriodForm');
  if (customForm && period !== 'custom') {
    customForm.style.display = 'none';
  }

  const badge = document.getElementById('dashCurrentPeriodBadge');
  if (badge) {
    let label = '🌟 كل الأوقات';
    if (period === 'week') label = '📅 هذا الأسبوع (7 أيام)';
    if (period === 'month') label = '🗓️ هذا الشهر (30 يوماً)';
    if (period === 'year') label = '📆 هذه السنة';
    badge.innerHTML = `الفترة المحددة: <strong>${label}</strong>`;
  }

  loadDashboard();
}

function toggleCustomPeriodForm(btn) {
  const form = document.getElementById('customPeriodForm');
  if (!form) return;
  const isHidden = form.style.display === 'none' || !form.style.display;
  form.style.display = isHidden ? 'flex' : 'none';

  if (isHidden) {
    document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    state.dashboardPeriod = 'custom';
    
    // وضع تواريخ افتراضية إن لم تكن محددة
    const startInput = document.getElementById('dashStartDate');
    const endInput = document.getElementById('dashEndDate');
    if (startInput && !startInput.value) {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      startInput.value = d.toISOString().split('T')[0];
    }
    if (endInput && !endInput.value) {
      endInput.value = new Date().toISOString().split('T')[0];
    }
  }
}

function applyCustomDateFilter() {
  const startInput = document.getElementById('dashStartDate');
  const endInput = document.getElementById('dashEndDate');
  if (!startInput || !endInput) return;

  state.dashboardPeriod = 'custom';
  state.dashboardStartDate = startInput.value;
  state.dashboardEndDate = endInput.value;

  const badge = document.getElementById('dashCurrentPeriodBadge');
  if (badge) {
    badge.innerHTML = `الفترة المحددة: <strong>فترة مخصصة (${startInput.value || 'البداية'} إلى ${endInput.value || 'الآن'})</strong>`;
  }

  loadDashboard();
}

async function loadDashboard() {
  try {
    let url = `/api/dashboard?period=${encodeURIComponent(state.dashboardPeriod || 'all')}`;
    if (state.dashboardPeriod === 'custom') {
      if (state.dashboardStartDate) url += `&startDate=${encodeURIComponent(state.dashboardStartDate)}`;
      if (state.dashboardEndDate) url += `&endDate=${encodeURIComponent(state.dashboardEndDate)}`;
    }

    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    if (data.success && data.stats) {
      const stats = data.stats;
      state.lastDashboardStats = stats;
      state._dashboardLoaded = true;
      if (typeof window.renderHomeDashboard === 'function') {
        try { window.renderHomeDashboard(stats); } catch (e) { console.error('renderHomeDashboard error:', e); }
      }
      if (typeof window.updateTodaySummary === 'function') {
        try { window.updateTodaySummary(); } catch (e) {}
      }
      const currency = state.settings.currency || 'شيكل';
      const fmt = (val) => `${Math.round(Number(val) || 0).toLocaleString('en-US')} ${currency}`;

      // 1. مؤشرات المبيعات والأرباح والفواتير النقدية والسندات
      const totalSalesEl = document.getElementById('kpiTotalSales');
      if (totalSalesEl) { totalSalesEl.textContent = fmt(stats.totalSales); totalSalesEl.classList.remove('kpi-skeleton'); }
      const totalSalesSub = document.getElementById('kpiTotalSalesCountSub');
      if (totalSalesSub) totalSalesSub.textContent = `${stats.salesInvoicesCount || 0} فاتورة مبيعات`;

      const totalProfitEl = document.getElementById('kpiTotalProfit');
      if (totalProfitEl) { totalProfitEl.textContent = `${(stats.totalProfit || 0) >= 0 ? '+' : ''}${fmt(stats.totalProfit)}`; totalProfitEl.classList.remove('kpi-skeleton'); }
      const profitMarginSub = document.getElementById('kpiProfitMarginSub');
      if (profitMarginSub) profitMarginSub.textContent = `هامش الربح: ${stats.profitMarginPercentage || 0}%`;

      // مجموع فواتير الدفع الكاش لوحدها
      const cashOnlyEl = document.getElementById('kpiCashOnlyTotal');
      if (cashOnlyEl) { cashOnlyEl.textContent = fmt(stats.cashSales); cashOnlyEl.classList.remove('kpi-skeleton'); }
      const cashOnlySub = document.getElementById('kpiCashOnlyCountSub');
      if (cashOnlySub) cashOnlySub.textContent = `${stats.cashInvoicesCount || 0} فاتورة كاش نقدي (${stats.cashSalesPercentage || 0}%)`;

      // مبلغ السندات المقبوضة
      const recVchEl = document.getElementById('kpiReceivedVouchersTotal');
      if (recVchEl) { recVchEl.textContent = fmt(stats.receivedVouchersTotal); recVchEl.classList.remove('kpi-skeleton'); }
      const recVchSub = document.getElementById('kpiReceivedVouchersCountSub');
      if (recVchSub) recVchSub.textContent = `${stats.receivedVouchersCount || 0} سند قبض`;

      // الصف الثاني: مبيعات الأقساط + المتبقي + المشتريات + عدد الفواتير
      const instSalesEl = document.getElementById('kpiInstallmentsSalesTotal');
      if (instSalesEl) instSalesEl.textContent = fmt(stats.installmentsTotal);
      const instCountSub = document.getElementById('kpiInstallmentsCountSub');
      if (instCountSub) instCountSub.textContent = `${stats.installmentsCount || 0} فاتورة أقساط (${stats.installmentsPercentage || 0}%)`;

      const instRemEl = document.getElementById('kpiInstallmentsRemaining');
      if (instRemEl) instRemEl.textContent = fmt(stats.installmentsRemaining);
      const instDownSub = document.getElementById('kpiInstallmentsDownSub');
      if (instDownSub) instDownSub.textContent = `دفوعات أولى: ${fmt(stats.installmentsDownPayments)}`;

      const purchasesEl = document.getElementById('kpiTotalPurchases');
      if (purchasesEl) purchasesEl.textContent = fmt(stats.totalPurchases);
      const purchasesSub = document.getElementById('kpiTotalPurchasesSub');
      if (purchasesSub) purchasesSub.textContent = `${stats.purchaseInvoicesCount || 0} فاتورة شراء • ${stats.activeSuppliersCount || 0} مورد`;

      const totalInvEl = document.getElementById('kpiTotalInvoices');
      if (totalInvEl) totalInvEl.textContent = `${stats.totalInvoicesCount || 0} فاتورة`;
      const allInvSub = document.getElementById('kpiAllInvoicesSub');
      if (allInvSub) allInvSub.textContent = `إجمالي السجل (بيع وشراء): ${stats.periodAllInvoicesCount || 0}`;

      // 2. رأس المال والمخزون الكلي في النظام
      const capEl = document.getElementById('kpiTotalInventoryCapital');
      if (capEl) capEl.textContent = fmt(stats.totalInventoryCapital);

      const stockEl = document.getElementById('kpiTotalStockUnits');
      if (stockEl) stockEl.textContent = `${(stats.totalStockUnits || 0).toLocaleString('en-US')} قطعة`;

      const retailEl = document.getElementById('kpiTotalInventoryRetail');
      if (retailEl) retailEl.textContent = fmt(stats.totalInventoryRetail);

      const expProfitEl = document.getElementById('kpiExpectedInventoryProfit');
      if (expProfitEl) expProfitEl.textContent = `+${fmt(stats.expectedInventoryProfit)}`;

      const prodCountBadge = document.getElementById('kpiProductsTotalCountBadge');
      if (prodCountBadge) prodCountBadge.textContent = `${(stats.totalProductsCount || 0).toLocaleString('en-US')} صنف بالكتالوج`;

      // 3. صندوق تفصيل المبيعات النقدية والأقساط
      const dashCashEl = document.getElementById('dashCashSales');
      if (dashCashEl) dashCashEl.textContent = fmt(stats.cashSales);
      const dashCashProfitEl = document.getElementById('dashCashProfit');
      if (dashCashProfitEl) dashCashProfitEl.textContent = `${(stats.cashSalesProfit || 0) >= 0 ? '+' : ''}${fmt(stats.cashSalesProfit)}`;
      const dashCashMeta = document.getElementById('dashCashMetaSub');
      if (dashCashMeta) dashCashMeta.textContent = `${stats.cashInvoicesCount || 0} فاتورة كاش لوحدها • ${stats.cashSalesPercentage || 0}% من المبيعات`;

      const dashInstEl = document.getElementById('dashInstallmentsTotal');
      if (dashInstEl) dashInstEl.textContent = fmt(stats.installmentsTotal);
      const dashInstDownEl = document.getElementById('dashInstallmentsDown');
      if (dashInstDownEl) dashInstDownEl.textContent = fmt(stats.installmentsDownPayments);
      const dashInstRemBoxEl = document.getElementById('dashInstallmentsRemainingBox');
      if (dashInstRemBoxEl) dashInstRemBoxEl.textContent = fmt(stats.installmentsRemaining);
      const dashInstProfEl = document.getElementById('dashInstallmentsProfit');
      if (dashInstProfEl) dashInstProfEl.textContent = `${(stats.installmentsProfit || 0) >= 0 ? '+' : ''}${fmt(stats.installmentsProfit)}`;
      const dashInstMeta = document.getElementById('dashInstallmentsMetaSub');
      if (dashInstMeta) dashInstMeta.textContent = `${stats.installmentsCount || 0} فاتورة أقساط • ${stats.installmentsPercentage || 0}% من المبيعات`;

      const checkRow = document.getElementById('dashCheckSalesRow');
      if (checkRow) {
        if ((stats.checkInvoicesCount || 0) > 0 || (stats.checkSalesTotal || 0) > 0) {
          checkRow.style.display = 'flex';
          const cntEl = document.getElementById('dashCheckInvoicesCount');
          const totEl = document.getElementById('dashCheckSalesTotal');
          if (cntEl) cntEl.textContent = stats.checkInvoicesCount || 0;
          if (totEl) totEl.textContent = fmt(stats.checkSalesTotal);
        } else {
          checkRow.style.display = 'none';
        }
      }

      const retRow = document.getElementById('dashSalesReturnsRow');
      if (retRow) {
        if ((stats.salesReturnsCount || 0) > 0 || (stats.salesReturnsTotal || 0) > 0) {
          retRow.style.display = 'flex';
          const cntEl = document.getElementById('dashSalesReturnsCount');
          const totEl = document.getElementById('dashSalesReturnsTotal');
          if (cntEl) cntEl.textContent = stats.salesReturnsCount || 0;
          if (totEl) totEl.textContent = fmt(stats.salesReturnsTotal);
        } else {
          retRow.style.display = 'none';
        }
      }

      const dashMarginEl = document.getElementById('dashProfitMargin');
      if (dashMarginEl) dashMarginEl.textContent = `${stats.profitMarginPercentage || 0}%`;

      // 4. بطاقة السندات المقبوضة وحركة الصندوق
      const dashRecTotEl = document.getElementById('dashReceivedVouchersTotal');
      if (dashRecTotEl) dashRecTotEl.textContent = fmt(stats.receivedVouchersTotal);
      const dashRecSubEl = document.getElementById('dashReceivedVouchersCountSub');
      if (dashRecSubEl) dashRecSubEl.textContent = `${stats.receivedVouchersCount || 0} سند قبض في الفترة المحددة`;
      const dashRecMethodsEl = document.getElementById('dashReceivedMethodsBreakdown');
      if (dashRecMethodsEl) {
        const parts = [
          `كاش: ${Math.round(stats.receivedCashTotal || 0).toLocaleString('en-US')}`,
          `شيكات: ${Math.round(stats.receivedCheckTotal || 0).toLocaleString('en-US')}`
        ];
        if ((stats.receivedTransferTotal || 0) > 0) {
          parts.push(`تحويل: ${Math.round(stats.receivedTransferTotal).toLocaleString('en-US')}`);
        }
        if ((stats.receivedMixedTotal || 0) > 0) {
          parts.push(`مختلط: ${Math.round(stats.receivedMixedTotal).toLocaleString('en-US')}`);
        }
        dashRecMethodsEl.textContent = parts.join(' • ');
      }

      const payCntEl = document.getElementById('dashPaymentVouchersCount');
      if (payCntEl) payCntEl.textContent = stats.paymentVouchersCount || 0;
      const payTotEl = document.getElementById('dashPaymentVouchersTotal');
      if (payTotEl) payTotEl.textContent = fmt(stats.paymentVouchersTotal);

      const netFlowEl = document.getElementById('dashNetVouchersFlow');
      if (netFlowEl) {
        const netFlow = Number(stats.netVouchersCashFlow) || 0;
        netFlowEl.textContent = `${netFlow >= 0 ? '+' : ''}${fmt(netFlow)}`;
        netFlowEl.style.color = netFlow >= 0 ? '#059669' : '#dc2626';
      }

      const prodCntEl = document.getElementById('dashProductsCount');
      if (prodCntEl) prodCntEl.textContent = `${stats.totalProductsCount || 0} صنف`;
      const costEl = document.getElementById('dashTotalCost');
      if (costEl) costEl.textContent = fmt(stats.totalCost);

      // 5. جدول المشتريات من كل مورد
      const suppBadge = document.getElementById('dashSuppliersSummaryBadge');
      if (suppBadge) suppBadge.textContent = `${stats.activeSuppliersCount || 0} مورد`;
      const suppTotPurch = document.getElementById('dashSuppliersTotalPurchases');
      if (suppTotPurch) suppTotPurch.textContent = fmt(stats.totalPurchases);
      const suppTotInv = document.getElementById('dashSuppliersTotalInvoices');
      if (suppTotInv) suppTotInv.textContent = `${stats.purchaseInvoicesCount || 0} فاتورة`;
      const suppCnt = document.getElementById('dashSuppliersCount');
      if (suppCnt) suppCnt.textContent = `${stats.activeSuppliersCount || 0} مورد`;

      const purchRetWrap = document.getElementById('dashPurchaseReturnsWrap');
      if (purchRetWrap) {
        if ((stats.purchaseReturnsCount || 0) > 0 || (stats.purchaseReturnsTotal || 0) > 0) {
          purchRetWrap.style.display = 'flex';
          const prTot = document.getElementById('dashPurchaseReturnsTotal');
          if (prTot) prTot.textContent = `${fmt(stats.purchaseReturnsTotal)} (${stats.purchaseReturnsCount})`;
        } else {
          purchRetWrap.style.display = 'none';
        }
      }

      renderDashboardSuppliersTable();
    }
  } catch (err) {
    console.error('فشل جلب الإحصائيات:', err);
  } finally {
    ['kpiTotalSales', 'kpiTotalProfit', 'kpiCashOnlyTotal', 'kpiReceivedVouchersTotal'].forEach(id => {
      document.getElementById(id)?.classList.remove('kpi-skeleton');
    });
  }
}

function renderDashboardSuppliersTable() {
  const tbody = document.getElementById('dashSuppliersTableBody');
  if (!tbody) return;

  const stats = state.lastDashboardStats;
  const allSuppliers = stats?.purchasesBySupplier || [];
  const searchInput = document.getElementById('dashSupplierSearchInput');
  const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
  const currency = state.settings.currency || 'شيكل';

  const list = q
    ? allSuppliers.filter(s =>
        String(s.supplierName || '').toLowerCase().includes(q) ||
        String(s.supplierCode || '').toLowerCase().includes(q)
      )
    : allSuppliers;

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 1.75rem; color: #64748b;">
          ${allSuppliers.length === 0
            ? 'لا توجد فواتير مشتريات مسجلة في هذه الفترة الزمنية'
            : 'لا يوجد مورد يطابق كلمة البحث'}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list.map((s, idx) => {
    const safeNameAttr = encodeURIComponent(s.supplierName || '');
    const safeCodeAttr = encodeURIComponent(s.supplierCode || '');
    const lastDateStr = s.lastPurchaseDate ? formatAppDateTime(s.lastPurchaseDate) : '--';
    const sharePct = Math.min(100, Math.max(0, Number(s.sharePercentage) || 0));
    const hasReturns = (Number(s.returnsTotal) || 0) > 0;
    const balHtml = s.currentBalance !== null && s.currentBalance !== undefined
      ? `<div style="font-size: 0.74rem; color: #475569; margin-top: 2px;">الرصيد الحالي: <strong>${Math.round(s.currentBalance).toLocaleString('en-US')} ${currency}</strong></div>`
      : '';

    return `
      <tr>
        <td style="font-weight: 700; color: #64748b; text-align: center;">${idx + 1}</td>
        <td>
          <div style="font-weight: 800; color: #0f172a;">${escapeHtml(s.supplierName || 'مورد غير محدد')}</div>
          ${s.supplierCode ? `<span style="font-family: monospace; font-size: 0.75rem; color: #475569; background: #f1f5f9; padding: 1px 6px; border-radius: 4px;">#${escapeHtml(s.supplierCode)}</span>` : ''}
          ${balHtml}
        </td>
        <td style="text-align: center;">
          <span class="badge badge-primary">${s.invoicesCount || 0} فاتورة</span>
        </td>
        <td>
          <strong style="color: #1d4ed8; font-size: 0.98rem;">${Math.round(s.totalPurchases || 0).toLocaleString('en-US')} ${currency}</strong>
          ${hasReturns ? `<div style="font-size: 0.73rem; color: #dc2626;">مردودات: -${Math.round(s.returnsTotal).toLocaleString('en-US')} | صافي: ${Math.round(s.netPurchases).toLocaleString('en-US')}</div>` : ''}
        </td>
        <td>
          <div class="supp-share-bar-wrap">
            <div class="supp-share-bar-bg">
              <div class="supp-share-bar-fill" style="width: ${sharePct}%;"></div>
            </div>
            <span style="font-size: 0.78rem; font-weight: 700; color: #334155;">${sharePct}%</span>
          </div>
        </td>
        <td style="font-size: 0.8rem; color: #475569;">${escapeHtml(lastDateStr)}</td>
        <td>
          <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
            <button type="button" class="btn btn-xs btn-primary" onclick="navigateToSupplierPurchases(decodeURIComponent('${safeNameAttr}'), decodeURIComponent('${safeCodeAttr}'))" title="الانتقال إلى فواتير المشتريات الخاصة بهذا المورد">
              <span>🧾 فواتير المورد</span>
            </button>
            <button type="button" class="btn btn-xs btn-secondary" onclick="openCustomerStatementModal('${escapeHtml(s.supplierId || s.supplierCode || s.supplierName)}')" title="فتح كشف حساب المورد التفصيلي">
              <span>📑 كشف حساب المورد</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function getActiveDashboardPeriodBounds() {
  const stats = state.lastDashboardStats;
  if (!stats || stats.period === 'all') {
    return { from: '', to: '' };
  }
  return {
    from: stats.startDate || '',
    to: stats.endDate || ''
  };
}

function navigateFromDashboard(target, filterValue = 'all') {
  const bounds = getActiveDashboardPeriodBounds();

  if (target === 'invoices') {
    const searchInput = document.getElementById('invoicesSearchInput');
    if (searchInput) searchInput.value = '';
    state.invoicesSearch = '';
    state.invoicesCurrentPage = 1;

    const fromEl = document.getElementById('invoicesFilterFrom');
    const toEl = document.getElementById('invoicesFilterTo');
    if (fromEl) fromEl.value = bounds.from;
    if (toEl) toEl.value = bounds.to;

    filterInvoicesByPayment(filterValue || 'all');
    switchTab('invoices-list');
    renderInvoicesTable();
    return;
  }

  if (target === 'receipts') {
    const searchInput = document.getElementById('receiptsSearchInput');
    if (searchInput) searchInput.value = '';
    state.receiptsSearch = '';
    state.receiptsCurrentPage = 1;

    const fromEl = document.getElementById('receiptsFilterFrom');
    const toEl = document.getElementById('receiptsFilterTo');
    if (fromEl) fromEl.value = bounds.from;
    if (toEl) toEl.value = bounds.to;

    filterVouchersByType(filterValue || 'receipt');
    switchTab('receipts');
    renderReceiptsTable();
    return;
  }

  if (target === 'customers') {
    switchTab('customers');
    const btn = filterValue === 'suppliers_only'
      ? document.getElementById('custFilterSuppliersOnly')
      : null;
    setCustomerDebtFilter(filterValue || 'all', btn);
  }
}

function navigateToSupplierPurchases(supplierName, supplierCode) {
  const bounds = getActiveDashboardPeriodBounds();
  const query = (supplierName || supplierCode || '').trim();

  const searchInput = document.getElementById('invoicesSearchInput');
  if (searchInput) searchInput.value = query;
  state.invoicesSearch = query.toLowerCase();
  state.invoicesCurrentPage = 1;

  const fromEl = document.getElementById('invoicesFilterFrom');
  const toEl = document.getElementById('invoicesFilterTo');
  if (fromEl) fromEl.value = bounds.from;
  if (toEl) toEl.value = bounds.to;

  filterInvoicesByPayment('purchase');
  switchTab('invoices-list');
  renderInvoicesTable();
}

// -------------------------------------------------------------
// التنبيهات المنبثقة (Toast Notifications) مع دعم أزرار الإجراءات
// -------------------------------------------------------------
function showToast(message, type = 'info', actionText = null, actionCallback = null) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  let icon = 'ℹ️';
  if (type === 'success') icon = '✅';
  if (type === 'error') icon = '❌';
  if (type === 'warning') icon = '⚠️';

  toast.innerHTML = `
    <div style="display: flex; align-items: center; gap: 0.5rem; flex: 1;">
      <span>${icon}</span>
      <span>${message}</span>
    </div>
    ${actionText ? `<button class="toast-action-btn" type="button">${actionText}</button>` : ''}
  `;

  if (actionText && actionCallback) {
    const btn = toast.querySelector('.toast-action-btn');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        actionCallback();
        toast.remove();
      });
    }
  }

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, actionText ? 5500 : 4000);
}

// =============================================================
// تفقيط الأرقام إلى كلمات باللغة العربية — مُستخرجة إلى js/modules/tafqeet.js
// =============================================================


// -------------------------------------------------------------
// إدارة سندات القبض (Receipt Vouchers)
// -------------------------------------------------------------
function updateReceiptTafqeet(val) {
  const box = document.getElementById('rcpTafqeetBox');
  const textEl = document.getElementById('rcpTafqeetText');
  const curBadge = document.getElementById('rcpCurrencyBadge');
  const currency = state.settings.currency || 'شيكل';
  if (curBadge) curBadge.textContent = currency;

  if (!val || parseFloat(val) <= 0) {
    if (box) box.style.display = 'none';
    return;
  }

  const words = tafqeetArabic(val, currency);
  if (textEl) textEl.textContent = words;
  if (box) box.style.display = 'flex';
}

function addReceiptAmountPreset(amt) {
  const input = document.getElementById('rcpAmount');
  if (!input) return;
  const current = parseFloat(input.value) || 0;
  const updated = current + amt;
  input.value = updated;
  handleReceiptAmountChange(updated);
}

function handleReceiptAmountChange(val) {
  updateReceiptTafqeet(val);
  const amount = parseFloat(val) || 0;
  const prevBalInput = document.getElementById('rcpPreviousBalance');
  const remHint = document.getElementById('rcpDebtRemainingHint');
  const remInput = document.getElementById('rcpRemainingBalance');
  const cur = state.settings.currency || 'شيكل';

  if (prevBalInput && remHint) {
    const prev = parseFloat(prevBalInput.value) || 0;
    const rem = Math.max(0, prev - amount);
    if (remInput) remInput.value = rem;
    remHint.innerHTML = `الرصيد بعد السند: <strong style="color: ${rem === 0 ? '#059669' : '#dc2626'};">${rem.toLocaleString('en-US')} ${cur}</strong>`;
  }
  if (window.checksManager && document.getElementById('rcpPaymentMethod')?.value === 'mixed') {
    window.checksManager.handleReceiptMixedSplitInput('total');
  }
}

async function handleReceiptSubmit(event, _confirmedChecks = null) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();

  const employeeName = document.getElementById('rcpEmployeeName').value.trim();
  const customerName = document.getElementById('rcpCustomerName').value.trim();
  const customerPhone = document.getElementById('rcpCustomerPhone').value.trim();
  const amount = parseFloat(document.getElementById('rcpAmount').value);
  const paymentMethod = document.getElementById('rcpPaymentMethod').value;
  const description = document.getElementById('rcpDescription').value.trim();
  const notes = document.getElementById('rcpNotes').value.trim();

  if (!employeeName) {
    showToast('يرجى إدخال اسم الموظف محرر السند', 'error');
    return;
  }
  if (!customerName) {
    showToast('يرجى إدخال اسم الزبون', 'error');
    return;
  }
  if (!amount || amount <= 0) {
    showToast('يرجى إدخال مبلغ صحيح أكبر من الصفر', 'error');
    return;
  }

  const customerId = document.getElementById('rcpCustomerId')?.value || '';
  const customerSystemNumber = document.getElementById('rcpCustomerSystemNumber')?.value || '';
  const previousBalance = parseFloat(document.getElementById('rcpPreviousBalance')?.value) || 0;
  const remainingBalance = parseFloat(document.getElementById('rcpRemainingBalance')?.value) || 0;
  const matchedAcc = state.customers.find(c => (customerId && c.id === customerId) || (c.name && c.name.trim().toLowerCase() === customerName.trim().toLowerCase()));
  const isSupplier = Boolean(matchedAcc?.isSupplier || matchedAcc?.accountType === 'supplier');
  const accountType = isSupplier ? 'supplier' : 'customer';

  // حساب تفاصيل الكاش والشيكات للسندات المختلطة والشيكات
  const payInfo = window.checksManager
    ? window.checksManager.getReceiptPaymentInfo()
    : { method: paymentMethod, total: amount, cashAmount: paymentMethod === 'cash' ? amount : 0, checkAmount: paymentMethod === 'check' ? amount : 0, involvesChecks: paymentMethod === 'check' || paymentMethod === 'mixed' };

  if (paymentMethod === 'mixed' && payInfo.checkAmount <= 0) {
    showToast('في السند المختلط (كاش + شيك) يجب إدخال مبلغ للشيكات أكبر من صفر', 'error');
    return;
  }

  let attachedChecks = Array.isArray(_confirmedChecks)
    ? _confirmedChecks
    : (window.checksManager ? window.checksManager.getDraftChecks() : []);

  // فتح النافذة المنبثقة الإجبارية لكل سند قبض جديد يتكون من شيكات أو مختلط (كاش + شيكات)
  if (!isSupplier && payInfo.involvesChecks && attachedChecks.length === 0 && window.checksManager) {
    window.checksManager.openForNewReceipt(async (checksFromModal) => {
      await handleReceiptSubmit(null, checksFromModal);
    });
    return;
  }

  // حفظ اسم الموظف للاستخدام اللاحق
  localStorage.setItem('last_employee_name', employeeName);

  const submitBtn = document.getElementById('btnSubmitReceipt');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span>⏳</span><span>جاري الحفظ وإرسال الإشعار...</span>';
  }

  try {
    const res = await fetch('/api/receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeName,
        customerName,
        customerPhone,
        customerId,
        customerSystemNumber,
        previousBalance,
        remainingBalance,
        isSupplier,
        accountType,
        amount,
        cashAmount: payInfo.cashAmount,
        checkAmount: payInfo.checkAmount,
        checks: attachedChecks,
        paymentMethod,
        description,
        notes
      })
    });

    const data = await res.json();
    if (data.success && data.receipt) {
      const typeLabel = isSupplier ? 'سند الصرف للمورد' : 'سند القبض';
      showToast(`🎉 تم إصدار ${typeLabel} رقم #${data.receipt.receiptNumber} بنجاح`, 'success');
      state.receipts.unshift(data.receipt);
      renderReceiptsTable();

      // إرسال ملف PDF للسند المعتمد تلقائياً إلى تيليجرام
      showToast(`✈️ جاري إرسال ${typeLabel} كملف PDF إلى تيليجرام...`, 'info');
      try {
        await sendReceiptPdfToTelegram(data.receipt);
      } catch (pdfErr) {
        console.warn('Auto send receipt PDF to Telegram error:', pdfErr);
      }

      resetReceiptForm();
      await loadCustomers();
      viewReceipt(data.receipt.id);
    } else if (data.code === 'CHECK_IMAGES_REQUIRED' && window.checksManager) {
      showToast(data.error || 'يجب إرفاق صورة كل شيك قبل حفظ السند', 'error');
      window.checksManager.openForNewReceipt(async (checksFromModal) => {
        await handleReceiptSubmit(null, checksFromModal);
      });
    } else {
      showToast(data.error || 'حدث خطأ أثناء إصدار السند', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لحفظ السند', 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<span>💾</span><span>حفظ وإصدار سند القبض</span>';
    }
  }
}

function resetReceiptForm() {
  const form = document.getElementById('receiptForm');
  if (form) form.reset();
  const tafqeetBox = document.getElementById('rcpTafqeetBox');
  if (tafqeetBox) tafqeetBox.style.display = 'none';
  const debtCard = document.getElementById('rcpCustomerDebtCard');
  if (debtCard) debtCard.style.display = 'none';
  if (window.checksManager) window.checksManager.clearDraftChecks();
  const lastEmp = localStorage.getItem('last_employee_name');
  if (lastEmp) {
    const empInput = document.getElementById('rcpEmployeeName');
    if (empInput) empInput.value = lastEmp;
  }
}

async function downloadCurrentReceiptPdf() {
  if (!state.currentViewingReceipt) return;
  const r = state.currentViewingReceipt;
  showToast('جاري تجهيز وتحميل سند القبض PDF...', 'info');
  try {
    const html = buildPrintableReceiptHtml(r);
    const fileName = `سند_قبض_${r.receiptNumber}.pdf`;
    const blob = await generatePdfBlobFromHtml(html, fileName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('تم تحميل سند القبض PDF بنجاح', 'success');
  } catch (err) {
    showToast('تعذر تحميل ملف الـ PDF', 'error');
  }
}

async function resendCurrentReceiptPdfTelegram() {
  if (!state.currentViewingReceipt) return;
  const r = state.currentViewingReceipt;
  showToast('جاري إرسال سند القبض PDF لتيليجرام...', 'info');
  try {
    await sendReceiptPdfToTelegram(r);
    showToast('✈️ تم إرسال سند القبض PDF بنجاح إلى تيليجرام!', 'success');
  } catch (err) {
    showToast('فشل إرسال السند لتيليجرام', 'error');
  }
}

let _loadReceiptsPromise = null;
async function loadReceipts() {
  if (_loadReceiptsPromise) return _loadReceiptsPromise;
  window._latestReceiptMap = null; // rcp-invalidate
  _loadReceiptsPromise = (async () => {
    try {
      const res = await fetch('/api/receipts');
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        state.receipts = data.receipts || [];
        state._receiptsLoaded = true;
        renderReceiptsTable();
      }
    } catch (err) {
      console.error('فشل جلب سندات القبض:', err);
    } finally {
      _loadReceiptsPromise = null;
    }
  })();
  return _loadReceiptsPromise;
}

let _rcpSearchDebTimer = null;
function handleReceiptsSearch(val) {
  clearTimeout(_rcpSearchDebTimer);
  _rcpSearchDebTimer = setTimeout(function() {
    state.receiptsSearch = (val || '').trim().toLowerCase();
    state.receiptsCurrentPage = 1;
    renderReceiptsTable();
  }, 200);
}

function clearReceiptsDateFilter() {
  const f = document.getElementById('receiptsFilterFrom');
  const t = document.getElementById('receiptsFilterTo');
  if (f) f.value = '';
  if (t) t.value = '';
  state.receiptsCurrentPage = 1;
  renderReceiptsTable();
}

function filterVouchersByType(type, btn) {
  state.vouchersFilter = type;
  state.receiptsCurrentPage = 1;
  if (btn && btn.parentElement) {
    btn.parentElement.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
  } else {
    const chipsWrap = document.querySelector('#tab-receipts .category-chips');
    if (chipsWrap) {
      chipsWrap.querySelectorAll('.chip').forEach(c => {
        c.classList.toggle('active', c.dataset.vfilter === type);
      });
    }
  }
  renderReceiptsTable();
}

function renderReceiptsTable() {
  const tbody = document.getElementById('receiptsTableBody');
  const emptyMsg = document.getElementById('emptyReceiptsMessage');
  const totalAmountEl = document.getElementById('receiptsTotalAmount');
  const totalAmountLabelEl = document.getElementById('receiptsTotalAmountLabel');
  const totalCountEl = document.getElementById('receiptsTotalCount');
  const countBadge = document.getElementById('receiptsCountBadge');
  const cur = state.settings.currency || 'شيكل';

  if (!tbody) return;

  const allVouchers = state.receipts || [];
  let filtered = allVouchers;

  if (state.vouchersFilter && state.vouchersFilter !== 'all') {
    if (state.vouchersFilter === 'receipt') {
      filtered = filtered.filter(r => r.voucherType !== 'payment' && r.typeCode !== 'P');
    } else if (state.vouchersFilter === 'payment') {
      filtered = filtered.filter(r => r.voucherType === 'payment' || r.typeCode === 'P');
    } else if (state.vouchersFilter === 'checks') {
      filtered = filtered.filter(r => r.isCheckVoucher || r.paymentMethod === 'check' || r.paymentMethod === 'mixed' || Number(r.checkAmount) > 0 || (Array.isArray(r.checks) && r.checks.length > 0));
    } else if (state.vouchersFilter === 'endorsed') {
      filtered = filtered.filter(r => {
        const isChk = Boolean(r.isCheckVoucher || r.paymentMethod === 'check' || r.paymentMethod === 'mixed' || Number(r.checkAmount) > 0);
        const hasChk = Array.isArray(r.checks) && r.checks.length > 0;
        return Boolean(r.isEndorsedCheck || r.checkStatus === 'endorsed' || (isChk && !hasChk));
      });
    }
  }

  const fromEl = document.getElementById('receiptsFilterFrom');
  const toEl = document.getElementById('receiptsFilterTo');
  const fromDate = fromEl ? fromEl.value.trim() : '';
  const toDate = toEl ? toEl.value.trim() : '';

  if (fromDate || toDate) {
    filtered = filtered.filter(r => {
      const d = String(r.createdAt || '').substring(0, 10);
      if (fromDate && d && d < fromDate) return false;
      if (toDate && d && d > toDate) return false;
      return true;
    });
  }

  if (state.receiptsSearch) {
    const s = state.receiptsSearch.toLowerCase();
    filtered = filtered.filter(r => {
      const isChk = Boolean(r.isCheckVoucher || r.paymentMethod === 'check' || r.paymentMethod === 'mixed' || Number(r.checkAmount) > 0);
      const isEndorsed = Boolean(r.isEndorsedCheck || r.checkStatus === 'endorsed' || (isChk && (!Array.isArray(r.checks) || r.checks.length === 0)));
      const endorsedText = isEndorsed ? 'شيك مجير مجيّر تجيير محول محوّل endorsed' : '';
      return (
        (r.receiptNumber && String(r.receiptNumber).toLowerCase().includes(s)) ||
        (r.voucherNumber && String(r.voucherNumber).toLowerCase().includes(s)) ||
        (r.customerName && r.customerName.toLowerCase().includes(s)) ||
        (r.partyName && r.partyName.toLowerCase().includes(s)) ||
        (r.partyCode && r.partyCode.toLowerCase().includes(s)) ||
        (r.employeeName && r.employeeName.toLowerCase().includes(s)) ||
        (r.customerPhone && r.customerPhone.includes(s)) ||
        (r.description && r.description.toLowerCase().includes(s)) ||
        (r.notes && r.notes.toLowerCase().includes(s)) ||
        (r.checkStatusLabel && r.checkStatusLabel.toLowerCase().includes(s)) ||
        (r.endorsedTo && r.endorsedTo.toLowerCase().includes(s)) ||
        endorsedText.includes(s)
      );
    });
  }

  const filteredSum = filtered.reduce((acc, r) => acc + (parseFloat(r.amount) || 0), 0);
  if (totalAmountLabelEl) {
    totalAmountLabelEl.textContent = state.vouchersFilter === 'payment'
      ? 'إجمالي سندات الصرف'
      : (state.vouchersFilter === 'endorsed'
          ? 'إجمالي سندات الشيكات المجيّرة'
          : (state.vouchersFilter === 'checks'
              ? 'إجمالي سندات الشيكات'
              : (state.vouchersFilter === 'receipt' ? 'إجمالي السندات المقبوضة' : 'إجمالي السندات المعروضة')));
  }
  if (totalAmountEl) totalAmountEl.textContent = `${Math.round(filteredSum).toLocaleString('en-US')} ${cur}`;
  if (totalCountEl) totalCountEl.textContent = filtered.length;
  if (countBadge) countBadge.textContent = `${filtered.length} سند`;

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    if (emptyMsg) emptyMsg.style.display = 'block';
    renderTablePagination('receiptsPagination', 0, 1, state.receiptsPageSize || 50, 'goToReceiptsPage', 'سند');
    return;
  }

  if (emptyMsg) emptyMsg.style.display = 'none';

  const methodBadges = {
    cash: '<span class="badge badge-success">💵 نقداً</span>',
    transfer: '<span class="badge badge-primary">🏦 تحويل بنكي</span>',
    check: '<span class="badge badge-warning">📝 شيك</span>',
    mixed: '<span class="badge" style="background:#f0fdf4;color:#15803d;font-weight:700;">💵 كاش + شيك</span>'
  };

  // ★ Pagination للسندات: 50 سند لكل صفحة
  const _rcpPage = state.receiptsCurrentPage || 1;
  const _rcpPageSize = state.receiptsPageSize || 50;
  const _rcpStart = (_rcpPage - 1) * _rcpPageSize;
  const _rcpFiltered = filtered;
  const _rcpPageItems = _rcpFiltered.slice(_rcpStart, _rcpStart + _rcpPageSize);

  tbody.innerHTML = _rcpPageItems.map(r => {
    const dateStr = formatAppDateTime(r.createdAt);
    const isPayment = r.voucherType === 'payment' || r.typeCode === 'P';
    const typeBadge = isPayment
      ? '<span class="badge" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;font-weight:700;">📤 سند صرف</span>'
      : '<span class="badge" style="background:#f0fdf4;color:#15803d;border:1px solid #bbf7d0;font-weight:700;">📥 سند قبض</span>';

    const partyName = r.partyName || r.customerName || 'نقداً';
    const partyCode = r.partyCode || r.customerSystemNumber || r.supplierShamelCode;
    const partyCodeBadge = partyCode ? `<span style="font-family:monospace;font-size:0.75rem;color:#64748b;background:#f1f5f9;padding:1px 5px;border-radius:4px;margin-right:4px;">${escapeHtml(partyCode)}</span>` : '';

    const methodCellHtml = (methodBadges[r.paymentMethod] || '<span class="badge badge-success">💵 نقداً</span>')
      + ((r.paymentMethod === 'mixed' && (Number(r.cashAmount) > 0 || Number(r.checkAmount) > 0))
          ? `<div style="font-size:0.71rem;color:#475569;margin-top:2px;">كاش: ${(Number(r.cashAmount) || 0).toLocaleString('en-US')} • شيك: ${(Number(r.checkAmount) || 0).toLocaleString('en-US')}</div>`
          : '')
      + (window.checksManager ? `<div style="margin-top:4px;display:flex;gap:3px;flex-wrap:wrap;">${window.checksManager.getReceiptCheckBadgeHtml(r)}</div>` : '');

    return `
      <tr style="${isPayment ? 'background:#fff8f8;' : ''}">
        <td data-label="رقم السند">
          <strong style="font-family: monospace; font-size: 0.95rem;">#${r.voucherNumber || r.receiptNumber || r.id}</strong>
          <div style="margin-top: 3px;">${typeBadge}</div>
        </td>
        <td data-label="التاريخ" style="font-size: 0.85rem;">
          <div>${dateStr}</div>
        </td>
        <td data-label="الزبون">
          <div>${partyCodeBadge}<strong>${escapeHtml(partyName)}</strong></div>
          ${r.customerPhone ? `<div style="font-size: 0.75rem; color: var(--text-muted); direction: ltr; text-align: right;">${escapeHtml(r.customerPhone)}</div>` : ''}
          ${r.notes ? `<div style="font-size: 0.75rem; color: #64748b; margin-top: 2px;">${escapeHtml(r.notes)}</div>` : ''}
        </td>
        <td data-label="المبلغ" style="font-weight: 800; color: ${isPayment ? '#b91c1c' : 'var(--success-dark)'}; font-size: 1.05rem;">
          ${(parseFloat(r.amount) || 0).toLocaleString('en-US')} ${cur}
        </td>
        <td data-label="الدفع">${methodCellHtml}</td>
        <td data-label="الموظف" style="font-size: 0.88rem;">${escapeHtml(r.employeeName || 'الشامل لايت')}</td>
        <td data-label="إجراءات">
          <div style="display: flex; gap: 0.4rem;">
            <button class="btn btn-sm btn-primary" onclick="viewReceipt('${r.id}')" title="معاينة وطباعة">
              <span>🖨️</span>
            </button>
            <button class="btn btn-sm btn-danger" onclick="deleteReceipt('${r.id}')" title="حذف">
              <span>🗑️</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  // ★ تنقل صفحات السندات
  renderTablePagination('receiptsPagination', _rcpFiltered.length, _rcpPage, _rcpPageSize, 'goToReceiptsPage', 'سند');
  if (window.checksManager) window.checksManager.renderPendingChecksAlert();
}

function viewReceipt(id) {
  const receipt = state.receipts.find(r => r.id === id);
  if (!receipt) return;

  state.currentViewingReceipt = receipt;
  const container = document.getElementById('printableReceiptArea');
  if (!container) return;

  const cur = state.settings.currency || 'شيكل';
  const words = tafqeetArabic(receipt.amount, cur);
  const dateStr = formatAppDateTime(receipt.createdAt);

  const methodLabel = {
    cash: 'نقداً (Cash)',
    transfer: 'تحويل بنكي (Bank Transfer)',
    check: 'شيك مصرفي (Bank Cheque)',
    mixed: `مختلط: كاش (${(Number(receipt.cashAmount) || 0).toLocaleString('en-US')} ${cur}) + شيك (${(Number(receipt.checkAmount) || 0).toLocaleString('en-US')} ${cur})`
  }[receipt.paymentMethod] || 'نقداً';

  const isPaymentVch = receipt.voucherType === 'payment' || receipt.typeCode === 'P';
  const isCheckVch = Boolean(receipt.isCheckVoucher || receipt.paymentMethod === 'check' || receipt.paymentMethod === 'mixed' || Number(receipt.checkAmount) > 0);
  const hasChecksInSys = Array.isArray(receipt.checks) && receipt.checks.length > 0;
  const isEndorsedVch = Boolean(receipt.isEndorsedCheck || receipt.checkStatus === 'endorsed' || (isCheckVch && !hasChecksInSys));

  const checksSectionHtml = window.checksManager
    ? window.checksManager.getPrintableReceiptChecksHtml(receipt)
    : (isEndorsedVch
        ? `<div class="receipt-endorsed-check-box" style="margin-top:0.9rem;padding:0.85rem 1rem;background:#f5f3ff;border:1.5px solid #a78bfa;border-radius:10px;color:#4c1d95;">
            <div style="font-size:0.9rem;font-weight:800;color:#5b21b6;margin-bottom:0.2rem;">🔁 شيك مجيّر / محوّل إلى مورد أو زبون</div>
            <div style="font-size:0.8rem;color:#6d28d9;line-height:1.5;">
              لا يتوفر هذا الشيك حالياً في النظام، ولذلك يُعتبر تلقائياً <strong>شيكاً مجيّراً ومحوّلاً</strong> إلى مورد أو زبون.
              ${receipt.endorsedTo ? `<br>الجهة المحوّل إليها: <strong>${escapeHtml(receipt.endorsedTo)}</strong>` : ''}
            </div>
          </div>`
        : '');

  container.innerHTML = `
    <div class="receipt-header-row">
      <div style="display: flex; align-items: center; gap: 1rem;">
        <img src="${escapeHtml(state.settings.companyLogo || '/images/company-logo.png?v=2')}" alt="معرض أبو رامز" style="width:56px;height:56px;border-radius:12px;background:#000;object-fit:contain;display:block;">
        <div>
          <h2 style="font-size: 1.35rem; font-weight: 800; margin: 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h2>
          <div style="font-size: 0.85rem; color: #64748b; margin-top: 0.2rem;">
            ${escapeHtml(state.settings.companyAddress || 'المركز التجاري الرئيسي')} | هاتف: ${escapeHtml(state.settings.companyPhone || '')}
          </div>
        </div>
      </div>

      <div style="text-align: left;">
        <div class="receipt-badge-title" style="${isPaymentVch ? 'background:#fef2f2;color:#b91c1c;border-color:#fecaca;' : ''}">${isPaymentVch ? 'سند صرف مالي' : 'سند قبض مالي'}</div>
        <div style="margin-top: 0.4rem; font-weight: 800; font-family: monospace; font-size: 1.1rem; color: #1e293b;">
          رقم: ${isPaymentVch ? 'PAY' : 'RCP'}-${receipt.voucherNumber || receipt.receiptNumber}
        </div>
        <div style="font-size: 0.8rem; color: #64748b;">${dateStr}</div>
      </div>
    </div>

    <div style="display: flex; justify-content: flex-end; margin-bottom: 1rem;">
      <div class="receipt-amount-display">
        المبلغ: ${(receipt.amount || 0).toLocaleString('en-US')} ${cur}
      </div>
    </div>

    <div class="receipt-details-box">
      <div class="receipt-line">
        <span class="line-title">استلمنا من السيد/ة:</span>
        <span class="line-content">${escapeHtml(receipt.customerName)}</span>
        ${receipt.customerPhone ? `<span style="font-size: 0.88rem; color: #64748b;">(هاتف: ${receipt.customerPhone})</span>` : ''}
      </div>

      <div class="receipt-line">
        <span class="line-title">مبلغ وقدره بالأحرف:</span>
        <span class="line-content" style="color: #047857;">${words || `${receipt.amount} ${cur}`}</span>
      </div>

      <div class="receipt-line">
        <span class="line-title">طريقة الدفع:</span>
        <span class="line-content">${methodLabel}</span>
      </div>

      ${receipt.description ? `
      <div class="receipt-line">
        <span class="line-title">وذلك لقاء (البيان):</span>
        <span class="line-content">${escapeHtml(receipt.description)}</span>
      </div>` : ''}

      ${receipt.notes ? `
      <div class="receipt-line">
        <span class="line-title">ملاحظات:</span>
        <span class="line-content" style="font-weight: 500; font-size: 0.95rem; color: #475569;">${escapeHtml(receipt.notes)}</span>
      </div>` : ''}
    </div>

    ${checksSectionHtml}

    <div class="receipt-signatures-row">
      <div class="receipt-sig-box">
        <div style="font-size: 0.85rem; color: #64748b;">منظم السند (الموظف)</div>
        <div class="receipt-sig-line">${escapeHtml(receipt.employeeName || 'الموظف المسؤول')}</div>
      </div>

      <div class="receipt-sig-box" style="display: flex; flex-direction: column; align-items: center; justify-content: center;">
        <div style="width: 80px; height: 80px; border: 2px dashed #94a3b8; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 0.72rem; color: #64748b; text-align: center; line-height: 1.2;">
          خاتم الشركة<br>المعتمد
        </div>
      </div>

      <div class="receipt-sig-box">
        <div style="font-size: 0.85rem; color: #64748b;">المستلم / الدافع</div>
        <div class="receipt-sig-line">${escapeHtml(receipt.customerName)}</div>
      </div>
    </div>

    <div style="margin-top: 1.5rem; text-align: center; font-size: 0.8rem; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 0.75rem;">
      ${escapeHtml(state.settings.invoiceFooterText || 'شكراً لتعاملكم معنا')}
    </div>
  `;

  const modal = document.getElementById('receiptViewModal');
  if (modal) modal.classList.add('active');
}

function closeReceiptModal() {
  const modal = document.getElementById('receiptViewModal');
  if (modal) modal.classList.remove('active');
}

function printReceiptVoucher() {
  printSinglePage('printableReceiptArea');
}

async function deleteReceipt(id) {
  if (!confirm('هل أنت متأكد من حذف سند القبض هذا نهائياً من السجل؟')) return;

  try {
    const res = await fetch(`/api/receipts/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('تم حذف سند القبض بنجاح', 'success');
      state.receipts = state.receipts.filter(r => r.id !== id);
      renderReceiptsTable();
    } else {
      showToast(data.error || 'فشل حذف السند', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لحذف السند', 'error');
  }
}

// =============================================================
// نظام الجرد والمخزون الفعلي (Inventory Audit System)
// =============================================================
function formatRelativeDate(isoStr) {
  if (!isoStr) return 'لم يُعدل بعد (الكمية الأولية)';

  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return 'غير معروف';

  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);

  const day = d.getDate();
  const month = d.getMonth() + 1;
  const year = d.getFullYear();

  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, '0');
  const period = hours >= 12 ? 'مسائاً' : 'صباحاً';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const timeStr = `الساعة ${hours}:${minutes} ${period}`;

  const isToday = d.toDateString() === now.toDateString();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  if (diffMin < 2) return 'الآن';
  if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
  if (isToday) return `اليوم ${timeStr}`;
  if (isYesterday) return `أمس ${timeStr}`;

  return `${day}-${month}-${year} ${timeStr}`;
}

function handleInventorySearch(val) {
  state.inventorySearch = (val || '').trim().toLowerCase();
  state.inventoryCurrentPage = 1;
  renderInventoryList();
}

function handleInventoryCategoryFilter(val) {
  state.inventoryCategory = val || 'all';
  state.inventoryCurrentPage = 1;
  renderInventoryList();
}

function setInventoryQuickFilter(type, btn) {
  state.inventoryQuickFilter = type;
  state.inventoryCurrentPage = 1;

  document.querySelectorAll('.category-chips .chip').forEach(b => {
    if (b.id && b.id.startsWith('invFilterBtn')) {
      b.classList.remove('active');
    }
  });
  if (btn) btn.classList.add('active');

  renderInventoryList();
}

function handleInventorySortChange(val) {
  state.inventorySort = val || 'code_asc';
  state.inventoryCurrentPage = 1;
  renderInventoryList();
}

function renderInventoryList() {
  const container = document.getElementById('inventoryItemsContainer');
  if (!container) return;

  const cur = state.settings.currency || 'شيكل';

  // حساب الإحصائيات العامة
  const totalProducts = state.products.length;
  const outOfStock = state.products.filter(p => (state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)) === 0).length;
  const lowStock = state.products.filter(p => {
    const s = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    return s > 0 && s <= 3;
  }).length;
  const modifiedCount = state.inventoryPendingUpdates.size;

  // تحديث شارات الـ Toolbar
  const totalEl = document.getElementById('invTotalProductsBadge');
  const outEl = document.getElementById('invOutOfStockBadge');
  const lowEl = document.getElementById('invLowStockBadge');
  const modPill = document.getElementById('invPillModified');
  const modBadge = document.getElementById('invModifiedCountBadge');
  const navModBadge = document.getElementById('inventoryModifiedBadge');

  if (totalEl) totalEl.textContent = `${totalProducts.toLocaleString('en-US')} صنف`;
  if (outEl) outEl.textContent = `${outOfStock} صنف نافد`;
  if (lowEl) lowEl.textContent = `${lowStock} كمية منخفضة (≤3)`;

  if (modifiedCount > 0) {
    if (modPill) modPill.style.display = 'inline-flex';
    if (modBadge) modBadge.textContent = `تم تعديل ${modifiedCount} صنف`;
    if (navModBadge) {
      navModBadge.style.display = 'inline-block';
      navModBadge.textContent = modifiedCount;
    }
  } else {
    if (modPill) modPill.style.display = 'none';
    if (navModBadge) navModBadge.style.display = 'none';
  }

  // تحديث الشريط العائم لحفظ الجرد
  updateInventoryFloatingBar(modifiedCount);

  // تحديث شريط ملخص رأس مال وجرد الماركة المختارة
  const brandBanner = document.getElementById('invBrandSummaryBanner');
  if (brandBanner) {
    if (state.inventoryBrand && state.inventoryBrand !== 'all') {
      const brandProducts = state.products.filter(p => (p.brand || 'أخرى') === state.inventoryBrand);
      let bUnits = 0;
      let bCapital = 0;
      let bZero = 0;

      brandProducts.forEach(p => {
        const s = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
        bUnits += s;
        bCapital += s * (parseFloat(p.costPrice) || 0);
        if (s === 0) bZero++;
      });

      const sample = brandProducts[0];
      const displayTitle = sample && sample.brandAr && sample.brandAr !== sample.brand 
        ? `${sample.brand} (${sample.brandAr})` 
        : state.inventoryBrand;

      brandBanner.style.display = 'flex';
      brandBanner.innerHTML = `
        <div class="brand-summary-title">
          <span style="font-size: 1.5rem;">🏢</span>
          <div>
            <div>تقرير جرد ورأس مال: <strong style="color: #fef08a;">${escapeHtml(displayTitle)}</strong></div>
            <div style="font-size: 0.8rem; font-weight: 500; opacity: 0.85;">متابعة تفصيلية وفورية للكميات والتكلفة</div>
          </div>
        </div>
        <div class="brand-summary-stats">
          <div class="brand-summary-stat-item">
            <span class="brand-summary-stat-label">عدد الأصناف</span>
            <span class="brand-summary-stat-val">${brandProducts.length} صنف</span>
          </div>
          <div class="brand-summary-stat-item">
            <span class="brand-summary-stat-label">إجمالي القطع المتوفرة</span>
            <span class="brand-summary-stat-val">${bUnits.toLocaleString('en-US')} قطعة</span>
          </div>
          <div class="brand-summary-stat-item">
            <span class="brand-summary-stat-label">رأس المال المستثمر في الماركة</span>
            <span class="brand-summary-stat-val capital">${bCapital.toLocaleString('en-US')} ${cur}</span>
          </div>
          <div class="brand-summary-stat-item">
            <span class="brand-summary-stat-label">أصناف نافدة (0)</span>
            <span class="brand-summary-stat-val" style="color: ${bZero > 0 ? '#f87171' : '#a7f3d0'};">${bZero}</span>
          </div>
        </div>
      `;
    } else {
      brandBanner.style.display = 'none';
    }
  }

  // تصفية المنتجات بالجرد
  let filtered = state.products.filter(p => {
    // 1. فلتر الماركة بالجرد أولاً وبشكل حازم
    if (state.inventoryBrand && state.inventoryBrand !== 'all') {
      const pBrand = p.brand || 'أخرى';
      if (pBrand !== state.inventoryBrand) return false;
    }

    // 2. فلتر القسم الرئيسي
    if (state.inventoryCategory !== 'all') {
      const pMain = p.mainCategory || 'أخرى';
      if (pMain !== state.inventoryCategory) return false;
    }

    // 3. الفلتر السريع (معدلة، نفدت، قليلة)
    const currentStock = state.inventoryPendingUpdates.has(p.id)
      ? state.inventoryPendingUpdates.get(p.id)
      : (p.stock || 0);

    if (state.inventoryQuickFilter === 'modified') {
      if (!state.inventoryPendingUpdates.has(p.id)) return false;
    } else if (state.inventoryQuickFilter === 'zero') {
      if (currentStock > 0) return false;
    } else if (state.inventoryQuickFilter === 'low') {
      if (currentStock === 0 || currentStock > 3) return false;
    }

    // 4. فلتر البحث النصي بالجرد (محصور داخل الماركة مع تطبيع كامل للغة العربية والمرادفات)
    if (state.inventorySearch) {
      const qNorm = normalizeArabic(state.inventorySearch);
      const searchWords = qNorm.split(/\s+/).filter(w => w.length > 0);
      if (searchWords.length > 0) {
        const pNameNorm = normalizeArabic(p.name);
        const pCodeNorm = normalizeArabic(p.code);
        const pCatNorm = normalizeArabic(p.category);
        const pMainNorm = normalizeArabic(p.mainCategory);
        const pBrandNorm = normalizeArabic(p.brand);
        const pBrandArNorm = normalizeArabic(p.brandAr);

        const allWordsMatch = searchWords.every(word => {
          return matchArabicTerm(pNameNorm, word) ||
                 matchArabicTerm(pCodeNorm, word) ||
                 matchArabicTerm(pCatNorm, word) ||
                 matchArabicTerm(pMainNorm, word) ||
                 matchArabicTerm(pBrandNorm, word) ||
                 matchArabicTerm(pBrandArNorm, word);
        });

        if (!allWordsMatch) return false;
      }
    }

    return true;
  });

  // فرز وترتيب أصناف الجرد حسب اختيار المستخدم (الافتراضي: رقم الصنف تصاعدياً)
  const sortMode = state.inventorySort || 'code_asc';
  filtered.sort((a, b) => {
    const stockA = state.inventoryPendingUpdates.has(a.id)
      ? state.inventoryPendingUpdates.get(a.id)
      : Math.max(0, parseInt(a.stock) || 0);
    const stockB = state.inventoryPendingUpdates.has(b.id)
      ? state.inventoryPendingUpdates.get(b.id)
      : Math.max(0, parseInt(b.stock) || 0);

    if (sortMode === 'code_asc') {
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'code_desc') {
      return String(b.code || '').localeCompare(String(a.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'qty_desc') {
      if (stockB !== stockA) return stockB - stockA;
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'qty_asc') {
      if (stockA !== stockB) return stockA - stockB;
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'name_asc') {
      return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
    }
    return 0;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="background: white; border-radius: var(--radius-lg); padding: 3rem; border: 1px dashed var(--border-color);">
        <div class="empty-state-icon">🔍</div>
        <h3>لا توجد أصناف مطابقة للبحث أو الماركة أو الفلتر المحدد</h3>
        <p>جرب تغيير الماركة أو اختيار تصنيف آخر</p>
      </div>
    `;
    renderInventoryPagination(0, 1, state.inventoryPageSize);
    return;
  }

  // التقسيم لصفحات (Pagination) للحفاظ على سرعة فائقة مع 1300 صنف
  const pageSize = state.inventoryPageSize || 40;
  const totalPages = Math.ceil(filtered.length / pageSize);
  if (state.inventoryCurrentPage > totalPages) state.inventoryCurrentPage = 1;
  const startIndex = (state.inventoryCurrentPage - 1) * pageSize;
  const pageItems = filtered.slice(startIndex, startIndex + pageSize);

  let zeroDividerAdded = false;
  container.innerHTML = pageItems.map(p => {
    const isModified = state.inventoryPendingUpdates.has(p.id);
    const originalStock = p.stock || 0;
    const currentStock = isModified ? state.inventoryPendingUpdates.get(p.id) : originalStock;
    const delta = currentStock - originalStock;

    let zeroDividerHtml = '';
    if (currentStock === 0 && !zeroDividerAdded) {
      zeroDividerAdded = true;
      zeroDividerHtml = `
        <div class="zero-stock-divider" style="grid-column: 1 / -1; margin: 1rem 0;">
          <div class="zero-title">
            <span>⚠️</span>
            <span>الأصناف التالية نفدت وكميتها = صفر (مفصولة بالأسفل)</span>
          </div>
          <span class="zero-badge">غير متوفر بالمستودع</span>
        </div>
      `;
    }

    // صياغة جملة التعديل المطلوبة بدقة:
    // مثلاً: "الكمية 3 | آخر تعديل قام به رامز أمس"
    let editorInfoHtml = '';
    if (isModified) {
      editorInfoHtml = `
        <div class="inv-meta-editor-row" style="color: #2563eb; font-weight: 700;">
          <span>⚡ تعديل حالي معلق:</span>
          <span>كان (${originalStock}) وأصبح (${currentStock})</span>
        </div>
      `;
    } else if (p.lastStockEditor) {
      editorInfoHtml = `
        <div class="inv-meta-editor-row">
          <span>👤 آخر تعديل قام به:</span>
          <strong>${escapeHtml(p.lastStockEditor)}</strong>
          <span>•</span>
          <span>${formatRelativeDate(p.lastStockUpdate)}</span>
        </div>
      `;
    } else {
      editorInfoHtml = `
        <div class="inv-meta-editor-row" style="color: #94a3b8;">
          <span>👤 آخر تعديل:</span>
          <em>لم يتم تعديله بعد (الكمية الافتراضية)</em>
        </div>
      `;
    }

    return (zeroDividerHtml || '') + `
      <div class="inventory-item-card ${isModified ? 'is-modified' : ''} ${currentStock === 0 ? 'is-zero-stock' : ''}" id="invCard-${p.id}">
        <!-- معلومات المنتج -->
        <div class="inv-prod-info">
          <div class="inv-prod-badges">
            <span class="inv-prod-code">🏷️ ${escapeHtml(p.code || 'PRD')}</span>
            <span class="inv-prod-category">${escapeHtml(p.mainCategory || 'عام')} ${p.category && p.category !== p.mainCategory ? `> ${escapeHtml(p.category)}` : ''}</span>
            <span class="inv-prod-brand">🏢 ${escapeHtml(p.brand || 'عام')}</span>
            ${isModified ? `<span class="inv-delta-badge ${delta >= 0 ? 'pos' : 'neg'}">${delta > 0 ? '+' + delta : delta}</span>` : ''}
            <!-- زر باركود الصنف في الجرد -->
            <button type="button" class="inv-barcode-tag-btn ${p.barcode ? 'has-barcode' : 'no-barcode'}" onclick="openAssignBarcodeModal('${p.id}')" title="${p.barcode ? 'تعديل أو فحص الباركود' : 'إضافة وربط باركود لهذا الصنف'}">
              <span class="bc-icon">🏷️</span>
              <span class="bc-code">${p.barcode ? escapeHtml(p.barcode) : '+ ربط باركود'}</span>
            </button>
          </div>
          <div class="inv-prod-name">${escapeHtml(p.name)}</div>
          <div class="inv-prod-prices">
            <span>سعر البيع: <strong>${(p.sellPrice || 0).toLocaleString('en-US')} ${cur}</strong></span>
            <span class="inv-cost-field" onclick="toggleCostPrice(event, '${p.id}')" style="cursor: pointer; user-select: none;" title="انقر لإظهار أو إخفاء سعر رأس المال لهذا الصنف">
              <span style="color: #6b21a8; font-weight: 700;">💰 رأس المال:</span>
              <span class="cost-hidden-hint" id="invCostHint_${p.id}" style="display: ${_allCatalogCapitalVisible ? 'none' : 'inline-block'};">🔒 اضغط للإظهار</span>
              <span class="cost-val" id="invCostVal_${p.id}" style="display: ${_allCatalogCapitalVisible ? 'inline-flex' : 'none'};">${(p.costPrice || 0).toLocaleString('en-US')} ${cur}</span>
            </span>
          </div>
          <!-- لا يوجد زر عرض للعميل هنا - المعاينة تتم عبر الضغط على صورة المنتج في الكتالوج -->
        </div>

        <!-- عداد التحكم بالكمية -->
        <div>
          <div class="inv-stepper-box">
            <button class="inv-step-btn minus" onclick="stepInventoryStock('${p.id}', -1)" title="إنقاص الكمية (-1)">−</button>
            <input type="number" class="inv-qty-input" min="0" value="${currentStock}" onchange="setInventoryStockDirect('${p.id}', this.value)" title="اكتب الكمية مباشرة">
            <button class="inv-step-btn plus" onclick="stepInventoryStock('${p.id}', 1)" title="زيادة الكمية (+1)">+</button>
          </div>
        </div>

        <!-- بيانات المخزون وتفاصيل التعديل الأخيرة -->
        <div class="inv-meta-col">
          <div class="inv-meta-stock-row">
            <span>الكمية: <strong style="font-size: 1.15rem; color: ${currentStock === 0 ? 'var(--danger)' : 'var(--text-main)'};">${currentStock}</strong> قطعة</span>
            ${currentStock === 0 ? '<span class="badge badge-danger">نفدت الكمية</span>' : currentStock <= 3 ? '<span class="badge badge-warning">كمية منخفضة</span>' : '<span class="badge badge-success">متوفر</span>'}
          </div>
          ${editorInfoHtml}
        </div>
      </div>
    `;
  }).join('');

  renderInventoryPagination(filtered.length, state.inventoryCurrentPage, pageSize);
}

function updateInventoryFloatingBar(modifiedCount) {
  const floatingBar = document.getElementById('inventoryFloatingBar');
  const subtitleEl = document.getElementById('inventoryModifiedCountText');
  const saveBtn = document.getElementById('btnSaveInventory');

  if (!floatingBar) return;

  if (modifiedCount > 0) {
    floatingBar.classList.add('has-changes');
    if (subtitleEl) subtitleEl.textContent = `تم تعديل كميات (${modifiedCount}) أصناف بانتظار الحفظ`;
    if (saveBtn) {
      saveBtn.innerHTML = `<span>💾</span><span>حفظ التعديلات في المخزن (${modifiedCount} صنف)</span>`;
      saveBtn.className = 'btn btn-success btn-floating-save';
    }
  } else {
    floatingBar.classList.remove('has-changes');
    if (subtitleEl) subtitleEl.textContent = 'لم يتم تعديل أي صنف في هذه الجلسة بعد';
    if (saveBtn) {
      saveBtn.innerHTML = `<span>💾</span><span>حفظ التعديلات في المخزن</span>`;
      saveBtn.className = 'btn btn-secondary btn-floating-save';
    }
  }
}

function stepInventoryStock(id, step) {
  const p = state.products.find(prod => prod.id === id);
  if (!p) return;

  const originalStock = p.stock || 0;
  const currentVal = state.inventoryPendingUpdates.has(id)
    ? state.inventoryPendingUpdates.get(id)
    : originalStock;

  const newVal = Math.max(0, currentVal + step);

  if (newVal === originalStock) {
    state.inventoryPendingUpdates.delete(id);
  } else {
    state.inventoryPendingUpdates.set(id, newVal);
  }

  renderInventoryList();
}

function setInventoryStockDirect(id, val) {
  const p = state.products.find(prod => prod.id === id);
  if (!p) return;

  const originalStock = p.stock || 0;
  let parsed = parseInt(val);
  if (isNaN(parsed) || parsed < 0) parsed = 0;

  if (parsed === originalStock) {
    state.inventoryPendingUpdates.delete(id);
  } else {
    state.inventoryPendingUpdates.set(id, parsed);
  }

  renderInventoryList();
}

function syncAuditEmployeeName(val) {
  const clean = val || '';
  const topInput = document.getElementById('invAuditEmployeeName');
  const floatingInput = document.getElementById('floatingInvAuditEmployeeName');
  const modalInput = document.getElementById('modalAuditEmployeeName');
  if (topInput && topInput.value !== clean) topInput.value = clean;
  if (floatingInput && floatingInput.value !== clean) floatingInput.value = clean;
  if (modalInput && modalInput.value !== clean) modalInput.value = clean;
  if (clean.trim()) {
    localStorage.setItem('last_employee_name', clean.trim());
  }
}

function openAuditorModal() {
  const modal = document.getElementById('inventoryAuditorModal');
  const modalInput = document.getElementById('modalAuditEmployeeName');
  const saved = localStorage.getItem('last_employee_name') || '';
  if (modalInput) modalInput.value = saved;
  if (modal) modal.classList.add('active');
  setTimeout(() => {
    if (modalInput) modalInput.focus();
  }, 100);
}

function closeAuditorModal() {
  const modal = document.getElementById('inventoryAuditorModal');
  if (modal) modal.classList.remove('active');
}

async function handleAuditorModalSubmit(event) {
  if (event) event.preventDefault();
  const modalInput = document.getElementById('modalAuditEmployeeName');
  const name = modalInput ? modalInput.value.trim() : '';
  if (!name) {
    showToast('يرجى كتابة اسمك لحفظ الجرد', 'error');
    return;
  }
  syncAuditEmployeeName(name);
  closeAuditorModal();
  await executeSaveInventory(name);
}

function resetInventoryChanges() {
  if (state.inventoryPendingUpdates.size === 0) {
    showToast('لا توجد تعديلات معلقة للتراجع عنها', 'info');
    return;
  }
  showConfirmDialog({
    title: 'تجاهل تعديلات الجرد',
    message: `هل أنت متأكد من إلغاء وتجاهل التعديلات على ${state.inventoryPendingUpdates.size} أصناف وإعادة الكميات السابقة؟`,
    icon: '↩️',
    confirmText: 'نعم، إلغاء التعديلات',
    cancelText: 'تراجع',
    isDanger: true,
    onConfirm: () => {
      state.inventoryPendingUpdates.clear();
      renderInventoryList();
      showToast('تم التراجع عن التعديلات وإعادة الكميات الأصلية', 'info');
    }
  });
}

async function saveInventoryBulkChanges() {
  if (state.inventoryPendingUpdates.size === 0) {
    showToast('لم يتم تعديل أي كميات لحفظها. قم بزيادة أو إنقاص كمية أي صنف أولاً.', 'warning');
    return;
  }

  const auditEmpInput = document.getElementById('invAuditEmployeeName');
  const floatingEmpInput = document.getElementById('floatingInvAuditEmployeeName');
  let editorName = (auditEmpInput?.value || floatingEmpInput?.value || localStorage.getItem('last_employee_name') || '').trim();

  if (!editorName) {
    openAuditorModal();
    return;
  }

  await executeSaveInventory(editorName);
}

async function executeSaveInventory(editorName) {
  localStorage.setItem('last_employee_name', editorName);
  syncAuditEmployeeName(editorName);

  const saveBtn = document.getElementById('btnToolbarSaveInventory');
  const floatingSaveBtn = document.getElementById('btnFloatingPillSave');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span>⏳</span><span>جاري حفظ الجرد...</span>';
  }
  if (floatingSaveBtn) {
    floatingSaveBtn.disabled = true;
    floatingSaveBtn.innerHTML = '<span>⏳</span><span>جاري الحفظ...</span>';
  }

  const updates = Array.from(state.inventoryPendingUpdates.entries()).map(([id, stock]) => ({
    id,
    stock
  }));

  try {
    const res = await fetch('/api/inventory/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates, editorName })
    });

    const data = await res.json();
    if (data.success) {
      showToast(`🎉 تم حفظ جرد ${updates.length} أصناف بنجاح وتوثيق التعديل باسم (${editorName})`, 'success');

      const now = new Date().toISOString();
      updates.forEach(({ id, stock }) => {
        const prod = state.products.find(p => p.id === id);
        if (prod) {
          prod.stock = stock;
          prod.lastStockUpdate = now;
          prod.lastStockEditor = editorName;
        }
      });

      // إرسال كشف PDF للأصناف المعدلة في الجرد لتيليجرام تلقائياً
      if (data.modifiedDetails && data.modifiedDetails.length > 0) {
        showToast('✈️ جاري إرسال محضر أصناف الجرد كملف PDF إلى تيليجرام...', 'info');
        try {
          await sendInventoryAuditPdfToTelegram(data.modifiedDetails, editorName);
        } catch (pdfErr) {
          console.warn('Auto send inventory audit PDF to Telegram error:', pdfErr);
        }
      }

      state.inventoryPendingUpdates.clear();
      renderInventoryList();
      renderCatalog();
      updateInvoiceDropdown();
    } else {
      showToast(data.error || 'حدث خطأ أثناء حفظ الجرد', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لحفظ الجرد', 'error');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<span>💾</span><span id="btnToolbarSaveText">حفظ تعديلات الجرد</span><span class="badge" id="btnToolbarSaveBadge" style="display:none; background: #fff; color: #047857; margin-right: 0.35rem;">0</span>';
    }
    if (floatingSaveBtn) {
      floatingSaveBtn.disabled = false;
      floatingSaveBtn.innerHTML = '<span>💾</span><span>حفظ التعديلات</span>';
    }
    updateInventoryFloatingBar(state.inventoryPendingUpdates.size);
  }
}

function renderInventoryPagination(totalItems, currentPage, pageSize) {
  const container = document.getElementById('inventoryPagination');
  if (!container) return;

  const totalPages = Math.ceil(totalItems / pageSize);
  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  let html = `<div style="display: flex; gap: 0.4rem; justify-content: center; align-items: center; flex-wrap: wrap;">`;

  if (currentPage > 1) {
    html += `<button class="btn btn-sm btn-secondary" onclick="goToInventoryPage(${currentPage - 1})">◀ السابق</button>`;
  }

  const maxVisiblePages = 5;
  let startPage = Math.max(1, currentPage - Math.floor(maxVisiblePages / 2));
  let endPage = Math.min(totalPages, startPage + maxVisiblePages - 1);

  if (endPage - startPage + 1 < maxVisiblePages) {
    startPage = Math.max(1, endPage - maxVisiblePages + 1);
  }

  if (startPage > 1) {
    html += `<button class="btn btn-sm btn-secondary" onclick="goToInventoryPage(1)">1</button>`;
    if (startPage > 2) html += `<span>...</span>`;
  }

  for (let i = startPage; i <= endPage; i++) {
    const isActive = i === currentPage;
    html += `<button class="btn btn-sm ${isActive ? 'btn-primary' : 'btn-secondary'}" onclick="goToInventoryPage(${i})">${i}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span>...</span>`;
    html += `<button class="btn btn-sm btn-secondary" onclick="goToInventoryPage(${totalPages})">${totalPages}</button>`;
  }

  if (currentPage < totalPages) {
    html += `<button class="btn btn-sm btn-secondary" onclick="goToInventoryPage(${currentPage + 1})">التالي ▶</button>`;
  }

  html += `<span style="font-size: 0.85rem; color: var(--text-muted); margin-right: 0.5rem;">صفحة ${currentPage} من ${totalPages} (${totalItems} صنف)</span>`;
  html += `</div>`;

  container.innerHTML = html;
}

function goToInventoryPage(page) {
  state.inventoryCurrentPage = page;
  renderInventoryList();
  // التمرير بلطف لأعلى قائمة الجرد
  const toolbar = document.querySelector('.inventory-toolbar');
  if (toolbar) toolbar.scrollIntoView({ behavior: 'smooth' });
}



// ============================================================
// إعادة تعيين بيانات المبيعات والإحصائيات
// ============================================================
async function confirmResetSalesData() {
  const input = document.getElementById('resetConfirmInput');
  const resultBox = document.getElementById('resetSalesResult');
  const btn = document.getElementById('btnResetSales');

  const phrase = (input?.value || '').trim();
  if (phrase !== 'تأكيد الحذف') {
    if (input) {
      input.style.borderColor = '#dc2626';
      input.style.boxShadow = '0 0 0 3px rgba(220,38,38,0.25)';
      setTimeout(() => { input.style.borderColor = '#fca5a5'; input.style.boxShadow = ''; }, 1500);
    }
    showToast('⚠️ يجب كتابة عبارة تأكيد الحذف بالضبط للمتابعة', 'warning');
    return;
  }

  const confirmed = window.confirm('⚠️ تحذير نهائي!\n\nسيتم حذف جميع الفواتير وسندات القبض بشكل دائم ولا يمكن التراجع عنه.\n\nهل أنت متأكد تماماً؟');
  if (!confirmed) return;

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>جاري الحذف...</span>';
  }

  try {
    const response = await fetch('/api/reset-sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmPhrase: 'تأكيد الحذف' })
    });
    const data = await response.json();

    if (data.success) {
      state.invoices = [];
      state.receipts = [];

      renderInvoicesTable();
      loadDashboard();
      renderReceiptsTable();

      const cur = state.settings.currency || 'شيكل';
      [
        'kpiTotalSales', 'kpiTotalProfit', 'kpiInstallmentsRemaining',
        'kpiCashOnlyTotal', 'kpiReceivedVouchersTotal', 'kpiInstallmentsSalesTotal', 'kpiTotalPurchases',
        'dashCashSales', 'dashCashProfit', 'dashInstallmentsTotal', 'dashInstallmentsDown',
        'dashInstallmentsRemainingBox', 'dashInstallmentsProfit', 'dashReceivedVouchersTotal',
        'dashPaymentVouchersTotal', 'dashNetVouchersFlow', 'dashTotalCost', 'dashSuppliersTotalPurchases'
      ].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = '0 ' + cur; });
      const invEl = document.getElementById('kpiTotalInvoices'); if (invEl) invEl.textContent = '0';
      const marginEl = document.getElementById('dashProfitMargin'); if (marginEl) marginEl.textContent = '0%';

      if (resultBox) {
        resultBox.style.display = 'block';
        resultBox.style.background = '#d1fae5';
        resultBox.style.color = '#065f46';
        resultBox.style.border = '1px solid #6ee7b7';
        resultBox.innerHTML = '✅ تم بنجاح! تم حذف جميع الفواتير وسندات القبض. المنتجات والإعدادات سليمة.';
      }
      if (input) input.value = '';
      showToast('✅ تم إعادة تعيين جميع بيانات المبيعات بنجاح', 'success');
    } else {
      throw new Error(data.error || 'حدث خطأ غير متوقع');
    }
  } catch (err) {
    if (resultBox) {
      resultBox.style.display = 'block';
      resultBox.style.background = '#fee2e2';
      resultBox.style.color = '#991b1b';
      resultBox.style.border = '1px solid #fca5a5';
      resultBox.innerHTML = '❌ خطأ: ' + escapeHtml(err.message);
    }
    showToast('❌ فشل إعادة التعيين: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>🗑️</span><span>إعادة تعيين المبيعات والإحصائيات</span>';
    }
  }
}

// ============================================================
// إدارة نوع الفاتورة (مبيعات أم مشتريات وتوريد)
// ============================================================
function setInvoiceType(type) {
  state.invoiceType = type;
  const btnSales = document.getElementById('btnTypeSales');
  const btnPurchase = document.getElementById('btnTypePurchase');
  const partyIcon = document.getElementById('invPartyIcon');
  const partyTitle = document.getElementById('invPartyTitle');
  const partyBadge = document.getElementById('invPartyBadge');
  const custNameLabel = document.getElementById('invCustomerNameLabel');
  const custPhoneLabel = document.getElementById('invCustomerPhoneLabel');
  const custInput = document.getElementById('invCustomerName');
  const sumTitle = document.getElementById('sumCardTitle');
  const sumLabelQty = document.getElementById('sumLabelTotalQty');
  const sumLabelFinal = document.getElementById('sumLabelFinalAmount');
  const rowCost = document.getElementById('rowSumCost');
  const rowProfit = document.getElementById('rowSumProfit');
  const thTotal = document.getElementById('thTotalItem');
  const btnSubmitText = document.getElementById('btnSubmitInvoiceText');
  const btnSubmitHint = document.getElementById('btnSubmitInvoiceHint');
  const paySelector = document.querySelector('.payment-selector')?.parentElement;

  if (type === 'purchase') {
    if (btnSales) btnSales.classList.remove('active');
    if (btnPurchase) btnPurchase.classList.add('active');
    if (partyIcon) partyIcon.textContent = '📥';
    if (partyTitle) partyTitle.textContent = 'بيانات المورد وتوريد البضاعة';
    if (partyBadge) {
      partyBadge.textContent = 'فاتورة توريد بضاعة (تزيد المخزن تلقائياً)';
      partyBadge.className = 'badge badge-success';
    }
    if (custNameLabel) custNameLabel.textContent = 'اسم المورد / المصدر:';
    if (custPhoneLabel) custPhoneLabel.textContent = 'هاتف المورد:';
    if (custInput) custInput.placeholder = 'اسم شركة التوريد / التاجر أو المورد...';
    if (sumTitle) sumTitle.textContent = 'حساب قيمة المشتريات الواردة';
    if (sumLabelQty) sumLabelQty.textContent = 'إجمالي القطع الواردة للمخزن:';
    if (sumLabelFinal) sumLabelFinal.textContent = 'إجمالي قيمة المشتريات (المضافة للمخزن):';
    if (rowCost) rowCost.style.display = 'none';
    if (rowProfit) rowProfit.style.display = 'none';
    if (thTotal) thTotal.textContent = 'إجمالي الشراء (التكلفة)';
    if (btnSubmitText) btnSubmitText.textContent = 'إنشاء فاتورة مشتريات وتوريد البضاعة للمخزن';
    if (btnSubmitHint) btnSubmitHint.textContent = '✈️ سيتم زيادة كميات المخزون فوراً بالبضاعة المشتراة وإرسال إشعار التوريد لتيليجرام.';
    if (paySelector) paySelector.style.display = 'none';
    const quickSec = document.getElementById('quickNewProductSection');
    if (quickSec) quickSec.style.display = 'block';
    const qnpTitle = document.getElementById('quickNewProductTitle');
    if (qnpTitle) qnpTitle.textContent = '📥 إدخال صنف وماركة جديدة لفاتورة المشتريات والمخزن';
  } else {
    if (btnPurchase) btnPurchase.classList.remove('active');
    if (btnSales) btnSales.classList.add('active');
    if (partyIcon) partyIcon.textContent = '👤';
    if (partyTitle) partyTitle.textContent = 'بيانات الفاتورة والزبون';
    if (partyBadge) {
      partyBadge.textContent = 'بدون تسجيل دخول - اكتب اسمك فقط';
      partyBadge.className = 'badge badge-primary';
    }
    if (custNameLabel) custNameLabel.textContent = 'اسم الزبون:';
    if (custPhoneLabel) custPhoneLabel.textContent = 'رقم هاتف الزبون:';
    if (custInput) custInput.placeholder = 'اسم المشتري / الزبون...';
    if (sumTitle) sumTitle.textContent = 'الحساب المالي والأرباح';
    if (sumLabelQty) sumLabelQty.textContent = 'إجمالي عدد القطع:';
    if (sumLabelFinal) sumLabelFinal.textContent = 'المبلغ النهائي للفاتورة:';
    if (rowCost) rowCost.style.display = 'flex';
    if (rowProfit) rowProfit.style.display = 'flex';
    if (thTotal) thTotal.textContent = 'إجمالي البيع';
    if (btnSubmitText) btnSubmitText.textContent = 'إنشاء الفاتورة وإرسال لتيليجرام';
    if (btnSubmitHint) btnSubmitHint.textContent = '✈️ سيتم إرسال كافة تفاصيل الفاتورة، المنتجات، الموظف، وتفاصيل الحساب إلى حساب تيليجرام فوراً.';
    if (paySelector) paySelector.style.display = 'block';
    const quickSec = document.getElementById('quickNewProductSection');
    if (quickSec) quickSec.style.display = 'none';
    const qnpTitle = document.getElementById('quickNewProductTitle');
    if (qnpTitle) qnpTitle.textContent = '⚡ إدخال صنف وماركة جديدة مباشرة للفاتورة والمخزن معاً';
  }

  updateCartUI();
  // إظهار/إخفاء حقل الكفالة وزر العرض فقط
  if (typeof updateInvoiceFormWarrantyUI === 'function') updateInvoiceFormWarrantyUI();
}

function openAddProductModalForInvoice() {
  state.isAddingProductForInvoice = true;
  openAddProductModal();
  document.getElementById('productModalTitle').textContent = state.invoiceType === 'purchase'
    ? '📥 إضافة صنف جديد للمخزن وإدراجه بفاتورة المشتريات'
    : '➕ إضافة صنف جديد وإدراجه بالفاتورة';
}

// ============================================================
// إدارة ديون وأرصدة الزبائن والموردين (Dedicated Customers & Suppliers System)
// ============================================================
let _loadCustomersPromise = null;
async function loadCustomers() {
  if (_loadCustomersPromise) return _loadCustomersPromise;
  _loadCustomersPromise = (async () => {
    try {
      const fetchOpts = { cache: 'no-store' };
      const canCust = !window.currentUser || _canLoadPerm(['customers.view', 'invoices.create', 'receipts.create', 'dashboard.view']);
      const canSupp = !window.currentUser || _canLoadPerm(['suppliers.view', 'customers.view']);
      const [resCust, resSupp] = await Promise.all([
        canCust ? fetch('/api/customers', fetchOpts) : Promise.resolve(null),
        canSupp ? fetch('/api/suppliers', fetchOpts) : Promise.resolve(null)
      ]);
      const custAuthDenied = resCust && (resCust.status === 401 || resCust.status === 403);
      const suppAuthDenied = resSupp && (resSupp.status === 401 || resSupp.status === 403);
      let dataCust = (resCust && resCust.ok) ? await resCust.json() : { customers: [] };
      let dataSupp = (resSupp && resSupp.ok) ? await resSupp.json() : { suppliers: [] };

      let rawCustomersArr = Array.isArray(dataCust.customers) ? dataCust.customers : [];
      let rawSuppliersArr = Array.isArray(dataSupp.suppliers) ? dataSupp.suppliers : [];

      // حماية ضد رجوع مصفوفة فارغة مؤقتة من الخادم السحابي عند التشغيل البارد (دون إعادة المحاولة عند المنع 401/403)
      if (!custAuthDenied && !suppAuthDenied && canCust && rawCustomersArr.length === 0 && rawSuppliersArr.length === 0) {
        try {
          const retryRes = await fetch('/api/customers?includeSuppliers=true&force=1', fetchOpts);
          if (retryRes.ok) {
            const retryData = await retryRes.json();
            const allAccounts = Array.isArray(retryData.customers) ? retryData.customers : [];
            if (allAccounts.length > 0) {
              rawCustomersArr = allAccounts.filter(a => !a.isSupplier && a.accountType !== 'supplier');
              rawSuppliersArr = allAccounts.filter(a => a.isSupplier || a.accountType === 'supplier');
            }
          }
        } catch (_) {}
      }

      const customersList = rawCustomersArr.map(c => {
        // shamelBalance: الرصيد النهائي من الشامل — لا يتأثر بالسندات/الفواتير المحلية
        // إن لم يكن موجوداً (سجلات قديمة قبل المزامنة) نستخدم balance كبديل مؤقت
        const displayBal = c.shamelBalance !== undefined ? parseFloat(c.shamelBalance) || 0 : parseFloat(c.balance) || 0;
        return {
          ...c,
          balance: displayBal,
          shamelBalance: displayBal,
          accountType: 'customer',
          isSupplier: false,
          systemNumber: c.systemNumber || c.shamelCode || ''
        };
      });

      const suppliersList = rawSuppliersArr.map(s => {
        // shamelBalance: الرصيد النهائي من الشامل — هذا هو ما يُعرَض في الجدول
        const displayBal = s.shamelBalance !== undefined ? parseFloat(s.shamelBalance) || 0 : parseFloat(s.balance) || 0;
        return {
          id: s.id,
          systemNumber: s.shamelCode || s.systemNumber || '',
          shamelCode: s.shamelCode,
          name: s.name,
          phone: s.phone || s.mobile || '',
          balance: displayBal,
          shamelBalance: displayBal,
          notes: s.notes || (displayBal !== 0 ? `مستحق دائن للمورد بذمة المعرض: ${displayBal.toLocaleString('en-US')} شيكل` : 'حساب خالص'),
          accountType: 'supplier',
          isSupplier: true,
          isStopped: Boolean(s.isStopped),
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          syncedAt: s.syncedAt
        };
      });

      state.rawCustomers = customersList;
      state.rawSuppliers = suppliersList;
      // دمج الزبائن والموردين معاً في سجل الحسابات الموحد
      state.customers = [...customersList, ...suppliersList];
      if (!custAuthDenied) state._customersLoaded = true;

      updateCustomerDebtsBadge();
      renderCustomerTab();
    } catch (err) {
      console.error('فشل جلب الزبائن والموردين:', err);
      if (typeof showToast === 'function') {
        showToast('تعذر جلب أرصدة الزبائن والموردين من الخادم، يرجى المحاولة مجدداً', 'warning');
      }
    } finally {
      ['custTabTotalDebts', 'custTabCreditTotal', 'custTabNetBalance', 'custTabTotalCount'].forEach(id => {
        document.getElementById(id)?.classList.remove('kpi-skeleton');
      });
      _loadCustomersPromise = null;
    }
  })();
  return _loadCustomersPromise;
}

function updateCustomerDebtsBadge() {
  // حساب كافة الحسابات التي عليها ذمم مدينة
  const indebtedCount = state.customers.filter(c => {
    const b = parseFloat(c.balance) || 0;
    return c.isSupplier ? (b < 0) : (b > 0);
  }).length;

  const badge = document.getElementById('customerDebtsBadgeNav');
  const mobCustBadge = document.getElementById('mobCustomerDebtsBadge');
  if (mobCustBadge) {
    mobCustBadge.style.display = indebtedCount > 0 ? 'inline-flex' : 'none';
    mobCustBadge.textContent = indebtedCount;
  }
  if (badge) {
    if (indebtedCount > 0) {
      badge.style.display = 'inline-block';
      badge.textContent = indebtedCount;
    } else {
      badge.style.display = 'none';
    }
  }
}

function setCustomerDebtFilter(filter, btn) {
  state.customerDebtFilter = filter;
  document.querySelectorAll('#tab-customers .category-chips .chip').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderCustomerTab();
}

let _custTabSearchDebTimer = null;
function handleCustomerTabSearch(val) {
  clearTimeout(_custTabSearchDebTimer);
  _custTabSearchDebTimer = setTimeout(function() {
    state.customerTabSearch = (val || '').trim().toLowerCase();
    state.customersCurrentPage = 1;
    const btnClear = document.getElementById('btnCustClearSearch');
    if (btnClear) btnClear.style.display = state.customerTabSearch ? 'block' : 'none';
    renderCustomerTab();
  }, 200);
}

function clearCustomerTabSearch() {
  const input = document.getElementById('custTabSearchInput');
  if (input) input.value = '';
  handleCustomerTabSearch('');
}

function getCustomerReceiptTimerData(c) {
  const bal = parseFloat(c.balance) || 0;
  const isSupp = Boolean(c.isSupplier);
  const hasDebt = isSupp ? (bal < 0) : (bal > 0);
  const isCredit = isSupp ? (bal > 0) : (bal < 0);
  const cur = state.settings ? (state.settings.currency || '₪') : '₪';

  // 1. فحص سندات القبض والصرف
  const custReceipts = (state.receipts || []).filter(r =>
    (c.id && r.customerId === c.id) ||
    (c.systemNumber && String(r.customerSystemNumber) === String(c.systemNumber)) ||
    (r.customerName && r.customerName.trim().toLowerCase() === c.name.trim().toLowerCase())
  );
  custReceipts.sort((a, b) => new Date(b.createdAt || b.date).getTime() - new Date(a.createdAt || a.date).getTime());
  const lastReceipt = custReceipts[0] || null;

  // 2. فحص الفواتير
  const custInvoices = (state.invoices || []).filter(inv =>
    (c.id && inv.customerId === c.id) ||
    (c.systemNumber && String(inv.customerSystemNumber) === String(c.systemNumber)) ||
    (inv.customerName && inv.customerName.trim().toLowerCase() === c.name.trim().toLowerCase())
  );
  custInvoices.sort((a, b) => new Date(b.createdAt || b.date).getTime() - new Date(a.createdAt || a.date).getTime());
  const lastInvoice = custInvoices[0] || null;

  // 3. تاريخ تعديل الرصيد عن الرصيد السابق داخل الموقع
  let balanceDiffDateStr = c.lastBalanceDiffDate || c.lastBalanceChangeDate || null;
  if (!balanceDiffDateStr && Array.isArray(c.balanceHistory) && c.balanceHistory.length > 0) {
    balanceDiffDateStr = c.balanceHistory[0].date;
  }

  // تحديد أحدث حركة أثرت على الرصيد لتعديل التاريخ بدقة
  let movementDate = null;
  let movementType = 'none';
  let movementLabel = '';
  let movementSubText = '';
  let latestMs = 0;

  // فحص تاريخ تعديل الرصيد عن السابق (المزامنة من الشامل أو التعديل المالي)
  if (balanceDiffDateStr) {
    const bMs = new Date(balanceDiffDateStr).getTime();
    if (!isNaN(bMs) && bMs > latestMs) {
      latestMs = bMs;
      movementDate = new Date(bMs);
      movementType = 'balance_diff';
      const diffVal = c.balanceDifference !== undefined ? c.balanceDifference : (
        Array.isArray(c.balanceHistory) && c.balanceHistory.length > 0 ? c.balanceHistory[0].difference : null
      );
      const prevBal = c.previousBalance !== undefined ? c.previousBalance : null;
      if (diffVal !== null && diffVal !== undefined) {
        movementLabel = diffVal > 0 ? '🔺 تعديل رصيد بالزيادة' : '🔻 تعديل رصيد بالنقصان';
        movementSubText = `الفرق: ${diffVal > 0 ? '+' : ''}${diffVal.toLocaleString('en-US')} ${cur}${prevBal !== null ? ` (السابق: ${prevBal.toLocaleString('en-US')})` : ''}`;
      } else {
        movementLabel = 'تعديل رصيد الحساب';
        movementSubText = `الرصيد: ${bal.toLocaleString('en-US')} ${cur}`;
      }
    }
  }

  // فحص آخر سند
  if (lastReceipt) {
    const rMs = new Date(lastReceipt.createdAt || lastReceipt.date).getTime();
    if (!isNaN(rMs) && rMs >= latestMs) {
      latestMs = rMs;
      movementDate = new Date(rMs);
      movementType = isSupp ? 'supplier_receipt' : 'customer_receipt';
      movementLabel = isSupp ? `سند صرف #${lastReceipt.receiptNumber || ''}` : `سند قبض #${lastReceipt.receiptNumber || ''}`;
      movementSubText = `مبلغ: ${(lastReceipt.amount || 0).toLocaleString('en-US')} ${cur}`;
    }
  }

  // فحص آخر فاتورة
  if (lastInvoice) {
    const iMs = new Date(lastInvoice.createdAt || lastInvoice.date).getTime();
    if (!isNaN(iMs) && iMs >= latestMs) {
      latestMs = iMs;
      movementDate = new Date(iMs);
      movementType = 'invoice';
      movementLabel = `فاتورة #${lastInvoice.invoiceNumber || ''}`;
      movementSubText = `إجمالي: ${(lastInvoice.total || 0).toLocaleString('en-US')} ${cur}`;
    }
  }

  // إذا لم تسجل حركة سابقة، نستخدم تاريخ تحديث أو مزامنة الرصيد داخل الموقع
  if (!movementDate) {
    const fallbackDateStr = c.updatedAt || c.syncedAt || c.createdAt;
    if (fallbackDateStr) {
      const fMs = new Date(fallbackDateStr).getTime();
      if (!isNaN(fMs)) {
        latestMs = fMs;
        movementDate = new Date(fMs);
        movementType = 'sync_update';
        movementLabel = hasDebt ? 'تاريخ تثبيت الرصيد' : (bal === 0 ? 'حساب مطابق وخالص' : 'رصيد دائن');
        movementSubText = `الرصيد: ${bal.toLocaleString('en-US')} ${cur}`;
      }
    }
  }

  let daysSince = 0;
  let dateFormatted = '--';
  let timeFormatted = '';

  if (movementDate) {
    daysSince = Math.max(0, Math.floor((Date.now() - movementDate.getTime()) / (1000 * 60 * 60 * 24)));
    dateFormatted = movementDate.toISOString().split('T')[0];
    try {
      timeFormatted = movementDate.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    } catch (_) {}
  }

  // حساب حالات التحذير والمهل (فقط إذا كان عليه دين فعلي)
  const isNear30 = hasDebt && (daysSince >= 25 && daysSince < 30);
  const isOver30 = hasDebt && (daysSince >= 30);
  const isUrgentRed = isNear30 || isOver30;

  return {
    lastReceipt,
    lastInvoice,
    movementDate,
    movementType,
    movementLabel,
    movementSubText,
    daysSince,
    dateFormatted,
    timeFormatted,
    hasDebt,
    isCredit,
    isNear30,
    isOver30,
    isUrgentRed
  };
}

function renderCustomerTab() {
  const tbody = document.getElementById('customersMainTableBody');
  const emptyMsg = document.getElementById('emptyCustomersMessage');
  const cur = state.settings.currency || 'شيكل';

  if (!tbody) return;

  // الحساب المالي الدقيق للأرصدة (زبائن وموردين)
  let totalDebit = 0;   // ديون عليهم لصالح المعرض
  let totalCredit = 0;  // أرصدة لهم والتزامات على المعرض (تشمل مستحقات الموردين)
  let countDebtors = 0;
  let countCreditors = 0;
  let countSettled = 0;
  let countCustomers = 0;
  let countSuppliers = 0;

  state.customers.forEach(c => {
    const b = parseFloat(c.balance) || 0;
    if (c.isSupplier) {
      countSuppliers++;
      if (b > 0) {
        // مستحق للمورد (له رصيد دائن على المعرض)
        totalCredit += b;
        countCreditors++;
      } else if (b < 0) {
        // رصيد على المورد لصالح المعرض
        totalDebit += Math.abs(b);
        countDebtors++;
      } else {
        countSettled++;
      }
    } else {
      countCustomers++;
      if (b > 0) {
        // دين على الزبون
        totalDebit += b;
        countDebtors++;
      } else if (b < 0) {
        // رصيد دائن للزبون
        totalCredit += Math.abs(b);
        countCreditors++;
      } else {
        countSettled++;
      }
    }
  });

  const netBalance = parseFloat((totalDebit - totalCredit).toFixed(2));
  const totalCount = state.customers.length;

  const elTotalDebts = document.getElementById('custTabTotalDebts');
  const elDebtorsSub = document.getElementById('custTabDebtorsSub');
  const elCreditTotal = document.getElementById('custTabCreditTotal');
  const elCreditorsSub = document.getElementById('custTabCreditorsSub');
  const elNetBalance = document.getElementById('custTabNetBalance');
  const elNetLabel = document.getElementById('custTabNetLabel');
  const elNetIcon = document.getElementById('custTabNetIcon');
  const elNetSub = document.getElementById('custTabNetSub');
  const elNetCard = document.getElementById('custTabNetCard');
  const elTotalCount = document.getElementById('custTabTotalCount');
  const elStatsSummary = document.getElementById('custTabStatsSummary');
  const elBadgeCount = document.getElementById('custTableCountBadge');

  if (elTotalDebts) { elTotalDebts.textContent = `${totalDebit.toLocaleString('en-US')} ${cur}`; elTotalDebts.classList.remove('kpi-skeleton'); }
  if (elDebtorsSub) elDebtorsSub.textContent = `${countDebtors} حساب مدين (عليهم مبالغ)`;

  if (elCreditTotal) { elCreditTotal.textContent = `${totalCredit.toLocaleString('en-US')} ${cur}`; elCreditTotal.classList.remove('kpi-skeleton'); }
  if (elCreditorsSub) elCreditorsSub.textContent = `${countCreditors} حساب دائن (لهم مستحقات وأرصدة)`;

  if (elNetBalance) {
    elNetBalance.textContent = `${Math.abs(netBalance).toLocaleString('en-US')} ${cur}`;
    elNetBalance.classList.remove('kpi-skeleton');
  }
  if (elNetLabel) {
    elNetLabel.textContent = netBalance > 0 ? 'صافي مطلوب لصالح المعرض (+)' : (netBalance < 0 ? 'صافي التزام دائن على المعرض (-)' : 'الرصيد الصافي متوازن');
  }
  if (elNetIcon) {
    elNetIcon.textContent = netBalance > 0 ? '📈' : (netBalance < 0 ? '📉' : '⚖️');
  }
  if (elNetSub) {
    if (netBalance > 0) {
      elNetSub.textContent = `فائض ذمم مدينة لصالح المعرض بمقدار +${netBalance.toLocaleString('en-US')} ${cur}`;
    } else if (netBalance < 0) {
      elNetSub.textContent = `مستحقات للزبائن والموردين على المعرض بمقدار -${Math.abs(netBalance).toLocaleString('en-US')} ${cur}`;
    } else {
      elNetSub.textContent = 'إجمالي ما عليهم مساوٍ تماماً لما لهم';
    }
  }
  if (elNetCard) {
    elNetCard.className = netBalance >= 0 ? 'card cust-kpi-card net-positive' : 'card cust-kpi-card net-negative';
  }

  if (elTotalCount) { elTotalCount.textContent = `${totalCount} حساب (${countCustomers} زبون، ${countSuppliers} مورد)`; elTotalCount.classList.remove('kpi-skeleton'); }
  if (elStatsSummary) elStatsSummary.textContent = `${countDebtors} مدين | ${countCreditors} دائن | ${countSettled} خالص`;

  // تطبيق الفلاتر بدقة
  let filtered = state.customers.filter(c => {
    const bal = parseFloat(c.balance) || 0;
    const isSupp = Boolean(c.isSupplier);
    const hasDebt = isSupp ? (bal < 0) : (bal > 0);
    const hasCredit = isSupp ? (bal > 0) : (bal < 0);
    const isSettled = (bal === 0);

    if (state.customerDebtFilter === 'customers_only' && isSupp) return false;
    if (state.customerDebtFilter === 'suppliers_only' && !isSupp) return false;
    if (state.customerDebtFilter === 'with_debt' && !hasDebt) return false;
    if (state.customerDebtFilter === 'with_credit' && !hasCredit) return false;
    if (state.customerDebtFilter === 'settled' && !isSettled) return false;

    if (state.customerTabSearch) {
      const q = state.customerTabSearch;
      const matchName = c.name && c.name.toLowerCase().includes(q);
      const matchSys = c.systemNumber && String(c.systemNumber).toLowerCase().includes(q);
      const matchPhone = c.phone && c.phone.includes(q);
      const matchNotes = c.notes && c.notes.toLowerCase().includes(q);
      const matchType = (isSupp && (q.includes('مورد') || q.includes('supplier'))) || (!isSupp && (q.includes('زبون') || q.includes('عميل')));
      return matchName || matchSys || matchPhone || matchNotes || matchType;
    }
    return true;
  });

  if (elBadgeCount) elBadgeCount.textContent = `${filtered.length} حساب`;

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    if (emptyMsg) emptyMsg.style.display = 'block';
    return;
  }

  if (emptyMsg) emptyMsg.style.display = 'none';

  // ★ فهرسة فائقة السرعة O(N+M) بدلاً من O(N×M) — تسريع من ~800ms إلى <15ms
  const _now_cust = Date.now();
  if (!window._latestReceiptMap || window._latestReceiptMapVersion !== (state.receipts || []).length) {
    window._latestReceiptMap = new Map();
    for (let _ri = 0; _ri < (state.receipts || []).length; _ri++) {
      const _r = state.receipts[_ri];
      const _rMs = new Date(_r.createdAt || _r.date || 0).getTime();
      const _rKeys = [_r.customerId, _r.customerSystemNumber, _r.customerName ? _r.customerName.trim().toLowerCase() : null];
      for (let _ki = 0; _ki < _rKeys.length; _ki++) {
        if (!_rKeys[_ki]) continue;
        const _ex = window._latestReceiptMap.get(_rKeys[_ki]);
        if (!_ex || _rMs > _ex.dateMs) window._latestReceiptMap.set(_rKeys[_ki], { item: _r, dateMs: _rMs });
      }
    }
    window._latestReceiptMapVersion = (state.receipts || []).length;
  }
  if (!window._latestInvoiceMap || window._latestInvoiceMapVersion !== (state.invoices || []).length) {
    window._latestInvoiceMap = new Map();
    for (let _ii = 0; _ii < (state.invoices || []).length; _ii++) {
      const _inv = state.invoices[_ii];
      const _iMs = new Date(_inv.createdAt || _inv.date || 0).getTime();
      const _iKeys = [_inv.customerId, _inv.customerSystemNumber, _inv.customerName ? _inv.customerName.trim().toLowerCase() : null];
      for (let _ki = 0; _ki < _iKeys.length; _ki++) {
        if (!_iKeys[_ki]) continue;
        const _ex = window._latestInvoiceMap.get(_iKeys[_ki]);
        if (!_ex || _iMs > _ex.dateMs) window._latestInvoiceMap.set(_iKeys[_ki], { item: _inv, dateMs: _iMs });
      }
    }
    window._latestInvoiceMapVersion = (state.invoices || []).length;
  }

  function _fastTimerUrgency(c) {
    const _bal = parseFloat(c.balance) || 0;
    const _isSupp = Boolean(c.isSupplier);
    const _hasDebt = _isSupp ? (_bal < 0) : (_bal > 0);
    const _isCredit = _isSupp ? (_bal > 0) : (_bal < 0);
    const _normName = c.name ? c.name.trim().toLowerCase() : null;
    const _rMap = window._latestReceiptMap;
    const _iMap = window._latestInvoiceMap;
    const _lrEntry = (c.id && _rMap.get(c.id)) || (c.systemNumber && _rMap.get(c.systemNumber)) || (_normName && _rMap.get(_normName));
    const _liEntry = (c.id && _iMap.get(c.id)) || (c.systemNumber && _iMap.get(c.systemNumber)) || (_normName && _iMap.get(_normName));

    let _latestMs = 0;
    let _movementLabel = _hasDebt ? 'تاريخ تثبيت الرصيد' : (_bal === 0 ? 'حساب مطابق وخالص' : 'رصيد دائن');
    let _movementSubText = `الرصيد: ${Math.abs(_bal).toLocaleString('en-US')} ${cur}`;

    const _fallbackMs = new Date(c.lastBalanceDiffDate || c.lastBalanceChangeDate || c.updatedAt || c.syncedAt || c.createdAt || 0).getTime();
    if (!isNaN(_fallbackMs) && _fallbackMs > 0) {
      _latestMs = _fallbackMs;
    }
    if (_lrEntry && _lrEntry.dateMs >= _latestMs) {
      _latestMs = _lrEntry.dateMs;
      const _r = _lrEntry.item;
      _movementLabel = _isSupp ? `سند صرف #${_r.receiptNumber || ''}` : `سند قبض #${_r.receiptNumber || ''}`;
      _movementSubText = `مبلغ: ${(parseFloat(_r.amount) || 0).toLocaleString('en-US')} ${cur}`;
    }
    if (_liEntry && _liEntry.dateMs >= _latestMs) {
      _latestMs = _liEntry.dateMs;
      const _inv = _liEntry.item;
      _movementLabel = `فاتورة #${_inv.invoiceNumber || ''}`;
      _movementSubText = `إجمالي: ${(parseFloat(_inv.summary?.totalAmount ?? _inv.total) || 0).toLocaleString('en-US')} ${cur}`;
    }

    let _daysSince = 0;
    let _dateFormatted = '--';
    let _timeFormatted = '';
    if (_latestMs > 0) {
      const _d = new Date(_latestMs);
      _daysSince = Math.max(0, Math.floor((_now_cust - _latestMs) / 86400000));
      _dateFormatted = _d.toISOString().split('T')[0];
      try {
        _timeFormatted = _d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
      } catch (_) {}
    }

    const _isNear30 = _hasDebt && (_daysSince >= 25 && _daysSince < 30);
    const _isOver30 = _hasDebt && (_daysSince >= 30);
    return {
      hasDebt: _hasDebt,
      isCredit: _isCredit,
      daysSince: _daysSince,
      dateFormatted: _dateFormatted,
      timeFormatted: _timeFormatted,
      movementLabel: _movementLabel,
      movementSubText: _movementSubText,
      isNear30: _isNear30,
      isOver30: _isOver30,
      isUrgentRed: _isNear30 || _isOver30
    };
  }

  const timerCache = new Map();
  for (let i = 0; i < filtered.length; i++) {
    const c = filtered[i];
    timerCache.set(c.id || c.systemNumber || ('item_' + i), _fastTimerUrgency(c));
  }

  // فرز الحسابات:
  // 1. العملاء المقتربين من 30 يوماً أو المتجاوزين 30 يوماً (اللون الأحمر) في القمة أولاً دائماً!
  // 2. باقي المدينين (عليهم ديون)
  // 3. الدائنين (لهم أرصدة)
  // 4. الحسابات المسددة
  filtered.sort((a, b) => {
    const keyA = a.id || a.systemNumber;
    const keyB = b.id || b.systemNumber;
    const timerA = timerCache.get(keyA) || getCustomerReceiptTimerData(a);
    const timerB = timerCache.get(keyB) || getCustomerReceiptTimerData(b);

    if (timerA.isUrgentRed && !timerB.isUrgentRed) return -1;
    if (!timerA.isUrgentRed && timerB.isUrgentRed) return 1;
    if (timerA.isUrgentRed && timerB.isUrgentRed) {
      if (timerB.daysSince !== timerA.daysSince) {
        return timerB.daysSince - timerA.daysSince;
      }
      return (parseFloat(b.balance) || 0) - (parseFloat(a.balance) || 0);
    }

    const balA = parseFloat(a.balance) || 0;
    const balB = parseFloat(b.balance) || 0;
    const isDebtA = a.isSupplier ? (balA < 0) : (balA > 0);
    const isDebtB = b.isSupplier ? (balB < 0) : (balB > 0);

    if (isDebtA && !isDebtB) return -1;
    if (!isDebtA && isDebtB) return 1;

    // الموردين ذوو المبالغ الدائنة الكبيرة
    const effBalA = a.isSupplier ? balA : -balA;
    const effBalB = b.isSupplier ? balB : -balB;
    return effBalB - effBalA;
  });

  // ★ Pagination للزبائن: 50 زبون لكل صفحة
  const _custPage = state.customersCurrentPage || 1;
  const _custPageSize = state.customersPageSize || 50;
  const _custStart = (_custPage - 1) * _custPageSize;
  const _custFiltered = filtered;
  const _custPageItems = _custFiltered.slice(_custStart, _custStart + _custPageSize);

  tbody.innerHTML = _custPageItems.map(c => {
    const bal = parseFloat(c.balance) || 0;
    const isSupp = Boolean(c.isSupplier);
    const hasDebt = isSupp ? (bal < 0) : (bal > 0);
    const isCredit = isSupp ? (bal > 0) : (bal < 0);

    let debtBadgeHtml = '';
    if (isSupp) {
      if (bal > 0) {
        debtBadgeHtml = `<span class="bal-tag credit" style="background:#fef3c7; border-color:#fcd34d; color:#92400e; font-weight:800;">🔵 له رصيد (مورد): ${bal.toLocaleString('en-US')} ${cur}</span>`;
      } else if (bal < 0) {
        debtBadgeHtml = `<span class="bal-tag debit">🔴 عليه رصيد للمعرض: ${Math.abs(bal).toLocaleString('en-US')} ${cur}</span>`;
      } else {
        debtBadgeHtml = `<span class="bal-tag settled">🟢 خالص (0 ${cur})</span>`;
      }
    } else {
      if (hasDebt) {
        debtBadgeHtml = `<span class="bal-tag debit">🔴 عليه دين: ${bal.toLocaleString('en-US')} ${cur}</span>`;
      } else if (isCredit) {
        debtBadgeHtml = `<span class="bal-tag credit">🔵 له رصيد دائن: ${Math.abs(bal).toLocaleString('en-US')} ${cur}</span>`;
      } else {
        debtBadgeHtml = `<span class="bal-tag settled">🟢 خالص (0 ${cur})</span>`;
      }
    }

    // جلب المؤقت المحسوب مسبقاً بسرعة فائقة O(1)
    const key = c.id || c.systemNumber;
    const timer = timerCache.get(key) || getCustomerReceiptTimerData(c);
    let timerHtml = '';

    let statusText = '';
    if (!timer.hasDebt) {
      if (bal === 0) statusText = '🟢 خالص تماماً';
      else statusText = isSupp ? '🔵 رصيد دائن للمورد' : '🔵 رصيد دائن للزبون';
    } else {
      if (timer.daysSince === 0) statusText = '⚡ حركة اليوم';
      else if (timer.daysSince === 1) statusText = 'مضى يوم واحد (أمس)';
      else if (timer.daysSince === 2) statusText = 'مضى يومان';
      else if (timer.daysSince <= 10) statusText = `مضى ${timer.daysSince} أيام`;
      else statusText = `مضى ${timer.daysSince} يوماً`;
    }

    let badgeClass = 'timer-recent';
    let urgencyBadge = '';

    if (timer.isOver30) {
      badgeClass = 'timer-urgent-30';
      urgencyBadge = `<div style="color: #991b1b; font-size: 0.72rem; font-weight: 800; margin-top: 0.2rem; background: #fee2e2; padding: 2px 6px; border-radius: 4px; border: 1px solid #f87171;">🚨 تجاوز 30 يوماً بدون سداد!</div>`;
    } else if (timer.isNear30) {
      badgeClass = 'timer-urgent-30';
      urgencyBadge = `<div style="color: #b91c1c; font-size: 0.72rem; font-weight: 800; margin-top: 0.2rem; background: #fef2f2; padding: 2px 6px; border-radius: 4px; border: 1px solid #fca5a5;">⚠️ يقترب من 30 يوماً (${timer.daysSince} يوم)</div>`;
    } else if (timer.hasDebt && timer.daysSince >= 15) {
      badgeClass = 'timer-warning';
    } else if (!timer.hasDebt) {
      badgeClass = 'timer-settled';
    }

    timerHtml = `
      <div class="cust-timer-badge ${badgeClass}" style="${timer.isUrgentRed ? 'border: 2px solid #ef4444; background: #fee2e2; color: #991b1b;' : ''}">
        <div style="font-weight: 800; display: flex; align-items: center; justify-content: center; gap: 0.3rem;">
          <span>${timer.isUrgentRed ? '🚨' : (timer.hasDebt ? '⏱️' : '✅')}</span>
          <span style="font-size: 0.88rem;">${statusText}</span>
        </div>
        <div style="font-size: 0.76rem; font-family: monospace; direction: ltr; text-align: center; color: ${timer.isUrgentRed ? '#7f1d1d' : '#475569'}; margin-top: 0.15rem; font-weight: 700;">
          📅 ${timer.dateFormatted} ${timer.timeFormatted ? `<span style="font-size: 0.7rem; color: #64748b;">${timer.timeFormatted}</span>` : ''}
        </div>
        <div style="font-size: 0.73rem; opacity: 0.95; text-align: center; margin-top: 0.15rem; font-weight: 700; color: ${timer.isUrgentRed ? '#991b1b' : '#334155'};">
          ${escapeHtml(timer.movementLabel || 'آخر حركة')}
        </div>
        ${timer.movementSubText ? `
          <div style="font-size: 0.68rem; opacity: 0.85; text-align: center; margin-top: 0.05rem; color: #475569;">
            ${escapeHtml(timer.movementSubText)}
          </div>
        ` : ''}
        ${urgencyBadge}
      </div>
    `;

    const rowClass = timer.isUrgentRed ? 'urgent-debt-row' : '';

    return `
      <tr class="${rowClass}">
        <td data-label="رقم الحساب" style="font-family: monospace; font-weight: 700; color: #475569; text-align: center;">#${escapeHtml(c.systemNumber || '--')}</td>
        <td data-label="الاسم والنوع">
          <div style="display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
            ${timer.isUrgentRed ? '<span title="يقترب من أو تجاوز 30 يوماً بدون سداد">🚨</span>' : ''}
            <strong style="font-size: 0.95rem; color: #0f172a;">${escapeHtml(c.name)}</strong>
            ${isSupp 
              ? '<span class="badge" style="background:#fef3c7; color:#b45309; border:1px solid #fde68a; font-size:0.75rem; padding:2px 7px; font-weight:800;">🏢 مورد</span>'
              : '<span class="badge" style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; font-size:0.75rem; padding:2px 7px; font-weight:700;">👤 زبون</span>'
            }
          </div>
        </td>
        <td data-label="الهاتف">
          ${c.phone ? `<span style="direction: ltr; display: inline-block;">📞 ${escapeHtml(c.phone)}</span>` : '<span style="color:#94a3b8;">--</span>'}
        </td>
        <td data-label="الرصيد الحالي" style="text-align: center;">
          ${debtBadgeHtml}
          ${c.lastBalanceDiffDate || c.lastBalanceChangeDate ? `
            <div style="font-size:0.75rem; color:#4f46e5; margin-top:0.25rem; font-weight:700; background:#eef2ff; padding:2px 6px; border-radius:4px; border:1px solid #c7d2fe;">
              📅 فرق رصيد الشامل: ${formatAppDateTime(c.lastBalanceDiffDate || c.lastBalanceChangeDate)} ${c.balanceDifference ? `(${c.balanceDifference > 0 ? '+' : ''}${c.balanceDifference.toLocaleString('en-US')} ${cur})` : ''}
            </div>
          ` : ''}
        </td>
        <td data-label="آخر حركة" style="text-align: center;">${timerHtml}</td>
        <td data-label="ملاحظات" style="font-size: 0.85rem; color: #64748b;">${escapeHtml(c.notes || '--')}</td>
        <td data-label="إجراءات">
          <div style="display: flex; gap: 0.35rem; justify-content: center; flex-wrap: wrap;">
            ${isSupp ? `
              <button class="btn btn-xs btn-success" onclick="quickIssueReceiptForCustomer('${c.id}')" title="إصدار سند صرف / دفع للمورد">
                <span>💰 سند صرف / قبض</span>
              </button>
              <button class="btn btn-xs btn-primary" onclick="quickCreatePurchaseInvoiceForSupplier('${c.id}')" title="إنشاء فاتورة توريد ومشتريات باسم المورد">
                <span>🧾 فاتورة توريد</span>
              </button>
            ` : `
              <button class="btn btn-xs btn-success" onclick="quickIssueReceiptForCustomer('${c.id}')" title="إصدار سند قبض مباشر لخصم دينه">
                <span>💰 سند قبض</span>
              </button>
              <button class="btn btn-xs btn-primary" onclick="quickCreateInvoiceForCustomer('${c.id}')" title="إنشاء فاتورة جديدة باسمه">
                <span>🧾 فاتورة</span>
              </button>
            `}
            <button class="btn-statement" onclick="openCustomerStatementModal('${c.id}')" title="عرض وطباعة كشف الحساب التفصيلي">
              <span>📑 كشف حساب</span>
            </button>
            ${!isSupp && hasDebt ? `
              <button class="btn btn-xs btn-warning btn-cust-reminder" onclick="sendCustomerDebtReminder('${c.id}')" title="إرسال تذكير استحقاق دفعة مالية لتيليجرام">
                <span>🔔 تذكير دفعة</span>
              </button>
            ` : ''}
            ${!isSupp ? `
              <button class="btn btn-xs btn-secondary" onclick="openAddCustomerModal('${c.id}')" title="تعديل">
                <span>✏️</span>
              </button>
              <button class="btn btn-xs btn-danger" onclick="confirmDeleteCustomer('${c.id}')" title="حذف الزبون">
                <span>🗑️</span>
              </button>
            ` : `
              <button class="btn btn-xs btn-secondary" onclick="showToast('تمت مزامنة المورد من الشامل لايت', 'info')" title="المورد متزامن من الشامل">
                <span>🔒 مزامن</span>
              </button>
            `}
          </div>
        </td>
      </tr>
    `;
  }).join('');
  // ★ تنقل صفحات الزبائن والموردين
  renderTablePagination('customersPagination', _custFiltered.length, _custPage, _custPageSize, 'goToCustomersPage', 'حساب');
}

function quickCreatePurchaseInvoiceForSupplier(supplierId) {
  const s = state.customers.find(item => item.id === supplierId);
  if (!s) return;
  setInvoiceType('purchase');
  const custInput = document.getElementById('invCustomerName');
  if (custInput) {
    custInput.value = s.name;
    handleInvoiceCustomerInput(s.name);
  }
  switchTab('create-invoice');
  showToast(`تم فتح فاتورة توريد ومشتريات جديدة للمورد [${s.name}]`, 'info');
}


// -------------------------------------------------------------
// البحث التفاعلي والإكمال التلقائي للزبائن (Invoice & Receipt Auto-complete)
// -------------------------------------------------------------
function handleInvoiceCustomerInput(val) {
  const query = (val || '').trim().toLowerCase();
  const dropdown = document.getElementById('invCustomerDropdown');
  if (!dropdown) return;

  if (!query) {
    dropdown.style.display = 'none';
    state.selectedInvoiceCustomer = null;
    const debtAlert = document.getElementById('invCustomerDebtAlert');
    if (debtAlert) debtAlert.style.display = 'none';
    return;
  }

  const cur = state.settings.currency || 'شيكل';
  const matches = state.customers.filter(c =>
    (c.name && c.name.toLowerCase().includes(query)) ||
    (c.systemNumber && String(c.systemNumber).toLowerCase().includes(query)) ||
    (c.phone && c.phone.includes(query))
  ).slice(0, 10);

  const exactMatch = state.customers.find(c => c.name && c.name.trim().toLowerCase() === query);

  let html = '';
  matches.forEach(c => {
    const bal = parseFloat(c.balance) || 0;
    html += `
      <div class="cust-auto-item" onclick="selectInvoiceCustomer('${c.id}')">
        <div class="cust-auto-main">
          <strong>${escapeHtml(c.name)}</strong>
          ${c.systemNumber ? `<span class="cust-auto-sysnum">#${c.systemNumber}</span>` : ''}
          ${c.phone ? `<span class="cust-auto-phone">📞 ${c.phone}</span>` : ''}
        </div>
        <div class="cust-auto-debt ${bal > 0 ? 'has-debt' : ''}">
          ${bal > 0 ? `الدين: ${bal.toLocaleString('en-US')} ${cur}` : `الرصيد: 0 ${cur}`}
        </div>
      </div>
    `;
  });

  if (!exactMatch && query.length >= 2) {
    html += `
      <div class="cust-auto-item add-new-cust-item" onclick="quickCreateCustomerFromInput('invoice', '${escapeHtml(query)}')">
        <span>➕ إضافة "<strong>${escapeHtml(query)}</strong>" كزبون جديد في النظام</span>
      </div>
    `;
  }

  dropdown.innerHTML = html;
  dropdown.style.display = html ? 'block' : 'none';
}

function selectInvoiceCustomer(custId) {
  const c = state.customers.find(cust => cust.id === custId);
  if (!c) return;

  state.selectedInvoiceCustomer = c;
  const nameInput = document.getElementById('invCustomerName');
  const phoneInput = document.getElementById('invCustomerPhone');
  const dropdown = document.getElementById('invCustomerDropdown');
  const debtAlert = document.getElementById('invCustomerDebtAlert');
  const debtText = document.getElementById('invCustomerDebtText');
  const cur = state.settings.currency || 'شيكل';

  if (nameInput) nameInput.value = c.name;
  if (phoneInput && c.phone) phoneInput.value = c.phone;
  if (dropdown) dropdown.style.display = 'none';

  if (debtAlert && debtText) {
    const bal = parseFloat(c.balance) || 0;
    debtText.innerHTML = `رصيد الزبون الحالي في النظام (الدين المستحق): <strong style="color:#b91c1c; font-size:1.05rem;">${bal.toLocaleString('en-US')} ${cur}</strong>`;
    debtAlert.style.display = 'flex';
  }
}

function handleReceiptCustomerInput(val) {
  const query = (val || '').trim().toLowerCase();
  const dropdown = document.getElementById('rcpCustomerDropdown');
  if (!dropdown) return;

  if (!query) {
    dropdown.style.display = 'none';
    const card = document.getElementById('rcpCustomerDebtCard');
    if (card) card.style.display = 'none';
    return;
  }

  const cur = state.settings.currency || 'شيكل';
  const matches = state.customers.filter(c =>
    (c.name && c.name.toLowerCase().includes(query)) ||
    (c.systemNumber && String(c.systemNumber).toLowerCase().includes(query)) ||
    (c.phone && c.phone.includes(query))
  ).slice(0, 10);

  const exactMatch = state.customers.find(c => c.name && c.name.trim().toLowerCase() === query);

  let html = '';
  matches.forEach(c => {
    const bal = parseFloat(c.balance) || 0;
    html += `
      <div class="cust-auto-item" onclick="selectReceiptCustomer('${c.id}')">
        <div class="cust-auto-main">
          <strong>${escapeHtml(c.name)}</strong>
          ${c.systemNumber ? `<span class="cust-auto-sysnum">#${c.systemNumber}</span>` : ''}
          ${c.phone ? `<span class="cust-auto-phone">📞 ${c.phone}</span>` : ''}
        </div>
        <div class="cust-auto-debt ${bal > 0 ? 'has-debt' : ''}">
          ${bal > 0 ? `الدين: ${bal.toLocaleString('en-US')} ${cur}` : `الرصيد: 0 ${cur}`}
        </div>
      </div>
    `;
  });

  if (!exactMatch && query.length >= 2) {
    html += `
      <div class="cust-auto-item add-new-cust-item" onclick="quickCreateCustomerFromInput('receipt', '${escapeHtml(query)}')">
        <span>➕ إضافة "<strong>${escapeHtml(query)}</strong>" كزبون جديد في النظام</span>
      </div>
    `;
  }

  dropdown.innerHTML = html;
  dropdown.style.display = html ? 'block' : 'none';
}

function selectReceiptCustomer(custId) {
  const c = state.customers.find(cust => cust.id === custId);
  if (!c) return;

  const cur = state.settings.currency || 'شيكل';
  const nameInput = document.getElementById('rcpCustomerName');
  const phoneInput = document.getElementById('rcpCustomerPhone');
  const idInput = document.getElementById('rcpCustomerId');
  const sysNumInput = document.getElementById('rcpCustomerSystemNumber');
  const prevBalInput = document.getElementById('rcpPreviousBalance');
  const dropdown = document.getElementById('rcpCustomerDropdown');

  if (nameInput) nameInput.value = c.name;
  if (phoneInput && c.phone) phoneInput.value = c.phone;
  if (idInput) idInput.value = c.id;
  if (sysNumInput) sysNumInput.value = c.systemNumber || '';
  if (prevBalInput) prevBalInput.value = c.balance || 0;
  if (dropdown) dropdown.style.display = 'none';

  // تحديث بطاقة دين الزبون / المورد في واجهة سند القبض أو الصرف
  const card = document.getElementById('rcpCustomerDebtCard');
  const nameEl = document.getElementById('rcpDebtCustName');
  const numEl = document.getElementById('rcpDebtCustNum');
  const valEl = document.getElementById('rcpDebtCurrentVal');

  const isSupp = Boolean(c.isSupplier || c.accountType === 'supplier');
  if (card && nameEl && valEl) {
    nameEl.textContent = (isSupp ? '🏢 مورد: ' : '👤 زبون: ') + c.name;
    if (numEl) numEl.textContent = c.systemNumber ? `رقم الحساب بالنظام: #${c.systemNumber}` : (isSupp ? 'مورد مسجل' : 'زبون مسجل');
    const balVal = parseFloat(c.balance) || 0;
    if (isSupp) {
      if (balVal > 0) valEl.innerHTML = `<span style="color:#b45309;">له رصيد بذمتنا: ${balVal.toLocaleString('en-US')} ${cur}</span>`;
      else if (balVal < 0) valEl.innerHTML = `<span style="color:#dc2626;">عليه رصيد للمعرض: ${Math.abs(balVal).toLocaleString('en-US')} ${cur}</span>`;
      else valEl.innerHTML = `<span style="color:#059669;">خالص (0 ${cur})</span>`;
    } else {
      if (balVal > 0) valEl.innerHTML = `<span style="color:#dc2626;">عليه دين: ${balVal.toLocaleString('en-US')} ${cur}</span>`;
      else if (balVal < 0) valEl.innerHTML = `<span style="color:#2563eb;">له رصيد دائن: ${Math.abs(balVal).toLocaleString('en-US')} ${cur}</span>`;
      else valEl.innerHTML = `<span style="color:#059669;">خالص (0 ${cur})</span>`;
    }
    card.style.display = 'block';
  }

  updateReceiptRemainingCalculation();
}

function quickCreateCustomerFromInput(context, name) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return;

  const newCust = {
    id: 'cust-' + Date.now(),
    systemNumber: String(Math.floor(1000 + Math.random() * 9000)),
    name: cleanName,
    phone: '',
    balance: 0,
    notes: 'تمت إضافته مباشرة من واجهة ' + (context === 'invoice' ? 'الفاتورة' : 'سند القبض')
  };

  fetch('/api/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(newCust)
  }).then(res => res.json()).then(data => {
    if (data.success && data.customer) {
      state.customers.push(data.customer);
      showToast(`تمت إضافة الزبون "${cleanName}" بنجاح في النظام برقم #${data.customer.systemNumber}`, 'success');
      if (context === 'invoice') {
        selectInvoiceCustomer(data.customer.id);
      } else {
        selectReceiptCustomer(data.customer.id);
      }
      updateCustomerDebtsBadge();
    }
  });
}

function fillReceiptFullBalance() {
  const prevBal = parseFloat(document.getElementById('rcpPreviousBalance')?.value) || 0;
  const amountInput = document.getElementById('rcpAmount');
  if (amountInput && prevBal !== 0) {
    amountInput.value = Math.abs(prevBal);
    updateReceiptTafqeet(Math.abs(prevBal));
    updateReceiptRemainingCalculation();
  } else {
    showToast('رصيد الحساب خالص أو صفر', 'info');
  }
}

function updateReceiptRemainingCalculation() {
  const custId = document.getElementById('rcpCustomerId')?.value || '';
  const custName = document.getElementById('rcpCustomerName')?.value || '';
  const matchedAcc = state.customers.find(c => (custId && c.id === custId) || (c.name && c.name.trim().toLowerCase() === custName.trim().toLowerCase()));
  const isSupp = Boolean(matchedAcc?.isSupplier || matchedAcc?.accountType === 'supplier');

  const prevBal = parseFloat(document.getElementById('rcpPreviousBalance')?.value) || 0;
  const currentAmt = parseFloat(document.getElementById('rcpAmount')?.value) || 0;
  const remBalInput = document.getElementById('rcpRemainingBalance');
  const remHint = document.getElementById('rcpDebtRemainingHint');
  const cur = state.settings.currency || 'شيكل';

  const remaining = prevBal - currentAmt;
  if (remBalInput) remBalInput.value = remaining;
  if (remHint) {
    if (isSupp) {
      if (remaining > 0) {
        remHint.innerHTML = `المتبقي له بذمتنا بعد الصرف: <strong style="color: #b45309;">${remaining.toLocaleString('en-US')} ${cur}</strong>`;
      } else if (remaining < 0) {
        remHint.innerHTML = `المتبقي عليه لنا (مدين): <strong style="color: #047857;">${Math.abs(remaining).toLocaleString('en-US')} ${cur}</strong>`;
      } else {
        remHint.innerHTML = `الرصيد بعد الصرف: <strong style="color: #047857;">0 ${cur} (تم تسديد كامل الحساب)</strong>`;
      }
    } else {
      if (remaining > 0) {
        remHint.innerHTML = `المبلغ المتبقي عليه بعد السند: <strong style="color: #b45309;">${remaining.toLocaleString('en-US')} ${cur}</strong>`;
      } else if (remaining < 0) {
        remHint.innerHTML = `رصيد دائن للزبون: <strong style="color: #2563eb;">${Math.abs(remaining).toLocaleString('en-US')} ${cur}</strong>`;
      } else {
        remHint.innerHTML = `الرصيد بعد السند: <strong style="color: #047857;">0 ${cur} (تم السداد بالكامل)</strong>`;
      }
    }
  }
}

function quickIssueReceiptForCustomer(custId) {
  switchTab('receipts');
  selectReceiptCustomer(custId);
  const amtInput = document.getElementById('rcpAmount');
  if (amtInput) amtInput.focus();
}

function quickCreateInvoiceForCustomer(custId) {
  switchTab('create-invoice');
  selectInvoiceCustomer(custId);
}

// -------------------------------------------------------------
// إدارة نافذة إضافة / تعديل زبون
// -------------------------------------------------------------
function openCustomerDebtsModal() {
  switchTab('customers');
}

function closeCustomerDebtsModal() {
  const modal = document.getElementById('customerDebtsModal');
  if (modal) modal.classList.remove('active');
}

function openAddCustomerModal(customerId = null) {
  const title = document.getElementById('custEditModalTitle');
  const idInput = document.getElementById('custEditId');
  const sysInput = document.getElementById('custEditSysNum');
  const nameInput = document.getElementById('custEditName');
  const phoneInput = document.getElementById('custEditPhone');
  const balInput = document.getElementById('custEditBalance');
  const notesInput = document.getElementById('custEditNotes');

  if (customerId) {
    const c = state.customers.find(cust => cust.id === customerId);
    if (!c) return;
    if (title) title.textContent = 'تعديل بيانات وحساب الزبون';
    if (idInput) idInput.value = c.id;
    if (sysInput) sysInput.value = c.systemNumber || '';
    if (nameInput) nameInput.value = c.name || '';
    if (phoneInput) phoneInput.value = c.phone || '';
    if (notesInput) notesInput.value = c.notes || '';

    const bal = parseFloat(c.balance) || 0;
    if (bal < 0) {
      handleCustomerBalTypeChange('credit');
      if (balInput) balInput.value = Math.abs(bal);
    } else {
      handleCustomerBalTypeChange('debit');
      if (balInput) balInput.value = bal;
    }
  } else {
    if (title) title.textContent = 'إضافة زبون جديد في النظام';
    if (idInput) idInput.value = '';
    if (sysInput) sysInput.value = String(Math.floor(1000 + Math.random() * 9000));
    if (nameInput) nameInput.value = '';
    if (phoneInput) phoneInput.value = '';
    if (balInput) balInput.value = '0';
    if (notesInput) notesInput.value = '';
    handleCustomerBalTypeChange('debit');
  }

  const modal = document.getElementById('customerEditModal');
  if (modal) modal.classList.add('active');
}

function handleCustomerBalTypeChange(type) {
  const radDebit = document.getElementById('custBalTypeDebit');
  const radCredit = document.getElementById('custBalTypeCredit');
  const lblDebit = document.getElementById('lblBalTypeDebit');
  const lblCredit = document.getElementById('lblBalTypeCredit');
  const hint = document.getElementById('custEditBalanceHint');
  const balVal = Math.abs(parseFloat(document.getElementById('custEditBalance')?.value) || 0);

  if (type === 'credit') {
    if (radCredit) radCredit.checked = true;
    if (lblCredit) {
      lblCredit.style.borderColor = '#2563eb';
      lblCredit.style.background = '#eff6ff';
      lblCredit.style.color = '#1d4ed8';
    }
    if (lblDebit) {
      lblDebit.style.borderColor = '#cbd5e1';
      lblDebit.style.background = '#ffffff';
      lblDebit.style.color = '#475569';
    }
    if (hint) {
      if (balVal === 0) {
        hint.style.color = '#15803d';
        hint.style.background = '#f0fdf4';
        hint.style.borderColor = '#bbf7d0';
        hint.innerHTML = '🟢 الرصيد صفر (الحساب خالص ومسدد بالكامل)';
      } else {
        hint.style.color = '#1d4ed8';
        hint.style.background = '#eff6ff';
        hint.style.borderColor = '#bfdbfe';
        hint.innerHTML = `🔵 الحالة: الزبون له رصيد دائن أو دفعة لصالحه بذمة المعرض (-${balVal.toLocaleString('en-US')})`;
      }
    }
  } else {
    if (radDebit) radDebit.checked = true;
    if (lblDebit) {
      lblDebit.style.borderColor = '#ef4444';
      lblDebit.style.background = '#fef2f2';
      lblDebit.style.color = '#b91c1c';
    }
    if (lblCredit) {
      lblCredit.style.borderColor = '#cbd5e1';
      lblCredit.style.background = '#ffffff';
      lblCredit.style.color = '#475569';
    }
    if (hint) {
      if (balVal === 0) {
        hint.style.color = '#15803d';
        hint.style.background = '#f0fdf4';
        hint.style.borderColor = '#bbf7d0';
        hint.innerHTML = '🟢 الرصيد صفر (الحساب خالص ومسدد بالكامل)';
      } else {
        hint.style.color = '#dc2626';
        hint.style.background = '#fef2f2';
        hint.style.borderColor = '#fecaca';
        hint.innerHTML = `🔴 الحالة: الزبون عليه دين ومطلوب منه هذا المبلغ لصالح المعرض (+${balVal.toLocaleString('en-US')})`;
      }
    }
  }
}

function handleCustomerBalanceInput(val) {
  const isCredit = document.getElementById('custBalTypeCredit')?.checked;
  handleCustomerBalTypeChange(isCredit ? 'credit' : 'debit');
}

function closeCustomerEditModal() {
  const modal = document.getElementById('customerEditModal');
  if (modal) modal.classList.remove('active');
}

async function handleCustomerSaveSubmit(event) {
  event.preventDefault();

  const id = document.getElementById('custEditId').value;
  const systemNumber = document.getElementById('custEditSysNum').value.trim();
  const name = document.getElementById('custEditName').value.trim();
  const phone = document.getElementById('custEditPhone').value.trim();
  const rawBal = Math.abs(parseFloat(document.getElementById('custEditBalance').value) || 0);
  const isCredit = document.getElementById('custBalTypeCredit')?.checked;
  const balance = (rawBal === 0) ? 0 : (isCredit ? -rawBal : rawBal);
  const notes = document.getElementById('custEditNotes').value.trim();

  if (!name) {
    showToast('اسم الزبون مطلوب', 'error');
    return;
  }

  try {
    const res = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id || undefined, systemNumber, name, phone, balance, notes })
    });
    const data = await res.json();
    if (data.success) {
      showToast(id ? 'تم تعديل الزبون ورصيده بنجاح' : 'تمت إضافة الزبون بنجاح', 'success');
      closeCustomerEditModal();
      await loadCustomers();
    } else {
      showToast(data.error || 'فشل حفظ بيانات الزبون', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم', 'error');
  }
}

async function confirmDeleteCustomer(id) {
  const c = state.customers.find(cust => cust.id === id);
  if (!c) return;

  showConfirmDialog({
    title: 'حذف الزبون من النظام',
    message: `هل أنت متأكد من حذف الزبون "${c.name}" نهائياً من سجلات النظام؟ لن تتمكن من التراجع عن هذه العملية.`,
    icon: '🗑️',
    confirmText: 'نعم، حذف الزبون',
    cancelText: 'تراجع وإلغاء',
    isDanger: true,
    onConfirm: async () => {
      try {
        const res = await fetch(`/api/customers/${id}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          showToast(`تم حذف الزبون "${c.name}" بنجاح`, 'success');
          await loadCustomers();
        } else {
          showToast(data.error || 'فشل حذف الزبون', 'error');
        }
      } catch (err) {
        showToast('تعذر الاتصال بالخادم لحذف الزبون', 'error');
      }
    }
  });
}

async function sendCustomerDebtReminder(id) {
  openCustomerReminderModal(id);
}

// -------------------------------------------------------------
// استيراد ملف أرصدة الزبائن CSV
// -------------------------------------------------------------
function triggerCustomerCsvUpload() {
  const input = document.getElementById('customerCsvFileInput');
  if (input) input.click();
}

async function handleCustomerCsvUpload(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];

  showToast(`جاري قراءة واستيراد ملف الأرصدة "${file.name}"...`, 'info');

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const text = e.target.result;
      const parsedCustomers = parseCustomerCsvText(text);

      if (parsedCustomers.length === 0) {
        showToast('لم يتم العثور على زبائن صالحين داخل الملف', 'warning');
        return;
      }

      const res = await fetch('/api/customers/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customers: parsedCustomers })
      });
      const data = await res.json();

      if (data.success) {
        showToast(`🎉 تم بنجاح استيراد وتحديث (${data.imported || parsedCustomers.length}) زبون مع أرصدتهم بالنظام!`, 'success');
        await loadCustomers();
      } else {
        showToast(data.error || 'فشل استيراد الملف', 'error');
      }
    } catch (err) {
      console.error('CSV parse error:', err);
      showToast('خطأ أثناء قراءة ملف CSV: ' + err.message, 'error');
    } finally {
      input.value = '';
    }
  };

  // قراءة الملف كنص (يدعم UTF-8)
  reader.readAsText(file);
}

function parseCustomerCsvText(csvText) {
  if (!csvText) return [];
  const lines = csvText.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length === 0) return [];

  const results = [];
  let headerIndex = -1;
  let nameCol = 1;
  let sysNumCol = 0;
  let balanceCol = 2;
  let phoneCol = -1;
  let notesCol = -1;

  // فحص أول 5 أسطر لمعرفة ترويسة الأعمدة
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const rawCols = splitCsvLine(lines[i]);
    const lowerCols = rawCols.map(c => c.toLowerCase());

    const hasName = lowerCols.some(c => c.includes('اسم') || c.includes('زبون') || c.includes('عميل') || c.includes('name'));
    const hasBal = lowerCols.some(c => c.includes('رصيد') || c.includes('balance') || c.includes('مبلغ') || c.includes('مدين'));

    if (hasName || hasBal) {
      headerIndex = i;
      lowerCols.forEach((col, idx) => {
        if (col.includes('رقم') || col.includes('حساب') || col.includes('نظام') || col.includes('code') || col.includes('id') || col.includes('acc')) {
          sysNumCol = idx;
        } else if (col.includes('اسم') || col.includes('زبون') || col.includes('عميل') || col.includes('name')) {
          nameCol = idx;
        } else if (col.includes('رصيد') || col.includes('balance') || col.includes('مدين') || col.includes('مبلغ')) {
          balanceCol = idx;
        } else if (col.includes('هاتف') || col.includes('جوال') || col.includes('phone') || col.includes('mobile')) {
          phoneCol = idx;
        } else if (col.includes('ملاحظ') || col.includes('note') || col.includes('بيان')) {
          notesCol = idx;
        }
      });
      break;
    }
  }

  const startLine = headerIndex >= 0 ? headerIndex + 1 : 0;

  for (let i = startLine; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 2) continue;

    const name = String(cols[nameCol] || cols[0] || '').trim();
    if (!name || name === 'اسم الزبون' || name === 'الإجمالي') continue;

    const sysNum = String(cols[sysNumCol] || '').trim();
    const rawBal = cols[balanceCol] !== undefined ? cols[balanceCol] : (cols[2] || 0);
    const cleanBal = parseFloat(String(rawBal).replace(/,/g, '').replace(/[\sشيكل$]/g, '')) || 0;
    const phone = phoneCol >= 0 ? String(cols[phoneCol] || '').trim() : '';
    const notes = notesCol >= 0 ? String(cols[notesCol] || '').trim() : '';

    results.push({
      systemNumber: sysNum,
      name,
      phone,
      balance: cleanBal,
      notes
    });
  }

  return results;
}

function splitCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  const sep = line.includes('\t') ? '\t' : (line.includes(';') ? ';' : ',');

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === sep && !inQuotes) {
      result.push(current.trim().replace(/^"|"$/g, ''));
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim().replace(/^"|"$/g, ''));
  return result;
}

function printCustomerDebtsReport() {
  printSinglePage('printableInventoryReportArea');
}

// ============================================================
// نظام تقارير جرد المخزون ورأس المال والطباعة PDF
// (مركّز بدقة تامة على نتائج البحث الحالية)
// ============================================================
let currentInventoryReportItems = [];
let currentInventoryReportScope = '';

function openInventoryReportModal(overrideCategory = null) {
  const modal = document.getElementById('inventoryReportModal');
  const printableArea = document.getElementById('printableInventoryReportArea');
  const scopeBadge = document.getElementById('invReportFilterScopeBadge');
  const cur = state.settings.currency || 'شيكل';

  if (!modal || !printableArea) return;

  const searchQuery = (state.inventorySearch || document.getElementById('inventorySearchInput')?.value || '').trim();
  const brandQuery = state.inventoryBrand;
  const catQuery = overrideCategory || state.inventoryCategory;

  let reportTitle = 'تقرير جرد المخزون ورأس المال';
  let scopeDescription = 'كامل أصناف المخزون';

  // تحديد المنتجات بحسب نطاق البحث والفلتر
  let itemsToReport = [...state.products];

  // 1. فلتر الماركة
  if (brandQuery && brandQuery !== 'all') {
    itemsToReport = itemsToReport.filter(p => (p.brand || 'أخرى') === brandQuery);
    scopeDescription = `ماركة: ${brandQuery}`;
  }

  // 2. فلتر القسم
  if (catQuery && catQuery !== 'all') {
    itemsToReport = itemsToReport.filter(p => (p.mainCategory || 'أخرى') === catQuery);
    scopeDescription = (scopeDescription === 'كامل أصناف المخزون') ? `قسم: ${catQuery}` : `${scopeDescription} | قسم: ${catQuery}`;
  }

  // 3. التركيز الصارم على نتائج البحث إذا قام المستخدم بالبحث
  if (searchQuery) {
    const qNorm = normalizeArabic(searchQuery);
    const searchWords = qNorm.split(/\s+/).filter(w => w.length > 0);

    itemsToReport = itemsToReport.filter(p => {
      const pNameNorm = normalizeArabic(p.name);
      const pCodeNorm = normalizeArabic(p.code);
      const pCatNorm = normalizeArabic(p.category);
      const pMainNorm = normalizeArabic(p.mainCategory);
      const pBrandNorm = normalizeArabic(p.brand);
      const pBrandArNorm = normalizeArabic(p.brandAr);

      return searchWords.every(word =>
        matchArabicTerm(pNameNorm, word) ||
        matchArabicTerm(pCodeNorm, word) ||
        matchArabicTerm(pCatNorm, word) ||
        matchArabicTerm(pMainNorm, word) ||
        matchArabicTerm(pBrandNorm, word) ||
        matchArabicTerm(pBrandArNorm, word)
      );
    });

    reportTitle = `تقرير نتائج البحث بالجرد: "${searchQuery}"`;
    scopeDescription = `نتائج البحث المطابقة لكلمة: "${searchQuery}" (${itemsToReport.length} صنف)`;
  }

  // ترتيب الأصناف بدقة على حسب رقم الصنف (الكود) كما طلب المستخدم
  itemsToReport.sort((a, b) => {
    const codeA = String(a.code || '').toLowerCase();
    const codeB = String(b.code || '').toLowerCase();
    return codeA.localeCompare(codeB, 'ar-EG', { numeric: true });
  });

  currentInventoryReportItems = itemsToReport;
  currentInventoryReportScope = scopeDescription;

  if (scopeBadge) scopeBadge.textContent = scopeDescription;

  // حساب المجاميع
  let totalUnits = 0;
  let totalCapital = 0;
  let zeroStockCount = 0;

  itemsToReport.forEach(p => {
    const s = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    const cost = parseFloat(p.costPrice) || 0;
    totalUnits += s;
    totalCapital += s * cost;
    if (s === 0) zeroStockCount++;
  });

  const nowStr = formatAppDateTime(new Date());

  // بناء الجدول المطبوع بتنسيق احترافي
  let rowsHtml = itemsToReport.map((p, idx) => {
    const s = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    const cost = parseFloat(p.costPrice) || 0;
    const rowCapital = s * cost;
    const isZero = s === 0;

    // تمييز الصنف الذي كميته صفر بخلفية رمادية للتمييز
    const rowClass = isZero ? 'zero-stock-row' : '';

    return `
      <tr class="${rowClass}">
        <td style="text-align: center; font-weight: bold; width: 40px;">${idx + 1}</td>
        <td style="font-family: monospace; font-weight: 800; direction: ltr; text-align: center;">${escapeHtml(p.code || '--')}</td>
        <td>
          <div style="font-weight: 800; color: #0f172a;">${escapeHtml(p.name)}</div>
          <div style="font-size: 0.76rem; color: #64748b;">${escapeHtml(p.brand || 'عام')} | ${escapeHtml(p.mainCategory || '')}</div>
        </td>
        <td style="text-align: center; font-weight: 800; font-size: 1rem; color: ${isZero ? '#dc2626' : '#0f172a'};">
          ${isZero ? '0 <span style="font-size: 0.72rem; color: #dc2626;">(نافد)</span>' : `${s} قطعة`}
        </td>
        <td style="text-align: left; font-weight: 700;">${cost.toLocaleString('en-US')} ${cur}</td>
        <td style="text-align: left; font-weight: 800; color: #0f172a;">${rowCapital.toLocaleString('en-US')} ${cur}</td>
      </tr>
    `;
  }).join('');

  printableArea.innerHTML = `
    <div style="padding: 1.5rem; font-family: inherit;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 1rem; margin-bottom: 1rem;">
        <div>
          <h2 style="font-size: 1.4rem; font-weight: 900; margin: 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h2>
          <div style="font-size: 0.85rem; color: #475569; margin-top: 0.2rem;">تقرير جرد المخزون الفعلي ومطابقة رأس المال والتكلفة</div>
        </div>
        <div style="text-align: left;">
          <div style="font-weight: 800; font-size: 1.05rem; color: #2563eb;">${escapeHtml(reportTitle)}</div>
          <div style="font-size: 0.8rem; color: #64748b;">تاريخ التقرير: ${nowStr}</div>
        </div>
      </div>

      <!-- ملخص التقرير المالي -->
      <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.75rem; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0.85rem; margin-bottom: 1.25rem;">
        <div>
          <span style="font-size: 0.78rem; color: #64748b; display: block;">عدد الأصناف بالتقرير:</span>
          <strong style="font-size: 1.15rem; color: #0f172a;">${itemsToReport.length} صنف</strong>
        </div>
        <div>
          <span style="font-size: 0.78rem; color: #64748b; display: block;">إجمالي عدد القطع:</span>
          <strong style="font-size: 1.15rem; color: #0f172a;">${totalUnits.toLocaleString('en-US')} قطعة</strong>
        </div>
        <div>
          <span style="font-size: 0.78rem; color: #64748b; display: block;">إجمالي رأس المال:</span>
          <strong style="font-size: 1.15rem; color: #047857;">${totalCapital.toLocaleString('en-US')} ${cur}</strong>
        </div>
        <div>
          <span style="font-size: 0.78rem; color: #64748b; display: block;">أصناف كميتها صفر:</span>
          <strong style="font-size: 1.15rem; color: #dc2626;">${zeroStockCount} صنف نافد</strong>
        </div>
      </div>

      <div style="font-size: 0.82rem; color: #475569; margin-bottom: 0.5rem;">
        📌 <strong>نطاق التقرير:</strong> ${escapeHtml(scopeDescription)} | <em>ملاحظة: الصفوف ذات اللون الرمادي توضح أن الصنف نافد (كميته صفر)</em>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;" class="printable-report-table">
        <thead>
          <tr style="background: #e2e8f0; color: #0f172a;">
            <th style="border: 1px solid #94a3b8; padding: 7px;">#</th>
            <th style="border: 1px solid #94a3b8; padding: 7px; width: 110px;">رقم الصنف</th>
            <th style="border: 1px solid #94a3b8; padding: 7px;">اسم الصنف والماركة</th>
            <th style="border: 1px solid #94a3b8; padding: 7px; width: 95px; text-align: center;">الكمية بالمخزن</th>
            <th style="border: 1px solid #94a3b8; padding: 7px; width: 110px; text-align: left;">رأس المال (القطعة)</th>
            <th style="border: 1px solid #94a3b8; padding: 7px; width: 125px; text-align: left;">إجمالي رأس المال</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr style="background: #f1f5f9; font-weight: 800;">
            <td colspan="3" style="border: 1px solid #94a3b8; padding: 8px; text-align: center;">الإجمالي العام</td>
            <td style="border: 1px solid #94a3b8; padding: 8px; text-align: center;">${totalUnits.toLocaleString('en-US')} قطعة</td>
            <td style="border: 1px solid #94a3b8; padding: 8px;">--</td>
            <td style="border: 1px solid #94a3b8; padding: 8px; text-align: left; color: #047857; font-size: 1rem;">${totalCapital.toLocaleString('en-US')} ${cur}</td>
          </tr>
        </tfoot>
      </table>

      <div style="margin-top: 2rem; display: flex; justify-content: space-between; font-size: 0.82rem; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 0.75rem;">
        <div>المسؤول عن الجرد: _________________</div>
        <div>اعتماد الإدارة: _________________</div>
        <div>نظام إدارة المخزون والمبيعات</div>
      </div>
    </div>
  `;

  modal.classList.add('active');
}

function closeInventoryReportModal() {
  const modal = document.getElementById('inventoryReportModal');
  if (modal) modal.classList.remove('active');
}

function printInventoryReport() {
  printSinglePage('printableInventoryReportArea');
}

// ============================================================
// استمارة كشف الجرد الفعلي للموظفين (تعبئة يدوية - خالي من أي مبالغ مالية)
// ============================================================

// دالة تحديد سمة ولون القسم لكشف الجرد اليدوي
// تلوين كل صف حسب القسم الخاص به بدقة وتمايز تام:
// الأجهزة الكهربائية الكبيرة: أحمر
// أدوات المطبخ: أزرق
// أدوات المنزل: أخضر
// أدوات شخصية: بنفسجي
// شاشات وإلكترونيات: عنبري / برتقالي
// مكيفات وتدفئة: فيروزي / سماوي
// باقي الأقسام: ألوان مميزة وفريدة لكل قسم
function getStocktakeCategoryTheme(product) {
  const mainCat = String(product.mainCategory || '').trim();
  const subCat = String(product.category || '').trim();
  const rawCat = mainCat || subCat || 'أخرى';
  const combined = (mainCat + ' ' + subCat).toLowerCase();

  // 1. أجهزة كهربائية كبيرة -> أحمر
  if (
    combined.includes('كهربائية كبيرة') || 
    combined.includes('اجهزة كهربائية كبيرة') || 
    combined.includes('أجهزة كهربائية كبيرة') ||
    combined.includes('ثلاجات') ||
    combined.includes('غسالات') ||
    combined.includes('نشافات') ||
    combined.includes('فريزرات') ||
    combined.includes('جلايات')
  ) {
    return {
      key: 'large-appliances',
      name: mainCat || 'أجهزة كهربائية كبيرة',
      bg: '#fee2e2',          // أحمر هادئ مريح للكتابة والقراءة
      border: '#fca5a5',      // حد أحمر ناعم
      badgeBg: '#fecaca',     // خلفية الشارة
      badgeText: '#991b1b',   // نص الشارة أحمر داكن
      accent: '#dc2626',      // شريط أحمر جانبي مميز
      badgeBorder: '#ef4444'
    };
  }

  // 2. أدوات مطبخ -> أزرق
  if (
    combined.includes('مطبخ') ||
    combined.includes('أدوات مطبخ') ||
    combined.includes('ادوات مطبخ') ||
    combined.includes('عجانات') ||
    combined.includes('خلاطات') ||
    combined.includes('أفران') ||
    combined.includes('طناجر') ||
    combined.includes('قلايات') ||
    combined.includes('غلايات')
  ) {
    return {
      key: 'kitchen',
      name: mainCat || 'أدوات مطبخ',
      bg: '#e0f2fe',          // أزرق هادئ
      border: '#93c5fd',      // حد أزرق
      badgeBg: '#bae6fd',     // خلفية الشارة
      badgeText: '#075985',   // نص أزرق داكن
      accent: '#0284c7',      // شريط أزرق جانبي مميز
      badgeBorder: '#0284c7'
    };
  }

  // 3. أدوات منزل -> أخضر
  if (
    combined.includes('منزل') ||
    combined.includes('أدوات منزل') ||
    combined.includes('ادوات منزل') ||
    combined.includes('مكانس') ||
    combined.includes('مكاوي') ||
    combined.includes('مراوح')
  ) {
    return {
      key: 'home',
      name: mainCat || 'أدوات منزل',
      bg: '#dcfce7',          // أخضر هادئ
      border: '#86efac',      // حد أخضر
      badgeBg: '#bbf7d0',     // خلفية الشارة
      badgeText: '#166534',   // نص أخضر داكن
      accent: '#16a34a',      // شريط أخضر جانبي
      badgeBorder: '#16a34a'
    };
  }

  // 4. أدوات شخصية -> بنفسجي / أرجواني
  if (
    combined.includes('شخصية') ||
    combined.includes('أدوات شخصية') ||
    combined.includes('ادوات شخصية') ||
    combined.includes('سشوارات') ||
    combined.includes('حلاقة') ||
    combined.includes('ستريتر') ||
    combined.includes('عناية')
  ) {
    return {
      key: 'personal',
      name: mainCat || 'أدوات شخصية',
      bg: '#f3e8ff',          // بنفسجي هادئ
      border: '#d8b4fe',      // حد بنفسجي
      badgeBg: '#e9d5ff',     // خلفية الشارة
      badgeText: '#6b21a8',   // نص بنفسجي داكن
      accent: '#9333ea',      // شريط بنفسجي جانبي
      badgeBorder: '#9333ea'
    };
  }

  // 5. شاشات وتلفزيونات / إلكترونيات -> برتقالي / عنبري
  if (
    combined.includes('شاشات') ||
    combined.includes('تلفزيون') ||
    combined.includes('إلكترونيات') ||
    combined.includes('الكترونيات') ||
    combined.includes('سماعات')
  ) {
    return {
      key: 'screens',
      name: mainCat || 'شاشات وإلكترونيات',
      bg: '#fef3c7',          // عنبري هادئ
      border: '#fde68a',      // حد عنبري
      badgeBg: '#fde68a',     // خلفية الشارة
      badgeText: '#92400e',   // نص عنبري داكن
      accent: '#d97706',      // شريط عنبري
      badgeBorder: '#d97706'
    };
  }

  // 6. صوبات وتدفئة ومكيفات -> فيروزي / سماوي
  if (
    combined.includes('مكيف') ||
    combined.includes('تبريد') ||
    combined.includes('تدفئة') ||
    combined.includes('صوبات')
  ) {
    return {
      key: 'climate',
      name: mainCat || 'مكيفات وتدفئة',
      bg: '#cffafe',          // فيروزي فاتح
      border: '#a5f3fc',
      badgeBg: '#a5f3fc',
      badgeText: '#155e75',
      accent: '#0891b2',
      badgeBorder: '#0891b2'
    };
  }

  // 7. قسم أخرى / عام -> أصفر هادئ وواضح مع شريط عنبري
  return {
    key: 'other-yellow',
    name: rawCat || 'أخرى / عام',
    bg: '#fef9c3',          // أصفر هادئ ناعم
    border: '#fde047',      // حد أصفر ناعم
    badgeBg: '#fef08a',     // شارة صفراء
    badgeText: '#854d0e',   // نص أصفر داكن مقروء
    accent: '#ca8a04',      // شريط أصفر / عنبري بارز
    badgeBorder: '#ca8a04'
  };
}

function onStocktakeTableSizeChange() {
  const sizeSelect = document.getElementById('stocktakeTableSizeSelect');
  if (sizeSelect) {
    try {
      localStorage.setItem('stocktake_table_size', sizeSelect.value);
    } catch (e) {}
  }
  updateStocktakeSheetPreview();
}

function openStocktakeSheetModal() {
  const modal = document.getElementById('modalStocktakeSheet');
  if (!modal) return;

  // استرجاع حجم الجدول المفضل المحفوظ مسبقاً
  const sizeSelect = document.getElementById('stocktakeTableSizeSelect');
  if (sizeSelect) {
    try {
      const savedSize = localStorage.getItem('stocktake_table_size') || 'normal';
      sizeSelect.value = savedSize;
    } catch (e) {}
  }

  // تحديث قائمة الماركات في خيارات النطاق
  const brandsGroup = document.getElementById('stocktakeScopeBrandsOptgroup');
  if (brandsGroup) {
    const brands = [...new Set(state.products.map(p => p.brand || 'أخرى'))].filter(Boolean).sort();
    brandsGroup.innerHTML = brands.map(b => `<option value="brand:${escapeHtml(b)}">ماركة: ${escapeHtml(b)}</option>`).join('');
  }

  // مزامنة النطاق مع حالة البحث أو الماركة النشطة حالياً بالجرد
  const invSearchInput = document.getElementById('inventorySearchInput');
  const activeSearch = (state.inventorySearch || (invSearchInput ? invSearchInput.value : '')).trim();
  const searchOpt = document.getElementById('stocktakeScopeOptionSearch');
  const scopeSelect = document.getElementById('stocktakeScopeSelect');

  if (activeSearch) {
    if (searchOpt) {
      searchOpt.style.display = 'block';
      searchOpt.textContent = `🔍 نتائج البحث الحالي ("${activeSearch}")`;
    }
    if (scopeSelect) scopeSelect.value = 'search_results';
  } else if (state.inventoryBrand && state.inventoryBrand !== 'all') {
    if (searchOpt) searchOpt.style.display = 'none';
    if (scopeSelect) scopeSelect.value = `brand:${state.inventoryBrand}`;
  } else if (state.inventoryCategory && state.inventoryCategory !== 'all') {
    if (searchOpt) searchOpt.style.display = 'none';
    if (scopeSelect) scopeSelect.value = `cat:${state.inventoryCategory}`;
  } else {
    if (searchOpt) searchOpt.style.display = 'none';
    if (scopeSelect) scopeSelect.value = 'all';
  }

  // مزامنة الترتيب مع خيار الجرد المختار
  const sortSelect = document.getElementById('stocktakeSortSelect');
  if (sortSelect && state.inventorySort) {
    sortSelect.value = state.inventorySort;
  }

  modal.classList.add('active');
  updateStocktakeSheetPreview();
}

function closeStocktakeSheetModal() {
  const modal = document.getElementById('modalStocktakeSheet');
  if (modal) modal.classList.remove('active');
}

let currentStocktakeSheetItems = [];

function updateStocktakeSheetPreview() {
  const area = document.getElementById('printableStocktakeSheetArea');
  const scopeSelect = document.getElementById('stocktakeScopeSelect');
  const sortSelect = document.getElementById('stocktakeSortSelect');
  const sizeSelect = document.getElementById('stocktakeTableSizeSelect');
  const hideZero = document.getElementById('stocktakeHideZeroStock')?.checked;
  const includeNotes = document.getElementById('stocktakeIncludeNotesCol')?.checked ?? true;
  const summaryEl = document.getElementById('stocktakeSheetSummaryStats');

  if (!area) return;

  const scope = scopeSelect ? scopeSelect.value : 'all';
  const sortMode = sortSelect ? sortSelect.value : 'code_asc';
  const sizeMode = sizeSelect ? sizeSelect.value : (localStorage.getItem('stocktake_table_size') || 'normal');
  const sizeLabels = {
    large: 'كبير (13px خط مريح)',
    normal: 'متوسط قياسي (11.5px متوازن)',
    compact: 'مدمج (10px توفير ورق)',
    xcompact: 'مدمج جداً (8.5px أقصى استيعاب)'
  };
  const sizeLabel = sizeLabels[sizeMode] || 'متوسط (قياسي)';

  const companyName = state.settings.companyName || 'معرض رامز عطاطرة';
  const now = new Date();
  const dateStr = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;

  // تصفية المنتجات
  let products = [...state.products];
  let scopeLabel = 'كامل المخزون (جميع الأصناف)';

  if (scope === 'search_results') {
    const q = (state.inventorySearch || (document.getElementById('inventorySearchInput')?.value || '')).trim();
    if (q) {
      const qNorm = normalizeArabic(q);
      const searchWords = qNorm.split(/\s+/).filter(w => w.length > 0);
      products = products.filter(p => {
        const pNameNorm = normalizeArabic(p.name);
        const pCodeNorm = normalizeArabic(p.code);
        const pCatNorm = normalizeArabic(p.category);
        const pMainNorm = normalizeArabic(p.mainCategory);
        const pBrandNorm = normalizeArabic(p.brand);
        const pBrandArNorm = normalizeArabic(p.brandAr);
        return searchWords.every(word =>
          matchArabicTerm(pNameNorm, word) ||
          matchArabicTerm(pCodeNorm, word) ||
          matchArabicTerm(pCatNorm, word) ||
          matchArabicTerm(pMainNorm, word) ||
          matchArabicTerm(pBrandNorm, word) ||
          matchArabicTerm(pBrandArNorm, word)
        );
      });
      scopeLabel = `نتائج البحث ("${q}")`;
    }
  } else if (scope.startsWith('cat:')) {
    const cat = scope.slice(4);
    products = products.filter(p => (p.mainCategory || 'أخرى') === cat);
    scopeLabel = `قسم: ${cat}`;
  } else if (scope.startsWith('brand:')) {
    const brand = scope.slice(6);
    products = products.filter(p => (p.brand || 'أخرى') === brand);
    scopeLabel = `ماركة: ${brand}`;
  }

  // استثناء الأصناف النافدة إن تم اختياره
  if (hideZero) {
    products = products.filter(p => {
      const s = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
      return s > 0;
    });
  }

  // ترتيب الأصناف بدقة تامة
  products.sort((a, b) => {
    const stockA = state.inventoryPendingUpdates.has(a.id) ? state.inventoryPendingUpdates.get(a.id) : (a.stock || 0);
    const stockB = state.inventoryPendingUpdates.has(b.id) ? state.inventoryPendingUpdates.get(b.id) : (b.stock || 0);

    if (sortMode === 'code_asc') {
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'code_desc') {
      return String(b.code || '').localeCompare(String(a.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'qty_desc') {
      if (stockB !== stockA) return stockB - stockA;
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'qty_asc') {
      if (stockA !== stockB) return stockA - stockB;
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    } else if (sortMode === 'name_asc') {
      return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
    } else if (sortMode === 'brand_asc') {
      const bComp = String(a.brand || '').localeCompare(String(b.brand || ''));
      if (bComp !== 0) return bComp;
      return String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' });
    }
    return 0;
  });

  currentStocktakeSheetItems = products;

  const totalUnits = products.reduce((acc, p) => acc + (state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)), 0);

  if (summaryEl) {
    summaryEl.innerHTML = `عدد الأصناف: <strong>${products.length.toLocaleString('en-US')} صنف</strong> | إجمالي الكميات المسجلة: <strong>${totalUnits.toLocaleString('en-US')} قطعة</strong> | الحجم: <strong>${sizeLabel}</strong>`;
  }

  const sortLabelMap = {
    code_asc: 'رقم الصنف (تصاعدياً 1 - 9)',
    code_desc: 'رقم الصنف (تنازلياً 9 - 1)',
    qty_desc: 'الكمية الأكثر أولاً (تنازلي)',
    qty_asc: 'الكمية الأقل أولاً (تصاعدي)',
    name_asc: 'اسم الصنف (أبجدياً)',
    brand_asc: 'الماركة ثم رقم الصنف'
  };
  const sortLabel = sortLabelMap[sortMode] || 'رقم الصنف تصاعدياً';

  // تجميع الأقسام الفريدة المعروضة لإنشاء دليل ألوان الأقسام (Color Legend)
  const uniqueThemesMap = new Map();
  products.forEach(p => {
    const theme = getStocktakeCategoryTheme(p);
    const displayName = p.mainCategory || theme.name;
    if (!uniqueThemesMap.has(displayName)) {
      uniqueThemesMap.set(displayName, { ...theme, displayName });
    }
  });

  const legendItemsHtml = Array.from(uniqueThemesMap.values()).map(th => `
    <span class="stocktake-legend-pill" style="display: inline-flex; align-items: center; gap: 0.35rem; background-color: ${th.bg} !important; border: 1px solid ${th.border}; border-right: 4px solid ${th.accent} !important; color: ${th.badgeText}; font-weight: 700; padding: 2px 8px; border-radius: 4px; font-size: 0.76rem; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
      <span>${escapeHtml(th.displayName)}</span>
    </span>
  `).join('');

  const legendBarHtml = uniqueThemesMap.size > 0 ? `
    <div class="stocktake-legend-bar" style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.75rem; padding: 0.45rem 0.75rem; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 0.78rem; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
      <span style="font-weight: 800; color: #334155; display: inline-flex; align-items: center; gap: 0.3rem;">🎨 دلالة ألوان الأقسام:</span>
      ${legendItemsHtml}
    </div>
  ` : '';

  const rowsHtml = products.map((p, idx) => {
    const stock = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    const isZero = stock === 0;
    const catTheme = getStocktakeCategoryTheme(p);
    const catDisplay = p.mainCategory || p.category || catTheme.name;

    return `
      <tr class="stocktake-row cat-${catTheme.key}" style="background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
        <td style="text-align: center; font-weight: 800; width: 38px; border: 1px solid ${catTheme.border}; border-right: 4px solid ${catTheme.accent} !important; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">${idx + 1}</td>
        <td style="text-align: center; font-weight: 800; font-family: monospace, sans-serif; width: 95px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">${escapeHtml(p.code || '-')}</td>
        <td style="font-weight: 700; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; line-height: 1.35;">${escapeHtml(p.name)}</td>
        <td style="text-align: center; border: 1px solid ${catTheme.border}; width: 85px; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">${escapeHtml(p.brand || '-')}</td>
        <td style="text-align: center; border: 1px solid ${catTheme.border}; width: 110px; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
          <span class="stocktake-cat-badge" style="background-color: ${catTheme.badgeBg} !important; color: ${catTheme.badgeText} !important; border: 1px solid ${catTheme.badgeBorder} !important; font-weight: 800; padding: 2px 6px; border-radius: 4px; font-size: 0.74rem; display: inline-block; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">${escapeHtml(catDisplay)}</span>
        </td>
        <td style="text-align: center; font-weight: 800; width: 85px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color: ${isZero ? '#b91c1c' : '#0f172a'};">
          ${isZero ? '<span style="color:#dc2626; font-weight: 900;">0 (نافد)</span>' : stock}
        </td>
        <td style="text-align: center; width: 105px; border: 1.5px solid #0f172a; padding: 4px; background: #ffffff !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
          <div class="stocktake-write-box" title="خانة فارغة لكتابة الكمية الجديدة بالقلم"></div>
        </td>
        ${includeNotes ? `<td style="border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; padding: 4px 6px; width: 130px;"><div class="stocktake-notes-line"></div></td>` : ''}
      </tr>
    `;
  }).join('');

  area.innerHTML = `
    <div style="padding: 0.5rem 0.75rem; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a;">
      <!-- ترويسة الاستمارة -->
      <div class="stocktake-doc-header">
        <div>
          <div style="font-size: 1.4rem; font-weight: 900; color: #0f172a;">${escapeHtml(companyName)}</div>
          <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">نظام إدارة المستودعات والمخزون</div>
        </div>
        <div style="text-align: center;">
          <div style="font-size: 1.25rem; font-weight: 900; color: #065f46; letter-spacing: -0.2px;">استمارة كشف جرد المخزون الفعلي (تعبئة يدوية)</div>
          <div style="font-size: 0.78rem; color: #4b5563; margin-top: 2px;">مخصصة لعد الأصناف وتدوين الكمية الجديدة باليد - خالية تماماً من الأسعار ورأس المال</div>
        </div>
        <div style="text-align: left; font-size: 0.82rem; color: #475569;">
          <div>📅 تاريخ الكشف: <strong>${dateStr}</strong></div>
          <div>🔢 إجمالي الأصناف: <strong>${products.length.toLocaleString('en-US')}</strong></div>
        </div>
      </div>

      <!-- شريط معلومات الجرد -->
      <div class="stocktake-info-badges">
        <div>📦 نطاق الكشف: <strong style="color: #065f46;">${escapeHtml(scopeLabel)}</strong></div>
        <div>🔄 الترتيب: <strong>${escapeHtml(sortLabel)}</strong></div>
        <div>📊 الرصيد المسجل بالنظام: <strong>${totalUnits.toLocaleString('en-US')} قطعة</strong></div>
        <div>📐 حجم الجدول: <strong>${escapeHtml(sizeLabel)}</strong></div>
        <div style="margin-right: auto;">👤 القائم بالعد: ____________________</div>
        <div>🕵️ المشرف: ____________________</div>
      </div>

      <!-- دليل ألوان الأقسام في الكشف -->
      ${legendBarHtml}

      <!-- جدول الأصناف الملون حسب الأقسام -->
      <table class="stocktake-table size-${sizeMode}">
        <thead>
          <tr>
            <th style="width: 38px;">#</th>
            <th style="width: 95px;">رقم الصنف</th>
            <th>اسم الصنف والمواصفات</th>
            <th style="width: 85px;">الماركة</th>
            <th style="width: 110px;">القسم</th>
            <th style="width: 85px;">الكمية بالنظام</th>
            <th style="width: 105px; background: #065f46 !important; color: white;">الكمية الفعلية (الجديدة) ✍️</th>
            ${includeNotes ? '<th style="width: 130px;">ملاحظات / فروقات</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml.length > 0 ? rowsHtml : '<tr><td colspan="8" style="text-align: center; padding: 2rem; color: #64748b;">لا توجد أي أصناف مطابقة لهذا النطاق أو الفلتر</td></tr>'}
        </tbody>
      </table>

      <!-- صندوق التوقيعات والتعليمات -->
      <div class="stocktake-signatures">
        <div>توقيع الموظف الفاحص: ______________________</div>
        <div>توقيع المشرف / المدقق: ______________________</div>
        <div>تاريخ الاعتماد: _____ / _____ / 2026 م</div>
      </div>

      <div style="margin-top: 0.75rem; text-align: center; font-size: 0.75rem; color: #64748b; border-top: 1px dotted #cbd5e1; padding-top: 0.4rem;">
        📝 تعليمات: يقوم الموظف بعدّ القطع المتوفرة فعلياً وتدوين الرقم في خانة "الكمية الفعلية (الجديدة)" بالقلم، وتسليم الكشف للإدارة لإدخال الكميات الجديدة وتحديث أرصدة النظام يدوياً.
      </div>
    </div>
  `;
}

function printStocktakeSheetDoc() {
  updateStocktakeSheetPreview();
  document.body.classList.add('printing-stocktake-active');

  const cleanup = () => {
    document.body.classList.remove('printing-stocktake-active');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  // احتياطي: إلغاء التفعيل بعد 3 دقائق إن لم يطلق المتصفح afterprint
  setTimeout(cleanup, 180000);

  setTimeout(() => {
    window.print();
  }, 250);
}

// دالة مساعدة لتوليد صفحة A4 واحدة معيارية لكشف الجرد لتحويلها لـ PDF
// دالة الحساب والتوزيع الديناميكي التلقائي لكشف الجرد:
// تقوم بحساب وتعبئة كل صفحة لأقصى سعة ممكنة دون ترك فراغات ودون تجاوز حدود ورقة A4
// وتضمن تسلسلاً رقمياً مستمراً 100% بين جميع الصفحات
async function computeDynamicStocktakePages(items, globalInfo, measureWrap) {
  const pages = [];
  let curIndex = 0;
  const totalItems = items.length;

  // ارتفاع المحتوى الآمن الأقصى داخل صفحة A4 (بالبكسل عند 96 DPI)
  // الارتفاع الكلي 1122px، ونترك هامش أمان سفلي 55px للفوتر والتنفس
  const MAX_SAFE_PAGE_HEIGHT = 1065;

  while (curIndex < totalItems) {
    const isFirstPage = pages.length === 0;
    // تقدير أولي ممتلئ: 25 صنف للأولى، 29 للأخرى
    let batchSize = isFirstPage ? Math.min(25, totalItems - curIndex) : Math.min(29, totalItems - curIndex);

    // قياس الارتفاع الحقيقي في الـ DOM
    measureWrap.innerHTML = buildSingleStocktakePageHtml(
      items.slice(curIndex, curIndex + batchSize),
      {
        pageIndex: pages.length + 1,
        totalPages: 999, // مؤقت أثناء الحساب
        startIndex: curIndex + 1,
        isFirstPage,
        isLastPage: (curIndex + batchSize >= totalItems)
      },
      globalInfo
    );

    const pageEl = measureWrap.firstElementChild;
    if (pageEl) {
      pageEl.style.height = 'auto';
      pageEl.style.minHeight = 'auto';
      pageEl.style.maxHeight = 'none';
      pageEl.style.overflow = 'visible';
    }
    const tableBody = pageEl ? pageEl.querySelector('tbody') : null;

    // إذا تجاوز الارتفاع الحد الآمن، نقوم بإنقاص الصفوف الأخيرة حتى يستقر الارتفاع تماماً داخل الصفحة
    while (tableBody && tableBody.children.length > 1 && pageEl.offsetHeight > MAX_SAFE_PAGE_HEIGHT) {
      tableBody.removeChild(tableBody.lastElementChild);
      batchSize--;
    }

    const finalCount = Math.max(1, batchSize);
    pages.push(items.slice(curIndex, curIndex + finalCount));
    curIndex += finalCount;
  }

  return pages;
}

// دالة مساعدة لتوليد صفحة A4 واحدة معيارية ملونة لكشف الجرد لتحويلها لـ PDF
function buildSingleStocktakePageHtml(chunk, pageInfo, globalInfo) {
  const { pageIndex, totalPages, startIndex, isFirstPage, isLastPage } = pageInfo;
  const { companyName, dateStr, scopeLabel, sortLabel, totalUnits, includeNotes } = globalInfo;

  // توليد صفوف الأصناف بتلوين الأقسام الرسمي (أحمر، أزرق، أخضر، أصفر، بنفسجي)
  const rowsHtml = chunk.map((p, idx) => {
    const rowNum = startIndex + idx;
    const stock = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    const catTheme = getStocktakeCategoryTheme(p);
    const catDisplay = p.mainCategory || p.category || catTheme.name;

    return `
      <tr style="background-color: ${catTheme.bg} !important; height: 33px;">
        <td style="text-align: center; font-weight: 800; font-family: monospace, sans-serif; color: #0f172a; padding: 3px 2px; border: 1px solid ${catTheme.border}; border-right: 4px solid ${catTheme.accent} !important; background-color: ${catTheme.bg} !important; font-size: 11px; box-sizing: border-box;">${rowNum}</td>
        <td style="text-align: center; font-weight: 800; font-family: monospace, sans-serif; color: #0f172a; padding: 3px 2px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; font-size: 10.5px; box-sizing: border-box;">${escapeHtml(p.code || '-')}</td>
        <td style="font-weight: 700; color: #0f172a; padding: 3px 5px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; line-height: 1.25; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box;">${escapeHtml(p.name || '')}</td>
        <td style="text-align: center; color: #334155; padding: 3px 3px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box;">${escapeHtml(p.brand || 'أخرى')}</td>
        <td style="text-align: center; padding: 2.5px 2px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; box-sizing: border-box;">
          <span style="background-color: ${catTheme.badgeBg} !important; color: ${catTheme.badgeText} !important; border: 1px solid ${catTheme.badgeBorder} !important; font-weight: 800; padding: 2px 6px; border-radius: 4px; font-size: 10px; display: inline-block; white-space: nowrap;">${escapeHtml(catDisplay)}</span>
        </td>
        <td style="text-align: center; font-weight: 800; font-size: 12px; color: ${stock > 0 ? '#059669' : '#dc2626'}; padding: 3px 2px; border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; box-sizing: border-box;">${stock === 0 ? '<span style="color:#dc2626; font-weight: 900;">0 (نافد)</span>' : stock}</td>
        <td style="padding: 2.5px 3px; text-align: center; border: 1.5px solid #0f172a; background: #ffffff !important; box-sizing: border-box;">
          <div style="border: 1.5px dashed #059669; background: #ffffff; height: 22px; border-radius: 4px;"></div>
        </td>
        ${includeNotes ? `<td style="border: 1px solid ${catTheme.border}; background-color: ${catTheme.bg} !important; padding: 3px 4px; box-sizing: border-box;"><div style="border-bottom: 1px dotted #94a3b8; height: 18px;"></div></td>` : ''}
      </tr>
    `;
  }).join('');

  return `
    <div class="stocktake-pdf-single-page" style="width: 794px; min-width: 794px; max-width: 794px; height: 1122px; min-height: 1122px; max-height: 1122px; box-sizing: border-box; padding: 12px 14px; background: #ffffff; color: #0f172a; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; display: flex; flex-direction: column; justify-content: space-between; margin: 0; overflow: hidden;">
      <div>
        ${isFirstPage ? `
          <!-- ترويسة الصفحة الأولى كاملة -->
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 6px;">
            <div>
              <div style="font-size: 1.3rem; font-weight: 900; color: #0f172a; line-height: 1.1;">${escapeHtml(companyName)}</div>
              <div style="font-size: 0.76rem; color: #64748b; margin-top: 2px;">نظام إدارة المستودعات والمخزون</div>
            </div>
            <div style="text-align: center;">
              <div style="font-size: 1.15rem; font-weight: 900; color: #065f46; line-height: 1.1;">استمارة كشف جرد المخزون الفعلي (تعبئة يدوية)</div>
              <div style="font-size: 0.74rem; color: #64748b; margin-top: 2px;">خالية تماماً من الأسعار ورأس المال</div>
            </div>
            <div style="text-align: left; font-size: 0.78rem; color: #475569;">
              <div>📅 ${dateStr}</div>
              <div style="background: #f1f5f9; padding: 2px 8px; border-radius: 5px; font-weight: 800; color: #0f172a; margin-top: 2px; border: 1px solid #cbd5e1;">صفحة ${pageIndex} من ${totalPages}</div>
            </div>
          </div>

          <!-- شريط ملخص نطاق الجرد -->
          <div style="display: flex; gap: 0.5rem; justify-content: space-between; align-items: center; flex-wrap: wrap; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 8px; font-size: 0.78rem; margin-bottom: 5px;">
            <div>📦 النطاق: <strong style="color: #065f46;">${escapeHtml(scopeLabel)}</strong></div>
            <div>📊 إجمالي الأصناف: <strong>${globalInfo.totalCount} صنف</strong></div>
            <div>🔢 القطع المسجلة: <strong>${totalUnits} قطعة</strong></div>
            <div>👤 القائم بالعد: __________________</div>
            <div>🕵️ المشرف: __________________</div>
          </div>

          <!-- دليل دلالة ألوان الأقسام الرسمي (أحمر، أزرق، أخضر، أصفر، بنفسجي) -->
          <div style="display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 5px; padding: 3px 6px; font-size: 0.74rem; margin-bottom: 5px;">
            <span style="font-weight: 800; color: #334155; margin-left: 2px;">🎨 دلالة ألوان الأقسام:</span>
            <span style="background: #fee2e2; border: 1px solid #fca5a5; border-right: 3px solid #dc2626; color: #991b1b; font-weight: 700; padding: 1.5px 6px; border-radius: 3px;">أجهزة كهربائية كبيرة (أحمر)</span>
            <span style="background: #e0f2fe; border: 1px solid #93c5fd; border-right: 3px solid #0284c7; color: #075985; font-weight: 700; padding: 1.5px 6px; border-radius: 3px;">أدوات مطبخ (أزرق)</span>
            <span style="background: #dcfce7; border: 1px solid #86efac; border-right: 3px solid #16a34a; color: #166534; font-weight: 700; padding: 1.5px 6px; border-radius: 3px;">أدوات منزل (أخضر)</span>
            <span style="background: #fef3c7; border: 1px solid #fde68a; border-right: 3px solid #d97706; color: #92400e; font-weight: 700; padding: 1.5px 6px; border-radius: 3px;">شاشات وإلكترونيات / أخرى (أصفر)</span>
            <span style="background: #f3e8ff; border: 1px solid #d8b4fe; border-right: 3px solid #9333ea; color: #6b21a8; font-weight: 700; padding: 1.5px 6px; border-radius: 3px;">أدوات شخصية (بنفسجي)</span>
          </div>
        ` : `
          <!-- ترويسة مدمجة للصفحات التالية -->
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 4px; margin-bottom: 5px;">
            <div style="font-size: 1rem; font-weight: 800; color: #0f172a;">${escapeHtml(companyName)} - كشف الجرد الفعلي للموظفين (يدوي)</div>
            <div style="display: flex; gap: 0.75rem; align-items: center; font-size: 0.78rem; color: #475569;">
              <div>📅 ${dateStr}</div>
              <div style="background: #f1f5f9; padding: 2px 8px; border-radius: 4px; font-weight: 800; color: #0f172a; border: 1px solid #cbd5e1;">صفحة ${pageIndex} من ${totalPages}</div>
            </div>
          </div>
        `}

        <!-- جدول الأصناف المقسم والمضبوط هندسياً بنسبة 100% بدون أي قص -->
        <table style="width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11.5px; margin-top: 2px; box-sizing: border-box;">
          <thead>
            <tr style="background: #0f172a; color: #ffffff; height: 32px;">
              <th style="width: 34px; padding: 4px 2px; border: 1px solid #334155; text-align: center; box-sizing: border-box; font-size: 11px;">#</th>
              <th style="width: 82px; padding: 4px 2px; border: 1px solid #334155; text-align: center; box-sizing: border-box; font-size: 11px;">الكود</th>
              <th style="padding: 4px 6px; border: 1px solid #334155; text-align: right; box-sizing: border-box; font-size: 11.5px;">اسم الصنف والمواصفات</th>
              <th style="width: 80px; padding: 4px 2px; border: 1px solid #334155; text-align: center; box-sizing: border-box; font-size: 11px;">الماركة</th>
              <th style="width: 104px; padding: 4px 2px; border: 1px solid #334155; text-align: center; box-sizing: border-box; font-size: 11px;">القسم</th>
              <th style="width: 60px; padding: 4px 2px; border: 1px solid #334155; text-align: center; box-sizing: border-box; font-size: 11px;">الكمية</th>
              <th style="width: 84px; padding: 4px 2px; border: 1px solid #334155; background: #065f46; color: #ffffff; text-align: center; box-sizing: border-box; font-size: 11px;">الكمية الفعلية ✍️</th>
              ${includeNotes ? '<th style="width: 82px; padding: 4px 2px; border: 1px solid #334155; text-align: center; box-sizing: border-box; font-size: 11px;">ملاحظات</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div>
        ${isLastPage ? `
          <div style="display: flex; justify-content: space-around; border: 1.5px solid #cbd5e1; border-radius: 6px; padding: 5px; font-size: 0.78rem; margin-top: 4px; background: #f8fafc;">
            <div>توقيع الموظف الفاحص: ______________________</div>
            <div>توقيع المشرف / المدقق: ______________________</div>
            <div>تاريخ الاعتماد: _____ / _____ / 2026 م</div>
          </div>
        ` : ''}
        <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.72rem; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 3px; margin-top: 4px;">
          <span>معرض رامز عطاطرة - استمارة كشف الجرد الفعلي للموظفين (يدوي)</span>
          <span>صفحة ${pageIndex} من ${totalPages}</span>
        </div>
      </div>
    </div>
  `;
}

// ⬇️ تحميل كشف الجرد اليدوي بصيغة PDF مباشرة على الجهاز بنظام الصفحات المستقلة الآمن
let _isPdfDownloadCancelled = false;
function cancelPdfProgress() {
  _isPdfDownloadCancelled = true;
  const modal = document.getElementById('modalPdfProgress');
  if (modal) modal.style.display = 'none';
  showToast('تم إلغاء عملية تحميل ملف PDF', 'warning');
}

// ⬇️ تحميل كشف الجرد اليدوي بصيغة PDF مع عداد نسبة التحميل الحية (0% - 100%)
async function downloadStocktakeSheetPdf() {
  if (!currentStocktakeSheetItems || currentStocktakeSheetItems.length === 0) {
    if (typeof updateStocktakeSheetPreview === 'function') {
      updateStocktakeSheetPreview();
    }
  }
  const items = (currentStocktakeSheetItems && currentStocktakeSheetItems.length > 0) ? currentStocktakeSheetItems : state.products;
  if (!items || items.length === 0) {
    showToast('لا توجد أصناف لتصديرها كـ PDF', 'warning');
    return;
  }

  _isPdfDownloadCancelled = false;

  const progressModal = document.getElementById('modalPdfProgress');
  const percentText = document.getElementById('pdfProgressPercentText');
  const barFill = document.getElementById('pdfProgressBarFill');
  const statusText = document.getElementById('pdfProgressStatusText');

  if (progressModal) {
    progressModal.style.display = 'flex';
    if (percentText) percentText.textContent = '0%';
    if (barFill) barFill.style.width = '0%';
    if (statusText) statusText.textContent = 'جاري إعداد محرك التوليد والصفحات...';
  }

  const btn = document.getElementById('btnDownloadStocktakePdf');
  const btnQuick = document.getElementById('btnStocktakeDownloadPdfQuick');
  if (btn) { btn.disabled = true; btn.style.opacity = '0.7'; }
  if (btnQuick) { btnQuick.disabled = true; btnQuick.style.opacity = '0.7'; }

  const now = new Date();
  const dateFormatted = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
  const fileName = `كشف_جرد_الموظفين_${dateFormatted}.pdf`;

  try {
    const scopeSelect = document.getElementById('stocktakeScopeSelect');
    const sortSelect = document.getElementById('stocktakeSortSelect');
    const includeNotes = document.getElementById('stocktakeIncludeNotesCol')?.checked ?? true;

    const scopeLabel = scopeSelect && scopeSelect.options[scopeSelect.selectedIndex] ? scopeSelect.options[scopeSelect.selectedIndex].text : 'كامل المخزون';
    const sortMode = sortSelect ? sortSelect.value : 'code_asc';
    const sortLabelMap = {
      code_asc: 'رقم الصنف (تصاعدياً)',
      code_desc: 'رقم الصنف (تنازلياً)',
      qty_desc: 'الكمية الأكثر أولاً',
      qty_asc: 'الكمية الأقل أولاً',
      name_asc: 'اسم الصنف (أبجدياً)',
      brand_asc: 'الماركة ثم رقم الصنف'
    };
    const sortLabel = sortLabelMap[sortMode] || 'رقم الصنف تصاعدياً';
    const totalUnits = items.reduce((acc, p) => acc + (state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)), 0);

    const globalInfo = {
      companyName: state.settings.companyName || 'معرض رامز عطاطرة',
      dateStr: dateFormatted,
      scopeLabel,
      sortLabel,
      totalCount: items.length.toLocaleString('en-US'),
      totalUnits: totalUnits.toLocaleString('en-US'),
      includeNotes
    };

    // حاوية مؤقتة داخل حدود الـ Viewport (top:0, left:0) لضمان دقة قياس html2canvas والـ DOM
    let pageRenderWrap = document.createElement('div');
    pageRenderWrap.style.position = 'fixed';
    pageRenderWrap.style.left = '0';
    pageRenderWrap.style.top = '0';
    pageRenderWrap.style.width = '794px';
    pageRenderWrap.style.minWidth = '794px';
    pageRenderWrap.style.maxWidth = '794px';
    pageRenderWrap.style.height = '1122px';
    pageRenderWrap.style.minHeight = '1122px';
    pageRenderWrap.style.maxHeight = '1122px';
    pageRenderWrap.style.boxSizing = 'border-box';
    pageRenderWrap.style.margin = '0';
    pageRenderWrap.style.padding = '0';
    pageRenderWrap.style.overflow = 'hidden';
    pageRenderWrap.style.zIndex = '99999';
    pageRenderWrap.style.pointerEvents = 'none';
    pageRenderWrap.style.opacity = '0.001';
    pageRenderWrap.style.background = '#ffffff';
    document.body.appendChild(pageRenderWrap);

    // تهيئة كائن jsPDF المستقل والموثوق
    let pdf = null;
    try {
      pdf = await getJsPdfInstance({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    } catch (pdfInitErr) {
      console.error('Failed to initialize jsPDF:', pdfInitErr);
      throw new Error('تعذر تهيئة محرك PDF: ' + (pdfInitErr.message || pdfInitErr));
    }

    // حساب وتوزيع الصفحات ديناميكياً وأوتوماتيكياً لملء كل صفحة بالكامل دون قص أو فراغات
    if (statusText) statusText.textContent = 'جاري قياس وتوزيع الأصناف ديناميكياً على الصفحات...';
    const pages = await computeDynamicStocktakePages(items, globalInfo, pageRenderWrap);
    const totalPages = pages.length;

    let runningIndex = 1;
    for (let pIdx = 0; pIdx < totalPages; pIdx++) {
      if (_isPdfDownloadCancelled) {
        if (pageRenderWrap && pageRenderWrap.parentNode) pageRenderWrap.parentNode.removeChild(pageRenderWrap);
        return;
      }

      const chunk = pages[pIdx];
      const startNum = runningIndex;
      const endNum = runningIndex + chunk.length - 1;

      const currentPercent = Math.round(((pIdx) / totalPages) * 100);
      if (percentText) percentText.textContent = `${currentPercent}%`;
      if (barFill) barFill.style.width = `${currentPercent}%`;
      if (statusText) {
        statusText.textContent = `جاري إنشاء صفحة ${pIdx + 1} من ${totalPages} (الأصناف ${startNum} إلى ${endNum})...`;
      }

      const isFirst = pIdx === 0;
      const isLast = pIdx === totalPages - 1;

      pageRenderWrap.innerHTML = buildSingleStocktakePageHtml(chunk, {
        pageIndex: pIdx + 1,
        totalPages,
        startIndex: runningIndex,
        isFirstPage: isFirst,
        isLastPage: isLast
      }, globalInfo);

      runningIndex += chunk.length;

      // انتظار بسيط لضمان انتهاء المتصفح من رندرة الصفحة والخطوط بدقة
      await new Promise(r => setTimeout(r, 45));

      const pageEl = pageRenderWrap.firstElementChild;
      const pageWorker = html2pdf().set({
        image: { type: 'jpeg', quality: 0.96 },
        html2canvas: {
          scale: 1.5,
          foreignObjectRendering: true,
          useCORS: true,
          letterRendering: false,
          backgroundColor: '#ffffff',
          width: 794,
          height: 1122,
          windowWidth: 794,
          windowHeight: 1122,
          x: 0,
          y: 0,
          scrollX: 0,
          scrollY: 0,
          onclone: function(clonedDoc) {
            clonedDoc.documentElement.style.direction = 'ltr';
            clonedDoc.body.style.width = '794px';
            clonedDoc.body.style.minWidth = '794px';
            clonedDoc.body.style.maxWidth = '794px';
            clonedDoc.body.style.margin = '0';
            clonedDoc.body.style.padding = '0';
            clonedDoc.body.style.direction = 'ltr';
            const overlays = clonedDoc.querySelectorAll('.html2pdf__overlay');
            overlays.forEach(o => {
              o.style.left = '0';
              o.style.top = '0';
              o.style.width = '794px';
              o.style.margin = '0';
              o.style.padding = '0';
            });
            const containers = clonedDoc.querySelectorAll('.html2pdf__container');
            containers.forEach(c => {
              c.style.left = '0';
              c.style.top = '0';
              c.style.width = '794px';
              c.style.margin = '0';
              c.style.padding = '0';
              c.style.direction = 'rtl';
            });
          }
        }
      }).from(pageEl);

      await pageWorker.toCanvas();
      const canvas = await pageWorker.get('canvas');
      const imgData = canvas.toDataURL('image/jpeg', 0.92);

      if (pIdx === 0) {
        pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
      } else {
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
      }
    }

    if (pageRenderWrap && pageRenderWrap.parentNode) {
      pageRenderWrap.parentNode.removeChild(pageRenderWrap);
    }

    // اكتمال التحميل 100%
    if (percentText) percentText.textContent = '100%';
    if (barFill) barFill.style.width = '100%';
    if (statusText) statusText.textContent = `🎉 تم تجهيز الملف بالكامل 100% (${totalPages} صفحة)! جاري بدء التنزيل...`;

    await new Promise(r => setTimeout(r, 400));

    // حفظ وتنزيل ملف PDF كاملاً على الجهاز
    try {
      pdf.save(fileName);
    } catch (saveErr) {
      console.warn('pdf.save failed, falling back to blob trigger:', saveErr);
      const pdfBlob = pdf.output('blob');
      const blobUrl = URL.createObjectURL(pdfBlob);
      const dlLink = document.createElement('a');
      dlLink.href = blobUrl;
      dlLink.download = fileName;
      document.body.appendChild(dlLink);
      dlLink.click();
      setTimeout(() => {
        if (dlLink.parentNode) dlLink.parentNode.removeChild(dlLink);
        URL.revokeObjectURL(blobUrl);
      }, 5000);
    }
    showToast(`🎉 تم تحميل كشف الجرد PDF (${totalPages} صفحة) على جهازك بنجاح!`, 'success');

    // إغلاق نافذة التقدم بعد ثانية واحدة
    setTimeout(() => {
      if (progressModal) progressModal.style.display = 'none';
    }, 1200);

  } catch (err) {
    console.error('downloadStocktakeSheetPdf error:', err);
    if (statusText) {
      statusText.style.color = '#dc2626';
      statusText.style.background = '#fef2f2';
      statusText.style.borderColor = '#fca5a5';
      statusText.textContent = '❌ حدث خطأ أثناء التوليد: ' + (err.message || err);
    }
    showToast('حدث خطأ أثناء إنشاء ملف PDF: ' + (err.message || err), 'error');
  } finally {
    if (typeof pageRenderWrap !== 'undefined' && pageRenderWrap && pageRenderWrap.parentNode) {
      pageRenderWrap.parentNode.removeChild(pageRenderWrap);
    }
    if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
    if (btnQuick) { btnQuick.disabled = false; btnQuick.style.opacity = '1'; }
  }
}

function exportStocktakeToExcel() {
  const items = currentStocktakeSheetItems.length > 0 ? currentStocktakeSheetItems : state.products;
  if (!items || items.length === 0) {
    showToast('لا توجد أصناف لتصديرها', 'warning');
    return;
  }

  // بناء ملف CSV متوافق مع Excel باللغة العربية بترميز UTF-8 مع BOM
  const headers = ['#', 'رقم الصنف (الكود)', 'اسم الصنف', 'الماركة', 'القسم', 'الكمية الحالية بالنظام', 'الكمية الفعلية الجديدة (للتعبئة اليدوية)', 'ملاحظات'];
  const rows = items.map((p, idx) => {
    const stock = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    return [
      idx + 1,
      `"${String(p.code || '').replace(/"/g, '""')}"`,
      `"${String(p.name || '').replace(/"/g, '""')}"`,
      `"${String(p.brand || '').replace(/"/g, '""')}"`,
      `"${String(p.mainCategory || p.category || '').replace(/"/g, '""')}"`,
      stock,
      '', // عمود فارغ للكمية الجديدة
      ''  // عمود فارغ للملاحظات
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const now = new Date();
  a.href = url;
  a.download = `كشف_جرد_المخزون_الفعلي_${now.getDate()}-${now.getMonth()+1}-${now.getFullYear()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('تم تصدير كشف الجرد للإكسل بنجاح', 'success');
}

// إرسال استمارة كشف الجرد الفعلي للموظفين (يدوي) إلى تيليجرام (PDF أو Excel)
async function sendStocktakeSheetToTelegram(format = 'auto') {
  const modal = document.getElementById('modalStocktakeSheet');
  const printableArea = document.getElementById('printableStocktakeSheetArea');
  if (!modal || !modal.classList.contains('active')) {
    openStocktakeSheetModal();
  }

  const items = currentStocktakeSheetItems.length > 0 ? currentStocktakeSheetItems : state.products;
  if (!items || items.length === 0) {
    showToast('لا توجد أصناف في الكشف لإرسالها', 'warning');
    return;
  }

  const btnQuick = document.getElementById('btnStocktakeTelegramQuick');
  const btnFooter = document.getElementById('btnStocktakeTelegramFooter');
  const btnExcelQuick = document.getElementById('btnStocktakeTelegramExcelQuick');
  const btnExcelFooter = document.getElementById('btnStocktakeTelegramExcelFooter');
  
  if (btnQuick) btnQuick.disabled = true;
  if (btnFooter) btnFooter.disabled = true;
  if (btnExcelQuick) btnExcelQuick.disabled = true;
  if (btnExcelFooter) btnExcelFooter.disabled = true;

  const sizeSelect = document.getElementById('stocktakeTableSizeSelect');
  const sizeMode = sizeSelect ? sizeSelect.value : (localStorage.getItem('stocktake_table_size') || 'normal');
  const sizeLabels = {
    large: 'كبير (13px)',
    normal: 'متوسط قياسي (11.5px)',
    compact: 'مدمج (10px)',
    xcompact: 'مدمج جداً (8.5px)'
  };
  const sizeLabel = sizeLabels[sizeMode] || 'متوسط (قياسي)';

  const scopeSelect = document.getElementById('stocktakeScopeSelect');
  const scopeLabel = scopeSelect && scopeSelect.options[scopeSelect.selectedIndex] ? scopeSelect.options[scopeSelect.selectedIndex].text : 'كامل المخزون';

  // إذا تم طلب الإكسل مباشرة → أرسل Excel دائماً
  // إذا كان format=auto وعدد الأصناف كبير → تحويل تلقائي لـ Excel لمنع تجمد المتصفح
  // إذا كان format=pdf → احترم اختيار المستخدم وأرسل PDF دائماً بغض النظر عن الحجم
  const isLargeSet = items.length > 150;
  const shouldSendExcel = format === 'excel' || (format === 'auto' && isLargeSet);
  console.log('[Stocktake] format=', format, '| items=', items.length, '| shouldSendExcel=', shouldSendExcel);

  if (shouldSendExcel) {
    showToast('جاري تجهيز كشف الجرد Excel وإرساله مباشرة لتيليجرام...', 'info');

    try {
      const res = await fetch('/api/inventory/send-stocktake-excel-telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map(p => ({
            code: p.code,
            name: p.name,
            brand: p.brand,
            mainCategory: p.mainCategory,
            category: p.category,
            stock: state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)
          })),
          scopeLabel,
          sizeLabel
        })
      });

      const data = await res.json();
      if (data.success) {
        showToast('✈️ تم إرسال كشف الجرد للموظفين بصيغة Excel بنجاح إلى تيليجرام!', 'success');
      } else {
        showToast('تعذر الإرسال إلى تيليجرام: ' + (data.error || 'خطأ غير معروف'), 'error');
      }
    } catch (err) {
      console.error('sendStocktakeSheetExcel error:', err);
      showToast('حدث خطأ أثناء إرسال ملف الإكسل لتيليجرام: ' + (err.message || err), 'error');
    } finally {
      if (btnQuick) btnQuick.disabled = false;
      if (btnFooter) btnFooter.disabled = false;
      if (btnExcelQuick) btnExcelQuick.disabled = false;
      if (btnExcelFooter) btnExcelFooter.disabled = false;
    }
    return;
  }

  // إرسال كشف الجرد بصيغة PDF (للأقسام المحددة أو عند الطلب)
  showToast('جاري تجهيز استمارة كشف الجرد الملونة بصيغة PDF وإرسالها لتيليجرام...', 'info');
  try {
    const now = new Date();
    const dateFormatted = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
    const fileName = `كشف_جرد_الموظفين_يدوي_${dateFormatted}_${Date.now().toString().slice(-4)}.pdf`;

    const html = printableArea ? printableArea.innerHTML : '';
    if (!html) {
      showToast('تعذر استخراج بيانات الاستمارة', 'error');
      return;
    }

    const blob = await generatePdfBlobFromHtml(html, fileName, {
      orientation: 'portrait',
      margin: 4
    });

    const totalUnits = items.reduce((acc, p) => acc + (state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)), 0);

    const caption = 
`📋 <b>استمارة كشف جرد المخزون للموظفين (تعبئة يدوية)</b>
🏢 <b>${state.settings.companyName || 'معرض رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
📦 <b>النطاق:</b> ${scopeLabel}
🔢 <b>عدد الأصناف:</b> <b>${items.length.toLocaleString('en-US')} صنف</b>
📊 <b>إجمالي القطع المسجلة بالنظام:</b> <b>${totalUnits.toLocaleString('en-US')} قطعة</b>
📐 <b>حجم الجدول:</b> ${sizeLabel}
🎨 <b>التلوين:</b> ملون حسب الأقسام (أجهزة كهربائية، أدوات مطبخ، أدوات منزل، أدوات شخصية)
🕐 <b>التاريخ والوقت:</b> ${formatAppDateTime(now)}
<i>📎 مرفق ملف الاستمارة الملونة بصيغة PDF جاهزة للطباعة والتوزيع على الموظفين لبدء الجرد اليدوي.</i>`;

    const res = await sendPdfDocumentToTelegram(blob, fileName, caption);
    if (res && res.success) {
      showToast('✈️ تم إرسال كشف الجرد للموظفين بنجاح إلى تيليجرام!', 'success');
    } else {
      showToast('تعذر الإرسال إلى تيليجرام: ' + (res?.error || 'خطأ غير معروف'), 'error');
    }
  } catch (err) {
    console.error('sendStocktakeSheetToTelegram error:', err);
    showToast('حدث خطأ أثناء تصدير وإرسال استمارة الجرد: ' + (err.message || err), 'error');
  } finally {
    if (btnQuick) btnQuick.disabled = false;
    if (btnFooter) btnFooter.disabled = false;
    if (btnExcelQuick) btnExcelQuick.disabled = false;
    if (btnExcelFooter) btnExcelFooter.disabled = false;
  }
}

async function sendCurrentInventoryReportTelegram() {
  const items = currentInventoryReportItems.length > 0 ? currentInventoryReportItems : state.products;
  const searchQuery = (state.inventorySearch || document.getElementById('inventorySearchInput')?.value || '').trim();
  const cur = state.settings.currency || 'شيكل';

  let totalUnits = 0;
  let totalCapital = 0;
  let zeroCount = 0;

  items.forEach(p => {
    const s = state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0);
    const cost = parseFloat(p.costPrice) || 0;
    totalUnits += s;
    totalCapital += s * cost;
    if (s === 0) zeroCount++;
  });

  const payload = {
    title: searchQuery ? `تقرير نتائج البحث بالجرد: "${searchQuery}"` : 'تقرير جرد المخزون ورأس المال',
    searchQuery: searchQuery || null,
    category: state.inventoryCategory,
    brand: state.inventoryBrand,
    summary: {
      count: items.length,
      totalUnits,
      totalCapital,
      zeroCount
    },
    items: items.map(p => ({
      code: p.code,
      name: p.name,
      stock: state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0),
      costPrice: p.costPrice
    }))
  };

  showToast('جاري إرسال التقرير لتيليجرام...', 'info');

  try {
    const res = await fetch('/api/inventory/send-report-telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast('✈️ تم إرسال تقرير نتائج الجرد لتيليجرام بنجاح! جاري إرفاق ملف الـ PDF...', 'success');
      // إرفاق ملف PDF للتقرير أيضاً لضمان تضمين الملف في تيليجرام
      try {
        await generateAndSendInventoryPdfToTelegram();
      } catch (pdfErr) {
        console.warn('Auto PDF attachment for inventory report error:', pdfErr);
      }
    } else {
      showToast(data.error || 'فشل إرسال التقرير لتيليجرام', 'error');
    }
  } catch (err) {
    showToast('تعذر الاتصال بالخادم لإرسال التقرير لتيليجرام', 'error');
  }
}

// إرسال ملف PDF لجرد المخزون الفعلي إلى تيليجرام
async function generateAndSendInventoryPdfToTelegram() {
  const modal = document.getElementById('inventoryReportModal');
  const printableArea = document.getElementById('printableInventoryReportArea');
  if (!modal || !modal.classList.contains('active')) {
    openInventoryReportModal();
  }

  showToast('جاري إنشاء ملف PDF لجرد المخزون وإرساله لتيليجرام...', 'info');

  try {
    const html = printableArea ? printableArea.innerHTML : '';
    if (!html) {
      showToast('تعذر استخراج بيانات التقرير', 'error');
      return;
    }
    const fileName = `تقرير_جرد_${Date.now()}.pdf`;
    const blob = await generatePdfBlobFromHtml(html, fileName);

    const cur = state.settings.currency || 'شيكل';
    const items = currentInventoryReportItems.length > 0 ? currentInventoryReportItems : state.products;
    const totalUnits = items.reduce((acc, p) => acc + (state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)), 0);
    const totalCapital = items.reduce((acc, p) => acc + (state.inventoryPendingUpdates.has(p.id) ? state.inventoryPendingUpdates.get(p.id) : (p.stock || 0)) * (parseFloat(p.costPrice) || 0), 0);

    const caption = 
`📄 <b>تقرير جرد المخزون ورأس المال (ملف PDF معتمد)</b>
🏢 <b>${state.settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
🔍 <b>النطاق:</b> ${currentInventoryReportScope || 'كامل المخزون'}
📦 <b>الأصناف بالتقرير:</b> <b>${items.length} صنف</b>
🔢 <b>إجمالي القطع:</b> <b>${totalUnits.toLocaleString('en-US')} قطعة</b>
💰 <b>إجمالي رأس المال:</b> <b>${totalCapital.toLocaleString('en-US')} ${cur}</b>
🕐 <b>الوقت:</b> ${formatAppDateTime(new Date())}
<i>📎 مرفق كشف الجرد التفصيلي الكامل بصيغة PDF جاهز للطباعة والتدقيق.</i>`;

    const res = await sendPdfDocumentToTelegram(blob, fileName, caption);
    if (res.success) {
      showToast('✈️ تم إرسال ملف الـ PDF لجرد المخزون بنجاح إلى تيليجرام!', 'success');
    } else {
      showToast(`تعذر الإرسال لتيليجرام: ${res.error || 'خطأ غير معروف'}`, 'error');
    }
  } catch (err) {
    showToast('حدث خطأ أثناء تصدير وإرسال الـ PDF', 'error');
  }
}

// بناء كشف رسمي للتقرير المالي وحساب الأرباح بصيغة PDF
function buildPrintableFinancialReportHtml() {
  const cur = state.settings.currency || 'شيكل';
  const periodText = document.getElementById('dashCurrentPeriodBadge')?.textContent || 'كل الأوقات';
  const nowStr = formatAppDateTime(new Date());

  const stats = state.lastDashboardStats;
  let totalSales = 0;
  let totalCost = 0;
  let totalProfit = 0;
  let cashSales = 0;
  let cashInvoicesCount = 0;
  let installmentSales = 0;
  let installmentsCount = 0;
  let installmentsDownPayments = 0;
  let installmentsRemaining = 0;
  let salesInvoicesCount = 0;
  let purchaseInvoicesCount = 0;
  let totalPurchases = 0;
  let receivedVouchersTotal = 0;
  let receivedVouchersCount = 0;
  let purchasesBySupplier = [];

  if (stats) {
    totalSales = stats.totalSales || 0;
    totalCost = stats.totalCost || 0;
    totalProfit = stats.totalProfit || 0;
    cashSales = stats.cashSales || 0;
    cashInvoicesCount = stats.cashInvoicesCount || 0;
    installmentSales = stats.installmentsTotal || 0;
    installmentsCount = stats.installmentsCount || 0;
    installmentsDownPayments = stats.installmentsDownPayments || 0;
    installmentsRemaining = stats.installmentsRemaining || 0;
    salesInvoicesCount = stats.salesInvoicesCount || 0;
    purchaseInvoicesCount = stats.purchaseInvoicesCount || 0;
    totalPurchases = stats.totalPurchases || 0;
    receivedVouchersTotal = stats.receivedVouchersTotal || 0;
    receivedVouchersCount = stats.receivedVouchersCount || 0;
    purchasesBySupplier = stats.purchasesBySupplier || [];
  } else {
    const invoices = state.invoices || [];
    const salesInvoices = invoices.filter(i => isSalesInvoiceRecord(i));
    const purchaseInvoices = invoices.filter(i => i.invoiceType === 'purchase' || i.typeCode === 'H');
    salesInvoicesCount = salesInvoices.length;
    purchaseInvoicesCount = purchaseInvoices.length;

    salesInvoices.forEach(i => {
      const amount = Number(i.summary?.totalAmount ?? i.totalAmount) || 0;
      const cost = Number(i.summary?.totalCost ?? i.totalCost) || 0;
      const profit = Number(i.summary?.totalProfit ?? (amount - cost)) || 0;
      totalSales += amount;
      totalCost += cost;
      totalProfit += profit;
      if (i.paymentMethod === 'installments' || i.paymentMethod === 'credit') {
        installmentSales += amount;
        installmentsCount++;
      } else if (i.paymentMethod !== 'check' && i.paymentMethod !== 'mixed' && !(Number(i.checkAmount) > 0)) {
        cashSales += amount;
        cashInvoicesCount++;
      }
    });
    purchaseInvoices.forEach(p => {
      totalPurchases += Number(p.summary?.totalAmount ?? p.totalAmount) || 0;
    });
    (state.receipts || []).filter(r => r.voucherType !== 'payment' && r.typeCode !== 'P').forEach(r => {
      receivedVouchersTotal += parseFloat(r.amount) || 0;
      receivedVouchersCount++;
    });
  }

  const profitMargin = totalSales > 0 ? ((totalProfit / totalSales) * 100).toFixed(1) : 0;

  let totalStockCapital = stats ? (stats.totalInventoryCapital || 0) : 0;
  let totalStockUnits = stats ? (stats.totalStockUnits || 0) : 0;
  if (!stats) {
    state.products.forEach(p => {
      const s = parseInt(p.stock) || 0;
      totalStockUnits += s;
      totalStockCapital += s * (parseFloat(p.costPrice) || 0);
    });
  }

  const topSuppliersHtml = purchasesBySupplier.length > 0 ? `
    <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 1rem; background: #ffffff; margin-bottom: 1.5rem;">
      <h3 style="font-size: 0.95rem; font-weight: 800; margin: 0 0 0.75rem 0; color: #0f172a;">🏢 المشتريات حسب المورد (${purchasesBySupplier.length} مورد):</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
        <thead>
          <tr style="background: #f8fafc; border-bottom: 1px solid #cbd5e1;">
            <th style="padding: 0.45rem; text-align: right;">المورد</th>
            <th style="padding: 0.45rem; text-align: center;">الفواتير</th>
            <th style="padding: 0.45rem; text-align: left;">إجمالي المشتريات</th>
          </tr>
        </thead>
        <tbody>
          ${purchasesBySupplier.slice(0, 12).map(s => `
            <tr style="border-bottom: 1px solid #f1f5f9;">
              <td style="padding: 0.4rem;">${escapeHtml(s.supplierName || 'مورد')}</td>
              <td style="padding: 0.4rem; text-align: center;">${s.invoicesCount || 0}</td>
              <td style="padding: 0.4rem; text-align: left; font-weight: 700;">${Math.round(s.totalPurchases || 0).toLocaleString('en-US')} ${cur}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  return `
    <div style="padding: 2rem; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.6; border: 2px solid #0f172a; border-radius: 8px;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 1rem; margin-bottom: 1.5rem;">
        <div>
          <h1 style="font-size: 1.6rem; font-weight: 900; margin: 0; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h1>
          <div style="font-size: 0.9rem; color: #475569;">تقرير مالي رسمي للأرباح والمبيعات والسندات والموردين ورأس المال</div>
        </div>
        <div style="text-align: left;">
          <div style="font-size: 1rem; font-weight: 800; color: #2563eb;">${escapeHtml(periodText)}</div>
          <div style="font-size: 0.8rem; color: #64748b;">تاريخ الإصدار: ${nowStr}</div>
        </div>
      </div>

      <!-- بطاقات المؤشرات المالية الرئيسية -->
      <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-bottom: 1.5rem;">
        <div style="background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 1rem;">
          <div style="font-size: 0.82rem; color: #64748b;">إجمالي المبيعات (الإيرادات)</div>
          <div style="font-size: 1.4rem; font-weight: 900; color: #0f172a; margin-top: 0.25rem;">${Math.round(totalSales).toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.75rem; color: #64748b; margin-top: 0.2rem;">عدد فواتير البيع: ${salesInvoicesCount}</div>
        </div>

        <div style="background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 1rem;">
          <div style="font-size: 0.82rem; color: #64748b;">تكلفة البضاعة المباعة (رأس المال)</div>
          <div style="font-size: 1.4rem; font-weight: 900; color: #475569; margin-top: 0.25rem;">${Math.round(totalCost).toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.75rem; color: #64748b; margin-top: 0.2rem;">التكلفة الفعلية للأصناف المباعة</div>
        </div>

        <div style="background: #ecfdf5; border: 1.5px solid #a7f3d0; border-radius: 8px; padding: 1rem;">
          <div style="font-size: 0.82rem; color: #047857;">صافي الأرباح المحققة</div>
          <div style="font-size: 1.4rem; font-weight: 900; color: #059669; margin-top: 0.25rem;">${Math.round(totalProfit).toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.75rem; color: #047857; font-weight: 700; margin-top: 0.2rem;">نسبة هامش الربح: ${profitMargin}%</div>
        </div>
      </div>

      <!-- تفصيل المبيعات والسندات والمخزون -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1.5rem;">
        <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 1rem; background: #ffffff;">
          <h3 style="font-size: 0.95rem; font-weight: 800; margin: 0 0 0.75rem 0; color: #0f172a;">💳 تفصيل المبيعات والسندات:</h3>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid #f1f5f9;">
            <span>💵 فواتير الدفع الكاش لوحدها (${cashInvoicesCount} فاتورة):</span>
            <strong>${Math.round(cashSales).toLocaleString('en-US')} ${cur}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid #f1f5f9;">
            <span>⏳ مبيعات الأقساط (${installmentsCount} فاتورة):</span>
            <strong>${Math.round(installmentSales).toLocaleString('en-US')} ${cur}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid #f1f5f9;">
            <span>⌛ المتبقي من الأقساط للتحصيل:</span>
            <strong>${Math.round(installmentsRemaining).toLocaleString('en-US')} ${cur}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid #f1f5f9;">
            <span>📥 السندات المقبوضة (${receivedVouchersCount} سند قبض):</span>
            <strong style="color: #7c3aed;">${Math.round(receivedVouchersTotal).toLocaleString('en-US')} ${cur}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0;">
            <span>📦 إجمالي المشتريات (${purchaseInvoicesCount} فاتورة):</span>
            <strong>${Math.round(totalPurchases).toLocaleString('en-US')} ${cur}</strong>
          </div>
        </div>

        <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 1rem; background: #ffffff;">
          <h3 style="font-size: 0.95rem; font-weight: 800; margin: 0 0 0.75rem 0; color: #0f172a;">📦 القيمة الحالية للمخزون:</h3>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid #f1f5f9;">
            <span>عدد الأصناف الإجمالي:</span>
            <strong>${state.products.length} صنف</strong>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; border-bottom: 1px solid #f1f5f9;">
            <span>إجمالي القطع المتوفرة:</span>
            <strong>${totalStockUnits.toLocaleString('en-US')} قطعة</strong>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 0.4rem 0; font-weight: 800; color: #047857;">
            <span>إجمالي رأس المال بالمخزن:</span>
            <strong>${Math.round(totalStockCapital).toLocaleString('en-US')} ${cur}</strong>
          </div>
        </div>
      </div>

      ${topSuppliersHtml}

      <div style="margin-top: 2rem; border-top: 1.5px solid #0f172a; padding-top: 1rem; display: flex; justify-content: space-between; font-size: 0.85rem; color: #475569;">
        <div>توقيع المدير المالي: _________________</div>
        <div>اعتماد الإدارة: _________________</div>
        <div>نظام إدارة المبيعات والمخزون</div>
      </div>
    </div>
  `;
}

// تحميل التقرير المالي PDF
async function downloadFinancialReportPdf() {
  showToast('جاري تجهيز التقرير المالي بصيغة PDF...', 'info');
  try {
    const html = buildPrintableFinancialReportHtml();
    const fileName = `التقرير_المالي_${Date.now()}.pdf`;
    const blob = await generatePdfBlobFromHtml(html, fileName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('تم تحميل التقرير المالي PDF بنجاح', 'success');
  } catch (err) {
    showToast('تعذر تحميل التقرير المالي PDF', 'error');
  }
}

// إرسال التقرير المالي PDF لتيليجرام
async function generateAndSendFinancialPdfToTelegram() {
  showToast('جاري إنشاء التقرير المالي PDF وإرساله لتيليجرام...', 'info');
  try {
    const html = buildPrintableFinancialReportHtml();
    const fileName = `التقرير_المالي_${Date.now()}.pdf`;
    const blob = await generatePdfBlobFromHtml(html, fileName);

    const periodText = document.getElementById('dashCurrentPeriodBadge')?.textContent || 'كل الأوقات';

    const caption = 
`📊 <b>التقرير المالي وحساب الأرباح (ملف PDF معتمد)</b>
🏢 <b>${state.settings.companyName || 'رامز عطاطرة'}</b>
━━━━━━━━━━━━━━━━━━
⏱️ <b>الفترة:</b> ${escapeHtml(periodText)}
📅 <b>التاريخ:</b> ${formatAppDateTime(new Date())}
<i>📎 تجدون أعلاه ملف الـ PDF الشامل للأرباح والمبيعات ورأس المال.</i>`;

    const res = await sendPdfDocumentToTelegram(blob, fileName, caption);
    if (res.success) {
      showToast('✈️ تم إرسال التقرير المالي PDF إلى تيليجرام بنجاح!', 'success');
    } else {
      showToast(`تعذر الإرسال: ${res.error || 'خطأ غير معروف'}`, 'error');
    }
  } catch (err) {
    showToast('حدث خطأ أثناء إرسال التقرير المالي لتيليجرام', 'error');
  }
}

// إرسال تقرير المخزون الشامل PDF لتيليجرام
async function generateAndSendStockReportPdfToTelegram() {
  await generateAndSendInventoryPdfToTelegram();
}

// =============================================================
// إدارة استيراد ملفات Excel و CSV للزبائن مع المعاينة الذكية
// =============================================================
let selectedExcelFile = null;

function openCustomerExcelImportModal() {
  const modal = document.getElementById('customerExcelImportModal');
  if (modal) {
    clearSelectedExcelFile();
    modal.classList.add('active');
  }
}

function closeCustomerExcelImportModal() {
  const modal = document.getElementById('customerExcelImportModal');
  if (modal) modal.classList.remove('active');
  clearSelectedExcelFile();
}

function triggerExcelFileInput() {
  const input = document.getElementById('excelFileInput');
  if (input) input.click();
}

function clearSelectedExcelFile() {
  selectedExcelFile = null;
  const input = document.getElementById('excelFileInput');
  if (input) input.value = '';
  const banner = document.getElementById('excelSelectedFileBanner');
  if (banner) banner.style.display = 'none';
  const preview = document.getElementById('excelPreviewSection');
  if (preview) preview.style.display = 'none';
  const confirmBtn = document.getElementById('btnConfirmExcelImport');
  if (confirmBtn) confirmBtn.style.display = 'none';
}

async function handleExcelFileSelected(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];
  selectedExcelFile = file;

  const nameEl = document.getElementById('excelFileName');
  const sizeEl = document.getElementById('excelFileSize');
  const banner = document.getElementById('excelSelectedFileBanner');
  if (nameEl) nameEl.textContent = file.name;
  if (sizeEl) sizeEl.textContent = `(${(file.size / 1024).toFixed(1)} كيلوبايت)`;
  if (banner) banner.style.display = 'flex';

  showToast(`جاري قراءة وتحليل ملف الإكسل "${file.name}"...`, 'info');

  try {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch('/api/customers/upload-excel?preview=true', {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (data.success && data.summary) {
      showToast(`🎉 تم العثور على ${data.parsedCount} زبون داخل الملف!`, 'success');
      renderExcelPreview(data);
    } else {
      showToast(data.error || 'فشل تحليل ملف الإكسل', 'error');
    }
  } catch (err) {
    showToast('خطأ أثناء قراءة ملف الإكسل: ' + err.message, 'error');
  }
}

function renderExcelPreview(data) {
  const previewSec = document.getElementById('excelPreviewSection');
  const countBadge = document.getElementById('excelPreviewCountBadge');
  const debitTotal = document.getElementById('previewDebitTotal');
  const debtorsCount = document.getElementById('previewDebtorsCount');
  const creditTotal = document.getElementById('previewCreditTotal');
  const creditorsCount = document.getElementById('previewCreditorsCount');
  const netBalance = document.getElementById('previewNetBalance');
  const settledCount = document.getElementById('previewSettledCount');
  const tbody = document.getElementById('excelPreviewTableBody');
  const confirmBtn = document.getElementById('btnConfirmExcelImport');
  const cur = state.settings.currency || 'شيكل';

  if (countBadge) countBadge.textContent = `${data.parsedCount} زبون جاهز للاستيراد`;
  if (debitTotal) debitTotal.textContent = `${(data.summary.totalDebit || 0).toLocaleString('en-US')} ${cur}`;
  if (debtorsCount) debtorsCount.textContent = `${data.summary.countDebtors || 0} زبون مدين (عليهم)`;
  if (creditTotal) creditTotal.textContent = `${(data.summary.totalCredit || 0).toLocaleString('en-US')} ${cur}`;
  if (creditorsCount) creditorsCount.textContent = `${data.summary.countCreditors || 0} زبون دائن (لهم)`;
  if (netBalance) {
    const net = data.summary.netBalance || 0;
    netBalance.textContent = `${Math.abs(net).toLocaleString('en-US')} ${cur}`;
    netBalance.style.color = net >= 0 ? '#15803d' : '#2563eb';
  }
  if (settledCount) settledCount.textContent = `${data.summary.countSettled || 0} زبون رصيد صفر`;

  if (tbody && data.sample) {
    tbody.innerHTML = data.sample.map((c, i) => {
      const b = parseFloat(c.balance) || 0;
      const bText = b > 0 ? `<span style="color:#dc2626; font-weight:700;">🔴 عليه: ${b.toLocaleString('en-US')} ${cur}</span>` :
                    (b < 0 ? `<span style="color:#2563eb; font-weight:700;">🔵 له: ${Math.abs(b).toLocaleString('en-US')} ${cur}</span>` :
                    `<span style="color:#16a34a; font-weight:700;">🟢 خالص</span>`);
      return `
        <tr>
          <td>${i + 1}</td>
          <td style="font-family: monospace;">#${escapeHtml(c.systemNumber || '--')}</td>
          <td><strong>${escapeHtml(c.name)}</strong></td>
          <td style="direction: ltr; text-align: right;">${escapeHtml(c.phone || '--')}</td>
          <td>${bText}</td>
          <td style="color: #64748b; font-size: 0.78rem;">${escapeHtml(c.notes || '--')}</td>
        </tr>
      `;
    }).join('');
  }

  if (previewSec) previewSec.style.display = 'block';
  if (confirmBtn) confirmBtn.style.display = 'inline-flex';
}

async function executeConfirmedExcelImport() {
  if (!selectedExcelFile) {
    showToast('يرجى اختيار ملف الإكسل أولاً', 'warning');
    return;
  }

  const confirmBtn = document.getElementById('btnConfirmExcelImport');
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = '<span>⏳</span><span>جاري استيراد وحفظ الزبائن بالنظام...</span>';
  }

  try {
    const formData = new FormData();
    formData.append('file', selectedExcelFile);

    const res = await fetch('/api/customers/upload-excel', {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (data.success) {
      showToast(`🎉 ${data.message || 'تم استيراد الزبائن بنجاح!'}`, 'success');
      closeCustomerExcelImportModal();
      await loadCustomers();
    } else {
      showToast(data.error || 'فشل استيراد الزبائن', 'error');
    }
  } catch (err) {
    showToast('خطأ أثناء رفع واستيراد الملف: ' + err.message, 'error');
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = '<span>✅</span><span>تأكيد واستيراد الزبائن إلى النظام</span>';
    }
  }
}

// =============================================================
// كشف حساب تفصيلي للزبون (Customer Statement) مع تصدير PDF وتيليجرام
// =============================================================
let currentStatementData = null;
let _stmtCurrentCustomerId = null;
let _stmtSortOrder = 'desc';
let _stmtFilterType = 'all';

async function openCustomerStatementModal(customerId) {
  _stmtCurrentCustomerId = customerId;
  _stmtSortOrder = 'desc';
  _stmtFilterType = 'all';
  const fromEl = document.getElementById('stmtFromDate');
  const toEl = document.getElementById('stmtToDate');
  if (fromEl) fromEl.value = '';
  if (toEl) toEl.value = '';
  document.querySelectorAll('.stmt-type-btn').forEach(function(btn) {
    var isAll = btn.dataset.type === 'all';
    btn.style.border = isAll ? '1px solid #2563eb' : '1px solid #cbd5e1';
    btn.style.background = isAll ? '#eff6ff' : '#fff';
    btn.style.color = isAll ? '#2563eb' : '#374151';
    if (isAll) btn.classList.add('active'); else btn.classList.remove('active');
  });
  var sortBtn = document.getElementById('stmtSortToggle');
  if (sortBtn) sortBtn.textContent = '⬇️ الأحدث أولاً';
  await _loadStatementData();
}

async function _loadStatementData() {
  if (!_stmtCurrentCustomerId) return;
  showToast('جاري تحميل كشف الحساب...', 'info');
  try {
    var fromEl = document.getElementById('stmtFromDate');
    var toEl = document.getElementById('stmtToDate');
    var fromDate = fromEl ? fromEl.value : '';
    var toDate = toEl ? toEl.value : '';
    var url = '/api/customers/' + _stmtCurrentCustomerId + '/statement?sort=' + _stmtSortOrder + '&type=' + _stmtFilterType;
    if (fromDate) url += '&from=' + fromDate;
    if (toDate) url += '&to=' + toDate;
    var res = await fetch(url);
    var data = await res.json();
    if (!data.success || !data.statement) {
      showToast(data.error || 'تعذر جلب كشف الحساب', 'error');
      return;
    }
    currentStatementData = data.statement;
    window.currentStatementData = data.statement;
    renderCustomerStatementHtml(data.statement);
    var countEl = document.getElementById('stmtRowCount');
    if (countEl) {
      var total = data.statement.allMovementsCount || (data.statement.movements ? data.statement.movements.length : 0);
      var shown = (data.statement.filteredCount !== undefined) ? data.statement.filteredCount : (data.statement.movements ? data.statement.movements.length : 0);
      countEl.textContent = total !== shown ? ('عرض ' + shown + ' من ' + total + ' حركة') : ('إجمالي ' + shown + ' حركة');
    }
    var modal = document.getElementById('customerStatementModal');
    if (modal) modal.classList.add('active');
  } catch (err) {
    showToast('فشل الاتصال بالخادم لجلب كشف الحساب', 'error');
  }
}

async function applyStatementFilters() {
  await _loadStatementData();
}

function clearStatementDateFilter() {
  var f = document.getElementById('stmtFromDate');
  var t = document.getElementById('stmtToDate');
  if (f) f.value = '';
  if (t) t.value = '';
  _loadStatementData();
}

function setStatementTypeFilter(type, btn) {
  _stmtFilterType = type;
  document.querySelectorAll('.stmt-type-btn').forEach(function(b) {
    var active = b.dataset.type === type;
    b.style.border = active ? '1px solid #2563eb' : '1px solid #cbd5e1';
    b.style.background = active ? '#eff6ff' : '#fff';
    b.style.color = active ? '#2563eb' : '#374151';
    if (active) b.classList.add('active'); else b.classList.remove('active');
  });
  _loadStatementData();
}

function toggleStatementSort() {
  _stmtSortOrder = (_stmtSortOrder === 'desc') ? 'asc' : 'desc';
  var btn = document.getElementById('stmtSortToggle');
  if (btn) btn.textContent = _stmtSortOrder === 'desc' ? '⬇️ الأحدث أولاً' : '⬆️ الأقدم أولاً';
  _loadStatementData();
}

function closeCustomerStatementModal() {
  var modal = document.getElementById('customerStatementModal');
  if (modal) modal.classList.remove('active');
  currentStatementData = null;
  window.currentStatementData = null;
  _stmtCurrentCustomerId = null;
}

function renderCustomerStatementHtml(st) {
  const container = document.getElementById('printableCustomerStatementArea');
  if (!container) return;

  const cur = state.settings.currency || 'شيكل';
  const c = st.customer;
  const s = st.summary;
  const isSupp = Boolean(st.isSupplier || c.isSupplier || c.accountType === 'supplier');
  const bal = parseFloat(c.balance) || 0;
  const hasDebt = isSupp ? false : (bal > 0);
  const isOwedToSupplier = isSupp && (bal > 0);
  const isCredit = isSupp ? (bal < 0) : (bal < 0);

  let balText = 'رصيد مسدد (خالص)';
  let balColor = '#16a34a';
  if (isSupp) {
    if (bal > 0) {
      balText = `مستحق للمورد (بذمتنا): ${bal.toLocaleString('en-US')} ${cur}`;
      balColor = '#b45309';
    } else if (bal < 0) {
      balText = `رصيد لصالح المعرض: ${Math.abs(bal).toLocaleString('en-US')} ${cur}`;
      balColor = '#2563eb';
    }
  } else {
    if (bal > 0) {
      balText = `دين عليه: ${bal.toLocaleString('en-US')} ${cur}`;
      balColor = '#dc2626';
    } else if (bal < 0) {
      balText = `رصيد لصالحه: ${Math.abs(bal).toLocaleString('en-US')} ${cur}`;
      balColor = '#2563eb';
    }
  }

  let movementsHtml = '';
  if (st.movements && st.movements.length > 0) {
    movementsHtml = st.movements.map((m, idx) => {
      const isSalesInv = m.type === 'sales_invoice' || m.type === 'invoice';
      const isPurchaseInv = m.type === 'purchase_invoice';
      const isSalesRet = m.type === 'sales_return';
      const isPurchaseRet = m.type === 'purchase_return';
      const isPayment = m.type === 'payment';
      const isReceipt = m.type === 'receipt';

      let typeBadge = '';
      if (isSalesInv) {
        typeBadge = '<span style="background:#eff6ff; color:#1d4ed8; padding:3px 8px; border-radius:4px; font-weight:700; font-size:0.78rem; border:1px solid #bfdbfe;">🧾 فاتورة مبيعات</span>';
      } else if (isPurchaseInv) {
        typeBadge = '<span style="background:#ecfdf5; color:#047857; padding:3px 8px; border-radius:4px; font-weight:700; font-size:0.78rem; border:1px solid #a7f3d0;">📦 فاتورة مشتريات</span>';
      } else if (isSalesRet) {
        typeBadge = '<span style="background:#fff7ed; color:#c2410c; padding:3px 8px; border-radius:4px; font-weight:700; font-size:0.78rem; border:1px solid #fed7aa;">🔄 مردودات مبيعات</span>';
      } else if (isPurchaseRet) {
        typeBadge = '<span style="background:#f5f3ff; color:#6d28d9; padding:3px 8px; border-radius:4px; font-weight:700; font-size:0.78rem; border:1px solid #ddd6fe;">↩️ مردودات مشتريات</span>';
      } else if (isPayment) {
        typeBadge = '<span style="background:#fef2f2; color:#b91c1c; padding:3px 8px; border-radius:4px; font-weight:700; font-size:0.78rem; border:1px solid #fecaca;">📤 سند صرف</span>';
      } else {
        typeBadge = '<span style="background:#f0fdf4; color:#15803d; padding:3px 8px; border-radius:4px; font-weight:700; font-size:0.78rem; border:1px solid #bbf7d0;">💰 سند قبض</span>';
      }

      const isVoucher = isPayment || isReceipt;
      const isInvoiceType = isSalesInv || isPurchaseInv || isSalesRet || isPurchaseRet;
      const sectionBadge = isVoucher
        ? '<span style="background:#f0fdf4; color:#15803d; padding:2px 7px; border-radius:4px; font-size:0.72rem; font-weight:800; border:1px solid #bbf7d0; display:block; text-align:center;">💵 سند</span>'
        : '<span style="background:#eff6ff; color:#1d4ed8; padding:2px 7px; border-radius:4px; font-size:0.72rem; font-weight:800; border:1px solid #bfdbfe; display:block; text-align:center;">🧾 فاتورة</span>';

      return `
        <tr style="background:${isVoucher ? '#f0fdf4' : (idx % 2 === 0 ? '#fff' : '#fafafa')};">
          <td style="text-align: center; border: 1px solid #cbd5e1; padding: 7px; font-weight: 700;">${idx + 1}</td>
          <td style="border: 1px solid #cbd5e1; padding: 7px; font-size: 0.8rem; color: #475569;">${formatAppDateTime(m.date)}</td>
          <td style="border: 1px solid #cbd5e1; padding: 6px; text-align:center;">${sectionBadge}</td>
          <td style="border: 1px solid #cbd5e1; padding: 7px;">
            ${typeBadge} <strong style="font-size:0.8rem;">#${escapeHtml(String(m.number))}</strong>
            ${isInvoiceType ? `
              <button class="btn btn-xs btn-primary no-print" onclick="openInvoiceViewModalById('${m.id}')" title="عرض تفاصيل الأصناف والربح" style="margin-right: 4px; padding: 2px 7px; font-size: 0.72rem; cursor: pointer;">
                🔍 (${m.itemsCount || 0})
              </button>
            ` : ''}
            ${isVoucher && window.checksManager ? window.checksManager.getStatementCheckHtml(m) : ''}
          </td>
          <td style="border: 1px solid #cbd5e1; padding: 7px; font-size: 0.82rem;">${escapeHtml(m.notes || '--')}</td>
          <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: left; font-weight: 700; color: ${m.debit > 0 ? '#dc2626' : '#94a3b8'};">
            ${m.debit > 0 ? `${m.debit.toLocaleString('en-US')} ${cur}` : '--'}
          </td>
          <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: left; font-weight: 700; color: ${m.credit > 0 ? '#16a34a' : '#94a3b8'};">
            ${m.credit > 0 ? `${m.credit.toLocaleString('en-US')} ${cur}` : '--'}
          </td>
          <td style="border: 1px solid #cbd5e1; padding: 7px; text-align: left; font-weight: 800; color: ${(m.balanceAfter || 0) > 0 ? '#dc2626' : ((m.balanceAfter || 0) < 0 ? '#2563eb' : '#16a34a')};">
            ${(m.balanceAfter || 0).toLocaleString('en-US')} ${cur}
          </td>
        </tr>
      `;
    }).join('');
  } else {
    movementsHtml = `
      <tr>
        <td colspan="8" style="text-align: center; padding: 1.5rem; color: #64748b; border: 1px solid #cbd5e1;">
          لا توجد فواتير أو سندات مسجلة بعد لهذا الحساب في النظام. الرصيد الحالي: ${bal.toLocaleString('en-US')} ${cur}
        </td>
      </tr>
    `;
  }

  container.innerHTML = `
    <div style="padding: 1.5rem; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.5;">
      <!-- Header -->
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2.5px solid #0f172a; padding-bottom: 1rem; margin-bottom: 1.25rem;">
        <div>
          <h2 style="margin: 0; font-size: 1.5rem; font-weight: 900; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h2>
          <div style="font-size: 0.85rem; color: #475569; margin-top: 0.2rem;">
            ${escapeHtml(state.settings.companyAddress || 'المركز التجاري الرئيسي')} | هاتف: ${escapeHtml(state.settings.companyPhone || '')}
          </div>
        </div>
        <div style="text-align: left;">
          <div style="background: ${isSupp ? '#fef3c7' : '#f1f5f9'}; border: 1px solid ${isSupp ? '#fde68a' : '#cbd5e1'}; border-radius: 6px; padding: 0.4rem 0.85rem; font-weight: 800; font-size: 1.05rem; color: ${isSupp ? '#92400e' : '#0f172a'};">
            ${isSupp ? '🏢 كشف حساب مورد تفصيلي' : 'كشف حساب زبون تفصيلي'}
          </div>
          <div style="font-size: 0.8rem; color: #64748b; margin-top: 0.25rem;">تاريخ الإصدار: ${formatAppDateTime(new Date())}</div>
          ${(st.appliedFilters && (st.appliedFilters.fromDate || st.appliedFilters.toDate || st.appliedFilters.filterType !== 'all')) ? `
            <div style="font-size:0.78rem; color:#4338ca; margin-top:0.3rem; background:#eef2ff; padding:4px 10px; border-radius:6px; border:1px solid #c7d2fe; display:inline-block;">
              🔍 <strong>الفلتر المطبق:</strong> ${st.appliedFilters.fromDate ? 'من ' + st.appliedFilters.fromDate : ''} ${st.appliedFilters.toDate ? 'إلى ' + st.appliedFilters.toDate : ''} ${st.appliedFilters.filterType !== 'all' ? '| النوع: ' + st.appliedFilters.filterType : ''}
              — عرض <strong>${st.filteredCount ?? st.movements?.length ?? 0}</strong> من ${st.allMovementsCount ?? st.movements?.length ?? 0} حركة
            </div>
          ` : ''}
        </div>
      </div>

      <!-- Customer / Supplier Info Card -->
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 1rem; margin-bottom: 1.25rem;">
        <div>
          <div style="font-size: 0.85rem; color: #64748b;">${isSupp ? 'الشركة / المورد:' : 'السيد / الزبون:'}</div>
          <div style="font-size: 1.2rem; font-weight: 900; color: #0f172a;">${escapeHtml(c.name)}</div>
          ${c.phone ? `<div style="font-size: 0.85rem; color: #475569; margin-top: 0.2rem;">رقم الهاتف: <span style="direction: ltr; font-weight: 700;">${escapeHtml(c.phone)}</span></div>` : ''}
          ${c.notes ? `<div style="font-size: 0.82rem; color: #64748b; margin-top: 0.2rem;">ملاحظات: ${escapeHtml(c.notes)}</div>` : ''}
        </div>
        <div style="text-align: left;">
          <div style="font-size: 0.85rem; color: #64748b;">رقم الحساب بالنظام: <strong style="font-family: monospace; font-size: 1rem;">#${escapeHtml(c.systemNumber || c.shamelCode || '--')}</strong></div>
          <div style="margin-top: 0.4rem;">
            <span style="font-size: 0.85rem; color: #64748b;">الرصيد المالي الحالي:</span>
            <div style="font-size: 1.35rem; font-weight: 900; color: ${balColor};">
              ${balText}
            </div>
            ${c.lastBalanceDiffDate || c.lastBalanceChangeDate ? `
              <div style="font-size: 0.78rem; color: #4338ca; margin-top: 0.25rem; background: #eef2ff; padding: 3px 8px; border-radius: 4px; border: 1px solid #c7d2fe; display: inline-block;">
                📅 تاريخ آخر فرق رصيد من الشامل: <strong>${formatAppDateTime(c.lastBalanceDiffDate || c.lastBalanceChangeDate)}</strong> ${c.balanceDifference ? `(${c.balanceDifference > 0 ? '+' : ''}${c.balanceDifference.toLocaleString('en-US')} ${cur})` : ''}
              </div>
            ` : ''}
          </div>
        </div>
      </div>

      <!-- Summary KPI Strip -->
      <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.75rem; margin-bottom: 1.25rem;">
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0.65rem 0.85rem;">
          <div style="font-size: 0.75rem; color: #64748b;">${isSupp ? 'إجمالي التوريدات (فواتير الشراء):' : 'إجمالي المشتريات (الفواتير):'}</div>
          <div style="font-size: 1.1rem; font-weight: 800; color: #0f172a; margin-top: 0.2rem;">${(s.totalInvoiced || 0).toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.7rem; color: #64748b;">${s.invoicesCount || 0} فاتورة</div>
        </div>
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 0.65rem 0.85rem;">
          <div style="font-size: 0.75rem; color: #166534;">${isSupp ? 'إجمالي المدفوع (سندات الصرف):' : 'إجمالي المسدد (سندات القبض):'}</div>
          <div style="font-size: 1.1rem; font-weight: 800; color: #15803d; margin-top: 0.2rem;">${(s.totalPaid || 0).toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.7rem; color: #166534;">${isSupp ? `${s.paymentsCount || 0} سند صرف` : `${s.receiptsCount || 0} سند قبض`}</div>
        </div>
        <div style="background: ${isOwedToSupplier ? '#fffbeb' : (hasDebt ? '#fef2f2' : '#f8fafc')}; border: 1px solid ${isOwedToSupplier ? '#fde68a' : (hasDebt ? '#fecaca' : '#cbd5e1')}; border-radius: 6px; padding: 0.65rem 0.85rem;">
          <div style="font-size: 0.75rem; color: ${isOwedToSupplier ? '#92400e' : (hasDebt ? '#991b1b' : '#64748b')};">${isSupp ? 'الرصيد النهائي للمورد:' : 'الرصيد المستحق النهائي:'}</div>
          <div style="font-size: 1.1rem; font-weight: 900; color: ${balColor}; margin-top: 0.2rem;">
            ${(c.balance || 0).toLocaleString('en-US')} ${cur}
          </div>
          <div style="font-size: 0.7rem; color: #64748b;">${isSupp ? (bal > 0 ? 'له بذمتنا' : (bal < 0 ? 'رصيد لصالح المعرض' : 'خالص')) : (hasDebt ? 'مطلوب سداده' : (isCredit ? 'رصيد لصالحه' : 'رصيد خالص'))}</div>
        </div>
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 0.65rem 0.85rem;">
          <div style="font-size: 0.75rem; color: #1e40af;">${isSupp ? 'آخر سند صرف للمورد:' : 'آخر دفعة مسددة:'}</div>
          <div style="font-size: 0.95rem; font-weight: 800; color: #1d4ed8; margin-top: 0.2rem;">
            ${s.lastReceiptDate ? formatAppDateTime(s.lastReceiptDate).split(' ')[0] : 'لا يوجد سداد'}
          </div>
          <div style="font-size: 0.7rem; color: #1e40af;">
            ${s.lastReceiptAmount ? `${s.lastReceiptAmount.toLocaleString('en-US')} ${cur}` : '--'}
          </div>
        </div>
      </div>

      <!-- Movements Table -->
      <table style="width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-bottom: 1.5rem;">
        <thead>
          <tr style="background: #f1f5f9; color: #0f172a;">
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 40px; text-align: center;">#</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 120px;">&#x627;&#x644;&#x62A;&#x627;&#x631;&#x64A;&#x62E;</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 72px; background:#f8fafc; text-align:center;">&#x627;&#x644;&#x642;&#x633;&#x645;</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 165px;">&#x646;&#x648;&#x639; &#x627;&#x644;&#x62D;&#x631;&#x643;&#x629; &#x648;&#x631;&#x642;&#x645;&#x647;&#x627;</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px;">&#x627;&#x644;&#x628;&#x64A;&#x627;&#x646; / &#x627;&#x644;&#x645;&#x644;&#x627;&#x62D;&#x638;&#x627;&#x62A;</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 105px; text-align: left;">&#x645;&#x62F;&#x64A;&#x646; (+)</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 105px; text-align: left;">&#x62F;&#x627;&#x626;&#x646; (-)</th>
            <th style="border: 1px solid #cbd5e1; padding: 8px; width: 115px; text-align: left;">&#x627;&#x644;&#x631;&#x635;&#x64A;&#x62F; &#x628;&#x639;&#x62F; &#x627;&#x644;&#x62D;&#x631;&#x643;&#x629;</th>
          </tr>
        </thead>
        <tbody>
          ${movementsHtml}
        </tbody>
      </table>

      <!-- Signatures Footer -->
      <div style="display: flex; justify-content: space-between; border-top: 1.5px solid #0f172a; padding-top: 1rem; font-size: 0.85rem; color: #475569;">
        <div>توقيع وتأكيد الزبون: _________________</div>
        <div>المحاسب / المالي: _________________</div>
        <div>ختم الشركة والاعتماد: _________________</div>
      </div>
    </div>
  `;
}

function printCustomerStatement() {
  printSinglePage('printableCustomerStatementArea');
}

async function downloadCustomerStatementPdf() {
  if (!currentStatementData) return;
  const c = currentStatementData.customer;
  const fileName = `كشف_حساب_${c.name.replace(/\s+/g, '_')}_${Date.now()}.pdf`;
  showToast('جاري تجهيز وتحميل كشف الحساب بصيغة PDF...', 'info');
  try {
    const el = document.getElementById('printableCustomerStatementArea');
    const blob = await generatePdfBlobFromHtml(el.innerHTML, fileName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('تم تحميل كشف الحساب PDF بنجاح!', 'success');
  } catch (err) {
    showToast('خطأ في تصدير كشف الحساب PDF: ' + err.message, 'error');
  }
}

async function sendCustomerStatementPdfToTelegram() {
  if (!currentStatementData) return;
  const c = currentStatementData.customer;
  const fileName = `كشف_حساب_${c.name.replace(/\s+/g, '_')}.pdf`;

  showToast(`جاري إرسال كشف حساب "${c.name}" مع ملف الـ PDF إلى تيليجرام...`, 'info');

  try {
    const el = document.getElementById('printableCustomerStatementArea');
    const blob = await generatePdfBlobFromHtml(el.innerHTML, fileName);

    const formData = new FormData();
    formData.append('pdfFile', blob, fileName);

    const res = await fetch(`/api/customers/${c.id}/send-statement-telegram`, {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (data.success) {
      showToast(`✈️ ${data.message || 'تم إرسال كشف الحساب وملف الـ PDF لتيليجرام بنجاح!'}`, 'success');
    } else {
      showToast(data.error || 'تعذر إرسال كشف الحساب لتيليجرام', 'error');
    }
  } catch (err) {
    showToast('خطأ أثناء إرسال كشف الحساب لتيليجرام: ' + err.message, 'error');
  }
}

// =============================================================
// إرسال كشف ديون الزبائن الكامل والشامل PDF لتيليجرام
// =============================================================
function buildPrintableCustomerDebtsHtml() {
  const cur = state.settings.currency || 'شيكل';
  let totalDebit = 0;
  let totalCredit = 0;
  let countDebtors = 0;
  let countCreditors = 0;
  let countSettled = 0;

  state.customers.forEach(c => {
    const b = parseFloat(c.balance) || 0;
    if (b > 0) {
      totalDebit += b;
      countDebtors++;
    } else if (b < 0) {
      totalCredit += Math.abs(b);
      countCreditors++;
    } else {
      countSettled++;
    }
  });

  const netBalance = parseFloat((totalDebit - totalCredit).toFixed(2));
  const sorted = [...state.customers].sort((a, b) => {
    const bA = parseFloat(a.balance) || 0;
    const bB = parseFloat(b.balance) || 0;
    return bB - bA;
  });

  const rows = sorted.map((c, idx) => {
    const b = parseFloat(c.balance) || 0;
    const bText = b > 0 ? `<strong style="color: #dc2626;">🔴 عليه: ${b.toLocaleString('en-US')} ${cur}</strong>` :
                  (b < 0 ? `<strong style="color: #2563eb;">🔵 له: ${Math.abs(b).toLocaleString('en-US')} ${cur}</strong>` :
                  `<span style="color: #16a34a; font-weight: 700;">🟢 خالص</span>`);

    return `
      <tr>
        <td style="text-align: center; border: 1px solid #cbd5e1; padding: 6px;">${idx + 1}</td>
        <td style="font-family: monospace; border: 1px solid #cbd5e1; padding: 6px; text-align: center;">#${escapeHtml(c.systemNumber || '--')}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; font-weight: 800;">${escapeHtml(c.name)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; direction: ltr; text-align: right;">${escapeHtml(c.phone || '--')}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${bText}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; font-size: 0.78rem; color: #64748b;">${escapeHtml(c.notes || '--')}</td>
      </tr>
    `;
  }).join('');

  return `
    <div style="padding: 1.75rem; font-family: 'Inter Variable', 'Thmanyah Sans', sans-serif; direction: rtl; color: #0f172a; line-height: 1.5;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2.5px solid #0f172a; padding-bottom: 1rem; margin-bottom: 1.25rem;">
        <div>
          <h2 style="margin: 0; font-size: 1.5rem; font-weight: 900; color: #0f172a;">${escapeHtml(state.settings.companyName || 'رامز عطاطرة')}</h2>
          <div style="font-size: 0.85rem; color: #475569; margin-top: 0.2rem;">تقرير أرصدة وذمم الزبائن الشامل (الديون التي لهم والتي عليهم)</div>
        </div>
        <div style="text-align: left;">
          <div style="font-size: 0.8rem; color: #64748b;">تاريخ التقرير: ${formatAppDateTime(new Date())}</div>
          <div style="font-size: 0.95rem; font-weight: 800; color: #2563eb;">إجمالي الزبائن: ${state.customers.length} زبون</div>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.75rem; margin-bottom: 1.25rem;">
        <div style="background: #fef2f2; border: 1.5px solid #fecaca; border-radius: 6px; padding: 0.75rem;">
          <div style="font-size: 0.75rem; color: #991b1b; font-weight: 700;">إجمالي ديون عليهم (لنا):</div>
          <div style="font-size: 1.2rem; font-weight: 900; color: #dc2626; margin-top: 0.2rem;">${totalDebit.toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.7rem; color: #b91c1c;">${countDebtors} زبون مدين</div>
        </div>
        <div style="background: #eff6ff; border: 1.5px solid #bfdbfe; border-radius: 6px; padding: 0.75rem;">
          <div style="font-size: 0.75rem; color: #1e40af; font-weight: 700;">إجمالي ديون لهم (أرصدة لهم):</div>
          <div style="font-size: 1.2rem; font-weight: 900; color: #2563eb; margin-top: 0.2rem;">${totalCredit.toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.7rem; color: #1d4ed8;">${countCreditors} زبون دائن</div>
        </div>
        <div style="background: #f0fdf4; border: 1.5px solid #bbf7d0; border-radius: 6px; padding: 0.75rem;">
          <div style="font-size: 0.75rem; color: #166534; font-weight: 700;">الصافي العام للذمم:</div>
          <div style="font-size: 1.2rem; font-weight: 900; color: #15803d; margin-top: 0.2rem;">${Math.abs(netBalance).toLocaleString('en-US')} ${cur}</div>
          <div style="font-size: 0.7rem; color: #166534;">${netBalance >= 0 ? 'فائض لصالح المعرض' : 'مستحقات للزبائن'}</div>
        </div>
        <div style="background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 6px; padding: 0.75rem;">
          <div style="font-size: 0.75rem; color: #64748b; font-weight: 700;">حسابات مسددة بالكامل:</div>
          <div style="font-size: 1.2rem; font-weight: 900; color: #0f172a; margin-top: 0.2rem;">${countSettled} زبون</div>
          <div style="font-size: 0.7rem; color: #64748b;">رصيد صفر خالص</div>
        </div>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 0.82rem;">
        <thead>
          <tr style="background: #f1f5f9; color: #0f172a;">
            <th style="border: 1px solid #cbd5e1; padding: 7px; width: 40px; text-align: center;">#</th>
            <th style="border: 1px solid #cbd5e1; padding: 7px; width: 90px; text-align: center;">رقم النظام</th>
            <th style="border: 1px solid #cbd5e1; padding: 7px;">اسم الزبون</th>
            <th style="border: 1px solid #cbd5e1; padding: 7px; width: 120px;">الهاتف</th>
            <th style="border: 1px solid #cbd5e1; padding: 7px; width: 170px; text-align: center;">الرصيد النهائي (شامل)</th>
            <th style="border: 1px solid #cbd5e1; padding: 7px;">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>
    </div>
  `;
}

async function sendAllCustomersDebtsPdfToTelegram() {
  if (state.customers.length === 0) {
    showToast('لا يوجد زبائن مسجلين بالنظام لإرسال الكشف', 'warning');
    return;
  }

  showToast('جاري إنشاء كشف ديون الزبائن بصيغة PDF وإرساله لتيليجرام...', 'info');

  try {
    let totalDebit = 0;
    let totalCredit = 0;
    let countDebtors = 0;
    let countCreditors = 0;
    let countSettled = 0;

    state.customers.forEach(c => {
      const b = parseFloat(c.balance) || 0;
      if (b > 0) { totalDebit += b; countDebtors++; }
      else if (b < 0) { totalCredit += Math.abs(b); countCreditors++; }
      else { countSettled++; }
    });

    const netBalance = parseFloat((totalDebit - totalCredit).toFixed(2));
    const html = buildPrintableCustomerDebtsHtml();
    const fileName = `كشف_ديون_الزبائن_${Date.now()}.pdf`;
    const pdfBlob = await generatePdfBlobFromHtml(html, fileName);

    const formData = new FormData();
    formData.append('pdfFile', pdfBlob, fileName);
    formData.append('totalDebit', totalDebit);
    formData.append('totalCredit', totalCredit);
    formData.append('netBalance', netBalance);
    formData.append('countDebtors', countDebtors);
    formData.append('countCreditors', countCreditors);
    formData.append('countSettled', countSettled);
    formData.append('totalCount', state.customers.length);

    const res = await fetch('/api/customers/send-debts-report-telegram', {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (data.success) {
      showToast('✈️ تم إرسال كشف ديون الزبائن وملف الـ PDF إلى تيليجرام بنجاح!', 'success');
    } else {
      showToast(data.error || 'تعذر إرسال كشف الديون لتيليجرام', 'error');
    }
  } catch (err) {
    showToast('خطأ أثناء إرسال كشف ديون الزبائن لتيليجرام: ' + err.message, 'error');
  }
}

// =============================================================
// تذكير استحقاق الدفعة للزبون مع إرفاق ملف PDF
// =============================================================
let currentReminderCustomerId = null;

function openCustomerReminderModal(customerId) {
  const c = state.customers.find(cust => cust.id === customerId);
  if (!c) return;

  const debt = parseFloat(c.balance) || 0;
  if (debt <= 0) {
    showToast('الزبون ليس عليه أي ديون مستحقة (رصيده مسدد بالكامل)', 'info');
    return;
  }

  currentReminderCustomerId = customerId;
  const body = document.getElementById('customerReminderModalBody');
  const cur = state.settings.currency || 'شيكل';

  if (body) {
    body.innerHTML = `
      <div style="background: #fef2f2; border: 1.5px solid #fecaca; border-radius: 8px; padding: 1rem; margin-bottom: 1rem;">
        <div style="font-weight: 800; font-size: 1.1rem; color: #991b1b; margin-bottom: 0.35rem;">👤 الزبون: ${escapeHtml(c.name)}</div>
        <div style="font-size: 0.88rem; color: #7f1d1d;">رقم الحساب بالنظام: #${escapeHtml(c.systemNumber || '--')} | هاتف: ${escapeHtml(c.phone || 'غير مسجل')}</div>
        <div style="margin-top: 0.5rem; font-size: 1rem; color: #991b1b;">
          الدين المستحق بذمته: <strong style="font-size: 1.25rem; color: #dc2626;">${debt.toLocaleString('en-US')} ${cur}</strong>
        </div>
      </div>
      <p style="font-size: 0.88rem; color: #475569; line-height: 1.6; margin: 0;">
        سيتم إرسال إشعار تذكير استحقاق الدفعة للزبون مباشرة عبر تيليجرام، مرفقاً به كشف حساب رسمي معتمد بصيغة PDF يوضح الفواتير وسندات القبض السابقة.
      </p>
    `;
  }

  const modal = document.getElementById('customerReminderModal');
  if (modal) modal.classList.add('active');
}

function closeCustomerReminderModal() {
  const modal = document.getElementById('customerReminderModal');
  if (modal) modal.classList.remove('active');
  currentReminderCustomerId = null;
}

async function executeSendCustomerReminderTelegram() {
  if (!currentReminderCustomerId) return;
  const customerId = currentReminderCustomerId;
  const c = state.customers.find(cust => cust.id === customerId);
  if (!c) return;

  const btn = document.getElementById('btnConfirmSendCustomerReminder');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>جاري تجهيز كشف الحساب وإرسال التذكير...</span>';
  }

  try {
    // جلب كشف الحساب وتوليد الـ PDF
    const stRes = await fetch(`/api/customers/${customerId}/statement`);
    const stData = await stRes.json();

    let pdfBlob = null;
    const fileName = `كشف_حساب_${c.name.replace(/\s+/g, '_')}.pdf`;

    if (stData.success && stData.statement) {
      renderCustomerStatementHtml(stData.statement);
      const el = document.getElementById('printableCustomerStatementArea');
      pdfBlob = await generatePdfBlobFromHtml(el.innerHTML, fileName);
    }

    const formData = new FormData();
    if (pdfBlob) {
      formData.append('pdfFile', pdfBlob, fileName);
    }

    const res = await fetch(`/api/customers/${customerId}/send-reminder-telegram`, {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (data.success) {
      showToast(`✈️ ${data.message || 'تم إرسال تذكير الدفعة وكشف الحساب لتيليجرام بنجاح!'}`, 'success');
      closeCustomerReminderModal();
    } else {
      showToast(data.error || 'تعذر إرسال التذكير لتيليجرام', 'error');
    }
  } catch (err) {
    showToast('خطأ أثناء إرسال التذكير: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>✈️</span><span>إرسال التذكير مع كشف الحساب لتيليجرام</span>';
    }
  }
}

// تفعيل ميزة السحب والإفلات لملف الإكسل عند تحميل الصفحة
document.addEventListener('DOMContentLoaded', () => {
  const dropZone = document.getElementById('excelDropZone');
  if (dropZone) {
    ['dragenter', 'dragover'].forEach(name => {
      dropZone.addEventListener(name, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('dragover');
      }, false);
    });

    ['dragleave', 'drop'].forEach(name => {
      dropZone.addEventListener(name, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove('dragover');
      }, false);
    });

    dropZone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = dt.files;
      if (files && files.length > 0) {
        const input = document.getElementById('excelFileInput');
        if (input) {
          input.files = files;
          handleExcelFileSelected(input);
        }
      }
    }, false);
  }
});



// =============================================================
// إدارة طريقة عرض الكتالوج (View Mode Switcher)
// =============================================================

function setCatalogViewMode(mode) {
  const validMode = ['list', 'grid', 'table'].includes(mode) ? mode : 'list';
  state.catalogViewMode = validMode;
  try {
    localStorage.setItem('aboramez_catalog_view_mode', validMode);
  } catch(e) {}
  updateCatalogViewModeUI();
  renderCatalog();
  if (typeof window.syncDisplaySettingsUI === 'function') window.syncDisplaySettingsUI();
}
window.setCatalogViewMode = setCatalogViewMode;

function updateCatalogViewModeUI() {
  const rawMode = state.catalogViewMode || (localStorage.getItem('aboramez_catalog_view_mode') || 'list');
  const mode = ['list', 'grid', 'table'].includes(rawMode) ? rawMode : 'list';
  state.catalogViewMode = mode;

  const btnList = document.getElementById('btnViewList');
  const btnGrid = document.getElementById('btnViewGrid');
  const btnTable = document.getElementById('btnViewTable');
  const container = document.getElementById('productsGridContainer');

  if (btnList) btnList.classList.toggle('active', mode === 'list');
  if (btnGrid) btnGrid.classList.toggle('active', mode === 'grid');
  if (btnTable) btnTable.classList.toggle('active', mode === 'table');

  if (container) {
    container.classList.remove('view-list-mode', 'view-grid-mode', 'view-table-mode');
    container.classList.add(mode === 'table' ? 'view-table-mode' : (mode === 'grid' ? 'view-grid-mode' : 'view-list-mode'));
  }
}

// =============================================================
// نافذة استعراض تفاصيل الصنف الفاخرة (Product Showcase Modal)
// للعرض فقط بدون تعديل الأسعار، بصورة كبيرة وتفاصيل فائقة الوضوح
// =============================================================

let _pdsCurrentProductId = null;


// 🔒 إظهار / إخفاء سعر رأس المال في ورقة تفاصيل المنتج عند النقر
function togglePdsCostPrice() {
  const costEl = document.getElementById('pdsCostPriceDisplay');
  const hintEl = document.getElementById('pdsCostHint');
  const profitBox = document.getElementById('pdsProfitBox');
  if (!costEl) return;
  const isHidden = window.getComputedStyle(costEl).display === 'none' || costEl.style.display === 'none';
  costEl.style.display = isHidden ? 'block' : 'none';
  if (profitBox) profitBox.style.display = isHidden ? '' : 'none';
  if (hintEl) hintEl.textContent = isHidden ? '(👁 اضغط للإخفاء)' : '(🔒 اضغط للعرض)';
}

function openProductDetailSheet(productId) {
  const prod = state.products.find(p => String(p.id) === String(productId) || String(p.code) === String(productId));
  if (!prod) {
    showToast('الصنف غير موجود', 'warning');
    return;
  }
  _pdsCurrentProductId = String(prod.id);

  // تحديث رابط المتصفح وعنوان الصفحة لسهولة مشاركة الصنف
  if (typeof window !== 'undefined' && window.history) {
    const prodUrl = '/product/' + encodeURIComponent(prod.id);
    const prodTitle = (prod.name || 'تفاصيل الصنف') + ' | ' + ((state.settings && state.settings.companyName) || 'رامز عطاطرة');
    document.title = prodTitle;
    if (window.location.pathname !== prodUrl) {
      window.history.pushState({ modal: 'product', id: prod.id }, prodTitle, prodUrl);
    }
  }

  const currency = (state.settings && state.settings.currency) || 'شيكل';
  const cost = parseFloat(prod.costPrice) || 0;
  const sell = parseFloat(prod.sellPrice) || 0;
  const profit = sell - cost;
  const profitPct = sell > 0 ? Math.round((profit / sell) * 100) : 0;
  const stock = Math.max(0, parseInt(prod.stock) || 0);

  // استخراج مصفوفة الصور
  let imgs = [];
  if (Array.isArray(prod.images) && prod.images.length > 0) {
    imgs = prod.images.filter(img => typeof img === 'string' && img.trim());
  } else if (prod.image && typeof prod.image === 'string' && prod.image.trim()) {
    imgs = [prod.image.trim()];
  }
  if (imgs.length === 0) imgs = [DEFAULT_PRODUCT_IMG];

  // الصورة الرئيسية
  const mainImg = document.getElementById('pdsProductImg');
  if (mainImg) {
    mainImg.src = imgs[0];
    mainImg.alt = prod.name || '';
    mainImg.onerror = function() { this.src = DEFAULT_PRODUCT_IMG; };
  }

  // شريط الصور المصغرة في حال وجود أكثر من صورة
  const strip = document.getElementById('pdsThumbnailsStrip');
  if (strip) {
    if (imgs.length > 1) {
      strip.style.display = 'flex';
      strip.innerHTML = imgs.map((src, i) => `
        <button type="button" class="pds-thumb-btn ${i === 0 ? 'active' : ''}" onclick="pdsSelectThumbnail('${escapeHtml(src)}', this)">
          <img src="${escapeHtml(src)}" alt="" onerror="this.src=DEFAULT_PRODUCT_IMG">
        </button>
      `).join('');
    } else {
      strip.style.display = 'none';
      strip.innerHTML = '';
    }
  }

  // اسم الصنف والكود
  const nameEl = document.getElementById('pdsProductName');
  if (nameEl) nameEl.textContent = prod.name || 'بدون اسم';

  const codeEl = document.getElementById('pdsProductCode');
  if (codeEl) codeEl.textContent = prod.code ? `كود: [${prod.code}]` : 'بدون كود';

  // شارات التصنيف والمصنع
  const catBadge = document.getElementById('pdsCategoryBadge');
  if (catBadge) {
    catBadge.textContent = prod.category || prod.mainCategory || 'عام';
    catBadge.style.display = 'inline-block';
  }

  const brandBadge = document.getElementById('pdsBrandBadge');
  if (brandBadge) {
    if (prod.brand && prod.brand !== 'أخرى') {
      brandBadge.textContent = `🏷️ ${prod.brand}`;
      brandBadge.style.display = 'inline-block';
    } else {
      brandBadge.style.display = 'none';
    }
  }

  // حالة المخزون
  const stockBadge = document.getElementById('pdsStockBadge');
  if (stockBadge) {
    if (stock > 0) {
      stockBadge.textContent = `🟢 متوفر في المخزون (${stock} قطعة)`;
      stockBadge.className = 'pds-badge-stock available';
    } else {
      stockBadge.textContent = '🔴 نفد من المخزون (0)';
      stockBadge.className = 'pds-badge-stock zero';
    }
  }

  // الأسعار (عرض فاخر فقط دون مدخلات قابلة للتعديل)
  const sellEl = document.getElementById('pdsSellPriceDisplay');
  if (sellEl) sellEl.textContent = `${sell.toLocaleString('en-US')} ${currency}`;

  const costEl = document.getElementById('pdsCostPriceDisplay');
  if (costEl) {
    costEl.textContent = `${cost.toLocaleString('en-US')} ${currency}`;
    costEl.style.display = 'none';
  }
  const pdsHint = document.getElementById('pdsCostHint');
  if (pdsHint) pdsHint.textContent = '(🔒 اضغط للعرض)';

  const profitBox = document.getElementById('pdsProfitBox');
  if (profitBox) profitBox.style.display = 'none';

  const profitEl = document.getElementById('pdsProfitDisplay');
  if (profitEl) {
    if (sell === 0 && cost === 0) {
      profitEl.textContent = '—';
    } else {
      const sign = profit >= 0 ? '+' : '';
      profitEl.textContent = `${sign}${profit.toLocaleString('en-US')} ${currency} (${profitPct}%)`;
      profitEl.style.color = profit >= 0 ? '#4338ca' : '#dc2626';
    }
  }

  // المواصفات والوصف
  const descEl = document.getElementById('pdsDescriptionDisplay');
  if (descEl) {
    if (prod.description && prod.description.trim()) {
      descEl.textContent = prod.description.trim();
      descEl.style.fontStyle = 'normal';
      descEl.style.color = '#334155';
    } else {
      descEl.textContent = 'لا توجد ملاحظات أو مواصفات إضافية مسجلة لهذا الصنف.';
      descEl.style.fontStyle = 'italic';
      descEl.style.color = '#94a3b8';
    }
    if (prod._descTruncated) {
      fetch('/api/products/' + encodeURIComponent(prod.id))
        .then(r => r.json())
        .then(data => {
          if (data && data.success && data.product) {
            prod.description = data.product.description || '';
            delete prod._descTruncated;
            if (_pdsCurrentProductId === String(prod.id) && descEl) {
              descEl.textContent = prod.description.trim() || 'لا توجد ملاحظات أو مواصفات إضافية مسجلة لهذا الصنف.';
            }
          }
        })
        .catch(() => {});
    }
  }

  // زر الإضافة للفاتورة
  const addBtn = document.getElementById('pdsAddToCartBtn');
  if (addBtn) {
    addBtn.innerHTML = stock === 0
      ? '<span>⚠️</span><span>إضافة للفاتورة رغم النفاد</span>'
      : '<span>🛒</span><span>إضافة للفاتورة</span>';
  }

  // إظهار النافذة وتجميد تمرير الصفحة الخلفية
  const sheet = document.getElementById('productDetailSheet');
  if (sheet) sheet.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function pdsSelectThumbnail(src, btn) {
  const mainImg = document.getElementById('pdsProductImg');
  if (mainImg) mainImg.src = src;
  document.querySelectorAll('.pds-thumb-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
}

function pdsAddToCartAction() {
  if (!_pdsCurrentProductId) return;
  const prodId = _pdsCurrentProductId;
  closeProductDetailSheet();
  addToCart(prodId);
  showToast('🛒 تمت إضافة الصنف للفاتورة بنجاح', 'success');
}

function pdsOpenImageGallery() {
  if (!_pdsCurrentProductId) return;
  openProductCustomerPreview(_pdsCurrentProductId, 0);
}

function closeProductDetailSheet() {
  const sheet = document.getElementById('productDetailSheet');
  if (sheet) {
    sheet.classList.remove('active');
    sheet.style.display = 'none';
  }
  _pdsCurrentProductId = null;
  if (typeof window !== 'undefined' && window.history) {
    const activeTab = document.querySelector('.tab-content.active');
    const tabId = activeTab ? activeTab.id.replace('tab-', '') : 'catalog';
    const backUrl = TAB_TO_ROUTE[tabId] || '/home';
    document.title = PAGE_TITLES[tabId] || 'نظام أبو رامز للمبيعات';
    if (window.location.pathname.startsWith('/product/')) {
      window.history.pushState(null, document.title, backUrl);
    }
  }
  document.body.style.overflow = '';
  _pdsCurrentProductId = null;
}


// =============================================================
// نظام التنقل بالرجوع الذكي (Smart Back Button & History Navigation)
// يمنع خروج المستخدم غير المقصود من الموقع عند الضغط على زر الرجوع في الهاتف أو المتصفح
// ويقوم بإغلاق النوافذ المنبثقة أولاً، ثم التبديل للتبويب الرئيسي، ثم التأكيد قبل الخروج
// =============================================================
(function initSmartHistoryNavigation() {
  let isNavigatingBack = false;
  let lastBackPressTime = 0;

  // تهيئة نقطة البداية في سجل التصفح
  try {
    if (!history.state || !history.state.posAppRoot) {
      history.replaceState({ posAppRoot: true, page: 'home' }, '');
    }
  } catch (e) {}

  window.pushModalHistoryState = function(modalId) {
    try {
      history.pushState({ posModalOpen: true, modalId: modalId, timestamp: Date.now() }, '');
    } catch (e) {}
  };

  // مراقبة ظهور النوافذ المنبثقة تلقائياً لدفع حالة في السجل
  const activeModalSet = new Set();
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      const target = mutation.target;
      if (!target || !(target instanceof HTMLElement)) return;

      const isModal = target.classList.contains('modal-backdrop') || 
                      target.classList.contains('modal-overlay') ||
                      target.id === 'modalStocktakeSheet' ||
                      target.id === 'productDetailSheet';

      if (!isModal || target.id === 'pinLockScreen') return;

      const isVisible = target.classList.contains('active') || 
                        target.style.display === 'flex' || 
                        target.style.display === 'block';

      if (isVisible && !activeModalSet.has(target)) {
        activeModalSet.add(target);
        if (!isNavigatingBack) {
          window.pushModalHistoryState(target.id);
        }
      } else if (!isVisible && activeModalSet.has(target)) {
        activeModalSet.delete(target);
      }
    });
  });

  // مراقبة ظهور النوافذ المنبثقة بشكل خفيف وعالي الأداء
  function initModalBackdropObserver() {
    try {
      const modalElements = document.querySelectorAll('.modal-backdrop, .modal-overlay, #modalStocktakeSheet, #productDetailSheet');
      modalElements.forEach(m => {
        if (m.id === 'pinLockScreen') return;
        observer.observe(m, {
          attributes: true,
          attributeFilter: ['class', 'style']
        });
      });
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initModalBackdropObserver);
  } else {
    initModalBackdropObserver();
  }

  // الاستماع لزر الرجوع الفعلي بهواتف أندرويد وآيفون والمتصفح
  window.addEventListener('popstate', (event) => {
    isNavigatingBack = true;

    // 1. فحص هل توجد أي نافذة منبثقة مفتوحة حالياً؟
    const openModals = Array.from(document.querySelectorAll(
      '.modal-backdrop.active, .modal-backdrop[style*="display: flex"], .modal-backdrop[style*="display: block"], ' +
      '.modal-overlay.active, .modal-overlay[style*="display: flex"], .modal-overlay[style*="display: block"], ' +
      '#modalStocktakeSheet.active, #customerDebtsModal.active, #inventoryReportModal.active, #productDetailSheet[style*="display: block"]'
    )).filter(m => m.id !== 'pinLockScreen' && getComputedStyle(m).display !== 'none');

    if (openModals.length > 0) {
      // إغلاق النافذة العلوية المفتوحة
      const topModal = openModals[openModals.length - 1];

      // إغلاق مخصص لبعض النوافذ المعروفة
      if (topModal.id === 'modalStocktakeSheet' && typeof closeStocktakeSheetModal === 'function') {
        closeStocktakeSheetModal();
      } else if (topModal.id === 'productDetailSheet' && typeof closeProductDetailSheet === 'function') {
        closeProductDetailSheet();
      } else {
        const closeBtn = topModal.querySelector('.close-btn, .modal-close, button[onclick*="close"], .btn-close');
        if (closeBtn && typeof closeBtn.click === 'function') {
          closeBtn.click();
        } else {
          topModal.classList.remove('active');
          topModal.style.display = 'none';
        }
      }

      setTimeout(() => { isNavigatingBack = false; }, 80);
      return;
    }

    // 2. التنقل السلس بين واجهات وصفحات النظام عبر أزرار الرجوع والتقدم في المتصفح
    const pParts = window.location.pathname.replace(/^\/+/, '').split('/');
    const isAdm = pParts[0].toLowerCase() === 'admin';
    const currentPath = (isAdm ? (pParts[1] || '') : pParts[0]).toLowerCase();
    const currentSub = (isAdm ? (pParts[2] || '') : '').toLowerCase();
    const targetTab = (event.state && event.state.tabId) ? event.state.tabId : (ROUTE_MAP[currentPath] || 'catalog');
    const targetSub = (event.state && event.state.subId) || currentSub || '';
    
    const activeTab = document.querySelector('.tab-content.active');
    const currentTabId = activeTab ? activeTab.id.replace('tab-', '') : '';

    if (targetTab && targetTab !== currentTabId) {
      actuallySwitchTab(targetTab, false);
      if (targetTab === 'store-manager') {
        switchStoreSubtab(targetSub || 'orders', false);
      }
      setTimeout(() => { isNavigatingBack = false; }, 80);
      return;
    } else if (targetTab === 'store-manager' && targetSub) {
      switchStoreSubtab(targetSub, false);
      setTimeout(() => { isNavigatingBack = false; }, 80);
      return;
    }

    // 3. إذا كان المستخدم في الشاشة الرئيسية ولا توجد نوافذ
    // حماية الخروج العرضي (Double tap back to exit)
    const now = Date.now();
    if (now - lastBackPressTime < 2200) {
      // ضغطتين متتاليتين -> السماح بالخروج
      return;
    }

    // الضغطة الأولى: منع الخروج وإظهار إشعار تأكيد
    lastBackPressTime = now;
    history.pushState({ posAppRoot: true, page: 'home' }, '');
    if (typeof showToast === 'function') {
      showToast('اضغط رجوع مرة أخرى خلال ثانيتين للخروج من النظام ↩️', 'info');
    }
    setTimeout(() => { isNavigatingBack = false; }, 80);
  });
})();


// =============================================================
// النظام الصوتي الذكي — مُستخرجة إلى js/modules/audio-synth.js
// =============================================================


// =============================================================
// المشاركة الذكية عبر واتساب ونسخ الروابط المباشرة المعزولة للزبائن
// (Secure Customer Standalone Previews - WhatsApp & 1-Click Sharing)
// =============================================================
function getPublicPreviewBaseUrl() {
  const custom = (state.settings && state.settings.previewBaseUrl) ? state.settings.previewBaseUrl.trim() : '';
  if (custom && !custom.includes('admin') && !custom.includes('onrender') && !custom.includes('aboramez.store')) {
    return custom.replace(/\/+$/, '');
  }
  // حماية صارمة 100%: منع ظهور رابط الأدمن السري للزبائن في أي رابط معاينة
  return 'https://aboramez.ramez.pro';
}

function shareCurrentProductWhatsApp() {
  if (!_pdsCurrentProductId) return;
  const prod = (state.products || []).find(p => String(p.id) === String(_pdsCurrentProductId));
  if (!prod) return;
  const currency = (state.settings && state.settings.currency) || 'شيكل';
  const url = getPublicPreviewBaseUrl() + '/p/' + encodeURIComponent(prod.id);
  const text = 
`🛍️ *${prod.name || 'صنف'}*
💰 *السعر:* ${(parseFloat(prod.sellPrice) || 0).toLocaleString('en-US')} ${currency}
🏷️ *الماركة:* ${prod.brand || 'عام'}
📦 *كود الصنف:* ${prod.code || '--'}
${prod.stock > 0 ? '✅ *الحالة:* متوفر بالمستودع' : '⚠️ *الحالة:* يرجى مراجعة التوفر'}

🔗 *تفاصيل وصور الصنف في الرابط المباشر:*
${url}`;

  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
}

function copyCurrentProductLink() {
  if (!_pdsCurrentProductId) return;
  const url = getPublicPreviewBaseUrl() + '/p/' + encodeURIComponent(_pdsCurrentProductId);
  navigator.clipboard.writeText(url).then(() => {
    showToast('تم نسخ رابط الصنف بنجاح! جاهز للمشاركة 📋', 'success');
    playSoundSuccess();
  }).catch(() => {
    showToast(url, 'info');
  });
}

function shareCustomerStatementWhatsApp() {
  if (!currentStatementData || !currentStatementData.customer) return;
  const c = currentStatementData.customer;
  const cur = (state.settings && state.settings.currency) || 'شيكل';
  const bal = parseFloat(c.balance) || 0;
  const balText = bal > 0 ? `دين مستحق: ${bal.toLocaleString('en-US')} ${cur}` :
                  (bal < 0 ? `رصيد لصالحه: ${Math.abs(bal).toLocaleString('en-US')} ${cur}` : `رصيد خالص (مسدد)`);
  const url = getPublicPreviewBaseUrl() + '/v/statement/' + encodeURIComponent(c.id || c.systemNumber || c.shamelCode);
  const phone = (c.mobile || c.phone || '').replace(/[^\d+]/g, '');
  const cleanPhone = phone.startsWith('0') ? '970' + phone.slice(1) : phone;

  const text = 
`📄 *كشف حساب مالي تفصيلي - ${(state.settings && state.settings.companyName) || 'رامز عطاطرة'}*
━━━━━━━━━━━━━━━━━━
👤 *السيد/ة:* ${c.name}
💰 *الرصيد المالي الحالي:* *${balText}*
📅 *تاريخ الإصدار:* ${new Date().toLocaleDateString('ar-EG')}

🔗 *يمكنك مراجعة كافة الفواتير والسندات وتفاصيل الحساب عبر الرابط المعتمد:*
${url}`;

  const waUrl = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(waUrl, '_blank');
}

function copyCustomerStatementLink() {
  if (!currentStatementData || !currentStatementData.customer) return;
  const c = currentStatementData.customer;
  const url = getPublicPreviewBaseUrl() + '/v/statement/' + encodeURIComponent(c.id || c.systemNumber || c.shamelCode);
  navigator.clipboard.writeText(url).then(() => {
    showToast('تم نسخ رابط كشف الحساب بنجاح! 📋', 'success');
    playSoundSuccess();
  }).catch(() => {
    showToast(url, 'info');
  });
}

function shareCurrentInvoiceWhatsApp() {
  if (!state.currentViewingInvoice) return;
  const inv = state.currentViewingInvoice;
  const cur = (state.settings && state.settings.currency) || 'شيكل';
  const url = getPublicPreviewBaseUrl() + '/v/invoice/' + encodeURIComponent(inv.id || inv.invoiceNumber);
  const phone = (inv.customerPhone || '').replace(/[^\d+]/g, '');
  const cleanPhone = phone.startsWith('0') ? '970' + phone.slice(1) : phone;

  const text = 
`🧾 *فاتورة مبيعات رقم #${inv.invoiceNumber || inv.id}*
🏢 *${(state.settings && state.settings.companyName) || 'رامز عطاطرة'}*
━━━━━━━━━━━━━━━━━━
👤 *الزبون:* ${inv.customerName || inv.partyName || 'نقداً'}
💵 *الإجمالي:* ${(inv.totalAmount || inv.summary?.totalAmount || 0).toLocaleString('en-US')} ${cur}
💳 *طريقة الدفع:* ${inv.paymentMethod === 'cash' ? 'كاش نقدي' : (inv.paymentMethod === 'check' ? 'شيك' : 'أقساط وذمم')}
📦 *عدد الأصناف:* ${(inv.items || []).length} صنف

🔗 *لمشاهدة الفاتورة المعتمدة والأصناف بالتفصيل:*
${url}`;

  const waUrl = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(waUrl, '_blank');
}

function copyCurrentInvoiceLink() {
  if (!state.currentViewingInvoice) return;
  const inv = state.currentViewingInvoice;
  const url = getPublicPreviewBaseUrl() + '/v/invoice/' + encodeURIComponent(inv.id || inv.invoiceNumber);
  navigator.clipboard.writeText(url).then(() => {
    showToast('تم نسخ رابط الفاتورة بنجاح! 📋', 'success');
    playSoundSuccess();
  }).catch(() => {
    showToast(url, 'info');
  });
}

function shareCurrentReceiptWhatsApp() {
  if (!state.currentViewingReceipt) return;
  const r = state.currentViewingReceipt;
  const cur = (state.settings && state.settings.currency) || 'شيكل';
  const vNum = r.receiptNumber || r.voucherNumber || r.id;
  const isPay = r.voucherType === 'payment' || r.typeCode === 'P';
  const vTitle = isPay ? 'سند صرف' : 'سند قبض';
  const url = getPublicPreviewBaseUrl() + '/v/receipt/' + encodeURIComponent(r.id || vNum);
  const phone = (r.customerPhone || '').replace(/[^\d+]/g, '');
  const cleanPhone = phone.startsWith('0') ? '970' + phone.slice(1) : phone;

  const text = 
`📄 *${vTitle} مالي رقم #${vNum}*
🏢 *${(state.settings && state.settings.companyName) || 'رامز عطاطرة'}*
━━━━━━━━━━━━━━━━━━
👤 *استلمنا من السيد/ة:* ${r.customerName || 'السيد المحترم'}
💰 *المبلغ المدفوع:* ${(parseFloat(r.amount) || 0).toLocaleString('en-US')} ${cur}
📅 *التاريخ:* ${new Date(r.createdAt || Date.now()).toLocaleDateString('ar-EG')}
${r.description ? `📝 *البيان:* ${r.description}\n` : ''}
🔗 *معاينة وطباعة السند المالي الرسمي:*
${url}`;

  const waUrl = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(waUrl, '_blank');
}

function copyCurrentReceiptLink() {
  if (!state.currentViewingReceipt) return;
  const r = state.currentViewingReceipt;
  const url = getPublicPreviewBaseUrl() + '/v/receipt/' + encodeURIComponent(r.id || r.receiptNumber || r.voucherNumber);
  navigator.clipboard.writeText(url).then(() => {
    showToast('تم نسخ رابط سند القبض بنجاح! 📋', 'success');
    playSoundSuccess();
  }).catch(() => {
    showToast(url, 'info');
  });
}

// =============================================================
// البحث الشامل الذكي الموحد (Global Spotlight Omnisearch - Ctrl + K)
// =============================================================
let _gSearchCategory = 'all';

function openGlobalSearchModal() {
  const modal = document.getElementById('globalSearchModal');
  const input = document.getElementById('globalSearchInput');
  if (modal) {
    modal.style.display = 'flex';
    playSoundSuccess();
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 80);
    }
  }
}

function closeGlobalSearchModal() {
  const modal = document.getElementById('globalSearchModal');
  if (modal) modal.style.display = 'none';
}

function setGlobalSearchCategory(cat, btn) {
  _gSearchCategory = cat;
  document.querySelectorAll('.gsearch-chip').forEach(c => c.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const input = document.getElementById('globalSearchInput');
  if (input) doGlobalSearch(input.value);
}

function doGlobalSearch(q) {
  const container = document.getElementById('globalSearchResults');
  if (!container) return;
  q = (q || '').trim().toLowerCase();

  if (!q) {
    container.innerHTML = `
      <div style="text-align: center; padding: 2.5rem 1rem; color: #94a3b8;">
        <div style="font-size: 2.2rem; margin-bottom: 0.5rem;">⚡</div>
        <div style="font-weight: 700; color: #475569; font-size: 1.05rem;">البحث الفوري الذكي الموحد</div>
        <div style="font-size: 0.82rem; margin-top: 0.25rem;">اكتب أي اسم، رقم، باركود، أو رقم فاتورة للبحث في كامل أقسام النظام في آن واحد</div>
      </div>`;
    return;
  }

  const cur = (state.settings && state.settings.currency) || 'شيكل';
  let html = '';
  let totalFound = 0;

  // 1. الأصناف والمنتجات
  if (_gSearchCategory === 'all' || _gSearchCategory === 'products') {
    const matchedProds = (state.products || []).filter(p =>
      String(p.name || '').toLowerCase().includes(q) ||
      String(p.code || '').toLowerCase().includes(q) ||
      String(p.barcode || '').toLowerCase().includes(q) ||
      String(p.brand || '').toLowerCase().includes(q)
    ).slice(0, 8);

    if (matchedProds.length > 0) {
      totalFound += matchedProds.length;
      html += `<div style="font-size: 0.78rem; font-weight: 800; color: #64748b; padding: 0.4rem 0.6rem; text-transform: uppercase;">📦 الأصناف والمنتجات (${matchedProds.length})</div>`;
      html += matchedProds.map(p => `
        <div onclick="closeGlobalSearchModal(); openProductDetailSheet('${p.id}')" style="display: flex; align-items: center; justify-content: space-between; padding: 0.6rem 0.75rem; border-radius: 8px; cursor: pointer; transition: background 0.15s; margin-bottom: 3px;" onmouseover="this.style.background='#f1f5f9'" onmouseout="this.style.background='transparent'">
          <div style="display: flex; align-items: center; gap: 0.65rem;">
            <div style="width: 36px; height: 36px; border-radius: 6px; background: #e2e8f0; display: flex; align-items: center; justify-content: center; font-size: 1.1rem; overflow: hidden;">
              ${(p.image || p.images?.[0]) ? `<img src="${p.image || p.images[0]}" style="width:100%; height:100%; object-fit:cover;">` : '📦'}
            </div>
            <div>
              <div style="font-weight: 700; font-size: 0.9rem; color: #0f172a;">${escapeHtml(p.name)}</div>
              <div style="font-size: 0.75rem; color: #64748b;">كود: ${p.code || '--'} | الماركة: ${p.brand || 'عام'} | متوفر: <strong>${p.stock || 0}</strong></div>
            </div>
          </div>
          <div style="font-weight: 800; color: #2563eb; font-size: 0.95rem;">
            ${(parseFloat(p.sellPrice) || 0).toLocaleString('en-US')} ${cur}
          </div>
        </div>
      `).join('');
    }
  }

  // 2. الزبائن والموردين
  if (_gSearchCategory === 'all' || _gSearchCategory === 'customers') {
    const matchedCusts = (state.customers || []).filter(c =>
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.phone || '').includes(q) ||
      String(c.mobile || '').includes(q) ||
      String(c.systemNumber || '').toLowerCase().includes(q) ||
      String(c.shamelCode || '').toLowerCase().includes(q)
    ).slice(0, 6);

    if (matchedCusts.length > 0) {
      totalFound += matchedCusts.length;
      html += `<div style="font-size: 0.78rem; font-weight: 800; color: #64748b; padding: 0.6rem 0.6rem 0.3rem; border-top: 1px solid #f1f5f9; text-transform: uppercase;">👥 الزبائن والموردين (${matchedCusts.length})</div>`;
      html += matchedCusts.map(c => {
        const bal = parseFloat(c.balance) || 0;
        return `
          <div onclick="closeGlobalSearchModal(); switchTab('customers'); openCustomerStatementModal('${c.id}')" style="display: flex; align-items: center; justify-content: space-between; padding: 0.6rem 0.75rem; border-radius: 8px; cursor: pointer; transition: background 0.15s; margin-bottom: 3px;" onmouseover="this.style.background='#f1f5f9'" onmouseout="this.style.background='transparent'">
            <div style="display: flex; align-items: center; gap: 0.65rem;">
              <span style="font-size: 1.35rem;">${c.isSupplier ? '🏢' : '👤'}</span>
              <div>
                <div style="font-weight: 700; font-size: 0.9rem; color: #0f172a;">${escapeHtml(c.name)}</div>
                <div style="font-size: 0.75rem; color: #64748b;">حساب #${c.systemNumber || c.shamelCode || '--'} ${c.phone ? ' | هاتف: ' + c.phone : ''}</div>
              </div>
            </div>
            <div style="text-align: left;">
              <div style="font-weight: 800; font-size: 0.92rem; color: ${bal > 0 ? '#dc2626' : (bal < 0 ? '#2563eb' : '#16a34a')};">
                ${bal > 0 ? 'دين: ' + bal.toLocaleString('en-US') + ' ' + cur : (bal < 0 ? 'له: ' + Math.abs(bal).toLocaleString('en-US') + ' ' + cur : 'خالص')}
              </div>
              <div style="font-size: 0.72rem; color: #2563eb; text-decoration: underline;">عرض كشف الحساب 📑</div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // 3. الفواتير
  if (_gSearchCategory === 'all' || _gSearchCategory === 'invoices') {
    const matchedInvs = (state.invoices || []).filter(i =>
      String(i.invoiceNumber || '').toLowerCase().includes(q) ||
      String(i.customerName || '').toLowerCase().includes(q) ||
      String(i.partyName || '').toLowerCase().includes(q)
    ).slice(0, 6);

    if (matchedInvs.length > 0) {
      totalFound += matchedInvs.length;
      html += `<div style="font-size: 0.78rem; font-weight: 800; color: #64748b; padding: 0.6rem 0.6rem 0.3rem; border-top: 1px solid #f1f5f9; text-transform: uppercase;">🧾 الفواتير الصادرة (${matchedInvs.length})</div>`;
      html += matchedInvs.map(inv => `
        <div onclick="closeGlobalSearchModal(); switchTab('invoices-list'); openInvoiceViewModalById('${inv.id}')" style="display: flex; align-items: center; justify-content: space-between; padding: 0.6rem 0.75rem; border-radius: 8px; cursor: pointer; transition: background 0.15s; margin-bottom: 3px;" onmouseover="this.style.background='#f1f5f9'" onmouseout="this.style.background='transparent'">
          <div style="display: flex; align-items: center; gap: 0.65rem;">
            <span style="font-size: 1.35rem;">🧾</span>
            <div>
              <div style="font-weight: 700; font-size: 0.9rem; color: #0f172a;">فاتورة #${inv.invoiceNumber || inv.id} — ${escapeHtml(inv.customerName || inv.partyName || 'نقداً')}</div>
              <div style="font-size: 0.75rem; color: #64748b;">${formatAppDateTime(inv.createdAt)} | ${inv.paymentMethod === 'cash' ? '💵 كاش' : '📝 شيك / ذمم'}</div>
            </div>
          </div>
          <div style="font-weight: 800; color: #0f172a; font-size: 0.95rem;">
            ${(inv.totalAmount || inv.summary?.totalAmount || 0).toLocaleString('en-US')} ${cur}
          </div>
        </div>
      `).join('');
    }
  }

  // 4. سندات القبض والصرف
  if (_gSearchCategory === 'all' || _gSearchCategory === 'vouchers') {
    const matchedRcps = (state.receipts || []).filter(r =>
      String(r.receiptNumber || r.voucherNumber || '').toLowerCase().includes(q) ||
      String(r.customerName || '').toLowerCase().includes(q) ||
      String(r.description || '').toLowerCase().includes(q)
    ).slice(0, 5);

    if (matchedRcps.length > 0) {
      totalFound += matchedRcps.length;
      html += `<div style="font-size: 0.78rem; font-weight: 800; color: #64748b; padding: 0.6rem 0.6rem 0.3rem; border-top: 1px solid #f1f5f9; text-transform: uppercase;">💰 سندات القبض والصرف (${matchedRcps.length})</div>`;
      html += matchedRcps.map(r => `
        <div onclick="closeGlobalSearchModal(); switchTab('receipts'); viewReceipt('${r.id}')" style="display: flex; align-items: center; justify-content: space-between; padding: 0.6rem 0.75rem; border-radius: 8px; cursor: pointer; transition: background 0.15s; margin-bottom: 3px;" onmouseover="this.style.background='#f1f5f9'" onmouseout="this.style.background='transparent'">
          <div style="display: flex; align-items: center; gap: 0.65rem;">
            <span style="font-size: 1.35rem;">${r.voucherType === 'payment' ? '📤' : '💰'}</span>
            <div>
              <div style="font-weight: 700; font-size: 0.9rem; color: #0f172a;">سند #${r.receiptNumber || r.voucherNumber || r.id} — ${escapeHtml(r.customerName || 'نقداً')}</div>
              <div style="font-size: 0.75rem; color: #64748b;">${formatAppDateTime(r.createdAt)} ${r.description ? ' | ' + escapeHtml(r.description) : ''}</div>
            </div>
          </div>
          <div style="font-weight: 800; color: #16a34a; font-size: 0.95rem;">
            ${(r.amount || 0).toLocaleString('en-US')} ${cur}
          </div>
        </div>
      `).join('');
    }
  }

  if (totalFound === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 2rem 1rem; color: #64748b;">
        <div style="font-size: 1.8rem; margin-bottom: 0.35rem;">🔍</div>
        <div style="font-weight: 700; color: #0f172a;">لا توجد أي نتائج مطابقة لـ "${escapeHtml(q)}"</div>
        <div style="font-size: 0.8rem; color: #94a3b8; margin-top: 0.2rem;">تأكد من كتابة الكلمة بشكل صحيح أو قم بالبحث برقم الهاتف أو الكود</div>
      </div>`;
  } else {
    container.innerHTML = html;
  }
}

// =============================================================
// مستمع اختصارات لوحة المفاتيح الذكي (Smart POS & Global Shortcuts)
// =============================================================
document.addEventListener('keydown', function(e) {
  // 1. Ctrl + K أو Cmd + K: فتح البحث الشامل
  if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault();
    openGlobalSearchModal();
    return;
  }

  // 2. Esc: إغلاق البحث الشامل إذا كان مفتوحاً
  if (e.key === 'Escape') {
    const gModal = document.getElementById('globalSearchModal');
    if (gModal && gModal.style.display === 'flex') {
      closeGlobalSearchModal();
      return;
    }
  }

  // 3. F1: دفع كاش فوري في الكاشير / الفاتورة
  if (e.key === 'F1') {
    e.preventDefault();
    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && (activeTab.id === 'tab-create-invoice' || activeTab.id === 'tab-pos')) {
      const payCashBtn = document.getElementById('btnPayCash') || document.querySelector('input[value="cash"]');
      if (payCashBtn) {
        payCashBtn.click();
        playSoundSuccess();
        showToast('تم اختيار الدفع كاش (F1) 💵', 'info');
      }
    }
    return;
  }

  // 4. F2: دفع شيك / ذمم في الكاشير
  if (e.key === 'F2') {
    e.preventDefault();
    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && (activeTab.id === 'tab-create-invoice' || activeTab.id === 'tab-pos')) {
      const payCheckBtn = document.getElementById('btnPayCheck') || document.querySelector('input[value="check"]');
      if (payCheckBtn) {
        payCheckBtn.click();
        playSoundSuccess();
        showToast('تم اختيار الدفع بشيك (F2) 📝', 'info');
      }
    }
    return;
  }

  // 5. F4: طباعة الفاتورة المعروضة حالياً
  if (e.key === 'F4') {
    const invModal = document.getElementById('invoiceViewModal');
    if (invModal && invModal.classList.contains('active')) {
      e.preventDefault();
      printSinglePage('printableArea');
      return;
    }
  }
});

// مراقبة الاتصال بالإنترنت والعمل غير المتصل
window.addEventListener('offline', function() {
  playSoundWarning();
  showToast('⚠️ انقطع الاتصال بالإنترنت! يمكنك متابعة العمل وتصفح الأصناف محلياً.', 'warning');
});

window.addEventListener('online', function() {
  playSoundSuccess();
  showToast('✅ عاد الاتصال بالإنترنت بنجاح! تم التحقق من مزامنة النظام.', 'success');
});


// =============================================================
// إدارة وضع المعاينة العامة للزبائن (Public Showcase Mode)
// =============================================================
function enterPublicViewMode() {
  document.body.classList.add('public-view-mode');
  const compName = (state.settings && state.settings.companyName) || 'رامز عطاطرة';
  const headerTitle = document.getElementById('pubHeaderCompanyName');
  if (headerTitle) headerTitle.textContent = compName;

  const phone = ((state.settings && state.settings.companyPhone) || '').replace(/[^\d+]/g, '');
  const cleanPhone = phone.startsWith('0') ? '970' + phone.slice(1) : phone;
  const waBtn = document.getElementById('pubHeaderWhatsAppBtn');
  if (waBtn) {
    waBtn.href = cleanPhone ? `https://wa.me/${cleanPhone}` : 'https://wa.me/';
  }
}

function exitPublicViewMode() {
  document.body.classList.remove('public-view-mode');
  showToast('مرحباً بك مجدداً في نظام الإدارة والمبيعات 👑', 'info');
  switchTab('catalog');
}



// ================================================================
// لوحة تحكم إدارة المتجر الإلكتروني العام والطلبات (Store Manager Client)
// ================================================================
let _storeManagerConfig = null;
let _storeManagerOrders = [];
let _storeManagerAllProducts = [];

const STORE_SUBTAB_TITLES = {
  'orders': 'الطلبات الإلكترونية | إدارة المتجر',
  'categories': 'أقسام المعرض والصور | إدارة المتجر',
  'brands': 'العلامات التجارية والماركات | إدارة المتجر',
  'offers': 'العروض والنافذة المنبثقة | إدارة المتجر',
  'bundles': 'باقات التوفير وتجهيز العرسان | إدارة المتجر',
  'featured': 'مختارات المعرض | إدارة المتجر',
  'delivery': 'مناطق وأسعار التوصيل | إدارة المتجر',
  'products': 'تخصيص أسماء الأصناف والظهور | إدارة المتجر',
  'restock': 'تنبيهات التوفر | إدارة المتجر',
  'settings': 'نصوص وبيانات المتجر الكاملة | إدارة المتجر'
};

function updateStoreManagerKpiBar() {
  const setKpi = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  const pendingOrders = Array.isArray(_storeManagerOrders) ? _storeManagerOrders.filter(o => o.status === 'pending').length : 0;
  const cfg = _storeManagerConfig || {};
  const cats = Array.isArray(cfg.categories) ? cfg.categories.filter(c => c && c.visible !== false).length : 0;
  const brands = Array.isArray(cfg.brands) ? cfg.brands.filter(b => b && b.visible !== false).length : 0;
  const offers = Array.isArray(cfg.offers) ? cfg.offers.filter(o => o && o.visible !== false).length : 0;
  const bundles = Array.isArray(cfg.bundles) ? cfg.bundles.filter(b => b && b.enabled !== false).length : 0;
  const reviews = Array.isArray(cfg.customerReviews) ? cfg.customerReviews.length : 0;
  setKpi('smKpiOrders', pendingOrders);
  setKpi('smKpiCats', cats);
  setKpi('smKpiBrands', brands);
  setKpi('smKpiOffers', offers);
  setKpi('smKpiBundles', bundles);
  setKpi('smKpiReviews', reviews);
  const subBundlesCnt = document.getElementById('storeSubBundlesCount');
  if (subBundlesCnt) subBundlesCnt.textContent = bundles;
}

function switchStoreSubtab(subId, updateUrl = true) {
  const validSub = ['orders', 'categories', 'brands', 'offers', 'bundles', 'featured', 'delivery', 'products', 'restock', 'settings'].includes(subId) ? subId : 'orders';

  document.querySelectorAll('.store-pane').forEach(el => el.style.display = 'none');
  document.querySelectorAll('.store-subtab-btn').forEach(b => {
    b.style.background = '#ffffff';
    b.style.color = '#334155';
    b.style.borderColor = '#cbd5e1';
    b.classList.remove('active');
  });

  const pane = document.getElementById('storePane-' + validSub);
  const btn = document.getElementById('subBtn' + validSub.charAt(0).toUpperCase() + validSub.slice(1));
  if (pane) pane.style.display = 'block';
  if (btn) {
    btn.style.background = '#2563eb';
    btn.style.color = '#ffffff';
    btn.style.borderColor = '#2563eb';
    btn.classList.add('active');
  }

  // تحديث مسار المتصفح وعنوان الصفحة ذكياً (Dynamic Sub-Page Navigation)
  if (updateUrl && typeof window !== 'undefined' && window.history) {
    const targetUrl = validSub === 'orders' ? '/admin/store-manager' : ('/admin/store-manager/' + validSub);
    const pageTitle = STORE_SUBTAB_TITLES[validSub] || 'إدارة المتجر | رامز عطاطرة';
    document.title = pageTitle;
    if (window.location.pathname !== targetUrl) {
      window.history.pushState({ tabId: 'store-manager', subId: validSub }, pageTitle, targetUrl);
    }
  }

  // Ensure data is loaded
  if (!_storeManagerConfig) {
    loadAdminStoreManager().then(() => {
      refreshStoreSubtabContent(validSub);
    });
    return;
  }

  refreshStoreSubtabContent(validSub);
}

function refreshStoreSubtabContent(subId) {
  if (!_storeManagerConfig) return;
  if (subId === 'categories') {
    renderAdminCategories(_storeManagerConfig.categories || []);
  } else if (subId === 'brands') {
    renderAdminBrands(_storeManagerConfig.brands || []);
  } else if (subId === 'offers') {
    renderAdminOffers(_storeManagerConfig.offers || []);
  } else if (subId === 'bundles') {
    if (_storeManagerAllProducts.length === 0) {
      loadStoreProductsForTable().then(() => renderAdminBundles(_storeManagerConfig.bundles || []));
    } else {
      renderAdminBundles(_storeManagerConfig.bundles || []);
    }
  } else if (subId === 'featured') {
    loadFeaturedTabData();
  } else if (subId === 'delivery') {
    renderAdminDeliveryZones(_storeManagerConfig.deliveryZones || []);
  } else if (subId === 'products') {
    if (_storeManagerAllProducts.length === 0) {
      loadStoreProductsForTable();
    } else {
      searchStoreProductsTable();
    }
  } else if (subId === 'settings') {
    populateStoreSettingsForm(_storeManagerConfig);
    renderAdminReviews(_storeManagerConfig.customerReviews || []);
    renderAdminFaqs(_storeManagerConfig.faqItems || []);
  }
}
function _old_switchStoreSubtab(subId) {
  document.querySelectorAll('.store-pane').forEach(el => el.style.display = 'none');
  document.querySelectorAll('.store-subtab-btn').forEach(b => {
    b.style.background = '#ffffff';
    b.style.color = '#334155';
    b.style.borderColor = '#cbd5e1';
  });

  const pane = document.getElementById('storePane-' + subId);
  const btn = document.getElementById('subBtn' + subId.charAt(0).toUpperCase() + subId.slice(1));
  if (pane) pane.style.display = 'block';
  if (btn) {
    btn.style.background = '#2563eb';
    btn.style.color = '#ffffff';
    btn.style.borderColor = '#2563eb';
  }

  if (subId === 'products' && _storeManagerAllProducts.length === 0) {
    loadStoreProductsForTable();
  }
}

async function loadAdminStoreManager() {
  try {
    const [configRes, ordersRes] = await Promise.all([
      fetch('/api/admin/store-config').then(r => r.json()),
      fetch('/api/admin/orders').then(r => r.json())
    ]);

    if (configRes.success) {
      _storeManagerConfig = configRes.config || {};
      populateStoreSettingsForm(_storeManagerConfig);
      renderAdminCategories(_storeManagerConfig.categories || []);
      renderAdminBrands(_storeManagerConfig.brands || []);
      renderAdminOffers(_storeManagerConfig.offers || []);
      renderAdminBundles(_storeManagerConfig.bundles || []);
      renderAdminReviews(_storeManagerConfig.customerReviews || []);
      renderAdminFaqs(_storeManagerConfig.faqItems || []);
      renderAdminDeliveryZones(_storeManagerConfig.deliveryZones || []);
      populateFeaturedForm(_storeManagerConfig);
    }

    if (ordersRes.success) {
      _storeManagerOrders = ordersRes.orders || [];
      renderAdminOrdersTable(_storeManagerOrders);
      updatePendingOrdersBadges();
    }

    updateStoreManagerKpiBar();
    loadAdminRestockAlerts();
  } catch (err) {
    console.error('Error loading store manager data:', err);
    showToast('حدث خطأ أثناء تحميل بيانات المتجر', 'error');
  }
}

function updatePendingOrdersBadges() {
  const pendingCount = _storeManagerOrders.filter(o => o.status === 'pending').length;
  const navBadge = document.getElementById('adminPendingOrdersBadge');
  const subBadge = document.getElementById('storeSubOrdersCount');
  const headerBadge = document.getElementById('adminHeaderOrdersBadge');
  
  if (navBadge) {
    navBadge.textContent = pendingCount;
    navBadge.style.display = pendingCount > 0 ? 'inline-block' : 'none';
  }
  if (subBadge) {
    subBadge.textContent = pendingCount;
  }
  if (headerBadge) {
    headerBadge.textContent = pendingCount;
    headerBadge.style.display = pendingCount > 0 ? 'inline-block' : 'none';
  }
}

function filterAdminOrdersTable() {
  const filter = document.getElementById('ordersStatusFilter').value;
  let filtered = _storeManagerOrders;
  if (filter !== 'all') {
    filtered = _storeManagerOrders.filter(o => o.status === filter);
  }
  renderAdminOrdersTable(filtered);
}

function renderAdminOrdersTable(orders) {
  const tbody = document.getElementById('adminOrdersTableBody');
  if (!tbody) return;

  if (!orders || orders.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:2.5rem; color:#64748b; font-weight:700;">لا توجد طلبات تطابق الفلتر المحدد</td></tr>';
    return;
  }

  tbody.innerHTML = orders.map(o => {
    let statusBadge = '<span class="badge badge-warning" style="background:#fef3c7; color:#b45309; padding:4px 8px; border-radius:6px; font-weight:800;">⏳ قيد المراجعة</span>';
    if (o.status === 'approved') {
      statusBadge = '<span class="badge badge-success" style="background:#dcfce7; color:#15803d; padding:4px 8px; border-radius:6px; font-weight:800;">✅ معتمد وتم خصم المخزون</span>';
    } else if (o.status === 'cancelled') {
      statusBadge = '<span class="badge badge-danger" style="background:#fee2e2; color:#b91c1c; padding:4px 8px; border-radius:6px; font-weight:800;">✕ ملغي</span>';
    }

    const dateStr = o.createdAt ? new Date(o.createdAt).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) : '--';
    const total = (o.totalAmount || 0).toLocaleString('en-US');
    const itemsCount = (o.items || []).length;
    const cust = o.customer || {};

    return `
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="font-weight:900; font-family:var(--font-num, monospace); color:#1d4ed8;">#${escapeHtml(o.id)}</td>
        <td style="font-size:0.85rem; color:#64748b;">${dateStr}</td>
        <td style="font-weight:800; color:#0f172a;">${escapeHtml(cust.name || '--')}</td>
        <td style="font-family:var(--font-num, monospace);">
          <a href="tel:${escapeHtml(cust.phone || '')}" style="color:#2563eb; text-decoration:none; font-weight:700;">
            ${escapeHtml(cust.phone || '--')}
          </a>
        </td>
        <td style="font-size:0.88rem; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(cust.address || '--')}</td>
        <td style="font-weight:800;">${itemsCount} صنف</td>
        <td style="font-weight:900; color:#0f172a; font-size:1.05rem;">${total} شيكل</td>
        <td>${statusBadge}</td>
        <td>
          <button type="button" class="btn btn-sm btn-primary" onclick="viewAdminOrderDetails('${escapeJsStr(o.id)}')" style="font-weight:700; padding:0.35rem 0.75rem;">
            👁️ معاينة وتفاصيل
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function viewAdminOrderDetails(orderId) {
  const order = _storeManagerOrders.find(o => String(o.id) === String(orderId));
  if (!order) return;

  const modal = document.getElementById('adminOrderDetailsModal');
  const title = document.getElementById('orderModalTitle');
  const body = document.getElementById('orderModalBody');
  const footer = document.getElementById('orderModalFooter');

  title.textContent = 'تفاصيل الطلب الإلكتروني #' + order.id;

  const cust = order.customer || {};
  const dateStr = order.createdAt ? new Date(order.createdAt).toLocaleString('ar-EG', { dateStyle: 'full', timeStyle: 'short' }) : '--';
  const total = (order.totalAmount || 0).toLocaleString('en-US');

  let itemsHtml = (order.items || []).map((it, idx) => {
    const lineTotal = (it.total || (it.price * it.qty) || 0).toLocaleString('en-US');
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:0.6rem 0; border-bottom:1px solid #f1f5f9;">
        <div>
          <div style="font-weight:800; color:#0f172a; font-size:0.95rem;">${idx + 1}. ${escapeHtml(it.name)}</div>
          <div style="font-size:0.8rem; color:#64748b;">
            كود: ${escapeHtml(it.code || '--')} • ماركة: ${escapeHtml(it.brand || '--')}
          </div>
        </div>
        <div style="text-align:left;">
          <div style="font-weight:900; color:#2563eb;">${lineTotal} شيكل</div>
          <div style="font-size:0.8rem; color:#64748b;">(${it.qty} × ${(it.price || 0).toLocaleString('en-US')})</div>
        </div>
      </div>
    `;
  }).join('');

  body.innerHTML = `
    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:1.15rem; margin-bottom:1.25rem;">
      <div style="display:grid; grid-template-columns:repeat(2, 1fr); gap:0.75rem; font-size:0.9rem;">
        <div>👤 <strong>المشتري:</strong> ${escapeHtml(cust.name || '--')}</div>
        <div>📞 <strong>الهاتف:</strong> <a href="tel:${escapeHtml(cust.phone || '')}" style="color:#2563eb; font-weight:800;">${escapeHtml(cust.phone || '--')}</a></div>
        <div style="grid-column:1 / -1;">📍 <strong>العنوان:</strong> ${escapeHtml(cust.address || '--')}</div>
        ${cust.notes ? `<div style="grid-column:1 / -1; color:#b45309;">📝 <strong>ملاحظات الزبون:</strong> ${escapeHtml(cust.notes)}</div>` : ''}
        <div style="grid-column:1 / -1; font-size:0.82rem; color:#64748b;">🕒 <strong>تاريخ ووقت الطلب:</strong> ${dateStr}</div>
      </div>
    </div>

    <h4 style="font-weight:800; margin-bottom:0.75rem; color:#0f172a;">الأصناف المطلوبة:</h4>
    <div style="max-height:220px; overflow-y:auto; margin-bottom:1rem; border:1px solid #e2e8f0; border-radius:10px; padding:0.5rem 1rem;">
      ${itemsHtml}
    </div>

    <div style="background:#eff6ff; padding:1rem; border-radius:10px; border:1.5px solid #bfdbfe;">
      ${(order.deliveryFee > 0 || order.deliveryZoneName) ? `
        <div style="display:flex; justify-content:space-between; font-size:0.88rem; color:#334155; margin-bottom:0.35rem; font-weight:700;">
          <span>مجموع الأجهزة:</span>
          <span>${(order.subtotal !== undefined ? order.subtotal : ((order.totalAmount || 0) - (order.deliveryFee || 0))).toLocaleString('en-US')} شيكل</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:0.88rem; color:#334155; margin-bottom:0.55rem; padding-bottom:0.5rem; border-bottom:1px dashed #93c5fd; font-weight:700;">
          <span>🚚 رسوم التوصيل${order.deliveryZoneName ? ' (' + escapeHtml(order.deliveryZoneName) + ')' : ''}:</span>
          <span>${order.deliveryFee > 0 ? order.deliveryFee.toLocaleString('en-US') + ' شيكل' : 'مجاني'}</span>
        </div>
      ` : ''}
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span style="font-weight:800; font-size:1.1rem; color:#1e40af;">المجموع الكلي المطلوب:</span>
        <span style="font-weight:900; font-size:1.4rem; color:#1d4ed8;">${total} شيكل</span>
      </div>
    </div>
  `;

  let actionButtons = '';
  if (order.status === 'pending') {
    actionButtons = `
      <button type="button" class="btn btn-success" onclick="approveAdminOrder('${escapeJsStr(order.id)}')" style="font-weight:900; padding:0.6rem 1.25rem;">
        ✅ اعتماد الطلب وخصم المخزون فوراً
      </button>
      <button type="button" class="btn btn-danger" onclick="cancelAdminOrder('${escapeJsStr(order.id)}')" style="font-weight:700;">
        ✕ إلغاء الطلب
      </button>
    `;
  } else if (order.status === 'approved') {
    actionButtons = `
      <span style="color:#15803d; font-weight:800;">✓ تم اعتماد هذا الطلب وخصم كمياته من المخزون</span>
      <button type="button" class="btn btn-secondary" onclick="cancelAdminOrder('${escapeJsStr(order.id)}')">إلغاء الطلب</button>
    `;
  } else {
    actionButtons = `<span style="color:#b91c1c; font-weight:800;">هذا الطلب ملغي</span>`;
  }

  footer.innerHTML = `
    <div>${actionButtons}</div>
    <button type="button" class="btn btn-secondary" onclick="closeAdminOrderModal()">إغلاق</button>
  `;

  modal.style.display = 'flex';
}

function closeAdminOrderModal() {
  document.getElementById('adminOrderDetailsModal').style.display = 'none';
}

async function approveAdminOrder(orderId) {
  if (!confirm('هل أنت متأكد من رغبتك في اعتماد الطلب #' + orderId + '؟\nسيتم خصم كميات الأصناف المطلوبة من مخزون النظام فوراً وبشكل دائم.')) {
    return;
  }

  try {
    const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvedBy: (window.currentUser && window.currentUser.name) || 'الإدارة' })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'تم اعتماد الطلب وخصم المخزون بنجاح!', 'success');
      closeAdminOrderModal();
      loadAdminStoreManager();
      if (typeof loadProducts === 'function') loadProducts(); // reload admin products
    } else {
      showToast('خطأ: ' + (data.error || 'تعذر اعتماد الطلب'), 'error');
    }
  } catch (err) {
    showToast('خطأ بالاتصال: ' + err.message, 'error');
  }
}

async function cancelAdminOrder(orderId) {
  const reason = prompt('يرجى كتابة سبب إلغاء الطلب (اختياري):');
  if (reason === null) return;

  try {
    const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reason || 'ملغي من الإدارة' })
    });
    const data = await res.json();
    if (data.success) {
      showToast('تم إلغاء الطلب بنجاح', 'info');
      closeAdminOrderModal();
      loadAdminStoreManager();
    } else {
      showToast('خطأ: ' + data.error, 'error');
    }
  } catch (err) {
    showToast('خطأ بالاتصال: ' + err.message, 'error');
  }
}

// ----------------------------------------------------------------
// Categories Management
// ----------------------------------------------------------------
function renderAdminCategories(categories) {
  const container = document.getElementById('adminCategoriesGrid');
  if (!container) return;

  // ترتيب الأقسام حسب sortOrder المعتمد
  const sorted = [...categories].sort((a, b) => (parseInt(a.sortOrder) || 99) - (parseInt(b.sortOrder) || 99));

  container.innerHTML = sorted.map((cat, idx) => {
    const img = cat.image || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=300';
    const isVisible = cat.isVisible !== false;
    const storeName = cat.storeName || cat.name;
    const hasCustomName = Boolean(cat.storeName && cat.storeName !== cat.name);
    const customCount = Array.isArray(cat.customProductIds) ? cat.customProductIds.length : 0;
    const defaultCount = (state.products || []).filter(p => p.category === cat.name).length;
    const displayCount = customCount > 0 ? customCount : defaultCount;

    return `
      <div style="background:#ffffff; border:1.5px solid #e2e8f0; border-radius:14px; padding:1.15rem; display:flex; flex-direction:column; justify-content:space-between; gap:0.85rem; box-shadow:0 2px 8px rgba(0,0,0,0.03);">
        <div>
          <!-- Header Bar: Order & Move Up/Down -->
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.75rem;">
            <div style="display:flex; align-items:center; gap:0.4rem;">
              <span style="background:#0f172a; color:#ffffff; font-size:0.75rem; font-weight:900; padding:2px 8px; border-radius:6px;">
                #${cat.sortOrder || (idx + 1)}
              </span>
              <span style="font-size:0.75rem; color:#64748b; font-weight:700;">الموضع</span>
            </div>
            
            <div style="display:flex; gap:0.25rem;">
              <button type="button" class="btn btn-sm btn-secondary" onclick="moveCategoryOrder('${escapeJsStr(cat.id)}', -1)" title="تقديم القسم للأعلى" style="padding:2px 8px; font-weight:800;">⬆</button>
              <button type="button" class="btn btn-sm btn-secondary" onclick="moveCategoryOrder('${escapeJsStr(cat.id)}', 1)" title="تأخير القسم للأسفل" style="padding:2px 8px; font-weight:800;">⬇</button>
              <button type="button" class="btn btn-sm btn-secondary" onclick="editCategoryOrderNum('${escapeJsStr(cat.id)}')" title="تحديد رقم الموضع يدوياً" style="padding:2px 8px;">🔢</button>
            </div>
          </div>

          <!-- Category Image & Names -->
          <div style="display:flex; align-items:center; gap:0.85rem;">
            <img src="${escapeHtml(img)}" alt="" style="width:70px; height:70px; border-radius:12px; object-fit:cover; border:1px solid #cbd5e1; flex-shrink:0;">
            <div style="flex:1; min-width:0;">
              <div style="font-weight:900; color:#1d4ed8; font-size:1.02rem; line-height:1.3; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(storeName)}">
                ${escapeHtml(storeName)}
              </div>
              ${hasCustomName ? `<div style="font-size:0.75rem; color:#64748b; margin-top:2px;">(الاسم الداخلي: ${escapeHtml(cat.name)})</div>` : ''}
              
              <div style="font-size:0.8rem; margin-top:5px; display:flex; flex-wrap:wrap; gap:0.4rem; align-items:center;">
                <span style="color:${isVisible ? '#15803d' : '#b91c1c'}; font-weight:800;">
                  ${isVisible ? 'معروض بالمتجر ✓' : 'مخفي ✕'}
                </span>
                <span style="background:#eff6ff; color:#1d4ed8; font-weight:800; padding:1px 7px; border-radius:5px; font-size:0.75rem;">
                  📦 ${displayCount} صنف ${customCount > 0 ? '(تخصيص يدوي)' : '(تلقائي)'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Action Buttons -->
        <div style="border-top:1px solid #f1f5f9; padding-top:0.75rem; display:flex; flex-direction:column; gap:0.45rem;">
          <div style="display:flex; gap:0.4rem;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="renameCategoryForStore('${escapeJsStr(cat.id)}')" style="flex:1; font-weight:700;" title="إعادة تسمية القسم المعروض للزبائن">
              ✏️ إعادة تسمية
            </button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="editCategoryImage('${escapeJsStr(cat.id)}')" style="flex:1; font-weight:700;">
              🖼️ الصورة
            </button>
          </div>
          <div style="display:flex; gap:0.4rem;">
            <button type="button" class="btn btn-sm btn-primary" onclick="openCategoryProductsModal('${escapeJsStr(cat.id)}')" style="flex:1; font-weight:800; background:#0f172a; border-color:#0f172a;">
              📦 الأصناف التابعة (${displayCount})
            </button>
            <button type="button" class="btn btn-sm ${isVisible ? 'btn-warning' : 'btn-success'}" onclick="toggleCategoryVisibility('${escapeJsStr(cat.id)}', ${!isVisible})" style="padding:0.4rem 0.75rem; font-weight:700;">
              ${isVisible ? 'إخفاء' : 'إظهار'}
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// تعديل موضع القسم (تقديم / تأخير)
async function moveCategoryOrder(catId, direction) {
  if (!_storeManagerConfig || !_storeManagerConfig.categories) return;
  const cats = _storeManagerConfig.categories;
  const idx = cats.findIndex(c => String(c.id) === String(catId));
  if (idx === -1) return;

  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= cats.length) return;

  // تبديل الترتيب
  const tempOrder = cats[idx].sortOrder || (idx + 1);
  cats[idx].sortOrder = cats[targetIdx].sortOrder || (targetIdx + 1);
  cats[targetIdx].sortOrder = tempOrder;

  // إعادة الترتيب
  cats.sort((a, b) => (parseInt(a.sortOrder) || 99) - (parseInt(b.sortOrder) || 99));
  // تعيين أرقام تسلسلية نظيفة
  cats.forEach((c, i) => { c.sortOrder = i + 1; });

  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminCategories(_storeManagerConfig.categories);
  showToast('تم تحديث موضع القسم بنجاح!', 'success');
}

// تحديد رقم ترتيب محدد يدوياً
async function editCategoryOrderNum(catId) {
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(catId));
  if (!cat) return;

  const input = prompt('أدخل رقم موضع وترتيب القسم في المتجر (1, 2, 3...):', cat.sortOrder || 1);
  if (input === null) return;
  const num = parseInt(input);
  if (isNaN(num) || num < 1) {
    showToast('يرجى إدخال رقم ترتيب صحيح أكبر من 0', 'error');
    return;
  }

  cat.sortOrder = num;
  _storeManagerConfig.categories.sort((a, b) => (parseInt(a.sortOrder) || 99) - (parseInt(b.sortOrder) || 99));
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminCategories(_storeManagerConfig.categories);
  showToast('تم حفظ موضع وترتيب القسم!', 'success');
}

// إعادة تسمية القسم المعروض للزبائن
async function renameCategoryForStore(catId) {
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(catId));
  if (!cat) return;

  const currentName = cat.storeName || cat.name;
  const newName = prompt(
    `إعادة تسمية القسم المعروض للزبائن في المتجر:\n(الاسم الداخلي بالأدمن: ${cat.name})`,
    currentName
  );
  if (newName === null) return;

  const trimmed = newName.trim();
  if (!trimmed) {
    showToast('لا يمكن ترك اسم القسم فارغاً', 'error');
    return;
  }

  cat.storeName = trimmed;
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminCategories(_storeManagerConfig.categories);
  showToast('تم تحديث اسم القسم المعروض للزبائن!', 'success');
}

// إدارة وتخصيص الأصناف التابعة للقسم (Modal)
let _currentEditingCatId = null;
let _catProductsSelectedIds = new Set();

async function openCategoryProductsModal(catId) {
  _currentEditingCatId = catId;
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(catId));
  if (!cat) return;

  const badge = document.getElementById('catModalNameBadge');
  if (badge) badge.textContent = cat.storeName || cat.name;

  // تهيئة الأصناف المحددة
  _catProductsSelectedIds = new Set(Array.isArray(cat.customProductIds) ? cat.customProductIds.map(String) : []);

  // التأكد من تحميل قائمة المنتجات الكاملة
  if (!state.products || state.products.length === 0) {
    await loadProducts();
  }

  const searchInput = document.getElementById('catProdSearchInput');
  if (searchInput) searchInput.value = '';

  renderCatProductsTable();

  const modal = document.getElementById('modalCategoryProducts');
  if (modal) {
    modal.style.display = 'flex';
  }
}

function closeCategoryProductsModal() {
  const modal = document.getElementById('modalCategoryProducts');
  if (modal) {
    modal.style.display = 'none';
  }
  _currentEditingCatId = null;
  _catProductsSelectedIds.clear();
}

function renderCatProductsTable(filterText = '') {
  const tbody = document.getElementById('catProductsTableBody');
  const countBadge = document.getElementById('catModalSelectedCount');
  if (!tbody) return;

  if (countBadge) countBadge.textContent = _catProductsSelectedIds.size;

  const allProds = state.products || [];
  const text = (filterText || '').trim().toLowerCase();

  const filtered = allProds.filter(p => {
    if (!text) return true;
    return (p.name || '').toLowerCase().includes(text) ||
           (p.code || '').toLowerCase().includes(text) ||
           (p.brand || '').toLowerCase().includes(text) ||
           (p.category || '').toLowerCase().includes(text);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:2rem; color:#64748b;">لا توجد أصناف مطابقة للبحث</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(p => {
    const isChecked = _catProductsSelectedIds.has(String(p.id));
    const img = p.image || (Array.isArray(p.images) && p.images[0]) || 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=100';
    const price = Math.round(parseFloat(p.sellPrice) || 0);

    return `
      <tr style="border-bottom:1px solid #f1f5f9; transition:background 0.15s; background:${isChecked ? '#f0f9ff' : 'transparent'};">
        <td style="padding:0.65rem 0.5rem; text-align:center;">
          <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleCatProductCheck('${escapeJsStr(p.id)}', this.checked)" style="width:18px; height:18px; cursor:pointer; accent-color:#2563eb;">
        </td>
        <td style="padding:0.65rem 0.5rem;">
          <img src="${escapeHtml(img)}" alt="" style="width:40px; height:40px; border-radius:8px; object-fit:cover; border:1px solid #cbd5e1;">
        </td>
        <td style="padding:0.65rem 0.5rem;">
          <div style="font-weight:800; color:#0f172a;">${escapeHtml(p.name)}</div>
          <div style="font-size:0.75rem; color:#64748b; font-family:monospace;">${escapeHtml(p.code || '')}</div>
        </td>
        <td style="padding:0.65rem 0.5rem;">
          <span style="background:#f1f5f9; color:#475569; padding:2px 8px; border-radius:4px; font-size:0.78rem; font-weight:700;">
            ${escapeHtml(p.category || 'عام')}
          </span>
        </td>
        <td style="padding:0.65rem 0.5rem; font-weight:800; color:#0f172a;">
          ${price} ${state.settings?.currency || '₪'}
        </td>
      </tr>
    `;
  }).join('');
}

function filterCatProductsList() {
  const searchInput = document.getElementById('catProdSearchInput');
  const val = searchInput ? searchInput.value : '';
  renderCatProductsTable(val);
}

function toggleCatProductCheck(prodId, isChecked) {
  if (isChecked) {
    _catProductsSelectedIds.add(String(prodId));
  } else {
    _catProductsSelectedIds.delete(String(prodId));
  }
  const countBadge = document.getElementById('catModalSelectedCount');
  if (countBadge) countBadge.textContent = _catProductsSelectedIds.size;
}

function autoSelectDefaultMatchingCategoryProducts() {
  if (!_currentEditingCatId) return;
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(_currentEditingCatId));
  if (!cat) return;

  const allProds = state.products || [];
  allProds.forEach(p => {
    if (p.category === cat.name) {
      _catProductsSelectedIds.add(String(p.id));
    }
  });

  filterCatProductsList();
  showToast('تم تحديد كافة الأصناف التي تطابق التصنيف الداخلي: ' + cat.name, 'info');
}

function clearAllSelectedCatProducts() {
  _catProductsSelectedIds.clear();
  filterCatProductsList();
  showToast('تم إلغاء تحديد كافة الأصناف لهذا القسم', 'info');
}

async function saveCategoryProductsAssignment() {
  if (!_currentEditingCatId || !_storeManagerConfig) return;
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(_currentEditingCatId));
  if (!cat) return;

  const selectedArr = Array.from(_catProductsSelectedIds);
  cat.customProductIds = selectedArr;
  
  // تنظيف الأصناف المحددة من باقي الأقسام لمنع التكرار نهائياً
  (_storeManagerConfig.categories || []).forEach(otherCat => {
    if (String(otherCat.id) !== String(_currentEditingCatId) && Array.isArray(otherCat.customProductIds)) {
      otherCat.customProductIds = otherCat.customProductIds.filter(id => !selectedArr.includes(String(id)));
    }
  });

  await saveStoreConfigToServer(_storeManagerConfig);
  closeCategoryProductsModal();
  renderAdminCategories(_storeManagerConfig.categories);
  showToast(`تم حفظ الأصناف المشمولة لقسم "${cat.storeName || cat.name}" بنجاح (${cat.customProductIds.length} صنف)!`, 'success');
}

async function editCategoryImage(catId) {
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(catId));
  if (!cat) return;

  const newUrl = prompt('أدخل رابط الصورة الجديد للقسم (' + cat.name + '):\nيمكنك لصق رابط صورة مباشرة أو مسار /uploads/...', cat.image || '');
  if (newUrl === null) return;

  cat.image = newUrl.trim();
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminCategories(_storeManagerConfig.categories);
  showToast('تم تحديث صورة القسم بنجاح!', 'success');
}

async function toggleCategoryVisibility(catId, isVisible) {
  const cat = (_storeManagerConfig.categories || []).find(c => String(c.id) === String(catId));
  if (!cat) return;
  cat.isVisible = Boolean(isVisible);
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminCategories(_storeManagerConfig.categories);
  showToast('تم تحديث حالة عرض القسم', 'info');
}

async function openAddCategoryModal() {
  const name = prompt('أدخل اسم القسم الجديد:');
  if (!name || !name.trim()) return;
  const image = prompt('أدخل رابط صورة القسم (اختياري):', 'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=500');

  const newCat = {
    id: 'cat_' + Date.now(),
    name: name.trim(),
    image: image ? image.trim() : '',
    isVisible: true,
    sortOrder: (_storeManagerConfig.categories || []).length + 1
  };

  if (!_storeManagerConfig.categories) _storeManagerConfig.categories = [];
  _storeManagerConfig.categories.push(newCat);
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminCategories(_storeManagerConfig.categories);
  showToast('تمت إضافة القسم الجديد بنجاح!', 'success');
}

// ----------------------------------------------------------------
// Brands Management
// ----------------------------------------------------------------
function renderAdminBrands(brands) {
  const container = document.getElementById('adminBrandsGrid');
  if (!container) return;

  const list = Array.isArray(brands)
    ? [...brands].sort((a, b) => (parseInt(a.sortOrder) || 999) - (parseInt(b.sortOrder) || 999))
    : [];

  if (!list.length) {
    container.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:2rem; background:#f8fafc; border:1.5px dashed #cbd5e1; border-radius:12px; color:#64748b; font-weight:700;">لا توجد ماركات مخصصة حالياً. اضغط "🔄 مزامنة الماركات من المنتجات" لجلبها تلقائياً مع شعاراتها.</div>`;
    return;
  }

  container.innerHTML = list.map((b, idx) => {
    const isVisible = b.isVisible !== false;
    const customLogo = String(b.logo || '').trim();
    const defaultLogo = String(b.defaultLogo || '').trim();
    const shownLogo = customLogo || defaultLogo;
    const isAutoLogo = !customLogo && Boolean(defaultLogo);
    const logoImg = shownLogo
      ? `<img src="${escapeHtml(shownLogo)}" alt="${escapeHtml(b.name)}" style="height:38px; max-width:74px; width:auto; object-fit:contain; border-radius:6px; background:#f8fafc; padding:3px; border:1px solid #e2e8f0; flex-shrink:0;" onerror="this.style.display='none'">`
      : `<div style="width:42px; height:38px; border-radius:6px; background:#f1f5f9; display:grid; place-items:center; font-size:1.1rem; flex-shrink:0;">🏷️</div>`;
    const orderNum = parseInt(b.sortOrder) || (idx + 1);

    return `
      <div style="background:#ffffff; border:1.5px solid ${isVisible ? '#cbd5e1' : '#fca5a5'}; border-radius:12px; padding:0.85rem; display:flex; flex-direction:column; gap:0.65rem; opacity:${isVisible ? '1' : '0.78'};">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem;">
          <div style="display:flex; align-items:center; gap:0.6rem; min-width:0; flex:1;">
            ${logoImg}
            <div style="min-width:0;">
              <div style="font-weight:800; font-size:0.95rem; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(b.name)}</div>
              <div style="display:flex; align-items:center; gap:0.4rem; margin-top:2px; flex-wrap:wrap;">
                <span style="font-size:0.72rem; color:${isVisible ? '#15803d' : '#b91c1c'}; font-weight:700;">${isVisible ? 'معروضة ✓' : 'مخفية ✕'}</span>
                ${isAutoLogo ? '<span style="font-size:0.68rem; background:#eff6ff; color:#1d4ed8; padding:1px 6px; border-radius:99px; font-weight:700;">شعار تلقائي</span>' : (customLogo ? '<span style="font-size:0.68rem; background:#dcfce7; color:#15803d; padding:1px 6px; border-radius:99px; font-weight:700;">شعار مخصص</span>' : '')}
              </div>
            </div>
          </div>
          <div style="display:flex; flex-direction:column; align-items:center; gap:2px; flex-shrink:0;">
            <span style="font-size:0.68rem; color:#64748b; font-weight:700;">الأولوية</span>
            <input type="number" min="1" step="1" value="${orderNum}" onchange="editBrandOrderNum('${escapeJsStr(b.id)}', this.value)" title="اكتب رقم الترتيب (الأصغر يظهر أولاً)" style="width:48px; text-align:center; padding:2px 4px; border:1px solid #cbd5e1; border-radius:6px; font-weight:800; font-size:0.82rem;">
          </div>
        </div>

        <div style="display:flex; align-items:center; justify-content:space-between; gap:0.35rem; border-top:1px solid #f1f5f9; padding-top:0.55rem; flex-wrap:wrap;">
          <div style="display:flex; gap:0.25rem;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="moveBrandOrder('${escapeJsStr(b.id)}', -1)" ${idx === 0 ? 'disabled' : ''} title="تقديم الظهور للأعلى" style="padding:3px 8px;">⬆</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="moveBrandOrder('${escapeJsStr(b.id)}', 1)" ${idx === list.length - 1 ? 'disabled' : ''} title="تأخير الظهور للأسفل" style="padding:3px 8px;">⬇</button>
          </div>
          <div style="display:flex; gap:0.3rem;">
            <button type="button" class="btn btn-sm btn-primary" onclick="openEditBrandModal('${escapeJsStr(b.id)}')" title="تعديل الشعار والأولوية">🖼️ تعديل</button>
            <button type="button" class="btn btn-sm ${isVisible ? 'btn-warning' : 'btn-success'}" onclick="toggleBrandVisibility('${escapeJsStr(b.id)}', ${!isVisible})">
              ${isVisible ? 'إخفاء' : 'إظهار'}
            </button>
            <button type="button" class="btn btn-sm btn-danger" onclick="deleteAdminBrand('${escapeJsStr(b.id)}')" title="حذف الماركة">🗑️</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function updateBrandModalPreview() {
  const url = (document.getElementById('editBrandLogo')?.value || '').trim();
  const img = document.getElementById('editBrandPreviewImg');
  const ph = document.getElementById('editBrandPreviewPlaceholder');
  if (!img || !ph) return;
  if (url) {
    img.src = url;
    img.style.display = 'block';
    ph.style.display = 'none';
  } else {
    img.src = '';
    img.style.display = 'none';
    ph.style.display = 'inline';
  }
}

function resetBrandModalLogoToDefault() {
  const def = (document.getElementById('editBrandDefaultLogo')?.value || '').trim();
  if (!def) return;
  const input = document.getElementById('editBrandLogo');
  if (input) input.value = def;
  updateBrandModalPreview();
}

function openEditBrandModal(brandId) {
  const b = (_storeManagerConfig.brands || []).find(x => String(x.id) === String(brandId));
  if (!b) return;
  document.getElementById('brandEditorModalTitle').textContent = '✏️ تعديل الماركة: ' + b.name;
  document.getElementById('editBrandId').value = b.id;
  document.getElementById('editBrandName').value = b.name || '';
  document.getElementById('editBrandOrder').value = parseInt(b.sortOrder) || 1;
  document.getElementById('editBrandDefaultLogo').value = b.defaultLogo || '';
  document.getElementById('editBrandLogo').value = b.logo || b.defaultLogo || '';
  document.getElementById('editBrandVisible').checked = b.isVisible !== false;
  const resetBtn = document.getElementById('btnResetBrandDefaultLogo');
  if (resetBtn) resetBtn.style.display = b.defaultLogo ? 'inline-flex' : 'none';
  updateBrandModalPreview();
  const m = document.getElementById('adminBrandEditorModal');
  if (m) {
    m.style.display = 'flex';
    m.classList.add('active');
  }
}

function closeBrandEditorModal() {
  const m = document.getElementById('adminBrandEditorModal');
  if (m) {
    m.classList.remove('active');
    m.style.display = 'none';
  }
}

async function saveAdminBrandFromModal() {
  const name = (document.getElementById('editBrandName')?.value || '').trim();
  if (!name) {
    showToast('يرجى إدخال اسم الماركة', 'error');
    return;
  }
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.brands)) _storeManagerConfig.brands = [];

  const editId = (document.getElementById('editBrandId')?.value || '').trim();
  const logo = (document.getElementById('editBrandLogo')?.value || '').trim();
  const defaultLogo = (document.getElementById('editBrandDefaultLogo')?.value || '').trim();
  const sortOrder = Math.max(1, parseInt(document.getElementById('editBrandOrder')?.value) || 1);
  const isVisible = Boolean(document.getElementById('editBrandVisible')?.checked);

  if (editId) {
    const b = _storeManagerConfig.brands.find(x => String(x.id) === editId);
    if (b) {
      b.name = name;
      b.logo = logo;
      b.sortOrder = sortOrder;
      b.isVisible = isVisible;
      if (defaultLogo) b.defaultLogo = defaultLogo;
    }
  } else {
    _storeManagerConfig.brands.push({
      id: 'brand_' + Date.now(),
      name,
      logo,
      isVisible,
      sortOrder
    });
  }

  _storeManagerConfig.brands.sort((a, b) => (parseInt(a.sortOrder) || 999) - (parseInt(b.sortOrder) || 999));
  _storeManagerConfig.brands.forEach((x, i) => { x.sortOrder = i + 1; });

  await saveStoreConfigToServer(_storeManagerConfig);
  closeBrandEditorModal();
  renderAdminBrands(_storeManagerConfig.brands);
  showToast(editId ? 'تم حفظ تعديلات الماركة بنجاح!' : 'تمت إضافة الماركة بنجاح!', 'success');
}

async function moveBrandOrder(brandId, dir) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.brands)) return;
  const list = [..._storeManagerConfig.brands].sort((a, b) => (parseInt(a.sortOrder) || 999) - (parseInt(b.sortOrder) || 999));
  const idx = list.findIndex(x => String(x.id) === String(brandId));
  const target = idx + dir;
  if (idx === -1 || target < 0 || target >= list.length) return;
  const tmp = list[idx];
  list[idx] = list[target];
  list[target] = tmp;
  list.forEach((b, i) => { b.sortOrder = i + 1; });
  _storeManagerConfig.brands = list;
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminBrands(_storeManagerConfig.brands);
  showToast('تم تحديث ترتيب الماركات', 'success');
}

async function editBrandOrderNum(brandId, newVal) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.brands)) return;
  const num = Math.max(1, parseInt(newVal) || 1);
  const b = _storeManagerConfig.brands.find(x => String(x.id) === String(brandId));
  if (!b) return;
  b.sortOrder = num;
  _storeManagerConfig.brands.sort((a, c) => (parseInt(a.sortOrder) || 999) - (parseInt(c.sortOrder) || 999));
  _storeManagerConfig.brands.forEach((x, i) => { x.sortOrder = i + 1; });
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminBrands(_storeManagerConfig.brands);
  showToast('تم تحديث أولوية الماركة بنجاح!', 'success');
}

async function autoFillBrandLogos() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.brands) || !_storeManagerConfig.brands.length) {
    showToast('قم بمزامنة الماركات أولاً ثم اضغط تطبيق الشعارات الجاهزة', 'info');
    return;
  }
  let filled = 0;
  _storeManagerConfig.brands.forEach(b => {
    if (!String(b.logo || '').trim() && b.defaultLogo) {
      b.logo = b.defaultLogo;
      filled++;
    }
  });
  if (!filled) {
    showToast('جميع الماركات المتوفرة لديها شعارات مفعّلة بالفعل ✓', 'info');
    return;
  }
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminBrands(_storeManagerConfig.brands);
  showToast(`تم تطبيق الشعارات الجاهزة على ${filled} ماركة بنجاح!`, 'success');
}

function editBrandLogo(brandId) {
  openEditBrandModal(brandId);
}

async function toggleBrandVisibility(brandId, isVisible) {
  const b = (_storeManagerConfig.brands || []).find(x => String(x.id) === String(brandId));
  if (!b) return;
  b.isVisible = Boolean(isVisible);
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminBrands(_storeManagerConfig.brands);
  showToast('تم تحديث حالة الماركة', 'info');
}

function openAddBrandModal() {
  document.getElementById('brandEditorModalTitle').textContent = '➕ إضافة ماركة جديدة';
  document.getElementById('editBrandId').value = '';
  document.getElementById('editBrandName').value = '';
  document.getElementById('editBrandOrder').value = ((_storeManagerConfig && Array.isArray(_storeManagerConfig.brands)) ? _storeManagerConfig.brands.length : 0) + 1;
  document.getElementById('editBrandDefaultLogo').value = '';
  document.getElementById('editBrandLogo').value = '';
  document.getElementById('editBrandVisible').checked = true;
  const resetBtn = document.getElementById('btnResetBrandDefaultLogo');
  if (resetBtn) resetBtn.style.display = 'none';
  updateBrandModalPreview();
  const m = document.getElementById('adminBrandEditorModal');
  if (m) {
    m.style.display = 'flex';
    m.classList.add('active');
  }
}

// ----------------------------------------------------------------
// Taxonomy Sync (Import Categories & Brands from Real Products)
// ----------------------------------------------------------------
async function syncStoreTaxonomy(target = 'all') {
  try {
    showToast('جاري مزامنة وجلب البيانات من المنتجات...', 'info');
    const res = await fetch('/api/admin/store/sync-taxonomy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target })
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || 'تعذر المزامنة');
    }
    _storeManagerConfig = data.config || _storeManagerConfig;
    renderAdminCategories(_storeManagerConfig.categories || []);
    renderAdminBrands(_storeManagerConfig.brands || []);
    showToast(data.message || 'تمت المزامنة بنجاح!', 'success');
  } catch (err) {
    showToast('خطأ في المزامنة: ' + err.message, 'error');
  }
}

async function deleteAdminBrand(brandId) {
  if (!confirm('هل تريد حذف هذه الماركة من قائمة الماركات المخصصة؟')) return;
  _storeManagerConfig.brands = (_storeManagerConfig.brands || []).filter(b => String(b.id) !== String(brandId));
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminBrands(_storeManagerConfig.brands);
  showToast('تم حذف الماركة', 'info');
}

// ----------------------------------------------------------------
// Offers & Popup Settings (Modal Editor + Order + Visibility)
// ----------------------------------------------------------------
function renderAdminOffers(offers) {
  const container = document.getElementById('adminOffersListWrap');
  if (!container) return;

  if (!offers || offers.length === 0) {
    container.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:2rem; background:#f8fafc; border:1.5px dashed #cbd5e1; border-radius:12px; color:#64748b; font-weight:700;">لا توجد بطاقات عروض مضافة حالياً. اضغط "➕ إضافة بطاقة عرض جديدة" للبدء.</div>`;
    return;
  }

  const sorted = [...offers].sort((a, b) => (parseInt(a.sortOrder) || 0) - (parseInt(b.sortOrder) || 0));
  container.innerHTML = sorted.map((o, idx) => {
    const img = o.image || '/images/store/hero-kitchen.jpg';
    const isVis = o.isVisible !== false;
    return `
      <div style="background:#ffffff; border:1.5px solid ${isVis ? '#e2e8f0' : '#fca5a5'}; border-radius:12px; overflow:hidden; display:flex; flex-direction:column; opacity:${isVis ? '1' : '0.78'};">
        <div style="position:relative;">
          <img src="${escapeHtml(img)}" alt="" style="width:100%; height:135px; object-fit:cover;">
          <span style="position:absolute; top:8px; right:8px; background:${isVis ? '#15803d' : '#b91c1c'}; color:#fff; font-size:0.72rem; font-weight:800; padding:2px 8px; border-radius:6px;">
            ${isVis ? 'معروض ✓' : 'مخفي'}
          </span>
        </div>
        <div style="padding:1rem; flex:1; display:flex; flex-direction:column; justify-content:space-between; gap:0.75rem;">
          <div>
            <span style="background:#fef2f2; color:#dc2626; font-size:0.75rem; font-weight:800; padding:2px 7px; border-radius:4px;">${escapeHtml(o.badge || 'عرض خاص')}</span>
            <h4 style="margin:0.5rem 0 0.25rem; font-weight:800; color:#0f172a;">${escapeHtml(o.title)}</h4>
            <p style="font-size:0.85rem; color:#64748b; margin:0;">${escapeHtml(o.subtitle || '')}</p>
            <div style="font-size:0.78rem; color:#2563eb; font-weight:700; margin-top:0.4rem;">القسم: ${escapeHtml(o.linkCategory || 'جميع الأقسام')}</div>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:0.35rem; border-top:1px solid #f1f5f9; padding-top:0.65rem;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="moveAdminOffer('${escapeJsStr(o.id)}', -1)" title="تقديم" ${idx === 0 ? 'disabled' : ''}>⬆</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="moveAdminOffer('${escapeJsStr(o.id)}', 1)" title="تأخير" ${idx === sorted.length - 1 ? 'disabled' : ''}>⬇</button>
            <button type="button" class="btn btn-sm btn-primary" onclick="openEditOfferModal('${escapeJsStr(o.id)}')">✏️ تعديل</button>
            <button type="button" class="btn btn-sm ${isVis ? 'btn-warning' : 'btn-success'}" onclick="toggleAdminOfferVisibility('${escapeJsStr(o.id)}', ${!isVis})">${isVis ? 'إخفاء' : 'إظهار'}</button>
            <button type="button" class="btn btn-sm btn-danger" onclick="deleteAdminOffer('${escapeJsStr(o.id)}')">🗑️</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function populateOfferCategorySelect(selectedVal = '') {
  const sel = document.getElementById('editOfferCategory');
  if (!sel) return;
  const cats = (_storeManagerConfig && Array.isArray(_storeManagerConfig.categories)) ? _storeManagerConfig.categories : [];
  const names = new Set();
  cats.forEach(c => {
    const n = c.storeName || c.name;
    if (n) names.add(n);
  });
  (_storeManagerAllProducts || []).forEach(p => { if (p && p.category) names.add(p.category); });
  let opts = `<option value="">جميع الأجهزة (بدون تصفية قسم)</option>`;
  Array.from(names).forEach(n => {
    opts += `<option value="${escapeHtml(n)}" ${n === selectedVal ? 'selected' : ''}>${escapeHtml(n)}</option>`;
  });
  if (selectedVal && !names.has(selectedVal)) {
    opts += `<option value="${escapeHtml(selectedVal)}" selected>${escapeHtml(selectedVal)}</option>`;
  }
  sel.innerHTML = opts;
}

function openAddOfferModal() {
  document.getElementById('offerEditorModalTitle').textContent = '➕ إضافة بطاقة عرض جديدة';
  document.getElementById('editOfferId').value = '';
  document.getElementById('editOfferTitle').value = '';
  document.getElementById('editOfferSubtitle').value = '';
  document.getElementById('editOfferBadge').value = 'عرض مميز';
  document.getElementById('editOfferImage').value = '';
  document.getElementById('editOfferVisible').checked = true;
  populateOfferCategorySelect('');
  const m = document.getElementById('adminOfferEditorModal');
  if (m) {
    m.style.display = 'flex';
    m.classList.add('active');
  }
}

function openEditOfferModal(offerId) {
  const o = (_storeManagerConfig.offers || []).find(x => String(x.id) === String(offerId));
  if (!o) return;
  document.getElementById('offerEditorModalTitle').textContent = '✏️ تعديل بطاقة العرض';
  document.getElementById('editOfferId').value = o.id;
  document.getElementById('editOfferTitle').value = o.title || '';
  document.getElementById('editOfferSubtitle').value = o.subtitle || '';
  document.getElementById('editOfferBadge').value = o.badge || 'عرض خاص';
  document.getElementById('editOfferImage').value = o.image || '';
  document.getElementById('editOfferVisible').checked = o.isVisible !== false;
  populateOfferCategorySelect(o.linkCategory || '');
  const m = document.getElementById('adminOfferEditorModal');
  if (m) {
    m.style.display = 'flex';
    m.classList.add('active');
  }
}

function closeOfferEditorModal() {
  const m = document.getElementById('adminOfferEditorModal');
  if (m) {
    m.classList.remove('active');
    m.style.display = 'none';
  }
}

async function saveAdminOfferFromModal() {
  const title = (document.getElementById('editOfferTitle').value || '').trim();
  if (!title) {
    showToast('يرجى إدخال عنوان العرض', 'error');
    return;
  }
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.offers)) _storeManagerConfig.offers = [];

  const editId = (document.getElementById('editOfferId').value || '').trim();
  const payload = {
    title,
    subtitle: (document.getElementById('editOfferSubtitle').value || '').trim(),
    badge: (document.getElementById('editOfferBadge').value || '').trim() || 'عرض خاص',
    linkCategory: (document.getElementById('editOfferCategory').value || '').trim(),
    image: (document.getElementById('editOfferImage').value || '').trim(),
    isVisible: Boolean(document.getElementById('editOfferVisible').checked)
  };

  if (editId) {
    const idx = _storeManagerConfig.offers.findIndex(o => String(o.id) === editId);
    if (idx !== -1) {
      _storeManagerConfig.offers[idx] = { ..._storeManagerConfig.offers[idx], ...payload };
    }
  } else {
    _storeManagerConfig.offers.push({
      id: 'offer_' + Date.now(),
      ...payload,
      sortOrder: _storeManagerConfig.offers.length + 1
    });
  }

  await saveStoreConfigToServer(_storeManagerConfig);
  closeOfferEditorModal();
  renderAdminOffers(_storeManagerConfig.offers);
  showToast(editId ? 'تم تحديث العرض بنجاح!' : 'تمت إضافة العرض بنجاح!', 'success');
}

async function toggleAdminOfferVisibility(offerId, isVisible) {
  const o = (_storeManagerConfig.offers || []).find(x => String(x.id) === String(offerId));
  if (!o) return;
  o.isVisible = Boolean(isVisible);
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminOffers(_storeManagerConfig.offers);
  showToast(isVisible ? 'تم إظهار العرض' : 'تم إخفاء العرض', 'info');
}

async function moveAdminOffer(offerId, dir) {
  const offers = (_storeManagerConfig.offers || []).sort((a, b) => (parseInt(a.sortOrder) || 0) - (parseInt(b.sortOrder) || 0));
  const idx = offers.findIndex(x => String(x.id) === String(offerId));
  const target = idx + dir;
  if (idx === -1 || target < 0 || target >= offers.length) return;
  const tmp = offers[idx];
  offers[idx] = offers[target];
  offers[target] = tmp;
  offers.forEach((o, i) => { o.sortOrder = i + 1; });
  _storeManagerConfig.offers = offers;
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminOffers(_storeManagerConfig.offers);
}

async function saveAdminOffersHeadings() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!_storeManagerConfig.storeSettings) _storeManagerConfig.storeSettings = {};
  _storeManagerConfig.storeSettings.offersEyebrow = (document.getElementById('adminOffersEyebrow')?.value || '').trim();
  _storeManagerConfig.storeSettings.offersTitle = (document.getElementById('adminOffersTitle')?.value || '').trim();
  _storeManagerConfig.storeSettings.offersSubtitle = (document.getElementById('adminOffersSubtitle')?.value || '').trim();
  await saveStoreConfigToServer(_storeManagerConfig);
  showToast('تم حفظ عناوين قسم العروض بنجاح!', 'success');
}

async function deleteAdminOffer(offerId) {
  if (!confirm('هل تريد حذف بطاقة العرض هذه؟')) return;
  _storeManagerConfig.offers = (_storeManagerConfig.offers || []).filter(o => String(o.id) !== String(offerId));
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminOffers(_storeManagerConfig.offers);
  showToast('تم حذف بطاقة العرض', 'info');
}

async function saveAdminPopupSettings() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  _storeManagerConfig.popupOffer = {
    enabled: document.getElementById('adminPopupEnabled').checked,
    title: (document.getElementById('adminPopupTitle').value || '').trim(),
    subtitle: (document.getElementById('adminPopupSubtitle').value || '').trim(),
    badge: (document.getElementById('adminPopupBadge').value || '').trim(),
    image: (document.getElementById('adminPopupImage').value || '').trim(),
    buttonText: (document.getElementById('adminPopupButtonText').value || '').trim(),
    buttonLink: '#categoriesSection'
  };

  await saveStoreConfigToServer(_storeManagerConfig);
  showToast('تم حفظ ونشر إعدادات النافذة المنبثقة بنجاح!', 'success');
}

// ----------------------------------------------------------------
// Featured Showroom Picks Management (مختارات المعرض)
// ----------------------------------------------------------------
let _adminFeaturedIds = [];

async function loadFeaturedTabData() {
  if (_storeManagerAllProducts.length === 0) {
    try {
      const res = await fetch('/api/products', { cache: 'no-store' });
      const data = await res.json();
      if (data && data.success) _storeManagerAllProducts = data.products || [];
    } catch (_) {}
  }
  populateFeaturedForm(_storeManagerConfig || {});
}

function populateFeaturedForm(config) {
  const fc = (config && config.featuredConfig) || {};
  const enabledEl = document.getElementById('adminFeaturedEnabled');
  const modeEl = document.getElementById('adminFeaturedMode');
  if (enabledEl) enabledEl.checked = fc.enabled !== false;
  if (modeEl) modeEl.value = fc.mode === 'manual' ? 'manual' : 'auto';
  if (document.getElementById('adminFeaturedEyebrow')) document.getElementById('adminFeaturedEyebrow').value = fc.eyebrow || 'مختارات المعرض';
  if (document.getElementById('adminFeaturedTitle')) document.getElementById('adminFeaturedTitle').value = fc.title || 'أجهزة مميزة مختارة لك';
  if (document.getElementById('adminFeaturedSubtitle')) document.getElementById('adminFeaturedSubtitle').value = fc.subtitle || 'أصناف مختارة من معرضنا جاهزة للطلب والتوصيل السريع';
  _adminFeaturedIds = Array.isArray(fc.productIds) ? fc.productIds.map(String) : [];
  renderAdminFeaturedSelected();
  renderAdminFeaturedPicker();
}

function getAllKnownProductsForAdmin() {
  return (_storeManagerAllProducts && _storeManagerAllProducts.length > 0)
    ? _storeManagerAllProducts
    : (typeof state !== 'undefined' && Array.isArray(state.products) ? state.products : []);
}

function renderAdminFeaturedSelected() {
  const wrap = document.getElementById('adminFeaturedSelectedList');
  const cnt = document.getElementById('adminFeaturedCount');
  if (cnt) cnt.textContent = _adminFeaturedIds.length;
  if (!wrap) return;

  if (!_adminFeaturedIds.length) {
    wrap.innerHTML = `<div style="text-align:center; padding:1.5rem; color:#64748b; font-size:0.86rem;">لم يتم اختيار أجهزة محددة بعد.<br>اختر من القائمة المقابلة أو اترك الوضع "تلقائي + يدوي".</div>`;
    return;
  }

  const byId = new Map(getAllKnownProductsForAdmin().map(p => [String(p.id), p]));
  wrap.innerHTML = _adminFeaturedIds.map((id, idx) => {
    const p = byId.get(String(id));
    const name = p ? p.name : ('صنف #' + id);
    const img = p ? (p.thumb || p.image || (Array.isArray(p.images) && p.images[0]) || '') : '';
    const price = p ? Math.round(parseFloat(p.sellPrice) || 0).toLocaleString('en-US') + ' ₪' : '';
    return `
      <div style="display:flex; align-items:center; gap:0.65rem; background:#fff; border:1px solid #dbeafe; border-radius:10px; padding:0.55rem 0.7rem;">
        ${img ? `<img src="${escapeHtml(img)}" style="width:42px;height:42px;border-radius:8px;object-fit:contain;background:#f8fafc;border:1px solid #e2e8f0;flex-shrink:0;">` : `<div style="width:42px;height:42px;border-radius:8px;background:#f1f5f9;display:grid;place-items:center;flex-shrink:0;">📦</div>`}
        <div style="flex:1; min-width:0;">
          <div style="font-weight:800; font-size:0.86rem; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${idx + 1}. ${escapeHtml(name)}</div>
          <div style="font-size:0.78rem; color:#1d4ed8; font-weight:700;">${price}</div>
        </div>
        <div style="display:flex; gap:0.25rem; flex-shrink:0;">
          <button type="button" class="btn btn-sm btn-secondary" onclick="moveAdminFeaturedPick(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} style="padding:2px 7px;">⬆</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="moveAdminFeaturedPick(${idx}, 1)" ${idx === _adminFeaturedIds.length - 1 ? 'disabled' : ''} style="padding:2px 7px;">⬇</button>
          <button type="button" class="btn btn-sm btn-danger" onclick="removeAdminFeaturedPick('${escapeJsStr(id)}')" style="padding:2px 7px;">✕</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderAdminFeaturedPicker() {
  const wrap = document.getElementById('adminFeaturedPickerList');
  if (!wrap) return;
  const q = (document.getElementById('adminFeaturedSearch')?.value || '').trim().toLowerCase();
  const selectedSet = new Set(_adminFeaturedIds.map(String));
  const list = getAllKnownProductsForAdmin().filter(p => {
    if (!p || !p.name || p.isSuspended) return false;
    if (!q) return true;
    return `${p.name || ''} ${p.code || ''} ${p.brand || ''} ${p.category || ''}`.toLowerCase().includes(q);
  }).slice(0, 35);

  if (!list.length) {
    wrap.innerHTML = `<div style="text-align:center; padding:1.25rem; color:#64748b; font-size:0.85rem;">لا توجد نتائج مطابقة</div>`;
    return;
  }

  wrap.innerHTML = list.map(p => {
    const isSel = selectedSet.has(String(p.id));
    const img = p.thumb || p.image || (Array.isArray(p.images) && p.images[0]) || '';
    const price = Math.round(parseFloat(p.sellPrice) || 0).toLocaleString('en-US');
    return `
      <div style="display:flex; align-items:center; gap:0.65rem; background:${isSel ? '#eff6ff' : '#fff'}; border:1px solid ${isSel ? '#93c5fd' : '#e2e8f0'}; border-radius:10px; padding:0.5rem 0.65rem;">
        ${img ? `<img src="${escapeHtml(img)}" style="width:38px;height:38px;border-radius:8px;object-fit:contain;background:#f8fafc;flex-shrink:0;">` : `<div style="width:38px;height:38px;border-radius:8px;background:#f1f5f9;display:grid;place-items:center;flex-shrink:0;">📦</div>`}
        <div style="flex:1; min-width:0;">
          <div style="font-weight:700; font-size:0.84rem; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(p.name)}</div>
          <div style="font-size:0.75rem; color:#64748b;">${escapeHtml(p.brand || '')} • ${price} ₪</div>
        </div>
        ${isSel
          ? `<button type="button" class="btn btn-sm btn-danger" onclick="removeAdminFeaturedPick('${escapeJsStr(p.id)}')" style="white-space:nowrap;">إزالة</button>`
          : `<button type="button" class="btn btn-sm btn-primary" onclick="addAdminFeaturedPick('${escapeJsStr(p.id)}')" style="white-space:nowrap;">➕ إضافة</button>`}
      </div>
    `;
  }).join('');
}

function addAdminFeaturedPick(productId) {
  const id = String(productId);
  if (!_adminFeaturedIds.includes(id)) _adminFeaturedIds.push(id);
  renderAdminFeaturedSelected();
  renderAdminFeaturedPicker();
}

function removeAdminFeaturedPick(productId) {
  const id = String(productId);
  _adminFeaturedIds = _adminFeaturedIds.filter(x => String(x) !== id);
  renderAdminFeaturedSelected();
  renderAdminFeaturedPicker();
}

function moveAdminFeaturedPick(idx, dir) {
  const target = idx + dir;
  if (idx < 0 || target < 0 || target >= _adminFeaturedIds.length) return;
  const tmp = _adminFeaturedIds[idx];
  _adminFeaturedIds[idx] = _adminFeaturedIds[target];
  _adminFeaturedIds[target] = tmp;
  renderAdminFeaturedSelected();
}

function clearAdminFeaturedPicks() {
  if (!_adminFeaturedIds.length) return;
  if (!confirm('هل تريد مسح جميع الأجهزة المختارة من قائمة مختارات المعرض؟')) return;
  _adminFeaturedIds = [];
  renderAdminFeaturedSelected();
  renderAdminFeaturedPicker();
}

async function saveAdminFeaturedConfig() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  _storeManagerConfig.featuredConfig = {
    enabled: Boolean(document.getElementById('adminFeaturedEnabled')?.checked),
    mode: document.getElementById('adminFeaturedMode')?.value === 'manual' ? 'manual' : 'auto',
    eyebrow: (document.getElementById('adminFeaturedEyebrow')?.value || '').trim() || 'مختارات المعرض',
    title: (document.getElementById('adminFeaturedTitle')?.value || '').trim() || 'أجهزة مميزة مختارة لك',
    subtitle: (document.getElementById('adminFeaturedSubtitle')?.value || '').trim(),
    productIds: [..._adminFeaturedIds]
  };
  await saveStoreConfigToServer(_storeManagerConfig);
  showToast('تم حفظ ونشر قسم مختارات المعرض بنجاح!', 'success');
}

// ----------------------------------------------------------------
// Product Names & Out-of-Stock Manual Overrides
// ----------------------------------------------------------------
async function loadStoreProductsForTable() {
  try {
    const res = await fetch('/api/products', { cache: 'no-store' });
    const data = await res.json();
    if (data.success) {
      _storeManagerAllProducts = data.products || [];
      searchStoreProductsTable();
    }
  } catch (err) {
    console.error('Error loading products for store table:', err);
  }
}

function searchStoreProductsTable() {
  const tbody = document.getElementById('storeProductsTableBody');
  if (!tbody) return;

  const q = (document.getElementById('storeProductSearchInput')?.value || '').trim().toLowerCase();
  const onlyOut = document.getElementById('filterOnlyOutOfStock')?.checked;

  const customNames = (_storeManagerConfig && _storeManagerConfig.customProductNames) || {};
  const manualShown = new Set(((_storeManagerConfig && _storeManagerConfig.manuallyShownOutOfStock) || []).map(String));

  let filtered = _storeManagerAllProducts;

  if (onlyOut) {
    filtered = filtered.filter(p => (parseInt(p.stock) || 0) <= 0);
  }

  if (q) {
    filtered = filtered.filter(p => {
      const hay = `${p.name || ''} ${p.code || ''} ${p.brand || ''} ${p.category || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  // Display top 80 products for great performance
  const displaySlice = filtered.slice(0, 80);

  if (displaySlice.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:2rem; color:#64748b;">لا توجد أصناف تطابق البحث</td></tr>';
    return;
  }

  const allCategories = (_storeManagerConfig && Array.isArray(_storeManagerConfig.categories)) ? _storeManagerConfig.categories : [];
  const customCats = (_storeManagerConfig && _storeManagerConfig.customProductCategories) ? _storeManagerConfig.customProductCategories : {};

  tbody.innerHTML = displaySlice.map(p => {
    const pId = String(p.id);
    const customName = customNames[pId] || '';
    
    // القسم الفعلي المحدد للصنف في المتجر
    let activeCatName = customCats[pId] || '';
    if (!activeCatName) {
      for (const c of allCategories) {
        if (Array.isArray(c.customProductIds) && c.customProductIds.includes(pId)) {
          activeCatName = c.storeName || c.name;
          break;
        }
      }
    }
    if (!activeCatName) {
      activeCatName = p.category || 'عام';
    }

    // مطابقة ذكية مع أقسام المتجر
    if (!activeCatName) {
      const matched = allCategories.find(c => c.name === p.category || c.storeName === p.category || c.originalName === p.category);
      activeCatName = matched ? (matched.storeName || matched.name) : (p.category || 'عام');
    }

    let hasMatchedOption = false;
    let catOptionsHtml = allCategories.map(c => {
      const cName = c.storeName || c.name;
      const isSel = (cName === activeCatName || c.originalName === activeCatName || c.name === activeCatName);
      if (isSel) hasMatchedOption = true;
      return `<option value="${escapeHtml(cName)}" ${isSel ? 'selected' : ''}>${escapeHtml(cName)}</option>`;
    }).join('');

    if (!hasMatchedOption && activeCatName) {
      catOptionsHtml = `<option value="${escapeHtml(activeCatName)}" selected>⚠️ ${escapeHtml(activeCatName)} (التصنيف الحالي)</option>` + catOptionsHtml;
    }
    const stock = parseInt(p.stock) || 0;
    const isManualShow = manualShown.has(pId);
    const stockBadge = stock > 0 
      ? `<span style="color:#15803d; font-weight:800;">${stock} (متوفر)</span>`
      : `<span style="color:#b91c1c; font-weight:800;">0 (نفد المخزون)</span>`;

    return `
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="font-family:var(--font-num, monospace); font-weight:700;">${escapeHtml(p.code || '--')}</td>
        <td style="font-size:0.85rem; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(p.name)}">
          ${escapeHtml(p.name)}
        </td>
        <td>
          <input type="text" id="custNameInput_${pId}" class="form-control form-control-sm" value="${escapeHtml(customName)}" placeholder="الاسم الذي يظهر للزبون..." style="width:200px; font-weight:700;">
        </td>
        <td>${escapeHtml(p.brand || '--')}</td>
        <td>
          <select id="custCatSelect_${pId}" class="form-select form-select-sm" style="font-weight:700; font-size:0.85rem; padding:0.25rem 0.5rem; border-radius:6px; min-width:140px;">
            ${catOptionsHtml}
          </select>
        </td>
        <td style="font-weight:800;">${(parseFloat(p.sellPrice) || 0).toLocaleString('en-US')} ₪</td>
        <td>${stockBadge}</td>
        <td style="text-align:center;">
          <input type="checkbox" id="chkManualShow_${pId}" ${isManualShow ? 'checked' : ''} onchange="toggleProductManualShow('${pId}', this)" style="width:18px; height:18px; cursor:pointer;" title="إظهار هذا الصنف بالمتجر حتى لو نفد المخزون">
        </td>
        <td>
          <button type="button" class="btn btn-sm btn-primary" onclick="saveStoreProductRow('${pId}', this)" style="font-weight:700; padding:0.35rem 0.75rem; display:inline-flex; align-items:center; gap:0.25rem;">
            💾 حفظ
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

async function saveProductCustomName(productId) {
  const input = document.getElementById('custNameInput_' + productId);
  if (!input) return;
  const customName = input.value.trim();

  try {
    const res = await fetch('/api/admin/store/custom-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, customName })
    });
    const data = await res.json();
    if (data.success) {
      if (!_storeManagerConfig.customProductNames) _storeManagerConfig.customProductNames = {};
      _storeManagerConfig.customProductNames = data.customProductNames;
      showToast('تم حفظ الاسم المخصص للصنف بنجاح!', 'success');
    }
  } catch (err) {
    showToast('خطأ: ' + err.message, 'error');
  }
}

async function toggleProductManualShow(productId, checkbox) {
  const forceShow = checkbox.checked;
  try {
    const res = await fetch('/api/admin/store/toggle-manual-show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, forceShow })
    });
    const data = await res.json();
    if (data.success) {
      _storeManagerConfig.manuallyShownOutOfStock = data.manuallyShownOutOfStock;
      showToast(forceShow ? 'تم تفعيل ظهور الصنف بالمتجر' : 'تم إلغاء الظهور اليدوي للصنف', 'info');
    }
  } catch (err) {
    showToast('خطأ: ' + err.message, 'error');
  }
}

// ----------------------------------------------------------------
// General Store Settings (Hero, Contact, Ticker)
// ----------------------------------------------------------------
const CMS_FIELD_MAP = [
  ['adminStoreCompanyName', 'companyName'],
  ['adminStoreBrandSub', 'brandSubText'],
  ['adminStoreCurrency', 'currency'],
  ['adminStoreLogo', 'companyLogo'],
  ['adminAnnouncementText', 'announcementText'],
  ['adminStorePhone', 'phone'],
  ['adminStoreWa', 'whatsapp'],
  ['adminStoreAddress', 'address'],
  ['adminStoreWorkHours', 'workHours'],
  ['adminStoreGoogleMapsUrl', 'googleMapsUrl'],
  ['adminStoreFacebookUrl', 'facebookUrl'],
  ['adminStoreInstagramUrl', 'instagramUrl'],
  ['adminStoreTiktokUrl', 'tiktokUrl'],
  ['adminSeoTitle', 'seoTitle'],
  ['adminSeoDescription', 'seoDescription'],
  ['adminHeroBadge', 'heroBadge'],
  ['adminHeroTitle', 'heroTitle'],
  ['adminHeroSubtitle', 'heroSubtitle'],
  ['adminHeroPrimaryBtnText', 'heroPrimaryBtnText'],
  ['adminHeroSecondaryBtnText', 'heroSecondaryBtnText'],
  ['adminHeroSlide1Image', 'heroSlide1Image'],
  ['adminHeroSlide2Badge', 'heroSlide2Badge'],
  ['adminHeroSlide2Title', 'heroSlide2Title'],
  ['adminHeroSlide2Subtitle', 'heroSlide2Subtitle'],
  ['adminHeroSlide2PrimaryBtnText', 'heroSlide2PrimaryBtnText'],
  ['adminHeroSlide2SecondaryBtnText', 'heroSlide2SecondaryBtnText'],
  ['adminHeroSlide2Image', 'heroSlide2Image'],
  ['adminHeroSlide3Badge', 'heroSlide3Badge'],
  ['adminHeroSlide3Title', 'heroSlide3Title'],
  ['adminHeroSlide3Subtitle', 'heroSlide3Subtitle'],
  ['adminHeroSlide3PrimaryBtnText', 'heroSlide3PrimaryBtnText'],
  ['adminHeroSlide3SecondaryBtnText', 'heroSlide3SecondaryBtnText'],
  ['adminHeroSlide3Image', 'heroSlide3Image'],
  ['adminTrust1Title', 'trust1Title'],
  ['adminTrust1Desc', 'trust1Desc'],
  ['adminTrust2Title', 'trust2Title'],
  ['adminTrust2Desc', 'trust2Desc'],
  ['adminTrust3Title', 'trust3Title'],
  ['adminTrust3Desc', 'trust3Desc'],
  ['adminTrust4Title', 'trust4Title'],
  ['adminTrust4Desc', 'trust4Desc'],
  ['adminCatsEyebrow', 'catsEyebrow'],
  ['adminCatsTitle', 'catsTitle'],
  ['adminCatsSubtitle', 'catsSubtitle'],
  ['adminOffersEyebrow', 'offersEyebrow'],
  ['adminOffersTitle', 'offersTitle'],
  ['adminOffersSubtitle', 'offersSubtitle'],
  ['adminBundlesEyebrow', 'bundlesEyebrow'],
  ['adminBundlesTitle', 'bundlesTitle'],
  ['adminBundlesSubtitle', 'bundlesSubtitle'],
  ['adminPopularEyebrow', 'popularEyebrow'],
  ['adminPopularTitle', 'popularTitle'],
  ['adminPopularSubtitle', 'popularSubtitle'],
  ['adminRecentEyebrow', 'recentEyebrow'],
  ['adminRecentTitle', 'recentTitle'],
  ['adminRecentSubtitle', 'recentSubtitle'],
  ['adminBrandsEyebrow', 'brandsEyebrow'],
  ['adminBrandsTitle', 'brandsTitle'],
  ['adminBrandsSubtitle', 'brandsSubtitle'],
  ['adminProductsEyebrow', 'productsEyebrow'],
  ['adminProductsTitle', 'productsTitle'],
  ['adminProductsSubtitle', 'productsSubtitle'],
  ['adminReviewsEyebrow', 'reviewsEyebrow'],
  ['adminReviewsTitle', 'reviewsTitle'],
  ['adminReviewsSubtitle', 'reviewsSubtitle'],
  ['adminFaqEyebrow', 'faqEyebrow'],
  ['adminFaqTitle', 'faqTitle'],
  ['adminFaqSubtitle', 'faqSubtitle'],
  ['adminFooterMapEyebrow', 'footerMapEyebrow'],
  ['adminFooterMapTitle', 'footerMapTitle'],
  ['adminStoreAboutText', 'aboutText'],
  ['adminStorePolicyTitle', 'footerPolicyTitle'],
  ['adminStorePolicyText', 'policyText'],
  ['adminStoreCopyrightText', 'copyrightText'],
  ['adminFooterBottomTagline', 'footerBottomTagline']
];

const CMS_TOGGLE_MAP = [
  ['adminPopularEnabled', 'popularEnabled'],
  ['adminRecentEnabled', 'recentEnabled'],
  ['adminReviewsEnabled', 'reviewsEnabled'],
  ['adminFaqEnabled', 'faqEnabled']
];

function populateStoreSettingsForm(config) {
  const s = config.storeSettings || {};
  const p = config.popupOffer || {};

  CMS_FIELD_MAP.forEach(([elId, key]) => {
    const el = document.getElementById(elId);
    if (el) el.value = s[key] || '';
  });

  CMS_TOGGLE_MAP.forEach(([elId, key]) => {
    const el = document.getElementById(elId);
    if (el) el.checked = s[key] !== false;
  });

  const preview = document.getElementById('adminStoreLogoPreview');
  if (preview) {
    preview.src = s.companyLogo || '/images/company-logo.png?v=2';
  }

  // Popup
  if (document.getElementById('adminPopupEnabled')) document.getElementById('adminPopupEnabled').checked = Boolean(p.enabled);
  if (document.getElementById('adminPopupTitle')) document.getElementById('adminPopupTitle').value = p.title || '';
  if (document.getElementById('adminPopupSubtitle')) document.getElementById('adminPopupSubtitle').value = p.subtitle || '';
  if (document.getElementById('adminPopupBadge')) document.getElementById('adminPopupBadge').value = p.badge || '';
  if (document.getElementById('adminPopupImage')) document.getElementById('adminPopupImage').value = p.image || '';
  if (document.getElementById('adminPopupButtonText')) document.getElementById('adminPopupButtonText').value = p.buttonText || '';
}

function resetAdminStoreLogo() {
  const input = document.getElementById('adminStoreLogo');
  const preview = document.getElementById('adminStoreLogoPreview');
  if (input) input.value = '/images/company-logo.png';
  if (preview) preview.src = '/images/company-logo.png?v=2';
  showToast('تمت إعادة شعار الشركة الرسمي — اضغط حفظ للتثبيت', 'info');
}

async function saveAdminGeneralStoreSettings() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!_storeManagerConfig.storeSettings) _storeManagerConfig.storeSettings = {};

  CMS_FIELD_MAP.forEach(([elId, key]) => {
    const el = document.getElementById(elId);
    if (el) _storeManagerConfig.storeSettings[key] = (el.value || '').trim();
  });

  CMS_TOGGLE_MAP.forEach(([elId, key]) => {
    const el = document.getElementById(elId);
    if (el) _storeManagerConfig.storeSettings[key] = Boolean(el.checked);
  });

  const preview = document.getElementById('adminStoreLogoPreview');
  if (preview) {
    preview.src = _storeManagerConfig.storeSettings.companyLogo || '/images/company-logo.png?v=2';
  }

  await saveStoreConfigToServer(_storeManagerConfig);
  showToast('تم حفظ ونشر كافة إعدادات ونصوص المتجر بنجاح!', 'success');
}

async function saveStoreConfigToServer(config) {
  try {
    const res = await fetch('/api/admin/store-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config)
    });
    const data = await res.json();
    if (data.success) {
      _storeManagerConfig = data.config;
      if (typeof updateStoreManagerKpiBar === 'function') updateStoreManagerKpiBar();
      return data.config;
    } else {
      throw new Error(data.error || 'فشل الحفظ');
    }
  } catch (err) {
    showToast('خطأ أثناء حفظ الإعدادات: ' + err.message, 'error');
    throw err;
  }
}

async function uploadStoreImage(inputEl, targetFieldId) {
  if (!inputEl.files || inputEl.files.length === 0) return;
  const rawFile = inputEl.files[0];
  const file = await compressImageForUpload(rawFile);
  const formData = new FormData();
  formData.append('image', file);

  showToast('جاري رفع الصورة...', 'info');

  try {
    const res = await fetch('/api/upload', {
      method: 'POST',
      body: formData
    });
    const data = await res.json();
    if (data.success && data.imageUrl) {
      const target = document.getElementById(targetFieldId);
      if (target) target.value = data.imageUrl;
      if (targetFieldId === 'editBrandLogo' && typeof updateBrandModalPreview === 'function') {
        updateBrandModalPreview();
      }
      showToast('تم رفع الصورة بنجاح!', 'success');
    } else {
      showToast('فشل رفع الصورة: ' + (data.error || 'خطأ غير معروف'), 'error');
    }
  } catch (err) {
    showToast('خطأ أثناء رفع الصورة: ' + err.message, 'error');
  }
}


// ================================================================
// Delivery Zones & Cities Management (مناطق وأسعار التوصيل)
// ================================================================
const DEFAULT_PALESTINE_DELIVERY_ZONES = [
  { id: 'zone_jenin', name: 'منطقة جنين وقراها', price: 20, cities: ['جنين', 'يعبد', 'قباطية', 'عرابة', 'الزبابدة', 'سيلة الظهر', 'سيلة الحارثية', 'برقين', 'مخيم جنين'], enabled: true, sortOrder: 1 },
  { id: 'zone_tubas_tulkarm', name: 'طوباس وطولكرم وقلقيلية', price: 35, cities: ['طوباس', 'طمون', 'الفارعة', 'طولكرم', 'عنبتا', 'دير الغصون', 'قلقيلية', 'عزون'], enabled: true, sortOrder: 2 },
  { id: 'zone_nablus_salfit', name: 'نابلس وسلفيت', price: 40, cities: ['نابلس', 'بلاطة', 'حوارة', 'عصيرة الشمالية', 'سلفيت', 'بديا'], enabled: true, sortOrder: 3 },
  { id: 'zone_ramallah_jericho', name: 'رام الله والبيرة وأريحا', price: 50, cities: ['رام الله', 'البيرة', 'بيتونيا', 'بيرزيت', 'سلواد', 'أريحا'], enabled: true, sortOrder: 4 },
  { id: 'zone_south', name: 'بيت لحم والخليل والقدس', price: 60, cities: ['القدس', 'بيت لحم', 'بيت جالا', 'بيت ساحور', 'الخليل', 'دورا', 'حلحول', 'يطا'], enabled: true, sortOrder: 5 },
  { id: 'zone_48', name: 'الداخل الفلسطيني (مناطق 48)', price: 80, cities: ['أم الفحم', 'الناصرة', 'باقة الغربية', 'الطيبة', 'الطيرة', 'حيفا', 'عكا', 'سخنين', 'شفاعمرو', 'كفر قرع', 'عرعرة'], enabled: true, sortOrder: 6 }
];

function parseCitiesInput(raw) {
  if (Array.isArray(raw)) return raw.map(c => String(c || '').trim()).filter(Boolean);
  return String(raw || '').split(/[,،\n]+/).map(c => c.trim()).filter(Boolean);
}

function renderAdminDeliveryZones(zones) {
  const freeInput = document.getElementById('adminFreeDeliveryThreshold');
  if (freeInput) {
    const rawFree = _storeManagerConfig && _storeManagerConfig.storeSettings ? _storeManagerConfig.storeSettings.freeDeliveryThreshold : undefined;
    freeInput.value = (rawFree === '' || rawFree === null || rawFree === undefined) ? 2000 : Math.max(0, Math.round(parseFloat(rawFree) || 0));
  }
  const wrap = document.getElementById('adminDeliveryZonesWrap');
  if (!wrap) return;
  const list = Array.isArray(zones)
    ? [...zones].sort((a, b) => (parseInt(a.sortOrder) || 0) - (parseInt(b.sortOrder) || 0))
    : [];

  if (!list.length) {
    wrap.innerHTML = `
      <div style="text-align:center; padding:2.5rem 1.25rem; background:#f8fafc; border:1.5px dashed #cbd5e1; border-radius:14px; color:#475569;">
        <div style="font-size:2rem; margin-bottom:0.5rem;">🚚</div>
        <div style="font-weight:800; font-size:1rem; margin-bottom:0.35rem;">لا توجد مناطق توصيل مضافة حالياً</div>
        <p style="font-size:0.86rem; color:#64748b; margin-bottom:1rem;">عند إضافة مناطق التوصيل، سيظهر للزبون في السلة قائمة لاختيار المنطقة والمدينة مع حساب سعر التوصيل تلقائياً.</p>
        <div style="display:flex; gap:0.5rem; justify-content:center; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" onclick="loadDefaultDeliveryZones()" style="font-weight:800;">↺ تحميل مناطق فلسطين الافتراضية</button>
          <button type="button" class="btn btn-primary" onclick="addAdminDeliveryZone()" style="font-weight:800;">➕ إضافة منطقة جديدة</button>
        </div>
      </div>
    `;
    return;
  }

  wrap.innerHTML = list.map((z, idx) => {
    const isEnabled = z.enabled !== false;
    const citiesArr = parseCitiesInput(z.cities);
    const priceVal = Math.max(0, Math.round(parseFloat(z.price) || 0));
    const chipsHtml = citiesArr.length
      ? citiesArr.map(c => `<span style="display:inline-flex; align-items:center; background:#eff6ff; color:#1e40af; border:1px solid #bfdbfe; border-radius:99px; padding:2px 10px; font-size:0.76rem; font-weight:700;">${escapeHtml(c)}</span>`).join('')
      : `<span style="font-size:0.78rem; color:#94a3b8;">لم تُضف مدن بعد — افصل بينها بفاصلة (،) أو سطر جديد</span>`;
    return `
      <div class="admin-zone-card" data-zone-id="${escapeHtml(z.id)}" style="background:#ffffff; border:1.5px solid ${isEnabled ? '#cbd5e1' : '#fca5a5'}; border-radius:14px; padding:1.1rem; opacity:${isEnabled ? '1' : '0.78'};">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap; margin-bottom:0.85rem; padding-bottom:0.65rem; border-bottom:1px solid #f1f5f9;">
          <div style="display:flex; align-items:center; gap:0.6rem;">
            <span style="display:inline-grid; place-items:center; width:28px; height:28px; border-radius:8px; background:#eff6ff; color:#1d4ed8; font-weight:900; font-size:0.85rem;">${idx + 1}</span>
            <label style="display:inline-flex; align-items:center; gap:0.45rem; font-weight:800; font-size:0.86rem; cursor:pointer; color:${isEnabled ? '#15803d' : '#b91c1c'};">
              <input type="checkbox" ${isEnabled ? 'checked' : ''} onchange="updateAdminZoneField('${escapeJsStr(z.id)}', 'enabled', this.checked)" style="width:18px; height:18px;">
              <span>${isEnabled ? 'مفعّلة وتظهر للزبون' : 'مخفية'}</span>
            </label>
          </div>
          <div style="display:flex; gap:0.35rem; align-items:center;">
            <button type="button" class="btn btn-sm btn-secondary" onclick="moveAdminDeliveryZone('${escapeJsStr(z.id)}', -1)" ${idx === 0 ? 'disabled' : ''} title="تقديم الترتيب">⬆</button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="moveAdminDeliveryZone('${escapeJsStr(z.id)}', 1)" ${idx === list.length - 1 ? 'disabled' : ''} title="تأخير الترتيب">⬇</button>
            <button type="button" class="btn btn-sm btn-danger" onclick="deleteAdminDeliveryZone('${escapeJsStr(z.id)}')" title="حذف المنطقة">🗑️ حذف</button>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:0.85rem; margin-bottom:0.85rem;">
          <div class="form-group" style="margin:0;">
            <label style="font-weight:700; font-size:0.83rem;">اسم المنطقة:</label>
            <input type="text" class="form-control" value="${escapeHtml(z.name || '')}" placeholder="مثال: منطقة جنين وقراها" oninput="updateAdminZoneField('${escapeJsStr(z.id)}', 'name', this.value, false)">
          </div>
          <div class="form-group" style="margin:0;">
            <label style="font-weight:700; font-size:0.83rem;">سعر التوصيل (شيكل — 0 = مجاني):</label>
            <input type="number" min="0" step="1" class="form-control" value="${priceVal}" oninput="updateAdminZoneField('${escapeJsStr(z.id)}', 'price', this.value, false)">
          </div>
        </div>

        <div class="form-group" style="margin:0;">
          <label style="font-weight:700; font-size:0.83rem;">المدن والقرى التابعة لهذه المنطقة (افصل بفاصلة ، أو سطر جديد):</label>
          <textarea class="form-control" rows="2" placeholder="مثال: جنين، يعبد، قباطية، عرابة" oninput="updateAdminZoneField('${escapeJsStr(z.id)}', 'cities', this.value, false)">${escapeHtml(citiesArr.join('، '))}</textarea>
          <div class="zone-cities-preview" style="display:flex; flex-wrap:wrap; gap:0.35rem; margin-top:0.5rem;">${chipsHtml}</div>
        </div>
      </div>
    `;
  }).join('');
}

function updateAdminZoneField(zoneId, field, value, rerender = true) {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.deliveryZones)) _storeManagerConfig.deliveryZones = [];
  const z = _storeManagerConfig.deliveryZones.find(x => String(x.id) === String(zoneId));
  if (!z) return;
  if (field === 'price') {
    z.price = Math.max(0, Math.round(parseFloat(value) || 0));
  } else if (field === 'enabled') {
    z.enabled = Boolean(value);
  } else if (field === 'cities') {
    z.cities = parseCitiesInput(value);
    const card = document.querySelector(`.admin-zone-card[data-zone-id="${CSS.escape(String(zoneId))}"] .zone-cities-preview`);
    if (card) {
      card.innerHTML = z.cities.length
        ? z.cities.map(c => `<span style="display:inline-flex; align-items:center; background:#eff6ff; color:#1e40af; border:1px solid #bfdbfe; border-radius:99px; padding:2px 10px; font-size:0.76rem; font-weight:700;">${escapeHtml(c)}</span>`).join('')
        : `<span style="font-size:0.78rem; color:#94a3b8;">لم تُضف مدن بعد — افصل بينها بفاصلة (،) أو سطر جديد</span>`;
    }
  } else {
    z[field] = String(value || '');
  }
  if (rerender) renderAdminDeliveryZones(_storeManagerConfig.deliveryZones);
}

function addAdminDeliveryZone() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.deliveryZones)) _storeManagerConfig.deliveryZones = [];
  _storeManagerConfig.deliveryZones.push({
    id: 'zone_' + Date.now(),
    name: '',
    price: 20,
    cities: [],
    enabled: true,
    sortOrder: _storeManagerConfig.deliveryZones.length + 1
  });
  renderAdminDeliveryZones(_storeManagerConfig.deliveryZones);
  showToast('تمت إضافة منطقة جديدة — أدخل الاسم والمدن والسعر ثم اضغط حفظ', 'info');
}

function loadDefaultDeliveryZones() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  const hasExisting = Array.isArray(_storeManagerConfig.deliveryZones) && _storeManagerConfig.deliveryZones.length > 0;
  if (hasExisting && !confirm('سيتم استبدال القائمة الحالية بمناطق فلسطين الافتراضية. هل أنت متأكد؟')) return;
  _storeManagerConfig.deliveryZones = DEFAULT_PALESTINE_DELIVERY_ZONES.map(z => ({ ...z, cities: [...z.cities] }));
  renderAdminDeliveryZones(_storeManagerConfig.deliveryZones);
  showToast('تم تحميل المناطق الافتراضية — راجع الأسعار والمدن ثم اضغط "حفظ ونشر المناطق"', 'info');
}

function moveAdminDeliveryZone(zoneId, dir) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.deliveryZones)) return;
  const list = [..._storeManagerConfig.deliveryZones].sort((a, b) => (parseInt(a.sortOrder) || 0) - (parseInt(b.sortOrder) || 0));
  const idx = list.findIndex(x => String(x.id) === String(zoneId));
  const target = idx + dir;
  if (idx === -1 || target < 0 || target >= list.length) return;
  const tmp = list[idx];
  list[idx] = list[target];
  list[target] = tmp;
  list.forEach((z, i) => { z.sortOrder = i + 1; });
  _storeManagerConfig.deliveryZones = list;
  renderAdminDeliveryZones(_storeManagerConfig.deliveryZones);
}

function deleteAdminDeliveryZone(zoneId) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.deliveryZones)) return;
  if (!confirm('هل تريد حذف هذه المنطقة من قائمة التوصيل؟')) return;
  _storeManagerConfig.deliveryZones = _storeManagerConfig.deliveryZones.filter(z => String(z.id) !== String(zoneId));
  _storeManagerConfig.deliveryZones.forEach((z, i) => { z.sortOrder = i + 1; });
  renderAdminDeliveryZones(_storeManagerConfig.deliveryZones);
  showToast('تم حذف المنطقة — اضغط حفظ لتثبيت التغيير', 'info');
}

async function saveAdminDeliveryZones() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  const list = (Array.isArray(_storeManagerConfig.deliveryZones) ? _storeManagerConfig.deliveryZones : [])
    .map((z, i) => ({
      id: String(z.id || ('zone_' + Date.now() + '_' + i)),
      name: String(z.name || '').trim(),
      price: Math.max(0, Math.round(parseFloat(z.price) || 0)),
      cities: parseCitiesInput(z.cities),
      enabled: z.enabled !== false,
      sortOrder: i + 1
    }))
    .filter(z => z.name.length > 0);
  _storeManagerConfig.deliveryZones = list;
  const freeInput = document.getElementById('adminFreeDeliveryThreshold');
  if (freeInput) {
    if (!_storeManagerConfig.storeSettings) _storeManagerConfig.storeSettings = {};
    const val = freeInput.value.trim();
    _storeManagerConfig.storeSettings.freeDeliveryThreshold = val === '' ? 2000 : Math.max(0, Math.round(parseFloat(val) || 0));
  }
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminDeliveryZones(_storeManagerConfig.deliveryZones);
  showToast('تم حفظ ونشر مناطق وأسعار التوصيل وحد التوصيل المجاني بنجاح!', 'success');
}

// ================================================================
// إدارة باقات تجهيز البيت والعرسان (Bundle Deals)
// ================================================================
function getAdminBundlePricing(b) {
  const byId = new Map(getAllKnownProductsForAdmin().map(p => [String(p.id), p]));
  const ids = Array.isArray(b.productIds) ? b.productIds.map(String).filter(Boolean) : [];
  const items = ids.map(id => byId.get(id)).filter(Boolean);
  const regularTotal = items.reduce((s, p) => s + Math.round(parseFloat(p.sellPrice) || 0), 0);
  const customPrice = Math.max(0, Math.round(parseFloat(b.bundlePrice) || 0));
  const discPct = Math.max(0, Math.min(50, parseFloat(b.discountPct) || 0));
  let finalTotal = regularTotal;
  if (customPrice > 0 && regularTotal > 0) {
    finalTotal = customPrice;
  } else if (discPct > 0 && regularTotal > 0) {
    finalTotal = Math.round(regularTotal * (1 - discPct / 100));
  }
  const savings = Math.max(0, regularTotal - finalTotal);
  const savingsPct = regularTotal > 0 && savings > 0 ? Math.round((savings / regularTotal) * 100) : 0;
  return { items, regularTotal, finalTotal, savings, savingsPct };
}

function renderAdminBundlePickerHtml(idx, query) {
  const b = (_storeManagerConfig && Array.isArray(_storeManagerConfig.bundles)) ? _storeManagerConfig.bundles[idx] : null;
  if (!b) return '';
  const selectedSet = new Set((Array.isArray(b.productIds) ? b.productIds : []).map(String));
  const q = String(query || '').trim().toLowerCase();
  const matches = getAllKnownProductsForAdmin().filter(p => {
    if (!p || !p.name || p.isSuspended) return false;
    if (!q) return true;
    return `${p.name || ''} ${p.code || ''} ${p.brand || ''} ${p.category || ''}`.toLowerCase().includes(q);
  }).slice(0, 18);

  if (!matches.length) {
    return `<div style="padding:0.9rem; text-align:center; color:#64748b; font-size:0.83rem;">لا توجد منتجات مطابقة للبحث «${escapeHtml(query)}»</div>`;
  }
  return matches.map(p => {
    const pid = String(p.id);
    const isSel = selectedSet.has(pid);
    const img = p.thumb || p.image || (Array.isArray(p.images) && p.images[0]) || '';
    const price = Math.round(parseFloat(p.sellPrice) || 0).toLocaleString('en-US');
    return `
      <div style="display:flex; align-items:center; gap:0.55rem; padding:0.45rem 0.6rem; border:1px solid ${isSel ? '#86efac' : '#e2e8f0'}; background:${isSel ? '#f0fdf4' : '#ffffff'}; border-radius:9px;">
        ${img ? `<img src="${escapeAttr(img)}" alt="" style="width:34px;height:34px;object-fit:contain;border-radius:6px;background:#f8fafc;border:1px solid #e2e8f0;flex-shrink:0;">` : `<div style="width:34px;height:34px;border-radius:6px;background:#f1f5f9;display:grid;place-items:center;flex-shrink:0;">📦</div>`}
        <div style="flex:1; min-width:0;">
          <div style="font-weight:700; font-size:0.82rem; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(p.name)}</div>
          <div style="font-size:0.74rem; color:#64748b;">${escapeHtml(p.brand || 'بدون ماركة')} • <strong style="color:#1e40af;">${price} ₪</strong> ${p.code ? `• #${escapeHtml(p.code)}` : ''}</div>
        </div>
        ${isSel
          ? `<button type="button" class="btn btn-sm btn-danger" onclick="removeProductFromAdminBundle(${idx}, '${escapeJsStr(pid)}')" style="padding:3px 9px; font-size:0.76rem; white-space:nowrap;">إزالة</button>`
          : `<button type="button" class="btn btn-sm btn-primary" onclick="addProductToAdminBundle(${idx}, '${escapeJsStr(pid)}')" style="padding:3px 9px; font-size:0.76rem; white-space:nowrap;">➕ إضافة</button>`}
      </div>
    `;
  }).join('');
}

function filterAdminBundlePicker(idx, query) {
  const box = document.getElementById('adminBundlePickerList_' + idx);
  if (box) box.innerHTML = renderAdminBundlePickerHtml(idx, query);
}

function refreshAdminBundlePricingBox(idx) {
  const b = (_storeManagerConfig && Array.isArray(_storeManagerConfig.bundles)) ? _storeManagerConfig.bundles[idx] : null;
  const el = document.getElementById('adminBundlePricing_' + idx);
  if (!b || !el) return;
  const pr = getAdminBundlePricing(b);
  el.innerHTML = pr.items.length
    ? `<span style="color:#475569;">المجموع الأصلي: <strong>${pr.regularTotal.toLocaleString('en-US')} ₪</strong></span>
       <span style="color:#0f172a;">• سعر الباقة: <strong style="color:#1d4ed8;">${pr.finalTotal.toLocaleString('en-US')} ₪</strong></span>
       ${pr.savings > 0 ? `<span style="background:#dcfce7;color:#166534;padding:2px 9px;border-radius:999px;font-weight:800;">وفّر ${pr.savings.toLocaleString('en-US')} ₪ (${pr.savingsPct}%)</span>` : `<span style="color:#64748b;">(أضف نسبة خصم أو سعر ثابت لحساب التوفير)</span>`}`
    : `<span style="color:#92400e;font-weight:700;">⚠ اختر جهازاً واحداً على الأقل من قائمة البحث أدناه ليتم تفعيل الباقة في المتجر.</span>`;
}

function renderAdminBundles(bundles) {
  const wrap = document.getElementById('adminBundlesWrap');
  if (!wrap) return;
  const list = Array.isArray(bundles) ? bundles : [];
  if (typeof updateStoreManagerKpiBar === 'function') updateStoreManagerKpiBar();
  if (!list.length) {
    wrap.innerHTML = `
      <div style="text-align:center; padding:2.2rem 1.25rem; background:linear-gradient(135deg,#f8fafc 0%,#eff6ff 100%); border:1.5px dashed #93c5fd; border-radius:14px; color:#334155;">
        <div style="font-size:2rem; margin-bottom:0.35rem;">🎁</div>
        <div style="font-weight:900; font-size:1.02rem; color:#0f172a; margin-bottom:4px;">لا توجد باقات مخصصة حالياً</div>
        <div style="font-size:0.86rem; color:#64748b; max-width:540px; margin:0 auto 1rem;">سيعرض المتجر تلقائياً باقات ذكية من أجهزتك المتوفرة. اضغط «إضافة باقة جديدة» أو اختر قالباً جاهزاً لتخصيص باقة عرسان أو مطبخ مع اختيار الأجهزة مباشرة بالبحث.</div>
        <div style="display:flex; gap:0.5rem; justify-content:center; flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" onclick="addAdminBundleDraft()" style="font-weight:800;">➕ إنشاء باقة مخصصة</button>
          <button type="button" class="btn btn-secondary" onclick="addAdminBundlePreset('bride')" style="font-weight:800;">💍 قالب باقة العرسان</button>
          <button type="button" class="btn btn-secondary" onclick="addAdminBundlePreset('kitchen')" style="font-weight:800;">🍳 قالب باقة المطبخ</button>
        </div>
      </div>
    `;
    return;
  }

  const byId = new Map(getAllKnownProductsForAdmin().map(p => [String(p.id), p]));
  wrap.innerHTML = list.map((b, idx) => {
    const ids = Array.isArray(b.productIds) ? b.productIds.map(String).filter(Boolean) : [];
    const idsText = ids.join(', ');
    const pr = getAdminBundlePricing(b);
    const isActive = b.enabled !== false;
    const selectedHtml = ids.length
      ? ids.map((id, pIdx) => {
          const p = byId.get(id);
          const img = p ? (p.thumb || p.image || (Array.isArray(p.images) && p.images[0]) || '') : '';
          const pName = p ? p.name : `صنف #${id}`;
          const pPrice = p ? `${Math.round(parseFloat(p.sellPrice) || 0).toLocaleString('en-US')} ₪` : 'غير موجود في القائمة';
          return `
            <div style="display:flex; align-items:center; gap:0.55rem; background:#fff; border:1px solid #bfdbfe; border-radius:9px; padding:0.45rem 0.65rem;">
              ${img ? `<img src="${escapeAttr(img)}" alt="" style="width:34px;height:34px;object-fit:contain;border-radius:6px;background:#f8fafc;flex-shrink:0;">` : `<div style="width:34px;height:34px;border-radius:6px;background:#eff6ff;display:grid;place-items:center;flex-shrink:0;">📦</div>`}
              <div style="flex:1; min-width:0;">
                <div style="font-weight:800; font-size:0.82rem; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${pIdx + 1}. ${escapeHtml(pName)}</div>
                <div style="font-size:0.74rem; color:#1d4ed8; font-weight:700;">${pPrice}</div>
              </div>
              <button type="button" class="btn btn-sm btn-danger" onclick="removeProductFromAdminBundle(${idx}, '${escapeJsStr(id)}')" style="padding:2px 8px; font-size:0.75rem;">✕</button>
            </div>
          `;
        }).join('')
      : `<div style="padding:1rem; text-align:center; color:#64748b; font-size:0.82rem; border:1px dashed #cbd5e1; border-radius:9px; background:#fff;">لم تضف أي أجهزة لهذه الباقة بعد — ابحث في القائمة المقابلة واضغط «➕ إضافة».</div>`;

    return `
      <div style="border:1.5px solid ${isActive ? '#cbd5e1' : '#e2e8f0'}; border-radius:16px; padding:1.15rem; background:${isActive ? '#ffffff' : '#f8fafc'}; box-shadow:0 4px 14px rgba(15,23,42,0.04);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.65rem; margin-bottom:0.85rem; flex-wrap:wrap; border-bottom:1px solid #e2e8f0; padding-bottom:0.65rem;">
          <div style="display:flex; align-items:center; gap:0.55rem; flex-wrap:wrap;">
            <span style="background:${isActive ? '#dbeafe' : '#e2e8f0'}; color:${isActive ? '#1e40af' : '#475569'}; font-weight:900; font-size:0.78rem; padding:3px 10px; border-radius:999px;">باقة #${idx + 1}</span>
            <strong id="adminBundleHeadTitle_${idx}" style="color:#0f172a; font-size:1rem;">${escapeHtml(b.title || 'بدون عنوان')}</strong>
            <span style="font-size:0.75rem; font-weight:700; color:${isActive ? '#15803d' : '#64748b'};">${isActive ? '● ظاهرة بالمتجر' : '○ مخفية'}</span>
          </div>
          <div style="display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap;">
            <label style="font-size:0.82rem; font-weight:700; display:flex; align-items:center; gap:5px; cursor:pointer; background:#f1f5f9; padding:4px 10px; border-radius:8px;">
              <input type="checkbox" ${isActive ? 'checked' : ''} onchange="updateAdminBundleField(${idx}, 'enabled', this.checked); renderAdminBundles(_storeManagerConfig.bundles);">
              مفعّلة بالمتجر
            </label>
            <button type="button" class="btn btn-danger btn-sm" onclick="deleteAdminBundle(${idx})">🗑 حذف الباقة</button>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:0.7rem;">
          <div>
            <label style="font-size:0.78rem; font-weight:700;">عنوان الباقة</label>
            <input type="text" class="form-control" value="${escapeAttr(b.title || '')}" placeholder="مثال: باقة المطبخ الكاملة" oninput="updateAdminBundleField(${idx}, 'title', this.value); const h=document.getElementById('adminBundleHeadTitle_${idx}'); if(h) h.textContent=this.value||'بدون عنوان';">
          </div>
          <div>
            <label style="font-size:0.78rem; font-weight:700;">الشارة (Badge)</label>
            <input type="text" class="form-control" value="${escapeAttr(b.badge || '')}" placeholder="مثال: باقة العرسان" oninput="updateAdminBundleField(${idx}, 'badge', this.value)">
          </div>
          <div>
            <label style="font-size:0.78rem; font-weight:700;">نسبة الخصم % (اختياري)</label>
            <input type="number" class="form-control" min="0" max="50" step="1" value="${escapeAttr(b.discountPct ?? '')}" placeholder="مثال: 7" oninput="updateAdminBundleField(${idx}, 'discountPct', parseFloat(this.value) || 0); refreshAdminBundlePricingBox(${idx});">
          </div>
          <div>
            <label style="font-size:0.78rem; font-weight:700;">سعر الباقة الثابت (شيكل، اختياري)</label>
            <input type="number" class="form-control" min="0" step="10" value="${escapeAttr(b.bundlePrice ?? '')}" placeholder="يتجاوز نسبة الخصم إن وُجد" oninput="updateAdminBundleField(${idx}, 'bundlePrice', parseFloat(this.value) || 0); refreshAdminBundlePricingBox(${idx});">
          </div>
        </div>

        <div style="margin-top:0.65rem;">
          <label style="font-size:0.78rem; font-weight:700;">وصف مختصر يظهر أسفل العنوان</label>
          <input type="text" class="form-control" value="${escapeAttr(b.subtitle || '')}" placeholder="مثال: ثلاجة + غسالة + طباخ + شاشة مع كفالة رسمية وتوصيل مجاني" oninput="updateAdminBundleField(${idx}, 'subtitle', this.value)">
        </div>

        <!-- Live pricing & savings bar -->
        <div id="adminBundlePricing_${idx}" style="margin-top:0.75rem; background:#f0f9ff; border:1px solid #bae6fd; border-radius:10px; padding:0.6rem 0.85rem; display:flex; flex-wrap:wrap; align-items:center; gap:0.75rem; font-size:0.84rem;"></div>

        <!-- Visual Product Picker Grid -->
        <div style="margin-top:0.85rem; display:grid; grid-template-columns:repeat(auto-fit, minmax(270px, 1fr)); gap:0.85rem;">
          <div style="background:#f8fbff; border:1px solid #dbeafe; border-radius:12px; padding:0.75rem;">
            <div style="font-weight:800; font-size:0.84rem; color:#1e40af; margin-bottom:0.5rem;">الأجهزة المضافة للباقة (${ids.length})</div>
            <div style="display:flex; flex-direction:column; gap:0.45rem; max-height:230px; overflow-y:auto;">${selectedHtml}</div>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:0.75rem;">
            <div style="font-weight:800; font-size:0.84rem; color:#0f172a; margin-bottom:0.45rem;">🔍 ابحث وأضف أجهزة من الكتالوج</div>
            <input type="text" class="form-control" placeholder="اكتب اسم الجهاز، الماركة أو الكود..." oninput="filterAdminBundlePicker(${idx}, this.value)" style="margin-bottom:0.5rem; font-size:0.84rem;">
            <div id="adminBundlePickerList_${idx}" style="display:flex; flex-direction:column; gap:0.4rem; max-height:190px; overflow-y:auto;">${renderAdminBundlePickerHtml(idx, '')}</div>
          </div>
        </div>

        <details style="margin-top:0.65rem;">
          <summary style="cursor:pointer; font-size:0.77rem; color:#64748b; font-weight:700;">خيار متقدم: تعديل معرّفات المنتجات (Product IDs) يدوياً</summary>
          <input type="text" class="form-control" dir="ltr" style="margin-top:0.4rem; font-size:0.82rem;" value="${escapeAttr(idsText)}" placeholder="مثال: 101, 205, 312, 418" oninput="updateAdminBundleField(${idx}, 'productIds', this.value.split(',').map(s => s.trim()).filter(Boolean)); refreshAdminBundlePricingBox(${idx});">
        </details>
      </div>
    `;
  }).join('');

  list.forEach((_, idx) => refreshAdminBundlePricingBox(idx));
}

function addProductToAdminBundle(idx, productId) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.bundles) || !_storeManagerConfig.bundles[idx]) return;
  const b = _storeManagerConfig.bundles[idx];
  if (!Array.isArray(b.productIds)) b.productIds = [];
  const pid = String(productId);
  if (!b.productIds.map(String).includes(pid)) {
    b.productIds.push(pid);
    renderAdminBundles(_storeManagerConfig.bundles);
    showToast('تمت إضافة الجهاز للباقة — اضغط «حفظ ونشر الباقات» لتثبيتها', 'info');
  }
}

function removeProductFromAdminBundle(idx, productId) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.bundles) || !_storeManagerConfig.bundles[idx]) return;
  const b = _storeManagerConfig.bundles[idx];
  const pid = String(productId);
  b.productIds = (Array.isArray(b.productIds) ? b.productIds : []).filter(x => String(x) !== pid);
  renderAdminBundles(_storeManagerConfig.bundles);
}

function addAdminBundlePreset(kind) {
  const presets = {
    bride: {
      title: 'باقة تجهيز العرسان المتكاملة',
      subtitle: 'ثلاجة + غسالة + طباخ + شاشة بخصم خاص لتجهيز البيت الجديد',
      badge: '💍 باقة العرسان',
      discountPct: 7
    },
    kitchen: {
      title: 'باقة المطبخ الكاملة',
      subtitle: 'ثلاجة + طباخ + جلاية أو مايكروويف بخصم مجمّع',
      badge: '🍳 باقة المطبخ',
      discountPct: 5
    },
    living: {
      title: 'باقة الراحة والمنزل العصري',
      subtitle: 'شاشة ذكية + مكيف إنفرتر موفّر للطاقة مع كفالة رسمية',
      badge: '✨ باقة التوفير',
      discountPct: 5
    }
  };
  const p = presets[kind] || presets.bride;
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.bundles)) _storeManagerConfig.bundles = [];
  _storeManagerConfig.bundles.push({
    id: 'bundle_' + Date.now(),
    title: p.title,
    subtitle: p.subtitle,
    badge: p.badge,
    discountPct: p.discountPct,
    bundlePrice: 0,
    productIds: [],
    enabled: true
  });
  if (_storeManagerAllProducts.length === 0) {
    loadStoreProductsForTable().then(() => renderAdminBundles(_storeManagerConfig.bundles));
  } else {
    renderAdminBundles(_storeManagerConfig.bundles);
  }
  showToast('تمت إضافة الباقة! اختر الأجهزة من قائمة البحث ثم اضغط «حفظ ونشر الباقات».', 'success');
}

function addAdminBundleDraft() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.bundles)) _storeManagerConfig.bundles = [];
  _storeManagerConfig.bundles.push({
    id: 'bundle_' + Date.now(),
    title: 'باقة تجهيز البيت والعرسان',
    subtitle: 'ثلاجة + غسالة + طباخ + شاشة',
    badge: 'باقة العرسان',
    discountPct: 5,
    bundlePrice: 0,
    productIds: [],
    enabled: true
  });
  if (_storeManagerAllProducts.length === 0) {
    loadStoreProductsForTable().then(() => renderAdminBundles(_storeManagerConfig.bundles));
  } else {
    renderAdminBundles(_storeManagerConfig.bundles);
  }
  showToast('تم إنشاء مسودة الباقة بنجاح — أضف الأجهزة ثم اضغط «حفظ ونشر الباقات»', 'success');
}

function updateAdminBundleField(idx, field, value) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.bundles) || !_storeManagerConfig.bundles[idx]) return;
  _storeManagerConfig.bundles[idx][field] = value;
}

function deleteAdminBundle(idx) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.bundles)) return;
  if (!confirm('هل تريد حذف هذه الباقة؟')) return;
  _storeManagerConfig.bundles.splice(idx, 1);
  renderAdminBundles(_storeManagerConfig.bundles);
  showToast('تم حذف الباقة — اضغط «حفظ ونشر الباقات» لتثبيت التغيير', 'info');
}

async function saveAdminBundles() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  const list = (Array.isArray(_storeManagerConfig.bundles) ? _storeManagerConfig.bundles : [])
    .map((b, i) => ({
      id: String(b.id || ('bundle_' + Date.now() + '_' + i)),
      title: String(b.title || '').trim(),
      subtitle: String(b.subtitle || '').trim(),
      badge: String(b.badge || 'باقة العرسان').trim(),
      discountPct: Math.max(0, Math.min(50, parseFloat(b.discountPct) || 0)),
      bundlePrice: Math.max(0, Math.round(parseFloat(b.bundlePrice) || 0)),
      productIds: Array.isArray(b.productIds) ? b.productIds.map(String).filter(Boolean) : [],
      enabled: b.enabled !== false
    }))
    .filter(b => b.title.length > 0);
  _storeManagerConfig.bundles = list;
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminBundles(_storeManagerConfig.bundles);
  showToast('تم حفظ ونشر الباقات بنجاح!', 'success');
}

// ================================================================
// تبويب تنبيهات التوفر («نبّهني عند التوفر») مجمّعة حسب المنتج
// ================================================================
let _adminRestockGroups = [];
let _adminRestockStats = { pendingTotal: 0, readyToNotifyCount: 0 };

function normalizeWaPhoneNumber(raw) {
  let digits = String(raw || '').replace(/[^\d]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 10) {
    digits = '970' + digits.slice(1);
  }
  return digits;
}

function buildRestockWaUrl(alert, group) {
  const phone = normalizeWaPhoneNumber(alert.phone);
  const custName = alert.name ? `أهلاً ${alert.name}` : 'أهلاً وسهلاً بك';
  const productUrl = group.productId ? `${window.location.origin}/p/${encodeURIComponent(group.productId)}` : window.location.origin;
  const priceLine = group.sellPrice > 0 ? `\n💰 السعر: ${Math.round(group.sellPrice).toLocaleString('en-US')} شيكل` : '';
  const msg = `${custName} 👋\nيسرّنا إبلاغك أن الجهاز الذي طلبت التنبيه عنه أصبح متوفراً الآن في معرض أبو رامز! 🎉\n\n📦 ${group.productName}${group.productCode ? ` [${group.productCode}]` : ''}${priceLine}\n🔗 رابط الجهاز:\n${productUrl}\n\nللحجز أو التوصيل رد على هذه الرسالة وسنخدمك فوراً.`;
  return phone ? `https://wa.me/${phone}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

async function loadAdminRestockAlerts() {
  try {
    const res = await fetch('/api/admin/restock-alerts');
    const data = await res.json();
    if (!data || !data.success) return;
    _adminRestockGroups = Array.isArray(data.grouped) ? data.grouped : [];
    _adminRestockStats = {
      pendingTotal: data.pendingTotal || 0,
      readyToNotifyCount: data.readyToNotifyCount || 0
    };
    const badge = document.getElementById('storeSubRestockCount');
    if (badge) {
      badge.textContent = _adminRestockStats.pendingTotal;
      badge.style.background = _adminRestockStats.readyToNotifyCount > 0 ? '#059669' : '#d97706';
    }
    renderAdminRestockAlerts();
  } catch (err) {
    console.warn('Error loading restock alerts:', err);
  }
}

function renderAdminRestockAlerts() {
  const wrap = document.getElementById('adminRestockAlertsWrap');
  const sumEl = document.getElementById('adminRestockSummary');
  const filter = document.getElementById('restockFilterSelect')?.value || 'all';
  if (!wrap) return;

  if (sumEl) {
    sumEl.innerHTML = `
      <div style="background:#fef3c7;border:1px solid #fcd34d;color:#92400e;border-radius:10px;padding:0.55rem 0.9rem;font-weight:800;font-size:0.85rem;">
        ⏳ إجمالي الطلبات المعلّقة: ${_adminRestockStats.pendingTotal}
      </div>
      <div style="background:#d1fae5;border:1px solid #6ee7b7;color:#065f46;border-radius:10px;padding:0.55rem 0.9rem;font-weight:800;font-size:0.85rem;">
        ✅ منتجات عادت للتوفر وجاهزة للتبليغ: ${_adminRestockStats.readyToNotifyCount}
      </div>
      <div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:10px;padding:0.55rem 0.9rem;font-weight:800;font-size:0.85rem;">
        📦 عدد المنتجات المطلوبة: ${_adminRestockGroups.length}
      </div>
    `;
  }

  let list = [..._adminRestockGroups];
  if (filter === 'ready') list = list.filter(g => g.isBackInStock && g.pendingCount > 0);
  else if (filter === 'pending') list = list.filter(g => g.pendingCount > 0);

  if (!list.length) {
    wrap.innerHTML = `
      <div style="text-align:center; padding:2.5rem 1.25rem; background:#f8fafc; border:1.5px dashed #cbd5e1; border-radius:14px; color:#64748b;">
        <div style="font-size:2rem; margin-bottom:0.4rem;">🔔</div>
        <div style="font-weight:800; color:#334155;">لا توجد تنبيهات توفر مطابقة حالياً</div>
        <p style="font-size:0.85rem; margin:4px 0 0;">عندما يضغط زبون على «نبّهني عند التوفر» لأي منتج نافد، سيظهر هنا مجمّعاً حسب المنتج.</p>
      </div>
    `;
    return;
  }

  wrap.innerHTML = list.map((g, gIdx) => {
    const isHot = g.isBackInStock && g.pendingCount > 0;
    const stockBadge = g.isBackInStock
      ? `<span style="background:#10b981;color:#fff;padding:3px 10px;border-radius:999px;font-size:0.75rem;font-weight:800;">✅ متوفر الآن (${g.currentStock})</span>`
      : `<span style="background:#fee2e2;color:#b91c1c;padding:3px 10px;border-radius:999px;font-size:0.75rem;font-weight:800;">نفد المخزون (0)</span>`;

    const rowsHtml = g.alerts.map(a => {
      const waUrl = buildRestockWaUrl(a, g);
      const isNotified = a.status === 'notified';
      return `
        <tr style="${isNotified ? 'opacity:0.65;' : ''}">
          <td style="padding:0.55rem 0.65rem;font-weight:700;">${escapeHtml(a.name || 'زبون')}</td>
          <td style="padding:0.55rem 0.65rem;" dir="ltr">${escapeHtml(a.phone)}</td>
          <td style="padding:0.55rem 0.65rem;font-size:0.82rem;color:#475569;">${escapeHtml(a.notes || '—')}</td>
          <td style="padding:0.55rem 0.65rem;font-size:0.78rem;color:#64748b;">${a.createdAt ? new Date(a.createdAt).toLocaleDateString('ar-EG') : '—'}</td>
          <td style="padding:0.55rem 0.65rem;">
            ${isNotified
              ? '<span style="background:#d1fae5;color:#065f46;padding:2px 8px;border-radius:8px;font-size:0.74rem;font-weight:800;">تم الإبلاغ</span>'
              : '<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:8px;font-size:0.74rem;font-weight:800;">بانتظار التبليغ</span>'}
          </td>
          <td style="padding:0.55rem 0.65rem;white-space:nowrap;">
            <a href="${waUrl}" target="_blank" rel="noopener" class="btn btn-success btn-sm" style="font-size:0.75rem;padding:4px 9px;text-decoration:none;">💬 واتساب</a>
            ${!isNotified
              ? `<button type="button" class="btn btn-secondary btn-sm" style="font-size:0.75rem;padding:4px 8px;" onclick="markRestockAlertStatus('${escapeAttr(a.id)}', 'notified')">✔ تم</button>`
              : ''}
          </td>
        </tr>
      `;
    }).join('');

    return `
      <div style="border:${isHot ? '2px solid #10b981' : '1.5px solid #e2e8f0'}; border-radius:16px; overflow:hidden; background:#fff; box-shadow:0 4px 14px rgba(15,23,42,0.04);">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; padding:1rem 1.25rem; background:${isHot ? '#ecfdf5' : '#f8fafc'}; border-bottom:1px solid #e2e8f0;">
          <div style="display:flex; align-items:center; gap:0.75rem;">
            ${g.productImage ? `<img src="${escapeAttr(g.productImage)}" alt="" style="width:48px;height:48px;object-fit:contain;border-radius:10px;background:#fff;border:1px solid #e2e8f0;padding:3px;">` : ''}
            <div>
              <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                <strong style="font-size:1rem;color:#0f172a;">${escapeHtml(g.productName)}</strong>
                ${stockBadge}
              </div>
              <div style="font-size:0.8rem;color:#64748b;margin-top:2px;">
                ${g.productBrand ? escapeHtml(g.productBrand) + ' • ' : ''}${g.productCode ? 'كود: ' + escapeHtml(g.productCode) + ' • ' : ''}
                بانتظار التبليغ: <strong>${g.pendingCount}</strong> من أصل ${g.totalCount}
              </div>
            </div>
          </div>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            ${g.pendingCount > 0 ? `
              <button type="button" class="btn btn-success" style="font-weight:900;font-size:0.86rem;" onclick="notifyAllRestockForProduct(${gIdx})">
                💬 أصبحت متوفرة — أبلغ الجميع عبر واتساب (${g.pendingCount})
              </button>
              <button type="button" class="btn btn-secondary btn-sm" style="font-weight:800;" onclick="copyRestockPhones(${gIdx})">
                📋 نسخ الأرقام
              </button>
            ` : '<span style="color:#059669;font-weight:800;font-size:0.85rem;">✔ تم إبلاغ جميع المنتظرين</span>'}
          </div>
        </div>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
            <thead>
              <tr style="background:#f1f5f9; color:#475569; text-align:right; font-size:0.78rem;">
                <th style="padding:0.5rem 0.65rem;">العميل</th>
                <th style="padding:0.5rem 0.65rem;">الهاتف / واتساب</th>
                <th style="padding:0.5rem 0.65rem;">ملاحظات</th>
                <th style="padding:0.5rem 0.65rem;">التاريخ</th>
                <th style="padding:0.5rem 0.65rem;">الحالة</th>
                <th style="padding:0.5rem 0.65rem;">إجراء</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }).join('');
}

async function markRestockAlertStatus(id, status) {
  try {
    const res = await fetch(`/api/admin/restock-alerts/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    const data = await res.json();
    if (data && data.success) {
      showToast('تم تحديث حالة التنبيه', 'success');
      await loadAdminRestockAlerts();
    }
  } catch (err) {
    showToast('تعذر تحديث حالة التنبيه', 'error');
  }
}

async function notifyAllRestockForProduct(groupIdx) {
  const group = _adminRestockGroups[groupIdx];
  if (!group) return;
  const pending = group.alerts.filter(a => a.status !== 'notified' && a.status !== 'cancelled');
  if (!pending.length) {
    showToast('لا توجد طلبات معلقة لهذا المنتج', 'info');
    return;
  }
  const ok = confirm(`سيتم فتح رسالة واتساب جاهزة لإبلاغ ${pending.length} زبائن بتوفر "${group.productName}" ثم تعليمهم كـ «تم الإبلاغ». هل تريد المتابعة؟`);
  if (!ok) return;

  // Open the first immediately and stagger remaining briefly (browsers may limit popups beyond the first)
  pending.forEach((a, i) => {
    const url = buildRestockWaUrl(a, group);
    if (i === 0) window.open(url, '_blank', 'noopener');
    else setTimeout(() => window.open(url, '_blank', 'noopener'), i * 350);
  });

  try {
    await fetch('/api/admin/restock-alerts/mark-product-notified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: group.productId, alertIds: pending.map(a => a.id) })
    });
    showToast(`تم تجهيز رسائل واتساب وتحديث حالة ${pending.length} تنبيهات ✅`, 'success');
    await loadAdminRestockAlerts();
  } catch (err) {
    showToast('تم فتح واتساب لكن تعذر تحديث الحالة تلقائياً', 'warning');
  }
}

function copyRestockPhones(groupIdx) {
  const group = _adminRestockGroups[groupIdx];
  if (!group) return;
  const phones = Array.from(new Set(
    group.alerts.filter(a => a.status !== 'notified' && a.status !== 'cancelled').map(a => a.phone).filter(Boolean)
  )).join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(phones)
      .then(() => showToast('تم نسخ أرقام المنتظرين بنجاح', 'success'))
      .catch(() => window.prompt('انسخ الأرقام:', phones));
  } else {
    window.prompt('انسخ الأرقام:', phones);
  }
}

// ================================================================
// إدارة تقييمات العملاء الموثّقة (Google / Facebook)
// ================================================================
function renderAdminReviews(reviews) {
  const wrap = document.getElementById('adminReviewsWrap');
  if (!wrap) return;
  const list = Array.isArray(reviews) ? reviews : [];
  if (!list.length) {
    wrap.innerHTML = `<div style="padding:1rem;background:#f8fafc;border:1.5px dashed #cbd5e1;border-radius:10px;color:#64748b;font-size:0.84rem;text-align:center;">لا توجد تقييمات مضافة بعد — يعرض المتجر حالياً أزرار دعوة التقييم عبر Google وFacebook حتى تضيف تقييمات حقيقية.</div>`;
    return;
  }
  wrap.innerHTML = list.map((r, idx) => `
    <div style="border:1.5px solid #e2e8f0;border-radius:12px;padding:0.85rem;background:#f8fafc;">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.5rem;margin-bottom:0.5rem;">
        <input type="text" class="form-control" placeholder="اسم العميل" value="${escapeAttr(r.author || '')}" oninput="updateAdminReviewField(${idx}, 'author', this.value)">
        <select class="form-control" onchange="updateAdminReviewField(${idx}, 'source', this.value)">
          <option value="Google" ${(r.source || 'Google') === 'Google' ? 'selected' : ''}>Google</option>
          <option value="Facebook" ${r.source === 'Facebook' ? 'selected' : ''}>Facebook</option>
        </select>
        <select class="form-control" onchange="updateAdminReviewField(${idx}, 'rating', parseInt(this.value) || 5)">
          ${[5,4,3,2,1].map(n => `<option value="${n}" ${(parseInt(r.rating) || 5) === n ? 'selected' : ''}>${n} نجوم</option>`).join('')}
        </select>
        <input type="text" class="form-control" placeholder="التاريخ (YYYY-MM-DD)" value="${escapeAttr(r.date || '')}" oninput="updateAdminReviewField(${idx}, 'date', this.value)">
      </div>
      <div style="display:flex;gap:0.5rem;align-items:flex-start;">
        <textarea class="form-control" rows="2" placeholder="نص التقييم الحقيقي كما ورد من العميل..." oninput="updateAdminReviewField(${idx}, 'text', this.value)">${escapeHtml(r.text || '')}</textarea>
        <button type="button" class="btn btn-danger btn-sm" onclick="deleteAdminReview(${idx})">حذف</button>
      </div>
    </div>
  `).join('');
}

function addAdminReviewDraft() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.customerReviews)) _storeManagerConfig.customerReviews = [];
  _storeManagerConfig.customerReviews.push({
    author: '',
    source: 'Google',
    rating: 5,
    text: '',
    date: new Date().toISOString().slice(0, 10)
  });
  renderAdminReviews(_storeManagerConfig.customerReviews);
}

function updateAdminReviewField(idx, field, value) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.customerReviews) || !_storeManagerConfig.customerReviews[idx]) return;
  _storeManagerConfig.customerReviews[idx][field] = value;
}

function deleteAdminReview(idx) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.customerReviews)) return;
  _storeManagerConfig.customerReviews.splice(idx, 1);
  renderAdminReviews(_storeManagerConfig.customerReviews);
}

async function saveAdminCustomerReviews() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  const list = (Array.isArray(_storeManagerConfig.customerReviews) ? _storeManagerConfig.customerReviews : [])
    .map(r => ({
      author: String(r.author || '').trim(),
      source: r.source === 'Facebook' ? 'Facebook' : 'Google',
      rating: Math.min(5, Math.max(1, parseInt(r.rating) || 5)),
      text: String(r.text || '').trim(),
      date: String(r.date || '').trim()
    }))
    .filter(r => r.author && r.text);
  _storeManagerConfig.customerReviews = list;
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminReviews(_storeManagerConfig.customerReviews);
  showToast('تم حفظ ونشر تقييمات العملاء وتحديث AggregateRating بنجاح!', 'success');
}

// ================================================================
// إدارة الأسئلة الشائعة الديناميكية (FAQ + SEO FAQPage JSON-LD)
// ================================================================
const DEFAULT_ADMIN_FAQS = [
  { q: 'هل جميع الأجهزة الكهربائية أصلية وتأتي بكفالة رسمية؟', a: 'نعم، جميع الأجهزة في معرض أبو رامز أصلية 100% من الوكلاء المعتمدين وتأتي مع كفالة رسمية مكتوبة وفحص كامل قبل التسليم.', enabled: true },
  { q: 'هل تتوفر خدمة التوصيل والتركيب لكافة مناطق جنين وفلسطين؟', a: 'نعم، نوفّر توصيلاً سريعاً ومباشراً إلى يعبد وجنين وكافة المدن والقرى، مع تنسيق خدمة التركيب عبر الفنيين المعتمدين للغسالات والمكيفات والشاشات والأجهزة الكبيرة.', enabled: true },
  { q: 'كيف يتم الدفع؟ وهل يتوفر الدفع عند الاستلام؟', a: 'نعم، يتوفر الدفع نقداً عند الاستلام بعد معاينة الجهاز والتأكد من مطابقته وسلامته الكاملة، دون أي رسوم خفية.', enabled: true },
  { q: 'متى يكون التوصيل مجانياً؟', a: 'تظهر لك قيمة التوصيل تلقائياً داخل سلة الشراء حسب منطقتك، كما يظهر شريط يوضح لك المبلغ المتبقي للحصول على التوصيل المجاني عند تجاوز الحد المعتمد.', enabled: true },
  { q: 'هل تتوفر باقات خاصة لتجهيز البيت والعرسان؟', a: 'نعم، نوفّر باقات متكاملة مثل «باقة المطبخ الكاملة» (ثلاجة + غسالة + طباخ + شاشة) مع حساب تلقائي للتوفير الإجمالي وإمكانية إضافتها للسلة بضغطة واحدة أو تخصيصها عبر واتساب.', enabled: true },
  { q: 'كيف أتواصل معكم للاستفسار أو الصيانة بعد البيع؟', a: 'يمكنك التواصل معنا مباشرة عبر واتساب أو الاتصال الهاتفي خلال ساعات العمل اليومية أو زيارة معرضنا في يعبد - الشارع الرئيسي، وفريقنا يتابع معك جميع إجراءات الكفالة والصيانة.', enabled: true }
];

function renderAdminFaqs(faqs) {
  const wrap = document.getElementById('adminFaqsWrap');
  if (!wrap) return;
  const list = Array.isArray(faqs) ? faqs : [];
  if (!list.length) {
    wrap.innerHTML = `<div style="padding:1rem;background:#f8fafc;border:1.5px dashed #cbd5e1;border-radius:10px;color:#64748b;font-size:0.84rem;text-align:center;">يعرض المتجر حالياً الأسئلة الافتراضية الـ 6. اضغط «تحميل الأسئلة الافتراضية للتعديل» أو «إضافة سؤال جديد» لتخصيصها بالكامل.</div>`;
    return;
  }
  wrap.innerHTML = list.map((f, idx) => `
    <div style="border:1.5px solid #e2e8f0;border-radius:12px;padding:0.9rem;background:#f8fafc;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.5rem;flex-wrap:wrap;">
        <strong style="font-size:0.85rem;color:#0f172a;">سؤال #${idx + 1}</strong>
        <div style="display:flex;align-items:center;gap:0.35rem;">
          <label style="font-size:0.78rem;font-weight:700;display:flex;align-items:center;gap:4px;cursor:pointer;margin-left:6px;">
            <input type="checkbox" ${f.enabled !== false ? 'checked' : ''} onchange="updateAdminFaqField(${idx}, 'enabled', this.checked)">
            ظاهر
          </label>
          <button type="button" class="btn btn-secondary btn-sm" onclick="moveAdminFaq(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} style="padding:2px 7px;">⬆</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="moveAdminFaq(${idx}, 1)" ${idx === list.length - 1 ? 'disabled' : ''} style="padding:2px 7px;">⬇</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="deleteAdminFaq(${idx})" style="padding:2px 9px;">حذف</button>
        </div>
      </div>
      <input type="text" class="form-control" placeholder="اكتب السؤال..." value="${escapeAttr(f.q || '')}" oninput="updateAdminFaqField(${idx}, 'q', this.value)" style="margin-bottom:0.45rem;font-weight:700;">
      <textarea class="form-control" rows="2" placeholder="اكتب الإجابة الواضحة للزبون..." oninput="updateAdminFaqField(${idx}, 'a', this.value)">${escapeHtml(f.a || '')}</textarea>
    </div>
  `).join('');
}

function addAdminFaqDraft() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (!Array.isArray(_storeManagerConfig.faqItems)) _storeManagerConfig.faqItems = [];
  _storeManagerConfig.faqItems.push({ q: '', a: '', enabled: true });
  renderAdminFaqs(_storeManagerConfig.faqItems);
}

function loadDefaultAdminFaqs() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  if (Array.isArray(_storeManagerConfig.faqItems) && _storeManagerConfig.faqItems.length > 0) {
    if (!confirm('سيتم استبدال الأسئلة الحالية بالأسئلة الافتراضية الـ 6، هل تريد المتابعة؟')) return;
  }
  _storeManagerConfig.faqItems = DEFAULT_ADMIN_FAQS.map(item => ({ ...item }));
  renderAdminFaqs(_storeManagerConfig.faqItems);
  showToast('تم تحميل الأسئلة الافتراضية — عدّلها ثم اضغط «حفظ الأسئلة الشائعة»', 'info');
}

function updateAdminFaqField(idx, field, value) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.faqItems) || !_storeManagerConfig.faqItems[idx]) return;
  _storeManagerConfig.faqItems[idx][field] = value;
}

function moveAdminFaq(idx, dir) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.faqItems)) return;
  const target = idx + dir;
  if (target < 0 || target >= _storeManagerConfig.faqItems.length) return;
  const tmp = _storeManagerConfig.faqItems[idx];
  _storeManagerConfig.faqItems[idx] = _storeManagerConfig.faqItems[target];
  _storeManagerConfig.faqItems[target] = tmp;
  renderAdminFaqs(_storeManagerConfig.faqItems);
}

function deleteAdminFaq(idx) {
  if (!_storeManagerConfig || !Array.isArray(_storeManagerConfig.faqItems)) return;
  _storeManagerConfig.faqItems.splice(idx, 1);
  renderAdminFaqs(_storeManagerConfig.faqItems);
}

async function saveAdminFaqs() {
  if (!_storeManagerConfig) _storeManagerConfig = {};
  const list = (Array.isArray(_storeManagerConfig.faqItems) ? _storeManagerConfig.faqItems : [])
    .map(f => ({
      q: String(f.q || '').trim(),
      a: String(f.a || '').trim(),
      enabled: f.enabled !== false
    }))
    .filter(f => f.q && f.a);
  _storeManagerConfig.faqItems = list;
  await saveStoreConfigToServer(_storeManagerConfig);
  renderAdminFaqs(_storeManagerConfig.faqItems);
  showToast('تم حفظ ونشر الأسئلة الشائعة وتحديث بيانات SEO بنجاح!', 'success');
}

// Expose all Store Manager functions globally to window
window.updateStoreManagerKpiBar = updateStoreManagerKpiBar;
window.renderAdminFaqs = renderAdminFaqs;
window.addAdminFaqDraft = addAdminFaqDraft;
window.loadDefaultAdminFaqs = loadDefaultAdminFaqs;
window.updateAdminFaqField = updateAdminFaqField;
window.moveAdminFaq = moveAdminFaq;
window.deleteAdminFaq = deleteAdminFaq;
window.saveAdminFaqs = saveAdminFaqs;
window.filterAdminBundlePicker = filterAdminBundlePicker;
window.addProductToAdminBundle = addProductToAdminBundle;
window.removeProductFromAdminBundle = removeProductFromAdminBundle;
window.addAdminBundlePreset = addAdminBundlePreset;
window.refreshAdminBundlePricingBox = refreshAdminBundlePricingBox;
window.renderAdminReviews = renderAdminReviews;
window.addAdminReviewDraft = addAdminReviewDraft;
window.updateAdminReviewField = updateAdminReviewField;
window.deleteAdminReview = deleteAdminReview;
window.saveAdminCustomerReviews = saveAdminCustomerReviews;
window.loadAdminRestockAlerts = loadAdminRestockAlerts;
window.renderAdminRestockAlerts = renderAdminRestockAlerts;
window.markRestockAlertStatus = markRestockAlertStatus;
window.notifyAllRestockForProduct = notifyAllRestockForProduct;
window.copyRestockPhones = copyRestockPhones;
window.renderAdminBundles = renderAdminBundles;
window.addAdminBundleDraft = addAdminBundleDraft;
window.updateAdminBundleField = updateAdminBundleField;
window.deleteAdminBundle = deleteAdminBundle;
window.saveAdminBundles = saveAdminBundles;
window.renderAdminDeliveryZones = renderAdminDeliveryZones;
window.addAdminDeliveryZone = addAdminDeliveryZone;
window.loadDefaultDeliveryZones = loadDefaultDeliveryZones;
window.updateAdminZoneField = updateAdminZoneField;
window.moveAdminDeliveryZone = moveAdminDeliveryZone;
window.deleteAdminDeliveryZone = deleteAdminDeliveryZone;
window.saveAdminDeliveryZones = saveAdminDeliveryZones;
window.switchStoreSubtab = switchStoreSubtab;
window.loadAdminStoreManager = loadAdminStoreManager;
window.filterAdminOrdersTable = filterAdminOrdersTable;
window.viewAdminOrderDetails = viewAdminOrderDetails;
window.closeAdminOrderModal = closeAdminOrderModal;
window.approveAdminOrder = approveAdminOrder;
window.cancelAdminOrder = cancelAdminOrder;
window.editCategoryImage = editCategoryImage;
window.toggleCategoryVisibility = toggleCategoryVisibility;
window.openAddCategoryModal = openAddCategoryModal;
window.editBrandLogo = editBrandLogo;
window.openEditBrandModal = openEditBrandModal;
window.closeBrandEditorModal = closeBrandEditorModal;
window.saveAdminBrandFromModal = saveAdminBrandFromModal;
window.updateBrandModalPreview = updateBrandModalPreview;
window.resetBrandModalLogoToDefault = resetBrandModalLogoToDefault;
window.moveBrandOrder = moveBrandOrder;
window.editBrandOrderNum = editBrandOrderNum;
window.autoFillBrandLogos = autoFillBrandLogos;
window.toggleBrandVisibility = toggleBrandVisibility;
window.openAddBrandModal = openAddBrandModal;
window.syncStoreTaxonomy = syncStoreTaxonomy;
window.deleteAdminBrand = deleteAdminBrand;
window.openAddOfferModal = openAddOfferModal;
window.openEditOfferModal = openEditOfferModal;
window.closeOfferEditorModal = closeOfferEditorModal;
window.saveAdminOfferFromModal = saveAdminOfferFromModal;
window.toggleAdminOfferVisibility = toggleAdminOfferVisibility;
window.moveAdminOffer = moveAdminOffer;
window.saveAdminOffersHeadings = saveAdminOffersHeadings;
window.loadFeaturedTabData = loadFeaturedTabData;
window.addAdminFeaturedPick = addAdminFeaturedPick;
window.removeAdminFeaturedPick = removeAdminFeaturedPick;
window.moveAdminFeaturedPick = moveAdminFeaturedPick;
window.clearAdminFeaturedPicks = clearAdminFeaturedPicks;
window.renderAdminFeaturedPicker = renderAdminFeaturedPicker;
window.saveAdminFeaturedConfig = saveAdminFeaturedConfig;
window.resetAdminStoreLogo = resetAdminStoreLogo;
window.deleteAdminOffer = deleteAdminOffer;
window.saveAdminPopupSettings = saveAdminPopupSettings;
window.searchStoreProductsTable = searchStoreProductsTable;
window.saveProductCustomName = saveProductCustomName;
window.toggleProductManualShow = toggleProductManualShow;
window.saveAdminGeneralStoreSettings = saveAdminGeneralStoreSettings;
window.uploadStoreImage = uploadStoreImage;
window.escapeJsStr = escapeJsStr;

window.refreshStoreSubtabContent = refreshStoreSubtabContent;
window.moveCategoryOrder = moveCategoryOrder;
window.editCategoryOrderNum = editCategoryOrderNum;
window.renameCategoryForStore = renameCategoryForStore;
window.openCategoryProductsModal = openCategoryProductsModal;
window.closeCategoryProductsModal = closeCategoryProductsModal;
window.filterCatProductsList = filterCatProductsList;
window.toggleCatProductCheck = toggleCatProductCheck;
window.autoSelectDefaultMatchingCategoryProducts = autoSelectDefaultMatchingCategoryProducts;
window.clearAllSelectedCatProducts = clearAllSelectedCatProducts;
window.saveCategoryProductsAssignment = saveCategoryProductsAssignment;
// ================================================================
// فحص دوري ذكي لاستقبال طلبات المتجر الجديدة فوراً في لوحة الأدمن
// ================================================================
let _lastKnownOrderCount = -1;
let _ordersPollTimer = null;

function startAdminOrdersPolling() {
  if (_ordersPollTimer) clearInterval(_ordersPollTimer);
  _ordersPollTimer = setInterval(async () => {
    try {
      if (!window.currentUser || !_canLoadPerm(['store.orders_view', 'store.view'])) return;
      const res = await fetch('/api/admin/orders');
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.success && Array.isArray(data.orders)) {
        const prevCount = _lastKnownOrderCount;
        _storeManagerOrders = data.orders;
        _lastKnownOrderCount = data.orders.length;
        if (typeof updatePendingOrdersBadges === 'function') updatePendingOrdersBadges();
        
        // تحديث جدول الطلبات تلقائياً إذا كان التبويب مفتوحاً
        const subOrders = document.getElementById('storeSubtab-orders');
        if (subOrders && subOrders.classList.contains('active')) {
          if (typeof renderAdminOrdersTable === 'function') renderAdminOrdersTable(_storeManagerOrders);
        }
        
        // إشعار صوتي وتنبيه مرئي عند وصول طلب جديد
        if (prevCount !== -1 && data.orders.length > prevCount) {
          const newest = data.orders[0];
          const custName = (newest && newest.customer && newest.customer.name) ? newest.customer.name : 'زبون المتجر';
          if (typeof showToast === 'function') {
            showToast('🛍️ وصل طلب شراء جديد #' + newest.id + ' من: ' + custName, 'success');
          }
          try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.setValueAtTime(587.33, ctx.currentTime);
            osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
            gain.gain.setValueAtTime(0.3, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
            osc.start();
            osc.stop(ctx.currentTime + 0.4);
          } catch (_) {}
        }
      }
    } catch (_) {}
  }, 12000);
}

// بدء الفحص عند تحميل الواجهة
if (typeof window !== 'undefined') {
  setTimeout(() => { startAdminOrdersPolling(); }, 3000);
}

async function saveStoreProductRow(productId, btnEl) {
  const pId = String(productId);
  const nameInput = document.getElementById('custNameInput_' + pId);
  const catSelect = document.getElementById('custCatSelect_' + pId);
  const chkManual = document.getElementById('chkManualShow_' + pId);

  const customName = nameInput ? nameInput.value.trim() : '';
  const selectedCat = catSelect ? catSelect.value.trim() : '';

  if (!selectedCat) {
    showToast('يرجى اختيار القسم المطلوب', 'warning');
    return;
  }

  const origBtnText = btnEl ? btnEl.innerHTML : '💾 حفظ';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = '⏳ جاري الحفظ...';
  }

  try {
    const promises = [
      fetch('/api/admin/store/custom-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: pId, customName })
      }).then(r => r.json()),
      fetch('/api/admin/store/custom-category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: pId, category: selectedCat })
      }).then(r => r.json())
    ];

    const [nameRes, catRes] = await Promise.all(promises);

    if (nameRes.success && catRes.success) {
      if (!_storeManagerConfig.customProductNames) _storeManagerConfig.customProductNames = {};
      if (customName) _storeManagerConfig.customProductNames[pId] = customName;
      else delete _storeManagerConfig.customProductNames[pId];

      if (!_storeManagerConfig.customProductCategories) _storeManagerConfig.customProductCategories = {};
      _storeManagerConfig.customProductCategories[pId] = selectedCat;

      // تحديث الصنف في الذاكرة الحية فوراً للواجهتين
      const prodInAll = _storeManagerAllProducts.find(p => String(p.id) === pId || String(p.code) === pId);
      if (prodInAll) prodInAll.category = selectedCat;
      const prodInState = (state.products || []).find(p => String(p.id) === pId || String(p.code) === pId);
      if (prodInState) prodInState.category = selectedCat;

      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = '✅ تم الحفظ!';
        btnEl.style.background = '#15803d';
        btnEl.style.borderColor = '#15803d';
        btnEl.style.color = '#ffffff';
        setTimeout(() => {
          btnEl.innerHTML = '💾 حفظ';
          btnEl.style.background = '';
          btnEl.style.borderColor = '';
          btnEl.style.color = '';
        }, 2500);
      }

      showToast('✅ تم حفظ التعديلات ونقل الصنف إلى قسم "' + selectedCat + '" بنجاح!', 'success');

      // فحص المخزون وتنبيه المستخدم إذا كان المخزون 0
      const stock = prodInAll ? parseInt(prodInAll.stock) : 0;
      const isManual = chkManual && chkManual.checked;
      if (stock <= 0 && !isManual) {
        setTimeout(() => {
          showToast('💡 تنبيه: الصنف مخزونه (0)، ولن يظهر للزبائن بالمتجر إلا بعد وضع علامة صح على "إظهار حتى لو نفد المخزون".', 'info', 6000);
        }, 1200);
      }
    } else {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = origBtnText;
      }
      showToast('حدث خطأ أثناء الحفظ: ' + ((catRes && catRes.error) || 'غير معروف'), 'error');
    }
  } catch (err) {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = origBtnText;
    }
    console.error('Error saving store product row:', err);
    showToast('تعذر حفظ التعديلات: ' + err.message, 'error');
  }
}
window.saveStoreProductRow = saveStoreProductRow;
