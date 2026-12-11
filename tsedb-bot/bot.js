#!/usr/bin/env node
'use strict';

/**
 * TSEDB bot — downloads per-symbol daily real/legal buy/sell value, count
 * (and volume is explicitly NOT requested) as CSV from the TSE database UI.
 *
 * Modes:
 *   node bot.js --discover     describe the tree and the available splits
 *   node bot.js --batch 1      run a single batch (test)
 *   node bot.js                run all remaining batches
 *
 * Public UI only. No login, no captcha solving, no API calls, no header or
 * proxy changes, no cookies or tokens stored.
 */

const fs = require('fs');
const path = require('path');
const cfg = require('./lib/config');
const { readSymbols } = require('./lib/symbols');
const { makeBatches, batchFileName } = require('./lib/batches');
const { StateStore } = require('./lib/state');
const { RunContext } = require('./lib/run-context');
const { launch, openPage } = require('./lib/browser');
const site = require('./lib/site');
const runner = require('./lib/runner');
const { StopRuleError, UiError } = require('./lib/errors');
const { setupDownloadDir, cleanDownloadDir } = require('./lib/download');
const {
  setLogFile,
  log,
  warn,
  ensureDir,
  writeJsonAtomic,
  writeTextAtomic,
  tehranStamp,
  waitWithLog,
} = require('./lib/util');

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

function parseArgs(argv) {
  const args = { mode: 'all', batch: null, fresh: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--discover') args.mode = 'discover';
    else if (a === '--batch') {
      args.mode = 'batch';
      args.batch = Number(argv[++i]);
    } else if (a.startsWith('--batch=')) {
      args.mode = 'batch';
      args.batch = Number(a.split('=')[1]);
    } else if (a === '--fresh') args.fresh = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--version') args.mode = 'version';
    else {
      warn(`unknown argument ignored: ${a}`);
    }
  }
  return args;
}

function usage() {
  console.log(`
TSEDB bot — TSE database CSV export

  node bot.js --discover     open the tree, print the variable paths and splits
  node bot.js --batch 1      run only batch 1 (test run)
  node bot.js                run all remaining batches
  node bot.js --fresh        ignore state.json and start over (asks nothing)

Files:
  input   ${cfg.INPUT_FILE}
  output  ${cfg.OUT_DIR}
  state   ${cfg.STATE_FILE}
`);
}

/* ------------------------------------------------------------------ *
 * Preflight
 * ------------------------------------------------------------------ */

/**
 * Read and validate the input. Runs before any browser work, so a bad
 * symbols.txt is reported immediately instead of after 70 batches.
 */
function preflight() {
  log('--- preflight ---');
  log(`node ${process.version} on ${process.platform}`);
  log(`project   ${cfg.PROJECT_DIR}`);
  log(`input     ${cfg.INPUT_FILE}`);
  log(`output    ${cfg.OUT_DIR}`);

  if (!fs.existsSync(cfg.INPUT_FILE)) {
    throw new Error(
      `symbols.txt not found: ${cfg.INPUT_FILE}\n` +
        `Create the file with one Persian symbol per line (UTF-8 with BOM).`
    );
  }

  const parsed = readSymbols(cfg.INPUT_FILE);
  log(`symbols   ${parsed.symbols.length} (raw lines ${parsed.rawLineCount}, empty ${parsed.emptyLines})`);
  if (parsed.duplicates.length) {
    warn(`${parsed.duplicates.length} duplicate symbol(s) removed from the list: ${parsed.duplicates.slice(0, 10).join(', ')}`);
  }
  if (parsed.symbols.length !== cfg.EXPECTED_SYMBOLS) {
    warn(`expected ${cfg.EXPECTED_SYMBOLS} symbols, found ${parsed.symbols.length} — 70 batches of 12 assume 837`);
  }
  return parsed;
}

