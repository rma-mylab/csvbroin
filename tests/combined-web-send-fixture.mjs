import { searchForm } from './combined-web-search.mjs';

// CI only. Install on an isolated Playwright browser context with serviceWorkers:'block'.
// All requests are fulfilled from memory or blocked. Never put this file in an extension ZIP.
export const sendSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const sendPaths = ['/fictional-demo', '/mock-accept', '/fictional-send', '/mock-send', '/wizard-1', '/wizard-2', '/wizard-done', '/wizard-away',
  '/entry', '/entry-done', '/entry-menu', '/slow-entry', '/slow-done', '/depend', '/depend-lost', '/edit', '/fields', '/old', '/shift', '/completion-dialog', '/search-form', '/repeat', '/numbers', '/confirm', '/twins', '/slow-confirm',
  '/twin-names', '/twin-headings', '/twin-radios', '/slow-fields', '/slow-screens', '/find-items', '/find-sorts'];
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
// Every kind of field. Some real boxes are hidden, as many sites do it, and drawn in their labels.
// Sending shows the form again, and a moment later a receipt with a number of its own.
let receipts = 0;
const fields = body => `<style>form{display:grid;grid-template-columns:repeat(3,1fr);gap:6px} fieldset{margin:0}
.switch input{position:absolute;width:1px;height:1px;margin:-1px;clip-path:inset(50%)} .switch span::before{content:'\\2610  '} .switch input:checked+span::before{content:'\\2611  '}
.card{display:inline-block;padding:6px 12px;border:1px solid #567} .card input{display:none}</style>
<form action="/fields" method="post"><label>メール<input id="mail" name="mail" type="email"></label><label>電話<input id="tel" name="tel" type="tel"></label>
<label>数量<input name="count" type="number" max="5"></label><label>希望日<input id="day" name="day" type="date"></label>
<label>検索語<input id="word" name="word" type="search"></label><label>参考URL<input id="site" name="site" type="url"></label>
<div><input type="hidden" name="agree" value="0"><input id="agree" name="agree" type="checkbox" value="1"><label for="agree">同意する</label></div>
<label class="switch"><input id="news" name="news" type="checkbox"><span>連絡を受け取る</span></label>
<fieldset><legend>配送</legend><label class="card"><input id="normal" name="plan" type="radio" value="normal" checked>標準</label><label class="card"><input id="fast" name="plan" type="radio" value="fast">急ぎ</label></fieldset>
<fieldset><legend>地域</legend><input id="east" name="area" type="radio" value="e"><label for="east">東日本</label><input id="west" name="area" type="radio" value="w"><label for="west">西日本</label></fieldset>
<label>部署<select id="dept" name="dept"><option value="">選択してください</option><option value="10">営業</option><option value="20">総務</option></select></label>
<input type="hidden" name="changes"><button id="send" formnovalidate>登録する</button></form>
<form id="search"><label><input name="plan" type="radio">急ぎ</label></form><p id="receipt"></p><script>window.changes = [];
  const form = document.querySelector('form');
  form.addEventListener('change', ev => { window.changes.push(ev.target.id || ev.target.name); form.elements.changes.value = window.changes.join(' '); });
  ${body ? `setTimeout(() => { document.getElementById('receipt').textContent = '受付番号 ${++receipts}'; }, 1500);` : ''}</script>`;
