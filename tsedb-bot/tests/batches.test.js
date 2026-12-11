'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { makeBatches, batchFileName, assertWithinSiteLimit } = require('../lib/batches');

const symbols837 = Array.from({ length: 837 }, (_, i) => `نماد${i + 1}`);

test('837 symbols -> 70 batches, last one has 9', () => {
  const b = makeBatches(symbols837);
  assert.strictEqual(b.length, 70);
  assert.strictEqual(b[0].symbols.length, 12);
  assert.strictEqual(b[68].symbols.length, 12);
  assert.strictEqual(b[69].symbols.length, 9);
});

test('batches are contiguous and lossless', () => {
  const b = makeBatches(symbols837);
  const flat = b.flatMap((x) => x.symbols);
  assert.strictEqual(flat.length, 837);
  assert.deepStrictEqual(flat, symbols837);
  assert.deepStrictEqual(b[0].symbols.slice(0, 2), ['نماد1', 'نماد2']);
});

test('batch indices start at 1 and are sequential', () => {
  const b = makeBatches(symbols837);
  assert.deepStrictEqual(
    b.map((x) => x.index).slice(0, 3),
    [1, 2, 3]
  );
  assert.strictEqual(b[69].index, 70);
});

test('file names are zero padded to 3 digits', () => {
  assert.strictEqual(batchFileName(1), 'b001.csv');
  assert.strictEqual(batchFileName(9), 'b009.csv');
  assert.strictEqual(batchFileName(70), 'b070.csv');
  assert.strictEqual(batchFileName(70, 'json'), 'b070.json');
});

test('site limit 100 cells is enforced', () => {
  assert.strictEqual(assertWithinSiteLimit(12), 96);
  assert.strictEqual(assertWithinSiteLimit(9), 72);
  assert.throws(() => assertWithinSiteLimit(13), /exceeded/);
  assert.throws(() => assertWithinSiteLimit(12, 9), /exceeded/);
});

test('empty input is rejected', () => {
  assert.throws(() => makeBatches([]), /empty/);
  assert.throws(() => makeBatches(symbols837, 0), /bad batch size/);
});