/** Chrome is only needed when we are about to open a browser. */
function checkChrome() {
  log(`chrome    ${cfg.CHROME_PATH}`);
  if (!fs.existsSync(cfg.CHROME_PATH)) {
    throw new Error(
      `Chrome not found: ${cfg.CHROME_PATH}\n` +
        `If Chrome is installed elsewhere, run once with:\n` +
        `  $env:TSEDB_CHROME="C:\\full\\path\\to\\chrome.exe"; node bot.js`
    );
  }
}

/* ------------------------------------------------------------------ *
 * Discover mode
 * ------------------------------------------------------------------ */

async function runDiscover() {
  log('=== mode: --discover (nothing will be downloaded) ===');
  checkChrome();
  const browser = await launch();
  let page;
  try {
    page = await openPage(browser);
    const ctx = new RunContext({ page, state: null, phase: 'discover' });
    ctx.dialogs = site.attachDialogGuard(page);
    ctx.download = await setupDownloadDir(browser).catch((e) => {
      warn(`download dir unavailable in discover mode: ${e.message}`);
      return null;
    });
    await site.injectPageApi(page);

    const report = await site.discover(page, ctx);
    ensureDir(cfg.DISCOVER_DIR);
    const jsonFile = path.join(cfg.DISCOVER_DIR, 'discover.json');
    writeJsonAtomic(jsonFile, report);

    const txt = [];
    const line = (t = '') => txt.push(t);
    line('='.repeat(64));
    line('TSEDB discovery — what the tree actually looks like');
    line('='.repeat(64));
    line(`generated : ${report.generatedAtTehran}`);
    line(`url       : ${report.url}`);
    line(`title     : ${report.title}`);
    line(`viewport  : ${report.viewport ? report.viewport.w + 'x' + report.viewport.h : '?'}`);
    line('');
    line('--- journey through the tree ---');
    for (const st of report.steps || []) {
      const tag = st.found ? (st.d && st.d.tag ? `<${st.d.tag}>` : 'found') : 'NOT FOUND';
      line(`  ${st.seg.padEnd(28)} ${tag}  rows ${st.rowsBefore} -> ${st.rowsAfter == null ? '?' : st.rowsAfter}${st.open === true ? '  (already expanded)' : ''}`);
    }
    line('');
    line(`--- rows visible under "جریان نقدینگی" (${(report.topLevelRows || []).length} sampled) ---`);
    for (const r of (report.topLevelRows || []).slice(0, 60)) {
      line(`  [${String(r.left).padStart(4)}px] ${r.text}${r.cls ? '   <' + r.tag + '.' + r.cls + '>' : ''}`);
    }
    line('');
    line('--- structure (most common class signatures) ---');
    for (const c of (report.domShape || []).slice(0, 20)) line(`  ${String(c.count).padStart(4)}x  ${c.sel}`);
    line('');
    line('--- tree containers detected ---');
    if (!report.treeCandidates || !report.treeCandidates.length) line('  (none of the known tree selectors matched; see class list above)');
    for (const t of report.treeCandidates || []) line(`  ${t.count}x  ${t.sel}`);
    line('');
    line('--- what is under بازار اول و دوم (خرد) ---');
    const sp = report.splitProbe || {};
    line(`  بلوک (block)          : ${sp.hasBlock ? 'YES' : 'no'}`);
    line(`  TAL / تابلو           : ${sp.hasTAL ? 'YES' : 'no'}`);
    line(`  خارج از ساعت          : ${sp.hasOffHours ? 'YES' : 'no'}`);
    line(`  حقوقی                 : ${sp.hasLegal ? 'YES' : 'no'}`);
    line(`  حقیقی                 : ${sp.hasReal ? 'YES' : 'no'}`);
    line(`  حجم                   : ${sp.hasVolume ? 'present (we do NOT select it)' : 'not offered'}`);
    line('');
    line('--- rows visible at that point ---');
    for (const t of sp.visibleAfterWalk || []) line(`  ${t}`);
    line('');
    line('--- under حقوقی ---');
    for (const r of (sp.underLegal || []).slice(0, 60)) line(`  ${r.text}`);
    line('');
    line(`  our 4 variables found : ${(sp.legalVariablesPresent || []).join(', ') || '(none)'}`);
    line(`  other value/count vars: ${(sp.legalExtraVariables || []).join(', ') || '(none)'}`);
    line('');
    line('--- symbol inputs ---');
    for (const i of report.symbolInputs || []) {
      line(`  <${i.tag}${i.type ? ' type=' + i.type : ''}> id=${i.id || '-'} placeholder="${i.placeholder || '-'}" aria="${i.ariaLabel || '-'}"`);
    }
    line('');
    line('--- buttons / selects on the page ---');
    line(`  buttons: ${(report.controls && report.controls.buttons || []).join(' | ') || '(none)'}`);
    line(`  selects: ${(report.controls && report.controls.selects || []).join(' | ') || '(none)'}`);
    if (report.notes && report.notes.length) {
      line('');
      line('--- notes ---');
      for (const n of report.notes) line(`  ${n}`);
    }
    line('');
    line('Nothing was downloaded. Send this whole output (and out\\discover\\discover.json) back.');
    const txtFile = path.join(cfg.DISCOVER_DIR, 'discover.txt');
    writeTextAtomic(txtFile, txt.join('\n') + '\n');
    console.log('\n' + txt.join('\n') + '\n');
    log(`discover output: ${txtFile}`);
    log(`discover json:   ${jsonFile}`);
  } finally {
    await browser.close().catch(() => {});
  }
}

