'use strict';

const path = require('path');
const cfg = require('./config');
const { UiError } = require('./errors');
const { ensureDir, log, warn, sleep, writeJsonAtomic, tehranStamp } = require('./util');
const { checkStopConditions } = require('./site');
const { todayJalali, formatJalali } = require('./jalali');

/* ------------------------------------------------------------------ *
 * Diagnostics
 * ------------------------------------------------------------------ */

/** Dump page structure around a failure so the log alone is enough to fix it. */
async function dumpDiagnostics(page, tag) {
  const safe = String(tag).replace(/[^a-zA-Z0-9._-]+/g, '_');
  const dir = ensureDir(path.join(cfg.DIAG_DIR, safe));
  const data = await page
    .evaluate(() => {
      const vis = (el) => {
        const r = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
      };
      const pick = (sel, map) =>
        Array.from(document.querySelectorAll(sel))
          .filter(vis)
          .slice(0, 300)
          .map(map);
      const txt = (el) => (el.innerText || el.value || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      return {
        url: location.href,
        title: document.title,
        inputs: pick('input, textarea, select', (el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.type || null,
          name: el.name || null,
          id: el.id || null,
          placeholder: el.getAttribute('placeholder'),
          cls: String(el.className || '').slice(0, 80),
          value: (el.value || '').slice(0, 60),
          ariaLabel: el.getAttribute('aria-label'),
        })),
        buttons: pick('button, [role="button"], a.btn, .btn, mat-button, mat-icon-button', (el) => ({
          tag: el.tagName.toLowerCase(),
          text: txt(el),
          cls: String(el.className || '').slice(0, 80),
          ariaLabel: el.getAttribute('aria-label'),
          title: el.getAttribute('title'),
          disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
        })),
        checkboxes: pick('mat-checkbox, [role="checkbox"], input[type="checkbox"]', (el) => ({
          text: txt(el),
          ariaChecked: el.getAttribute('aria-checked'),
          cls: String(el.className || '').slice(0, 80),
        })),
        selects: pick('mat-select, [role="combobox"], .ng-select, nz-select, select', (el) => ({
          text: txt(el),
          cls: String(el.className || '').slice(0, 80),
          ariaExpanded: el.getAttribute('aria-expanded'),
        })),
        rows: (window.snapshotRows ? window.snapshotRows() : []).slice(0, 250),
        bodyStart: (document.body ? document.body.innerText || '' : '').slice(0, 1500),
      };
    })
    .catch((e) => ({ error: e.message }));

  writeJsonAtomic(path.join(dir, 'state.json'), { savedAtTehran: tehranStamp(), ...data });
  try {
    await page.screenshot({ path: path.join(dir, 'screen.png') });
  } catch (_) {}
  log(`diagnostics written: ${path.join(dir, 'state.json')}`);
  return data;
}

/* ------------------------------------------------------------------ *
 * Tree / variable selection
 * ------------------------------------------------------------------ */

/** Make sure the four sub-nodes of the flow branch are expanded. */
async function openFlowBranch(page, branch /* 'حقوقی' | 'حقیقی' */, ctx) {
  const base = branch === 'حقوقی' ? cfg.TREE_LEGAL : cfg.TREE_REAL;
  // Expand from the root every time: the tree collapses when the form resets.
  for (const seg of base.slice(0, -1)) {
    const res = await page.evaluate((t) => {
      const els = window.findCandidates(t, {});
      if (!els.length) return { ok: false };
      const el = els[0];
      el.scrollIntoView({ block: 'center' });
      el.click();
      return { ok: true, d: window.describe(el) };
    }, seg);
    if (!res.ok) throw new UiError(`tree segment not found: ${seg}`, `while opening ${base.join(' > ')}`);
    await sleep(350);
  }
  await checkStopConditions(page, `tree:${branch}`);

  // The leaf itself (حقوقی / حقیقی) may need a click to reveal variables.
  const leaf = base[base.length - 1];
  const leafRes = await page.evaluate((t) => {
    const els = window.findCandidates(t, {});
    if (!els.length) return { ok: false };
    const el = els[0];
    el.scrollIntoView({ block: 'center' });
    el.click();
    return { ok: true, d: window.describe(el) };
  }, leaf);
  if (!leafRes.ok) throw new UiError(`tree leaf not found: ${leaf}`, `under ${base.slice(0, -1).join(' > ')}`);
  await sleep(800);
  log(`opened tree branch: ${base.join(' > ')} (clicked "${leaf}" -> <${leafRes.d.tag}>)`);
  return true;
}

