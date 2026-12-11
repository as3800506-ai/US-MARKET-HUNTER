'use strict';

const fs = require('fs');
const puppeteer = require('puppeteer-core');
const cfg = require('./config');
const { log } = require('./util');

/**
 * Launch the user's own Chrome (puppeteer-core, no bundled Chromium).
 * Visible, with downloads directed to a folder we control.
 * We do not set headers, proxies, user-agent overrides or cookies.
 */
async function launch() {
  if (!fs.existsSync(cfg.CHROME_PATH)) {
    const err = new Error(
      `Chrome not found at ${cfg.CHROME_PATH}\n` +
        `Install Google Chrome, or start the bot with the real path, e.g.\n` +
        `  $env:TSEDB_CHROME="C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"; node bot.js`
    );
    err.code = 'CHROME_NOT_FOUND';
    throw err;
  }

  log(`launching Chrome: ${cfg.CHROME_PATH}`);
  const browser = await puppeteer.launch({
    executablePath: cfg.CHROME_PATH,
    headless: false,
    defaultViewport: null,
    args: [
      '--start-maximized',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,ChromeWhatsNewUI',
      // A fresh profile for the automation session only: no cookies are kept
      // between runs and the user's own Chrome profile is not touched.
    ],
  });
  return browser;
}

async function openPage(browser) {
  const pages = await browser.pages();
  const page = pages.length ? pages[0] : await browser.newPage();
  page.setDefaultTimeout(cfg.TIMING.stepTimeoutMs);
  page.setDefaultNavigationTimeout(cfg.TIMING.navigationTimeoutMs);
  await page.setViewport(null).catch(() => {});
  return page;
}

module.exports = { launch, openPage };
