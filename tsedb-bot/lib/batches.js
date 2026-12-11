'use strict';

const cfg = require('./config');

/**
 * Split symbols into fixed-size batches (default 12).
 * 837 symbols -> 69 batches of 12 + 1 batch of 9 = 70 batches.
 * Batch numbering starts at 1 and maps 1:1 to bNNN.csv.
 */
function makeBatches(symbols, size = cfg.BATCH_SIZE) {
  if (!Array.isArray(symbols) || symbols.length === 0) {
    throw new Error('makeBatches: empty symbol list');
  }
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`makeBatches: bad batch size ${size}`);
  }
  const batches = [];
  for (let i = 0; i < symbols.length; i += size) {
    batches.push({
      index: batches.length + 1,
      symbols: symbols.slice(i, i + size),
    });
  }
  return batches;
}

/** b001 ... b070 (3 digits, zero padded). */
function batchFileName(index, ext = 'csv') {
  return `b${String(index).padStart(3, '0')}.${ext}`;
}

/**
 * The site caps a request at 100 cells = symbols x variables.
 * Refuse to build a request we know is over the cap.
 */
function assertWithinSiteLimit(symbolCount, variableCount = cfg.VARIABLES_8.length) {
  const cells = symbolCount * variableCount;
  if (cells > 100) {
    throw new Error(
      `site limit exceeded: ${symbolCount} symbols x ${variableCount} variables = ${cells} > 100`
    );
  }
  return cells;
}

module.exports = { makeBatches, batchFileName, assertWithinSiteLimit };
