// The make of saved steps (#51 C-2), and how they are taken in again. Pure: the router inlines
// this file, the panel imports it. Whatever comes from a file or the storage is built anew from
// what is known here; anything else in it is dropped. No cell, typed value or "?..." of an
// address is ever part of it. Headings and the words of buttons and links are numbers only.
import { isFieldType } from './web-values.mjs';

const planFormat = 'csvbroin-web-plan';
// Another way to make the numbers of the clues (numberOf, buttonsOf, placeOf) needs another version.
const planVersion = 1;
// Older versions would drop the dialog scope and could click a button outside it.
const dialogPlanVersion = 2;
// Nor do they know a wait for a column (#121). They must refuse it, not wait for nothing.
const valuePlanVersion = 3;
const checkboxPlanVersion = 4;
const planSteps = 20;
// The most numbers that tell the screen of a step. The page script (web-surface.js) keeps as many.
const planScreen = 256;
// And the most that were beside a target (#115), also as there.
const planBeside = 256;
const planRoles = { fill: 'input', click: 'click', scroll: 'scroll' };

// The make of the clues (DESIGN.md). form only for radio buttons; heading only for other
// fields; place only where there is no heading; screen only for steps that were chosen since 0.9.5;
// beside only where others were called the same, since 0.9.9; kin only for a field with an id, a name and a heading,
// where others had that heading, since 0.12.3 (#138).
export function clueValid(c, role) {
  const field = role === 'input', radio = field && c?.type === 'radio', whole = n => Number.isSafeInteger(n) && n >= 0;
  const { heading, place, screen, beside, kin } = c ?? {};
  const others = list => Array.isArray(list) && list.length > 0 && list.length <= planBeside && list.every((n, i) => whole(n) && (i === 0 || n >= list[i - 1]));
  return c?.role === role && typeof c.type === 'string' &&
    (field ? isFieldType(c.type) : role === 'click' ? /^(A|(BUTTON|INPUT):(button|submit))$/.test(c.type) : c.type !== '' && c.type.length <= 40) &&
    ['id', 'name'].every(key => typeof c[key] === 'string' && c[key].length <= 5000) && whole(c.label) &&
    Boolean(c.id || c.name || (role === 'click' && c.label) || (field && (heading || place))) &&
    (radio ? typeof c.form === 'string' && c.form.length <= 5000 : c.form === undefined) &&
    (heading === undefined || (field && !radio && whole(heading))) &&
    (c.buttons === undefined || whole(c.buttons)) &&
    (c.dialog === undefined || (role === 'click' && whole(c.dialog) && c.dialog > 0 && (c.id || c.label) && c.buttons === undefined)) &&
    (place === undefined || (heading === 0 && [place?.at, place?.of, place?.page].every(whole) && place.at >= 1 && place.at <= place.of)) &&
    (beside === undefined || (role !== 'scroll' && others(beside))) &&
    (kin === undefined || (Boolean(field && c.id && c.name && heading) && others(kin))) &&
    (screen === undefined || (role !== 'scroll' && Array.isArray(screen) && screen.length <= planScreen &&
      screen.every((n, i) => whole(n) && (i === 0 || n > screen[i - 1]))));
}
// Only what is known of the clues is kept.
export function clueOf({ role, type, id, name, label, form, heading, buttons, place, dialog, screen, beside, kin }) {
  return { role, type, id, name, label, ...(form === undefined ? {} : { form }),
    ...(heading === undefined ? {} : { heading }), ...(buttons === undefined ? {} : { buttons }),
    ...(place === undefined ? {} : { place: { at: place.at, of: place.of, page: place.page } }),
    ...(dialog === undefined ? {} : { dialog }), ...(screen === undefined ? {} : { screen: [...screen] }),
    ...(beside === undefined ? {} : { beside: [...beside] }), ...(kin === undefined ? {} : { kin: [...kin] }) };
}
// The address of the first page, without "?" and what follows. Null if it is not one of this site.
export function pageAddress(origin, path) {
  try {
    const url = new URL(origin + path);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === origin && path.startsWith('/') && path.length <= 5000 &&
      url.href === origin + path && !url.search && !url.hash ? url.href : null;
  } catch { return null; }
}
export function cleanPlanName(value) {
  return typeof value === 'string' ? Array.from(value.replace(/[\s\p{Cc}\p{Cf}\p{Cs}]+/gu, ' ').trim()).slice(0, 40).join('') : '';
}
// A name that no other one of the same site has.
export function freePlanName(name, taken) {
  for (let n = 1; ; n++) {
    const next = name ? n === 1 ? name : name + '（' + n + '）' : '手順' + n;
    if (!taken.includes(next)) return next;
  }
}
const planSeconds = (value, other) => Number.isSafeInteger(value) && value >= 1 && value <= 300 ? value : other;
const hasDialog = (steps, home) => steps.some(step => step?.target?.dialog !== undefined) ||
  (home?.how === 'button' && home.target?.dialog !== undefined);
