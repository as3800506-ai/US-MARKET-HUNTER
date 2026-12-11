'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

const { tmpDir, useTempConfig } = require('./helpers');
const DIR = tmpDir();
useTempConfig(DIR);

const cfg = require('../lib/config');
const { StateStore } = require('../lib/state');
const { makeBatches } = require('../lib/batches');
const { finish } = require('../bot');

const SYMBOLS = Array.from({ length: 30 }, (_, i) => `س${i + 1}`);
const BATCHES = makeBatches(SYMBOLS, 12); // 12, 12, 6

function stateWith(map) {
  const state = new StateStore(cfg.STATE_FILE);
  state.init(BATCHES, SYMBOLS, { fresh: true });
  for (const [idx, patch] of Object.entries(map)) state.set(Number(idx), patch);
  state.recount(BATCHES);
  state.save();
  return state;
}

test('report counts statuses, lists misses, and finishes state', () => {
  const state = stateWith({
    1: { status: 'ok', file: 'b001.csv', bytes: 100, rows: 5 },
    2: { status: 'failed', error: 'boom' },
    3: { status: 'skipped' },
  });
  state.addMiss({ symbol: 'نمادگمشده', batch: 2, at: '2026-01-01T00:00:00Z' });

  const res = finish(state, BATCHES, {});
  assert.strictEqual(res.exitCode, 0);

  const report = JSON.parse(fs.readFileSync(cfg.REPORT_FILE, 'utf8'));
  assert.strictEqual(report.status, 'finished');
  assert.deepStrictEqual(report.batches, { total: 3, ok: 1, failed: 1, skipped: 1, pending: 0 });
  assert.deepStrictEqual(report.misses, ['نمادگمشده']);
  assert.strictEqual(report.symbols.ok, 12);
  assert.strictEqual(report.symbols.total, 30);
  assert.strictEqual(report.perBatch['2'].status, 'failed');
  assert.strictEqual(report.perBatch['1'].rows, 5);
  assert.deepStrictEqual(report.variables, cfg.VARIABLES_8);
  assert.ok(report.finishedAt);
  assert.ok(report.finishedAtTehran);

  const saved = new StateStore(cfg.STATE_FILE).load();
  assert.strictEqual(saved.status, 'finished');
  assert.ok(saved.finishedAt);

  const miss = fs.readFileSync(cfg.MISS_FILE, 'utf8');
  assert.match(miss, /نمادگمشده/);
});

test('no misses -> miss.txt is empty, not stale', () => {
  fs.writeFileSync(cfg.MISS_FILE, 'STALE\n');
  const state = stateWith({ 1: { status: 'ok' } });
  finish(state, BATCHES, {});
  assert.strictEqual(fs.readFileSync(cfg.MISS_FILE, 'utf8'), '');
});

test('pending batches mark the report incomplete', () => {
  const state = stateWith({ 1: { status: 'ok' } });
  const res = finish(state, BATCHES, {});
  assert.strictEqual(res.exitCode, 0);
  const report = JSON.parse(fs.readFileSync(cfg.REPORT_FILE, 'utf8'));
  assert.strictEqual(report.status, 'incomplete');
  assert.strictEqual(report.batches.pending, 2);
});

test('report is written atomically and is valid JSON on re-read', () => {
  const state = stateWith({});
  finish(state, BATCHES, {});
  const raw = fs.readFileSync(cfg.REPORT_FILE, 'utf8');
  assert.doesNotThrow(() => JSON.parse(raw));
  assert.ok(!fs.existsSync(cfg.REPORT_FILE + '.tmp'));
});
