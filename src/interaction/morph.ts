import {
  decode,
  encode,
  route,
  limit,
  targetsFor,
  targets,
  zones,
  curves,
  type Surface,
  type Zone,
  type Lane,
  type Target,
  type ReadingSet,
} from './routes';
import { looks } from '../walls/score';
import { clamp01 } from '../engine/math';

export type Morph = {
  enabled: boolean;
  position: number;
  seconds: number;
  curve: keyof typeof curves;
  rows: Lane[];
};
export const patternOptions = Object.fromEntries(
  ['Follow score', ...looks].map((name, i) => [String(i - 1), name]),
);
export function morphPreset(surface: Surface, available: Zone[], alt = false): Morph {
  const rows: Lane[] = [];
  const pair = (target: Target, low: number, high: number, zone: Zone = 'all', extra: Partial<Lane> = {}) =>
    rows.push(route('x', target, { zone, low, high, ...extra }));
  if (surface === 'stage') {
    const [a, b] = available.filter((z) => z !== 'all');
    if (alt) {
      pair('pan', 43, 57, a);
      pair('tilt', 60, 37, a);
      pair('zoom', 8, 76, a);
      if (b) {
        pair('pan', 57, 43, b);
        pair('tilt', 37, 60, b);
        pair('zoom', 76, 8, b);
      }
      pair('frost', 4, 72);
      pair('gain', 98, 52);
    } else {
      pair('hue', -26, 108, a);
      pair('gain', 100, 26, a);
      if (b) {
        pair('hue', 44, -86, b);
        pair('gain', 24, 100, b);
      }
      pair('zoom', 12, 68);
      pair('iris', 62, 100);
      pair('frost', 8, 55);
    }
  } else {
    pair('composition', 0, 100, 'all', alt ? { patternA: 6, patternB: 9 } : { patternA: 0, patternB: 11 });
    pair('hue', alt ? 92 : -12, alt ? -55 : 80);
    pair('detail', 16, 90);
    pair('amount', 14, 96);
    if (alt) pair('mix', 0, 88);
  }
  return { enabled: false, position: 0, seconds: 4, curve: 'soft', rows };
}
export function checkedMorph(m: Morph, surface: Surface, available: Zone[]): Morph {
  if (
    !m ||
    Object.keys(m).length !== 5 ||
    typeof m.enabled !== 'boolean' ||
    !Number.isFinite(m.position) ||
    m.position < 0 ||
    m.position > 1 ||
    !Number.isFinite(m.seconds) ||
    m.seconds < 0.1 ||
    m.seconds > 120 ||
    typeof m.curve !== 'string' ||
    !Object.hasOwn(curves, m.curve)
  )
    throw Error('Invalid morph settings.');
  const rows = decode(encode(surface, m.rows), surface);
  if (rows.some((l) => l.source !== 'x' || !l.on || !available.includes(l.zone)))
    throw Error('Check morph controls and groups.');
  return { ...m, rows };
}
export function morphValues(m: Morph): ReadingSet {
  const t = m.position;
  const x =
    m.curve === 'soft'
      ? t * t * (3 - 2 * t)
      : m.curve === 'slow'
        ? t * t
        : m.curve === 'fast'
          ? Math.sqrt(t)
          : t;
  return m.rows.map((lane) => {
    let delta = lane.high - lane.low;
    if (lane.target === 'hue' && Math.abs(delta) > 180) delta -= Math.sign(delta) * 360;
    let value = lane.low + x * delta;
    if (value > 180) value -= 360;
    if (value < -180) value += 360;
    if (t === 1) value = lane.high;
    return { lane, reading: { value, raw: t, shaped: x, present: m.enabled, mix: Number(m.enabled) } };
  });
}
export function capture(m: Morph, end: 'low' | 'high', live: ReadingSet) {
  const rows = m.rows.slice();
  let used = 0,
    skipped = 0;
  for (const { lane, reading } of live) {
    if (!lane.on || !reading.mix) continue;
    const i = rows.findIndex((l) => l.zone === lane.zone && l.target === lane.target);
    if (i < 0 && rows.length === limit) {
      skipped++;
      continue;
    }
    const val = Math.round(reading.value);
    const base = i < 0 ? route('x', lane.target, { zone: lane.zone, low: val, high: val }) : rows[i];
    const row = { ...base, [end]: val };
    if (row.target === 'composition') {
      row.patternA = lane.patternA;
      row.patternB = lane.patternB;
    }
    rows[i < 0 ? rows.length : i] = row;
    used++;
  }
  return { rows, used, skipped };
}
const options = (dict: Record<string, string>, current: string | number) =>
  Object.entries(dict)
    .map(([k, v]) => `<option value="${k}" ${k === String(current) ? 'selected' : ''}>${v}</option>`)
    .join('');
