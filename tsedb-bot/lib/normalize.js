'use strict';

/**
 * Persian/Arabic text normalisation used for *matching only*.
 * Values written to disk are never normalised.
 *
 * Handles: Arabic yeh/kaf -> Persian, ZWNJ, kashida, diacritics,
 * Persian/Arabic-Indic digits -> ASCII, Arabic punctuation, spacing.
 */
function normalizeFa(input) {
  if (input == null) return '';
  let s = String(input);
  s = s.replace(/\uFEFF/g, '');
  s = s.replace(/[\u064A\u0649\u06CC\u06D2]/g, '\u06CC'); // ي ى ی ے -> ی
  s = s.replace(/[\u0643]/g, '\u06A9'); // ك -> ک
  s = s.replace(/[\u0629\u06C0\u06C1]/g, '\u0647'); // ة ۀ ہ -> ه
  s = s.replace(/[\u0623\u0625\u0622]/g, '\u0627'); // أ إ آ -> ا
  s = s.replace(/[\u0624]/g, '\u0648'); // ؤ -> و
  s = s.replace(/[\u0640]/g, ''); // kashida
  s = s.replace(/[\u064B-\u0652\u0670]/g, ''); // diacritics
  s = s.replace(/[\u200C\u200D\u200E\u200F\u202A-\u202E]/g, ''); // ZWNJ/ZWJ/bidi marks
  s = s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  s = s.replace(/[\u060C\u061B]/g, ','); // ، ؛
  s = s.replace(/[\u061F]/g, '?');
  s = s.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
  s = s.replace(/\s+/g, ' ');
  return s.trim();
}

/** Aggressive key for fuzzy comparison: no spaces, no brackets, no punctuation. */
function looseKey(input) {
  return normalizeFa(input)
    .replace(/[()\[\]{}«»"'`]/g, '')
    .replace(/[\s\-–—_.,:;،?؟!*+\\/|]+/g, '')
    .toLowerCase();
}

module.exports = { normalizeFa, looseKey };
