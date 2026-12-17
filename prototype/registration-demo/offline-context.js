// The worker addresses only this extension's own top-level demo document.
let csvbroinOfflineContext;
(async () => {
  const url = chrome.runtime.getURL('offline-demo.html');
  if (location.href !== url || self !== top) return;
  const tab = await chrome.tabs.getCurrent();
  if (!Number.isInteger(tab?.id)) return;
  const views = await chrome.runtime.getContexts({
    contextTypes: ['TAB'], tabIds: [tab.id], documentUrls: [url], frameIds: [0],
  });
  if (views.length !== 1 || !views[0].documentId || views[0].documentUrl !== url) return;
  csvbroinOfflineContext = Object.freeze({ tabId: tab.id, documentId: views[0].documentId });
  document.getElementById('offlineReady').textContent = 'このタブで試験できます。';
})().catch(() => {});
