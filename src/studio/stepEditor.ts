import { patterns, type Fixture } from './model';
import {
  type Preset,
  type Step,
  type Value,
  type Desk,
  type Lane,
  modelKey,
  sampleSteps,
} from './recipeDesk';
import { isWheel, splitWheel, goboSlots, driveWidth, catalogGobo, wheelMotion } from './goboSlots';
import './stepEditor.css';

const esc = (s: unknown) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const round = (n: number) => +n.toFixed(4);
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const selected = new WeakMap<Element, { preset: number; index: number }>();
const range = (a: Lane) =>
  a === 'pan'
    ? [-180, 180]
    : a === 'tilt'
      ? [-90, 90]
      : a === 'zoom'
        ? [2, 60]
        : [a === 'moduleturn' ? -100 : 0, 100];
const scale = (a: Lane) => (a === 'pan' || a === 'tilt' || a === 'zoom' ? 1 : 100);

// A linked step may point only at an acyclic chain of single-value presets.
export function stepSources(p: Preset, d: Desk) {
  const available = new Map<number, Value>();
  const pool = new Map(d.presets.map((item) => [item.n, item]));
  for (const candidate of d.presets) {
    const seen = new Set([p.n]);
    let item: Preset | undefined = candidate;
    while (item && item.steps.length === 1 && item.attr === p.attr && !seen.has(item.n)) {
      seen.add(item.n);
      const step: Step = item.steps[0];
      if (step.value !== undefined) {
        available.set(candidate.n, step.value);
        break;
      }
      item = pool.get(step.ref!);
    }
  }
  return available;
}
export function wheelOptions(p: Preset, fixtures: Fixture[]) {
  const list = new Map<string, { name: string; spin: boolean }>();
  if (!isWheel(p.attr)) return list;
  const members = p.members && new Set(p.members.map((x) => x.id));
  const models = p.models && new Set(p.models);
  for (const f of fixtures) {
    if (!f.personality?.catalog || (members && !members.has(f.id)) || (models && !models.has(modelKey(f))))
      continue;
    for (const slot of goboSlots(f, p.attr)) {
      const name = f.personality.name + ' · ' + f.personality.mode + ' · ' + slot.label;
      list.set(slot.value, {
        name,
        spin: !!driveWidth(f.personality, p.attr) && !!catalogGobo(p.attr, slot.value + '@index0'),
      });
    }
  }
  return list;
}
function number(key: string, title: string, value: number, min: number, max: number, disabled = false) {
  return `<label>${title}<input type="number" data-step-change="${key}" min="${min}" max="${max}" step="any" value="${round(value)}" ${disabled ? 'disabled' : ''}></label>`;
}
const option = (value: string | number, name: string, active: boolean) =>
  `<option value="${esc(value)}" ${active ? 'selected' : ''}>${esc(name)}</option>`;
const select = (key: string, title: string, choices: string, off = false) =>
  `<label>${title}<select data-step-change="${key}" ${off ? 'disabled' : ''}>${choices}</select></label>`;
const button = (action: string, title: string, text: string, off = false) =>
  `<button type="button" data-step-action="${action}" aria-label="${title}" title="${title}" ${off ? 'disabled' : ''}>${text}</button>`;

function preview(p: Preset, links: Map<number, Value>, index: number, total: number) {
  const steps = p.steps.map((s) => ({ ...s, value: s.value ?? links.get(s.ref!)! }));
  if (steps.some((s) => s.value === undefined))
    return '<small>Resolve missing preset links to preview this cycle.</small>';
  const [min, max] = range(p.attr);
  const positions = [...new Set(steps.map((s) => s.value))];
  let at = 0;
  const marks = steps.map((s, i) => {
    const w = (s.width * 300) / total;
    const path = `<rect x="${at}" y="0" width="${w}" height="44" fill="${i === index ? '#b49aff25' : 'transparent'}"/>
      <path d="M ${at} 0 V 44" stroke="#fff3"/>`;
    at += w;
    return path;
  });
  const points = Array.from({ length: 300 }, (_, i) => sampleSteps(steps, i / 300, total));
  const graphic =
    p.attr === 'color'
      ? points
          .map((v, i) => (color(v) ? `<rect x="${i}" y="6" width="1.1" height="32" fill="${v}"/>` : ''))
          .join('')
      : '<polyline fill="none" stroke="var(--cyan)" stroke-width="1.6" vector-effect="non-scaling-stroke" points="' +
        points
          .map((value, i) => {
            const v =
              typeof value === 'number'
                ? (value * scale(p.attr) - min) / (max - min)
                : positions.indexOf(value) / Math.max(1, positions.length - 1);
            return i + ',' + round(40 - 36 * v);
          })
          .join(' ') +
        '"/>';
  return `<svg class="se-curve" viewBox="0 0 300 44" role="img" aria-label="One cycle, sampled from the programmed steps" preserveAspectRatio="none">${marks.join('')}${graphic}</svg>`;
}

