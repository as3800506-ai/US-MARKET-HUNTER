'use strict';

const cfg = require('./config');
const { BOOTSTRAP_SRC } = require('./page-fn');
const { normalizeFa, looseKey } = require('./normalize');
const { ensureDir, log, warn, sleep, tehranStamp } = require('./util');
const { StopRuleError, UiError } = require('./errors');

/* ------------------------------------------------------------------ *
 * Generic helpers
 * ------------------------------------------------------------------ */

/**
 * Install the helpers on every navigation, and in the current document.
 * BOOTSTRAP_SRC is generated from pageApi() so there is one implementation.
 */
async function injectPageApi(page) {
  await page.evaluateOnNewDocument(BOOTSTRAP_SRC);
  await page.evaluate(BOOTSTRAP_SRC).catch(() => {});
}

async function api(page) {
  // Make sure the helper exists after any navigation/reload.
  const has = await page.evaluate(() => typeof window.findCandidates === 'function').catch(() => false);
  if (!has) await page.evaluate(BOOTSTRAP_SRC);
  return {
    find: (needle, opts) => page.evaluate((n, o) => window.findCandidates(n, o).length, needle, opts || {}),
    click: (needle, opts) =>
      page.evaluate(
        (n, o) => {
          const els = window.findCandidates(n, o);
          if (!els.length) return { ok: false, tried: n };
          const el = els[0];
          const d = window.describe(el);
          el.scrollIntoView({ block: 'center' });
          el.click();
          return { ok: true, el: d };
        },
        needle,
        opts || {}
      ),
    rows: () => page.evaluate(() => window.snapshotRows()),
    text: () => page.evaluate(() => document.body ? document.body.innerText || '' : ''),
    describe: (needle, opts) =>
      page.evaluate(
        (n, o) => {
          const els = window.findCandidates(n, o);
          return els.slice(0, 5).map((el) => window.describe(el));
        },
        needle,
        opts || {}
      ),
  };
}

/** Wait until `fn()` (a page.evaluate) returns truthy, or throw. */
async function waitFor(page, label, fn, arg, timeoutMs = cfg.TIMING.stepTimeoutMs, intervalMs = 400) {
  const started = Date.now();
  let lastErr = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const v = await page.evaluate(fn, arg);
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await sleep(intervalMs);
  }
  const extra = lastErr ? ` (last error: ${lastErr.message})` : '';
  throw new Error(`timeout after ${Math.round(timeoutMs / 1000)}s waiting for: ${label}${extra}`);
}

/* ------------------------------------------------------------------ *
 * Stop rules
 * ------------------------------------------------------------------ */

const STOP_PATTERNS = [
  { re: /captcha|recaptcha|hcaptcha|کد\s*امنیتی|کپچا|تصویر\s*امنیتی/i, reason: 'captcha' },
  { re: /(^|\D)403(\D|$)|forbidden|دسترسی\s*(شما\s*)?(مجاز|ممنوع)/i, reason: 'http-403' },
  { re: /(^|\D)429(\D|$)|too\s*many\s*requests|درخواست\s*های?\s*زیاد|محدودیت\s*درخواست/i, reason: 'http-429' },
  { re: /(^|\D)5\d\d(\D|$)\s*(error|server)|internal\s*server\s*error|bad\s*gateway|service\s*unavailable/i, reason: 'http-5xx' },
  { re: /خطا|error|exception|مشکلی\s*پیش\s*آمده|صفحه\s*یافت\s*نشد|not\s*found|یافت\s*نشد/i, reason: 'error-page' },
];

/**
 * Inspect the current page for stop conditions.
 * Called after navigation, before each download, and on unexpected dialogs.
 */
async function checkStopConditions(page, stage) {
  let bodyText = '';
  try {
    bodyText = await page.evaluate(() => (document.body ? document.body.innerText || '' : ''));
  } catch (_) {
    /* page may be mid-navigation */
  }
  const title = await page.title().catch(() => '');
  const url = page.url();
  const haystack = `${title}\n${bodyText}`;

  // Tiny pages are usually error/redirect stubs, not the SPA.
  const tiny = bodyText.trim().length < 60;

  for (const p of STOP_PATTERNS) {
    if (p.re.test(haystack)) {
      // "خطا" appears in many benign places (e.g. help text); only trust it when
      // it is prominent: short page, or the word appears in the title.
      if (p.reason === 'error-page' && !tiny && !p.re.test(title)) continue;
      throw new StopRuleError(p.reason, `detected at ${stage}: ${url} :: ${title} :: ${haystack.slice(0, 300).replace(/\s+/g, ' ')}`);
    }
  }
  if (tiny && /tsedb/i.test(url)) {
    throw new StopRuleError('error-page', `page body nearly empty at ${stage}: ${url} :: ${title}`);
  }
  return true;
}