/* ------------------------------------------------------------------ *
 * Batch mode
 * ------------------------------------------------------------------ */

async function openSession() {
  checkChrome();
  ensureDir(cfg.OUT_DIR);
  ensureDir(cfg.ERRORS_DIR);
  cleanDownloadDir();
  const browser = await launch();
  const page = await openPage(browser);
  const download = await setupDownloadDir(browser);
  await site.injectPageApi(page);
  return { browser, page, download };
}

/**
 * Run one batch with the documented retry policy:
 * a stop rule fires -> evidence saved -> wait 15 min -> retry once -> give up.
 * Validation/UI failures are deterministic, so they stop immediately.
 */
async function runBatchWithRetry(page, ctx, batch) {
  let attempt = 1;
  for (;;) {
    try {
      await runner.runBatch(page, ctx, batch);
      return { ok: true };
    } catch (e) {
      if (e instanceof StopRuleError) {
        log('');
        log(`STOP RULE FIRED: ${e.reason}`);
        log(`  ${e.detail}`);
        if (ctx.lastEvidence && ctx.lastEvidence.screenshot) {
          log(`  screenshot: ${ctx.lastEvidence.screenshot}`);
        }
        if (attempt <= cfg.TIMING.retries) {
          log(`  waiting 15 minutes, then retrying batch ${batch.index} once (attempt ${attempt + 1})`);
          await waitWithLog(cfg.TIMING.retryWaitMs, 'stop-rule cool-down', ctx);
          attempt++;
          // A blocked/captcha page must not be reused: start from a clean load.
          await page.goto('about:blank').catch(() => {});
          cleanDownloadDir();
          continue;
        }
        return { ok: false, fatal: true, reason: e.reason, detail: e.detail };
      }
      if (e instanceof UiError) {
        log('');
        log(`BATCH FAILED: ${e.message}`);
        if (e.detail) log(`  detail: ${e.detail.slice(0, 1000)}`);
        if (ctx.lastEvidence && ctx.lastEvidence.screenshot) {
          log(`  screenshot: ${ctx.lastEvidence.screenshot}`);
        }
        return { ok: false, fatal: true, reason: e.message, detail: e.detail };
      }
      // Unknown error: report and keep the run resumable.
      log(`UNEXPECTED ERROR in batch ${batch.index}: ${e.stack || e.message}`);
      return { ok: false, fatal: true, reason: 'unexpected-error', detail: e.message };
    }
  }
}