export function drawSteps(
  root: HTMLElement,
  p: Preset,
  d: Desk,
  fixtures: Fixture[],
  onChange: (next: Preset) => void,
): void {
  const parent = root.closest('dialog') ?? root;
  const prior = selected.get(parent);
  const count = p.steps.length;
  const i = prior?.preset === p.n ? Math.min(prior.index, count - 1) : 0;
  const s = p.steps[i],
    attr = p.attr;
  const links = stepSources(p, d);
  const linked = d.presets.some((x) => x.n !== p.n && x.steps.some((y) => y.ref === p.n));
  const wheel = wheelOptions(p, fixtures);
  const total = p.steps.reduce((n, v) => n + v.width, 0);
  const width = (100 * s.width) / total;
  const rate = p.master ? d.masters[p.master - 1] : p.bpm;
  const value = s.value ?? links.get(s.ref!);
  const base = splitWheel(String(value));
  const motion = wheelMotion(String(value));
  const spin = motion ? (motion.stepped ? 'step' : '') + motion.kind : '';
  const [min, max] = range(attr);
  const multiplier = scale(attr);
  const linkedValue = s.ref !== undefined;
  const fallback =
    attr === 'color'
      ? '#ffffff'
      : attr === 'gobo'
        ? 'open'
        : isWheel(attr)
          ? wheel.keys().next().value
          : attr === 'zoom'
            ? 20
            : 0;
  const choices =
    option('', 'Direct value', !linkedValue) +
    (linkedValue && !links.has(s.ref!) ? option(s.ref!, 'Unavailable · ' + s.ref, true) : '') +
    d.presets
      .filter((x) => links.has(x.n))
      .map((x) => option(x.n, x.n + ' · ' + x.name, x.n === s.ref))
      .join('');
  let editor: string;
  if (linkedValue) editor = `<output>Linked value <b>${esc(value ?? 'Missing')}</b></output>`;
  else if (attr === 'color')
    editor = `<label>Color<input data-step-change="value" type="color" value="${esc(value)}"></label>
    <label>RGB hex<input data-step-change="hex" maxlength="7" type="text" spellcheck="false" value="${esc(value)}"></label>`;
  else if (attr === 'gobo')
    editor = select(
      'value',
      'Preview pattern',
      Object.entries(patterns)
        .map(([k, v]) => option(k, v, k === value))
        .join(''),
    );
  else if (isWheel(attr)) {
    editor = select(
      'value',
      'Factory slot',
      (!wheel.has(base) ? option('', wheel.size ? 'Choose a slot' : 'No matching wheel', true) : '') +
        Array.from(wheel, ([key, slot]) => option(key, slot.name, key === base)).join(''),
      !wheel.size,
    );
    if (wheel.get(base)?.spin) {
      const moves = {
        index: 'Index',
        forward: 'Forward',
        reverse: 'Reverse',
        stepforward: 'Step forward',
        stepreverse: 'Step reverse',
      };
      editor += select(
        'spin',
        'Motion',
        option('', 'Stationary', !motion) +
          Object.entries(moves)
            .filter(([k]) => catalogGobo(attr, base + '@' + k + 50))
            .map(([k, label]) => option(k, label, k === spin))
            .join(''),
      );
      if (motion)
        editor += number(
          'rate',
          motion.kind === 'index' ? 'Index %' : 'Speed %',
          motion.percent,
          motion.kind === 'index' ? 0 : 1,
          100,
        );
    }
  } else
    editor = number('value', multiplier === 1 ? 'Angle °' : 'Value %', Number(value) * multiplier, min, max);
  root.innerHTML = `<div class="se-loop">
    <div class="se-top"><b>${count === 1 ? 'Static value' : count + ' steps'}</b>
    <span>${count === 1 ? 'Add a step to loop' : rate ? round(60 / rate) + ' s per cycle' : 'Follows song tempo'}</span></div>
    <div class="se-clock">${select('master', 'Speed source', option(0, 'Preset', !p.master) + d.masters.map((b, j) => option(j + 1, 'Master ' + (j + 1) + ' · ' + b + ' BPM', p.master === j + 1)).join(''))}
    ${number('bpm', 'BPM', rate, 0, 1200, !!p.master)}${number('hz', 'Hz', rate / 60, 0, 20, !!p.master)}</div>
    ${!p.master ? '<small>Enter 0 BPM to follow the song tempo.</small>' : ''}
    ${preview(p, links, i, total)}
    <div class="se-pick" role="group" aria-label="Select a step">${p.steps
      .map((step, n) => {
        const v = step.value ?? links.get(step.ref!);
        return `<button type="button" data-step-index="${n}" aria-label="Edit step ${n + 1}" title="Step ${n + 1} · ${round((step.width * 100) / total)}%" aria-pressed="${i === n}">${color(v) ? '<i style="background:' + v + '"></i>' : ''}${n + 1}</button>`;
      })
      .join('')}</div>
    <div class="se-top"><b>Step ${i + 1} · ${round(width)}%</b>
      ${button('left', 'Move step earlier', '←', !i)}${button('right', 'Move step later', '→', i === count - 1)}
      ${button('add', 'Duplicate step', '+ Step', count >= 64 || linked)}${button('delete', 'Delete step', 'Delete', count === 1)}</div>
    ${linked ? '<small>Other steps link to this preset. Keep it at one value.</small>' : ''}
    <div class="se-target">${select('link', 'Source', choices, !links.size && !linkedValue)}${editor}</div>
    <div class="se-shape">${number('width', 'Width', s.width, 0.01, 10000)}${number('transition', 'Ramp %', s.transition, 0, 100)}
      ${number('accel', 'Accel %', s.accel, 0, 100)}${number('decel', 'Decel %', s.decel, 0, 100)}</div>
    <small>Width sets each step’s share of the cycle. Ramp sets how much of that step blends from the previous value. Zero snaps immediately.</small>
    <div class="se-alert" role="alert"></div>
  </div>`;
  const tell = (message: string) => {
    root.querySelector('.se-alert')!.textContent = message;
  };
  const remember = (index: number) => selected.set(parent, { preset: p.n, index });
  const pick = root.querySelector<HTMLElement>('.se-pick')!;
  const active = pick.children[i] as HTMLElement;
  pick.scrollLeft = active.offsetLeft - (pick.clientWidth - active.offsetWidth) / 2;
  root.querySelectorAll<HTMLButtonElement>('[data-step-index]').forEach(
    (btn) =>
      (btn.onclick = () => {
        remember(Number(btn.dataset.stepIndex));
        drawSteps(root, p, d, fixtures, onChange);
        root
          .querySelector<HTMLElement>('[data-step-index="' + btn.dataset.stepIndex + '"]')
          ?.focus({ preventScroll: true });
      }),
  );
  root.querySelectorAll<HTMLButtonElement>('[data-step-action]').forEach(
    (btn) =>
      (btn.onclick = () => {
        const key = btn.dataset.stepAction;
        const steps = p.steps.slice();
        let index = i;
        if (key === 'add') {
          steps.splice(i + 1, 0, { ...s });
          index++;
        } else if (key === 'delete') {
          steps.splice(i, 1);
          index = Math.min(i, steps.length - 1);
        } else {
          index += key === 'left' ? -1 : 1;
          [steps[i], steps[index]] = [steps[index], steps[i]];
        }
        remember(index);
        onChange({ ...p, steps });
      }),
  );
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-step-change]').forEach((el) => {
    el.onkeydown = (e) => {
      if (e.key === 'Enter' && el instanceof HTMLInputElement && el.type !== 'color') {
        e.preventDefault();
        el.blur();
      }
    };
    el.onchange = () => {
      const k = el.dataset.stepChange!,
        v = el.value,
        n = Number(v);
      if (el.type === 'number' && (!v || !el.checkValidity()))
        return tell('Enter a number from ' + el.getAttribute('min') + ' to ' + el.getAttribute('max') + '.');
      if (k === 'master') return onChange({ ...p, master: n });
      if (k === 'bpm' || k === 'hz') return onChange({ ...p, bpm: k === 'hz' ? n * 60 : n });
      const next = { ...s };
      if (k === 'link') {
        if (v) {
          delete next.value;
          next.ref = n;
        } else {
          if (value === undefined && fallback === undefined) return tell('Choose a matching fixture first.');
          delete next.ref;
          next.value = value ?? fallback;
        }
      } else if (k === 'spin' || k === 'rate') {
        if (k === 'rate' && !Number.isInteger(n)) return tell('Use whole percentages for wheel motion.');
        const mode = k === 'spin' ? v : spin;
        next.value = base + (mode ? '@' + mode + (k === 'rate' ? n : motion?.percent || 50) : '');
      } else if (k === 'value' || k === 'hex') {
        if (attr === 'color' && (!color(v) || v === '#000000'))
          return tell('Choose a nonblack RGB hex color. Set level to zero for darkness.');
        if (!v) return tell('Choose an available value.');
        next.value = el.type === 'number' ? n / multiplier : v;
      } else if (k === 'width' || k === 'transition' || k === 'accel' || k === 'decel') next[k] = n;
      onChange({ ...p, steps: p.steps.map((step, j) => (i === j ? next : step)) });
    };
  });
}
