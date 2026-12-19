// The practice page of the tutorial (#72). It belongs to the extension, sends nothing anywhere
// and keeps what was "registered" only until it is loaded again.
(() => {
  const $ = id => document.getElementById(id);
  const form = $('practice'), name = $('practice-name'), count = $('practice-count'), kind = $('practice-kind');
  const most = 100;
  let received = 0;
  const note = text => { $('formNote').textContent = text; };
  // Too much is refused the way many real forms do it: the field is emptied. The row of the
  // practice data that asks for it ends as one that needs a look.
  count.addEventListener('input', () => {
    if (Number(count.value) > most) {
      count.value = '';
      note('数量は' + most + 'までです。');
    } else if (count.value) note('');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const amount = /^[0-9]+$/.test(count.value) ? Number(count.value) : 0;
    if (!name.value.trim() || !kind.value || amount < 1 || amount > most) return note('登録していません。氏名・数量（1〜' + most + '）・区分を入れてください。');
    const row = document.createElement('tr');
    for (const text of [++received, name.value, amount, kind.selectedOptions[0].textContent]) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    $('receivedRows').append(row);
    $('receivedCount').textContent = received;
    form.reset();
    note(received + '件目を登録しました。');
  });

  // ---- The panel of this tab ----
  // Which place the guide in the panel points at. Only the panel opened for this very tab is heard.
  const channel = new BroadcastChannel('csvbroin-tutorial');
  let here = null;
  const point = at => {
    for (const el of document.querySelectorAll('[data-guide]')) el.toggleAttribute('data-here', el.dataset.guide === at);
    document.querySelector('[data-here]')?.scrollIntoView({ block: 'nearest' });
  };
  channel.onmessage = ({ data }) => {
    if (!here || data?.to !== 'page' || data.tab !== here.id) return;
    if (data.reset) return location.reload();
    document.body.classList.add('guided');
    point(typeof data.at === 'string' ? data.at : null);
  };
  const panelOf = tab => ({ tabId: tab.id, path: 'panel-tab.html?webTab=' + tab.id + '&webWindow=' + tab.windowId, enabled: true });
  // The panel of this tab is set at once: where the side panel is open already, it shows it by itself.
  const look = async () => { here = await chrome.tabs.getCurrent(); await chrome.sidePanel.setOptions(panelOf(here)); };
  look().then(() => channel.postMessage({ to: 'panel', tab: here.id })).catch(() => {});
  chrome.tabs.onAttached.addListener(id => { if (id === here?.id) void look(); });
  // Not awaited: only the click itself may open the panel.
  $('openPanel').onclick = () => {
    if (!here) return;
    const failed = () => { $('openNote').textContent = 'パネルを開けませんでした。Chromeのツールバーのcsvbroinアイコンを押してください。'; };
    chrome.sidePanel.setOptions(panelOf(here)).catch(failed);
    chrome.sidePanel.open({ tabId: here.id }).catch(failed);
  };
})();