async function runBatches(args) {
  const parsed = preflight();
  const batches = makeBatches(parsed.symbols, cfg.BATCH_SIZE);
  log(`batches   ${batches.length} of max ${cfg.BATCH_SIZE} symbols (last: ${batches[batches.length - 1].symbols.length})`);

  const state = new StateStore(cfg.STATE_FILE);
  state.init(batches, parsed.symbols, { fresh: args.fresh });

  // Select the work list *before* running, so a restart never re-does ok batches.
  let work;
  if (args.mode === 'batch') {
    const b = batches.find((x) => x.index === args.batch);
    if (!b) throw new Error(`batch ${args.batch} does not exist (1..${batches.length})`);
    const st = (state.get(b.index) || {}).status;
    if (st === 'ok' && !args.fresh) {
      log(`batch ${b.index} is already ok (b${String(b.index).padStart(3, '0')}.csv) — nothing to do`);
      return finish(state, batches, { nothingToDo: true });
    }
    work = [b];
  } else {
    work = batches.filter((b) => {
      const st = (state.get(b.index) || {}).status;
      return st !== 'ok' && st !== 'skipped';
    });
    const previouslyFailed = work.filter((b) => (state.get(b.index) || {}).status === 'failed');
    if (previouslyFailed.length) {
      warn(`${previouslyFailed.length} previously failed batch(es) will be retried: ${previouslyFailed.map((b) => b.index).join(', ')}`);
    }
    log(`resume: ${batches.length - work.length} batch(es) already ok/skipped, ${work.length} to go`);
    if (work.length === 0) {
      log('nothing left to download');
      return finish(state, batches, { nothingToDo: true });
    }
  }

  const session = await openSession();
  const ctx = new RunContext({ page: session.page, state, phase: args.mode });
  ctx.dialogs = site.attachDialogGuard(session.page);
  ctx.download = session.download;
  ctx.allBatches = batches;
  ctx.totalBatches = batches.length;
  ctx.batchProgress = 1;
  // A symbol reported missing by the picker is recorded; the CSV header check
  // is the authoritative source and runs after the download.
  ctx.onMiss = async (symbol) => state.addMiss({ symbol, batch: null, at: new Date().toISOString() });

  let fatal = null;

  const onSigint = async () => {
    log('Ctrl+C — saving state and closing the browser...');
    ctx.aborted = true;
    try {
      state.markStopped('user-interrupt', 'Ctrl+C');
    } catch (_) {}
    await session.browser.close().catch(() => {});
    log('stopped by user. state.json is saved; run node bot.js to resume.');
    process.exit(130);
  };
  process.on('SIGINT', onSigint);

  try {
    for (let i = 0; i < work.length; i++) {
      const batch = work[i];
      if (ctx.aborted) break;
      // Pace is between downloads: never before the first one.
      if (i > 0) await runner.pace(ctx, ctx);

      ctx.batchProgress = i + 1;
      const res = await runBatchWithRetry(session.page, ctx, batch);
      if (!res.ok) {
        fatal = res;
        break;
      }
    }
  } finally {
    process.removeListener('SIGINT', onSigint);
    await session.browser.close().catch(() => {});
  }

  state.recount(batches);
  state.save();

  if (fatal) {
    state.markStopped(fatal.reason || 'error', fatal.detail || '');
    log('');
    log('--- stopped ---');
    log(`reason: ${fatal.reason}`);
    if (fatal.detail) log(`detail: ${fatal.detail}`);
    log(`counts: ${JSON.stringify(state.data.counts)}`);
    log('state.json saved. Fix the cause, then run node bot.js to resume.');
    return { exitCode: 2 };
  }

  if (ctx.aborted) return { exitCode: 130 };
  return finish(state, batches, {});
}

/* ------------------------------------------------------------------ *
 * Finish
 * ------------------------------------------------------------------ */

