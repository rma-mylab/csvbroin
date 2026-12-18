// Private integrated kit only. A Chrome-owned tab-specific path ties the native
// side panel to the toolbar action even when ExtensionContext.windowId is absent.
// Neither a URL in page content nor a caller-provided hint can choose the tab.
function createComboPanelScope({browser, demoUrl}) {
  const panelUrl = browser.runtime.getURL('panel-tab.html');
  const validId = id => Number.isSafeInteger(id) && id >= 0;
  const pathFor = (tabId,windowId) => 'panel-tab.html?webTab='+tabId+'&webWindow='+windowId;
  function parse(url) {
    if (typeof url !== 'string' || !url.startsWith(panelUrl+'?')) return null;
    const match = /^\?webTab=(0|[1-9]\d*)&webWindow=(0|[1-9]\d*)$/.exec(url.slice(panelUrl.length));
    if (!match) return null;
    const tabId = Number(match[1]), windowId = Number(match[2]);
    if (!validId(tabId) || !validId(windowId)) return null;
    const path = pathFor(tabId,windowId);
    return browser.runtime.getURL(path) === url ? {tabId,windowId,path} : null;
  }
  function openFromAction(tab) {
    if (!validId(tab?.id) || !validId(tab?.windowId) || tab.active !== true) return false;
    if (tab.url === demoUrl) {
      void browser.sidePanel.open({windowId:tab.windowId}).catch(()=>{});
      return true;
    }
    const path = pathFor(tab.id,tab.windowId);
    // Chromium dispatches extension API calls in order; do not await here,
    // because only this action callback holds the toolbar's user gesture.
    void browser.sidePanel.setOptions({tabId:tab.id, path, enabled:true}).catch(()=>{});
    void browser.sidePanel.open({tabId:tab.id}).catch(()=>{});
    return true;
  }
  async function verify(sender) {
    const scope = parse(sender?.url);
    if (!scope) throw Error('panel-record');
    if (sender.id !== browser.runtime.id ||
        (sender.tab && (sender.tab.id !== scope.tabId || sender.tab.windowId !== scope.windowId))) {
      throw Error('panel-sender');
    }
    // Chromium may omit MessageSender.documentId for a side panel. The path is
    // unique per tab, so the only native document at that URL identifies it.
    const [views, options, tab] = await Promise.all([
      browser.runtime.getContexts({contextTypes:['SIDE_PANEL'], documentUrls:[sender.url],
        ...(sender.documentId ? {documentIds:[sender.documentId]} : {})}),
      browser.sidePanel.getOptions({tabId:scope.tabId}),
      browser.tabs.get(scope.tabId),
    ]);
    const view = views?.[0];
    if (views?.length !== 1 || view.contextType !== 'SIDE_PANEL' || !view.documentId ||
        (sender.documentId && view.documentId !== sender.documentId) ||
        view.documentUrl !== sender.url) throw Error('panel-document');
    const idAgrees = (reported, expected) => reported === undefined || reported === -1 || reported === expected;
    if (!idAgrees(view.windowId,scope.windowId) || !idAgrees(view.tabId,scope.tabId) ||
        (typeof view.incognito === 'boolean' && view.incognito !== Boolean(tab?.incognito))) throw Error('panel-owner');
    if (options?.path !== scope.path || options.enabled !== true ||
        (options.tabId !== undefined && options.tabId !== scope.tabId)) throw Error('panel-options');
    // Which tab is in front does not matter: the panel stays with the tab it was opened for.
    // Only the toolbar action sets a tab's path, so these checks need no record of it.
    if (tab?.id !== scope.tabId || tab.windowId !== scope.windowId) throw Error('panel-tab');
    return {tabId:scope.tabId, windowId:scope.windowId, documentId:view.documentId};
  }
  function install() {
    browser.action.onClicked.addListener(openFromAction);
    void browser.sidePanel.setPanelBehavior({openPanelOnActionClick:false}).catch(()=>{});
  }
  return Object.freeze({isScopedUrl:url=>parse(url)!==null, verify, install});
}
