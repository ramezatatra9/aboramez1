// وحدة الربط مع تيليجرام (Telegram Bot Service)
let dataStore = null;
try {
  dataStore = require('./dataStore');
} catch (e) {
  console.warn('dataStore load in telegramService:', e.message);
}

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatCurrency(amount, currency = '₪') {
  const num = parseFloat(amount) || 0;
  const sym = (!currency || currency === 'شيكل' || currency === 'ILS') ? '₪' : currency;
  return `${num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${sym}`;
}

function formatDateTime(dateInput) {
  const d = new Date(dateInput || Date.now());
  const day = d.getDate().toString().padStart(2, '0');
  const month = (d.getMonth() + 1).toString().padStart(2, '0');
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, '0');
  const period = hours >= 12 ? 'مساءً' : 'صباحاً';
  hours = hours % 12 || 12;
  return `${day}/${month}/${year} — ${hours}:${minutes} ${period}`;
}

function getNumberEmoji(num) {
  const emojis = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
  if (num >= 1 && num <= 10) return emojis[num];
  return `${num}️⃣`;
}

function formatPhoneDisplay(phone) {
  if (!phone) return '';
  return `${escapeHtml(phone)}`;
}

const telegramService = {
  async _postMessageWithPlainFallback(cleanToken, cleanChatId, htmlMessage) {
    const url = `https://api.telegram.org/bot${cleanToken}/sendMessage`;
    let response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: htmlMessage,
        parse_mode: 'HTML'
      })
    });

    let result = await response.json();

    // إذا رفض تيليجرام وسوم HTML بسبب Parse error، إعادة المحاولة فوراً بنص نظيف مع الحفاظ على الروابط
    if (!result.ok && result.description && result.description.toLowerCase().includes('parse')) {
      console.warn('Telegram HTML parse failed, retrying with stripped text:', result.description);
      const plainText = String(htmlMessage || '')
        .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, '$2: $1')
        .replace(/<[^>]*>/g, '');
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: cleanChatId,
          text: plainText
        })
      });
      result = await response.json();
    }

    return result;
  },

  /**
   * إرسال رسالة HTML مع آلية أمان ذكية (Fallback) للإرسال كنص مجرد عند أي خطأ في الوسوم
   */
  async sendHtmlWithFallback(botToken, chatId, htmlMessage) {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const cleanChatId = String(chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!cleanToken || !cleanChatId) {
      return { ok: false, error: 'لم يتم ضبط Bot Token أو Chat ID' };
    }
    try {
      let result = await this._postMessageWithPlainFallback(cleanToken, cleanChatId, htmlMessage);

      // إذا فشل التوكن المحفوظ (مثلاً Unauthorized) وتتوفر قيم صالحة في متغيرات البيئة على السيرفر، استخدمها كاحتياط
      const envToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
      const envChatId = String(process.env.TELEGRAM_CHAT_ID || cleanChatId).trim();
      if (!result.ok && envToken && envChatId && (envToken !== cleanToken || envChatId !== cleanChatId)) {
        result = await this._postMessageWithPlainFallback(envToken, envChatId, htmlMessage);
      }

      if (!result.ok) {
        throw new Error(result.description || 'فشل إرسال الإشعار إلى تيليجرام');
      }

      return { ok: true, data: result };
    } catch (err) {
      console.error('Error sending telegram message:', err);
      return { ok: false, error: err.message };
    }
  },

  /**
   * إرسال رسالة HTML مع أزرار Inline Keyboard (مثل موافقة/رفض جهاز جديد)
   */
  async sendHtmlWithInlineKeyboard(botToken, chatId, htmlMessage, replyMarkup = null) {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const cleanChatId = String(chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!cleanToken || !cleanChatId) {
      return { ok: false, error: 'لم يتم ضبط Bot Token أو Chat ID' };
    }
    try {
      const url = `https://api.telegram.org/bot${cleanToken}/sendMessage`;
      const payload = {
        chat_id: cleanChatId,
        text: htmlMessage,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      };
      if (replyMarkup) payload.reply_markup = replyMarkup;

      let response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      let result = await response.json();

      if (!result.ok && result.description && result.description.toLowerCase().includes('parse')) {
        const plainText = String(htmlMessage || '')
          .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, '$2: $1')
          .replace(/<[^>]*>/g, '');
        const fallbackPayload = { chat_id: cleanChatId, text: plainText, disable_web_page_preview: true };
        if (replyMarkup) fallbackPayload.reply_markup = replyMarkup;
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fallbackPayload)
        });
        result = await response.json();
      }

      if (!result.ok) {
        return { ok: false, error: result.description || 'فشل إرسال الرسالة إلى تيليجرام', data: result };
      }
      return { ok: true, data: result, messageId: result.result && result.result.message_id };
    } catch (err) {
      console.error('Error in sendHtmlWithInlineKeyboard:', err);
      return { ok: false, error: err.message };
    }
  },

  async answerCallbackQuery(botToken, callbackQueryId, text = '', showAlert = false) {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!cleanToken || !callbackQueryId) return { ok: false, error: 'بيانات callback غير مكتملة' };
    try {
      const resp = await fetch(`https://api.telegram.org/bot${cleanToken}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: String(callbackQueryId),
          text: String(text || '').slice(0, 190),
          show_alert: Boolean(showAlert)
        })
      });
      const result = await resp.json();
      return { ok: Boolean(result.ok), data: result, error: result.description };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  async editMessageText(botToken, chatId, messageId, htmlMessage, replyMarkup = { inline_keyboard: [] }) {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!cleanToken || !chatId || !messageId) return { ok: false, error: 'بيانات الرسالة غير مكتملة' };
    try {
      const resp = await fetch(`https://api.telegram.org/bot${cleanToken}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: String(chatId),
          message_id: Number(messageId),
          text: String(htmlMessage || ''),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: replyMarkup
        })
      });
      const result = await resp.json();
      return { ok: Boolean(result.ok), data: result, error: result.description };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  async deleteMessage(botToken, chatId, messageId) {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!cleanToken || !chatId || !messageId) return { ok: false, error: 'بيانات الرسالة غير مكتملة' };
    try {
      const resp = await fetch(`https://api.telegram.org/bot${cleanToken}/deleteMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: String(chatId),
          message_id: Number(messageId)
        })
      });
      const result = await resp.json();
      return { ok: Boolean(result.ok), data: result, error: result.description };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  async setWebhook(botToken, webhookUrl, secretToken = '') {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!cleanToken || !webhookUrl) return { ok: false, error: 'Bot Token و Webhook URL مطلوبان' };
    try {
      const body = {
        url: String(webhookUrl).trim(),
        allowed_updates: ['callback_query']
      };
      if (secretToken) body.secret_token = String(secretToken).trim();
      const resp = await fetch(`https://api.telegram.org/bot${cleanToken}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const result = await resp.json();
      return { ok: Boolean(result.ok), data: result, error: result.description };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  /**
   * إرسال رسالة فحص واختبار الاتصال مع تيليجرام
   */
  async testConnection(botToken, chatId, companyName = 'رامز عطاطرة') {
    if (!botToken || !chatId) {
      throw new Error('يرجى إدخال Bot Token و Chat ID أولاً');
    }

    const cleanToken = botToken.trim();
    const cleanChatId = chatId.trim();

    const message = 
`🔔 <b>تجربة اتصال ناجحة بنظام الفواتير والمبيعات</b>

🏢 <b>الشركة / المحل:</b> ${escapeHtml(companyName)}
⏰ <b>الوقت:</b> ${formatDateTime(new Date())}
✅ تم ضبط البوت بنجاح! ستصلك إشعارات الفواتير وتفاصيل الأرباح فور إنشائها من قِبل الموظفين مباشرة على هذا الحساب.`;

    return this.sendHtmlWithFallback(cleanToken, cleanChatId, message);
  },

  /**
   * تنسيق وإرسال تفاصيل الفاتورة الكاملة (مبيعات) إلى تيليجرام بتصميم احترافي وشامل
   */
  /**
   * تنسيق وإرسال تفاصيل الفاتورة الكاملة (مبيعات) إلى تيليجرام
   */
  async sendInvoiceNotification(invoice, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || '₪';

    if (!botToken || !chatId) {
      console.warn('Telegram token or chat ID not set. Skipping notification.');
      return { ok: false, error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token أو Chat ID)' };
    }

    const companyName = settings.companyName || 'شركة أبو رامز';
    const invoiceDate = formatDateTime(invoice.createdAt);
    const invoiceNum = invoice.invoiceNumber || invoice.id;
    const isInstallments = invoice.paymentMethod === 'installments';

    // بناء قائمة المنتجات المباعة
    let itemsText = '';
    const items = invoice.items || [];
    const totalItemsCount = items.length;
    const maxDisplayItems = 20;
    const itemsToDisplay = items.slice(0, maxDisplayItems);

    itemsToDisplay.forEach((item, idx) => {
      const qty = item.quantity || 1;
      const sellPrice = item.sellPrice || 0;
      const costPrice = item.costPrice || 0;
      const itemTotalSell = sellPrice * qty;
      const itemUnitProfit = sellPrice - costPrice;
      const itemTotalProfit = itemUnitProfit * qty;

      itemsText += 
`${getNumberEmoji(idx + 1)} ${escapeHtml(item.productName)}
الكمية: ${qty} × ${formatCurrency(sellPrice, currency)} = ${formatCurrency(itemTotalSell, currency)}
التكلفة: ${formatCurrency(costPrice, currency)}
الربح: 🟢 ${formatCurrency(itemTotalProfit, currency)}

`;
    });

    if (totalItemsCount > maxDisplayItems) {
      itemsText += `<i>... وباقي ${totalItemsCount - maxDisplayItems} أصناف أخرى مسجلة بالفاتورة</i>\n\n`;
    }

    // تفاصيل طريقة السداد والأقساط
    const totalProfit = invoice.summary?.totalProfit || 0;
    const totalAmount = invoice.summary?.totalAmount || 0;
    const totalCost = invoice.summary?.totalCost || 0;
    const profitMargin = invoice.summary?.profitMarginPercentage || (totalAmount > 0 ? ((totalProfit / totalAmount) * 100).toFixed(1) : 0);

    let paymentStatusText = '';
    let summaryText = '';

    if (isInstallments) {
      const inst = invoice.installmentDetails || {};
      const downPayment = parseFloat(inst.downPayment) || 0;
      const remainingAmount = (inst.remainingAmount !== undefined) ? parseFloat(inst.remainingAmount) : Math.max(0, totalAmount - downPayment);
      const duration = inst.duration || 'غير محدد';
      const instMarkup = parseFloat(inst.installmentMarkup) || 0;
      const markupLine = instMarkup > 0 ? `\n➕ إضافة التقسيط (10% تقريبية): ${formatCurrency(instMarkup, currency)}` : '';

      paymentStatusText = 
`💵 المدفوع: ${formatCurrency(downPayment, currency)}
🔴 المتبقي: ${formatCurrency(remainingAmount, currency)}
📅 مدة التقسيط: ${escapeHtml(duration)}${markupLine}`;

      if (downPayment === 0) {
        summaryText = `إجمالي الفاتورة ${formatCurrency(totalAmount, currency)}، لم يتم دفع أي مبلغ حتى الآن، والمتبقي ${formatCurrency(remainingAmount, currency)}.\nصافي ربح الفاتورة ${formatCurrency(totalProfit, currency)}.`;
      } else {
        summaryText = `إجمالي الفاتورة ${formatCurrency(totalAmount, currency)}، تم دفع ${formatCurrency(downPayment, currency)} كدفعة أولى، والمتبقي ${formatCurrency(remainingAmount, currency)}.\nصافي ربح الفاتورة ${formatCurrency(totalProfit, currency)}.`;
      }
    } else {
      paymentStatusText = 
`💵 المدفوع: ${formatCurrency(totalAmount, currency)}
🟢 المتبقي: 0 ₪`;

      summaryText = `إجمالي الفاتورة ${formatCurrency(totalAmount, currency)}، تم استلام كامل المبلغ نقداً.\nصافي ربح الفاتورة ${formatCurrency(totalProfit, currency)}.`;
    }

    const message = 
`🧾 <b>فاتورة مبيعات #${invoiceNum}</b>

🏢 <b>${escapeHtml(companyName)}</b>
📅 ${invoiceDate}
👨‍💼 الموظف: ${escapeHtml(invoice.employeeName || 'غير محدد')}
👤 الزبون: ${escapeHtml(invoice.customerName)}
💳 طريقة الدفع: ${isInstallments ? 'أقساط' : 'نقداً'}

━━━━━━━━━━━━━━

📦 <b>المنتجات</b>

${itemsText.trim()}

━━━━━━━━━━━━━━

💰 <b>ملخص الفاتورة</b>

💵 إجمالي المبيعات: ${formatCurrency(totalAmount, currency)}
📦 إجمالي التكلفة: ${formatCurrency(totalCost, currency)}
📈 صافي الربح: ${formatCurrency(totalProfit, currency)}
📊 هامش الربح: ${profitMargin}%

━━━━━━━━━━━━━━

💳 <b>حالة السداد</b>

${paymentStatusText}

━━━━━━━━━━━━━━

📌
${summaryText}

⚡ نظام رامز عطاطرة لإدارة المبيعات والفواتير`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * تنسيق وإرسال فاتورة مشتريات وتوريد بضاعة إلى تيليجرام
   */
  async sendPurchaseInvoiceNotification(invoice, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || '₪';

    if (!botToken || !chatId) {
      return { ok: false, error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token أو Chat ID)' };
    }

    const companyName = settings.companyName || 'شركة أبو رامز';
    const invoiceDate = formatDateTime(invoice.createdAt);
    const invoiceNum = invoice.invoiceNumber || invoice.id;

    // بناء قائمة الأصناف المشتراة
    let itemsText = '';
    const items = invoice.items || [];
    const totalItemsCount = items.length;
    const maxDisplayItems = 20;
    const itemsToDisplay = items.slice(0, maxDisplayItems);

    itemsToDisplay.forEach((item, idx) => {
      const qty = item.quantity || 1;
      const itemCost = item.costPrice || 0;
      const itemTotalCost = itemCost * qty;

      let product = null;
      if (dataStore && (item.productId || item.id)) {
        try {
          product = dataStore.getProductById(item.productId || item.id);
        } catch (e) {}
      }

      const currentStock = product ? product.stock : null;

      itemsText += 
`${getNumberEmoji(idx + 1)} ${escapeHtml(item.productName)}
الكمية: ${qty} قطع
سعر التكلفة: ${formatCurrency(itemCost, currency)} للقطعة
إجمالي الصنف: ${formatCurrency(itemTotalCost, currency)}
${currentStock !== null ? `📦 المخزون الحالي: ${currentStock} قطع\n` : ''}\n`;
    });

    if (totalItemsCount > maxDisplayItems) {
      itemsText += `<i>... وباقي ${totalItemsCount - maxDisplayItems} أصناف مشتراة أخرى</i>\n\n`;
    }

    const totalCost = invoice.summary?.totalCost || invoice.summary?.totalAmount || 0;
    const totalQty = invoice.summary?.totalQuantity || items.reduce((acc, it) => acc + (it.quantity || 1), 0);
    const phoneRow = invoice.customerPhone ? `\n📞 ${escapeHtml(invoice.customerPhone)}` : '';
    const notesRow = invoice.notes ? `\n━━━━━━━━━━━━━━\n\n📝 <b>ملاحظات</b>\n${escapeHtml(invoice.notes)}\n` : '';

    const message = 
`📥 <b>فاتورة مشتريات #${invoiceNum}</b>

🏢 <b>${escapeHtml(companyName)}</b>
📅 ${invoiceDate}
👨‍💼 الموظف المستلم: ${escapeHtml(invoice.employeeName || 'غير محدد')}
🚚 المورد: ${escapeHtml(invoice.customerName || 'مورد بضاعة')}${phoneRow}

━━━━━━━━━━━━━━

📦 <b>الأصناف الجديدة</b>

${itemsText.trim()}

━━━━━━━━━━━━━━

💰 <b>ملخص المشتريات</b>

💵 إجمالي قيمة المشتريات: ${formatCurrency(totalCost, currency)}
📦 إجمالي الكمية المضافة: ${totalQty} قطع
📋 عدد الأصناف: ${totalItemsCount}
${notesRow}
━━━━━━━━━━━━━━

✅ تم استلام البضاعة وإضافتها إلى المخزون بنجاح.

💰 <b>إجمالي قيمة التوريد:</b> ${formatCurrency(totalCost, currency)}
📦 <b>تمت إضافة ${totalQty} قطع إلى المخزون.</b>

⚡ نظام رامز عطاطرة لإدارة المشتريات والمخزون`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال رسالة نصية عامة إلى تيليجرام
   */
  async sendRawMessage(botToken, chatId, text, parseMode = 'Markdown') {
    if (!botToken || !chatId) return { ok: false, error: 'بيانات تيليجرام غير مكتملة' };
    const cleanToken = botToken.trim();
    const cleanChatId = chatId.trim();
    const url = `https://api.telegram.org/bot${cleanToken}/sendMessage`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: cleanChatId,
          text: text,
          parse_mode: parseMode
        })
      });
      const result = await response.json();
      return { ok: result.ok, data: result };
    } catch (err) {
      console.error('Error in sendRawMessage:', err);
      return { ok: false, error: err.message };
    }
  },

  /**
   * إرسال ملف مستند (PDF أو غيره) إلى محادثة تيليجرام عبر sendDocument
   */
  async sendDocument(botToken, chatId, fileBuffer, fileName = 'report.pdf', caption = '', parseMode = 'HTML') {
    const cleanToken = String(botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const cleanChatId = String(chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!cleanToken || !cleanChatId) {
      return { ok: false, error: 'لم يتم ضبط إعدادات تيليجرام (Bot Token أو Chat ID)' };
    }
    if (!fileBuffer) {
      return { ok: false, error: 'لم يتم تمرير بيانات الملف للإرسال' };
    }

    const url = `https://api.telegram.org/bot${cleanToken}/sendDocument`;
    const isBlob = typeof Blob !== 'undefined' && fileBuffer instanceof Blob;
    const bufferSize = isBlob ? fileBuffer.size : (fileBuffer?.byteLength || fileBuffer?.length || 0);
    const lowerName = String(fileName || '').toLowerCase();
    const isPdf = lowerName.endsWith('.pdf');

    if (bufferSize === 0) {
      return { ok: false, error: 'الملف المراد إرساله فارغ (0 بايت)' };
    }
    if (isPdf && bufferSize < 500) {
      return { ok: false, error: `ملف الـ PDF صغير جداً أو فارغ (${bufferSize} بايت)` };
    }

    let mimeType = 'application/octet-stream';
    if (isPdf) mimeType = 'application/pdf';
    else if (lowerName.endsWith('.xlsx')) mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    else if (lowerName.endsWith('.xls')) mimeType = 'application/vnd.ms-excel';
    else if (lowerName.endsWith('.csv')) mimeType = 'text/csv;charset=utf-8';
    else if (lowerName.endsWith('.json')) mimeType = 'application/json';

    console.log(`[Telegram Bot] Sending document "${fileName}" (${bufferSize} bytes, ${mimeType}) to chat ${cleanChatId}`);

    try {
      // تيليجرام يفرض حداً أقصى لشرح المستند (caption) قدره 1024 حرفاً
      let safeCaption = String(caption || '').trim();
      if (safeCaption.length > 900) {
        safeCaption = safeCaption.substring(0, 850) + '...\n<i>📎 تم إرفاق التفاصيل الكاملة بالملف.</i>';
      }

      const blob = isBlob ? fileBuffer : new Blob([fileBuffer], { type: mimeType });

      const postOnce = async (tok, cid, capText, mode) => {
        const form = new FormData();
        form.append('chat_id', cid);
        if (capText) {
          form.append('caption', capText);
          if (mode) form.append('parse_mode', mode);
        }
        form.append('document', blob, fileName || 'document.pdf');
        const resp = await fetch(`https://api.telegram.org/bot${tok}/sendDocument`, {
          method: 'POST',
          body: form
        });
        return resp.json();
      };

      let result = await postOnce(cleanToken, cleanChatId, safeCaption, parseMode);

      // إذا رفض تيليجرام وسوم الـ HTML أو طول الشرح، نعيد المحاولة فوراً بنص نظيف مجرد
      if (!result.ok && result.description && (result.description.toLowerCase().includes('parse') || result.description.toLowerCase().includes('caption'))) {
        const plainCaption = safeCaption.replace(/<[^>]*>/g, '').substring(0, 800);
        result = await postOnce(cleanToken, cleanChatId, plainCaption, '');
      }

      // احتياط متغيرات البيئة إذا فشل التوكن المحفوظ
      const envToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
      const envChatId = String(process.env.TELEGRAM_CHAT_ID || cleanChatId).trim();
      if (!result.ok && envToken && envChatId && (envToken !== cleanToken || envChatId !== cleanChatId)) {
        result = await postOnce(envToken, envChatId, safeCaption, parseMode);
      }

      if (!result.ok) {
        console.error('Telegram sendDocument failed:', result.description);
        return { ok: false, error: result.description || 'فشل إرسال ملف المستند لتيليجرام' };
      }

      return { ok: true, data: result };
    } catch (err) {
      console.error('Error in sendDocument:', err);
      return { ok: false, error: err.message };
    }
  },

  /**
   * إرسال إشعار سند قبض مالي جديد بتنسيق واضح ومفهوم
   */
  /**
   * إرسال إشعار سند قبض مالي جديد بتنسيق معتمد
   */
  async sendReceiptNotification(receipt, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || '₪';

    if (!botToken || !chatId) {
      return { ok: false, error: 'لم يتم ضبط إعدادات تيليجرام' };
    }

    const companyName = settings.companyName || 'شركة أبو رامز';
    const receiptDate = formatDateTime(receipt.createdAt);
    const receiptNum = receipt.receiptNumber || receipt.id;
    const remBal = parseFloat(receipt.remainingBalance) || 0;
    const isSupplier = Boolean(receipt.isSupplier || receipt.accountType === 'supplier');

    let title = '';
    let partyLabel = '';
    let amountLabel = '';
    let remBalText = '';
    let footerSuccess = '';

    if (isSupplier) {
      title = `📤 <b>سند صرف لمورد #${receiptNum}</b>`;
      partyLabel = `🏢 <b>المورد:</b> ${escapeHtml(receipt.customerName)}`;
      amountLabel = `💵 <b>المبلغ المصروف:</b> 🔴 <b>${formatCurrency(receipt.amount, currency)}</b>`;
      if (remBal > 0) {
        remBalText = `⏳ <b>المتبقي له بذمتنا (دائن):</b> <b>${formatCurrency(remBal, currency)}</b>`;
      } else if (remBal < 0) {
        remBalText = `⏳ <b>المتبقي عليه لنا (مدين):</b> <b>${formatCurrency(Math.abs(remBal), currency)}</b>`;
      } else {
        remBalText = `⏳ <b>الرصيد المتبقي:</b> <b>0 ${currency} (تم تسديد كامل الحساب)</b>`;
      }
      footerSuccess = `✅ تم تسجيل عملية الصرف وتحديث رصيد المورد بنجاح.`;
    } else {
      title = `💰 <b>سند قبض من زبون #${receiptNum}</b>`;
      partyLabel = `👤 <b>الزبون:</b> ${escapeHtml(receipt.customerName)}`;
      amountLabel = `💵 <b>المبلغ المقبوض:</b> 🟢 <b>${formatCurrency(receipt.amount, currency)}</b>`;
      if (remBal > 0) {
        remBalText = `⏳ <b>المبلغ المتبقي عليه (دين):</b> <b>${formatCurrency(remBal, currency)}</b>`;
      } else if (remBal < 0) {
        remBalText = `⏳ <b>رصيد دائن للزبون:</b> <b>${formatCurrency(Math.abs(remBal), currency)}</b>`;
      } else {
        remBalText = `⏳ <b>المبلغ المتبقي:</b> <b>0 ${currency} (تم السداد بالكامل)</b>`;
      }
      footerSuccess = `✅ تم تسجيل عملية القبض بنجاح.`;
    }

    const message = 
`${title}

🏢 <b>${escapeHtml(companyName)}</b>

${partyLabel}
${amountLabel}

${remBalText}
📅 <b>تاريخ المعاملة:</b> ${receiptDate}

━━━━━━━━━━━━━━

${footerSuccess}

📎 مرفق السند المالي الرسمي بصيغة PDF.

⚡ نظام رامز عطاطرة للإدارة المالية`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال تذكير استحقاق دفعة لزبون متبقي عليه دين
   */
  async sendCustomerReminderNotification({ customer, debt, lastReceipt, daysSinceLastReceipt, settings }) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || '₪';

    if (!botToken || !chatId) {
      return { ok: false, error: 'لم يتم ضبط إعدادات تيليجرام' };
    }

    const companyName = settings.companyName || 'شركة أبو رامز';
    const debtAmount = parseFloat(debt) || 0;

    let lastPaymentDesc = 'لم يتم تسجيل أي دفعة سابقة في النظام.';
    if (lastReceipt) {
      const recDate = formatDateTime(lastReceipt.createdAt);
      lastPaymentDesc = `بتاريخ ${recDate} بمبلغ ${formatCurrency(lastReceipt.amount, currency)} (منذ ${daysSinceLastReceipt} يوماً).`;
    }

    const noteDesc = customer.notes
      ? escapeHtml(customer.notes)
      : `يوجد دين مسجل على الزبون بقيمة ${formatCurrency(debtAmount, currency)}.`;

    const statusDesc = (daysSinceLastReceipt > 30 || !lastReceipt)
      ? 'مبلغ مستحق — يحتاج متابعة للتحصيل'
      : 'دفعة مستحقة المتابعة';

    const message = 
`⏰ <b>تنبيه: حساب عميل يحتاج متابعة</b>

🏢 <b>${escapeHtml(companyName)}</b>

👤 <b>الزبون:</b> ${escapeHtml(customer.name)}
🔢 <b>رقم الحساب:</b> #${escapeHtml(customer.systemNumber || '--')}

━━━━━━━━━━━━━━

🔴 <b>المبلغ المستحق:</b> <b>${formatCurrency(debtAmount, currency)}</b>

📅 <b>آخر دفعة:</b>
${lastPaymentDesc}

⚠️ <b>حالة الحساب:</b>
${statusDesc}

📝 <b>ملاحظة:</b>
${noteDesc}

━━━━━━━━━━━━━━

📞 <b>الإجراء المطلوب:</b>
يرجى التواصل مع الزبون لمتابعة تحصيل المبلغ، أو إرسال كشف حسابه لمعرفة تفاصيل المديونية.

⚡ نظام رامز عطاطرة لإدارة حسابات العملاء والتحصيل`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال إشعار تحديث كميات الجرد والمخزون بتنسيق HTML واضح
   */
  async sendInventoryUpdateNotification(result, editorName, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    if (!botToken || !chatId) return { ok: false, error: 'إعدادات تيليجرام غير مضبوطة' };

    const companyName = settings.companyName || 'رامز عطاطرة';
    let detailsText = '';
    (result.modifiedDetails || []).slice(0, 30).forEach((item, idx) => {
      const diffSign = item.diff > 0 ? `+${item.diff}` : `${item.diff}`;
      detailsText += 
`▫️ <b>${idx + 1}. ${escapeHtml(item.name)}</b> ${item.code ? `[كود: <code>${escapeHtml(item.code)}</code>]` : ''}
   الكمية: كانت (<b>${item.oldStock}</b>) ⬅️ أصبحت (<b>${item.newStock}</b>) [الفرق: <b>${diffSign}</b>]
`;
    });

    if ((result.modifiedDetails || []).length > 30) {
      detailsText += `\n<i>... وباقي ${result.modifiedDetails.length - 30} صنفاً آخر تم تعديله موثق في ملف الـ PDF المرفق.</i>\n`;
    }

    const message = 
`📦 <b>محضر تحديث كميات الجرد والمخزون</b>
🏢 <b>${escapeHtml(companyName)}</b>
━━━━━━━━━━━━━━━━━━
👨‍💼 <b>القائم بعملية الجرد:</b> <b>${escapeHtml(editorName || 'غير محدد')}</b>
🔢 <b>عدد الأصناف المعدلة:</b> <b>${result.changedCount || 0} صنف</b>
🕐 <b>تاريخ ووقت الجرد:</b> ${formatDateTime(new Date())}
━━━━━━━━━━━━━━━━━━
📝 <b>قائمة الأصناف التي تم تعديل كمياتها:</b>
${detailsText}
━━━━━━━━━━━━━━━━━━
<i>📎 مرفق كشف الجرد الرسمي بصيغة PDF لتوثيق المحضر والاحتفاظ به.</i>`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال تقرير مالي رسمي للأرباح والمبيعات بتنسيق عالي الوضوح
   */
  async sendFinancialReportNotification(reportData, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || '₪';
    if (!botToken || !chatId) return { ok: false, error: 'إعدادات تيليجرام غير مضبوطة' };

    const companyName = settings.companyName || 'شركة أبو رامز';
    let periodTitle = reportData.periodTitle || 'أكتوبر 2026';
    periodTitle = periodTitle.replace(/^شهر\s*/, '').replace(/\s*\(.*\)$/, '').trim();

    const reportDate = formatDateTime(new Date());
    const totalSales = parseFloat(reportData.totalSales) || 0;
    const totalCost = parseFloat(reportData.totalCost) || 0;
    const totalProfit = parseFloat(reportData.totalProfit) || 0;
    const profitMargin = reportData.profitMargin || (totalSales > 0 ? ((totalProfit / totalSales) * 100).toFixed(1) : 0);
    const invoiceCount = reportData.invoiceCount || 0;
    const cashSales = reportData.cashSales !== undefined ? parseFloat(reportData.cashSales) : 0;
    const installmentSales = reportData.installmentSales !== undefined ? parseFloat(reportData.installmentSales) : 0;

    const message = 
`📊 <b>التقرير المالي — ${escapeHtml(periodTitle)}</b>

🏢 <b>${escapeHtml(companyName)}</b>
📅 صادر بتاريخ: ${reportDate}
🧾 عدد الفواتير: ${invoiceCount} فاتورة

━━━━━━━━━━━━━━

💰 <b>النتيجة المالية</b>

💵 إجمالي المبيعات: ${formatCurrency(totalSales, currency)}
📦 تكلفة البضاعة: ${formatCurrency(totalCost, currency)}
━━━━━━━━━━━━━━
🟢 صافي الربح: ${formatCurrency(totalProfit, currency)}
📊 هامش الربح: ${profitMargin}%

━━━━━━━━━━━━━━

💳 <b>حسب طريقة الدفع</b>

💵 مبيعات نقدية: ${formatCurrency(cashSales, currency)}
⏳ مبيعات بالأقساط: ${formatCurrency(installmentSales, currency)}

━━━━━━━━━━━━━━

📌 <b>الخلاصة</b>

تم تحقيق مبيعات بقيمة ${formatCurrency(totalSales, currency)} خلال الفترة،
وبعد خصم تكلفة البضاعة البالغة ${formatCurrency(totalCost, currency)}، بلغ صافي الربح ${formatCurrency(totalProfit, currency)}.

📎 مرفق التقرير المالي الكامل بصيغة PDF.

⚡ نظام رامز عطاطرة للإدارة المالية والأرباح`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال تقرير حالة المخزون الشامل بتنسيق فائق الوضوح
   */
  async sendStockReportNotification(stockData, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || 'شيكل';
    if (!botToken || !chatId) return { ok: false, error: 'إعدادات تيليجرام غير مضبوطة' };

    const companyName = settings.companyName || 'رامز عطاطرة';
    const scope = stockData.scope || 'كامل المخزون';
    const totalItems = stockData.totalItems || 0;
    const totalUnits = stockData.totalUnits || 0;
    const totalCapital = parseFloat(stockData.totalCapital) || 0;
    const outOfStockCount = stockData.outOfStockCount || 0;
    const lowStockCount = stockData.lowStockCount || 0;

    const message = 
`📋 <b>تقرير جرد المخزون ورأس المال المستثمر</b>
🏢 <b>${escapeHtml(companyName)}</b>
━━━━━━━━━━━━━━━━━━
🏷️ <b>نطاق الجرد:</b> <b>${escapeHtml(scope)}</b>
📅 <b>تاريخ ووقت الجرد:</b> ${formatDateTime(new Date())}
━━━━━━━━━━━━━━━━━━
📊 <b>مؤشرات المخزون العامة:</b>
🔢 <b>إجمالي عدد الأصناف:</b> <b>${totalItems} صنف</b>
📦 <b>إجمالي القطع المتوفرة:</b> <b>${totalUnits.toLocaleString('en-US')} قطعة</b>
💰 <b>إجمالي رأس المال المستثمر:</b> <b>${formatCurrency(totalCapital, currency)}</b>
━━━━━━━━━━━━━━━━━━
⚠️ <b>حالة النواقص والكميات الحرجة:</b>
🔴 أصناف نفدت بالكامل (0): <b>${outOfStockCount} صنف</b>
🟠 أصناف كميتها منخفضة (≤3): <b>${lowStockCount} صنف</b>
━━━━━━━━━━━━━━━━━━
<i>📎 تجدون أعلاه ملف الـ PDF الكامل لجرد المخزون جاهزاً للطباعة والتدقيق.</i>`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال التقرير الشامل لديون وأرصدة الزبائن إلى تيليجرام
   */
  async sendCustomerDebtsReportNotification(data, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || 'شيكل';
    if (!botToken || !chatId) return { ok: false, error: 'إعدادات تيليجرام غير مضبوطة' };

    const companyName = settings.companyName || 'رامز عطاطرة';
    const totalDebit = parseFloat(data.totalDebit) || 0;
    const totalCredit = parseFloat(data.totalCredit) || 0;
    const netBalance = parseFloat(data.netBalance) || (totalDebit - totalCredit);
    const countDebtors = data.countDebtors || 0;
    const countCreditors = data.countCreditors || 0;
    const countSettled = data.countSettled || 0;
    const totalCount = data.totalCount || 0;

    let netBadge = '';
    if (netBalance > 0) {
      netBadge = `🟢 <b>صافي مطلوب لصالح المعرض:</b> <b>+${formatCurrency(netBalance, currency)}</b>`;
    } else if (netBalance < 0) {
      netBadge = `🔵 <b>صافي التزام على المعرض لصالح الزبائن:</b> <b>${formatCurrency(Math.abs(netBalance), currency)}</b>`;
    } else {
      netBadge = `⚖️ <b>الرصيد الصافي متوازن:</b> <b>0 ${currency}</b>`;
    }

    const message = 
`👥 <b>التقرير الشامل لأرصدة وديون الزبائن</b>
🏢 <b>${escapeHtml(companyName)}</b>
━━━━━━━━━━━━━━━━━━
📅 <b>تاريخ ووقت التقرير:</b> ${formatDateTime(new Date())}
👥 <b>إجمالي عدد الزبائن:</b> <b>${totalCount} زبون</b>
━━━━━━━━━━━━━━━━━━
💰 <b>الملخص المالي العام للأرصدة:</b>
🔴 <b>إجمالي الديون التي عليهم (مدين / مطلوب منهم):</b> <b>${formatCurrency(totalDebit, currency)}</b> (${countDebtors} زبون)
🔵 <b>إجمالي الديون التي لهم (دائن / رصيد لصالحه):</b> <b>${formatCurrency(totalCredit, currency)}</b> (${countCreditors} زبون)
🟢 <b>زبائن حسابهم مسدد بالكامل (خالص):</b> <b>${countSettled} زبون</b>
━━━━━━━━━━━━━━━━━━
${netBadge}
━━━━━━━━━━━━━━━━━━
<i>📎 مرفق أعلاه ملف الـ PDF الرسمي الكامل لجدول ديون وأرصدة كافة الزبائن.</i>`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إرسال كشف حساب تفصيلي لزبون إلى تيليجرام
   */
  async sendCustomerStatementNotification(customer, statementData, settings) {
    const botToken = settings?.telegramBotToken?.trim();
    const chatId = settings?.telegramChatId?.trim();
    const currency = settings?.currency || 'شيكل';
    if (!botToken || !chatId) return { ok: false, error: 'إعدادات تيليجرام غير مضبوطة' };

    const companyName = settings.companyName || 'رامز عطاطرة';
    const balance = parseFloat(customer.balance) || 0;
    const isSupp = Boolean(customer.isSupplier || customer.accountType === 'supplier');

    let balDesc = '';
    if (isSupp) {
      if (balance > 0) {
        balDesc = `🔵 <b>المتبقي له بذمتنا (دائن):</b> <b>${formatCurrency(balance, currency)}</b>`;
      } else if (balance < 0) {
        balDesc = `🔴 <b>المتبقي عليه لنا (مدين):</b> <b>${formatCurrency(Math.abs(balance), currency)}</b>`;
      } else {
        balDesc = `🟢 <b>الحساب مسدد بالكامل (خالص):</b> <b>0 ${currency}</b>`;
      }
    } else {
      if (balance > 0) {
        balDesc = `🔴 <b>دين مستحق بذمته (عليه):</b> <b>${formatCurrency(balance, currency)}</b>`;
      } else if (balance < 0) {
        balDesc = `🔵 <b>رصيد دائن لصالحه (له):</b> <b>${formatCurrency(Math.abs(balance), currency)}</b>`;
      } else {
        balDesc = `🟢 <b>الحساب مسدد بالكامل (خالص):</b> <b>0 ${currency}</b>`;
      }
    }

    let diffText = '';
    if (customer.lastBalanceDiffDate || customer.lastBalanceChangeDate) {
      diffText = `\n📅 <b>تاريخ آخر فرق رصيد من الشامل:</b> ${formatDateTime(customer.lastBalanceDiffDate || customer.lastBalanceChangeDate)}`;
      if (customer.balanceDifference) {
        diffText += ` (${customer.balanceDifference > 0 ? '+' : ''}${formatCurrency(customer.balanceDifference, currency)})`;
      }
    }

    const title = isSupp ? `📑 <b>كشف حساب تفصيلي معتمد لمورد</b>` : `📑 <b>كشف حساب تفصيلي معتمد لزبون</b>`;
    const partyLabel = isSupp ? `🏢 <b>اسم المورد:</b>` : `👤 <b>اسم الزبون:</b>`;

    const message = 
`${title}
🏢 <b>${escapeHtml(companyName)}</b>
━━━━━━━━━━━━━━━━━━
${partyLabel} <b>${escapeHtml(customer.name)}</b>
🔢 <b>رقم الحساب بالنظام:</b> #${escapeHtml(customer.systemNumber || '--')}
${customer.phone ? `📞 <b>رقم الهاتف:</b> ${escapeHtml(customer.phone)}\n` : ''}📅 <b>تاريخ إصدار الكشف:</b> ${formatDateTime(new Date())}
━━━━━━━━━━━━━━━━━━
💰 <b>الرصيد المالي الحالي:</b>
${balDesc}${diffText}
━━━━━━━━━━━━━━━━━━
📊 <b>ملخص العمليات المسجلة:</b>
🧾 عدد الفواتير: <b>${statementData.invoicesCount || 0} فاتورة</b>
💰 عدد السندات المالية: <b>${statementData.receiptsCount || 0} سند</b>
💵 إجمالي المسددات بالسندات: <b>${formatCurrency(statementData.totalPaid || 0, currency)}</b>
━━━━━━━━━━━━━━━━━━
<i>📎 مرفق كشف الحساب الرسمي المعتمد بصيغة PDF يحتوي على جميع الحركات والتواريخ بالتفصيل.</i>`;

    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * sendSystemAlert — إرسال تنبيه نظام حرج إلى Telegram
   * الأنواع: supabase_down | supabase_recovered | server_crash | save_failed | startup
   */
  async sendSystemAlert(type, details) {
    details = details || {};
    var botToken = '';
    var chatId = '';
    var companyName = 'معرض أبو رامز';
    try {
      if (dataStore) {
        var settings = await dataStore.getSettings();
        botToken    = ((settings && settings.telegramBotToken) ? settings.telegramBotToken : '').trim();
        chatId      = ((settings && settings.telegramChatId)   ? settings.telegramChatId   : '').trim();
        companyName = (settings && settings.companyName) ? settings.companyName : companyName;
      }
    } catch (e) {
      console.warn('[systemAlert] فشل قراءة إعدادات التيليجرام من dataStore:', e.message);
    }
    // دعم متغيرات البيئة كبديل احتياطي (مفيد عند انقطاع قاعدة البيانات بالكامل)
    if (!botToken && process.env.TELEGRAM_BOT_TOKEN) botToken = process.env.TELEGRAM_BOT_TOKEN.trim();
    if (!chatId && process.env.TELEGRAM_CHAT_ID) chatId = process.env.TELEGRAM_CHAT_ID.trim();
    if (!botToken || !chatId) {
      console.warn('[systemAlert] لا توجد بيانات تيليجرام — تم تخطي الإشعار');
      return { ok: false, error: 'لا توجد بيانات تيليجرام' };
    }
    var now = formatDateTime(new Date());
    var esc = function(t) { return escapeHtml(String(t || '')); };
    var sep = '━━━━━━━━━━━━━━━━━━';
    var message = '';

    if (type === 'supabase_down') {
      message = [
        '🔴 <b>تنبيه حرج — انقطاع قاعدة البيانات</b>',
        '🏪 <b>' + esc(companyName) + '</b>',
        sep,
        '⏰ <b>الوقت:</b> ' + now,
        '⚠️ <b>الحالة:</b> النظام انتقل إلى وضع القراءة فقط',
        '🚫 <b>العمليات المتوقفة:</b> الحفظ والتعديل والحذف',
        '📋 <b>السبب:</b> <code>' + esc(details.error || 'تعذّر الاتصال بـ Supabase') + '</code>',
        sep,
        '<i>⚡ سيعود النظام تلقائياً عند استعادة الاتصال.</i>'
      ].join('\n');
    } else if (type === 'supabase_recovered') {
      message = [
        '✅ <b>استعادة الاتصال — النظام عاد بشكل كامل</b>',
        '🏪 <b>' + esc(companyName) + '</b>',
        sep,
        '⏰ <b>الوقت:</b> ' + now,
        '🟢 <b>الحالة:</b> وضع القراءة والكتابة (Read-Write)',
        '💾 <b>الحفظ الدائم:</b> يعمل بشكل طبيعي',
        sep,
        '<i>✔️ يمكن استئناف جميع العمليات.</i>'
      ].join('\n');
    } else if (type === 'server_crash') {
      message = [
        '💥 <b>خطأ حرج في الخادم</b>',
        '🏪 <b>' + esc(companyName) + '</b>',
        sep,
        '⏰ <b>الوقت:</b> ' + now,
        '🔥 <b>نوع الخطأ:</b> <code>' + esc(details.errorType || 'UncaughtException') + '</code>',
        '📋 <b>الرسالة:</b> <code>' + esc((details.error || '').slice(0, 300)) + '</code>',
        sep,
        '<i>⚙️ Render يعيد تشغيل الخادم تلقائياً.</i>'
      ].join('\n');
    } else if (type === 'save_failed') {
      message = [
        '⚠️ <b>فشل حفظ بيانات في قاعدة البيانات</b>',
        '🏪 <b>' + esc(companyName) + '</b>',
        sep,
        '⏰ <b>الوقت:</b> ' + now,
        '🗂️ <b>الجدول:</b> <code>' + esc(details.table || '—') + '</code>',
        '⚙️ <b>العملية:</b> <code>' + esc(details.operation || '—') + '</code>',
        '📋 <b>الخطأ:</b> <code>' + esc((details.error || '').slice(0, 300)) + '</code>',
        sep,
        '<i>🔍 راجع سجلات الخادم للتفاصيل.</i>'
      ].join('\n');
    } else if (type === 'startup') {
      // إرسال إشعارات الفشل فقط — تخطي إشعار النجاح عند بدء التشغيل الطبيعي
      if (details.mode === 'read-write' && !details.error) {
        return { ok: true, skipped: true, reason: 'تم تخطي إشعار النجاح — إرسال إشعارات الفشل فقط' };
      }
      var modeEmoji = details.mode === 'read-write' ? '🟢' : '🔴';
      var modeText  = details.mode === 'read-write' ? 'قراءة وكتابة (Read-Write)' : 'قراءة فقط (Read-Only)';
      var statusLine = details.error
        ? '⚠️ <b>ملاحظة:</b> <code>' + esc(details.error) + '</code>'
        : '✔️ <b>Supabase:</b> متصل وجاهز';
      message = [
        '🚀 <b>بدء تشغيل النظام</b>',
        '🏪 <b>' + esc(companyName) + '</b>',
        sep,
        '⏰ <b>الوقت:</b> ' + now,
        modeEmoji + ' <b>وضع التشغيل:</b> ' + modeText,
        statusLine,
        sep,
        '<i>🌐 https://' + (process.env.STORE_DOMAIN || 'aboramez.ramez.pro') + '</i>'
      ].join('\n');
    } else {
      message = [
        'ℹ️ <b>تنبيه نظام</b>',
        '🏪 <b>' + esc(companyName) + '</b>',
        '⏰ ' + now,
        '📋 <code>' + esc(details.message || type) + '</code>'
      ].join('\n');
    }
    return this.sendHtmlWithFallback(botToken, chatId, message);
  },

  /**
   * إشعار فوري لطلب شراء إلكتروني جديد قادم من متجر الزبائن العام
   */
  async sendStoreOrderNotification(order, settings) {
    const botToken = settings?.telegramBotToken;
    const chatId = settings?.telegramChatId;
    if (!botToken || !chatId) {
      return { ok: false, error: 'إعدادات تيليجرام غير مكتملة' };
    }

    const companyName = settings?.companyName || 'شركة رامز عطاطرة';
    const currency = settings?.currency || 'شيكل';
    const dateFormatted = formatDateTime(order.createdAt);
    
    const cust = order.customer || {};
    const custName = escapeHtml(cust.name || 'زبون المتجر');
    const custPhone = escapeHtml(cust.phone || 'غير مسجل');
    const custAddress = escapeHtml(cust.address || 'غير محدد');
    const custNotes = cust.notes ? escapeHtml(cust.notes) : null;

    const itemsLines = (order.items || []).map((it, idx) => {
      const numEmoji = getNumberEmoji(idx + 1);
      const name = escapeHtml(it.name);
      const code = it.code ? ' [' + escapeHtml(it.code) + ']' : '';
      const brand = it.brand ? ' (' + escapeHtml(it.brand) + ')' : '';
      const qty = it.qty || 1;
      const price = it.price ? it.price.toLocaleString('en-US') : '0';
      const total = it.total ? it.total.toLocaleString('en-US') : '0';
      return numEmoji + ' <b>' + name + '</b>' + code + brand + '\n   الكمية: (<b>' + qty + '</b>) × ' + price + ' = <b>' + total + ' ' + currency + '</b>';
    });

    const totalStr = (order.totalAmount || 0).toLocaleString('en-US');

    const cleanPhone = (cust.phone || '').replace(/[^\d+]/g, '');
    const waPhone = cleanPhone.startsWith('0') ? '970' + cleanPhone.slice(1) : cleanPhone;
    const phoneContactLine = cleanPhone 
      ? '• <b>رقم الهاتف:</b> <code>' + custPhone + '</code> (<a href="tel:' + cleanPhone + '">اتصال</a> | <a href="https://wa.me/' + waPhone + '">واتساب</a>)'
      : '• <b>رقم الهاتف:</b> <code>' + custPhone + '</code>';

    const subtotalVal = (order.subtotal !== undefined ? order.subtotal : (order.totalAmount || 0) - (order.deliveryFee || 0));
    const deliveryFeeVal = Math.max(0, Math.round(parseFloat(order.deliveryFee) || 0));
    const zoneLabel = order.deliveryZoneName || cust.deliveryZoneName || '';
    const cityLabel = order.deliveryCity || cust.deliveryCity || '';
    const lines = [
      '🛍️ <b>طلب شراء جديد من متجر الزبائن الإلكتروني!</b>',
      '🏢 <b>' + escapeHtml(companyName) + '</b>',
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      '🔢 <b>رقم الطلب:</b> <code>#' + escapeHtml(order.id) + '</code>',
      '🕒 <b>تاريخ الطلب:</b> ' + dateFormatted,
      '',
      '👤 <b>بيانات المشتري والتوصيل:</b>',
      '• <b>الاسم الكريم:</b> <b>' + custName + '</b>',
      phoneContactLine,
      zoneLabel ? '• <b>منطقة التوصيل:</b> <b>' + escapeHtml(zoneLabel) + (cityLabel ? ' — ' + escapeHtml(cityLabel) : '') + '</b>' : null,
      '• <b>عنوان التوصيل:</b> <b>' + custAddress + '</b>',
      custNotes ? '• 📝 <b>ملاحظات الزبون:</b> <i>' + custNotes + '</i>' : null,
      '',
      '📦 <b>الأصناف المطلوبة (' + (order.items || []).length + ' صنف):</b>',
      itemsLines.join('\n\n'),
      '',
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      (deliveryFeeVal > 0 || zoneLabel) ? '🧾 <b>مجموع الأجهزة:</b> ' + subtotalVal.toLocaleString('en-US') + ' ' + currency : null,
      (deliveryFeeVal > 0 || zoneLabel) ? '🚚 <b>رسوم التوصيل' + (zoneLabel ? ' (' + escapeHtml(zoneLabel) + ')' : '') + ':</b> ' + (deliveryFeeVal > 0 ? deliveryFeeVal.toLocaleString('en-US') + ' ' + currency : 'مجاني') : null,
      '💰 <b>المجموع الإجمالي للطلب:</b> <b>' + totalStr + ' ' + currency + '</b>',
      '🚚 <b>طريقة الدفع:</b> الدفع عند الاستلام مع المعاينة والفحص',
      '⏳ <b>حالة الطلب في النظام:</b> <b>قيد المراجعة والاعتماد</b>',
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      '<i>ℹ️ يمكنك اعتماد هذا الطلب وخصم كمياته من المخزون تلقائياً من لوحة التحكم: /admin</i>'
    ].filter(l => l !== null);

    const htmlMessage = lines.join('\n');
    return this.sendHtmlWithFallback(botToken, chatId, htmlMessage);
  },

  /**
   * إشعار فوري لطلب "نبّهني عند التوفر" لمنتج منتهي من المخزون
   */
  async sendRestockAlertNotification(alert, settings) {
    const botToken = settings?.telegramBotToken;
    const chatId = settings?.telegramChatId;
    if (!botToken || !chatId) {
      return { ok: false, error: 'إعدادات تيليجرام غير مكتملة' };
    }

    const companyName = settings?.companyName || 'شركة أبو رامز';
    const custName = escapeHtml(alert.name || 'زبون المتجر');
    const custPhone = escapeHtml(alert.phone || 'غير مسجل');
    const prodName = escapeHtml(alert.productName || 'منتج غير محدد');
    const prodCode = alert.productCode ? ' [' + escapeHtml(alert.productCode) + ']' : '';
    const notes = alert.notes ? escapeHtml(alert.notes) : null;
    const cleanPhone = (alert.phone || '').replace(/[^\d+]/g, '');
    const waPhone = cleanPhone.startsWith('0') ? '970' + cleanPhone.slice(1) : cleanPhone;
    const readyWaMsg = encodeURIComponent(
      `مرحباً ${alert.name || ''}، نبشّرك بأن الجهاز "${alert.productName || ''}" أصبح متوفراً الآن في معرض ${companyName}! يسعدنا تواصلك لتأكيد الحجز والتوصيل.`
    );
    const phoneLine = cleanPhone
      ? '• <b>رقم الهاتف / واتساب:</b> <code>' + custPhone + '</code> (<a href="tel:' + cleanPhone + '">اتصال</a> | <a href="https://wa.me/' + waPhone + '?text=' + readyWaMsg + '">إرسال تنبيه واتساب</a>)'
      : '• <b>رقم الهاتف / واتساب:</b> <code>' + custPhone + '</code>';

    const lines = [
      '🔔 <b>طلب تنبيه عند التوفر (Restock Alert)</b>',
      '🏢 <b>' + escapeHtml(companyName) + '</b>',
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      '📦 <b>المنتج المطلوب:</b> <b>' + prodName + '</b>' + prodCode,
      '👤 <b>الزبون:</b> ' + custName,
      phoneLine,
      notes ? '📝 <b>ملاحظات:</b> <i>' + notes + '</i>' : null,
      '🕒 <b>الوقت:</b> ' + formatDateTime(alert.createdAt),
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      '<i>💡 عند توفر الجهاز، اضغط على رابط «إرسال تنبيه واتساب» أعلاه لإبلاغ الزبون فوراً.</i>'
    ].filter(Boolean);

    return this.sendHtmlWithFallback(botToken, chatId, lines.join('\n'));
  },

  /**
   * تقرير يومي مختصر للإدارة عبر تيليجرام
   */
  async sendDailySummaryReport(summary, settings) {
    const botToken = settings?.telegramBotToken;
    const chatId = settings?.telegramChatId;
    if (!botToken || !chatId) {
      return { ok: false, error: 'إعدادات تيليجرام غير مكتملة' };
    }
    const companyName = settings?.companyName || 'شركة أبو رامز';
    const currency = settings?.currency || 'شيكل';
    const lines = [
      '📊 <b>الملخص اليومي للإدارة</b>',
      '🏢 <b>' + escapeHtml(companyName) + '</b>',
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      '📅 <b>التاريخ:</b> ' + escapeHtml(summary.dateLabel || ''),
      '🧾 <b>فواتير اليوم:</b> ' + (summary.invoicesCount || 0) + ' فاتورة',
      '💵 <b>إجمالي مبيعات اليوم:</b> ' + escapeHtml(String(Math.round(summary.salesTotal || 0))) + ' ' + escapeHtml(currency),
      '💰 <b>تحصيلات/سندات اليوم:</b> ' + escapeHtml(String(Math.round(summary.receiptsTotal || 0))) + ' ' + escapeHtml(currency) + ' (' + (summary.receiptsCount || 0) + ' سند)',
      '🛍️ <b>طلبات المتجر المعلقة:</b> ' + (summary.pendingOrdersCount || 0) + ' طلب',
      '⚠️ <b>أصناف نافدة / منخفضة:</b> ' + (summary.lowStockCount || 0) + ' صنف',
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      '🕒 ' + formatDateTime(Date.now())
    ];
    return this.sendHtmlWithFallback(botToken, chatId, lines.join('\n'));
  },

  /**
   * تنبيه الشيكات المستحقة خلال 7 أيام أو المتأخرة
   */
  async sendChecksDueReport(checks, settings) {
    const botToken = settings?.telegramBotToken;
    const chatId = settings?.telegramChatId;
    if (!botToken || !chatId) {
      return { ok: false, error: 'إعدادات تيليجرام غير مكتملة' };
    }
    const companyName = settings?.companyName || 'شركة أبو رامز';
    const currency = settings?.currency || 'شيكل';
    const list = Array.isArray(checks) ? checks : [];
    const header = [
      '🧾 <b>تقرير استحقاق الشيكات (خلال 7 أيام)</b>',
      '🏢 <b>' + escapeHtml(companyName) + '</b>',
      '━━━━━━━━━━━━━━━━━━━━━━━━━'
    ];
    if (!list.length) {
      header.push('✅ لا توجد شيكات مستحقة أو متأخرة خلال الأيام السبعة القادمة.');
      return this.sendHtmlWithFallback(botToken, chatId, header.join('\n'));
    }
    let total = 0;
    const rows = list.slice(0, 25).map((ch, idx) => {
      const amt = Number(ch.amount) || 0;
      total += amt;
      const due = escapeHtml(ch.dueDate || 'غير محدد');
      const bank = escapeHtml(ch.bankName || 'بنك غير محدد');
      const num = escapeHtml(ch.checkNumber || '--');
      const cust = escapeHtml(ch.customerName || 'زبون');
      const tag = ch.isOverdue ? '🔴 متأخر' : '🟡 مستحق';
      return `${idx + 1}. ${tag} | <b>${Math.round(amt)} ${escapeHtml(currency)}</b> — ${cust} (${bank} #${num}) — ${due}`;
    });
    const footer = [
      '━━━━━━━━━━━━━━━━━━━━━━━━━',
      `📌 <b>الإجمالي (${list.length} شيك):</b> ${Math.round(total)} ${escapeHtml(currency)}`,
      list.length > 25 ? `<i>... و${list.length - 25} شيك إضافي في لوحة التحكم</i>` : null,
      '🕒 ' + formatDateTime(Date.now())
    ].filter(Boolean);
    return this.sendHtmlWithFallback(botToken, chatId, [...header, ...rows, ...footer].join('\n'));
  },

};

module.exports = telegramService;
