import { once } from 'node:events';
import { createApp } from '../../server/http.js';
import { buildFundamentals } from '../../fund/fundamentals.js';
import { companyFactsFixture } from './financials.js';

export async function localApp(overrides = {}) {
  const server = createApp({ service: {
    search: async ticker => [{ ticker, name: 'Test company', cik: '0000000123', exchange: 'Nasdaq' }],
    fundamentals: async cik => buildFundamentals(companyFactsFixture(), cik),
    company: async () => ({ sic: '1234', reports: [] }),
    quote: async () => ({ price: 12.34, currency: 'USD', asOf: Date.now() - 960000, source: 'query2.finance.yahoo.com' }),
    health: async () => [{ name: 'SEC', ok: true }],
    ...overrides
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}