function attachDialogGuard(page) {
  const state = { dialogs: [] };
  page.on('dialog', async (dialog) => {
    state.dialogs.push({ type: dialog.type(), message: dialog.message() });
    try {
      await dialog.dismiss();
    } catch (_) {}
  });
  return state;
}

/* ------------------------------------------------------------------ *
 * Navigation
 * ------------------------------------------------------------------ */

async function openSite(page, ctx) {
  log(`opening ${cfg.SITE_URL}`);
  await ctx.guard(async () => {
    const resp = await page.goto(cfg.SITE_URL, {
      waitUntil: 'domcontentloaded',
      timeout: cfg.TIMING.navigationTimeoutMs,
    });
    const status = resp ? resp.status() : 0;
    if (status === 403) throw new StopRuleError('http-403', `navigation returned 403 for ${cfg.SITE_URL}`);
    if (status === 429) throw new StopRuleError('http-429', `navigation returned 429 for ${cfg.SITE_URL}`);
    log(`navigation status ${status}`);
  }, 'open');

  await sleep(3000);
  await checkStopConditions(page, 'open');

  // The SPA hydrates slowly. Accept the tree text in the main document or in
  // a same-origin iframe (the DB UI is sometimes embedded).
  const treeVisible = () =>
    page.evaluate(() => {
      const has = (doc) => {
        try {
          const t = doc.body ? doc.body.innerText || '' : '';
          return /جریان\s*نقدینگی/.test(t);
        } catch (_) {
          return false;
        }
      };
      if (has(document)) return 'main';
      for (const f of document.querySelectorAll('iframe')) {
        try {
          if (f.contentDocument && has(f.contentDocument)) return 'iframe:' + f.src;
        } catch (_) {
          /* cross-origin */
        }
      }
      return null;
    });

  // Print progress while waiting: this step can legitimately take a minute on
  // a slow connection, and a silent console looks like a hang.
  const waitStarted = Date.now();
  let where = null;
  const ticker = setInterval(() => {
    const s = Math.round((Date.now() - waitStarted) / 1000);
    log(`  still waiting for the tree... ${s}s (the page renders its tree slowly)`);
  }, 15000);
  ticker.unref && ticker.unref();
  try {
    where = await waitFor(page, 'TSEDB tree to render (جریان نقدینگی)', treeVisible, null, 90 * 1000, 1000);
  } catch (e) {
    clearInterval(ticker);
    // Not fatal here: the caller (or --discover) wants the dump, not a crash.
    await checkStopConditions(page, 'open-after-wait');
    const body = await page.evaluate(() => (document.body ? (document.body.innerText || '').slice(0, 800) : ''));
    throw new UiError(
      'the tree text جریان نقدینگی never appeared',
      `Possible causes: the site is behind a slow consent/loading screen, the UI needs a click to enter پایگاه داده, or the page failed to load.\n` +
        `url=${page.url()}\nfirst 800 chars of the page:\n${body}`
    );
  }
  clearInterval(ticker);
  log(`site loaded, tree text visible (${where})`);
}

/* ------------------------------------------------------------------ *
 * Tree expansion
 * ------------------------------------------------------------------ */

/**
 * Expand a node by exact-ish text. Returns a description of what was clicked,
 * or null when nothing matched.
 */
async function expandNode(page, text, ctx, opts = {}) {
  const before = await page.evaluate(() => document.body ? (document.body.innerText || '').length : 0);
  const res = await page.evaluate(
    (t, allowFull) => {
      const els = window.findCandidates(t, { allowFull });
      if (!els.length) return { ok: false };
      const el = els[0];
      const d = window.describe(el);
      el.scrollIntoView({ block: 'center' });
      el.click();
      return { ok: true, el: d };
    },
    text,
    !!opts.allowFull
  );
  if (!res.ok) return null;
  log(`  click "${text}" -> <${res.el.tag}> ${res.el.own || res.el.text}`);
  // Wait for the DOM to grow (children rendered) or for aria-expanded.
  const grew = await (async () => {
    for (let i = 0; i < 12; i++) {
      await sleep(400);
      const now = await page.evaluate(() => document.body ? (document.body.innerText || '').length : 0);
      if (now > before + 2) return true;
    }
    return false;
  })();
  if (!grew) warn(`  no visible change after clicking "${text}" (node may already be expanded)`);
  return res.el;
}