export function validMapping(map,type) {
  if (type==='checkbox') return validCheckboxMap(map);
  return type==='radio' && map?.kind==='radio' && Object.keys(map).length===2 &&
    Array.isArray(map.entries) && map.entries.length<=100 &&
    map.entries.every(e=>Number.isSafeInteger(e?.source) && e.source>=0 &&
      (e.action==='skip' ? Object.keys(e).length===2 :
       e.action==='choose' && Number.isSafeInteger(e.option) && e.option>=0 && Object.keys(e).length===3)) &&
    new Set(map.entries.map(e=>e.source)).size===map.entries.length;
}
export function validCheckboxMap(map) {
  return map?.kind==='checkbox' && Object.keys(map).length===2 && Array.isArray(map.entries) &&
    map.entries.length<=100 && map.entries.every(e=>Number.isSafeInteger(e?.source) && e.source>=0 &&
      ['on','off','skip'].includes(e.action) && Object.keys(e).length===2) &&
    new Set(map.entries.map(e=>e.source)).size===map.entries.length;
}
const versionOf = (steps, home) => steps.some(s=>s?.mapping) ? checkboxPlanVersion : steps.some(step => step?.kind === 'wait' && step.mode === 'value') ? valuePlanVersion :
  hasDialog(steps, home) ? dialogPlanVersion : planVersion;
// The column of a step: its number and the name of its header, as far as they are known.
const columnOf = ({ column, header }) => ({ column: Number.isSafeInteger(column) && column > 0 ? column : null,
  header: typeof header === 'string' && header.length <= 5000 ? header : null });
