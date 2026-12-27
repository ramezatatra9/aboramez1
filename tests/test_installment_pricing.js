const assert = require('assert');
const {
  roundInstallmentMarkup,
  normalizeInstallmentDuration,
  calculateInstallmentFromAmount,
  calculateCartInstallment
} = require('../utils/installmentPricing');

// 1. Rounding rules: multiples of 50, minimum 100, never 110/120/etc.
assert.strictEqual(roundInstallmentMarkup(0), 0);
assert.strictEqual(roundInstallmentMarkup(50), 100);
assert.strictEqual(roundInstallmentMarkup(75), 100);
assert.strictEqual(roundInstallmentMarkup(100), 100);
assert.strictEqual(roundInstallmentMarkup(110), 100);
assert.strictEqual(roundInstallmentMarkup(124), 100);
assert.strictEqual(roundInstallmentMarkup(125), 150);
assert.strictEqual(roundInstallmentMarkup(150), 150);
assert.strictEqual(roundInstallmentMarkup(175), 200);
assert.strictEqual(roundInstallmentMarkup(230), 250);

// 2. Threshold strictly > 700 ILS
assert.strictEqual(calculateInstallmentFromAmount(500, 12).eligible, false);
assert.strictEqual(calculateInstallmentFromAmount(500, 12).markup, 0);
assert.strictEqual(calculateInstallmentFromAmount(700, 12).eligible, false);
assert.strictEqual(calculateInstallmentFromAmount(700, 12).markup, 0);
assert.strictEqual(calculateInstallmentFromAmount(701, 12).eligible, true);
assert.strictEqual(calculateInstallmentFromAmount(701, 12).markup, 100);

// 3. Full amount calculation & examples
assert.strictEqual(calculateInstallmentFromAmount(800, 12).markup, 100);
assert.strictEqual(calculateInstallmentFromAmount(800, 12).totalWithMarkup, 900);
assert.strictEqual(calculateInstallmentFromAmount(1000, 12).markup, 100);
assert.strictEqual(calculateInstallmentFromAmount(1200, 12).markup, 100);
assert.strictEqual(calculateInstallmentFromAmount(1300, 12).markup, 150);
assert.strictEqual(calculateInstallmentFromAmount(1500, 12).markup, 150);
assert.strictEqual(calculateInstallmentFromAmount(1800, 12).markup, 200);
assert.strictEqual(calculateInstallmentFromAmount(2300, 12).markup, 250);

// 4. Max 1 year duration enforcement
const overYear = normalizeInstallmentDuration(24, 'months');
assert.strictEqual(overYear.exceededMax, true);
assert.strictEqual(overYear.value, 12);
assert.strictEqual(overYear.years, 1);

const overDays = normalizeInstallmentDuration(400, 'days');
assert.strictEqual(overDays.exceededMax, true);
assert.strictEqual(overDays.value, 365);
assert.strictEqual(overDays.years, 1);

// 5. Mixed cart: only items > 700 count toward eligible amount & markup
const mixed = calculateCartInstallment([
  { sellPrice: 500, quantity: 1 },  // NOT eligible (<= 700)
  { sellPrice: 700, quantity: 1 },  // NOT eligible (<= 700)
  { sellPrice: 1500, quantity: 1 }  // eligible (> 700)
], 12, 'months');
assert.strictEqual(mixed.baseTotal, 2700);
assert.strictEqual(mixed.eligibleAmount, 1500);
assert.strictEqual(mixed.markup, 150);
assert.strictEqual(mixed.totalWithMarkup, 2850);

console.log('✅ All installment pricing tests passed!');
