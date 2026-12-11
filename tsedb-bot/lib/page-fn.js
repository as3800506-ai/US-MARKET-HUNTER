'use strict';

/* eslint-disable no-undef */
/**
 * Everything in this file runs INSIDE the page (passed to page.evaluate),
 * so it must be a single self-contained function: no requires, no closures.
 *
 * It talks to the visible UI only: it reads text, scrolls, clicks and types.
 * It never issues fetch/XHR calls to the site's API.
 *
 * Design note: the TSEDB tree is rendered as nested clickable rows; the exact
 * class names are unknown to us (we could not reach tse.ir from the dev
 * sandbox), so matching is done on *text* within "leaf-ish" clickable nodes,
 * and every step reports what it saw so --discover can print the real tree.
 */

function pageApi() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function norm(input) {
    if (input == null) return '';
    let s = String(input);
    s = s.replace(/\uFEFF/g, '');
    s = s.replace(/[\u064A\u0649\u06CC\u06D2]/g, '\u06CC');
    s = s.replace(/[\u0643]/g, '\u06A9');
    s = s.replace(/[\u0629\u06C0\u06C1]/g, '\u0647');
    s = s.replace(/[\u0623\u0625\u0622]/g, '\u0627');
    s = s.replace(/[\u0624]/g, '\u0648');
    s = s.replace(/[\u0640]/g, '');
    s = s.replace(/[\u064B-\u0652\u0670]/g, '');
    s = s.replace(/[\u200C\u200D\u200E\u200F\u202A-\u202E]/g, '');
    s = s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    s = s.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
    s = s.replace(/[\u060C\u061B]/g, ',');
    s = s.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
    s = s.replace(/\s+/g, ' ');
    return s.trim();
  }
  function loose(input) {
    return norm(input)
      .replace(/[()\[\]{}«»"'`]/g, '')
      .replace(/[\s\-–—_.,:;،?؟!*+\\/|]+/g, '')
      .toLowerCase();
  }

  const INTERACTIVE = [
    'a',
    'button',
    'li',
    'label',
    'span',
    'div',
    'p',
    'mat-tree-node',
    'mat-nested-tree-node',
    'mat-list-item',
    'mat-option',
    'mat-checkbox',
    'mat-expansion-panel-header',
    '[role="treeitem"]',
    '[role="button"]',
    '[role="option"]',
    '[role="checkbox"]',
    '[role="menuitem"]',
    '[role="tab"]',
  ].join(',');

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const st = window.getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) return false;
    return true;
  }

  function visible(el) {
    let n = el;
    while (n && n !== document.body) {
      if (!isVisible(n)) return false;
      n = n.parentElement;
    }
    return true;
  }

  /**
   * Text that belongs to *this* element, not to its nested child nodes.
   *
   * Inline wrappers (span/b/strong/...) are folded in because tree rows often
   * wrap their label in a span. Block-ish children (div, nested tree nodes)
   * are excluded, otherwise a parent row would be reported as
   * "جریان نقدینگیحقیقی". Every piece is padded so words never glue together.
   */
  function ownText(el) {
    const INLINE = new Set(['span', 'b', 'strong', 'i', 'em', 'small', 'font', 'u', 'mat-icon-label']);
    const SKIP = new Set(['input', 'mat-icon', 'svg', 'script', 'style', 'img', 'button']);
    let t = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        const v = node.nodeValue;
        if (v && v.trim()) t += ' ' + v + ' ';
        continue;
      }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (SKIP.has(tag)) continue;
      if (INLINE.has(tag)) {
        const v = node.innerText || node.textContent || '';
        if (v && v.trim()) t += ' ' + v + ' ';
      }
      // block children are deliberately ignored: they are separate rows
    }
    // Do NOT fall back to the whole subtree text: for a wrapper element that
    // would return the concatenation of all its rows and make the wrapper look
    // like a matchable label. An element with no direct text of its own simply
    // has no own text.
    return norm(t);
  }

  function fullText(el) {
    return norm(el.innerText || el.textContent || '');
  }

  /** All visible interactive elements whose *own* text matches, best (deepest) first. */
  function findCandidates(needle, opts) {
    const o = opts || {};
    const want = loose(needle);
    if (!want) return [];
    const out = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (!el.isConnected || !visible(el)) continue;
      const own = loose(ownText(el));
      const full = loose(fullText(el));
      // A wrapper whose text is several rows glued together is not a row.
      const nestedRows = el.querySelectorAll('[role="treeitem"], mat-tree-node, mat-nested-tree-node').length;
      let score = 0;
      if (own === want) score = 100;
      else if (own.startsWith(want) && own.length <= want.length + 12) score = 80;
      else if (own.includes(want)) score = 60;
      // Matching on the whole subtree text is a last resort: it is how a
      // wrapper div (whose own text is empty) can masquerade as a tree row.
      else if (!own && full === want) score = 50;
      else if (!own && full.startsWith(want) && full.length <= want.length + 25) score = 30;
      else if (o.allowFull && full.includes(want)) score = 10;
      if (!score) continue;
      if (nestedRows > 1) score -= 40; // prefer the innermost row
      // deeper elements are more specific; ties -> deeper
      let depth = 0;
      let n = el;
      while ((n = n.parentElement)) depth++;
      out.push({ el, score, depth, own: ownText(el), full: fullText(el).slice(0, 160) });
    }
    out.sort((a, b) => b.score - a.score || b.depth - a.depth);
    return out.map((c) => c.el);
  }

  function describe(el) {
    if (!el) return null;
    const cls =
      typeof el.className === 'string'
        ? el.className
        : el.className && el.className.baseVal
          ? el.className.baseVal
          : '';
    return {
      tag: el.tagName.toLowerCase(),
      cls: String(cls).split(/\s+/).filter(Boolean).slice(0, 4).join('.'),
      role: el.getAttribute ? el.getAttribute('role') : null,
      text: fullText(el).slice(0, 120),
      own: ownText(el).slice(0, 80),
      expanded: el.getAttribute ? el.getAttribute('aria-expanded') : null,
      checked: el.getAttribute ? el.getAttribute('aria-checked') : null,
    };
  }

  async function clickEl(el) {
    if (!el) throw new Error('clickEl: element is null');
    try {
      el.scrollIntoView({ block: 'center', inline: 'center' });
    } catch (_) {}
    await sleep(120);
    el.click();
    return true;
  }

  /* ---------------------------------------------------------------- *
   * Tree walking
   * ---------------------------------------------------------------- */

  /**
   * Snapshot of the currently visible tree rows: text, indent, expandable.
   * Used by --discover and by the "find path" logic.
   */
  function snapshotRows() {
    const rows = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (!visible(el)) continue;
      const own = ownText(el);
      if (!own || own.length > 120) continue;
      // Keep the innermost element per text box (avoid ancestor duplicates).
      const r = el.getBoundingClientRect();
      const key = `${Math.round(r.left)}x${Math.round(r.top)}x${own}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let indent = Math.round(r.left);
      let depth = 0;
      let n = el;
      while ((n = n.parentElement)) depth++;
      // describe() also returns a `text` key (the full text); spread it first
      // and then override so `text` is always this row's own label.
      rows.push({
        ...describe(el),
        text: own,
        full: fullText(el).slice(0, 160),
        left: indent,
        top: Math.round(r.top),
        depth,
      });
    }
    rows.sort((a, b) => a.top - b.top || a.left - b.left);
    return rows;
  }

  /* ---------------------------------------------------------------- *
   * Checkbox / option helpers
   * ---------------------------------------------------------------- */

  function isChecked(el) {
    if (!el) return null;
    const aria = el.getAttribute && (el.getAttribute('aria-checked') || el.getAttribute('aria-selected'));
    if (aria === 'true') return true;
    if (aria === 'false') return false;
    if (el.tagName === 'INPUT' && el.type === 'checkbox') return !!el.checked;
    return null;
  }

  function checkboxNear(row) {
    let n = row;
    for (let i = 0; i < 4 && n; i++, n = n.parentElement) {
      const cb = n.querySelector('input[type="checkbox"], mat-checkbox, [role="checkbox"]');
      if (cb) return cb;
    }
    return null;
  }

  return {
    sleep,
    norm,
    loose,
    isVisible,
    visible,
    ownText,
    fullText,
    findCandidates,
    describe,
    clickEl,
    snapshotRows,
    isChecked,
    checkboxNear,
  };
}

/** Source string that installs the helpers on `window` inside the page. */
const BOOTSTRAP_SRC = `Object.assign(window, (${pageApi.toString()})());`;

module.exports = { pageApi, BOOTSTRAP_SRC };
