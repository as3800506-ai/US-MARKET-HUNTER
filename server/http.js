import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import * as sources from '../data/sources.js';

const assets = new Map([
  ['/', ['app.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/views/fundamentals.js', ['views/fundamentals.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
const apiPaths = new Set(['/api/search', '/api/company', '/api/quote', '/api/health', '/api/fundamentals']);
function apiRequest(path, params, service) {
  switch (path) {
    case '/api/search': {
      const term = params.get('term')?.trim();
      if (term && term.length <= 100) return () => service.search(term);
      break;
    }
    case '/api/company':
    case '/api/fundamentals': {
      const cik = params.get('cik');
      if (cik && /^\d{10}$/.test(cik)) return () => path === '/api/company' ? service.company(cik) : service.fundamentals(cik);
      break;
    }
    case '/api/quote': {
      const ticker = params.get('ticker')?.toUpperCase();
      if (ticker && /^[A-Z0-9.-]{1,20}$/.test(ticker)) return () => service.quote(ticker);
      break;
    }
    case '/api/health': return service.health;
  }
}

export function createApp({ service = sources } = {}) {
  let active = 0;
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    function send(status, payload, type = 'application/json') {
      res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
      res.end(type === 'application/json' ? JSON.stringify(payload) : payload);
    }
    const { port } = server.address();
    if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return send(403, { error: 'میزبان محلی معتبر نیست' });
    if (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate') return send(403, { error: 'درخواست بین‌سایتی مجاز نیست' });
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(405, { error: 'روش درخواست مجاز نیست' }); }
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) return send(400, { error: 'مسیر نامعتبر است' });
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    if (assets.has(pathname)) {
      const [file, type] = assets.get(pathname);
      try { return send(200, await readFile(new URL(`../${file}`, import.meta.url)), type); }
      catch { return send(500, { error: 'فایل رابط در دسترس نیست' }); }
    }
    if (!apiPaths.has(pathname)) return send(404, { error: 'مسیر یافت نشد' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'درخواست بین‌سایتی مجاز نیست' });
    const action = apiRequest(pathname, searchParams, service);
    if (!action) return send(400, { error: 'ورودی نامعتبر است' });
    if (active >= 8) return send(503, { error: 'چند درخواست در حال اجراست؛ دوباره امتحان کنید' });
    active++;
    try { return send(200, { value: await action() }); }
    catch (error) { return send(502, { error: error.message }); }
    finally { active--; }
  });
  return server;
}
