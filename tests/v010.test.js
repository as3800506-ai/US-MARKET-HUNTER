import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDirectory, parseFilings, parseQuote } from '../data/sources.js';

test('SEC directory reads declared columns, pads CIK and filters exchanges', () => {
  assert.deepEqual(parseDirectory({ fields: ['name', 'exchange', 'ticker', 'cik'], data: [['Test company', 'NYSE American', 'TEST', 123], ['Ignore', 'OTC', 'OTHER', 456]] }), [{ cik: '0000000123', name: 'Test company', ticker: 'TEST', exchange: 'NYSE American' }]);
  assert.throws(() => parseDirectory({ fields: [], data: [] }));
});
test('filing parser links only recognized forms and safe archive paths', () => {
  const result = parseFilings({ filings: { recent: {
    form: ['10-K', '8-K', '10-Q'], accessionNumber: Array(3).fill('0000000123-25-000123'), primaryDocument: ['annual.htm', 'news.htm', '../bad.htm'], reportDate: ['2024-12-31'], filingDate: ['2025-02-01']
  } } }, '0000000123');
  assert.deepEqual(result.reports, [{ form: '10-K', filed: '2025-02-01', end: '2024-12-31', url: 'https://www.sec.gov/Archives/edgar/data/123/000000012325000123/annual.htm' }]);
});
test('quote requires matching symbol and valid value/time, never guesses delay', () => {
  const meta = { symbol: 'TEST', regularMarketPrice: 12.34, regularMarketTime: 1700000000, currency: 'USD' };
  const parse = () => parseQuote({ chart: { result: [{ meta }] } }, 'TEST', 'host', 1700000960000);
  assert.deepEqual(parse(), { price: 12.34, asOf: 1700000000000, currency: 'USD', delayedMin: null, source: 'host' });
  meta.regularMarketTime += 1000;
  assert.throws(parse);
  meta.regularMarketTime = 1700000000;
  meta.currency = null;
  assert.throws(parse);
});
