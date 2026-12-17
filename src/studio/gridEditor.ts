import type { Fixture } from './model';
import { distribute, validateGrid, type GridPoint, type Spread } from './selectionGrid';
import './gridEditor.css';

const pick = new WeakMap<HTMLElement, number>();
const coords = ['x', 'y', 'z'] as const;
const params = ['phase', 'delay', 'fade'] as const;
const captions = { phase: 'Phase °', delay: 'Delay s', fade: 'Fade s' };
const axes = {
  order: 'Selection order',
  x: 'X · horizontal',
  y: 'Y · vertical',
  z: 'Z · depth',
  radial: 'Radial · center-out',
};
const styles = {
  linear: 'Linear',
  mirror: 'Mirror',
  bounce: 'Bounce',
  shuffle: 'Shuffle',
};
const id = (p: GridPoint) => JSON.stringify([p.id, p.cell]);
const round = (n: number) => Number(n.toFixed(3));
const title = (v: ReturnType<typeof distribute>[number] | undefined) =>
  v
    ? round(v.phase) + '° · ' + round(v.delay) + ' s delay · ' + round(v.fade) + ' s fade'
    : 'Skipped by interleave';

function field(key: string, label: string, value: number, min = 1, max = 8192, step = '1') {
  return `<input data-grid="${key}" type="number" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${value}" required>`;
}