// An old form laid out in tables: no field has an id, and only the radio buttons have a name. What
// was typed is put together when it is sent. The other form has a field without a heading.
const old = body => `<form><input name="q"><button>検索</button></form><hr>${body ? '<p>受け付けました</p>' : ''}
<form class="main" action="/old" method="post"><table border="1"><tr><th colspan="4">架空の申請</th></tr>
<tr><td>氏名<font color="red">※</font></td><td><input class="a"></td><td>区分</td><td><select class="b"><option value="">-</option><option value="N">北</option><option value="S">南</option></select></td></tr>
<tr><td>電話</td><td colspan="3"><input class="c" size="4">-<input class="d" size="8"></td></tr>
<tr><td>連絡</td><td colspan="3"><input type="checkbox" class="e">メール <input type="checkbox" class="f">郵便</td></tr>
<tr><td>配送</td><td colspan="3"><input type="radio" name="way" class="g" value="1">標準　<input type="radio" name="way" class="h" value="2">急ぎ</td></tr>
<tr><td>備考</td><td colspan="3"><textarea class="i"></textarea></td></tr></table>
<input type="hidden" name="all"><input type="submit" value="登録する"></form><script>
  const form = document.querySelector('.main');
  form.onsubmit = () => { form.elements.all.value = [...form.querySelectorAll('[class]')].map(el => ['checkbox', 'radio'].includes(el.type) ? Number(el.checked) : el.value).join('|'); };
</script>`;
// Every id is another one each time the page is loaded.
let loads = 0;
const shift = body => { const id = n => 'ctl' + (1000 * ++loads + n); return `${body ? '<p>受け付けました</p>' : ''}<form id="${id(0)}" class="main" action="/shift" method="post">
<p><label>氏名 <input id="${id(1)}" name="name"></label></p><p>番号 <input id="${id(2)}" class="b"></p>
<p><label><input type="checkbox" id="${id(3)}" name="opt" value="east">東</label> <label><input type="checkbox" id="${id(4)}" name="opt" value="west">西</label></p>
<p><input type="radio" id="${id(5)}" name="way" value="1">標準 <input type="radio" id="${id(6)}" name="way" value="2">急ぎ</p>
<input type="hidden" name="code"><button id="${id(7)}" onclick="this.form.elements.code.value=document.querySelector('.b').value">登録する</button></form>`; };
const field = (cls, id, name = 'n') => `<label>品名<input class="${cls}" id="${id}"${name && ` name="${name}"`}></label><br>`;
const twinForm = fields => `<form>${fields}<button type="button">登録</button></form>`;
const group = (cls, id) => `<form id="${id}">${['甲', '乙'].map(x => `<label><input type="radio" class="${cls}" name="g" value="${x}">${x}</label>`).join('')}</form>`;
const wizard = {
  '/search-form': searchForm,
  // Two screens on one page (#98). "次へ" shows the second one, whose button is built anew each time, with
  // another id, and sends. Two seconds later the first screen is back. What was sent is kept in window.sent.
  '/confirm': `<div id="screen"></div><script>
  window.sent = []; let built = 0;
  const screen = document.getElementById('screen');
  const entry = () => { screen.innerHTML = '<label>品名<input id="item"></label><button id="next" type="button">次へ</button>';
    document.getElementById('next').onclick = confirmation; };
  const confirmation = () => { const value = document.getElementById('item').value;
    screen.innerHTML = '<p>確認</p><button id="look" type="button">内容を確認</button><button id="send' + ++built + '" class="send" type="button">登録</button>';
    screen.querySelector('.send').onclick = () => { sent.push(value); setTimeout(entry, 2000); }; };
  entry();
</script>`,
  // Two buttons of the same words, each in a form of its own (#97). window.pressed keeps which was pressed.
  '/twins': `<form><button class="x" id="i1">追加</button></form><form><button class="y" id="other">追加</button></form><script>
  window.pressed = [];
  addEventListener('submit', ev => { ev.preventDefault(); pressed.push(ev.submitter.className); });
</script>`,
  // A screen with two send buttons of the same words, or with one, and the confirm screen that
  // comes a moment after a press, on the same page.
  '/slow-confirm': `<form id="screen"></form><script>
  window.pressed = [];
  const send = (name, id) => '<button class="' + name + '" id="' + id + '">登録</button>';
  const screens = { pair: send('top', 'nt') + '<p>内容</p>' + send('bottom', 'nb'), one: send('entry', 'reg1'), confirm: send('confirm', 'n2') };
  window.show = name => { document.getElementById('screen').innerHTML = screens[name]; };
  addEventListener('submit', ev => { ev.preventDefault(); pressed.push(ev.submitter.className);
    if (ev.submitter.className !== 'confirm') setTimeout(show, 1500, 'confirm'); });
  show('pair');
</script>`,
  // Two fields of one heading, with one name or none, and two groups of radio buttons of one name (#107).
  '/twin-names': twinForm(field('x', 'i1') + field('y', 'other')),
  '/twin-headings': twinForm(field('x', 'i1', '') + field('y', 'other', '')),
  '/twin-radios': group('x', 'i1') + group('y', 'other'),
  // A screen with two such fields and groups, and the next one, with one of each, a moment after a press.
  // window.left keeps what the first screen held when it went.
  '/slow-fields': `<div id="screen"></div><script>
  window.left = null;
  const screens = ${JSON.stringify({ first: twinForm(field('a', 'p1') + field('b', 'q1')) + group('ga', 'f1') + group('gb', 'g1') + '<button type="button" id="next">次へ</button>',
    second: twinForm(field('c', 'p2')) + group('gc', 'f2') }).replaceAll('</', '<\\/')};
  window.held = () => Object.fromEntries([...document.querySelectorAll('input')].filter(x => x.type === 'radio' ? x.checked : x.value).map(x => [x.className, x.value]));
  window.show = name => { document.getElementById('screen').innerHTML = screens[name];
    if (name === 'first') document.getElementById('next').onclick = () => setTimeout(() => { left = held(); show('second'); }, 1500); };
  show('first');
</script>`,
  // An entry screen and a next one, 1.5 seconds after a press, with nothing but the words of their buttons in
  // common (#108). sessionStorage.kind: which ones; "post" sends the form, and the entry screen comes again; "names"
  // has nothing but the name in sessionStorage.who and plain words on the next screen, and so has "said", where the
  // entry screen says at once that it was sent. "print" has a button with other words on the entry screen, beside the one
  // of the next screen; "search" shows a result under the search, which stays there (#118). "back" and
  // "stays" have a way back on the confirm screen: the last screen comes 2.5 seconds after the send button, or never (#116). What the
  // extension pressed and wrote is kept in order, as screen.class.
  '/slow-screens': `<div id="screen"></div><script>
  const { kind = 'submit' } = sessionStorage;
  const button = (cls, words = '登録', more = '') => '<button class="' + cls + '" type="' + (['submit', 'post'].includes(kind) ? 'submit' : 'button') + '"' + more + '>' + words + '</button>';
  const item = (cls, id) => '<label>品名<input class="' + cls + '" name="n"' + id + '></label>';
  const memo = '<label>備考<input class="m" name="memo"></label>', next = cls => button(cls, '次へ', ' id="nx"');
  const find = '<label>番号<input class="m" name="kw"></label>' + button('s', '検索');
  const screens = kind === 'fields' ? { e: item('a', '') + next('t'), k: item('c', ' id="p2"') + next('u') } :
    ['names', 'said'].includes(kind) ? { e: memo + button('t'), k: '<h2>山田 様</h2><p>以下の内容で登録します</p>' + button('c') } :
    kind === 'print' ? { e: memo + button('p', '印刷') + button('b'), k: '<h2>確認</h2>' + button('c') } :
    kind === 'search' ? { e: find, k: find + '<h2>検索結果</h2><label>数量<input class="q" name="qty"></label>' + button('c') } :
    ['back', 'stays'].includes(kind) ? { e: memo + button('n', '次へ'), k: '<h2>確認</h2>' + button('c') + button('w', '一覧へ戻る'), d: '<h2>登録完了</h2>' + button('w', '一覧へ戻る') } :
    kind === 'plus' ? { e: memo + button('u', '＋') } : { e: memo + button('t'), k: '<h2>確認</h2>内容の確認 ' + button('c') };
  let now;
  const log = text => { sessionStorage.log = (sessionStorage.log ?? '') + ' ' + now + '.' + text; };
  window.show = name => { now = name; document.getElementById('screen').innerHTML = '<form method="post" action="/slow-screens">' + screens[name].replace('山田', sessionStorage.who ?? '山田') + '</form>'; };
  addEventListener('submit', ev => { if (kind !== 'post') ev.preventDefault(); });
  addEventListener('input', ev => log(ev.target.className + '=' + ev.target.value));
  addEventListener('click', ev => { const { className } = ev.target;
    if (ev.isTrusted || ev.target.tagName !== 'BUTTON') return;
    log(className);
    if (kind === 'said' && className === 't') document.getElementById('screen').append('登録しました');
    if (['t', 'p', 's'].includes(className) && kind !== 'post') setTimeout(show, 1500, 'k');
    if (className === 'n') setTimeout(show, 100, 'k');
    if (className === 'w') setTimeout(show, 100, 'e');
    if (className === 'c' && kind === 'back') setTimeout(show, 2500, 'd');
    if (className === 'c' && !['search', 'back', 'stays'].includes(kind)) setTimeout(show, 700, 'e'); });
  show('e');
</script>`,
  // A search and its result on one screen (#121). The heading and the result stay until the next one comes, 1.5 seconds
  // after the press where one is shown already. While it searches the field is closed and the button says so.
  '/find-items': `<div id="screen"></div><script>
  const items = { P1: 'ノート A4', P2: 'ノート', P3: '鉛筆', P4: 'ノート', X9: '見本' };
  window.show = code => { document.getElementById('screen').innerHTML = '<form><label>品番<input class="m" name="kw"></label><button type="button" class="s">検索</button></form>' +
    (code ? '<h2>検索結果</h2><p><span>品番：</span><span id="code">' + code + '</span></p><table><tr><th>品名</th><td id="name">' + items[code] + '</td></tr></table><button type="button" class="c">登録</button>' : ''); };
  addEventListener('click', ev => { const { className } = ev.target, field = document.querySelector('.m');
    if (ev.isTrusted || ev.target.tagName !== 'BUTTON') return;
    if (className === 'c') sessionStorage.sent = (sessionStorage.sent ?? '') + document.getElementById('code').textContent + ':' + document.getElementById('name').textContent + '|';
    if (className !== 's') return;
    const code = field.value;
    field.disabled = true;
    ev.target.textContent = '検索中…';
    if (items[code]) setTimeout(show, document.getElementById('name') ? 1500 : 50, code); });
  show(null);
</script>`,
  // The same with three keys. The sorts of a kind are taken away when the kind is chosen, and come a second later.
  '/find-sorts': `<form><label>区分<select id="kind"><option value="">-</option><option value="1">一般</option><option value="2">特別</option></select></label>
<label>種類<select id="sort"><option value="">-</option></select></label><label>品名<input id="name"></label><button type="button" id="find">検索</button></form><div id="screen"></div><script>
  const el = id => document.getElementById(id);
  el('kind').onchange = () => { el('sort').length = 1; setTimeout(() => { for (const x of [1, 2]) el('sort').add(new Option('種類' + x, x)); }, 1000); };
  window.show = item => { el('screen').innerHTML = item ? '<h2>検索結果</h2><table><tr>' + item.map(x => '<td>' + x + '</td>').join('') + '</tr></table><button type="button" id="send">登録</button>' : '';
    if (item) el('send').onclick = () => { sessionStorage.sent = (sessionStorage.sent ?? '') + item + '|'; }; };
  el('find').onclick = () => setTimeout(show, 1500, [el('kind').value, el('sort').value, el('name').value]);
</script>`,
  // One button that several steps press (#92), right under a field: its mark lies over that field.
  '/repeat': `<style>form{width:320px;margin-top:40px} input,#add{display:block;width:100%;box-sizing:border-box}</style>
<form><label>品名<input id="item"></label><button id="add" type="button">行を追加</button></form>
<script>window.added = []; document.getElementById('add').onclick = () => added.push(document.getElementById('item').value);</script>`,
  // Fields and buttons that tell in which order they were written and pressed.
  '/numbers': `<style>label{display:block;margin:24px 0}</style><form><label>あ<input id="a"></label><label>い<input id="b"></label><label>う<input id="c"></label></form>
<button id="p" type="button">追加</button> <button id="q" type="button">計算</button>
<script>window.log = []; for (const el of document.querySelectorAll('input')) el.oninput = () => log.push(el.id + '=' + el.value);
for (const el of document.querySelectorAll('button')) el.onclick = () => log.push(el.id);</script>`,
  '/old': old,
  '/shift': shift,
  '/fields': fields,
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
  '/completion-dialog': `<button id="begin">処理する</button> <button id="outside">OK</button> <button id="after">次に進む</button>
<script>
  window.effects = [];
  for (const id of ['begin', 'outside', 'after']) document.getElementById(id).onclick = () => effects.push(id);
  window.showCompletion = (kind, { twin = false, other = false } = {}) => {
    const box = document.createElement(kind === 'native' ? 'dialog' : 'div');
    box.setAttribute('role', 'dialog');
    box.id = 'confirmation';
    box.setAttribute('aria-label', '確認');
    box.innerHTML = '<p><a href="#" aria-hidden="true" style="display:contents">' +
      (other ? '削除しますか？' : '架空処理完了') + '</a></p>';
    for (let i = 0; i < (twin ? 2 : 1); i++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'OK';
      button.onclick = () => { effects.push(other ? 'other' : 'ok'); box.remove(); };
      box.append(button);
    }
    document.body.append(box);
    if (kind === 'native') box.showModal();
  };
</script>`,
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
