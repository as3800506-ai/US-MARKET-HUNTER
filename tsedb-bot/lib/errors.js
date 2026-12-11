'use strict';

/** A stop rule fired (captcha, 403, 429, error page, unexpected dialog...). */
class StopRuleError extends Error {
  constructor(reason, detail) {
    super(`STOP RULE [${reason}] ${detail}`);
    this.name = 'StopRuleError';
    this.reason = reason;
    this.detail = detail || '';
  }
}

/** The page does not look like what we expect (tree changed, layout changed). */
class UiError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'UiError';
    this.detail = detail || '';
  }
}

module.exports = { StopRuleError, UiError };