/**
 * Tick one variable checkbox under the currently open branch.
 * The variable name may appear in the tree or in a right-hand list; we accept
 * either but require the click to be checkable (checkbox/row with checkbox).
 */
async function selectVariable(page, name, ctx) {
  const res = await page.evaluate((n) => {
    const els = window.findCandidates(n, {});
    if (!els.length) return { ok: false, why: 'no element with that text' };
    const tried = [];
    for (const el of els.slice(0, 6)) {
      const cb = window.checkboxNear(el);
      const target = cb || el;
      const before = window.isChecked(target);
      target.scrollIntoView({ block: 'center' });
      target.click();
      const after = window.isChecked(target);
      tried.push({ d: window.describe(el), before, after, hadCheckbox: !!cb });
      if (after === true || after === null) return { ok: true, after, hadCheckbox: !!cb, d: window.describe(el) };
      // It was checked and stayed checked -> fine, leave it selected.
      if (before === true) return { ok: true, after: true, alreadyChecked: true, hadCheckbox: !!cb, d: window.describe(el) };
    }
    return { ok: false, why: 'found elements but none could be checked', tried };
  }, name);

  if (!res.ok) {
    await dumpDiagnostics(page, `variable_${name}`);
    throw new UiError(
      `could not select variable "${name}"`,
      JSON.stringify(res.tried || res.why).slice(0, 800)
    );
  }
  log(`  variable selected: ${name}${res.alreadyChecked ? ' (already checked)' : ''}`);
  await sleep(250);
  return res;
}

/** Read back which variables look selected (aria-checked / checkbox state). */
async function readSelectedVariables(page) {
  return page.evaluate((names) => {
    const out = [];
    for (const name of names) {
      const els = window.findCandidates(name, {});
      let state = 'not-found';
      for (const el of els.slice(0, 4)) {
        const cb = window.checkboxNear(el);
        const v = window.isChecked(cb || el);
        if (v === true) {
          state = 'checked';
          break;
        }
        if (v === false) state = 'unchecked';
      }
      out.push({ name, state });
    }
    return out;
  }, cfg.VARIABLES_FA);
}

/** Select all 8 variables: 4 under حقوقی then 4 under حقیقی. */
async function selectAllVariables(page, ctx) {
  const plan = [
    { branch: 'حقوقی' },
    { branch: 'حقیقی' },
  ];
  const selected = [];
  for (const step of plan) {
    await openFlowBranch(page, step.branch, ctx);
    for (const v of cfg.VARIABLES_FA) {
      await selectVariable(page, v, ctx);
      selected.push(`${v} (${step.branch})`);
    }
  }
  // Verify what the DOM says, log it, and fail loudly if nothing looks ticked.
  const states = await readSelectedVariables(page);
  log(`  variable state check: ${states.map((s) => `${s.name}=${s.state}`).join(', ')}`);

  const checked = states.filter((s) => s.state === 'checked').length;
  if (checked === 0) {
    await dumpDiagnostics(page, 'variables_not_checked');
    throw new UiError(
      'after clicking all 8 variables, none reads as checked',
      'The tree may use a different selection mechanism (e.g. a "add to selection" button, or rows are added to a list on the right).'
    );
  }
  if (checked !== cfg.VARIABLES_FA.length) {
    warn(`only ${checked}/${cfg.VARIABLES_FA.length} variables read back as checked; continuing (the site may use a list instead of checkboxes)`);
  }
  return selected;
}

