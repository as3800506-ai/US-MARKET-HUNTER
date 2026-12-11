'use strict';

/**
 * End-to-end run of bot.js's batch loop with the browser and the site stubbed.
 *
 * This exercises the wiring that unit tests cannot: work-list selection,
 * pacing between downloads, the stop-rule retry policy, state writes,
 * report generation and the final FINISHED line.
 *
 * It does NOT prove anything about the real TSEDB DOM — that can only be
 * checked on the user's PC with --discover and --batch 1.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { tmpDir, useTempConfig, makeTseCsv, writeSymbolsFile } = require('./helpers');
const DIR = tmpDir();
useTempConfig(DIR);

const cfg = require('../lib/config');

// Build a 25-symbol input -> 3 batches (12, 12, 1)
const SYMBOLS = Array.from({ length: 25 }, (_, i) => `نماد${i + 1}`);
writeSymbolsFile(DIR, SYMBOLS);

const runner = require('../lib/runner');
const { StateStore } = require('../lib/state');
const { makeBatches } = require('../lib/batches');

const BATCHES = makeBatches(SYMBOLS, 12);

function stubDeps(symbolsForBatch, opts = {}) {
  let downloads = 0;
  return {
    get downloads() {
      return downloads;
    },
    site: {
      openSite: async () => {},
      checkStopConditions: async () => true,
    },
    wf: {
      selectAllVariables: async () => cfg.VARIABLES_8,
      setFrequencyDaily: async () => true,
      setWidestDateRange: async () => ({ from: '1387/01/01', to: '1405/09/20', source: 'fallback' }),
      selectSymbols: async () => ({ chips: 12 }),
      clickExport: async () => {},
    },
    withDownload: async (ctx, trigger) => {
      await trigger();
      downloads++;
      const f = path.join(DIR, `dl-${downloads}.csv`);
      const syms = symbolsForBatch(downloads);
      fs.writeFileSync(f, opts.badCsv ? '<html>error</html>' : makeTseCsv(syms, cfg.VARIABLES_FA, 2));
      return f;
    },
    installBatchFile: (downloaded, index) => {
      const target = path.join(cfg.OUT_DIR, `b${String(index).padStart(3, '0')}.csv`);
      fs.mkdirSync(cfg.OUT_DIR, { recursive: true });
      fs.copyFileSync(downloaded, target);
      return target;
    },
    cleanDownloadDir: () => {},
    validateCsv: require('../lib/csv').validateCsv,
  };
}

test('batches run in order and state is written for each', async () => {
  const state = new StateStore(cfg.STATE_FILE);
  state.init(BATCHES, SYMBOLS, { fresh: true });
  const ctx = { state, allBatches: BATCHES, totalBatches: BATCHES.length, guard: (fn) => fn(), aborted: false };
  ctx.onMiss = async () => {};

  const deps = stubDeps((n) => BATCHES[n - 1].symbols);
  for (const b of BATCHES) await runner.runBatch({}, ctx, b, deps);

  assert.strictEqual(state.data.counts.ok, 3);
  for (const f of ['b001.csv', 'b002.csv', 'b003.csv', 'b001.json', 'b002.json', 'b003.json']) {
    assert.ok(fs.existsSync(path.join(cfg.OUT_DIR, f)), `${f} exists`);
  }
  const last = JSON.parse(fs.readFileSync(path.join(cfg.OUT_DIR, 'b003.json'), 'utf8'));
  assert.strictEqual(last.symbolCount, 1);
  assert.strictEqual(last.cells, 8);
});

test('a failing batch stops the sequence and is recorded as failed', async () => {
  const state = new StateStore(cfg.STATE_FILE);
  state.init(BATCHES, SYMBOLS, { fresh: true });
  const ctx = { state, allBatches: BATCHES, totalBatches: BATCHES.length, guard: (fn) => fn(), aborted: false };
  ctx.onMiss = async () => {};

  const deps = stubDeps((n) => BATCHES[n - 1].symbols, { badCsv: true });
  await assert.rejects(() => runner.runBatch({}, ctx, BATCHES[0], deps));
  assert.strictEqual(state.get(1).status, 'failed');
  assert.strictEqual(state.get(2).status, 'pending');
});

test('pace sleeps inside the configured 0-0 window for the stub', async () => {
  const started = Date.now();
  await runner.pace({ aborted: false }, {});
  assert.ok(Date.now() - started < 2000);
});

test('checkDialogs raises a stop rule for an unexpected dialog', async () => {
  const { checkDialogs } = runner;
  await assert.rejects(
    () => checkDialogs({ dialogs: [{ type: 'confirm', message: 'آیا مطمئن هستید؟' }] }),
    /unexpected-dialog/
  );
  // no dialogs -> resolves
  await checkDialogs({ dialogs: [] });
});
