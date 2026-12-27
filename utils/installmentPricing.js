/**
 * حساب إضافة التقسيط الموحّد (Backend + Frontend UMD-style)
 * القواعد:
 * - يُطبّق فقط على الأصناف التي يتجاوز سعرها 700 شيكل (>)
 * - نسبة 10% لكل سنة تقسيط وبحد أقصى عام واحد (12 شهراً / 365 يوماً)
 * - تُحسب النسبة على كامل المبلغ المؤهل وليس المبلغ المتبقي بعد الدفعة الأولى
 * - يُقرّب مبلغ الإضافة لأقرب مضاعف 50 شيكل وبحد أدنى 100 شيكل (100، 150، 200، ...)
 */
const INSTALLMENT_MIN_PRICE = 700;
const INSTALLMENT_ANNUAL_RATE = 0.10;
const INSTALLMENT_MAX_MONTHS = 12;
const INSTALLMENT_MAX_DAYS = 365;
const INSTALLMENT_MIN_MARKUP = 100;
const INSTALLMENT_ROUND_STEP = 50;

function roundInstallmentMarkup(rawAmount) {
  const num = Number(rawAmount);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const rounded = Math.round(num / INSTALLMENT_ROUND_STEP) * INSTALLMENT_ROUND_STEP;
  return Math.max(INSTALLMENT_MIN_MARKUP, rounded);
}

function normalizeInstallmentDuration(durationNumber, durationType) {
  const n = Math.max(1, parseInt(durationNumber, 10) || 12);
  const type = durationType === 'days' ? 'days' : 'months';
  if (type === 'days') {
    const clampedDays = Math.min(INSTALLMENT_MAX_DAYS, n);
    return {
      value: clampedDays,
      type: 'days',
      monthsEquivalent: Math.min(INSTALLMENT_MAX_MONTHS, Math.max(1, Math.ceil(clampedDays / 30))),
      years: 1,
      exceededMax: n > INSTALLMENT_MAX_DAYS
    };
  }
  const clampedMonths = Math.min(INSTALLMENT_MAX_MONTHS, n);
  return {
    value: clampedMonths,
    type: 'months',
    monthsEquivalent: clampedMonths,
    years: 1,
    exceededMax: n > INSTALLMENT_MAX_MONTHS
  };
}

function calculateInstallmentFromAmount(fullAmount, durationNumber = 12, durationType = 'months') {
  const amount = Math.max(0, Number(fullAmount) || 0);
  const dur = normalizeInstallmentDuration(durationNumber, durationType);
  const eligible = amount > INSTALLMENT_MIN_PRICE;
  const rawMarkup = eligible ? amount * INSTALLMENT_ANNUAL_RATE * dur.years : 0;
  const markup = eligible ? roundInstallmentMarkup(rawMarkup) : 0;

  return {
    eligible,
    minPriceThreshold: INSTALLMENT_MIN_PRICE,
    rate: INSTALLMENT_ANNUAL_RATE,
    years: dur.years,
    monthsEquivalent: dur.monthsEquivalent,
    durationValue: dur.value,
    durationType: dur.type,
    exceededMaxDuration: dur.exceededMax,
    baseAmount: amount,
    eligibleAmount: eligible ? amount : 0,
    rawMarkup: Math.round(rawMarkup * 100) / 100,
    markup,
    totalWithMarkup: amount + markup
  };
}

function calculateCartInstallment(items = [], durationNumber = 12, durationType = 'months') {
  const list = Array.isArray(items) ? items : [];
  let baseTotal = 0;
  let eligibleAmount = 0;

  for (const item of list) {
    const unitPrice = Math.max(0, parseFloat(item?.sellPrice) || 0);
    const qty = Math.max(1, parseInt(item?.quantity, 10) || 1);
    const lineTotal = unitPrice * qty;
    baseTotal += lineTotal;
    if (unitPrice > INSTALLMENT_MIN_PRICE) {
      eligibleAmount += lineTotal;
    }
  }

  const dur = normalizeInstallmentDuration(durationNumber, durationType);
  const eligible = eligibleAmount > 0;
  const rawMarkup = eligible ? eligibleAmount * INSTALLMENT_ANNUAL_RATE * dur.years : 0;
  const markup = eligible ? roundInstallmentMarkup(rawMarkup) : 0;

  return {
    eligible,
    minPriceThreshold: INSTALLMENT_MIN_PRICE,
    rate: INSTALLMENT_ANNUAL_RATE,
    years: dur.years,
    monthsEquivalent: dur.monthsEquivalent,
    durationValue: dur.value,
    durationType: dur.type,
    exceededMaxDuration: dur.exceededMax,
    baseTotal,
    eligibleAmount,
    rawMarkup: Math.round(rawMarkup * 100) / 100,
    markup,
    totalWithMarkup: baseTotal + markup
  };
}

module.exports = {
  INSTALLMENT_MIN_PRICE,
  INSTALLMENT_ANNUAL_RATE,
  INSTALLMENT_MAX_MONTHS,
  INSTALLMENT_MAX_DAYS,
  INSTALLMENT_MIN_MARKUP,
  INSTALLMENT_ROUND_STEP,
  roundInstallmentMarkup,
  normalizeInstallmentDuration,
  calculateInstallmentFromAmount,
  calculateCartInstallment
};
