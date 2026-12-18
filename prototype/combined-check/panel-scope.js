// Private integrated kit only. A Chrome-owned tab-specific path ties the native
// side panel to the toolbar action even when ExtensionContext.windowId is absent.
// Neither a URL in page content nor a caller-provided hint can choose the tab.
function createComboPanelScope({browser, demoUrl}) {
  const panelUrl = browser.runtime.getURL('panel-tab.html');
  const opened = new Map();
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
    if (opened.size >= 32 && !opened.has(tab.id)) opened.delete(opened.keys().next().value);
    const record = {windowId:tab.windowId,path,documentId:null};
    opened.set(tab.id,record);
    // Chromium dispatches extension API calls in order; do not await here,
    // because only this action callback holds the toolbar's user gesture.
    const revoke = () => { if (opened.get(tab.id) === record) opened.delete(tab.id); };
    void browser.sidePanel.setOptions({tabId:tab.id, path, enabled:true}).catch(revoke);
    void browser.sidePanel.open({tabId:tab.id}).catch(revoke);
    return true;
  }
  async function verify(sender) {
    const scope = parse(sender?.url);
    const record = scope && opened.get(scope.tabId);
    if (!record || record.path !== scope.path || record.windowId !== scope.windowId) throw Error('panel-record');
    if (sender.id !== browser.runtime.id || typeof sender.documentId !== 'string' || !sender.documentId ||
        (record.documentId && record.documentId !== sender.documentId) ||
        (sender.tab && (sender.tab.id !== scope.tabId || sender.tab.windowId !== scope.windowId))) {
      throw Error('panel-sender');
    }
    const [views, options, tab] = await Promise.all([
      browser.runtime.getContexts({contextTypes:['SIDE_PANEL'], documentUrls:[sender.url], documentIds:[sender.documentId]}),
      browser.sidePanel.getOptions({tabId:scope.tabId}),
      browser.tabs.get(scope.tabId),
    ]);
    const view = views?.[0];
    if (opened.get(scope.tabId) !== record || (record.documentId && record.documentId !== sender.documentId)) throw Error('panel-record');
    if (views?.length !== 1 || view.contextType !== 'SIDE_PANEL' || view.documentId !== sender.documentId ||
        view.documentUrl !== sender.url) throw Error('panel-document');
    const idAgrees = (reported, expected) => reported === undefined || reported === -1 || reported === expected;
    if (!idAgrees(view.windowId,scope.windowId) || !idAgrees(view.tabId,scope.tabId) ||
        (typeof view.incognito === 'boolean' && view.incognito !== Boolean(tab?.incognito))) throw Error('panel-owner');
    if (options?.path !== scope.path || options.enabled !== true ||
        (options.tabId !== undefined && options.tabId !== scope.tabId)) throw Error('panel-options');
    if (tab?.id !== scope.tabId || tab.windowId !== scope.windowId || tab.active !== true) throw Error('panel-tab');
    record.documentId = view.documentId;
    return {tabId:scope.tabId, windowId:scope.windowId, documentId:view.documentId, binding:record};
  }
  function install() {
    browser.action.onClicked.addListener(openFromAction);
    const drop = tabId=>opened.delete(tabId);
    browser.tabs.onRemoved.addListener(drop);
    browser.tabs.onDetached.addListener(drop);
    browser.sidePanel.onClosed?.addListener(({path,tabId,windowId}) => {
      const record = opened.get(tabId);
      if (record?.path === path && record.windowId === windowId) drop(tabId);
    });
    void browser.sidePanel.setPanelBehavior({openPanelOnActionClick:false}).catch(()=>{});
  }
  return Object.freeze({isScopedUrl:url=>parse(url)!==null, verify, install});
}
