'use strict';

/**
 * Jalali (Persian) calendar helpers — pure arithmetic, no dependencies,
 * so they can be unit-tested offline.
 *
 * Algorithm: the well-known jalaali-js integer algorithm
 * (Borkowski / "khayyam" style break points). Valid for 1178–1633 Jalali.
 */

/*
 * The Borkowski algorithm is defined over *truncating* integer division
 * (`~~(a/b)`), not Math.floor. The two differ for negative intermediate
 * values, and using Math.floor silently shifts the result by days — and,
 * for a date late in the year, by a whole solar year. Keep `~~` semantics.
 */
function div(a, b) {
  return ~~(a / b);
}
function mod(a, b) {
  return a - ~~(a / b) * b;
}

function jalCal(jy) {
  const breaks = [
    -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394,
    2456, 3178,
  ];
  const bl = breaks.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = breaks[0];
  let jump = 0;

  if (jy < jp || jy >= breaks[bl - 1]) throw new Error(`jalCal: invalid Jalali year ${jy}`);

  for (let i = 1; i < bl; i++) {
    const jm = breaks[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;

  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  // Leap status of `jy` within its 33-year cycle (0 means jy is leap).
  let adjusted = n;
  if (jump - n < 6) adjusted = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(adjusted + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

function g2d(gy, gm, gd) {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn) {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy, jm, jd) {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn) {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(r.gy, 3, r.march);

  // Days since Farvardin 1 of this Jalaali year.
  let k = jdn - jdn1f;
  if (k >= 0) {
    if (k <= 185) {
      // First six months are 31 days each.
      return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    }
    // Remaining months are 30 days each; 186 = 6*31 is the offset of Mehr 1.
    k -= 186;
  } else {
    // The JDN falls in the previous Jalaali year (before Farvardin 1).
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

function todayJalali(now = new Date()) {
  const gy = now.getFullYear();
  const gm = now.getMonth() + 1;
  const gd = now.getDate();
  return d2j(g2d(gy, gm, gd));
}

function formatJalali({ jy, jm, jd }, sep = '/') {
  const p = (n) => String(n).padStart(2, '0');
  return `${jy}${sep}${p(jm)}${sep}${p(jd)}`;
}

module.exports = { d2j, j2d, g2d, d2g, jalCal, todayJalali, formatJalali };
