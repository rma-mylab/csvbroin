// The list of saved steps on the ordinary Web screen (#51 C-2): names, opening, files and
// deletion. It knows nothing of the page or of a run; the panel tells what is open. Nothing is
// ever started from here. Everything from a file is set as text.
import { acceptPlan, cleanPlanName, freePlanName } from './web-plans.mjs';

const fileNotes = Object.freeze({
  format: 'このファイルは、csvbroinの手順のJSONとして読み込めません。何も変えていません。',
  version: 'このファイルは、この版のcsvbroinでは使えない形式です。何も変えていません。',
});
const dateText = at => new Date(at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// panel: { state(), open(item), clear(text), rename(name) }. state: { id, name, origin, busy,
// live, failed }, for the steps that are on screen now.
export function mountSavedPlans(document, store, panel) {
  const $ = id => document.getElementById(id);
  let removed = [], note = '', drawn = null;
  const say = text => { note = text; draw(); };
  function button(text, name, work, disabled) {
    const made = document.createElement('button');
    made.type = 'button';
    made.textContent = text;
    made.disabled = Boolean(disabled);
    made.setAttribute('aria-label', '「' + name + '」を' + text);
    made.onclick = work;
    return made;
  }
  function line(item, now) {
    const made = document.createElement('li'), name = document.createElement('p'), row = document.createElement('div');
    const own = item.id === now.id;
    name.textContent = item.plan.name + (own ? '（使用中）' : '') + '　' + item.plan.steps.length + '手順・' + dateText(item.used);
    row.className = 'web-row';
    row.append(button('開く', item.plan.name, () => { note = ''; panel.open(store.get(item.id) ?? item); draw(); }, now.busy || (own && now.live)),
      button('書き出す', item.plan.name, () => write(item.id)),
      button('削除', item.plan.name, () => drop([item]), now.busy));
    made.append(name, row);
    return made;
  }
  // Built anew only when something of it changed, so that the keyboard keeps its place.
  function draw() {
    const now = panel.state(), all = store.list(), here = all.filter(({ plan }) => plan.origin === now.origin), rest = store.size() - here.length;
    const key = JSON.stringify([now, here.map(({ id, used, plan }) => [id, plan.name, plan.steps.length, dateText(used)]), rest, note, removed.length]);
    if (key === drawn) return;
    drawn = key;
    $('webSavedTitle').textContent = now.id ? '手順「' + now.name + '」' + (now.failed ? '（保存できませんでした）' : '（自動で保存しています）') :
      '保存した手順' + (here.length ? '（このサイトに' + here.length + '件）' : '');
    $('webSavedNameRow').hidden = !now.id;
    if ($('webSavedName') !== document.activeElement) $('webSavedName').value = now.name;
    $('webSavedName').disabled = now.busy;
    $('webSavedList').replaceChildren(...here.map(item => line(item, now)));
    $('webSavedNote').textContent = note || (here.length ? '' : 'このサイトの手順は、まだありません。対象を選ぶと、自動で保存します。');
    $('webSavedRest').textContent = rest ? 'ほかのサイトの手順：' + rest + '件（そのサイトのページで開くと出ます）' : '';
    $('webSavedUndo').hidden = !removed.length;
    $('webSavedNew').disabled = now.busy || !now.id;
    $('webSavedImport').disabled = now.busy;
    $('webSavedClear').disabled = now.busy || !store.size();
    $('webSavedUndo').disabled = now.busy;
  }
  // Deleted at once; the button puts it back for as long as the panel is open.
  function drop(items) {
    removed = items;
    for (const { id } of items) store.remove(id);
    note = items.length === 1 ? '「' + items[0].plan.name + '」を削除しました。' : items.length + '件の手順を、すべて削除しました。';
    if (items.some(({ id }) => id === panel.state().id)) panel.clear('手順を削除しました。');
    draw();
  }
  $('webSavedUndo').onclick = () => {
    const kept = removed.every(({ id, plan, used }) => store.save(id, plan, used));
    removed = kept ? [] : removed;
    say(kept ? '削除を取り消しました。使うときは「開く」を押してください。' : '元に戻せませんでした。保存する場所が足りない可能性があります。');
  };
  $('webSavedClear').onclick = () => {
    const items = store.list();
    store.clear(); // With anything that cannot be read any more.
    drop(items);
  };
  $('webSavedNew').onclick = () => { note = ''; panel.clear('新しい手順を作れます。前の手順は保存してあります。'); draw(); };
  $('webSavedName').oninput = () => {
    const name = cleanPlanName($('webSavedName').value);
    if (name) panel.rename(name);
  };
  function write(id) {
    const item = store.get(id);
    if (!item) return say('この手順は、もうありません。');
    let url;
    try {
      const link = document.createElement('a');
      url = URL.createObjectURL(new Blob([JSON.stringify(item.plan, null, 2) + '\n'], { type: 'application/json' }));
      link.href = url;
      link.download = 'csvbroin-steps.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      say('「' + item.plan.name + '」の書き出しを依頼しました。サイトのアドレス、欄のIDやname、CSVの見出し名、自分で入れた文字が入ります。CSVの値は入りません。');
    } catch {
      if (url) URL.revokeObjectURL(url);
      say('書き出しを始められませんでした。Chromeのダウンロードの設定を確認してください。');
    }
  }
  $('webSavedImport').onclick = () => $('webSavedFile').click();
  $('webSavedFile').onchange = async event => {
    const file = event.target.files[0];
    let found = { why: 'format' };
    try { if (file && file.size <= 2000000) found = acceptPlan(JSON.parse(await file.text())); } catch {}
    event.target.value = '';
    if (!file) return;
    if (!found.plan) return say(fileNotes[found.why]);
    const { plan } = found, id = newPlanId();
    plan.name = freePlanName(plan.name, store.list().filter(item => item.plan.origin === plan.origin).map(item => item.plan.name));
    if (!store.save(id, plan)) return say('保存できませんでした。保存する場所が足りない可能性があります。');
    const now = panel.state();
    if (now.origin === plan.origin && !now.busy) {
      note = '「' + plan.name + '」を読み込みました。';
      panel.open(store.get(id));
      return draw();
    }
    say('「' + plan.name + '」を保存しました。' + (now.origin === plan.origin ? '使うときは「開く」を押してください。' : '別のサイトの手順です。そのサイトのページで使えます。'));
  };
  return Object.freeze({ draw });
}
export function newPlanId() {
  return crypto.randomUUID();
}
