// =============================================================
// حاسبة التقسيط الموحدة للواجهة الأمامية (مُستخرجة من app.js)
// 10% لكل سنة (بحد أقصى عام واحد) للأصناف > 700 شيكل على كامل المبلغ
// مقرّبة لأقرب 50 شيكل وبحد أدنى 100 شيكل
// =============================================================
function getCartInstallmentCalc(items = null) {
  const list = Array.isArray(items)
    ? items
    : (typeof state !== 'undefined' && Array.isArray(state.cart) ? state.cart : []);
  let baseTotal = 0;
  let eligibleAmount = 0;
  for (const item of list) {
    const unitPrice = Math.max(0, parseFloat(item?.sellPrice) || 0);
    const qty = Math.max(1, parseInt(item?.quantity, 10) || 1);
    const lineTotal = unitPrice * qty;
    baseTotal += lineTotal;
    if (unitPrice > 700) eligibleAmount += lineTotal;
  }
  const eligible = eligibleAmount > 0;
  const markup = eligible ? Math.max(100, Math.round((eligibleAmount * 0.10) / 50) * 50) : 0;
  return { eligible, baseTotal, eligibleAmount, markup, totalWithMarkup: baseTotal + markup };
}

window.getCartInstallmentCalc = getCartInstallmentCalc;