/**
 * Walk down an exact path. Each step: click the text, verify the child appears.
 * Throws StopRuleError-ish Error with the visible rows attached for diagnosis.
 */
async function walkPath(page, pathArr, ctx) {
  log(`path: ${pathArr.join(' > ')}`);
  for (let i = 0; i < pathArr.length; i++) {
    const seg = pathArr[i];
    const clicked = await expandNode(page, seg, ctx);
    if (!clicked) {
      const rows = await page.evaluate(() => window.snapshotRows().slice(0, 60));
      throw new StopRuleError(
        'tree-not-found',
        `tree node not found: "${seg}" (step ${i + 1}/${pathArr.length}). visible rows: ` +
          rows.map((r) => r.text).slice(0, 60).join(' | ')
      );
    }
    await checkStopConditions(page, `tree:${seg}`);
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Discover: describe the whole tree at the top level and probe the splits
 * ------------------------------------------------------------------ */

async function collectVisibleRows(page) {
  return page.evaluate(() => window.snapshotRows());
}

/**
 * Expand a node only when it does not already look expanded.
 * Clicking an open node would collapse it, which makes discovery fragile.
 */
async function ensureExpanded(page, text) {
  const before = await page.evaluate(() => {
    const rows = window.snapshotRows();
    return rows.length;
  });
  const state = await page.evaluate((t) => {
    const els = window.findCandidates(t, {});
    if (!els.length) return { found: false };
    const el = els[0];
    const aria = el.getAttribute('aria-expanded');
    const d = window.describe(el);
    // A node that claims to be open is trusted only if clicking is unnecessary.
    if (aria === 'true') return { found: true, open: true, d };
    el.scrollIntoView({ block: 'center' });
    el.click();
    return { found: true, open: aria === 'false' ? false : null, clicked: true, d };
  }, text);
  if (!state.found) return state;

  // Give the tree a moment to render children, then report whether the row
  // count actually grew. The caller uses this to decide whether to retry.
  await new Promise((r) => setTimeout(r, 700));
  const after = await page.evaluate(() => window.snapshotRows().length);
  state.rowsBefore = before;
  state.rowsAfter = after;
  state.grew = after > before;
  return state;
}

/** Full discovery: load the site, then inspect. */
async function discover(page, ctx) {
  await openSite(page, ctx);
  return discoverAfterLoad(page, ctx);
}

/** Inspect the already-loaded page. Kept separate so it can be re-run. */
async function discoverAfterLoad(page, ctx) {
  const report = {
    generatedAt: new Date().toISOString(),
    generatedAtTehran: tehranStamp(),
    url: page.url(),
    title: await page.title().catch(() => ''),
    viewport: await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })),
    topLevelRows: [],
    domShape: null,
    treeCandidates: [],
    walk: [],
    steps: [],
    splitProbe: {},
    notes: [],
  };

  const top = await collectVisibleRows(page);
  report.topLevelRows = top.slice(0, 150).map((r) => ({ text: r.text, tag: r.tag, cls: r.cls, left: r.left, role: r.role }));

  // What does the tree look like structurally? This is what we need to write
  // reliable selectors later.
  report.domShape = await page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden';
    };
    const classes = new Map();
    for (const el of document.querySelectorAll('*')) {
      if (!vis(el)) continue;
      const t = (el.innerText || '').trim();
      if (!t || t.length > 200) continue;
      const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '');
      if (!cls) continue;
      const key = el.tagName.toLowerCase() + '.' + cls.split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      classes.set(key, (classes.get(key) || 0) + 1);
    }
    return Array.from(classes.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
      .map(([k, n]) => ({ sel: k, count: n }));
  });

  // Tree-ish containers worth knowing about.
  report.treeCandidates = await page.evaluate(() => {
    const sels = ['mat-tree', 'mat-nested-tree-node', 'mat-tree-node', '.tree', '[role="tree"]',
      '.treeview', '.ant-tree', '.p-tree', 'ul.tree', '.ngx-treeview', '.jstree'];
    const out = [];
    for (const sel of sels) {
      const n = document.querySelectorAll(sel).length;
      if (n) out.push({ sel, count: n });
    }
    return out;
  });

  // Walk down the requested path, recording what each click produced.
  const rootPath = ['جریان نقدینگی', 'نمادها', 'بازار سهام و حق تقدم', 'بازار اول و دوم (خرد)'];
  for (const seg of rootPath) {
    const before = (await collectVisibleRows(page)).length;
    const st = await ensureExpanded(page, seg);
    report.steps.push({ seg, ...st, rowsBefore: before });
    if (!st.found) {
      report.notes.push(`node not found: ${seg}`);
      break;
    }
    await sleep(900);
    const rows = await collectVisibleRows(page);
    report.steps[report.steps.length - 1].rowsAfter = rows.length;
    report.underCashFlow = report.underCashFlow || [];
    report.underCashFlow.push({
      after: seg,
      rows: rows.slice(0, 250).map((r) => ({ text: r.text, tag: r.tag, cls: r.cls, left: r.left })),
    });
  }

  // The four levels above reveal the branches; the *last* level must also be
  // opened, otherwise حقوقی/حقیقی are never rendered and the probe lies.
  const leafLevel = await ensureExpanded(page, 'بازار اول و دوم (خرد)');
  if (leafLevel.found) {
    await sleep(900);
    report.steps.push({ seg: 'بازار اول و دوم (خرد) [open]', ...leafLevel });
  } else {
    report.notes.push('could not open بازار اول و دوم (خرد) to reveal حقوقی/حقیقی');
  }

  const nowRows = (await collectVisibleRows(page)).map((r) => r.text);
  const norm = nowRows.map((t) => normalizeFa(t));
  report.splitProbe = {
    visibleAfterWalk: norm.slice(0, 250),
    hasBlock: norm.some((t) => /بلوک/.test(t)),
    hasTAL: norm.some((t) => /\bTAL\b|تابلو/i.test(t)),
    hasOffHours: norm.some((t) => /خارج\s*از\s*ساعت|ساعت\s*معاملات/.test(t)),
    hasLegal: norm.some((t) => /حقوقی/.test(t)),
    hasReal: norm.some((t) => /حقیقی/.test(t)),
    hasVolume: norm.some((t) => /حجم/.test(t)),
  };

  // Open حقوقی and list what appears beneath it.
  const legal = await ensureExpanded(page, 'حقوقی');
  if (legal.found) {
    await sleep(1200);
    const rows = await collectVisibleRows(page);
    report.splitProbe.underLegal = rows.slice(0, 300).map((r) => ({ text: r.text, tag: r.tag, cls: r.cls, left: r.left }));
    report.splitProbe.legalVariablesPresent = cfg.VARIABLES_FA.filter((v) =>
      rows.some((r) => looseKey(r.text).includes(looseKey(v)))
    );
    report.splitProbe.legalExtraVariables = rows
      .map((r) => r.text)
      .filter((t) => /حجم|تعداد|ارزش/.test(t))
      .filter((t) => !cfg.VARIABLES_FA.some((v) => looseKey(t).includes(looseKey(v))))
      .slice(0, 20);
  } else {
    report.notes.push('حقوقی not found under بازار اول و دوم (خرد)');
  }

  // Where would symbols go? Record the input candidates.
  report.symbolInputs = await page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.disabled;
    };
    return Array.from(document.querySelectorAll('input, textarea'))
      .filter(vis)
      .slice(0, 20)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.type,
        id: el.id,
        placeholder: el.getAttribute('placeholder'),
        ariaLabel: el.getAttribute('aria-label'),
        cls: String(el.className || '').slice(0, 60),
      }));
  });

  // Export button candidates and the frequency control.
  report.controls = await page.evaluate(() => {
    const txt = (el) => (el.innerText || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    return {
      buttons: Array.from(document.querySelectorAll('button, [role="button"], a.btn, .btn'))
        .filter(vis)
        .map(txt)
        .filter(Boolean)
        .slice(0, 40),
      selects: Array.from(document.querySelectorAll('mat-select, [role="combobox"], select, .ng-select'))
        .filter(vis)
        .map(txt)
        .slice(0, 20),
    };
  });

  ensureDir(cfg.DISCOVER_DIR);
  return report;
}

module.exports = {
  injectPageApi,
  api,
  waitFor,
  checkStopConditions,
  attachDialogGuard,
  openSite,
  expandNode,
  walkPath,
  collectVisibleRows,
  ensureExpanded,
  discover,
  discoverAfterLoad,
  STOP_PATTERNS,
};
