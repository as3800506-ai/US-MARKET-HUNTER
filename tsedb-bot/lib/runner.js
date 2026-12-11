'use strict';

const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const wf = require('./workflow');
const site = require('./site');
const { StopRuleError, UiError } = require('./errors');
const { validateCsv } = require('./csv');
const { batchFileName, assertWithinSiteLimit } = require('./batches');
const { withDownload, installBatchFile, cleanDownloadDir } = require('./download');
const { log, randInt, writeJsonAtomic, tehranStamp, waitWithLog } = require('./util');

/* ------------------------------------------------------------------ *
 * Batch manifests
 * ------------------------------------------------------------------ */

function writeManifest(index, fields) {
  const file = path.join(cfg.OUT_DIR, batchFileName(index, 'json'));
  const manifest = {
    batch: index,
    file: batchFileName(index, 'csv'),
    symbols: fields.symbols,
    symbolCount: fields.symbols.length,
    variables: cfg.VARIABLES_8,
    variableCount: cfg.VARIABLES_8.length,
    cells: fields.symbols.length * cfg.VARIABLES_8.length,
    frequency: cfg.FREQUENCY,
    dateFrom: fields.dateFrom || null,
    dateTo: fields.dateTo || null,
    startedAt: fields.startedAt || null,
    endedAt: fields.endedAt || null,
    startedAtTehran: fields.startedAtTehran || null,
    endedAtTehran: fields.endedAtTehran || null,
    bytes: fields.bytes == null ? null : fields.bytes,
    status: fields.status,
    validation: fields.validation || null,
    error: fields.error || null,
  };
  writeJsonAtomic(file, manifest);
  return file;
}

/* ------------------------------------------------------------------ *
 * One batch
 * ------------------------------------------------------------------ */

/**
 * Prepare the form for a batch from scratch (page is reloaded between batches:
 * a stale selection is the most likely cause of silently wrong exports).
 */
async function prepareForm(page, ctx, symbols, deps = { site, wf }) {
  await deps.site.openSite(page, ctx);
  await deps.wf.selectAllVariables(page, ctx);
  await deps.wf.setFrequencyDaily(page, ctx);
  const range = await deps.wf.setWidestDateRange(page, ctx);
  assertWithinSiteLimit(symbols.length);
  const summary = await deps.wf.selectSymbols(page, symbols, ctx);
  return { range, summary };
}

