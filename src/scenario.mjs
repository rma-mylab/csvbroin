// JSON for the offline synthetic demo only. This module never executes a step.
export const SCENARIO_VERSION = 1;
export const DEMO_SCOPE = 'issue-3-demo';
export const MAX_SCENARIO_STEPS = 24;
export const MAX_SCENARIO_BYTES = 16 * 1024;
const slots = new Set(Array.from({ length: 8 }, (_, i) => 'c' + (i + 1)));
const controls = Object.freeze({
  item: 'text',
  note: 'textarea',
  region: 'select',
  enabled: 'checkbox',
  priority: 'radio',
  bottom: 'text',
  search: 'search',
  preview: 'preview',
  register: 'register',
});
const conditions = new Set(['item-visible', 'demo-search-result', 'demo-preview-result', 'demo-registration-marker']);
export const demoHeadings = Object.freeze({ item: '品名', note: 'メモ', region: '地区' });
export const demoConstants = Object.freeze({
  itemExample: '架空の品名 001',
  noteExample: '確認用のメモ',
  regionNorth: 'N',
  regionSouth: 'S',
  enabledOn: '1', enabledOff: '0', priorityNormal: 'normal', priorityUrgent: 'urgent',
});
const constantsByKind = new Map([
  ['select', ['regionNorth', 'regionSouth']], ['checkbox', ['enabledOn', 'enabledOff']],
  ['radio', ['priorityNormal', 'priorityUrgent']], ['text', ['itemExample', 'noteExample']],
  ['textarea', ['itemExample', 'noteExample']],
]);

export class ScenarioError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ScenarioError';
    this.code = code;
  }
}
function must(ok, code = 'SHAPE') {
  if (!ok) throw new ScenarioError(code);
}
function record(obj, ...fields) {
  must(obj !== null && typeof obj === 'object' && !Array.isArray(obj) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(obj)));
  const own = Reflect.ownKeys(obj);
  must(own.length === fields.length && fields.every(k => {
    const d = Object.getOwnPropertyDescriptor(obj, k);
    return d?.enumerable && Object.hasOwn(d, 'value');
  }));
}
function array(list, max) {
  must(Array.isArray(list) && list.length <= max && Reflect.ownKeys(list).length === list.length + 1);
  for (let i = 0; i < list.length; i++) {
    const d = Object.getOwnPropertyDescriptor(list, i);
    must(d?.enumerable && Object.hasOwn(d, 'value'));
  }
  return Array.from({ length: list.length }, (_, i) => list[i]);
}
function hasKey(table, key) {
  return typeof key === 'string' && Object.hasOwn(table, key);
}
function canonicalSource(src, used, kind) {
  must(src && typeof src === 'object' && Object.hasOwn(Object.getOwnPropertyDescriptor(src, 'kind') || {}, 'value'));
  if (src.kind === 'column') {
    record(src, 'kind', 'slot');
    must(slots.has(src.slot), 'COLUMN_SLOT');
    used.add(src.slot);
    return { kind: 'column', slot: src.slot };
  }
  record(src, 'kind', 'key');
  must(src.kind === 'constant' && hasKey(demoConstants, src.key) &&
    constantsByKind.get(kind)?.includes(src.key), 'CONSTANT');
  return { kind: 'constant', key: src.key };
}
function canonicalStep(step, used) {
  must(step && typeof step === 'object' && Object.hasOwn(Object.getOwnPropertyDescriptor(step, 'type') || {}, 'value'));
  switch (step.type) {
    case 'fill':
    case 'select':
      record(step, 'type', 'targetKey', 'source');
      must(hasKey(controls, step.targetKey) && (step.type === 'select'
        ? ['select', 'checkbox', 'radio'].includes(controls[step.targetKey])
        : ['text', 'textarea'].includes(controls[step.targetKey])), 'TARGET');
      return { type: step.type, targetKey: step.targetKey, source: canonicalSource(step.source, used, controls[step.targetKey]) };
    case 'click':
      record(step, 'type', 'targetKey', 'purpose');
      must(['search', 'preview', 'register'].includes(step.purpose) &&
        hasKey(controls, step.targetKey) && controls[step.targetKey] === step.purpose, 'CLICK_KIND');
      return { type: 'click', targetKey: step.targetKey, purpose: step.purpose };
    case 'scroll':
      record(step, 'type', 'targetKey');
      must(hasKey(controls, step.targetKey), 'TARGET');
      return { type: 'scroll', targetKey: step.targetKey };
    case 'wait':
      record(step, 'type', 'conditionKey', 'timeoutMs');
      must(conditions.has(step.conditionKey), 'CONDITION');
      must(Number.isSafeInteger(step.timeoutMs) && step.timeoutMs >= 100 && step.timeoutMs <= 5000, 'WAIT_LIMIT');
      return { type: 'wait', conditionKey: step.conditionKey, timeoutMs: step.timeoutMs };
    case 'assert':
      record(step, 'type', 'conditionKey');
      must(conditions.has(step.conditionKey), 'CONDITION');
      return { type: 'assert', conditionKey: step.conditionKey };
    default:
      throw new ScenarioError('STEP_TYPE');
  }
}

