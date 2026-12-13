import { frameName, frameSettings, chooseFraming } from './framing';
import {
  groups,
  moves,
  patterns,
  signals,
  fixtureNumbers,
  resolveMask,
  clamp,
  type Show,
  type Layer,
} from './model';
import { type LibraryEntry, type LibraryKind, selection } from './library';
import { esc, icon, opts, type Icon } from './ui';
import { harmony, hue, schemes, type Rule } from './harmony';
import { palettes } from './presets';
import { focusPlot, dragPoint } from './focusPoints';

export const symbols: Record<LibraryKind, Icon> = {
  color: 'Aperture',
  beam: 'Spotlight',
  level: 'Sun',
  move: 'Orbit',
  group: 'LayoutGrid',
  point: 'CircleDot',
};
export const tap = (action: string, name: string, sym?: Icon, label = '', cls = '') =>
  `<button type="button" data-lib="${action}" class="${cls}" title="${esc(name)}" aria-label="${esc(name)}">${sym ? icon(sym, 15) : ''}${esc(label)}</button>`;
export const select = (
  key: string,
  label: string,
  choices: Record<string, string>,
  value: string | number,
  hidden = false,
) =>
  `<label class="lp-field">${hidden ? '' : esc(label)}<select aria-label="${esc(label)}" id="lp-${key}">${opts(choices, value)}</select></label>`;
export const numeric = (key: string, label: string, value: number, min: number, max: number, step = 'any') =>
  `<label class="lp-field">${esc(label)}<input type="number" id="lp-${key}" min="${min}" max="${max}" step="${step}" value="${Number(value.toFixed(3))}" required></label>`;
const range = (k: string, label: string, v: number, max = 1, unit = '%', step = 0.01, min = 0) => {
  const text = (unit === '%' ? Math.round(v * 100) : Number(v.toFixed(2))) + unit;
  return `<label class="slider lp-range"><span>${esc(label)}</span><output>${text}</output><input id="lp-${k}" aria-label="${esc(label)}" type="range" data-suffix="${unit}" min="${min}" max="${max}" value="${v}" step="${step}" style="--pct:${((v - min) * 100) / (max - min)}%"></label>`;
};
export function swatch(e: LibraryEntry) {
  const v = e.values;
  if (v.colors)
    return `<i class="lp-chip" style="background:linear-gradient(123deg,${v.colors.join(',')})"></i>`;
  if (e.kind === 'level')
    return `<i class="lp-chip lp-level" style="--intensity:${v.level! * 100}%">${Math.round(v.level! * 100)}</i>`;
  if (v.point)
    return `<i class="lp-chip lp-pin"><b style="left:${v.point.x * 100}%;bottom:${v.point.depth * 100}%"></b></i>`;
  return `<i class="lp-chip lp-${e.kind}">${icon(symbols[e.kind], 17)}</i>`;
}
export function detail(e: LibraryEntry, s: Show) {
  const v = e.values;
  switch (e.kind) {
    case 'color':
      return v.colors!.map((c) => c.toUpperCase()).join(' ');
    case 'level':
      return Math.round(v.level! * 100) + '% · ' + signals[v.signal!];
    case 'move':
      return moves[v.movement ?? 'auto'] + ' · ' + Number(v.speed!.toFixed(2)) + '×';
    case 'point':
      return (
        [v.point!.x * s.venue.width, (1 - v.point!.y) * s.venue.height, v.point!.depth * s.venue.depth]
          .map((a) => Number(a.toFixed(2)))
          .join(' / ') + ' m'
      );
    case 'group':
      return v.mask!.length + ' fixtures';
    case 'beam':
      return (
        (v.zoom === undefined ? 'Rig angle' : v.zoom + '°') +
        ' · ' +
        (v.gobo ? patterns[v.gobo] : 'Rig pattern') +
        (v.iris === undefined ? '' : ' · Iris ' + Math.round(v.iris * 100) + '%') +
        (v.frost === undefined ? '' : ' · Frost ' + Math.round(v.frost * 100) + '%') +
        (v.framing ? ' · ' + frameName(v.framing) : '')
      );
  }
}

