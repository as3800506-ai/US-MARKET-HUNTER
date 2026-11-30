const $ = id => document.getElementById(id);
function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
async function call(type, params = {}) {
  const result = await chrome.runtime.sendMessage({ type, ...params });
  if (result.error) throw new Error(result.error);
  return result.value;
}
const missing = '—';
const number = new Intl.NumberFormat('fa-IR');
let selection = 0;
let searchId = 0;
function renderFund(box, data) {
  box.append(node('p', `صنعت: ${data.industry || missing} · کد SIC: ${data.sic || missing}`), node('p', `پایان سال مالی (ماه/روز): ${/^\d{4}$/.test(data.fiscalYearEnd) ? `${data.fiscalYearEnd.slice(0, 2)}/${data.fiscalYearEnd.slice(2)}` : missing}`), node('p', 'منبع: SEC EDGAR · آخرین گزارش‌های مالی'));
  const list = node('ul', '');
  for (const report of data.reports) {
    const li = node('li', '');
    const link = node('a', report.form);
    link.href = report.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    li.append(link, ` · دوره: ${report.end || missing} · ثبت: ${report.filed || missing}`);
    list.append(li);
  }
  box.append(data.reports.length ? list : node('p', '— گزارش مالی اخیر در پاسخ SEC یافت نشد.'));
}
function renderQuote(box, data) {
  const time = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'long', timeZone: 'America/New_York' }).format(data.asOf);
  const age = Math.max(0, Math.floor((Date.now() - data.asOf) / 60000));
  box.append(node('p', `${number.format(data.price)} ${data.currency}`), node('p', `زمان قیمت (نیویورک): ${time}`), node('p', `سن قیمت هنگام نمایش: ${number.format(age)} دقیقه؛ تأخیر انتشار: نامشخص`), node('p', `منبع: Yahoo Finance (${data.source}) · جلسهٔ عادی؛ ممکن است مربوط به آخرین روز معاملاتی باشد.`));
}
async function panel(id, title, type, params, render, current) {
  const box = $(id);
  box.replaceChildren(node('h3', title), node('p', 'در حال دریافت…'));
  try {
    const data = await call(type, params);
    if (current !== selection) return;
    box.lastChild.remove();
    render(box, data);
  } catch (error) {
    if (current === selection) box.replaceChildren(node('h3', title), node('p', `— دریافت نشد: ${error.message}`));
  }
}
function select(row) {
  const current = ++selection;
  $('detail').hidden = false;
  $('name').textContent = `${row.ticker} · ${row.name} · ${row.exchange} · CIK ${row.cik}`;
  void panel('fund', 'پروندهٔ بنیادی', 'company', { cik: row.cik }, renderFund, current);
  void panel('quote', 'قیمت گزارش‌شده', 'quote', { ticker: row.ticker }, renderQuote, current);
}
$('search').addEventListener('submit', async event => {
  event.preventDefault();
  const current = ++searchId;
  const output = $('results');
  output.textContent = 'در حال جست‌وجو…';
  try {
    const rows = await call('search', { term: $('term').value });
    if (current !== searchId) return;
    output.replaceChildren(...rows.map(row => {
      const button = node('button', `${row.ticker} · ${row.name}`);
      button.addEventListener('click', () => select(row));
      return button;
    }));
    if (!rows.length) output.textContent = 'شرکتی پیدا نشد.';
  } catch (error) { if (current === searchId) output.textContent = `جست‌وجو ناموفق بود: ${error.message}`; }
});
$('health').addEventListener('click', async () => {
  $('health').disabled = true;
  $('checks').replaceChildren(node('li', 'در حال بررسی…'));
  try { $('checks').replaceChildren(...(await call('health')).map(check => node('li', `${check.name}: ${check.ok ? 'پاسخ معتبر' : check.reason}`))); }
  catch (error) { $('checks').replaceChildren(node('li', error.message)); }
  finally { $('health').disabled = false; }
});
$('contact').addEventListener('submit', async event => {
  event.preventDefault();
  try { await call('contact', { email: $('email').value.trim() }); $('saved').textContent = 'تنظیمات ذخیره شد.'; }
  catch (error) { $('saved').textContent = error.message; }
});
const root = document.documentElement;
root.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
$('theme').addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem('theme', root.dataset.theme);
});
chrome.storage.local.get('email').then(({ email }) => { if (!$('email').value) $('email').value = email || ''; });
const initial = new URLSearchParams(location.search).get('q')?.slice(0, 100);
if (initial?.trim()) { $('term').value = initial; $('search').requestSubmit(); }