/* ------------------------------------------------------------------ *
 * Symbols
 * ------------------------------------------------------------------ */

function findSymbolSearchInput() {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const hints = ['نماد', 'جستجو', 'جست‌وجو', 'search', 'symbol'];
  const cands = [];
  for (const el of document.querySelectorAll('input, textarea')) {
    if (!visible(el) || el.disabled || el.readOnly) continue;
    const hay = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''} ${el.id || ''} ${el.name || ''}`;
    const n = window.loose(hay);
    let score = 0;
    for (const h of hints) if (n.includes(window.loose(h))) score += 10;
    if (el.tagName === 'TEXTAREA') score += 5;
    if (score > 0) cands.push({ el, score });
  }
  cands.sort((a, b) => b.score - a.score);
  return cands.map((c) => c.el)[0] || null;
}

/**
 * Strategy 1: a textarea/input that takes many symbols at once.
 * Strategy 2: a search box: type one symbol, wait for the dropdown, click the option.
 * Strategy 3: a filterable list of checkboxes.
 * The strategy that succeeded for batch 1 is reused for the rest of the run.
 */
async function clearSymbolSelection(page, ctx) {
  // Prefer an explicit "clear" control.
  const cleared = await page.evaluate(() => {
    const words = ['پاک کردن', 'حذف همه', 'پاک‌سازی', 'clear', 'حذف'];
    for (const w of words) {
      const els = window.findCandidates(w, { allowFull: false });
      for (const el of els.slice(0, 2)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && !el.disabled) {
          el.click();
          return { ok: true, via: window.describe(el) };
        }
      }
    }
    return { ok: false };
  });
  if (cleared.ok) {
    log(`  cleared previous symbols via "${cleared.via.own || cleared.via.text}"`);
    await sleep(400);
    return true;
  }
  // Fall back to removing chips one by one.
  const chips = await page.evaluate(() => {
    const sel = 'mat-chip, .chip, .tag, .selected-item, [class*="chip"]';
    const els = Array.from(document.querySelectorAll(sel)).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    let n = 0;
    for (const el of els) {
      const x = el.querySelector('mat-icon, .close, [class*="close"], button');
      if (x) {
        x.click();
        n++;
      }
    }
    return n;
  });
  if (chips > 0) {
    log(`  removed ${chips} symbol chip(s)`);
    await sleep(400);
    return true;
  }
  return false;
}

async function addSymbolsViaText(page, symbols, inputHandle) {
  const text = symbols.join('\n');
  await inputHandle.click({ clickCount: 3 });
  await inputHandle.evaluate((el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await inputHandle.type(text, { delay: 5 });
  await inputHandle.evaluate((el) => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(400);
  // Many tag inputs need Enter (or comma) to commit an entry.
  const enterCount = Math.min(4, symbols.length + 1);
  for (let i = 0; i < enterCount; i++) {
    await page.keyboard.press('Enter').catch(() => {});
    await sleep(120);
  }
  return true;
}

async function addSymbolsViaSearch(page, symbols, inputHandle, ctx) {
  let added = 0;
  for (const sym of symbols) {
    await inputHandle.click({ clickCount: 3 });
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await inputHandle.type(sym, { delay: 25 });
    // Wait for an option that matches the symbol.
    const picked = await (async () => {
      for (let i = 0; i < 25; i++) {
        await sleep(250);
        const r = await page.evaluate((s) => {
          const want = window.loose(s);
          const sel = '[role="option"], mat-option, .dropdown-item, li[class*="item"], .option, .list-group-item, tr[class*="row"], mat-list-item';
          const all = Array.from(document.querySelectorAll(sel)).filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
          for (const el of all) {
            const t = window.loose(window.fullText(el));
            if (t === want || t.startsWith(want)) {
              const d = window.describe(el);
              el.click();
              return { ok: true, d };
            }
          }
          return { ok: false, count: all.length, sample: all.slice(0, 5).map((e) => window.fullText(e).slice(0, 40)) };
        }, sym);
        if (r.ok) return r;
      }
      return { ok: false };
    })();
    if (picked.ok) {
      added++;
      log(`  symbol added: ${sym}`);
      await sleep(300);
    } else {
      warn(`  symbol not found in the picker: ${sym}`);
      await ctx.onMiss(sym);
      await inputHandle.click({ clickCount: 3 });
      await page.keyboard.press('Backspace');
    }
  }
  return added;
}

async function selectSymbols(page, symbols, ctx) {
  await clearSymbolSelection(page, ctx);

  const handle = await page.evaluateHandle(findSymbolSearchInput).catch(() => null);
  const el = handle && handle.asElement();
  if (!el) {
    await dumpDiagnostics(page, 'symbol_picker');
    throw new UiError(
      'no symbol search/add input found',
      'The symbol picker may be behind a tab, a modal or a different label. See out\\diagnostics\\symbol_picker\\state.json'
    );
  }
  const meta = await el.evaluate((n) => ({
    tag: n.tagName.toLowerCase(),
    placeholder: n.getAttribute('placeholder'),
    id: n.id,
    cls: String(n.className || '').slice(0, 60),
  }));
  log(`  symbol input: <${meta.tag}> id=${meta.id || '-'} placeholder="${meta.placeholder || '-'}"`);

  const strategy = ctx.symbolStrategy || (meta.tag === 'textarea' ? 'text' : 'search');
  if (strategy === 'text') {
    await addSymbolsViaText(page, symbols, el);
    log(`  pasted ${symbols.length} symbols into the input`);
  } else {
    const n = await addSymbolsViaSearch(page, symbols, el, ctx);
    log(`  added ${n}/${symbols.length} symbols via search`);
  }
  ctx.symbolStrategy = strategy;
  await sleep(600);

  // Read back how many are attached, when the UI shows a counter/chips.
  const summary = await page.evaluate(() => {
    const chips = document.querySelectorAll('mat-chip, .chip, .tag, [class*="chip"]').length;
    const body = document.body ? document.body.innerText || '' : '';
    const m = body.match(/(\d+)\s*\/\s*100/);
    return { chips, counter: m ? m[1] : null };
  });
  log(`  symbol read-back: chips=${summary.chips}${summary.counter ? ` counter=${summary.counter}/100` : ''}`);

  // Hard check: if the UI exposes a counter, it must equal the batch size.
  // A short selection produces a valid-looking CSV for the wrong symbols,
  // which is worse than failing.
  if (summary.counter != null) {
    const n = Number(summary.counter);
    if (n !== symbols.length) {
      await dumpDiagnostics(page, 'symbol_count_mismatch');
      throw new UiError(
        `symbol selection count mismatch: UI shows ${n}, batch wants ${symbols.length}`,
        'Probably one symbol was not found in the picker or was rejected by the site.'
      );
    }
  } else if (summary.chips > 0 && summary.chips !== symbols.length) {
    warn(`  chip count ${summary.chips} != ${symbols.length} requested; the header check after download is authoritative`);
  }
  return summary;
}

/* ------------------------------------------------------------------ *
 * Frequency + date range
 * ------------------------------------------------------------------ */

async function setFrequencyDaily(page, ctx) {
  // Try a select/combobox first.
  const opened = await page.evaluate(() => {
    const sels = Array.from(document.querySelectorAll('mat-select, [role="combobox"], .ng-select, select, .select, .dropdown'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
    for (const el of sels) {
      const t = window.loose(window.fullText(el));
      if (/تواتر|دوره|فراوان|frequency|روزانه|ماهانه|فصلی/.test(t) || t.length === 0) {
        el.scrollIntoView({ block: 'center' });
        el.click();
        return { ok: true, d: window.describe(el), opened: t };
      }
    }
    return { ok: false, count: sels.length };
  });

  const choose = async () =>
    page.evaluate(() => {
      const opts = Array.from(document.querySelectorAll('[role="option"], mat-option, .dropdown-item, li'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
      for (const el of opts) {
        if (window.loose(window.fullText(el)) === window.loose('روزانه')) {
          el.click();
          return { ok: true, d: window.describe(el) };
        }
      }
      return { ok: false, sample: opts.slice(0, 8).map((e) => window.fullText(e).slice(0, 30)) };
    });

  let picked = opened.ok ? await choose() : { ok: false };
  if (!picked.ok && opened.ok) {
    await sleep(700);
    picked = await choose();
  }
  if (!picked.ok) {
    // Fallback: radio buttons / tabs labelled روزانه.
    const radio = await page.evaluate(() => {
      const els = window.findCandidates('روزانه', {});
      for (const el of els.slice(0, 4)) {
        const cb = window.checkboxNear(el);
        (cb || el).click();
        return { ok: true, d: window.describe(el) };
      }
      return { ok: false };
    });
    if (!radio.ok) {
      await dumpDiagnostics(page, 'frequency');
      throw new UiError('could not set frequency to روزانه', JSON.stringify(opened).slice(0, 400));
    }
    log(`  frequency set to روزانه (radio/row: <${radio.d.tag}>)`);
    return true;
  }
  log(`  frequency set to روزانه (dropdown)`);
  return true;
}

/** Read the offered date bounds, without opening anything we do not understand. */
async function readDateBounds(page) {
  return page.evaluate(() => {
    const out = { inputs: [], mins: [], maxs: [] };
    for (const el of document.querySelectorAll('input')) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const meta = {
        type: el.type,
        placeholder: el.getAttribute('placeholder'),
        id: el.id,
        cls: String(el.className || '').slice(0, 60),
        value: el.value,
        min: el.getAttribute('min'),
        max: el.getAttribute('max'),
      };
      const hay = window.loose(`${meta.placeholder || ''} ${meta.id || ''} ${meta.cls || ''}`);
      if (/تاریخ|date|از|تا/.test(meta.placeholder || '') || /date|تاریخ/.test(hay)) out.inputs.push(meta);
    }
    return out;
  });
}

/**
 * Set the widest range the UI offers.
 * 1. If the date inputs expose min/max, use them.
 * 2. Else, if the picker lists years, use the first/last year with 01/01 and 12/29.
 * 3. Else use the documented fallback start and today.
 */
async function setWidestDateRange(page, ctx) {
  const before = await readDateBounds(page);
  log(`  date inputs found: ${before.inputs.length}`);
  for (const i of before.inputs) {
    log(`    input type=${i.type} placeholder="${i.placeholder || ''}" id=${i.id || '-'} value="${i.value}" min=${i.min} max=${i.max}`);
  }

  const withBounds = before.inputs.filter((i) => i.min && i.max);
  if (withBounds.length) {
    const from = withBounds[0].min;
    const to = withBounds[0].max;
    await setDateInputs(page, from, to);
    log(`  date range set from input bounds: ${from} .. ${to}`);
    return { from, to, source: 'input-min-max' };
  }

  const today = formatJalali(todayJalali());
  const from = cfg.FALLBACK_FROM_JALALI;
  await setDateInputs(page, from, today);
  log(`  date range set (widest available date should be clamped by the site): ${from} .. ${today}`);
  return { from, to: today, source: 'fallback' };
}

/** Fill the two visible date inputs; supports Persian digits and picker popups. */
async function setDateInputs(page, from, to) {
  const filled = await page.evaluate(
    (f, t) => {
      const inputs = Array.from(document.querySelectorAll('input')).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && !el.disabled && !el.readOnly;
      });
      const looksDate = (el) =>
        /date|تاریخ/i.test(el.getAttribute('placeholder') || '') ||
        /date/i.test(el.type) ||
        /date|تاریخ/i.test(String(el.className || '')) ||
        /date/i.test(el.id || '');
      let dateInputs = inputs.filter(looksDate);
      if (dateInputs.length < 2) {
        // take the first two text inputs as a last resort
        const textish = inputs.filter((el) => el.type === 'text' || !el.type);
        dateInputs = textish.slice(0, 2);
      }
      const setVal = (el, v) => {
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
      };
      if (dateInputs.length >= 2) {
        setVal(dateInputs[0], f);
        setVal(dateInputs[1], t);
        return { ok: true, n: dateInputs.length };
      }
      if (dateInputs.length === 1) {
        setVal(dateInputs[0], `${f} - ${t}`);
        return { ok: true, n: 1 };
      }
      return { ok: false, n: 0 };
    },
    from,
    to
  );
  if (!filled.ok) throw new UiError('no date input could be filled', `tried to set ${from} .. ${to}`);

  // Close any date-picker popup that opened on focus.
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(300);

  // Verify at least one input now holds what we typed.
  const check = await page.evaluate(
    (f) => {
      const vals = Array.from(document.querySelectorAll('input')).map((el) => el.value || '');
      return vals.some((v) => v.replace(/\//g, '/').includes(String(f).slice(0, 4)));
    },
    from
  );
  if (!check) warn(`  date input does not show the chosen start date (${from}); the site may reformat it`);
  return filled;
}

/* ------------------------------------------------------------------ *
 * Export
 * ------------------------------------------------------------------ */

const EXPORT_WORDS = ['خروجی اکسل', 'دانلود اکسل', 'دریافت اکسل', 'خروجی', 'دانلود', 'اکسل', 'excel', 'download', 'csv'];

async function clickExport(page, ctx) {
  const res = await page.evaluate((words) => {
    for (const w of words) {
      const els = window.findCandidates(w, { allowFull: false });
      for (const el of els.slice(0, 3)) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') continue;
        const d = window.describe(el);
        el.scrollIntoView({ block: 'center' });
        el.click();
        return { ok: true, word: w, d };
      }
    }
    return { ok: false };
  }, EXPORT_WORDS);

  if (!res.ok) {
    await dumpDiagnostics(page, 'export_button');
    throw new UiError('export/download button not found', 'See out\\diagnostics\\export_button\\state.json');
  }
  log(`  clicked "${res.word}" (<${res.d.tag}> ${res.d.own || res.d.text})`);

  // Some sites ask for a format in a second dialog (Excel vs CSV).
  await sleep(1200);
  const dialog = await page.evaluate(() => {
    const dlg = document.querySelector('mat-dialog-container, .modal, [role="dialog"]');
    if (!dlg) return null;
    const r = dlg.getBoundingClientRect();
    if (r.width <= 0) return null;
    return { text: window.fullText(dlg).slice(0, 300) };
  });
  if (dialog) {
    log(`  dialog after export click: "${dialog.text.slice(0, 160)}"`);
    const csv = await page.evaluate(() => {
      const els = window.findCandidates('CSV', { allowFull: true });
      if (!els.length) return { ok: false };
      els[0].click();
      return { ok: true };
    });
    if (csv.ok) {
      log('  chose CSV format in dialog');
      await sleep(800);
    } else {
      warn('  dialog appeared but no CSV option; leaving it to the default');
    }
  }
  await checkStopConditions(page, 'export-click');
  return res;
}

module.exports = {
  dumpDiagnostics,
  openFlowBranch,
  selectVariable,
  readSelectedVariables,
  selectAllVariables,
  selectSymbols,
  clearSymbolSelection,
  setFrequencyDaily,
  setWidestDateRange,
  setDateInputs,
  readDateBounds,
  clickExport,
  findSymbolSearchInput,
};
