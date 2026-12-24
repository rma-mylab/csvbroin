// The list of saved steps on the ordinary Web screen (#51 C-2): names, opening, files and
// deletion. It knows nothing of the page or of a run; the panel tells what is open. Nothing is
// ever started from here. Everything from a file is set as text.
import { acceptPlansFile, cleanPlanName, freePlanName, plansFile, samePlan } from './web-plans.mjs';

const fileNotes = Object.freeze({
  format: 'このファイルは、csvbroinの手順セットのJSONとして読み込めません。何も変えていません。',
  version: 'このファイルは、この版のcsvbroinでは使えない形式です。何も変えていません。',
});
// Steps that came from a file have no date before they are used.
const dateText = at => at <= 0 ? 'まだ使っていません' : new Date(at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// panel: { state(), open(item), clear(text), rename(name) }. state: { id, name, origin, busy,
// live, failed }, for the steps that are on screen now.
export function mountSavedPlans(document, store, panel) {
  const $ = id => document.getElementById(id);
  let removed = [], note = '', drawn = null;
  const say = text => { note = text; draw(); };
  const factsOf = item => item.plan.steps.length + '手順・' + dateText(item.used);
  const use = '切り替える';
  function button(text, label, work, disabled) {
    const made = document.createElement('button');
    made.type = 'button';
    made.textContent = text;
    made.disabled = Boolean(disabled);
    made.setAttribute('aria-label', label);
    made.onclick = work;
    return made;
  }
  // One that is not in use: its name, what it is, and its own two buttons beside them.
  function card(item, now) {
    const made = document.createElement('li'), about = document.createElement('div'), name = document.createElement('p'), facts = document.createElement('p'), row = document.createElement('div');
    made.className = 'web-saved-card';
    name.className = 'web-saved-name';
    name.textContent = item.plan.name;
    facts.className = 'web-saved-facts';
    facts.textContent = factsOf(item);
    row.className = 'web-row';
    const drops = button('削除', '「' + item.plan.name + '」を削除', () => drop([item]), now.busy);
    drops.className = 'web-danger';
    row.append(button(use, '手順セット「' + item.plan.name + '」に切り替える', () => open(item), now.busy), drops);
    about.append(name, facts);
    made.append(about, row);
    return made;
  }
  function open(item) {
    note = '';
    panel.open(store.get(item.id) ?? item);
    draw();
  }
  const inUse = () => { const { id } = panel.state(); return id ? store.get(id) : null; };
  // Built anew only when something of it changed, so that the keyboard keeps its place.
  function draw() {
    const now = panel.state(), all = store.list(), own = all.find(({ id }) => id === now.id);
    const others = all.filter(({ id, plan }) => plan.origin === now.origin && id !== now.id), rest = store.size() - others.length - (own ? 1 : 0);
    const key = JSON.stringify([now, own && factsOf(own), others.map(item => [item.id, item.plan.name, factsOf(item)]), rest, note, removed.length]);
    if (key === drawn) return;
    drawn = key;
    $('webSavedTitle').textContent = now.id ? '手順セット「' + now.name + '」' + (now.failed ? '（保存できませんでした）' : '') :
      '保存した手順セット' + (others.length ? '（このサイトに' + others.length + '件）' : '');
    $('webSavedNow').hidden = !now.id;
    $('webSavedFacts').textContent = own ? factsOf(own) + (now.failed ? '' : '・自動で保存しています') : '';
    if ($('webSavedName') !== document.activeElement) $('webSavedName').value = now.name;
    $('webSavedName').disabled = now.busy;
    // Only where the page was lost: the same steps look for their targets again.
    $('webSavedAgain').hidden = !own || now.live;
    $('webSavedDrop').disabled = now.busy || !own;
    $('webSavedOthers').hidden = !others.length;
    $('webSavedOthers').textContent = now.id ? 'このサイトのほかの手順セット' : 'このサイトの手順セット';
    $('webSavedList').replaceChildren(...others.map(item => card(item, now)));
    $('webSavedNote').textContent = note || (own || others.length ? '' : 'このサイトの手順セットは、まだありません。対象を選ぶと、自動で保存します。');
    $('webSavedRest').textContent = rest ? 'ほかのサイトの手順セット：' + rest + '件（そのサイトのページで開くと出ます）' : '';
    $('webSavedUndo').hidden = !removed.length;
    $('webSavedNew').disabled = now.busy || !now.id;
    $('webSavedImport').disabled = now.busy;
    $('webSavedExport').disabled = !all.length;
    $('webSavedClear').disabled = now.busy || !store.size();
    $('webSavedUndo').disabled = now.busy;
  }
  // Deleted at once; the button puts it back for as long as the panel is open.
  function drop(items) {
    removed = items;
    for (const { id } of items) store.remove(id);
    note = items.length === 1 ? '「' + items[0].plan.name + '」を削除しました。' : items.length + '件の手順セットを、すべて削除しました。';
    if (items.some(({ id }) => id === panel.state().id)) panel.clear('手順セットを削除しました。');
    draw();
  }
  $('webSavedUndo').onclick = () => {
    const kept = removed.every(({ id, plan, used }) => store.save(id, plan, used));
    removed = kept ? [] : removed;
    say(kept ? '削除を取り消しました。使うときは「' + use + '」を押してください。' : '元に戻せませんでした。保存する場所が足りない可能性があります。');
  };
  $('webSavedAgain').onclick = () => { const item = inUse(); if (item) open(item); };
  $('webSavedDrop').onclick = () => { const item = inUse(); if (item) drop([item]); };
  $('webSavedClear').onclick = () => {
    const items = store.list();
    store.clear(); // With anything that cannot be read any more.
    drop(items);
  };
  $('webSavedNew').onclick = () => { note = ''; panel.clear('新しい手順セットを作れます。前の手順セットは保存してあります。'); draw(); };
  $('webSavedName').oninput = () => {
    const name = cleanPlanName($('webSavedName').value);
    if (name) panel.rename(name);
  };
  // All of them in one file, those of other sites too.
  $('webSavedExport').onclick = () => {
    const plans = store.list().map(({ plan }) => plan);
    if (!plans.length) return say('書き出す手順セットがありません。');
    let url;
    try {
      const link = document.createElement('a');
      url = URL.createObjectURL(new Blob([JSON.stringify(plansFile(plans), null, 2) + '\n'], { type: 'application/json' }));
      link.href = url;
      link.download = 'csvbroin-steps.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      say('全手順セット（' + plans.length + '件）の書き出しを依頼しました。ほかのサイトの手順セットも入ります。サイトのアドレス、欄のIDやname、表の見出し名、自分で入れた文字がそのまま入るので、人に渡す前に確かめてください。CSVの値は入りません。');
    } catch {
      if (url) URL.revokeObjectURL(url);
      say('書き出しを始められませんでした。Chromeのダウンロードの設定を確認してください。');
    }
  };
  $('webSavedImport').onclick = () => $('webSavedFile').click();
  $('webSavedFile').onchange = async event => {
    const file = event.target.files[0];
    let found = { why: 'format' };
    try { if (file && file.size <= 20000000) found = acceptPlansFile(JSON.parse(await file.text())); } catch {}
    event.target.value = '';
    if (!file) return;
    if (!found.plans) return say(fileNotes[found.why]);
    // What is there stays. The same steps are not added again, so that a file can be read twice.
    const before = store.list().map(({ plan }) => plan), names = [...before], added = [];
    for (const plan of found.plans) {
      if (before.some(other => samePlan(other, plan))) continue;
      plan.name = freePlanName(plan.name, names.filter(other => other.origin === plan.origin).map(other => other.name));
      const id = newPlanId();
      // Not used yet: after all that were, in the order of the file.
      if (!store.save(id, plan, -added.length)) {
        for (const { id } of added) store.remove(id);
        return say('保存できませんでした。保存する場所が足りない可能性があります。何も変えていません。');
      }
      names.push(plan);
      added.push({ id, plan });
    }
    const same = found.plans.length - added.length, { origin } = panel.state(), away = added.filter(({ plan }) => plan.origin !== origin).length;
    if (!added.length) return say('ファイルの手順セット（' + same + '件）は、すべて保存してある手順セットと同じです。何も変えていません。');
    say(added.length + '件の手順セットを読み込みました。' + (same ? '保存してある手順セットと同じ' + same + '件は飛ばしました。' : '') +
      (away < added.length ? '使うときは「' + use + '」を押してください。' : '') + (away ? away + '件は別のサイトの手順セットです。そのサイトのページで使えます。' : ''));
  };
  return Object.freeze({ draw });
}
export function newPlanId() {
  return crypto.randomUUID();
}
