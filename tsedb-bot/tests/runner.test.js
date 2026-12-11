'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { tmpDir, useTempConfig, makeTseCsv } = require('./helpers');

// config is read at require time -> set env first
const DIR = tmpDir();
useTempConfig(DIR);

const cfg = require('../lib/config');
const runner = require('../lib/runner');
const { StateStore } = require('../lib/state');
const { makeBatches } = require('../lib/batches');
const { RunContext } = require('../lib/run-context');
const { StopRuleError } = require('../lib/errors');

const SYMBOLS = Array.from({ length: 21 }, (_, i) => `نماد${i + 1}`);
const BATCHES = makeBatches(SYMBOLS, 12); // 2 batches: 12 + 9

/** Stub deps: a fake site that always succeeds unless told otherwise. */
function makeDeps(overrides = {}) {
  const calls = { open: 0, exportClicks: 0 };
  const deps = {
    calls,
    site: {
      openSite: async () => {
        calls.open++;
      },
      checkStopConditions: async () => true,
    },
    wf: {
      selectAllVariables: async () => cfg.VARIABLES_8.slice(),
      setFrequencyDaily: async () => true,
      setWidestDateRange: async () => ({ from: '1387/01/01', to: '1405/09/20', source: 'fallback' }),
      selectSymbols: async () => ({ chips: 12, counter: null }),
      clickExport: async () => {
        calls.exportClicks++;
      },
    },
    withDownload: async (ctx, trigger) => {
      await trigger();
      const f = path.join(DIR, 'fake-download.csv');
      fs.writeFileSync(f, makeTseCsv(ctx.__symbols || [], cfg.VARIABLES_FA, 3));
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
    ...overrides,
  };
  return deps;
}

function makeCtx(state) {
  const ctx = new RunContext({ page: {}, state, phase: 'test' });
  ctx.allBatches = BATCHES;
  ctx.totalBatches = BATCHES.length;
  ctx.onMiss = async (s) => state.addMiss({ symbol: s, batch: null, at: new Date().toISOString() });
  // With stub download we need the batch symbols available to the CSV builder.
  return ctx;
}

function freshState() {
  const state = new StateStore(cfg.STATE_FILE);
  state.init(BATCHES, SYMBOLS, { fresh: true });
  return state;
}

test('a successful batch writes bNNN.csv, a manifest and state ok', async () => {
  const state = freshState();
  const ctx = makeCtx(state);
  ctx.__symbols = BATCHES[0].symbols;
  const deps = makeDeps({
    withDownload: async (c, trigger) => {
      await trigger();
      const f = path.join(DIR, 'dl-a.csv');
      fs.writeFileSync(f, makeTseCsv(BATCHES[0].symbols, cfg.VARIABLES_FA, 4));
      return f;
    },
  });

  await runner.runBatch({}, ctx, BATCHES[0], deps);

  const csv = path.join(cfg.OUT_DIR, 'b001.csv');
  const man = path.join(cfg.OUT_DIR, 'b001.json');
  assert.ok(fs.existsSync(csv), 'csv exists');
  assert.ok(fs.existsSync(man), 'manifest exists');

  const m = JSON.parse(fs.readFileSync(man, 'utf8'));
  assert.strictEqual(m.status, 'ok');
  assert.strictEqual(m.symbolCount, 12);
  assert.strictEqual(m.variableCount, 8);
  assert.strictEqual(m.cells, 96);
  assert.deepStrictEqual(m.variables, cfg.VARIABLES_8);
  assert.strictEqual(m.bytes, fs.statSync(csv).size);
  assert.ok(m.startedAt && m.endedAt);
  assert.strictEqual(state.get(1).status, 'ok');
  assert.strictEqual(state.data.counts.ok, 1);
  assert.strictEqual(deps.calls.exportClicks, 1);
});

test('the CSV is stored byte-for-byte unchanged', async () => {
  const state = freshState();
  const ctx = makeCtx(state);
  const payload = '\uFEFF' + makeTseCsv(BATCHES[1].symbols, cfg.VARIABLES_FA, 2);
  const deps = makeDeps({
    withDownload: async (c, trigger) => {
      await trigger();
      const f = path.join(DIR, 'dl-b.csv');
      fs.writeFileSync(f, payload, 'utf8');
      return f;
    },
  });
  await runner.runBatch({}, ctx, BATCHES[1], deps);
  const stored = fs.readFileSync(path.join(cfg.OUT_DIR, 'b002.csv'), 'utf8');
  assert.strictEqual(stored, payload);
});

test('a bad CSV marks the batch failed and throws UiError', async () => {
  const state = freshState();
  const ctx = makeCtx(state);
  const deps = makeDeps({
    withDownload: async (c, trigger) => {
      await trigger();
      const f = path.join(DIR, 'dl-bad.csv');
      fs.writeFileSync(f, '<html><body>خطا</body></html>');
      return f;
    },
  });
  await assert.rejects(() => runner.runBatch({}, ctx, BATCHES[0], deps), /failed validation/);
  assert.strictEqual(state.get(1).status, 'failed');
  const m = JSON.parse(fs.readFileSync(path.join(cfg.OUT_DIR, 'b001.json'), 'utf8'));
  assert.strictEqual(m.status, 'failed');
  assert.match(m.error, /HTML/);
});

test('a symbol missing from the header lands in miss.txt via state', async () => {
  const state = freshState();
  const ctx = makeCtx(state);
  const symbols = BATCHES[0].symbols.slice(0, 11); // one symbol absent
  const deps = makeDeps({
    withDownload: async (c, trigger) => {
      await trigger();
      const f = path.join(DIR, 'dl-miss.csv');
      fs.writeFileSync(f, makeTseCsv(symbols, cfg.VARIABLES_FA, 2));
      return f;
    },
  });
  // This batch fails validation (missing symbol), and the miss is still recorded.
  await assert.rejects(() => runner.runBatch({}, ctx, BATCHES[0], deps), /failed validation/);
  assert.strictEqual(state.data.misses.length, 1);
  assert.strictEqual(state.data.misses[0].symbol, BATCHES[0].symbols[11]);
  assert.strictEqual(state.data.misses[0].batch, 1);
});

test('stop rule from the site aborts the batch and is not swallowed', async () => {
  const state = freshState();
  const ctx = makeCtx(state);
  const deps = makeDeps({
    site: {
      openSite: async () => {
        throw new StopRuleError('http-429', 'too many requests');
      },
      checkStopConditions: async () => true,
    },
  });
  await assert.rejects(
    () => runner.runBatch({}, ctx, BATCHES[0], deps),
    (e) => e instanceof StopRuleError && e.reason === 'http-429'
  );
});

test('state round-trips through disk and keeps unknown batches pending', () => {
  const state = freshState();
  state.set(2, { status: 'failed', error: 'boom' });
  state.save();

  const again = new StateStore(cfg.STATE_FILE);
  again.init(BATCHES, SYMBOLS, { fresh: false });
  assert.strictEqual(again.get(2).status, 'failed');
  assert.strictEqual(again.get(1).status, 'pending');
  const counts = again.recount(BATCHES);
  assert.strictEqual(counts.failed, 1);
  assert.strictEqual(counts.pending, 1);
});

test('state marks stopped with a reason', () => {
  const state = freshState();
  state.markStopped('captcha', 'image captcha appeared');
  const again = new StateStore(cfg.STATE_FILE);
  const d = again.load();
  assert.strictEqual(d.status, 'stopped');
  assert.strictEqual(d.stopReason, 'captcha');
});

test('a stale CSV from a failed attempt is removed before retrying', async () => {
  const state = freshState();
  state.set(1, { status: 'failed', error: 'previous failure' });
  state.save();

  fs.mkdirSync(cfg.OUT_DIR, { recursive: true });
  const stale = path.join(cfg.OUT_DIR, 'b001.csv');
  fs.writeFileSync(stale, 'stale partial data');
  assert.ok(fs.existsSync(stale));

  const ctx = makeCtx(state);
  const deps = makeDeps({
    withDownload: async (c, trigger) => {
      await trigger();
      const f = path.join(DIR, 'dl-retry.csv');
      fs.writeFileSync(f, makeTseCsv(BATCHES[0].symbols, cfg.VARIABLES_FA, 2));
      return f;
    },
  });
  await runner.runBatch({}, ctx, BATCHES[0], deps);

  const now = fs.readFileSync(stale, 'utf8');
  assert.notStrictEqual(now, 'stale partial data', 'stale bytes must be replaced');
  assert.match(now, /^تاریخ|^\uFEFFتاریخ/);
});

test('a CSV belonging to an ok batch is never deleted', async () => {
  const state = freshState();
  state.set(1, { status: 'ok', file: 'b001.csv' });
  state.save();

  fs.mkdirSync(cfg.OUT_DIR, { recursive: true });
  const good = path.join(cfg.OUT_DIR, 'b001.csv');
  const payload = makeTseCsv(BATCHES[0].symbols, cfg.VARIABLES_FA, 1);
  fs.writeFileSync(good, payload);

  const ctx = makeCtx(state);
  const deps = makeDeps({
    // Should not even be called for an ok batch, but if it is, the guard holds.
    withDownload: async (c, trigger) => {
      await trigger();
      const f = path.join(DIR, 'dl2.csv');
      fs.writeFileSync(f, makeTseCsv(BATCHES[0].symbols, cfg.VARIABLES_FA, 1));
      return f;
    },
  });
  await runner.runBatch({}, ctx, BATCHES[0], deps);
  assert.strictEqual(fs.readFileSync(good, 'utf8').length > 0, true);
});
