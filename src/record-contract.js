// Shared by the panel, worker and isolated content world. Nothing executes here.
const csvbroinRun = (() => {
  const maxSteps = 24, maxWait = 5000, maxRun = 30000;
  const kinds = new Map([
    ['item', 'text'], ['bottom', 'text'], ['note', 'textarea'], ['region', 'select'],
    ['enabled', 'checkbox'], ['priority', 'radio'], ['search', 'button'], ['preview', 'button'],
  ]);
  function check(ok, code = 'STEP_INVALID') {
    if (!ok) throw Error(code);
  }
  function shape(value, ...fields) {
    check(value && typeof value === 'object' && !Array.isArray(value) &&
      ![...Reflect.ownKeys(value)].some(key => !fields.includes(key)) &&
      fields.every(key => {
        const item = Object.getOwnPropertyDescriptor(value, key);
        return item?.enumerable && Object.hasOwn(item, 'value');
      }));
  }
  function plan(commands) {
    check(Array.isArray(commands) && commands.length >= 1 && commands.length <= maxSteps, 'PLAN_SIZE');
    let preview = false, search = false, needsSearchResult = false;
    const steps = Array.from(commands, step => {
      check(step && typeof step === 'object');
      const { type, targetKey, value, conditionKey, timeoutMs } = step;
      const kind = kinds.get(targetKey);
      if (type === 'fill' || type === 'select') {
        shape(step, 'type', 'targetKey', 'value');
        check(!needsSearchResult, 'SEARCH_CHECK');
        check(typeof value === 'string' && value.length <= 120 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value), 'VALUE_INVALID');
        if (type === 'fill') {
          check(['text', 'textarea'].includes(kind));
          check(!value.includes('\r') && (kind === 'textarea' || !value.includes('\n')) &&
            (targetKey !== 'item' || value.length <= 80), 'VALUE_INVALID');
        } else {
          const choices = new Map([['select', ['N', 'S']], ['checkbox', ['0', '1']], ['radio', ['normal', 'urgent']]]);
          check(choices.get(kind)?.includes(value), 'OPTION_INVALID');
        }
        preview = false;
        return Object.freeze({ type, targetKey, value });
      }
      if (type === 'scroll') {
        shape(step, 'type', 'targetKey');
        check(Boolean(kind));
        return Object.freeze({ type, targetKey });
      }
      if (type === 'click') {
        shape(step, 'type', 'targetKey', 'purpose');
        check((targetKey === 'preview' || targetKey === 'search') && step.purpose === targetKey, 'CLICK_DENIED');
        check(!needsSearchResult, 'SEARCH_CHECK');
        preview = targetKey === 'preview';
        if (targetKey === 'search') search = needsSearchResult = true;
        return Object.freeze({ type, targetKey, purpose: targetKey });
      }
      check(type === 'wait' || type === 'assert');
      check(conditionKey === 'item-visible' ||
        (conditionKey === 'demo-preview-result' && preview) ||
        (conditionKey === 'demo-search-result' && search), 'CONDITION_INVALID');
      if (conditionKey === 'demo-search-result') needsSearchResult = false;
      if (type === 'assert') {
        shape(step, 'type', 'conditionKey');
        return Object.freeze({ type, conditionKey });
      }
      shape(step, 'type', 'conditionKey', 'timeoutMs');
      check(Number.isSafeInteger(timeoutMs) && timeoutMs >= 100 && timeoutMs <= maxWait, 'WAIT_INVALID');
      return Object.freeze({ type, conditionKey, timeoutMs });
    });
    check(!needsSearchResult, 'SEARCH_CHECK');
    return Object.freeze(steps);
  }
  return Object.freeze({ plan, check, shape, maxSteps, maxRun });
})();
