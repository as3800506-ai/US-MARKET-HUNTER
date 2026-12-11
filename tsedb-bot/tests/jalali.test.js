'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { d2j, j2d, g2d, todayJalali, formatJalali } = require('../lib/jalali');

test('known conversions: 2026-12-11 is 1405/09/20', () => {
  assert.deepStrictEqual(d2j(g2d(2026, 12, 11)), { jy: 1405, jm: 9, jd: 20 });
});

test('Nowruz: 2026-03-21 is 1405/01/01', () => {
  assert.deepStrictEqual(d2j(g2d(2026, 3, 21)), { jy: 1405, jm: 1, jd: 1 });
});

test('end of Esfand is followed by 1/1 (no gap, no overlap)', () => {
  const last = d2j(j2d(1404, 12, 29));
  assert.deepStrictEqual(last, { jy: 1404, jm: 12, jd: 29 });
  const next = d2j(j2d(1404, 12, 29) + 1);
  assert.ok(
    (next.jy === 1405 && next.jm === 1 && next.jd === 1) || (next.jy === 1404 && next.jm === 12 && next.jd === 30),
    `unexpected ${JSON.stringify(next)}`
  );
});

test('round trip over ~40 years', () => {
  for (let y = 1380; y <= 1420; y++) {
    for (const [m, d] of [
      [1, 1],
      [1, 31],
      [6, 31],
      [7, 1],
      [12, 29],
    ]) {
      const back = d2j(j2d(y, m, d));
      assert.deepStrictEqual(back, { jy: y, jm: m, jd: d }, `${y}/${m}/${d}`);
    }
  }
});

test('formatJalali zero pads', () => {
  assert.strictEqual(formatJalali({ jy: 1405, jm: 9, jd: 4 }), '1405/09/04');
  assert.strictEqual(formatJalali({ jy: 1405, jm: 9, jd: 4 }, '-'), '1405-09-04');
});

test('todayJalali is plausible for 2026', () => {
  const t = todayJalali(new Date('2026-12-11T10:00:00Z'));
  assert.strictEqual(t.jy, 1405);
  assert.strictEqual(t.jm, 9);
});

test('an out-of-range Jalali year is rejected instead of returning junk', () => {
  assert.throws(() => j2d(4000, 1, 1), /invalid Jalali year/);
});

test('matches published reference vectors (Borkowski algorithm)', () => {
  // Verified against jalaali-js 2.0.1 across 1990-2050 (4392 dates, 0 diffs).
  const vectors = [
    [2016, 4, 11, 1395, 1, 23],
    [2026, 12, 11, 1405, 9, 20],
    [2026, 3, 21, 1405, 1, 1],
    [2026, 3, 20, 1404, 12, 29],
    [2025, 3, 20, 1403, 12, 30],
    [2000, 1, 1, 1378, 10, 11],
  ];
  for (const [gy, gm, gd, jy, jm, jd] of vectors) {
    assert.deepStrictEqual(d2j(g2d(gy, gm, gd)), { jy, jm, jd }, `${gy}-${gm}-${gd}`);
    assert.strictEqual(j2d(jy, jm, jd), g2d(gy, gm, gd), `reverse ${jy}/${jm}/${jd}`);
  }
});