export function libraryFields(s: Show, e: LibraryEntry, l: Layer) {
  const v = e.values;
  switch (e.kind) {
    case 'color':
      return `<div id="lp-band" style="background:linear-gradient(108deg,${v.colors!.join(',')})"></div>
    <div class="lp-swatchrow">${v.colors!.map((value, i) => `<label><input type="color" id="lp-ink${i}" aria-label="Color ${i + 1}" value="${value}"><input spellcheck="false" id="lp-hex${i}" aria-label="Hex ${i + 1}" pattern="#[a-fA-F0-9]{6}" maxlength="7" value="${value}" required></label>`).join('')}</div>
    ${select('preset', 'Color collection', { '': 'Custom', ...Object.fromEntries(palettes.map((p, i) => ['p' + i, p.name])) }, '')}
    <div class="lp-hue">${range('hue', 'Base hue', Math.round(hue(v.colors![0])) % 360, 359, '°', 1)}</div>
    ${select('rule', 'Harmony', schemes, 'split')}
    <small>Move the hue or choose a harmony to generate three colors.</small>`;
    case 'level':
      return (
        range('level', 'Level', v.level!) +
        select('signal', 'Music source', signals, v.signal!) +
        range('amount', 'Response', v.amount!)
      );
    case 'move':
      return (
        select('movement', 'Path', moves, v.movement ?? 'auto') +
        range('speed', 'Speed', v.speed!, 4, '×', 0.01) +
        range('travel', 'Travel', v.travel ?? 0.65) +
        range('phase', 'Phase', v.phase ?? 0.55) +
        '<small>Explicit paths move around a focus mark. House paths stay in the visualizer.</small>'
      );
    case 'beam':
      return `<label class="lp-check"><input type="checkbox" id="lp-inherit" ${v.zoom === undefined ? 'checked' : ''}>Use fixture angle</label>${range('zoom', 'Angle', v.zoom ?? 12, 60, '°', 0.1, 2)}${select('gobo', 'Pattern', { inherit: 'Use fixture pattern', ...patterns }, v.gobo ?? 'inherit')}${(['iris', 'frost'] as const).map((k) => `<label class="lp-check"><input type="checkbox" id="lp-rig-${k}" ${v[k] === undefined ? 'checked' : ''}>Use fixture ${k}</label>${range(k, k === 'iris' ? 'Iris diameter' : 'Frost', v[k] ?? (k === 'iris' ? 1 : 0))}`).join('')}${select('framing', 'Framing', frameSettings(v.framing).options, frameSettings(v.framing).key)}<small>Only mapped channels affect DMX. Check the fixture mode for physical limits.</small>`;
    case 'group':
      return `<label class="lp-field">Fixture numbers<textarea id="lp-mask" placeholder="1-8, 17, 25" rows="2">${esc(fixtureNumbers(v.mask!, s.fixtures))}</textarea></label>
      <div class="lp-row">${tap('readMask', 'Select these fixtures', 'Check', 'Set list', 'box')}${tap('emptyMask', 'Clear all members', 'CircleOff', 'None')}</div>
      ${select('role', 'Build from group', { all: 'All fixtures', ...groups }, 'all')}
      <div class="lp-row">${['All', 'Odd', 'Even', 'Left', 'Right'].map((k, i) => tap('choose' + i, 'Select ' + k.toLowerCase(), undefined, k, 'box')).join('')}</div>
      <input type="search" id="lp-filter" placeholder="Find fixtures…" aria-label="Find group members">
      <div class="lp-members" id="lp-members"></div><div class="lp-row"><small id="lp-groupcount"></small><div class="lp-row lp-end" id="lp-pager">
      ${tap('prevPage', 'Previous fixtures', 'ChevronRight')}${tap('nextPage', 'Next fixtures', 'ChevronRight')}</div></div><small>Group membership is fixed by fixture ID. An empty list lights no fixtures.</small>`;
    case 'point': {
      const { width, height, depth } = s.venue;
      return `<div class="lp-plot" id="lp-plot">${focusPlot(s, v.point!, new Set(selection(s, l)))}</div><div class="lp-coords">${numeric('x', 'Across (m)', v.point!.x * width, 0, width)}${numeric('y', 'Up (m)', (1 - v.point!.y) * height, 0, height)}${numeric('z', 'Back (m)', v.point!.depth * depth, 0, depth)}</div>
   <div class="lp-row">${tap('center', 'Center the focus point', 'CircleDot', 'Center', 'box')}${tap('floor', 'Move to deck height', 'ArrowDown', 'Deck', 'box')}</div>
   <small>Drag the mark. Distances start at the front left of the deck. Cue focus takes priority. Auto holds the mark.</small>`;
    }
  }
}
export function bindFields(
  parent: HTMLElement,
  s: Show,
  e: LibraryEntry,
  l: Layer,
  change: (final: boolean) => void,
  fail: (e: unknown) => void,
) {
  const v = e.values;
  const input = (k: string) => parent.querySelector<HTMLInputElement>('#lp-' + k)!;
  function colors(refreshHue = true) {
    for (const [i, value] of v.colors!.entries()) {
      input('ink' + i).value = value;
      input('hex' + i).value = value;
    }
    input('band').style.background = 'linear-gradient(108deg,' + v.colors!.join(',') + ')';
    if (refreshHue) {
      input('hue').value = String(Math.round(hue(v.colors![0])) % 360);
      track(input('hue'));
    }
  }
  function track(el: HTMLInputElement) {
    const n = el.valueAsNumber,
      unit = el.dataset.suffix!;
    el.style.setProperty('--pct', ((n - Number(el.min)) * 100) / (Number(el.max) - Number(el.min)) + '%');
    el.parentElement!.querySelector('output')!.textContent = (unit === '%' ? Math.round(n * 100) : n) + unit;
  }
  const plot = input('plot');
  const plotIds = e.kind === 'point' ? new Set(selection(s, l)) : undefined;
  function drawPoint(refresh = true) {
    plot.innerHTML = focusPlot(s, v.point!, plotIds!);
    if (refresh) {
      const p = v.point!,
        a = s.venue;
      input('x').value = String(+Math.min(p.x * a.width, a.width).toFixed(3));
      input('y').value = String(+Math.min((1 - p.y) * a.height, a.height).toFixed(3));
      input('z').value = String(+Math.min(p.depth * a.depth, a.depth).toFixed(3));
    }
  }
  if (plot) {
    let drag: number | undefined;
    const move = (ev: PointerEvent) => {
      if (drag !== ev.pointerId) return;
      v.point = dragPoint(plot.querySelector('svg')!, ev, v.point!);
      drawPoint();
      change(false);
    };
    plot.onpointerdown = (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      drag = ev.pointerId;
      plot.setPointerCapture(ev.pointerId);
      move(ev);
    };
    plot.onpointermove = move;
    plot.onpointercancel =
      plot.onpointerup =
      plot.onlostpointercapture =
        (ev) => {
          if (drag === ev.pointerId) {
            drag = undefined;
            change(true);
          }
        };
  }
  const list = input('members');
  const batch = 80;
  let page = 0;
  function members(replaceMask = true) {
    const ids = new Set(v.mask!);
    const q = input('filter').value.toLowerCase().trim();
    const selected = s.fixtures
      .map((f, i) => ({ f, i }))
      .filter(({ f, i }) => !q || (i + 1 + ' ' + f.name + ' ' + groups[f.group]).toLowerCase().includes(q));
    const last = Math.max(0, Math.ceil(selected.length / batch) - 1);
    page = Math.min(last, Math.max(0, page));
    const first = page * batch;
    input('pager').hidden = !last;
    parent.querySelector<HTMLButtonElement>('[data-lib=prevPage]')!.disabled = !page;
    parent.querySelector<HTMLButtonElement>('[data-lib=nextPage]')!.disabled = page === last;
    list.innerHTML =
      selected
        .slice(first, first + batch)
        .map(
          ({ f, i }) =>
            `<label class="lp-check"><input type="checkbox" id="lp-f${i}" ${ids.has(f.id) ? 'checked' : ''}>${i + 1} · ${esc(f.name)}</label>`,
        )
        .join('') || '<small>No matches</small>';
    input('groupcount').textContent =
      ids.size +
      ' selected · ' +
      (last
        ? first + 1 + '–' + Math.min(first + batch, selected.length) + ' of ' + selected.length
        : selected.length + ' matches');
    if (replaceMask) {
      input('mask').value = fixtureNumbers(v.mask!, s.fixtures);
      input('mask').setCustomValidity('');
    }
  }
  if (list) members();
  parent.onclick = (ev) => {
    const a = (ev.target as HTMLElement).closest<HTMLElement>('[data-lib]')?.dataset.lib;
    if (!a) return;
    ev.stopPropagation();
    if (a === 'prevPage' || a === 'nextPage') {
      page += a === 'prevPage' ? -1 : 1;
      members(false);
      list.scrollTop = 0;
      return;
    }
    try {
      if (a === 'center' || a === 'floor') {
        if (a === 'floor') v.point!.y = 1;
        else {
          v.point!.x = 0.5;
          v.point!.depth = 0.5;
        }
        drawPoint();
      } else if (a === 'readMask' || a === 'emptyMask' || a.startsWith('choose')) {
        if (a === 'readMask') v.mask = resolveMask(input('mask').value, s.fixtures);
        else if (a === 'emptyMask') v.mask = [];
        else {
          const role = input('role').value;
          const fixtures = s.fixtures.filter((f) => role === 'all' || f.group === role);
          v.mask = fixtures
            .filter(
              (f, i) =>
                a === 'choose0' ||
                (a === 'choose1'
                  ? i % 2 === 0
                  : a === 'choose2'
                    ? i % 2 === 1
                    : a === 'choose3'
                      ? f.x < 0.5
                      : f.x >= 0.5),
            )
            .map((f) => f.id);
        }
        members();
      } else return;
      change(true);
    } catch (e) {
      if (a === 'readMask')
        input('mask').setCustomValidity(e instanceof Error ? e.message : 'Check the list.');
      fail(e);
    }
  };
  function update(ev: Event) {
    const el = ev.target as HTMLInputElement,
      key = el.id.slice(3);
    if (el.type === 'range') track(el);
    const final = ev.type === 'change';
    if (key === 'mask') {
      el.setCustomValidity('Choose Set list to use these fixture numbers.');
      return;
    }
    if (!el.validity.valid) {
      if (final) el.reportValidity();
      return;
    }
    if (key === 'role') return;
    if (key === 'filter') {
      page = 0;
      members(false);
      list.scrollTop = 0;
      return;
    }
    if (key === 'preset') {
      if (!el.value) return;
      v.colors = [...palettes[Number(el.value.slice(1))].colors];
      colors();
    } else if (key === 'hue' || key === 'rule') {
      v.colors = harmony(+input('hue').value, input('rule').value as Rule);
      colors(false);
      input('preset').value = '';
    } else if (key.startsWith('hex') || key.startsWith('ink')) {
      v.colors![+key.slice(3)] = el.value;
      colors();
      input('preset').value = '';
    } else if (key === 'x' || key === 'y' || key === 'z') {
      const { width, height, depth } = s.venue;
      if (key === 'x') v.point!.x = clamp(+el.value / width);
      if (key === 'y') v.point!.y = clamp(1 - +el.value / height);
      if (key === 'z') v.point!.depth = clamp(+el.value / depth);
      drawPoint(false);
    } else if (/^f\d+$/.test(key)) {
      const id = s.fixtures[+key.slice(1)].id;
      const ids = new Set(v.mask);
      if (el.checked) ids.add(id);
      else ids.delete(id);
      v.mask = [...ids];
      if (final) members();
    } else if (key === 'framing') {
      chooseFraming(v, el.value);
      el.querySelector('option[value=custom]')?.remove();
    } else if (key === 'gobo' && el.value === 'inherit') delete v.gobo;
    else if (key === 'inherit') {
      if (el.checked) delete v.zoom;
      else v.zoom = +input('zoom').value;
    } else if (key === 'rig-iris' || key === 'rig-frost') {
      const prop = key === 'rig-iris' ? 'iris' : 'frost';
      if (el.checked) delete v[prop];
      else v[prop] = +input(prop).value;
    } else if (['speed', 'phase', 'level', 'amount', 'travel', 'zoom', 'iris', 'frost'].includes(key)) {
      if (key === 'iris' || key === 'frost') input('rig-' + key).checked = false;
      if (key === 'zoom') input('inherit').checked = false;
      Object.assign(v, { [key]: el.valueAsNumber });
    } else if (['gobo', 'signal', 'movement'].includes(key)) Object.assign(v, { [key]: el.value });
    else return;
    change(final);
  }
  parent.oninput = parent.onchange = update;
}
