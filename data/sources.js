import { cached } from './cache.js';
import { buildFundamentals } from '../fund/fundamentals.js';
const minute = 60000;
let queue = Promise.resolve();
let next = 0;
let blockedUntil = 0;
async function json(url, headers) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error', headers });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
function sec(url) {
  const task = queue.then(async () => {
    if (Date.now() < blockedUntil) throw new Error('SEC: مکث موقت به‌دلیل محدودیت دسترسی');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, next - Date.now())));
    next = Date.now() + 150;
    const email = process.env.SEC_CONTACT_EMAIL?.trim();
    if (email && !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(email)) throw new Error('ایمیل تماس SEC در تنظیمات معتبر نیست');
    try { return await json(url, { 'User-Agent': `US Market Hunter${email ? ` ${email}` : ''}` }); }
    catch (error) {
      if (/HTTP (403|429)$/.test(error.message)) blockedUntil = Date.now() + minute;
      throw error;
    }
  });
  queue = task.catch(() => {});
  return task;
}
export function parseDirectory(payload) {
  if (!Array.isArray(payload?.fields) || !Array.isArray(payload?.data)) throw new Error('ساختار فهرست SEC نامعتبر است');
  const [c, n, t, e] = ['cik', 'name', 'ticker', 'exchange'].map(key => payload.fields.indexOf(key));
  if ([c, n, t, e].includes(-1)) throw new Error('ستون‌های فهرست SEC نامعتبرند');
  const rows = payload.data.filter(row => Array.isArray(row) && /^\d{1,10}$/.test(row[c]) && typeof row[n] === 'string' && typeof row[t] === 'string' && /^(nasdaq|nyse|nyse american)$/i.test(row[e]))
    .map(row => ({ cik: String(row[c]).padStart(10, '0'), name: row[n], ticker: row[t], exchange: row[e] }));
  if (!rows.length) throw new Error('فهرست SEC خالی است');
  return rows;
}
const directoryUrl = 'https://www.sec.gov/files/company_tickers_exchange.json';
const factsUrl = cik => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
export const fundamentals = cik => cached(`facts:${cik}`, 60 * minute, async () => buildFundamentals(await sec(factsUrl(cik)), cik));
const filingsUrl = cik => `https://data.sec.gov/submissions/CIK${cik}.json`;
export async function search(term) {
  const rows = await cached('directory', 1440 * minute, async () => parseDirectory(await sec(directoryUrl)));
  const q = term.trim().toUpperCase();
  return rows.filter(r => r.ticker.toUpperCase().includes(q) || r.name.toUpperCase().includes(q))
    .sort((a, b) => Number(b.ticker === q) - Number(a.ticker === q)).slice(0, 20);
}
export function parseFilings(payload, cik) {
  if (!payload?.filings?.recent) throw new Error('ساختار گزارش‌های SEC نامعتبر است');
  const r = payload.filings.recent;
  const reports = (r.form ?? []).flatMap((form, i) => {
    const acc = r.accessionNumber?.[i];
    const doc = r.primaryDocument?.[i];
    if (!/^(10-[KQ]|20-F|40-F)(\/A)?$/.test(form) || typeof acc !== 'string' || !/^\d{10}-\d{2}-\d{6}$/.test(acc) || typeof doc !== 'string' || !/^[\w-][\w.-]*$/.test(doc)) return [];
    return [{ form, filed: r.filingDate?.[i], end: r.reportDate?.[i], url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc.replaceAll('-', '')}/${doc}` }];
  }).slice(0, 8);
  return { industry: payload.sicDescription, sic: payload.sic, fiscalYearEnd: payload.fiscalYearEnd, reports };
}
export const company = cik => cached(`company:${cik}`, 60 * minute, async () => parseFilings(await sec(filingsUrl(cik)), cik));
export function parseQuote(payload, symbol, host, now = Date.now()) {
  const m = payload?.chart?.result?.[0]?.meta;
  if (m?.symbol !== symbol || !Number.isFinite(m.regularMarketPrice) || m.regularMarketPrice <= 0 || !Number.isSafeInteger(m.regularMarketTime) || m.regularMarketTime <= 0 || m.regularMarketTime * 1000 > now || !/^[A-Z]{3}$/.test(m.currency)) throw new Error('قیمت، زمان یا واحد معتبر دریافت نشد');
  return { price: m.regularMarketPrice, asOf: m.regularMarketTime * 1000, currency: m.currency, source: host, delayedMin: null };
}
async function yahoo(ticker, host) {
  const symbol = ticker.toUpperCase().replaceAll('.', '-');
  return parseQuote(await json(`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m`), symbol, host);
}
export const quote = ticker => cached(`quote:${ticker}`, minute, async () => {
  try { return await yahoo(ticker, 'query1.finance.yahoo.com'); }
  catch (first) {
    try { return await yahoo(ticker, 'query2.finance.yahoo.com'); }
    catch (second) { throw new Error(`${first.message} / ${second.message}`); }
  }
});
export async function health() {
  const checks = [ ['فهرست SEC', async () => parseDirectory(await sec(directoryUrl))], ['گزارش‌های SEC', async () => parseFilings(await sec(filingsUrl('0000320193')), '0000320193')], ['صورت‌های مالی SEC', async () => {
    const facts = buildFundamentals(await sec(factsUrl('0000320193')), '0000320193');
    if (!facts.annual.some(row => row.cells.revenue)) throw new Error('درآمد سالانهٔ قابل‌ردیابی پیدا نشد');
  }], ...['query1.finance.yahoo.com', 'query2.finance.yahoo.com'].map(host => [host, () => yahoo('AAPL', host)]) ];
  return Promise.all(checks.map(async ([name, check]) => {
    try { await check(); return { name, ok: true }; }
    catch (error) { return { name, ok: false, reason: error.message }; }
  }));
}
