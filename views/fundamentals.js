const names = {
  revenue: 'درآمد', operatingIncome: 'سود عملیاتی', netIncome: 'سود خالص', operatingCash: 'جریان نقد عملیاتی', capex: 'خرید اموال و تجهیزات', fcf: 'جریان نقد آزاد', assets: 'دارایی', liabilities: 'بدهی‌ها', equity: 'حقوق صاحبان سهام', operatingMargin: 'حاشیهٔ عملیاتی', cashConversion: 'جریان نقد عملیاتی / سود خالص', fcfMargin: 'حاشیهٔ جریان نقد آزاد'
};
const amounts = Object.keys(names).slice(0, 9);
const ratioKeys = Object.keys(names).slice(9);
const methods = { reported: 'گزارش‌شده', difference: 'تفاضل دو دورهٔ انباشته', fcf: 'جریان نقد عملیاتی منهای خرید اموال و تجهیزات', ttm: 'جمع چهار فصل مستقل' };
const format = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('fa-IR', { style: 'percent', maximumFractionDigits: 2 });
function n(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}
function cite(cell) {
  if (!cell) { const missing = n('span', '—'); missing.title = 'دادهٔ معتبر و هم‌دوره پیدا نشد'; return missing; }
  const details = n('details');
  details.append(n('summary', format.format(cell.value)));
  const list = n('ul');
  const seen = new Set();
  for (const f of cell.sources) {
    const id = [f.accn, f.tag, f.start, f.end].join('|');
    if (seen.has(id)) continue;
    seen.add(id);
    const item = n('li');
    const link = n('a', `${f.form} · ${f.accn}`);
    link.href = f.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    item.append(link, ` · ${f.tag} · ${f.start ? `${f.start} → ` : ''}${f.end} · ثبت ${f.filed} · ${format.format(f.value)} USD`);
    list.append(item);
  }
  details.append(n('small', methods[cell.method]), list);
  return details;
}
function table(label, periods) {
  const section = n('section');
  section.className = 'statement';
  section.append(n('h4', label));
  if (!periods.length) { section.append(n('p', '— دورهٔ معتبر پیدا نشد.')); return section; }
  const scroll = n('div');
  scroll.className = 'table-scroll';
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label', label);
  const t = n('table');
  const head = t.createTHead().insertRow();
  for (const key of ['پایان دوره', ...amounts, ...ratioKeys]) { const th = n('th', names[key] || key); th.scope = 'col'; head.append(th); }
  const body = t.createTBody();
  for (const period of periods) {
    const row = body.insertRow();
    const th = n('th', period.end);
    th.scope = 'row';
    th.title = `آغاز از ${period.start}`;
    row.append(th);
    for (const key of amounts) row.insertCell().append(cite(period.cells[key]));
    for (const key of ratioKeys) {
      const value = period.ratios[key];
      row.insertCell().textContent = value == null ? '—' : key === 'cashConversion' ? `${format.format(value)} برابر` : percent.format(value);
    }
  }
  scroll.append(t);
  section.append(scroll);
  return section;
}
function trend(periods) {
  const rows = [...periods].reverse().filter(row => row.cells.revenue || row.cells.netIncome || row.cells.fcf);
  if (rows.length < 2) return null;
  const keys = ['revenue', 'netIncome', 'fcf'];
  const group = n('div'); group.className = 'trends';
  const svgNode = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const key of keys) {
    const values = rows.map(row => row.cells[key]?.value ?? null);
    if (values.filter(v => v != null).length < 2) continue;
    const bound = values.filter(v => v != null);
    const lo = Math.min(0, ...bound), hi = Math.max(0, ...bound);
    const y = v => 80 - 72 * (v - lo) / (hi - lo || 1);
    const svg = svgNode('svg');
    svg.setAttribute('viewBox', '0 0 250 90');
    svg.setAttribute('aria-hidden', 'true');
    const base = svgNode('line');
    for (const [k,v] of Object.entries({ x1: 0, x2: 250, y1: y(0), y2: y(0), class: 'zero-line' })) base.setAttribute(k,v);
    svg.append(base);
    values.forEach((v, i) => {
      if (v == null) return;
      const width = 250 / rows.length;
      const bar = svgNode('rect');
      for (const [k,x] of Object.entries({ x: i * width + 3, y: Math.min(y(v), y(0)), width: width - 6, height: Math.max(1, Math.abs(y(v) - y(0))), class: v < 0 ? 'bar-loss' : 'bar-gain' })) bar.setAttribute(k,x);
      const title = svgNode('title'); title.textContent = `${rows[i].end} · ${format.format(v)} USD`; bar.append(title);
      svg.append(bar);
    });
    const figure = n('figure');
    figure.append(n('figcaption', `${names[key]} · ${rows[0].end} تا ${rows.at(-1).end}`), svg);
    group.append(figure);
  }
  return group.childElementCount ? group : null;
}
export function renderFundamentals(box, data) {
  if (data.status !== 'ok') {
    box.append(n('p', data.status === 'ifrs' ? '— دادهٔ این ناشر IFRS است؛ این نسخه فقط صورت‌های US GAAP دلاری را پردازش می‌کند.' : '— صورت مالی استاندارد دلاری با دورهٔ قابل تشخیص پیدا نشد.'));
    return;
  }
  box.append(n('p', 'منبع: SEC EDGAR Company Facts · ارقام به دلار آمریکا. برای دیدن برچسب و گزارش مبنا، روی هر رقم کلیک کنید. نمودارها از قدیم به جدید و هر کدام با مقیاس مستقل‌اند.'));
  const charts = trend(data.annual);
  if (charts) box.append(charts);
  box.append(table('چهار فصل اخیر (TTM)', data.ttm ? [data.ttm] : []), table('صورت‌های سالانه', data.annual), table('فصل‌های مستقل', data.quarterly));
}
