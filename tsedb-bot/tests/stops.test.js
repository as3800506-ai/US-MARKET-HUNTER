'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { STOP_PATTERNS } = require('../lib/site');

/** Mirror of the matching half of checkStopConditions, for offline testing. */
function classify(title, body) {
  const haystack = `${title}\n${body}`;
  const tiny = body.trim().length < 60;
  for (const p of STOP_PATTERNS) {
    if (p.re.test(haystack)) {
      if (p.reason === 'error-page' && !tiny && !p.re.test(title)) continue;
      return p.reason;
    }
  }
  return null;
}

test('captcha text in any spelling stops the run', () => {
  assert.strictEqual(classify('', 'لطفا کد امنیتی را وارد کنید'), 'captcha');
  assert.strictEqual(classify('', 'Please solve the CAPTCHA'), 'captcha');
  assert.strictEqual(classify('', 'reCAPTCHA'), 'captcha');
});

test('403 and 429 are detected', () => {
  assert.strictEqual(classify('403 Forbidden', 'Forbidden'), 'http-403');
  assert.strictEqual(classify('', 'Error 429'), 'http-429');
  assert.strictEqual(classify('', 'Too Many Requests'), 'http-429');
});

test('a 5xx server error page stops the run', () => {
  assert.strictEqual(classify('', 'Internal Server Error'), 'http-5xx');
  assert.strictEqual(classify('', '502 Bad Gateway'), 'http-5xx');
});

test('a short page with a generic error word is an error page', () => {
  assert.strictEqual(classify('خطا', 'خطا در دریافت اطلاعات'), 'error-page');
});

test('a long page that merely mentions خطا in help text does not stop', () => {
  const body = 'راهنما: '.repeat(30) + ' در صورت خطا دوباره تلاش کنید. ' + 'متن '.repeat(40);
  assert.strictEqual(classify('پایگاه داده', body), null);
});

test('a normal page is not classified as an error', () => {
  assert.strictEqual(classify('پایگاه داده بورس', 'جریان نقدینگی نمادها بازار سهام'), null);
});

test('digits inside data are not mistaken for an HTTP status', () => {
  // A number like 1403123 contains 403/429 as substrings but not as tokens.
  assert.strictEqual(classify('', 'ارزش خرید 1403123 و تعداد 9429000'), null);
});
