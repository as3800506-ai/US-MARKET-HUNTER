'use strict';

const fs = require('fs');

/**
 * Read symbols.txt: UTF-8 (with or without BOM), one Persian symbol per line.
 * - strips U+FEFF from the start of the file and from the start of every line
 *   (Windows editors sometimes re-add it)
 * - trims whitespace, drops empty lines
 * - removes exact duplicates (keeps first occurrence) and reports them
 */
function parseSymbols(text) {
  const cleaned = String(text).replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r\n|\r|\n/);
  const symbols = [];
  const seen = new Set();
  const duplicates = [];
  let emptyLines = 0;

  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].replace(/\uFEFF/g, '').trim();
    if (!s) {
      emptyLines++;
      continue;
    }
    if (seen.has(s)) {
      duplicates.push(s);
      continue;
    }
    seen.add(s);
    symbols.push(s);
  }

  return { symbols, duplicates, emptyLines, rawLineCount: lines.length };
}

function readSymbols(file) {
  const buf = fs.readFileSync(file);

  // UTF-16 files start with FF FE / FE FF; decoding as UTF-8 would give nonsense.
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    const err = new Error(
      `symbols.txt is UTF-16, not UTF-8: ${file}. Save it as "UTF-8 with BOM" (Notepad > Save as > Encoding: UTF-8 with BOM).`
    );
    err.code = 'SYMBOLS_ENCODING';
    throw err;
  }

  // Heuristic: UTF-8 Persian text decoded as UTF-8 has no NUL bytes.
  const text = buf.toString('utf8');
  if (text.includes('\u0000')) {
    const err = new Error(
      `symbols.txt contains NUL bytes, it is probably not UTF-8: ${file}. Save it as "UTF-8 with BOM".`
    );
    err.code = 'SYMBOLS_ENCODING';
    throw err;
  }

  const parsed = parseSymbols(text);
  if (parsed.symbols.length === 0) {
    const err = new Error(`symbols.txt is empty after trimming: ${file}`);
    err.code = 'SYMBOLS_EMPTY';
    throw err;
  }
  return parsed;
}

module.exports = { parseSymbols, readSymbols };
