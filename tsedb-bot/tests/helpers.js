'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

/** Build a TSE-shaped CSV: header `تاریخ,ارزش خرید_<sym>,...`, plus data rows. */
function makeTseCsv(symbols, variables, rows = 3, opts = {}) {
  const cols = ['تاریخ'];
  for (const s of symbols) for (const v of variables) cols.push(`${v}_${s}`);
  const lines = [cols.join(',')];
  for (let r = 0; r < rows; r++) {
    const cells = ['1405/09/' + String(10 + r).padStart(2, '0')];
    for (let c = 1; c < cols.length; c++) cells.push(String(1000 + r * 7 + c));
    lines.push(cells.join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

function tmpDir(prefix = 'tsedb-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Point config at a temp workspace. Must be called BEFORE requiring modules
 * that read config at load time.
 */
function useTempConfig(dir) {
  process.env.TSEDB_OUT = path.join(dir, 'out');
  process.env.TSEDB_INPUT = path.join(dir, 'symbols.txt');
  process.env.TSEDB_STATE = path.join(dir, 'state.json');
  process.env.TSEDB_MISS = path.join(dir, 'miss.txt');
  process.env.TSEDB_REPORT = path.join(dir, '_report.json');
  process.env.TSEDB_LOG = path.join(dir, 'run.log');
  process.env.TSEDB_DOWNLOAD_DIR = path.join(dir, '.downloads');
  process.env.TSEDB_PACE_MIN_MS = '0';
  process.env.TSEDB_PACE_MAX_MS = '0';
  process.env.TSEDB_RETRY_WAIT_MS = '0';
  return dir;
}

function writeSymbolsFile(dir, symbols, { bom = true } = {}) {
  const text = symbols.join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(dir, 'symbols.txt'), (bom ? '\uFEFF' : '') + text, 'utf8');
  return path.join(dir, 'symbols.txt');
}

module.exports = { makeTseCsv, tmpDir, useTempConfig, writeSymbolsFile };
