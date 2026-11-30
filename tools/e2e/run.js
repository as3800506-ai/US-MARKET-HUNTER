// Exercise the real local HTTP server and browser; only upstream services are stubbed.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import bundled from '@sparticuz/chromium';
import { localApp } from '../../tests/support/local-app.js';

const executablePath = process.env.CHROME_PATH || await bundled.executablePath();
const browser = await chromium.launch({ executablePath, args: process.env.CHROME_PATH ? [] : bundled.args });
try {
  let quotes = 0;
  const app = await localApp({ quote: async () => {
    if (++quotes === 1) throw new Error('HTTP 429');
    return { price: 12.34, currency: 'USD', asOf: Date.now() - 960000, source: 'query2.finance.yahoo.com' };
  } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(app.url);
    await page.locator('#term').fill('TEST');
    await page.getByRole('button', { name: 'جست‌وجو' }).click();
    await page.getByRole('button', { name: /TEST/ }).click();
    await page.getByText(/CIK 0000000123/).waitFor();
    await page.getByText(/SIC: 1234/).waitFor();
    const annual = page.locator('.statement').filter({ has: page.getByRole('heading', { name: 'صورت‌های سالانه' }) });
    await annual.locator('summary').first().click();
    assert.match(await annual.getByRole('link').first().getAttribute('href'), /^https:\/\/www\.sec\.gov\/Archives\//);
    await page.getByRole('heading', { name: 'چهار فصل اخیر (TTM)' }).waitFor();
    await page.getByText(/HTTP 429/).waitFor();
    await page.getByRole('button', { name: /TEST/ }).click();
    await page.getByText(/زمان قیمت \(نیویورک\)/).waitFor();
    await page.getByText(/تأخیر انتشار: نامشخص/).waitFor();
    await page.locator('#health').click();
    await page.getByText(/SEC: پاسخ معتبر/).waitFor();
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
    assert.deepEqual(errors, []);
    await mkdir('.cache/shots', { recursive: true });
    await page.screenshot({ path: '.cache/shots/v030.png', fullPage: true });
    console.log('Local web app browser test passed.');
  } finally { await app.close(); }
} finally { await browser.close(); }