async function runBatch(page, ctx, batch, depsOverride) {
  const deps = depsOverride || {
    site,
    wf,
    withDownload,
    installBatchFile,
    cleanDownloadDir,
    validateCsv,
  };
  const index = batch.index;
  const symbols = batch.symbols;
  const startedAt = new Date();
  log('');
  log(`=== batch ${index}/${ctx.totalBatches} — ${symbols.length} symbols (${symbols.length * cfg.VARIABLES_8.length} cells) ===`);
  log(`symbols: ${symbols.join(', ')}`);

  writeManifest(index, {
    symbols,
    status: 'running',
    startedAt: startedAt.toISOString(),
    startedAtTehran: tehranStamp(startedAt),
  });

  deps.cleanDownloadDir();

  // A leftover CSV from a previous failed attempt must not survive next to a
  // manifest that says "failed" — someone would eventually use it by mistake.
  const stale = path.join(cfg.OUT_DIR, batchFileName(index, 'csv'));
  try {
    if (fs.existsSync(stale)) {
      const st = ctx.state && ctx.state.get ? ctx.state.get(index) : null;
      if (!st || st.status !== 'ok') {
        fs.unlinkSync(stale);
        log(`  removed stale ${batchFileName(index, 'csv')} from a previous failed attempt`);
      }
    }
  } catch (_) {}

  try {
    await ctx.guard(async () => {
      await checkDialogs(ctx);
      const prep = await prepareForm(page, ctx, symbols, deps);
      log(`  form ready (dates ${prep.range.from} .. ${prep.range.to}, source=${prep.range.source})`);
      await deps.site.checkStopConditions(page, `batch-${index}-before-download`);

      const downloaded = await deps.withDownload(ctx, async () => {
        await deps.wf.clickExport(page, ctx);
      });

      const target = deps.installBatchFile(downloaded, index);
      const bytes = fs.statSync(target).size;
      const text = fs.readFileSync(target, 'utf8');
      const validation = deps.validateCsv(text, symbols);
      const endedAt = new Date();

      // Record symbols the site did not return, even when the batch then fails:
      // they are "not found" either way and the user wants them in miss.txt.
      if (validation.info && validation.info.missingSymbols && validation.info.missingSymbols.length) {
        for (const s of validation.info.missingSymbols) {
          ctx.state.addMiss({ symbol: s, batch: index, at: endedAt.toISOString() });
        }
        log(`  symbol(s) not returned by the site: ${validation.info.missingSymbols.join(', ')}`);
      }

      if (!validation.ok) {
        log(`  VALIDATION FAILED for batch ${index}:`);
        for (const e of validation.errors) log(`    - ${e}`);
        await ctx.evidence(`validation_b${String(index).padStart(3, '0')}`);
        ctx.state.set(index, {
          status: 'failed',
          file: batchFileName(index, 'csv'),
          bytes,
          endedAt: endedAt.toISOString(),
          error: validation.errors.join(' | '),
          validation: validation.info,
        });
        writeManifest(index, {
          symbols,
          status: 'failed',
          startedAt: startedAt.toISOString(),
          startedAtTehran: tehranStamp(startedAt),
          endedAt: endedAt.toISOString(),
          endedAtTehran: tehranStamp(endedAt),
          bytes,
          validation: { ok: false, errors: validation.errors, info: validation.info },
          error: validation.errors.join(' | '),
        });
        throw new UiError(`batch ${index} failed validation`, validation.errors.join(' | '));
      }

      ctx.state.set(index, {
        status: 'ok',
        file: batchFileName(index, 'csv'),
        bytes,
        rows: validation.info.dataRows,
        columns: validation.info.headerCells,
        endedAt: endedAt.toISOString(),
        error: null,
        validation: { ok: true, info: validation.info },
      });
      writeManifest(index, {
        symbols,
        status: 'ok',
        startedAt: startedAt.toISOString(),
        startedAtTehran: tehranStamp(startedAt),
        endedAt: endedAt.toISOString(),
        endedAtTehran: tehranStamp(endedAt),
        bytes,
        validation: { ok: true, info: validation.info },
      });
      ctx.state.recount(ctx.allBatches);
      ctx.state.save();
      log(`  batch ${index} OK — ${batchFileName(index, 'csv')} ${bytes} bytes, ${validation.info.dataRows} rows, ${validation.info.headerCells} columns`);
    }, `batch_${index}`);
  } catch (e) {
    if (e instanceof StopRuleError || e instanceof UiError) throw e;
    // Anything else during a batch is also treated as a batch failure.
    const endedAt = new Date();
    ctx.state.set(index, {
      status: 'failed',
      endedAt: endedAt.toISOString(),
      error: e.message,
    });
    writeManifest(index, {
      symbols,
      status: 'failed',
      startedAt: startedAt.toISOString(),
      startedAtTehran: tehranStamp(startedAt),
      endedAt: endedAt.toISOString(),
      endedAtTehran: tehranStamp(endedAt),
      error: e.message,
    });
    throw new UiError(`batch ${index} error: ${e.message}`, e.stack || '');
  }
}

async function checkDialogs(ctx) {
  const d = ctx.dialogs;
  if (!d || !d.length) return;
  const last = d[d.length - 1];
  throw new StopRuleError(
    'unexpected-dialog',
    `${last.type}: ${last.message}`
  );
}

/** Random 20–40 s pause between downloads, as required. */
async function pace(ctx, context) {
  const ms = randInt(cfg.TIMING.paceMinMs, cfg.TIMING.paceMaxMs);
  log(`pausing ${(ms / 1000).toFixed(1)} s before the next download`);
  await waitWithLog(ms, 'pace', ctx);
}

/* ------------------------------------------------------------------ *
 * Whole run
 * ------------------------------------------------------------------ */

async function runAll(page, ctx, batches) {
  const pending = batches.filter((b) => ctx.state.isDone(b.index) === false && !(ctx.state.get(b.index) || {}).failed);
  const skipped = batches.filter((b) => (ctx.state.get(b.index) || {}).status === 'skipped');
  log('');
  log(`batches: total=${batches.length} pending=${pending.length} ok=${ctx.state.data.counts.ok} failed=${ctx.state.data.counts.failed} skipped=${skipped.length}`);

  if (pending.length === 0) {
    log('nothing pending — every batch is already ok/failed/skipped');
    return;
  }

  let first = true;
  for (const batch of pending) {
    if (ctx.aborted) break;
    if (!first) await pace(ctx, ctx);
    first = false;
    await runBatch(page, ctx, batch);
  }
}

module.exports = {
  runBatch,
  runAll,
  prepareForm,
  writeManifest,
  checkDialogs,
  pace,
};