// Round-trip only these explicitly allowed primitives. Do not stringify the
// input object directly; runtime handles and user-visible DOM/CSV are not JSON.
export function validateScenario(raw) {
  record(raw, 'version', 'scope', 'steps', 'columns');
  must(raw.version === SCENARIO_VERSION, 'VERSION');
  must(raw.scope === DEMO_SCOPE, 'SCOPE');
  const used = new Set();
  const steps = array(raw.steps, MAX_SCENARIO_STEPS).map(s => canonicalStep(s, used));
  const registered = new Set();
  const columns = array(raw.columns, slots.size).map(c => {
    record(c, 'slot', 'headingKey');
    must(used.has(c.slot) && !registered.has(c.slot), 'COLUMN_SLOT');
    must(c.headingKey === null || hasKey(demoHeadings, c.headingKey), 'COLUMN_HEADING');
    registered.add(c.slot);
    return { slot: c.slot, headingKey: c.headingKey };
  });
  must(used.size === registered.size, 'COLUMN_MISSING');
  return { version: SCENARIO_VERSION, scope: DEMO_SCOPE, steps, columns };
}
export function encodeScenario(scenario) {
  return JSON.stringify(validateScenario(scenario), null, 2) + '\n';
}
export function parseScenario(input) {
  must(typeof input === 'string', 'JSON_REQUIRED');
  must(input.length <= MAX_SCENARIO_BYTES && new TextEncoder().encode(input).length <= MAX_SCENARIO_BYTES, 'BYTE_LIMIT');
  let raw;
  try { raw = JSON.parse(input); } catch { throw new ScenarioError('BAD_JSON'); }
  return validateScenario(raw);
}

// Only known fictional headings can be automatically rebound to current
// table column IDs. This never reads a data row or falls back to an ordinal.
export function resolveScenarioColumns(scenario, table) {
  const { columns } = validateScenario(scenario);
  const ids = table?.columns, header = table?.rows?.[0]?.values;
  const ready = table?.header === true && Array.isArray(ids) && ids.length > 0 &&
    Array.isArray(header) && ids.length === header.length &&
    Array.from(ids).every(id => Number.isSafeInteger(id) && id >= 0) && new Set(ids).size === ids.length &&
    Array.from(header).every(value => typeof value === 'string');
  return columns.map(({ slot, headingKey }) => {
    const hits = [];
    let reason = 'READY';
    if (headingKey === null) reason = 'REMAP';
    else if (!ready) reason = 'NO_HEADER';
    else {
      const wanted = demoHeadings[headingKey];
      for (let i = 0; i < header.length; i++) if (header[i] === wanted) hits.push(ids[i]);
      if (header.filter(value => value.trim() === wanted).length > 1) reason = 'AMBIGUOUS';
      else if (hits.length === 0) reason = 'MISSING';
    }
    return { slot, columnId: reason === 'READY' ? hits[0] : null, reason };
  });
}
