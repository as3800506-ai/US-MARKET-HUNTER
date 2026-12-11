'use strict';

const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { ensureDir, log, warn, sleep } = require('./util');

/**
 * Download plumbing.
 *
 * We do not touch the network ourselves: the browser performs the download
 * exactly as it would for a human click. We only tell Chrome where to put the
 * file (CDP Browser.setDownloadBehavior) and watch the browser's own download
 * events. No headers, no cookies, no proxy settings are read or changed.
 */

async function setupDownloadDir(browser) {
  const dir = ensureDir(cfg.DOWNLOAD_DIR);
  const client = await browser.target().createCDPSession();
  await client.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: dir,
    eventsEnabled: true,
  });
  return { client, dir };
}

function listFiles(dir) {
  try {
    return fs
      .readdirSync(dir)
      .map((name) => {
        const p = path.join(dir, name);
        let st = null;
        try {
          st = fs.statSync(p);
        } catch (_) {}
        return st && st.isFile() ? { name, size: st.size, mtime: st.mtimeMs } : null;
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

/**
 * Wait for exactly one new, finished file in `dir` compared to `before`.
 * Rejects on timeout or when the browser reports an interrupted download.
 */
async function waitForNewFile(dir, beforeNames, timeoutMs, isInterrupted) {
  const started = Date.now();
  let lastLog = 0;
  while (Date.now() - started < timeoutMs) {
    if (isInterrupted && isInterrupted()) throw new Error(`download interrupted: ${isInterrupted()}`);
    const now = listFiles(dir);
    const fresh = now.filter((f) => !beforeNames.has(f.name));
    const partial = fresh.filter((f) => f.name.endsWith('.crdownload') || f.name.endsWith('.tmp'));
    const done = fresh.filter((f) => !f.name.endsWith('.crdownload') && !f.name.endsWith('.tmp') && f.size > 0);
    if (done.length >= 1 && partial.length === 0) {
      // settle delay so a growing file is not read mid-write
      await sleep(300);
      const again = listFiles(dir).filter((f) => f.name === done[0].name)[0];
      if (again && again.size === done[0].size) return path.join(dir, done[0].name);
    }
    if (Date.now() - lastLog > 10000) {
      lastLog = Date.now();
      const seen = fresh.map((f) => `${f.name} (${f.size}B)`).join(', ') || 'nothing yet';
      log(`  download in progress: ${seen}`);
    }
    await sleep(500);
  }
  throw new Error(`download timeout after ${Math.round(timeoutMs / 1000)}s (no complete file appeared)`);
}

/**
 * Perform one export click and return the saved file path.
 * `trigger` must perform the click that starts the download.
 */
async function withDownload(ctx, trigger) {
  const { client, dir } = ctx.download;
  const beforeNames = new Set(listFiles(dir).map((f) => f.name));

  let interrupted = null;
  let sawBegin = false;
  const onWillBegin = (e) => {
    sawBegin = true;
    log(`  download started: ${e.suggestedFilename || '(no name)'}`);
  };
  const onProgress = (e) => {
    if (e.state === 'completed') log(`  download completed (${e.totalBytes || '?'} bytes)`);
    if (e.state === 'canceled') {
      interrupted = 'browser reported canceled';
      warn('  download canceled by browser');
    }
  };

  client.on('Browser.downloadWillBegin', onWillBegin);
  client.on('Browser.downloadProgress', onProgress);

  try {
    await trigger();
    const file = await waitForNewFile(dir, beforeNames, cfg.TIMING.downloadTimeoutMs, () => interrupted);
    if (!sawBegin) warn('  no browser download event seen; file appeared on disk anyway');
    log(`  saved download: ${path.basename(file)} (${fs.statSync(file).size} bytes)`);
    return file;
  } finally {
    client.off('Browser.downloadWillBegin', onWillBegin);
    client.off('Browser.downloadProgress', onProgress);
  }
}

/** Move the downloaded file to out/bNNN.csv without touching its bytes. */
function installBatchFile(downloadedPath, index) {
  const target = path.join(cfg.OUT_DIR, `b${String(index).padStart(3, '0')}.csv`);
  ensureDir(cfg.OUT_DIR);
  try {
    if (fs.existsSync(target)) fs.unlinkSync(target);
    fs.renameSync(downloadedPath, target);
  } catch (e) {
    // rename across devices can fail (different drives for temp vs out)
    fs.copyFileSync(downloadedPath, target);
    fs.unlinkSync(downloadedPath);
  }
  return target;
}

function cleanDownloadDir() {
  const dir = cfg.DOWNLOAD_DIR;
  for (const f of listFiles(dir)) {
    try {
      fs.unlinkSync(path.join(dir, f.name));
    } catch (_) {}
  }
}

module.exports = { setupDownloadDir, withDownload, installBatchFile, cleanDownloadDir, listFiles, waitForNewFile };
