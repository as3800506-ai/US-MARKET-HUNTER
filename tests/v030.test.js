import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFundamentals } from '../fund/fundamentals.js';
import { cik, fact, companyFactsFixture } from './support/financials.js';
import { localApp } from './support/local-app.js';

test('fiscal-year YTD becomes independent quarters, annual Q4 and contiguous TTM', () => {
  const result = buildFundamentals(companyFactsFixture(), cik);
  assert.equal(result.annual[0].start, '2023-10-01');
  assert.equal(result.annual[0].cells.revenue.value, 600);
  assert.deepEqual(result.quarterly.map(row => row.cells.revenue.value), [190, 170, 140, 100]);
  assert.deepEqual(result.quarterly.map(row => row.cells.operatingCash.value), [26, 22, 22, 15]);
  assert.equal(result.quarterly[0].cells.operatingCash.sources.length, 2);
  assert.match(result.quarterly[0].cells.operatingCash.sources[0].url, /000000012324000004\/0000000123-24-000004-index\.htm$/);
  assert.equal(result.ttm.cells.fcf.value, 63);
  assert.equal(result.ttm.cells.assets.value, 1800);
  assert.equal(result.ttm.ratios.cashConversion, 1.7);
});

test('does not confuse comparative filing FY/FP with period, uses revised fact and direct quarter', () => {
  const payload = companyFactsFixture();
  payload.facts['us-gaap'].Revenues.units.USD.push(
    { ...fact(610, '2023-10-01', '2024-09-30', '2025-01-01', '10-K/A', 5), fy: 2025, fp: 'FY' },
    fact(143, '2024-01-01', '2024-03-31', '2024-04-30', '10-Q', 2)
  );
  const result = buildFundamentals(payload, cik);
  assert.equal(result.annual[0].cells.revenue.value, 610);
  assert.equal(result.quarterly[2].cells.revenue.value, 143);
  assert.equal(result.quarterly[2].cells.revenue.method, 'reported');
});

test('missing quarters and incompatible currencies never silently become zero', () => {
  const payload = companyFactsFixture();
  const gaap = payload.facts['us-gaap'];
  gaap.NetIncomeLoss.units = { EUR: gaap.NetIncomeLoss.units.USD };
  gaap.OperatingIncomeLoss.units.USD.splice(1, 1);
  const result = buildFundamentals(payload, cik);
  assert.equal(result.ttm.cells.operatingIncome, null);
  assert.equal(result.annual[0].cells.netIncome, null);
  assert.equal(result.ttm.ratios.cashConversion, null);
  for (const metric of Object.values(gaap)) if (metric.units.USD?.[0]?.start) metric.units.USD = metric.units.USD.filter(f => f.end !== '2024-03-31');
  assert.equal(buildFundamentals(payload, cik).ttm, null);
  assert.equal(buildFundamentals({ cik: 123, facts: { 'ifrs-full': {} } }, cik).status, 'ifrs');
  assert.throws(() => buildFundamentals(payload, '0000000456'));
});

test('current fiscal quarter rolls the TTM window after the annual period', () => {
  const payload = companyFactsFixture();
  payload.facts['us-gaap'].Revenues.units.USD.push(fact(125, '2024-10-01', '2024-12-31', '2025-01-30', '10-Q', 7));
  const { ttm } = buildFundamentals(payload, cik);
  assert.equal(ttm.start, '2024-01-01');
  assert.equal(ttm.end, '2024-12-31');
  assert.equal(ttm.cells.revenue.value, 625);
  assert.equal(ttm.cells.fcf, null);
});

test('fundamentals endpoint validates CIK and returns traceable inputs', async () => {
  const app = await localApp();
  try {
    assert.equal((await fetch(`${app.url}/api/fundamentals?cik=AAPL`)).status, 400);
    const { value } = await (await fetch(`${app.url}/api/fundamentals?cik=${cik}`)).json();
    assert.equal(value.ttm.cells.fcf.value, 63);
    assert.equal(value.ttm.cells.fcf.sources[0].value, 15);
  } finally { await app.close(); }
});
