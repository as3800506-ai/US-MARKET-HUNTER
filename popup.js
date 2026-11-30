document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  const url = new URL(chrome.runtime.getURL('app.html'));
  url.searchParams.set('q', document.getElementById('term').value.trim());
  chrome.tabs.create({ url: url.href });
});
