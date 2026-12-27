import './combo-web-panel.mjs';
import { connectWorkflowUI } from './workflow-adapter.mjs';
import { scenarioTableView, webRowInfo } from './data.mjs';

if (document.body.classList.contains('web-screen')) {
  document.getElementById('aboutVersion').textContent = chrome.runtime.getManifest().version;
}

const root = document.querySelector('[data-workflow-root]');
const bridge = window.csvbroinComboWorkflow;
if (root && bridge) {
  const ui = connectWorkflowUI(root, bridge, {
    readContext: () => ({ table: scenarioTableView(), record: webRowInfo() }),
    bar: document.querySelector('[data-workflow-bar]'),
    tail: document.querySelector('[data-workflow-tail]'),
  });
  document.addEventListener('combo-web-show', () => ui.refresh());
  window.addEventListener('pagehide', () => ui.disconnect(), { once: true });
}
