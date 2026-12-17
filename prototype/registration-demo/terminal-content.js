// Loaded only by the registration development kit, never by either user build.
const csvbroinDemoTerminal = (() => {
  const page = 'http://127.0.0.1:41731/csvbroin-registration-demo.html';
  const endpoint = 'http://127.0.0.1:41731/csvbroin-fictional-receipt';
  const nonce = /^[a-f0-9-]{36}$/;
  const receipt = /^[1-9][0-9]{0,5}$/;
  const expected = new Map([['item', 'fill'], ['note', 'fill'], ['region', 'select']]);
  function bind({ form, plan, targets, verify, lifetime, post, stop, check }) {
    const once = id => {
      const all = document.querySelectorAll('#' + id);
      check(all.length === 1 && all[0].form === form && form.contains(all[0]), 'IDENTITY');
      return all[0];
    };
    const control = once('demoRegister'), output = once('demoReceipt');
    const oldNumber = Number(output.dataset.receipt || '0');
    check(Number.isSafeInteger(oldNumber) && oldNumber >= 0 && oldNumber <= 999999, 'IDENTITY');
    check(plan.length === expected.size && new Set(plan.map(step => step.targetKey)).size === expected.size &&
      plan.every(step => expected.get(step.targetKey) === step.type && typeof step.value === 'string') &&
      plan.some(step => step.targetKey === 'item' && step.value !== ''), 'VALUE');
    let armed = null, submitted = false, observer = null;
    function scope() {
      verify();
      check(window === top && location.href === page && form.dataset.registrationFixture === 'issue-7-fictional' &&
        form.action === endpoint && form.method === 'post' && form.target === '' && !form.noValidate &&
        once('demoRegister') === control && once('demoReceipt') === output &&
        control instanceof HTMLButtonElement && control.type === 'submit' && output instanceof HTMLOutputElement &&
        control.checkVisibility({ checkOpacity: true }) && getComputedStyle(control).visibility === 'visible' &&
        !control.matches('[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate]'), 'IDENTITY');
    }
    function readyToSubmit() {
      scope();
      check(plan.every(step => targets.get(step.targetKey)?.elements[0].value === step.value), 'VALUE');
    }
    function disarm() {
      observer?.disconnect();
      control.disabled = true;
      if (form.dataset.registrationAttempt === armed) delete form.dataset.registrationAttempt;
    }
    lifetime.signal.addEventListener('abort', disarm, { once: true });
    scope();
    check(control.disabled && !form.dataset.registrationAttempt, 'IDENTITY');
    return Object.freeze({
      arm(mode, key) {
        check(!armed && nonce.test(key) && ['manual', 'auto'].includes(mode), 'IDENTITY');
        readyToSubmit();
        check(control.disabled && !form.dataset.registrationAttempt, 'IDENTITY');
        armed = key;
        observer = new MutationObserver(() => {
          if (!submitted || output.dataset.attempt !== key) return;
          try {
            scope();
            const number = output.dataset.receipt;
            check(receipt.test(number) && Number(number) > oldNumber, 'CONDITION');
            disarm();
            post({ phase: 'receipt', key, number });
          } catch (err) { stop(err.message); }
        });
        observer.observe(output, { attributes: true, attributeFilter: ['data-attempt', 'data-receipt'] });
        form.addEventListener('submit', event => {
          try {
            check(!submitted && event.submitter === control && !control.disabled &&
              form.dataset.registrationAttempt === key && !event.defaultPrevented, 'IDENTITY');
            readyToSubmit();
            submitted = true;
            control.disabled = true;
          } catch (err) {
            event.preventDefault();
            event.stopImmediatePropagation();
            stop(err.message);
          }
        }, { capture: true, signal: lifetime.signal });
        form.dataset.registrationAttempt = key;
        control.disabled = false;
        if (mode === 'auto') {
          readyToSubmit();
          form.requestSubmit(control);
          check(submitted, 'CONDITION');
        }
      },
    });
  }
  return Object.freeze({ bind });
})();
