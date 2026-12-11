'use strict';

const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { StopRuleError } = require('./errors');
const { ensureDir, isoStamp, log, warn } = require('./util');

/**
 * Per-run context: owns the page, the abort flag, and the "evidence" helpers
 * (screenshot + HTML + text dump) that every stop rule calls before it quits.
 */
class RunContext {
  constructor({ page, state, phase }) {
    this.page = page;
    this.state = state;
    this.phase = phase;
    this.aborted = false;
    this.lastEvidence = null;
  }

  async evidence(tag) {
    const stamp = isoStamp();
    const safeTag = String(tag).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60);
    ensureDir(cfg.ERRORS_DIR);
    const base = path.join(cfg.ERRORS_DIR, `${stamp}_${safeTag}`);
    const out = { screenshot: null, html: null, text: null, url: null, title: null };
    try {
      out.screenshot = `${base}.png`;
      await this.page.screenshot({ path: out.screenshot, fullPage: false });
    } catch (e) {
      warn(`screenshot failed: ${e.message}`);
      out.screenshot = null;
    }
    try {
      out.html = `${base}.html`;
      fs.writeFileSync(out.html, await this.page.content(), 'utf8');
    } catch (e) {
      out.html = null;
    }
    try {
      out.text = `${base}.txt`;
      const text = await this.page.evaluate(() => (document.body ? document.body.innerText || '' : ''));
      fs.writeFileSync(out.text, text, 'utf8');
    } catch (e) {
      out.text = null;
    }
    try {
      out.url = typeof this.page.url === 'function' ? this.page.url() : null;
    } catch (_) {
      out.url = null;
    }
    try {
      out.title = await this.page.title();
    } catch (_) {
      out.title = '';
    }
    this.lastEvidence = out;
    log(`evidence saved: ${path.basename(base)}.png / .html / .txt`);
    return out;
  }

  /** Run `fn`; on a StopRuleError take evidence, then rethrow. */
  async guard(fn, tag) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof StopRuleError) {
        await this.evidence(`stop_${e.reason}_${tag || ''}`);
      }
      throw e;
    }
  }
}

module.exports = { RunContext };
