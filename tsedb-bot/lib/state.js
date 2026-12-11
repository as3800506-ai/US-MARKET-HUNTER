'use strict';

const path = require('path');
const cfg = require('./config');
const { readJsonSafe, writeJsonAtomic, log } = require('./util');

/**
 * state.json lives in the project folder (not in out/) so that deleting the
 * output folder always means "start over".
 *
 * Shape:
 * {
 *   version, status: "running" | "stopped" | "finished",
 *   startedAt, updatedAt, finishedAt,
 *   counts: { ok, failed, skipped, pending },
 *   stopReason, stopDetail,
 *   batches: { "1": {status, file, bytes, symbols, startedAt, endedAt, ...} },
 *   misses: [ ... ]
 * }
 */
function emptyState(allBatches, symbols) {
  return {
    version: 1,
    status: 'running',
    startedAt: null,
    updatedAt: null,
    finishedAt: null,
    totalBatches: allBatches.length,
    totalSymbols: symbols.length,
    counts: { ok: 0, failed: 0, skipped: 0, pending: allBatches.length },
    stopReason: null,
    stopDetail: null,
    batches: {},
    misses: [],
  };
}

class StateStore {
  constructor(file = cfg.STATE_FILE) {
    this.file = file;
    this.data = null;
  }

  /** Load existing state, or `null` if there is none. */
  load() {
    const data = readJsonSafe(this.file);
    if (!data) return null;
    if (!data.batches || typeof data.batches !== 'object') return null;
    this.data = data;
    return data;
  }

  save() {
    if (!this.data) throw new Error('StateStore.save before init');
    this.data.updatedAt = new Date().toISOString();
    writeJsonAtomic(this.file, this.data);
  }

  init(allBatches, symbols, { fresh = false } = {}) {
    const existing = this.load();
    if (existing && !fresh) {
      // Recreate any batch entry that is missing (e.g. brand new symbol file).
      for (const b of allBatches) {
        const key = String(b.index);
        if (!existing.batches[key]) {
          existing.batches[key] = { status: 'pending', symbols: b.symbols };
        }
      }
      this.data = existing;
      log(`state.json loaded: ${path.basename(this.file)} (status=${existing.status})`);
      this.recount(allBatches);
      return this.data;
    }

    const data = emptyState(allBatches, symbols);
    for (const b of allBatches) {
      data.batches[String(b.index)] = { status: 'pending', symbols: b.symbols };
    }
    data.startedAt = new Date().toISOString();
    this.data = data;
    this.save();
    log(`state.json created: ${path.basename(this.file)}`);
    return data;
  }

  recount(allBatches) {
    const counts = { ok: 0, failed: 0, skipped: 0, pending: 0 };
    for (const b of allBatches) {
      const entry = this.data.batches[String(b.index)] || { status: 'pending' };
      const s = entry.status || 'pending';
      if (counts[s] === undefined) counts.pending++;
      else counts[s]++;
    }
    this.data.counts = counts;
    this.data.totalBatches = allBatches.length;
    return counts;
  }

  get(index) {
    return this.data.batches[String(index)] || null;
  }

  set(index, patch) {
    const key = String(index);
    this.data.batches[key] = Object.assign({}, this.data.batches[key] || {}, patch);
    this.save();
    return this.data.batches[key];
  }

  addMiss(entry) {
    if (!this.data.misses.some((m) => m.symbol === entry.symbol && m.batch === entry.batch)) {
      this.data.misses.push(entry);
      this.save();
    }
  }

  isDone(index) {
    const b = this.get(index);
    return !!b && b.status === 'ok';
  }

  markStopped(reason, detail) {
    if (!this.data) return;
    this.data.status = 'stopped';
    this.data.stopReason = reason;
    this.data.stopDetail = detail || null;
    this.save();
  }

  markFinished() {
    if (!this.data) return;
    this.data.status = 'finished';
    this.data.finishedAt = new Date().toISOString();
    this.data.stopReason = null;
    this.data.stopDetail = null;
    this.save();
  }
}

module.exports = { StateStore };