const subset = (keys: string[], dict: Record<string, string>) =>
  Object.fromEntries(keys.map((k) => [k, dict[k]]));
export class MorphPanel {
  readonly el = document.createElement('div');
  private sweep?: { start: number; from: number; to: number; duration: number };
  private past: Morph[] = [];
  private future: Morph[] = [];
  private last: ReadingSet = [];
  private q = <T extends HTMLElement = HTMLElement>(id: string) => this.el.querySelector<T>('#morph-' + id)!;
  constructor(
    private surface: Surface,
    private available: Zone[],
    private refresh: () => void,
    public model = morphPreset(surface, available),
  ) {
    this.el.className = 'sig-morph';
    this.render();
  }
  private save() {
    this.past.push(this.model);
    if (this.past.length > 40) this.past.shift();
    this.future = [];
  }
  undo(redo = false) {
    const prev = (redo ? this.future : this.past).pop();
    if (!prev) return;
    (redo ? this.past : this.future).push(this.model);
    this.load(prev, false);
  }
  load(next: Morph, reset = true) {
    this.sweep = undefined;
    this.model = next;
    if (reset) {
      this.past = [];
      this.future = [];
    }
    this.render();
    this.refresh();
  }
  private commit(diff: Partial<Morph>) {
    this.save();
    this.load({ ...this.model, ...diff }, false);
  }
  stop() {
    this.sweep = undefined;
    this.meter();
  }
  tick(now: number, live: ReadingSet, bypass: boolean) {
    if (bypass) {
      if (this.sweep) this.stop();
      return [];
    }
    // Keep the last sounding sample so a released pad can be captured with a click.
    if (live.some((v) => v.reading.present && v.reading.mix > 0)) {
      this.last = live
        .filter((v) => v.reading.present)
        .map((v) => ({ lane: v.lane, reading: { ...v.reading } }));
    }
    if (this.sweep) {
      const s = this.sweep,
        t = clamp01((now - s.start) / s.duration);
      this.model = { ...this.model, position: s.from + (s.to - s.from) * t };
      if (t === 1) this.sweep = undefined;
      this.meter();
    }
    return this.model.enabled ? morphValues(this.model) : [];
  }
  clear() {
    this.stop();
    this.last = [];
  }
  private meter() {
    const m = this.model;
    this.q<HTMLInputElement>('dial').value = String(m.position * 1000);
    this.q('position').textContent = (m.position * 100).toFixed(1) + '%';
    this.q('enable').setAttribute('aria-pressed', String(m.enabled));
    this.q('enable').textContent = m.enabled ? 'Morph on' : 'Morph off';
    this.q<HTMLButtonElement>('stop').disabled = !this.sweep;
    this.q<HTMLButtonElement>('undo').disabled = !this.past.length;
    this.q<HTMLButtonElement>('redo').disabled = !this.future.length;
  }
  private render() {
    const m = this.model,
      wall = this.surface === 'wall';
    const select = (title: string, key: string, dict: Record<string, string>, current: string | number) =>
      `<select data-field="${key}" aria-label="${title}">${options(dict, current)}</select>`;
    this.el.innerHTML = `<div class="sg-line"><button id="morph-enable"></button><button id="morph-preset">${wall ? 'Eclipse → Prism' : 'Color exchange'}</button><button id="morph-alt">${wall ? 'Silk → Rotor + media' : 'Countermotion'}</button><span class="sg-fill"></span><button id="morph-undo" aria-label="Undo morph">↶</button><button id="morph-redo" aria-label="Redo morph">↷</button></div>
   <div class="sg-line sg-fade"><button id="morph-a" title="Fade to A">← A</button><input type="range" min="0" max="1000" id="morph-dial" aria-label="Morph from A to B"><output id="morph-position"></output><button id="morph-b" title="Fade to B">B →</button></div>
   <div class="sg-line"><label>Fade <input id="morph-duration" type="number" value="${m.seconds}" step="0.1" min="0.1" max="120"> s</label><select aria-label="Blend curve" id="morph-curve">${options(curves, m.curve)}</select><button id="morph-stop">Hold</button><span class="sg-fill"></span><button id="morph-from">Capture A</button><button id="morph-to">Capture B</button></div>
   <div class="sg-morph-grid"><div class="sg-morph-row"><span>Parameter</span><span>${wall ? 'Patterns' : 'Group'}</span><span>A</span><span>B</span></div>${m.rows
     .map((l, i) => {
       const deg = l.target === 'hue';
       const value = (k: 'low' | 'high') =>
         `<input aria-label="${targets[l.target]} ${k === 'low' ? 'A' : 'B'} ${i + 1}" title="${deg ? 'Degrees' : 'Percent'}" data-field="${k}" type="number" min="${deg ? -180 : 0}" max="${deg ? 180 : 100}" value="${l[k]}">`;
       const scope = wall
         ? l.target === 'composition'
           ? `<span>${select('Pattern A', 'patternA', patternOptions, l.patternA!)}${select('Pattern B', 'patternB', patternOptions, l.patternB!)}</span>`
           : '<span>Wall</span>'
         : select('Group ' + (i + 1), 'zone', subset(this.available, zones), l.zone);
       return `<div class="sg-morph-row" data-index="${i}">${select('Parameter ' + (i + 1), 'target', subset(targetsFor(this.surface), targets), l.target)}${scope}${value('low')}${value('high')}<button aria-label="Remove control ${i + 1}" ${m.rows.length === 1 ? 'disabled' : ''}>×</button></div>`;
     })
     .join('')}</div>
   <div class="sg-line"><button id="morph-add" ${m.rows.length === limit ? 'disabled' : ''}>＋ Control</button><span id="morph-note" role="status"></span></div>
   <p>Drag to blend or fade toward A or B. Capture uses the last active route values. Morph takes priority over matching routes. Hue follows the short arc in degrees. Other values are percentages. ${wall ? 'Load media before using media mix.' : 'Pan and tilt center at 50%. Optics affect lamps only.'}</p>`;
    this.meter();
    const q = this.q;
    q('enable').onclick = () => this.commit({ enabled: !this.model.enabled });
    q('undo').onclick = () => this.undo();
    q('redo').onclick = () => this.undo(true);
    for (const alt of [false, true]) {
      q(alt ? 'alt' : 'preset').onclick = () =>
        this.commit({ ...morphPreset(this.surface, this.available, alt), enabled: true });
      q(alt ? 'to' : 'from').onclick = () => {
        const { rows, used, skipped } = capture(this.model, alt ? 'high' : 'low', this.last);
        if (used) this.commit({ rows });
        q('note').textContent = used ? `Captured ${used} · ${skipped} skipped` : 'Move a routed input first.';
      };
      q(alt ? 'b' : 'a').onclick = () => {
        const from = this.model.position,
          to = Number(alt);
        this.save();
        this.model = { ...this.model, enabled: true };
        this.sweep = {
          start: performance.now(),
          from,
          to,
          duration: Math.max(1, Math.abs(from - to) * this.model.seconds * 1000),
        };
        this.meter();
        this.refresh();
      };
    }
    q('stop').onclick = () => this.stop();
    let changing = false;
    const dial = q<HTMLInputElement>('dial');
    dial.oninput = () => {
      if (!changing) this.save();
      changing = true;
      this.sweep = undefined;
      this.model = { ...this.model, enabled: true, position: +dial.value / 1000 };
      this.meter();
      this.refresh();
    };
    dial.onchange = () => {
      changing = false;
    };
    const duration = q<HTMLInputElement>('duration');
    duration.onchange = () => {
      if (duration.value && duration.checkValidity()) this.commit({ seconds: +duration.value });
      else duration.value = String(this.model.seconds);
    };
    q('curve').onchange = () => this.commit({ curve: q<HTMLSelectElement>('curve').value as Morph['curve'] });
    q('add').onclick = () =>
      this.commit({
        rows: [
          ...this.model.rows,
          route(
            'x',
            targetsFor(this.surface).find((t) => !this.model.rows.some((l) => l.target === t)) ?? 'gain',
          ),
        ],
      });
    this.el.querySelectorAll<HTMLElement>('[data-index]').forEach((row, i) => {
      row.querySelector('button')!.onclick = () =>
        this.commit({ rows: this.model.rows.filter((_, j) => i !== j) });
      row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]').forEach(
        (f) =>
          (f.onchange = () => {
            const key = f.dataset.field as keyof Lane;
            const rows = this.model.rows.slice(),
              l = rows[i];
            if (!f.value || !f.checkValidity()) {
              f.value = String(l[key]);
              return;
            }
            rows[i] =
              key === 'target'
                ? route('x', f.value as Target, { zone: l.zone })
                : { ...l, [key]: key === 'zone' ? f.value : +f.value };
            if (f instanceof HTMLInputElement) {
              this.save();
              this.model = { ...this.model, rows };
              this.meter();
              this.refresh();
            } else this.commit({ rows });
          }),
      );
    });
  }
}