// { plan } built anew, or { why }: 'version' for one of another version, 'format' for anything else.
export function acceptPlan(raw) {
  const bad = { why: 'format' };
  if (raw?.format !== planFormat) return bad;
  if (![planVersion, dialogPlanVersion, valuePlanVersion, checkboxPlanVersion].includes(raw.version)) return { why: 'version' };
  const name = cleanPlanName(raw.name);
  if (!name || typeof raw.origin !== 'string' || typeof raw.path !== 'string' || !pageAddress(raw.origin, raw.path) ||
      !Array.isArray(raw.steps) || !raw.steps.length || raw.steps.length > planSteps) return bad;
  const steps = [];
  for (const step of raw.steps) {
    if (step && Object.hasOwn(step,'mapping') && (raw.version!==checkboxPlanVersion || step.kind!=='fill' ||
        !validMapping(step.mapping,step.target?.type))) return bad;
    if (step?.kind === 'wait') {
      if (step.mode === 'value') {
        steps.push({ kind: 'wait', mode: 'value', ...columnOf(step), seconds: planSeconds(step.seconds, 30) });
        continue;
      }
      if (!['appear', 'vanish', 'seconds'].includes(step.mode)) return bad;
      // What is not filled in yet stays so; the list tells it before a run.
      steps.push({ kind: 'wait', mode: step.mode, ...(step.mode === 'seconds' ? {} : { text: typeof step.text === 'string' ? step.text.slice(0, 1000) : '' }),
        seconds: planSeconds(step.seconds, step.mode === 'seconds' ? 3 : 30) });
      continue;
    }
    const role = typeof step?.kind === 'string' && Object.hasOwn(planRoles, step.kind) ? planRoles[step.kind] : null;
    if (!role || (step.target != null && !clueValid(step.target, role))) return bad;
    const target = step.target == null ? null : clueOf(step.target);
    if (role !== 'input') { steps.push({ kind: step.kind, target }); continue; }
    steps.push({ kind: 'fill', ...columnOf(step), target, ...(step.mapping ? {
      mapping:{kind:step.mapping.kind,entries:step.mapping.entries.map(({source,action,option})=>({source,action,...(action==='choose'?{option}:{})})).sort((a,b)=>a.source-b.source)}
    } : {}) });
  }
  const { home, success } = raw;
  if (home != null && !(home.how === 'open' || (home.how === 'button' && clueValid(home.target, 'click')))) return bad;
  const version = versionOf(steps, home);
  if (raw.version !== version) return { why: 'version' };
  const text = typeof success?.text === 'string' ? success.text.trim().slice(0, 1000) : '';
  return { plan: { format: planFormat, version, name, origin: raw.origin, path: raw.path, steps,
    success: text ? { text, seconds: planSeconds(success.seconds, 30) } : null,
    home: home == null ? null : home.how === 'open' ? { how: 'open' } : { how: 'button', target: clueOf(home.target) } } };
}
export function makePlan(parts) {
  const version = Array.isArray(parts?.steps) ? versionOf(parts.steps, parts.home) : planVersion;
  return acceptPlan({ ...parts, format: planFormat, version }).plan ?? null;
}
// The file with all saved steps: every one of them in its own make, the last used first.
const planFileFormat = 'csvbroin-web-plans';
const planFileVersion = 1;
export function plansFile(plans) {
  return { format: planFileFormat, version: planFileVersion, plans };
}
// { plans } built anew, or { why } as above. One that cannot be read refuses the whole file.
export function acceptPlansFile(raw) {
  if (raw?.format !== planFileFormat) return { why: 'format' };
  if (raw.version !== planFileVersion) return { why: 'version' };
  if (!Array.isArray(raw.plans) || !raw.plans.length) return { why: 'format' };
  const found = raw.plans.map(acceptPlan), bad = found.find(({ plan }) => !plan);
  return bad ?? { plans: found.map(({ plan }) => plan) };
}
// Whether two are the same steps. A number that freePlanName gave to the name makes no difference,
// nor does a screen (#108) or what was beside a target (#115, #138) that only one of them has: an older version chose it.
export function samePlan(a, b) {
  const text = plan => JSON.stringify({ ...plan, name: plan.name.replace(/（\d+）$/, '') }, (key, value) => ['screen', 'beside', 'kin'].includes(key) ? undefined : value);
  const kept = plan => [...plan.steps, plan.home].flatMap(x => [x?.target?.screen?.join(), x?.target?.beside?.join(), x?.target?.kin?.join()]);
  const theirs = kept(b);
  return text(a) === text(b) && kept(a).every((x, i) => x === undefined || theirs[i] === undefined || x === theirs[i]);
}
// Which column of a table each saved step takes: by the name of its header, or else by its
// number. names: the headers, or null. taken: places that are not free. Returns { at, sure }
// or null for each; not sure: only the number agrees.
export function matchColumns(wanted, { width, names }, taken = []) {
  // Resolve an explicitly saved source once. A step with no saved column number
  // still counts separately when checking whether its header is unique.
  const bySource = new Map(), sources = [];
  const indices = wanted.map(item => {
    const key = item.column > 0 ? JSON.stringify([item.column, item.header]) : null;
    if (key !== null && bySource.has(key)) return bySource.get(key);
    const index = sources.length;
    sources.push(item);
    if (key !== null) bySource.set(key, index);
    return index;
  });
  const used = new Set(taken), found = sources.map(() => null);
  const only = (list, name) => list.indexOf(name) === list.lastIndexOf(name);
  const headers = sources.map(({ header }) => header);
  const take = (i, at, sure) => {
    if (found[i] || at < 0 || at >= width || used.has(at)) return;
    used.add(at);
    found[i] = { at, sure };
  };
  const same = ({ column, header }) => names ? names[column - 1] === header : header === null;
  sources.forEach((item, i) => { if (item.column && same(item)) take(i, item.column - 1, true); });
  if (names) headers.forEach((header, i) => { if (header?.trim() && names.includes(header) && only(names, header) && only(headers, header)) take(i, names.indexOf(header), true); });
  sources.forEach(({ column }, i) => { if (column) take(i, column - 1, false); });
  return indices.map(i => found[i]);
}
