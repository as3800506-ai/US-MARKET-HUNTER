'use strict';

/**
 * Central configuration.
 *
 * Production paths are the Windows paths given by the user.
 * The TSEDB_* environment variables exist only for offline tests / debugging
 * (see README, "تنظیمات پیشرفته"). They are never required on the user's PC.
 */

const path = require('path');

const PROJECT_DIR = path.resolve(__dirname, '..');

const WIN_BASE = 'C:\\arena_projects';
const WIN_DATA = path.win32.join(WIN_BASE, 'TSETMC-Hunter-clean', 'data', 'local', 'tsedb-bot');

const env = process.env;
function pick(name, fallback) {
  const v = env[name];
  return v && String(v).trim() ? String(v).trim() : fallback;
}

const OUT_DIR = pick('TSEDB_OUT', path.win32.join(WIN_DATA, 'out'));
const INPUT_FILE = pick('TSEDB_INPUT', path.win32.join(WIN_DATA, 'symbols.txt'));

const BATCH_SIZE = 12;
const EXPECTED_SYMBOLS = 837;
const EXPECTED_BATCHES = 70;

/** The two tree branches. Order matters: legal first, then real. */
const TREE_LEGAL = [
  'جریان نقدینگی',
  'نمادها',
  'بازار سهام و حق تقدم',
  'بازار اول و دوم (خرد)',
  'حقوقی',
];
const TREE_REAL = [
  'جریان نقدینگی',
  'نمادها',
  'بازار سهام و حق تقدم',
  'بازار اول و دوم (خرد)',
  'حقیقی',
];

/** The four base variables; each is taken once under حقوقی and once under حقیقی. */
const VARIABLES_FA = ['ارزش خرید', 'ارزش فروش', 'تعداد خرید', 'تعداد فروش'];

/** The eight qualified variables, exactly as reported in bNNN.json. */
const VARIABLES_8 = [
  'ارزش خرید (حقوقی)',
  'ارزش فروش (حقوقی)',
  'تعداد خرید (حقوقی)',
  'تعداد فروش (حقوقی)',
  'ارزش خرید (حقیقی)',
  'ارزش فروش (حقیقی)',
  'تعداد خرید (حقیقی)',
  'تعداد فروش (حقیقی)',
];

module.exports = {
  PROJECT_DIR,
  INPUT_FILE,
  OUT_DIR,
  STATE_FILE: pick('TSEDB_STATE', path.join(PROJECT_DIR, 'state.json')),
  MISS_FILE: pick('TSEDB_MISS', path.join(PROJECT_DIR, 'miss.txt')),
  REPORT_FILE: pick('TSEDB_REPORT', path.join(PROJECT_DIR, '_report.json')),
  RUN_LOG: pick('TSEDB_LOG', path.join(PROJECT_DIR, 'run.log')),
  DOWNLOAD_DIR: pick('TSEDB_DOWNLOAD_DIR', path.join(PROJECT_DIR, '.downloads')),
  ERRORS_DIR: path.join(OUT_DIR, 'errors'),
  DIAG_DIR: path.join(OUT_DIR, 'diagnostics'),
  DISCOVER_DIR: path.join(OUT_DIR, 'discover'),

  CHROME_PATH: pick('TSEDB_CHROME', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'),
  SITE_URL: 'https://www.tse.ir/tsedb/main-page',

  BATCH_SIZE,
  EXPECTED_SYMBOLS,
  EXPECTED_BATCHES,

  TREE_LEGAL,
  TREE_REAL,
  VARIABLES_FA,
  VARIABLES_8,

  FREQUENCY: 'روزانه',

  /** Widest range fallback start date if the site exposes no explicit minimum. */
  FALLBACK_FROM_JALALI: '1387/01/01',

  TIMING: {
    navigationTimeoutMs: 90 * 1000,
    stepTimeoutMs: 20 * 1000,
    optionTimeoutMs: 20 * 1000,
    downloadTimeoutMs: 180 * 1000,
    /** Random pause between two downloads: 20–40 s. */
    paceMinMs: Number(pick('TSEDB_PACE_MIN_MS', 20 * 1000)),
    paceMaxMs: Number(pick('TSEDB_PACE_MAX_MS', 40 * 1000)),
    /** Stop-rule cool-down: 15 min, one retry. */
    retryWaitMs: Number(pick('TSEDB_RETRY_WAIT_MS', 15 * 60 * 1000)),
    retries: 1,
  },
};
