'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { normalizeFa, looseKey } = require('../lib/normalize');

test('Arabic yeh and kaf become Persian', () => {
  const arabic = 'حقيقى'; // ي + ى
  assert.strictEqual(normalizeFa(arabic), 'حقیقی');
  assert.strictEqual(normalizeFa('بانك'), 'بانک');
});

test('ZWNJ is removed so the two spellings of جست‌وجو compare equal after joining', () => {
  // U+200C is dropped, so جست‌وجو -> جستوجو. Both sides of a comparison go
  // through the same function, which is what makes matching stable.
  assert.strictEqual(looseKey('جست‌وجو'), looseKey('جستوجو'));
  assert.ok(!looseKey('جست‌وجو').includes('‌'));
});

test('spaces, ZWNJ and parentheses do not affect the loose key', () => {
  assert.strictEqual(looseKey('بازار اول و دوم (خرد)'), looseKey('بازاراول ودوم خرد'));
  assert.strictEqual(looseKey('ارزش خرید'), looseKey('ارزش‌خرید'));
});

test('Persian and Arabic digits become ASCII', () => {
  assert.strictEqual(normalizeFa('۱۲۳'), '123');
  assert.strictEqual(normalizeFa('٤٥٦'), '456');
});

test('bidi marks and BOM are stripped', () => {
  assert.strictEqual(normalizeFa('\uFEFF\u200Fجریان نقدینگی\u200C'), 'جریان نقدینگی');
});

test('variable names normalise to equal keys regardless of yeh/kaf form', () => {
  assert.strictEqual(looseKey('ارزش خرید'), looseKey('ارزش  خرید'));
  assert.strictEqual(looseKey('تعداد فروش'), looseKey('تعداد فروش'));
  assert.notStrictEqual(looseKey('ارزش خرید'), looseKey('ارزش فروش'));
});

test('looseKey drops punctuation but keeps letters', () => {
  assert.strictEqual(looseKey('CSV (اکسل)'), 'csvاکسل');
  assert.strictEqual(looseKey(''), '');
  assert.strictEqual(looseKey(null), '');
});