function finish(state, batches, opts = {}) {
  state.recount(batches);

  const perBatch = {};
  for (const b of batches) {
    const e = state.get(b.index) || {};
    perBatch[String(b.index)] = {
      status: e.status || 'pending',
      file: e.file || batchFileName(b.index, 'csv'),
      bytes: e.bytes == null ? null : e.bytes,
      rows: e.rows == null ? null : e.rows,
      symbols: (e.symbols || b.symbols).length,
      error: e.error || null,
    };
  }

  const counts = { ok: 0, failed: 0, skipped: 0, pending: 0 };
  for (const k of Object.keys(perBatch)) counts[perBatch[k].status] = (counts[perBatch[k].status] || 0) + 1;

  const misses = (state.data.misses || []).map((m) => m.symbol);
  const finishedAt = new Date();

  const report = {
    status: counts.pending === 0 ? 'finished' : 'incomplete',
    finishedAt: finishedAt.toISOString(),
    finishedAtTehran: tehranStamp(finishedAt),
    startedAt: state.data.startedAt,
    batches: { total: batches.length, ...counts },
    symbols: {
      total: batches.reduce((n, b) => n + b.symbols.length, 0),
      ok: batches
        .filter((b) => (perBatch[String(b.index)] || {}).status === 'ok')
        .reduce((n, b) => n + b.symbols.length, 0),
      missing: misses.length,
    },
    variables: cfg.VARIABLES_8,
    frequency: cfg.FREQUENCY,
    misses,
    missDetails: state.data.misses || [],
    files: Object.keys(perBatch).length,
    perBatch,
    outputDir: cfg.OUT_DIR,
    inputFile: cfg.INPUT_FILE,
    nothingToDo: !!opts.nothingToDo,
  };

  writeJsonAtomic(cfg.REPORT_FILE, report);

  // miss.txt: one symbol per line, plus the batch it was missing from.
  if (misses.length) {
    const lines = (state.data.misses || []).map((m) => (m.batch ? `${m.symbol}\t( batch ${m.batch} )` : m.symbol));
    writeTextAtomic(cfg.MISS_FILE, lines.join('\r\n') + '\r\n');
    log(`miss.txt written: ${misses.length} symbol(s)`);
  } else {
    writeTextAtomic(cfg.MISS_FILE, '');
    log('miss.txt written: no missing symbols');
  }

  log('');
  log('--- summary ---');
  log(`ok=${counts.ok} failed=${counts.failed} skipped=${counts.skipped} pending=${counts.pending}`);
  log(`report: ${cfg.REPORT_FILE}`);

  if (counts.pending > 0) {
    log('not all batches reached a final status; run node bot.js again to continue');
  } else {
    log(`finished at ${report.finishedAtTehran}`);
  }

  state.markFinished();

  // The last console line is exactly FINISHED, in every finish path.
  console.log('FINISHED');
  return { exitCode: 0 };
}

/* ------------------------------------------------------------------ *
 * main
 * ------------------------------------------------------------------ */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureDir(cfg.OUT_DIR);
  setLogFile(cfg.RUN_LOG);
  log(`=== tsedb-bot ${new Date().toISOString()} mode=${args.mode}${args.batch ? ' batch=' + args.batch : ''} ===`);

  if (args.help) {
    usage();
    return;
  }
  if (args.mode === 'version') {
    console.log(require('./package.json').version);
    return;
  }

  if (args.mode === 'discover') {
    await runDiscover();
    log('discover finished (no download)');
    return;
  }

  const res = await runBatches(args);
  if (res && res.exitCode) process.exitCode = res.exitCode;
}

if (require.main === module) {
  main().catch(async (e) => {
    log('');
    log('FATAL (outside the per-batch handling):');
    if (e instanceof StopRuleError) {
      log(`stop reason: ${e.reason}`);
      log(e.detail || '');
    } else {
      log(e && e.message ? e.message : String(e));
      if (e && e.stack && process.env.TSEDB_DEBUG) log(e.stack);
    }
    log('');
    try {
      if (fs.existsSync(cfg.STATE_FILE)) {
        log(`state.json is saved (${cfg.STATE_FILE}); fix the cause and run the same command again to resume.`);
      } else {
        log('Nothing was downloaded. Fix the cause and run the same command again.');
      }
    } catch (_) {}
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, finish, runBatches, main };
