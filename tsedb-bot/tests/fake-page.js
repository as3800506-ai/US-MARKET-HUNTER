'use strict';

/**
 * A minimal puppeteer-Page lookalike backed by jsdom.
 *
 * It supports exactly the surface our bot uses:
 *   page.evaluate(fnOrString, ...args), page.evaluateHandle(fn, ...args),
 *   page.goto, page.title, page.url, page.keyboard.*, page.on/off
 *
 * It does NOT emulate layout, focus or Angular change detection. It exists to
 * prove the code paths are wired correctly against real DOM, not to prove the
 * site works.
 */

const { JSDOM } = require('jsdom');
const { BOOTSTRAP_SRC } = require('../lib/page-fn');

class FakeElementHandle {
  constructor(window, el) {
    this.window = window;
    this.el = el;
  }
  asElement() {
    return this;
  }
  async evaluate(fn, ...args) {
    const f = typeof fn === 'function' ? fn : new this.window.Function('return (' + fn + ')')();
    return f(this.el, ...args);
  }
  async click() {
    const opts = {};
    if (this.el.scrollIntoView) this.el.scrollIntoView(opts);
    this.el.click();
  }
  async type(text) {
    if ('value' in this.el) {
      this.el.value = (this.el.value || '') + text;
      this.el.dispatchEvent(new this.window.Event('input', { bubbles: true }));
    }
    this._typed = (this._typed || '') + text;
  }
}


/** jsdom gaps our page code relies on. Applied to every window we build. */
function installPolyfills(window) {
  if (!('innerText' in window.HTMLElement.prototype)) {
    Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
      get() {
        return this.textContent;
      },
      set(v) {
        this.textContent = v;
      },
      configurable: true,
    });
  }
}

function makeFakePage(html, opts = {}) {
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: 'outside-only', url: opts.url || 'https://www.tse.ir/tsedb/main-page' });
  const { window } = dom;

  // No layout in jsdom: give everything a visible box unless marked hidden.
  window.Element.prototype.getBoundingClientRect = function () {
    if (this.getAttribute && this.getAttribute('data-hidden') === '1') {
      return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 };
    }
    return { width: 120, height: 24, top: 10, left: 10, right: 130, bottom: 34, x: 10, y: 10 };
  };
  window.HTMLElement.prototype.scrollIntoView = function () {};

  // Emulate Angular Material: clicking a checkbox row flips aria-checked.
  // We flip the attribute and then let the native dispatch run, so listeners
  // still receive a bubbling click.
  const nativeClick = window.HTMLElement.prototype.click;
  window.HTMLElement.prototype.click = function () {
    const isBox = this.tagName === 'MAT-CHECKBOX' || this.getAttribute('role') === 'checkbox';
    if (isBox) {
      this.setAttribute('aria-checked', this.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
    }
    return nativeClick.call(this);
  };
  // jsdom has no innerText; our page code falls back to textContent, but the
  // tree/visibility helpers read innerText first, so provide it.
  installPolyfills(window);
  window.eval(BOOTSTRAP_SRC);

  const listeners = { dialog: [] };
  const keys = [];

  const page = {
    _window: window,
    _dom: dom,
    _keys: keys,
    _navigations: 0,
    _evaluateOnNewDocumentSrc: null,

    async evaluate(fn, ...args) {
      if (typeof fn === 'string') {
        // Our code passes BOOTSTRAP_SRC as a string.
        const res = page._window.eval(fn);
        await new Promise((r) => setTimeout(r, 0));
        return res === undefined ? true : res;
      }
      // Real page.evaluate runs the function INSIDE the page, so `document`,
      // `window`, etc. are the page's globals. Emulate that by evaluating the
      // function inside the jsdom window realm with the args JSON-injected.
      const win = page._window;
      win.__pageArgs = args;
      // Serialise the source so `document`/`window` resolve in the page realm,
      // exactly like a real page.evaluate.
      const result = win.eval(`(${fn.toString()}).apply(null, __pageArgs)`);
      delete win.__pageArgs;
      return result;
    },

    async evaluateHandle(fn, ...args) {
      const win = page._window;
      win.__pageArgs = args;
      const el = win.eval(`(${fn.toString()}).apply(null, __pageArgs)`);
      delete win.__pageArgs;
      return new FakeElementHandle(win, el || null);
    },

    async goto(url) {
      page._navigations++;
      page._url = url;
      // Simulate a reload: rerender from the original HTML unless a stub says otherwise.
      if (opts.onGoto) {
        const next = opts.onGoto(url, page._navigations);
        if (next) {
          page._dom = new JSDOM(next, { pretendToBeVisual: true, runScripts: 'outside-only', url });
          page._window = page._dom.window;
          page._window.Element.prototype.getBoundingClientRect = window.Element.prototype.getBoundingClientRect;
          page._window.HTMLElement.prototype.scrollIntoView = function () {};
          installPolyfills(page._window);
          page._window.eval(BOOTSTRAP_SRC);
        }
      }
      return { status: () => (opts.status ? opts.status(page._navigations) : 200) };
    },

    url() {
      return page._url || dom.window.location.href;
    },

    async title() {
      return (page._window || dom.window).document.title;
    },

    async content() {
      return (page._window || dom.window).document.documentElement.outerHTML;
    },

    async screenshot() {
      return Buffer.from('fake-png');
    },

    async setViewport() {},
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},

    keyboard: {
      async press(k) {
        keys.push(k);
      },
      async down() {},
      async up() {},
      async type(t) {
        keys.push(t);
      },
    },

    on(evt, cb) {
      (listeners[evt] = listeners[evt] || []).push(cb);
    },
    off() {},
    once() {},

    async evaluateOnNewDocument(src) {
      page._evaluateOnNewDocumentSrc = src;
    },

    _fireDialog(type, message) {
      for (const cb of listeners.dialog || []) cb({ type: () => type, message: () => message, dismiss: async () => {} });
    },
  };

  return page;
}

module.exports = { makeFakePage, FakeElementHandle };
