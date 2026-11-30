import test from 'node:test';
import assert from 'node:assert/strict';
import { cached } from '../data/cache.js';
import { localApp } from './support/local-app.js';

test('local app serves only allowed files and validates API input', async () => {
  const app = await localApp({ quote: async () => { throw new Error('HTTP 429'); } });
  try {
    const request = (path, options) => fetch(app.url + path, options);
    const page = await request('/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /lang="fa" dir="rtl"/);
    for (const path of ['/.env', '/package.json', '/server/start.js', '/data/sources.js']) assert.equal((await request(path)).status, 404);
    assert.equal((await request('/api/company?cik=bad')).status, 400);
    assert.equal((await request('/api/search?term=%20')).status, 400);
    assert.equal((await request('/api/search?term=TEST', { method: 'POST' })).status, 405);
    assert.equal((await request('/api/health', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    const dir = await (await request('/api/search?term=%20TEST%20')).json();
    assert.equal(dir.value[0].ticker, 'TEST');
    const quote = await request('/api/quote?ticker=test');
    assert.equal(quote.status, 502);
    assert.deepEqual(await quote.json(), { error: 'HTTP 429' });
  } finally { await app.close(); }
});

test('cache coalesces concurrent loads, expires hits and retries failures', async () => {
  let calls = 0;
  const load = async () => ++calls;
  assert.deepEqual(await Promise.all([cached('shared', 1000, load), cached('shared', 1000, load)]), [1, 1]);
  assert.equal(await cached('shared', 1000, load), 1);
  assert.equal(await cached('expired', 0, load), 2);
  assert.equal(await cached('expired', 0, load), 3);
  await assert.rejects(cached('failed', 1000, async () => { throw new Error('no data'); }), /no data/);
  assert.equal(await cached('failed', 1000, load), 4);
});
