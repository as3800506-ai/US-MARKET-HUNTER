'use strict';

/**
 * DOM-level tests for lib/page-fn.js using jsdom.
 *
 * These check the matching logic against a mock of the TSEDB UI:
 * a nested tree, checkboxes for variables, a chip input for symbols.
 * jsdom is a dev-only dependency (npm install --no-save jsdom); the tests
 * skip politely when it is absent so `npm install && npm test` still passes.
 */

const test = require('node:test');
const assert = require('node:assert');

let JSDOM = null;
try {
  ({ JSDOM } = require('jsdom'));
} catch (_) {
  JSDOM = null;
}

const { BOOTSTRAP_SRC } = require('../lib/page-fn');

const HTML = `<!doctype html><html dir="rtl"><body>
  <div class="tree">
    <div class="node" role="treeitem">جریان نقدینگی
      <div class="children">
        <div class="node" role="treeitem">نمادها
          <div class="children">
            <div class="node" role="treeitem">بازار سهام و حق تقدم
              <div class="children">
                <div class="node" role="treeitem">بازار اول و دوم (خرد)
                  <div class="children">
                    <div class="node" role="treeitem">حقوقی</div>
                    <div class="node" role="treeitem">حقیقی</div>
                  </div>
                </div>
                <div class="node" role="treeitem">بازار سوم</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <div class="vars">
    <mat-checkbox role="checkbox" aria-checked="false">ارزش خرید</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">ارزش فروش</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">تعداد خرید</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">تعداد فروش</mat-checkbox>
    <mat-checkbox role="checkbox" aria-checked="false">حجم</mat-checkbox>
  </div>
  <input id="symbolSearch" placeholder="جستجوی نماد" />
</body></html>`;

function setup() {
  const dom = new JSDOM(HTML, { pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  // jsdom has no layout: give every element a box so visibility checks work.
  window.Element.prototype.getBoundingClientRect = function () {
    const hidden = this.getAttribute && this.getAttribute('data-hidden') === '1';
    return hidden
      ? { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }
      : { width: 100, height: 20, top: 10, left: 10, right: 110, bottom: 30 };
  };
  window.HTMLElement.prototype.scrollIntoView = function () {};
  // expose the page helpers in this window
  window.eval(BOOTSTRAP_SRC);
  return { dom, window };
}

test('jsdom is available for DOM tests', { skip: !JSDOM && 'jsdom not installed' }, () => {
  assert.ok(JSDOM);
});

test('findCandidates matches a Persian tree node exactly', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  const hit = window.findCandidates('بازار اول و دوم (خرد)', {});
  assert.ok(hit.length > 0, 'should find the node');
  assert.match(window.fullText(hit[0]), /بازار اول و دوم/);
});

test('findCandidates tolerates Arabic yeh in the query', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  // حقيقي (Arabic yeh) must match حقیقی (Persian yeh) in the DOM
  const hit = window.findCandidates('حقيقي', {});
  assert.ok(hit.length > 0);
  assert.match(window.fullText(hit[0]), /حقیقی/);
});

test('ZWNJ in the DOM does not break matching', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const dom = new JSDOM(`<html><body><div role="treeitem">جریان نقدینگی</div></body></html>`, {
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  dom.window.Element.prototype.getBoundingClientRect = () => ({ width: 100, height: 20, top: 0, left: 0 });
  dom.window.eval(BOOTSTRAP_SRC);
  assert.ok(dom.window.findCandidates('جریان نقدینگی', {}).length > 0);
});

test('an unknown label returns no candidates instead of guessing', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  // jsdom returns an array from another realm, so compare length, not identity.
  assert.strictEqual(window.findCandidates('بلوک', {}).length, 0);
});

test('checkboxNear finds the aria-checkbox for a variable row', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  const el = window.findCandidates('ارزش خرید', {})[0];
  const cb = window.checkboxNear(el);
  assert.ok(cb, 'checkbox resolved');
  assert.strictEqual(window.isChecked(cb), false);
  cb.setAttribute('aria-checked', 'true');
  assert.strictEqual(window.isChecked(cb), true);
});

test('snapshotRows lists visible rows with indent, sorted top-down', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  const rows = window.snapshotRows();
  assert.ok(rows.length >= 6, `expected several rows, got ${rows.length}`);
  assert.ok(rows.some((r) => r.text === 'جریان نقدینگی'));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].top >= rows[i - 1].top);
});

test('the symbol input is discoverable by its Persian placeholder', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  const inputs = Array.from(window.document.querySelectorAll('input'));
  const scored = inputs.map((el) => ({ el, n: window.loose(el.getAttribute('placeholder') || '') }));
  const best = scored.find((s) => s.n.includes(window.loose('نماد')));
  assert.ok(best, 'placeholder جستجوی نماد should score');
  assert.strictEqual(best.el.id, 'symbolSearch');
});

test('isVisible honours zero-size boxes (hidden rows are skipped)', { skip: !JSDOM && 'jsdom not installed' }, () => {
  const { window } = setup();
  const hidden = window.document.createElement('div');
  hidden.setAttribute('data-hidden', '1');
  hidden.textContent = 'مخفی';
  window.document.body.appendChild(hidden);
  assert.strictEqual(window.isVisible(hidden), false);
});
