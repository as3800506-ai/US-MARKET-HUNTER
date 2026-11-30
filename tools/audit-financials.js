import { readFile } from 'node:fs/promises';
import { buildFundamentals } from '../fund/fundamentals.js';
const samples = { AAPL: '0000320193', MSFT: '0000789019', JPM: '0000019617', XOM: '0000034088' };
for (const [ticker, cik] of Object.entries(samples)) {
  try {
    const input = JSON.parse(await readFile(new URL(`../.cache/recorded/${ticker}-companyfacts.json`, import.meta.url), 'utf8'));
    const data = buildFundamentals(input, cik);
    const row = data.annual[0];
    if (!row) throw new Error(`No supported annual period (${data.status})`);
    console.log(`\n${ticker} | FY ${row.start} → ${row.end} | USD`);
    for (const metric of ['revenue', 'netIncome', 'operatingCash', 'capex', 'fcf', 'assets', 'liabilities', 'equity']) {
      const cell = row.cells[metric];
      console.log(`${metric}: ${cell?.value ?? 'missing'}`);
      for (const f of cell?.sources ?? []) console.log(`  ${f.tag} | ${f.value} | ${f.filed} | ${f.url}`);
    }
    console.log(`Quarter periods: ${data.quarterly.length}; TTM through: ${data.ttm?.end ?? 'unavailable'}`);
  } catch (error) {
    console.error(`${ticker}: ${error.message}`);
    process.exitCode = 1;
  }
}