export function drawGrid(
  root: HTMLElement,
  points: GridPoint[],
  spread: Spread,
  fixtures: Fixture[],
  onChange: (next: Spread, points: GridPoint[]) => void,
): void {
  root.classList.add('sg-editor');
  const patch = new Map(fixtures.map((f, i) => [f.id, i + 1]));
  const ids = new Map(fixtures.map((f) => [f.id, f]));
  let member = Math.min(pick.get(root) ?? 0, Math.max(0, points.length - 1));
  const point = points[member];
  let rows: ReturnType<typeof distribute>;
  try {
    if (points.length) validateGrid(points, ids);
    rows = distribute(points, spread);
  } catch (error) {
    root.textContent = error instanceof Error ? error.message : 'Check the selection grid.';
    return;
  }
  const active = new Map(rows.map((r) => [id(r), r]));
  const cols = Object.entries(axes)
    .map(
      ([key, label]) => `<option value="${key}" ${key === spread.axis ? 'selected' : ''}>${label}</option>`,
    )
    .join('');
  const curStyle = spread.style ?? 'linear';
  const styleOpts = Object.entries(styles)
    .map(([key, label]) => `<option value="${key}" ${key === curStyle ? 'selected' : ''}>${label}</option>`)
    .join('');
  const pair = (key: (typeof params)[number]) => {
    const [a, b] = spread[key];
    const [lo, hi] = key === 'phase' ? [-360, 360] : [0, 120];
    return `<span>${captions[key]}</span>${field(key + '0', captions[key] + ' start', a, lo, hi, 'any')}${field(key + '1', captions[key] + ' end', b, lo, hi, 'any')}`;
  };
  root.innerHTML = `<div role="alert" class="sg-error"></div>
    <div class="sg-bar"><select data-grid="axis" aria-label="Spread axis">${cols}</select>
      <select data-grid="style" aria-label="MAtricks style">${styleOpts}</select>
      ${curStyle === 'shuffle' ? `<label>Seed${field('seed', 'Shuffle seed', spread.seed ?? 0, 0, 65535)}</label>` : ''}
      <span>${active.size} / ${points.length} active</span></div>
    ${
      point
        ? `<div class="sg-plot"><canvas width="880" height="176" aria-label="Grid preview · select a point to inspect"></canvas>
      <div><span class="sg-plane"></span><span>Start</span><i></i><span>End</span></div></div>
      <div class="sg-member"><button type="button" data-sg="prev" aria-label="Previous member">‹</button>
        ${field('member', 'Grid member', member + 1, 1, points.length)}
        <button type="button" data-sg="next" aria-label="Next member">›</button>
        <div><strong></strong><small></small></div></div>
      <div class="sg-position">${coords.map((k) => `<label>${k.toUpperCase()}${field(k, 'Grid ' + k.toUpperCase(), point[k], -1e6, 1e6, 'any')}</label>`).join('')}</div>`
        : '<small>Select fixtures or cells to preview the grid.</small>'
    }
    <div class="sg-pattern"><label>Every${field('every', 'Every', spread.every)}</label>
      <label>Offset${field('offset', 'Offset', spread.offset, 0, spread.every - 1)}</label>
      <label>Block${field('block', 'Block', spread.block)}</label>
      <label>Wings${field('wings', 'Wings', spread.wings)}</label></div>
    <div class="sg-range"><button type="button" data-sg="reverse" title="Reverse the phase, delay and fade ranges">Reverse</button><span>Start</span><span>End</span>
      ${params.map(pair).join('')}</div>`;
  const error = root.querySelector<HTMLElement>('.sg-error')!;
  const input = (key: string) => root.querySelector<HTMLInputElement>('[data-grid="' + key + '"]')!;
  const value = (key: string) => input(key).valueAsNumber;
  function save(reverse = false) {
    try {
      const next = structuredClone(spread);
      next.axis = input('axis').value as Spread['axis'];
      const chosenStyle = input('style').value as NonNullable<Spread['style']>;
      if (chosenStyle === 'linear') {
        delete next.style;
        delete next.seed;
      } else {
        next.style = chosenStyle;
        if (chosenStyle === 'shuffle') {
          const seedEl = root.querySelector<HTMLInputElement>('[data-grid="seed"]');
          next.seed = seedEl ? Math.max(0, Math.min(65535, Math.round(seedEl.valueAsNumber || 0))) : (next.seed ?? 0);
        } else {
          delete next.seed;
        }
      }
      for (const k of ['every', 'offset', 'block', 'wings'] as const) next[k] = value(k);
      for (const k of params) {
        next[k] = [value(k + '0'), value(k + '1')];
        if (reverse) next[k].reverse();
      }
      const updated = points.slice();
      if (point) {
        updated[member] = { ...points[member], x: value('x'), y: value('y'), z: value('z') };
        validateGrid(updated, ids);
      }
      if (!distribute(updated, next).length && updated.length)
        throw Error('No members match. Choose a smaller offset or a different axis.');
      error.textContent = '';
      onChange(next, updated);
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : 'Check grid values.';
    }
  }
  function listen(key: string) {
    const el = input(key);
    el.onchange = () => save();
    el.onkeydown = (e) => {
      if (e.key === 'Tab') {
        // Commit before moving focus. A successful edit may synchronously
        // replace every control, including the element receiving this event.
        const order = Array.from(root.querySelectorAll<HTMLElement>('[data-grid],[data-sg]'));
        const following = order[order.indexOf(el) + (e.shiftKey ? -1 : 1)];
        if (!following) return;
        e.preventDefault();
        el.blur();
        const selector = following.dataset.grid
          ? '[data-grid="' + following.dataset.grid + '"]'
          : '[data-sg="' + following.dataset.sg + '"]';
        root.querySelector<HTMLElement>(selector)?.focus();
        return;
      }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      el.blur();
    };
  }
  input('axis').onchange = () => save();
  input('style').onchange = () => save();
  if (root.querySelector('[data-grid="seed"]')) listen('seed');
  for (const k of ['every', 'offset', 'block', 'wings']) listen(k);
  for (const k of params) for (const i of [0, 1]) listen(k + i);
  const action = (k: string) => root.querySelector<HTMLButtonElement>('[data-sg="' + k + '"]')!;
  action('reverse').onclick = () => save(true);
  if (!point) return;
  for (const k of coords) listen(k);
  const canvas = root.querySelector('canvas')!;
  const ctx = canvas.getContext('2d');
  // Use occupied coordinates, preserving coincident members. A vertically
  // aligned tower spreads down the plot, a rank of strips across it.
  const extent = coords.map((k) => {
    const vals = points.map((p) => p[k]);
    const lo = Math.min(...vals);
    return { k, lo, span: Math.max(...vals) - lo };
  });
  const horizontal =
    spread.axis === 'z' && extent[2].span ? extent[2] : extent[0].span ? extent[0] : extent[2];
  const vertical = extent[1].span ? extent[1] : horizontal === extent[2] ? extent[0] : extent[2];
  const useOrder = !horizontal.span && !vertical.span;
  root.querySelector<HTMLElement>('.sg-plane')!.textContent = useOrder
    ? 'Order'
    : [horizontal, vertical]
        .filter((d) => d.span)
        .map((d) => d.k.toUpperCase())
        .join(' × ');
  const unit = (p: GridPoint, d: typeof horizontal) => (d.span ? (p[d.k] - d.lo) / d.span : 0.5);
  const dots = points.map((p, i) => {
    const v = active.get(id(p));
    return {
      x: 20 + 840 * (useOrder ? (points.length === 1 ? 0.5 : i / (points.length - 1)) : unit(p, horizontal)),
      y: 16 + 144 * unit(p, vertical),
      color: v ? 'hsl(' + (171 + 97 * v.rank) + ' 88% 71%)' : '#414450',
      info: title(v),
      name: patch.get(p.id) + (p.cell ? '.' + p.cell : '') + ' · ' + ids.get(p.id)!.name,
    };
  });
  function show(index: number) {
    if (!Number.isInteger(index) || !dots[index]) {
      input('member').value = String(member + 1);
      error.textContent = 'Choose a member from 1 to ' + dots.length + '.';
      return;
    }
    pick.set(root, index);
    if (error.textContent?.startsWith('Choose a member')) error.textContent = '';
    member = index;
    input('member').value = String(index + 1);
    const d = dots[index];
    const label = root.querySelector<HTMLElement>('.sg-member strong')!;
    label.textContent = label.title = d.name;
    const details = root.querySelector<HTMLElement>('.sg-member small')!;
    details.textContent = details.title = d.info;
    for (const k of coords) input(k).value = String(points[index][k]);
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const r = Math.max(2, Math.min(9, 360 / dots.length));
    for (const dot of dots) {
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, r, 0, Math.PI * 2);
      ctx.fillStyle = dot.color;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(d.x, d.y, Math.max(8, r + 5), 0, Math.PI * 2);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  action('prev').onclick = () => show((member + dots.length - 1) % dots.length);
  action('next').onclick = () => show((member + 1) % dots.length);
  input('member').onchange = () => show(value('member') - 1);
  input('member').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    input('member').blur();
  };
  canvas.onclick = (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    let closest = Infinity,
      next = member;
    for (let j = 1; j <= dots.length; j++) {
      const i = (member + j) % dots.length,
        d = dots[i];
      const dist =
        ((d.x * rect.width) / canvas.width - x) ** 2 + ((d.y * rect.height) / canvas.height - y) ** 2;
      if (dist < closest) {
        closest = dist;
        next = i;
      }
    }
    show(next);
  };
  show(member);
}
