// Ordered aliases for consolidated US GAAP facts, never segment/component proxies.
export const metrics = {
  revenue: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueNetOfInterestExpense'],
  operatingIncome: ['OperatingIncomeLoss'],
  netIncome: ['NetIncomeLoss', 'ProfitLoss'],
  operatingCash: ['NetCashProvidedByUsedInOperatingActivities'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment'],
  assets: ['Assets'],
  liabilities: ['Liabilities'],
  equity: ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity']
};
const annual = /^10-K(?:\/A)?$/;
const quarterly = /^10-Q(?:\/A)?$/;
const day = 86400000;
const validDate = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const days = (start, end) => (Date.parse(end) - Date.parse(start)) / day + 1;
const addDay = end => new Date(Date.parse(end) + day).toISOString().slice(0, 10);
const quarterLength = (start, end) => days(start, end) >= 75 && days(start, end) <= 105;
const yearLength = (start, end) => days(start, end) >= 350 && days(start, end) <= 380;
const byEnd = (a, b) => b.end.localeCompare(a.end);
function latest(a,b) { return b.filed.localeCompare(a.filed) || b.accn.localeCompare(a.accn); }
function observations(gaap, tags, cik) {
  return tags.flatMap((tag, priority) => {
    const points = gaap[tag]?.units?.USD;
    if (!Array.isArray(points)) return [];
    return points.flatMap(f => {
      if (!f || !Number.isFinite(f.val) || !validDate(f.end) || !validDate(f.filed) || f.filed < f.end || (f.start !== undefined && (!validDate(f.start) || f.start > f.end)) || typeof f.accn !== 'string' || !/^\d{10}-\d{2}-\d{6}$/.test(f.accn) || !(annual.test(f.form) || quarterly.test(f.form))) return [];
      return [{ start: f.start, end: f.end, priority, value: f.val, tag, form: f.form, filed: f.filed, accn: f.accn, url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.accn.replaceAll('-', '')}/${f.accn}-index.htm` }];
    });
  });
}
function pick(rows) {
  const sorted = [...rows].sort((a,b) => a.priority - b.priority || latest(a,b));
  const f = sorted[0];
  if (!f || sorted.some(other => other.priority === f.priority && other.filed === f.filed && other.accn === f.accn && other.value !== f.value)) return null;
  const { priority, value, ...source } = f;
  return { value, sources: [{ ...source, value }], method: 'reported' };
}
function subtract(a, b, method) {
  if (!a || !b || !Number.isFinite(a.value - b.value)) return null;
  return { value: a.value - b.value, sources: [...a.sources, ...b.sources], method };
}
function sameTag(a, b) { return a?.sources[0]?.tag === b?.sources[0]?.tag; }
function sum(cells) {
  if (cells.some(cell => !cell)) return null;
  const sources = cells.flatMap(cell => cell.sources);
  const signature = cell => [...new Set(cell.sources.map(f => f.tag))].sort().join('|');
  const value = cells.reduce((total, cell) => total + cell.value, 0);
  if (!Number.isFinite(value) || cells.some(cell => signature(cell) !== signature(cells[0]))) return null;
  return { value, sources, method: 'ttm' };
}
const flowKeys = ['revenue', 'operatingIncome', 'netIncome', 'operatingCash', 'capex'];
const instantKeys = ['assets', 'liabilities', 'equity'];
function ratios(cells) {
  const ratio = (a,b) => a && b?.value > 0 ? a.value / b.value : null;
  return { operatingMargin: ratio(cells.operatingIncome, cells.revenue), cashConversion: ratio(cells.operatingCash, cells.netIncome), fcfMargin: ratio(cells.fcf, cells.revenue) };
}
export function buildFundamentals(payload, cik) {
  if (!payload?.facts || Number(payload.cik) !== Number(cik)) throw new Error('پاسخ Company Facts نامعتبر است یا به این شرکت تعلق ندارد');
  const gaap = payload.facts['us-gaap'];
  if (!gaap) return { status: payload.facts['ifrs-full'] ? 'ifrs' : 'empty', annual: [], quarterly: [], ttm: null };
  const rows = Object.fromEntries(Object.entries(metrics).map(([key, tags]) => [key, observations(gaap, tags, cik)]));
  const durations = flowKeys.flatMap(key => rows[key].filter(f => f.start));
  // Anchor fiscal years on period dates, not filed FY/FP (which describe the filing, not comparative facts).
  const yearCandidates = new Map();
  for (const f of durations) {
    if (!annual.test(f.form) || !yearLength(f.start, f.end)) continue;
    if (!yearCandidates.has(f.end)) yearCandidates.set(f.end, new Set());
    yearCandidates.get(f.end).add(f.start);
  }
  const years = [...yearCandidates].flatMap(([end, starts]) => starts.size === 1 ? [{ start: [...starts][0], end }] : []).sort(byEnd).slice(0, 10);
  const build = (period, flow) => {
    const cells = Object.fromEntries(flowKeys.map(key => [key, flow(key)]));
    for (const key of instantKeys) cells[key] = pick(rows[key].filter(f => !f.start && f.end === period.end));
    cells.fcf = cells.capex?.value >= 0 ? subtract(cells.operatingCash, cells.capex, 'fcf') : null;
    return { ...period, cells, ratios: ratios(cells) };
  };
  const exact = (key, start, end, predicate) => pick(rows[key].filter(f => f.start === start && f.end === end && predicate(f.form)));
  const annualRows = years.map(period => build(period, key => exact(key, period.start, period.end, form => annual.test(form))));
  const completed = years.map(period => ({ ...period, closed: true }));
  if (years.length) completed.push({ start: addDay(years[0].end), end: '9999-12-31', closed: false });
  const periods = new Map();
  for (const year of completed) {
    const ends = new Set(durations.filter(f => quarterly.test(f.form) && f.start >= year.start && f.end < year.end && days(year.start, f.end) <= 315).map(f => f.end));
    if (year.closed) ends.add(year.end);
    let start = year.start;
    for (const end of [...ends].sort()) {
      if (!quarterLength(start, end)) continue;
      const prior = new Date(Date.parse(start) - day).toISOString().slice(0, 10);
      periods.set(end, build({ start, end }, key => {
        const direct = exact(key, start, end, form => quarterly.test(form));
        if (direct || start === year.start) return direct;
        const cumulative = exact(key, year.start, end, form => end === year.end ? annual.test(form) : quarterly.test(form));
        const previous = exact(key, year.start, prior, form => quarterly.test(form));
        return sameTag(cumulative, previous) ? subtract(cumulative, previous, 'difference') : null;
      }));
      start = addDay(end);
    }
  }
  const quarterRows = [...periods.values()].sort(byEnd).slice(0, 12);
  const recent = quarterRows.slice(0, 4).reverse();
  let ttm = null;
  if (recent.length === 4 && recent.slice(1).every((r, i) => addDay(recent[i].end) === r.start) && yearLength(recent[0].start, recent[3].end)) {
    const cells = Object.fromEntries([...flowKeys, 'fcf'].map(key => [key, sum(recent.map(row => row.cells[key]))]));
    for (const key of instantKeys) cells[key] = recent[3].cells[key];
    if (flowKeys.some(key => cells[key])) ttm = { start: recent[0].start, end: recent[3].end, cells, ratios: ratios(cells) };
  }
  return { status: annualRows.length || quarterRows.length ? 'ok' : 'empty', annual: annualRows, quarterly: quarterRows, ttm };
}
