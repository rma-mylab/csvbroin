// Keep the packaged URL worker.js: the panel checks it on the return connection.
importScripts('combo-panel-scope.js', 'combo-web-router.js');

const panelScope = createComboPanelScope({ browser: chrome });
panelScope.install();
const webRouter = createComboWebRouter({ panelScope });

chrome.runtime.onConnect.addListener(port => {
  if (port.sender?.id !== chrome.runtime.id || !webRouter.connect(port)) port.disconnect();
});
