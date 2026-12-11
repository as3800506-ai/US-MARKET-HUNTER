'use strict';

/**
 * Checks the observable contract of a full run:
 *   - the very last stdout line is exactly "FINISHED"
 *   - _report.json exists and is consistent with state.json
 *   - a second run with everything ok does not download anything
 *
 * The browser is replaced by requiring bot.js with stubs patched in, so no
 * Chrome and no network are needed.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { tmpDir, useTempConfig, makeTseCsv, writeSymbolsFile } = require('./helpers');
const DIR = tmpDir();
useTempConfig(DIR);

const SYMBOLS = Array.from({ length: 14 }, (_, i) => `نماد${i + 1}`);
writeSymbolsFile(DIR, SYMBOLS);

const cfg = require('../lib/config');
const { StateStore } = require('../lib/state');
const { makeBatches } = require('../lib/batches');
const runner = require('../lib/runner');
const bot = require('../bot');

const BATCHES = makeBatches(SYMBOLS, 12); // 12 + 2

test('full run leaves state finished, writes the report, and prints FINISHED last', async () => {
  const state = new StateStore(cfg.STATE_FILE);
  state.init(BATCHES, SYMBOLS, { fresh: true });
  const ctx = { state, allBatches: BATCHES, totalBatches: 2, guard: (fn) => fn(), aborted: false };
  ctx.onMiss = async () => {};

  let n = 0;
  const deps = {
    site: { openSite: async () => {}, checkStopConditions: async () => true },
    wf: {
      selectAllVariables: async () => cfg.VARIABLES_8,
      setFrequencyDaily: async () => true,
      setWidestDateRange: async () => ({ from: '1387/01/01', to: '1405/09/20', source: 'fallback' }),
      selectSymbols: async () => ({ chips: 12 }),
      clickExport: async () => {},
    },
    withDownload: async (c, trigger) => {
      await trigger();
      const i = ++n;
      const f = path.join(DIR, `dl${i}.csv`);
      fs.writeFileSync(f, makeTseCsv(BATCHES[i - 1].symbols, cfg.VARIABLES_FA, 3));
      return f;
    },
    installBatchFile: (d, index) => {
      const t = path.join(cfg.OUT_DIR, `b${String(index).padStart(3, '0')}.csv`);
      fs.mkdirSync(cfg.OUT_DIR, { recursive: true });
      fs.copyFileSync(d, t);
      return t;
    },
    cleanDownloadDir: () => {},
    validateCsv: require('../lib/csv').validateCsv,
  };

  for (const b of BATCHES) await runner.runBatch({}, ctx, b, deps);

  // Capture stdout around finish()
  const chunks = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    chunks.push(String(chunk));
    return true;
  };
  let res;
  try {
    res = bot.finish(state, BATCHES, {});
  } finally {
    process.stdout.write = orig;
  }

  const out = chunks.join('');
  const lines = out.split('\n').filter((l) => l.trim() !== '');
  assert.strictEqual(lines[lines.length - 1], 'FINISHED');
  assert.strictEqual(res.exitCode, 0);

  const report = JSON.parse(fs.readFileSync(cfg.REPORT_FILE, 'utf8'));
  assert.strictEqual(report.status, 'finished');
  assert.strictEqual(report.batches.ok, 2);
  assert.strictEqual(report.batches.pending, 0);

  const saved = new StateStore(cfg.STATE_FILE).load();
  assert.strictEqual(saved.status, 'finished');
});

test('a second run finds nothing to do and still prints FINISHED', async () => {
  const state = new StateStore(cfg.STATE_FILE);
  state.init(BATCHES, SYMBOLS, { fresh: false });
  const pending = BATCHES.filter((b) => (state.get(b.index) || {}).status !== 'ok');
  assert.strictEqual(pending.length, 0, 'no batches should be pending');

  const chunks = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = (c) => {
    chunks.push(String(c));
    return true;
  };
  try {
    bot.finish(state, BATCHES, { nothingToDo: true });
  } finally {
    process.stdout.write = orig;
  }
  const lines = chunks.join('').split('\n').filter((l) => l.trim() !== '');
  assert.strictEqual(lines[lines.length - 1], 'FINISHED');
});
