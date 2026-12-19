// CI only. Install on an isolated Playwright browser context with serviceWorkers:'block'.
// All requests are fulfilled from memory or blocked. Never put this file in an extension ZIP.
export const sendSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const sendPaths = ['/fictional-demo', '/mock-accept', '/fictional-send', '/mock-send', '/wizard-1', '/wizard-2', '/wizard-done', '/wizard-away',
  '/entry', '/entry-done', '/entry-menu', '/slow-entry', '/slow-done', '/depend', '/depend-lost', '/edit'];
const head = '<!doctype html><html lang="ja"><meta charset="utf-8"><link rel="icon" href="data:,"><title>架空受付</title>';
// The page handles the send itself and stays. It writes its words again without taking the
// former ones away; they stay as they are for 202, and go for an error.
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
    if (response.status !== 202) el('result').textContent = response.ok ? '受付' : '';
  };
</script></html>`;
// Sending moves the page on, as an ordinary form does.
const moves = head + `<form action="/mock-send" method="post"><label>依頼番号<input id="case" name="case"></label>
<button id="submit" type="submit">架空登録</button></form></html>`;

// Several pages, as business sites have them. Both buttons have the same id; only their words differ.
const options = kind => [['', '-'], ['N', '北'], ['S', '南']].map(([value, text]) =>
  '<option value="' + value + '"' + (value === kind ? ' selected' : '') + '>' + text + '</option>').join('');
const plain = text => text.replace(/[^\w-]/g, '');
// Choosing in the list sends the form to its own page, which shows the values again, or forgets the name.
const depend = (own, keeps) => body => { const sent = new URLSearchParams(body); return `<form action="${own}" method="post">
<label>氏名<input id="name" name="name" value="${keeps ? plain(sent.get('name') ?? '') : ''}"></label>
<label>区分<select id="kind" name="kind" onchange="this.form.submit()">${options(sent.get('kind') ?? '')}</select></label>
<button formaction="/entry-done">登録する</button></form>`; };
const wizard = {
  '/depend': depend('/depend', true),
  '/depend-lost': depend('/depend-lost', false),
  // Fields that hold something already; the list has no empty choice. Saving shows the form again.
  '/edit': `<form action="/edit" method="post"><label>氏名<input id="name" name="name" value="FORMER"></label>
<label>区分<select id="kind" name="kind"><option value="N">北</option><option value="S" selected>南</option></select></label><button>保存する</button></form>`,
  // The send leaves two seconds after the press.
  '/slow-entry': `<form action="/slow-done" method="post"><label>氏名<input id="name" name="name"></label>
<label>区分<select id="kind" name="kind">${options('')}</select></label><button>登録する</button></form><script>
  document.querySelector('form').onsubmit = ev => { ev.preventDefault(); setTimeout(() => ev.target.submit(), 2000); };
</script>`,
  '/slow-done': `<p>受付しました</p><p><a href="/slow-entry">続けて登録</a></p>`,
  '/wizard-1': `<form action="/wizard-2" method="post"><label>氏名<input id="name" name="name"></label><button id="go">次へ</button></form>`,
  // The first field comes late; typing in it builds the second one anew; the button asks first.
  '/wizard-2': `<p id="busy">読込中</p><form action="/wizard-done" method="post"><span id="late"></span>
<label>番号<input id="code" name="code"></label><button id="go">登録</button></form><script>
  setTimeout(() => {
    document.getElementById('late').innerHTML = '<label>メモ<input id="memo" name="memo"></label>';
    document.getElementById('memo').addEventListener('input', () => { const old = document.getElementById('code'); old.replaceWith(old.cloneNode()); });
  }, 900);
  setTimeout(() => document.getElementById('busy').remove(), 700);
  document.getElementById('go').onclick = () => confirm('送信しますか');
</script>`,
  '/wizard-done': `<p>処理しています</p><script>setTimeout(() => { document.querySelector('p').innerHTML = '受付<b>しました</b>'; }, 800);</script>`,
  // One form for each row. After the send another page is shown; its links have no id, nor has the button.
  '/entry': `<form action="/entry-done" method="post"><label>氏名<input id="name" name="name"></label>
<label>区分<select id="kind" name="kind"><option value="">-</option><option value="N">北</option><option value="S">南</option></select></label><button>登録する</button></form>`,
  '/entry-done': `<p>受付しました</p><p><a href="/entry">続けて登録</a></p><p><a href="/entry-menu">一覧へ戻る</a></p>
<p><a class="twin" href="/entry">詳細</a></p><p><a class="twin" href="/entry">詳細</a></p>
<p><a id="beside" target="_blank" href="/entry">別のタブで開く</a></p>`,
  '/entry-menu': `<p>一覧</p>`,
  '/wizard-away': `<form><label>メモ<input id="memo" name="memo"></label></form><script>window.seen = [];
  for (const type of ['input', 'change', 'click']) document.addEventListener(type, () => window.seen.push(type), true);</script>`,
};

export function createSendFixture() {
  const posted = [], accepted = [];
  let attempts = 0, sends = 0, blocked = 0;
  const routeRequest = async route => {
    const req = route.request(), url = new URL(req.url());
    const deny = () => { ++blocked; return route.abort('blockedbyclient'); };
    const page = body => route.fulfill({status:200, contentType:'text/html; charset=utf-8', body});
    if (!sendSites.includes(url.origin) || url.search || url.hash) return deny();
    if (req.method() === 'GET' && req.isNavigationRequest() && url.pathname === '/fictional-demo') return page(stays);
    if (req.method() === 'GET' && req.isNavigationRequest() && url.pathname === '/fictional-send') return page(moves);
    if (Object.hasOwn(wizard, url.pathname) && req.isNavigationRequest()) {
      if (req.method() === 'POST') posted.push([url.pathname, req.postData() ?? '']);
      const body = wizard[url.pathname];
      return page(head + (typeof body === 'function' ? body(req.postData() ?? '') : body) + '</html>');
    }
    if (req.method() !== 'POST') return deny();
    if (url.pathname === '/mock-accept' && req.resourceType() === 'fetch') { ++attempts; accepted.push(req.postData() ?? '');
      const status = /^OLD-/.test(req.postData()) ? 202 : /^NG-/.test(req.postData()) ? 500 : 200;
      return route.fulfill({ status, contentType: 'text/html; charset=utf-8', body: 'ok' }); }
    if (url.pathname === '/mock-send' && req.isNavigationRequest()) { ++sends; return page(head + '<p>受付</p></html>'); }
    return deny();
  };
  return Object.freeze({routeRequest, counts:() => ({attempts, sends, blocked}), posts:() => posted.slice(), accepted:() => accepted.slice()});
}
