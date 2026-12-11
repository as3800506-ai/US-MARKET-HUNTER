'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseSymbols, readSymbols } = require('../lib/symbols');
const { tmpDir, writeSymbolsFile } = require('./helpers');

test('strips BOM from the first line only, keeps the symbol intact', () => {
  const { symbols } = parseSymbols('\uFEFFفولاد\r\nخودرو\r\n');
  assert.deepStrictEqual(symbols, ['فولاد', 'خودرو']);
});

test('strips a BOM that reappears on a later line', () => {
  const { symbols } = parseSymbols('فولاد\r\n\uFEFFخودرو\r\n');
  assert.deepStrictEqual(symbols, ['فولاد', 'خودرو']);
});

test('handles CRLF, LF and no trailing newline', () => {
  assert.deepStrictEqual(parseSymbols('a\r\nb\r\nc').symbols, ['a', 'b', 'c']);
  assert.deepStrictEqual(parseSymbols('a\nb\nc\n').symbols, ['a', 'b', 'c']);
});

test('drops empty lines and reports them', () => {
  const r = parseSymbols('a\n\n\n b \n');
  assert.deepStrictEqual(r.symbols, ['a', 'b']);
  assert.strictEqual(r.emptyLines, 3);
});

test('removes exact duplicates but keeps first order', () => {
  const r = parseSymbols('a\nb\na\n');
  assert.deepStrictEqual(r.symbols, ['a', 'b']);
  assert.deepStrictEqual(r.duplicates, ['a']);
});

test('keeps Persian ZWNJ and digits as-is (no normalisation of values)', () => {
  const s = 'پترول';
  assert.deepStrictEqual(parseSymbols(s + '\n').symbols, [s]);
  assert.deepStrictEqual(parseSymbols('کگل۱\n').symbols, ['کگل۱']);
});

test('readSymbols accepts a real UTF-8 BOM file on disk', () => {
  const dir = tmpDir();
  const file = writeSymbolsFile(dir, ['فولاد', 'خودرو', 'شپنا']);
  const r = readSymbols(file);
  assert.strictEqual(r.symbols.length, 3);
  assert.strictEqual(r.symbols[0], 'فولاد');
});

test('readSymbols rejects UTF-16 with a clear message', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'symbols.txt');
  fs.writeFileSync(file, Buffer.from('\uFEFFفولاد\n', 'utf16le'));
  assert.throws(() => readSymbols(file), /UTF-16/);
});

test('readSymbols rejects an empty file', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'symbols.txt');
  fs.writeFileSync(file, '\uFEFF\n\n', 'utf8');
  assert.throws(() => readSymbols(file), /empty/);
});
