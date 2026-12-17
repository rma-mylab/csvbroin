// Script for the managed fictional HTML; the only receiver is the local CI route.
(() => {
  'use strict';
  const form = document.getElementById('demo');
  const button = document.getElementById('demoRegister');
  const output = document.getElementById('demoReceipt');
  const claimed = new Set();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const key = form.dataset.registrationAttempt;
    if (event.submitter !== button || !/^[0-9a-f-]{36}$/.test(key || '') || claimed.has(key)) return;
    claimed.add(key);
    output.textContent = '架空受付の返答を確認中';
    const data = {
      attempt: key,
      item: form.querySelector('[data-plan-key="item"]').value,
      note: form.querySelector('[data-plan-key="note"]').value,
      region: form.querySelector('[data-plan-key="region"]').value,
    };
    try {
      const response = await fetch('/csvbroin-fictional-receipt', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        redirect: 'error', body: JSON.stringify(data),
      });
      if (!response.ok) throw Error();
      const answer = await response.json();
      if (answer.attempt !== key || !/^[1-9][0-9]{0,5}$/.test(answer.number) ||
          form.dataset.registrationAttempt !== key) throw Error();
      output.dataset.attempt = key;
      output.dataset.receipt = answer.number;
      output.textContent = '今回の架空受付番号：' + answer.number;
    } catch { output.textContent = '架空受付の返答を確認できません。再送しないでください。'; }
  });
})();
