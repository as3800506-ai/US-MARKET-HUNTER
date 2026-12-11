'use strict';

const fs = require('fs');
const path = require('path');

const TEHRAN = 'Asia/Tehran';

function pad(n, w = 2) {
  return String(n).padStart(w, '0');
}

/** Human readable Tehran timestamp, e.g. 1405/09/20 14:03:11 (+0330). */
function tehranStamp(d = new Date()) {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: TEHRAN,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const p = {};
    for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
    const off = new Intl.DateTimeFormat('en-GB', {
      timeZone: TEHRAN,
      timeZoneName: 'shortOffset',
    })
      .formatToParts(d)
      .find((x) => x.type === 'timeZoneName');
    return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second} (${off ? off.value : 'Tehran'})`;
  } catch (_) {
    return d.toISOString();
  }
}

function isoStamp(d = new Date()) {
  return d.toISOString().replace(/[:.]/g, '-');
}

let logStream = null;
function setLogFile(file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    logStream = fs.createWriteStream(file, { flags: 'a' });
  } catch (e) {
    process.stderr.write(`(could not open log file ${file}: ${e.message})\n`);
  }
}

function log(...parts) {
  const msg = parts
    .map((p) => (typeof p === 'string' ? p : safeJson(p)))
    .join(' ');
  const line = `[${tehranStamp()}] ${msg}`;
  process.stdout.write(line + '\n');
  if (logStream) logStream.write(line + '\n');
}

function warn(...parts) {
  log('WARN', ...parts);
}

function safeJson(v) {
  try {
    return JSON.stringify(v);
  } catch (_) {
    return String(v);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Write JSON atomically (tmp + rename) so a crash never leaves half a file. */
function writeJsonAtomic(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

function writeTextAtomic(file, text) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/** Countdown that prints once a minute (and right away), cancellable via SIGINT. */
async function waitWithLog(ms, label, ctx) {
  const start = Date.now();
  const totalMin = Math.round(ms / 60000);
  log(`${label} — waiting ${totalMin} min`);
  let lastPrinted = -1;
  while (Date.now() - start < ms) {
    if (ctx && ctx.aborted) throw new Error('aborted-by-user');
    const elapsed = Date.now() - start;
    const leftMin = Math.ceil((ms - elapsed) / 60000);
    if (leftMin !== lastPrinted) {
      lastPrinted = leftMin;
      log(`${label} — ${leftMin} min left`);
    }
    await sleep(Math.min(30000, ms - elapsed));
  }
}

module.exports = {
  TEHRAN,
  pad,
  tehranStamp,
  isoStamp,
  setLogFile,
  log,
  warn,
  safeJson,
  sleep,
  randInt,
  ensureDir,
  writeJsonAtomic,
  readJsonSafe,
  writeTextAtomic,
  waitWithLog,
};
