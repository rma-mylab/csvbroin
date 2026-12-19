import './combo-web-panel.mjs';
import { connectWorkflowUI } from './workflow-adapter.mjs';
import { scenarioTableView, webRowInfo } from './data.mjs';

const root = document.querySelector('[data-workflow-root]');
const bridge = window.csvbroinComboWorkflow;
const scoped = /^\?webTab=(0|[1-9]\d*)&webWindow=(0|[1-9]\d*)$/.exec(location.search);
if (scoped && Number.isSafeInteger(Number(scoped[2]))) {
  // The built-in demo opens in a new tab. Keep its existing default side
  // panel available in the same window instead of reusing the Web scope.
  const demo = document.getElementById('openOfflineDemo');
  demo?.addEventListener('click', event => {
    if (event.isTrusted) void chrome.sidePanel.open({windowId:Number(scoped[2])}).catch(()=>{});
  });
}
if (root && bridge) {
  const ui = connectWorkflowUI(root, bridge, {
    readContext: () => ({ table: scenarioTableView(), record: webRowInfo() }),
    bar: document.querySelector('[data-workflow-bar]'),
  });
  document.addEventListener('combo-web-show', () => ui.refresh());
  window.addEventListener('pagehide', () => ui.disconnect(), { once: true });
}
