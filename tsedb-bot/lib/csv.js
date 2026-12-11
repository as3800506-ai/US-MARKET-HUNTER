'use strict';

const cfg = require('./config');

/**
 * Minimal RFC4180 CSV parser with delimiter sniffing.
 * TSE exports are comma separated and often prefixed with a UTF-8 BOM,
 * but we do not want to silently accept a tab/semicolon file and then
 * fail later, so we detect the delimiter from the header line.
 */
function sniffDelimiter(firstLine) {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const d of candidates) {
    // count outside of quotes
    let count = 0;
    let inQ = false;
    for (const ch of firstLine) {
      if (ch === '"') inQ = !inQ;
      else if (ch === d && !inQ) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = d;
    }
  }
  return best;
}

function parseCsv(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const src = String(text);

  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = '';
      i++;
      continue;
    }
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function looksLikeHtml(text) {
  const head = String(text).replace(/^\uFEFF/, '').trimStart().slice(0, 400).toLowerCase();
  if (!head) return false;
  return (
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml') ||
    head.includes('<html') ||
    head.includes('<script') ||
    head.includes('<!doctype')
  );
}

/**
 * Validate one downloaded CSV against the batch it was requested for.
 * Returns { ok, errors[], info } — never throws on bad content.
 */
function validateCsv(text, symbols, options = {}) {
  const variables = options.variables || cfg.VARIABLES_FA;
  const errors = [];
  const info = {};

  const raw = String(text == null ? '' : text);

  if (raw.trim() === '') {
    return { ok: false, errors: ['file is empty'], info };
  }
  if (looksLikeHtml(raw)) {
    return { ok: false, errors: ['file is HTML, not CSV (login page, error page or captcha)'], info };
  }
  if (raw.includes('\u0000')) {
    return { ok: false, errors: ['file contains NUL bytes (compressed or binary content)'], info };
  }

  const body = raw.replace(/^\uFEFF/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] || '';
  const delimiter = sniffDelimiter(firstLine);
  info.delimiter = delimiter === '\t' ? 'TAB' : delimiter;

  const rows = parseCsv(body, delimiter).filter((r) => !(r.length === 1 && r[0].trim() === ''));
  if (rows.length === 0) return { ok: false, errors: ['no rows'], info };

  const header = rows[0].map((h) => h.replace(/\uFEFF/g, '').trim());
  const dataRows = rows.slice(1);
  info.headerCells = header.length;
  info.dataRows = dataRows.length;

  if (header.length <= 1) {
    errors.push(`header has a single cell, delimiter sniffing likely wrong (raw: ${JSON.stringify(firstLine.slice(0, 120))})`);
  }

  if (header[0] !== 'تاریخ') {
    errors.push(`first header cell is ${JSON.stringify(header[0])}, expected "تاریخ"`);
  }

  const headerJoined = header.join(' ').toLowerCase();
  if (headerJoined.includes('captcha') || headerJoined.includes('کپچا') || headerJoined.includes('کد امنیتی')) {
    errors.push('header mentions captcha');
  }

  // Every requested symbol must own exactly `variables.length` columns,
  // named like "ارزش خرید_<symbol>" / "تعداد فروش_<symbol>".
  const missingSymbols = [];
  const wrongCount = [];
  for (const symbol of symbols) {
    const cols = header.filter((h) => h.endsWith('_' + symbol));
    const expectedBases = variables.filter((v) => cols.some((c) => c === `${v}_${symbol}`));
    if (cols.length === 0) {
      missingSymbols.push(symbol);
      continue;
    }
    if (expectedBases.length !== variables.length || cols.length !== variables.length) {
      wrongCount.push({
        symbol,
        expected: variables.length,
        variableColumns: cols.length,
        missingVariables: variables.filter((v) => !cols.some((c) => c === `${v}_${symbol}`)),
      });
    }
  }
  info.requestedSymbols = symbols.length;
  info.foundSymbols = symbols.length - missingSymbols.length;

  if (missingSymbols.length) {
    info.missingSymbols = missingSymbols;
    errors.push(
      `symbol(s) absent from header: ${missingSymbols.join(', ')} ` +
        `(known on this site? header row may be truncated)`
    );
  }
  if (wrongCount.length) {
    info.wrongCount = wrongCount;
    errors.push(
      `symbol(s) with wrong column count: ` +
        wrongCount.map((w) => `${w.symbol}=${w.variableColumns}/${w.expected}`).join(', ')
    );
  }

  if (dataRows.length === 0) {
    errors.push('no data rows (header only)');
  } else {
    const firstData = dataRows[0];
    if (firstData.length !== header.length) {
      errors.push(`first data row has ${firstData.length} cells but header has ${header.length}`);
    }
    const emptyCells = firstData.filter((c) => String(c).trim() === '').length;
    if (emptyCells === firstData.length) {
      errors.push('first data row is entirely empty');
    }
    info.firstRowShot = firstData.slice(0, 5).join(' | ').slice(0, 200);
  }

  return { ok: errors.length === 0, errors, info };
}

module.exports = { validateCsv, parseCsv, sniffDelimiter, looksLikeHtml };
