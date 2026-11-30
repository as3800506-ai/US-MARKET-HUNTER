import { search, company, quote, health } from './data/sources.js';
async function dispatch(message) {
  switch (message?.type) {
    case 'search':
      if (typeof message.term !== 'string' || !message.term.trim() || message.term.length > 100) break;
      return search(message.term);
    case 'company':
      if (typeof message.cik === 'string' && /^\d{10}$/.test(message.cik)) return company(message.cik);
      break;
    case 'quote':
      if (typeof message.ticker === 'string' && /^[A-Z0-9.-]{1,20}$/i.test(message.ticker)) return quote(message.ticker);
      break;
    case 'health': return health();
    case 'contact': {
      const email = message.email;
      if (typeof email !== 'string' || email.length > 254 || (email && !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(email))) break;
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1], addRules: email ? [{
        id: 1, priority: 1,
        condition: { requestDomains: ['www.sec.gov', 'data.sec.gov'], initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] },
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'User-Agent', operation: 'set', value: `US Market Hunter ${email}` }] }
      }] : [] });
      await chrome.storage.local.set({ email });
      return true;
    }
  }
  throw new Error('درخواست یا ورودی نامعتبر است');
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  dispatch(message).then(value => respond({ value }), error => respond({ error: error.message }));
  return true;
});
