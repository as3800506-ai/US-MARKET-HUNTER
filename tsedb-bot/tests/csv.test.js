'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { validateCsv, parseCsv, sniffDelimiter, looksLikeHtml } = require('../lib/csv');
const cfg = require('../lib/config');
const { makeTseCsv } = require('./helpers');

const SYMS = ['فولاد', 'خودرو', 'شپنا'];
const VARS = cfg.VARIABLES_FA;

test('a well-formed export passes', () => {
  const csv = makeTseCsv(SYMS, VARS, 5);
  const r = validateCsv(csv, SYMS);
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert.strictEqual(r.info.dataRows, 5);
  assert.strictEqual(r.info.headerCells, 1 + SYMS.length * 4);
});

test('UTF-8 BOM in front of تاریخ is accepted', () => {
  const csv = '\uFEFF' + makeTseCsv(SYMS, VARS, 2);
  assert.strictEqual(validateCsv(csv, SYMS).ok, true);
});

test('HTML instead of CSV is rejected', () => {
  const html = '<!DOCTYPE html><html><body>ورود به سامانه</body></html>';
  const r = validateCsv(html, SYMS);
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join(' '), /HTML/);
});

test('an error page that is HTML-ish is rejected', () => {
  const r = validateCsv('<html><head><title>خطا</title></head><body>403</body></html>', SYMS);
  assert.strictEqual(r.ok, false);
});

test('empty and whitespace-only files are rejected', () => {
  assert.strictEqual(validateCsv('', SYMS).ok, false);
  assert.strictEqual(validateCsv('   \r\n  ', SYMS).ok, false);
});

test('wrong first header cell is rejected', () => {
  const csv = makeTseCsv(SYMS, VARS, 2).replace(/^تاریخ/, 'Date');
  const r = validateCsv(csv, SYMS);
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join(' '), /first header cell/);
});

test('a symbol with fewer than 8 columns is rejected', () => {
  const csv = makeTseCsv(SYMS, VARS, 2);
  const lines = csv.split('\r\n');
  // drop the last column (تعداد فروش_شپنا) from header and rows
  lines[0] = lines[0].split(',').slice(0, -1).join(',');
  for (let i = 1; i < lines.length - 1; i++) lines[i] = lines[i].split(',').slice(0, -1).join(',');
  const r = validateCsv(lines.join('\r\n'), SYMS);
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join(' '), /wrong column count/);
  assert.strictEqual(r.info.wrongCount[0].symbol, 'شپنا');
});

test('a missing symbol is rejected and named', () => {
  const csv = makeTseCsv(['فولاد', 'خودرو'], VARS, 2);
  const r = validateCsv(csv, SYMS);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.info.missingSymbols, ['شپنا']);
});

test('header-only file is rejected', () => {
  const csv = makeTseCsv(SYMS, VARS, 0);
  const r = validateCsv(csv, SYMS);
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join(' '), /no data rows/);
});

test('quoted fields containing commas and Persian text survive', () => {
  const csv = 'تاریخ,"ارزش خرید_فولاد",ارزش فروش_فولاد,تعداد خرید_فولاد,تعداد فروش_فولاد\r\n1405/09/10,"1,234",2,3,4\r\n';
  const r = validateCsv(csv, ['فولاد']);
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert.strictEqual(r.info.dataRows, 1);
  const rows = parseCsv(csv, ',');
  assert.strictEqual(rows[1][1], '1,234');
});

test('semicolon and tab exports are detected', () => {
  const semi = 'تاریخ;ارزش خرید_فولاد;ارزش فروش_فولاد;تعداد خرید_فولاد;تعداد فروش_فولاد\r\n1405/09/10;1;2;3;4\r\n';
  const r = validateCsv(semi, ['فولاد']);
  assert.strictEqual(r.info.delimiter, ';');
  assert.strictEqual(r.ok, true, r.errors.join('; '));

  const tab = semi.replace(/;/g, '\t');
  assert.strictEqual(sniffDelimiter(tab.split('\r\n')[0]), '\t');
  assert.strictEqual(validateCsv(tab, ['فولاد']).ok, true);
});

test('NUL bytes (binary/zip) are rejected', () => {
  const r = validateCsv('PK\u0003\u0004binary', SYMS);
  assert.strictEqual(r.ok, false);
});

test('looksLikeHtml spots doctype/html/script, not data', () => {
  assert.strictEqual(looksLikeHtml('<!doctype html><html>'), true);
  assert.strictEqual(looksLikeHtml('  <HTML>'), true);
  assert.strictEqual(looksLikeHtml('تاریخ,ارزش خرید_فولاد'), false);
  assert.strictEqual(looksLikeHtml('\uFEFFتاریخ,ارزش'), false);
});

test('extra columns for a symbol are tolerated only if the 4 vars exist', () => {
  // Real exports sometimes carry a symbol twice with a suffix; the validator
  // requires the 8 known variable columns and complains about the count.
  const csv = makeTseCsv(['فولاد'], VARS, 1).replace('تعداد فروش_فولاد', 'تعداد فروش_فولاد,حجم_فولاد');
  const r = validateCsv(csv, ['فولاد']);
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join(' '), /wrong column count/);
});
