// CI only. Install on an isolated Playwright browser context with serviceWorkers:'block'.
// All requests are fulfilled from memory or blocked. Never put this file in an extension ZIP.
export const sendSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const sendPaths = ['/fictional-demo', '/mock-accept', '/fictional-send', '/mock-send'];
const head = '<!doctype html><html lang="ja"><meta charset="utf-8"><link rel="icon" href="data:,"><title>架空受付</title>';
// The page handles the send itself and stays.
const stays = head + `<style>#result{display:inline-block;min-width:5em;min-height:1.5em} #deep{position:absolute;top:150vh}</style>
<form id="practice" action="/mock-accept" method="post"><label>依頼番号<input id="case"></label><label>試行キー<input id="attempt" name="attempt"></label>
<button id="next" type="button">詳細を表示</button><output id="details"></output> <span id="plain">対象外の文字</span>
<button id="submit" type="submit">架空登録</button></form>
<div id="deep">スクロール対象</div><span id="result"></span>
<script>
  const el = id => document.getElementById(id);
  el('next').onclick = () => { el('details').textContent = '詳細'; };
  el('practice').onsubmit = async ev => { ev.preventDefault();
    const response = await fetch('/mock-accept', {method:'POST', body:el('case').value});
    el('result').textContent = response.ok ? '受付' : '';
  };
</script></html>`;
// Sending moves the page on, as an ordinary form does.
const moves = head + `<form action="/mock-send" method="post"><label>依頼番号<input id="case" name="case"></label>
<button id="submit" type="submit">架空登録</button></form></html>`;

export function createSendFixture() {
  let attempts = 0, sends = 0, blocked = 0;
  const routeRequest = async route => {
    const req = route.request(), url = new URL(req.url());
    const deny = () => { ++blocked; return route.abort('blockedbyclient'); };
    const page = body => route.fulfill({status:200, contentType:'text/html; charset=utf-8', body});
    if (!sendSites.includes(url.origin) || url.search || url.hash) return deny();
    if (req.method() === 'GET' && req.isNavigationRequest() && url.pathname === '/fictional-demo') return page(stays);
    if (req.method() === 'GET' && req.isNavigationRequest() && url.pathname === '/fictional-send') return page(moves);
    if (req.method() !== 'POST') return deny();
    if (url.pathname === '/mock-accept' && req.resourceType() === 'fetch') { ++attempts; return page('ok'); }
    if (url.pathname === '/mock-send' && req.isNavigationRequest()) { ++sends; return page(head + '<p>受付</p></html>'); }
    return deny();
  };
  return Object.freeze({routeRequest, counts:() => ({attempts, sends, blocked})});
}
