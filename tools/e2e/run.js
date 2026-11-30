// Browser UI exercise with the extension message bridge stubbed; no live data.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import bundled from '@sparticuz/chromium';
const executablePath = process.env.CHROME_PATH || await bundled.executablePath();
const browser = await chromium.launch({ executablePath, args: process.env.CHROME_PATH ? [] : bundled.args });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const files = new Map([['/app.html', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css']]);
  await page.route('https://hunter.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (!files.has(path)) return route.abort();
    await route.fulfill({ contentType: files.get(path), body: await readFile(new URL(`../..${path}`, import.meta.url)) });
  });
  await page.addInitScript(() => {
    let quotes = 0;
    Object.assign(window.chrome ??= {}, {
      storage: { local: { get: async () => ({}) } },
      runtime: { sendMessage: async ({ type }) => ({
        search: { value: [{ ticker: 'TEST', name: 'Test company', cik: '0000000123', exchange: 'Nasdaq' }] },
        company: { value: { sic: '1234', reports: [] } },
        quote: type !== 'quote' ? null : ++quotes === 1 ? { error: 'HTTP 429' } : { value: { price: 12.34, currency: 'USD', asOf: Date.now() - 960000, source: 'query2.finance.yahoo.com' } },
        health: { value: [{ name: 'SEC', ok: true }] },
        contact: { value: true }
      })[type] }
    });
  });
  await page.goto('https://hunter.test/app.html?q=TEST');
  await page.getByRole('button', { name: /TEST/ }).click();
  await page.getByText(/CIK 0000000123/).waitFor();
  await page.getByText(/SIC: 1234/).waitFor();
  await page.getByText(/HTTP 429/).waitFor();
  await page.getByRole('button', { name: /TEST/ }).click();
  await page.getByText(/زمان قیمت \(نیویورک\)/).waitFor();
  await page.getByText(/تأخیر انتشار: نامشخص/).waitFor();
  await page.locator('#health').click();
  await page.getByText(/SEC: پاسخ معتبر/).waitFor();
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.deepEqual(errors, []);
  await mkdir('.cache/shots', { recursive: true });
  await page.screenshot({ path: '.cache/shots/v010.png', fullPage: true });
  console.log('Browser UI test passed.');
} finally { await browser.close(); }
