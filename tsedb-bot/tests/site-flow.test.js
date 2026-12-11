'use strict';

/**
 * Integration test: real site.js / workflow.js code paths driven against a
 * jsdom fake page that mimics the TSEDB UI shape (Angular-ish tree + checkbox
 * variables + symbol search + export button).
 *
 * What this proves: the wiring, matching, and failure handling are correct
 * for a UI of this shape.
 * What it does NOT prove: that tse.ir really looks like this. Only
 * `node bot.js --discover` on the user's PC can establish that.
 */

const test = require('node:test');
const assert = require('node:assert');

let JSDOM = null;
try {
  ({ JSDOM } = require('jsdom'));
} catch (_) {}
const skip = !JSDOM && 'jsdom not installed';

const { tmpDir, useTempConfig } = require('./helpers');
const DIR = tmpDir();
useTempConfig(DIR);

const cfg = require('../lib/config');
// Keep waits short so a broken assertion fails fast instead of hanging.
cfg.TIMING.stepTimeoutMs = 1500;
cfg.TIMING.optionTimeoutMs = 1500;
cfg.TIMING.navigationTimeoutMs = 5000;

const site = require('../lib/site');
const wf = require('../lib/workflow');

const HTML = `<!doctype html><html dir="rtl"><body>
  <div class="sidebar">
    <mat-tree>
      <mat-tree-node role="treeitem" aria-expanded="false">جریان نقدینگی</mat-tree-node>
      <mat-tree-node role="treeitem" aria-expanded="false">شاخص‌ها</mat-tree-node>
    </mat-tree>
  </div>
  <div class="content" id="main"></div>
  <div class="vars">
    <mat-checkbox role="checkbox" aria-checked="false">ارزش خرید</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">ارزش فروش</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">تعداد خرید</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">تعداد فروش</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">حجم</mat-checkbox>
  </div>
  <mat-select role="combobox">تواتر</mat-select>
  <input id="from" placeholder="از تاریخ" />
  <input id="to" placeholder="تا تاریخ" />
  <input id="symbolSearch" placeholder="جستجوی نماد" />
  <button id="export">خروجی اکسل</button>
</body></html>`;

// Expanding the tree by clicking renders children into #main.
const TREE = {
  'جریان نقدینگی': ['نمادها'],
  'نمادها': ['بازار سهام و حق تقدم'],
  'بازار سهام و حق تقدم': ['بازار اول و دوم (خرد)', 'بازار سوم'],
  'بازار اول و دوم (خرد)': ['حقوقی', 'حقیقی'],
  'حقوقی': ['ارزش خرید', 'ارزش فروش', 'تعداد خرید', 'تعداد فروش', 'حجم'],
  'حقیقی': ['ارزش خرید', 'ارزش فروش', 'تعداد خرید', 'تعداد فروش', 'حجم'],
};

test('walkPath clicks through the documented tree path', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage(HTML);
  // Render children on every click by wiring a click listener on the tree.
  page._window.document.addEventListener('click', (e) => {
    const t = (e.target.textContent || '').trim();
    const kids = TREE[t];
    const main = page._window.document.getElementById('main');
    if (kids && main) {
      main.innerHTML = kids
        .map((k) => `<mat-tree-node role="treeitem" data-parent="${t}">${k}</mat-tree-node>`)
        .join('');
    }
  });

  const ctx = { guard: (fn) => fn(), aborted: false };
  await site.walkPath(page, cfg.TREE_LEGAL, ctx);

  const texts = Array.from(page._window.document.querySelectorAll('[role="treeitem"]')).map((e) => e.textContent.trim());
  // The last click (حقوقی) should have replaced the panel with its variables.
  assert.ok(texts.includes('تعداد فروش'), `expected variables, got ${texts.join(',')}`);
});

test('walkPath fails loudly with the visible rows when a node is missing', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage(HTML);
  const ctx = { guard: (fn) => fn(), aborted: false };
  await assert.rejects(
    () => site.walkPath(page, ['جریان نقدینگی', 'نمادها', 'بازار سهام و حق تقدم', 'بازار اول و دوم (خرد)', 'حقوقی'], ctx),
    /tree node not found/
  );
});

test('setWidestDateRange fills both date inputs', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage(HTML);
  const ctx = { aborted: false };
  const r = await wf.setWidestDateRange(page, ctx);
  assert.ok(r.from && r.to);
  assert.strictEqual(page._window.document.getElementById('from').value, r.from);
  assert.strictEqual(page._window.document.getElementById('to').value, r.to);
});

test('symbol picker is located by its Persian placeholder', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage(HTML);
  const handle = await page.evaluateHandle(wf.findSymbolSearchInput);
  const el = handle.asElement();
  assert.ok(el && el.el, 'input found');
  const meta = await el.evaluate((n) => ({ id: n.id }));
  assert.strictEqual(meta.id, 'symbolSearch');
});

test('checkStopConditions throws on a captcha page', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage('<!doctype html><html><body>لطفا کد امنیتی را وارد کنید</body></html>');
  await assert.rejects(() => site.checkStopConditions(page, 'test'), /captcha/);
});

test('checkStopConditions throws on a 403 page title', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage('<!doctype html><html><head><title>403 Forbidden</title></head><body>دسترسی ممنوع است و توضیح بیشتری نیست</body></html>');
  await assert.rejects(() => site.checkStopConditions(page, 'test'), /403/);
});

test('a normal page passes the stop-rule check', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage(HTML);
  assert.strictEqual(await site.checkStopConditions(page, 'test'), true);
});

test('discover sees the splits and variables that are actually rendered', { skip }, async () => {
  const { makeFakePage } = require('./fake-page');
  const page = makeFakePage(HTML);
  // Render children with the correct aria state so discover works without
  // re-running the whole SPA bootstrap.
  // Cumulative rendering: opening a node appends its children, like a real
  // expanding tree (earlier siblings stay on screen).
  page._window.document.addEventListener('click', (e) => {
    const t = (e.target.textContent || '').trim();
    const kids = TREE[t];
    const main = page._window.document.getElementById('main');
    if (kids && main) {
      const tag = t.replace(/[^\w\u0600-\u06FF]+/g, '_');
      main.insertAdjacentHTML(
        'beforeend',
        kids.map((k) => `<mat-tree-node role="treeitem" data-parent="${tag}">${k}</mat-tree-node>`).join('')
      );
      if (t === 'بازار اول و دوم (خرد)') {
        // A بلوک split plus the variable rows that live under حقوقی.
        main.insertAdjacentHTML(
          'beforeend',
          '<mat-tree-node role="treeitem">بلوک</mat-tree-node>' +
            ['ارزش خرید', 'ارزش فروش', 'تعداد خرید', 'تعداد فروش', 'حجم']
              .map((v) => `<mat-tree-node role="treeitem">${v}</mat-tree-node>`)
              .join('')
        );
      }
    }
  });
  const ctx = { guard: (fn) => fn(), aborted: false };
  // Call the tree-walking half of discover directly; openSite is covered
  // separately and needs a real browser.
  const report = await site.discoverAfterLoad(page, ctx);

  assert.strictEqual(report.splitProbe.hasLegal, true);
  assert.strictEqual(report.splitProbe.hasReal, true);
  assert.strictEqual(report.splitProbe.hasBlock, true, 'the probe must notice a بلوک split');
  assert.deepStrictEqual(report.splitProbe.legalVariablesPresent, cfg.VARIABLES_FA);
  assert.ok(report.symbolInputs.some((i) => i.id === 'symbolSearch'));
  assert.ok(report.steps.length >= 4);
});
