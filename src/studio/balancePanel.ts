import { SYNTH_STUDY } from './nightfall';
import { isLauncher } from './audio';
import { balanceZones, neutralGrade, inZone, type BalanceGrade, type BalanceZone } from './balance';
import { measureLook, contributingLayers, type BalanceLook, type ZoneMeter } from './balanceMeter';
import { balancePlan, balanceTarget, cueFor } from './balancePlan';
import { guardProgram } from './programming';
import { recordEdits } from './programFields';
import {
  balanceSuggestion,
  rotateZone,
  units,
  gradeText,
  meterCSV,
  pct,
  scopedLines,
  trimToReference,
  zoneOrder,
} from './balanceTools';
import { requestStory, readArc, arcLine } from './balanceStory';
import {
  scoreArc,
  railTints,
  arcs,
  arcSummary,
  arcContext,
  anchors,
  sceneOrder,
  type ArcPalette,
} from './balanceArc';
import { balanceView, controls } from './balanceView';
import { fileProbe } from './fileProbe';
import { cueAt, type Show } from './model';
import { canMonitor, TourMonitor } from './tourMonitor';
import { serializeTourShow } from './tourShow';
import { dialog, icon, esc, pad, clock, download } from './ui';
import './balance.css';

type Track = { buffer?: AudioBuffer; bpm: number; offset: number; sensitivity: number; title: string };
type Options = { reference?: Show; onClose?: (look: BalanceLook) => void; zone?: BalanceZone };
type Field = keyof BalanceGrade;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const level = (m: ZoneMeter) =>
  `<div class="bm-bar"><i style="width:${pct(m.level)};background:${m.color}"></i></div>`;
const count = (m: ZoneMeter) => m.lit + ' / ' + m.count;
const compactNames: Partial<Record<BalanceZone, string>> = {
  heads: 'Heads & spots',
  pixels: 'Pixel fixtures',
  strip: 'Strips & bars',
  other: 'Other pixels',
};
const label = (z: BalanceZone) => compactNames[z] ?? balanceZones[z];

export function balanceEdit(before: Show, next: Show, assistant: boolean) {
  if (assistant) guardProgram(before, next);
  recordEdits(before, next, assistant ? 'assistant' : 'operator');
  return next;
}

export function openBalance(
  source: Show,
  initial: BalanceLook,
  save: (s: Show) => void,
  track: Track,
  options: Options = {},
) {
  if (!source.fixtures.length) throw Error('Add fixtures to balance a look.');
  const { reference, onClose } = options;
  const ai = isLauncher(),
    nested = !!onClose;
  const monitor = new TourMonitor(source.bpm, source.duration, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const music = probe ? (t: number) => probe((t * track.buffer!.duration) / source.duration) : undefined;
  const soundtrack = music ? track.title : SYNTH_STUDY;
  const events = new AbortController();
  const root = nested ? document.createElement('dialog') : dialog;
  const q = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#bm-' + id)!;
  const field = (id: string) => q<HTMLInputElement>(id);
  const button = (id: string) => q<HTMLButtonElement>(id);
  const press = (id: string, v: boolean) => button(id)?.setAttribute('aria-pressed', String(v));
  const put = (id: string, v: string) => {
    const el = q(id);
    if (el.textContent !== v) el.textContent = v;
  };
  const status = (v: string, warn = false) => {
    put('status', v);
    q('status').classList.toggle('bm-warn', warn);
  };
  function attempt(fn: () => void) {
    try {
      fn();
    } catch (e) {
      status(message(e), true);
    }
  }
  const bind = (id: string, fn: () => void) => {
    if (button(id)) button(id).onclick = () => attempt(fn);
  };
  const back: Show[] = [],
    forward: Show[] = [];
  let draft = source,
    look = { ...initial },
    before = measureLook(source, look, music),
    meter = before,
    ref = reference && measureLook(reference, look, music);
  let zone: BalanceZone =
    options.zone && before.zones[options.zone].count
      ? options.zone
      : ref && before.zones.pixels.count
        ? 'pixels'
        : 'all';
  let view: 'source' | 'before' | 'after' = 'after',
    fixtures = false,
    fixture = -1,
    copy: BalanceGrade | undefined;
  let story = false,
    storyCache: ReturnType<typeof scoreArc> | undefined;
  let custom: ArcPalette = { ...anchors.polar };
  let suggestedLines: string | undefined, suggestedStory: string | undefined;
  const palette = () => (field('arc').value === 'custom' ? custom : anchors[field('arc').value]);
  const playback = () => draft.executors?.find((x) => x.slot === look.slot);
  let follow = false;
  let listen = false,
    running = true,
    age = 0,
    start = performance.now(),
    drag = '',
    request: AbortController | undefined;
  const focus = () => cueFor(draft, look);
  const grade = () => focus().balance?.[zone] ?? neutralGrade;
  const current = () => look.step ?? look.cue;
  const bank = () => (look.slot ? draft.executors!.find((x) => x.slot === look.slot)!.steps : draft.cues);
  const duration = () =>
    look.slot
      ? Math.min(4, source.duration)
      : (source.cues[look.cue + 1]?.time ?? source.duration) - source.cues[look.cue].time;
  const time = () => source.cues[look.cue].time;
  function scope() {
    const exact = balanceTarget(look),
      mode = field('scope').value;
    if (mode === 'one') return exact;
    let suffix = 'all';
    if (mode === 'range') {
      const a = field('first').valueAsNumber,
        b = field('last').valueAsNumber;
      if (
        !Number.isInteger(a) ||
        !Number.isInteger(b) ||
        a < 1 ||
        b > bank().length ||
        a > b ||
        current() + 1 < a ||
        current() + 1 > b
      )
        throw Error('Choose a range that includes this look (' + (current() + 1) + ').');
      suffix = a + '-' + b;
    }
    return exact.replace(/\d+$/, suffix);
  }
  const command = (text: string) => `balance ${scope()} ${zone} ${text}`;
  function mode(v: typeof view) {
    view = v;
    for (const key of ['source', 'before', 'after']) press(key, key === v);
    put(
      'live',
      (v === 'source' ? 'Source rig' : v === 'before' ? 'Before' : 'After') +
        (playback()?.blend === 'multiply' ? ' · Multiply filter in Replace' : ' · Preview only'),
    );
  }
  function renderZones() {
    press('zones', !fixtures);
    press('fixtures', fixtures);
    q('filter').hidden = !fixtures;
    put('count', count(meter.zones.all));
    if (fixtures) {
      const term = field('find').value.trim().toLowerCase();
      const rows = draft.fixtures
        .map((f, i) => ({ f, i, m: meter.fixtures[i] }))
        .filter(
          ({ f, i }) =>
            inZone(f, zone) &&
            (!term || ('#' + (i + 1) + ' ' + f.name + ' ' + f.group).toLowerCase().includes(term)),
        )
        .sort((a, b) => b.m.level - a.m.level);
      q('list').innerHTML =
        `<div class="bm-label">${esc(label(zone))} · ${rows.length}</div>` +
        rows
          .map(
            ({ f, i, m }) =>
              `<button data-bmf="${i}" class="bm-row" aria-pressed="${i === fixture}" title="${esc(f.name)} · ${f.ledCount} pixels"><i style="background:${m.color}"></i><div><strong>#${i + 1} ${esc(f.name)}</strong><small>${f.enabled ? f.group + ' · ' + f.dmxUniverse + '.' + String(f.dmxChannel).padStart(3, '0') : 'Disabled'}</small>${level(m)}</div><span>${pct(m.level)}</span></button>`,
          )
          .join('');
      return;
    }
    let html = '';
    const grouped = [
      ['Rig', zoneOrder.slice(0, 3)],
      ['Position', zoneOrder.slice(3, 9)],
      ['Type', zoneOrder.slice(9)],
    ] as const;
    for (const [name, keys] of grouped) {
      const list = keys.filter((z) => meter.zones[z].count);
      if (!list.length) continue;
      html += `<div class="bm-label">${name}<span>Lit / total</span></div>`;
      for (const z of list) {
        const m = meter.zones[z];
        html += `<button class="bm-row" data-bmz="${z}" aria-pressed="${z === zone}" title="${balanceZones[z]} · ${pct(m.level)} fixture mean · ${pct(m.share)} of total signal"><i style="background:${m.color}"></i><div><strong>${esc(label(z))}${focus().balance?.[z] ? '<em> •</em>' : ''}</strong>${level(m)}</div><span>${count(m)}</span></button>`;
      }
    }
    q('list').innerHTML = html;
  }
  function renderGrade() {
    const m = meter.zones[zone],
      a = before.zones[zone],
      g = units(grade());
    put('zone', label(zone));
    put('level', pct(m.level));
    put('delta', 'Before ' + pct(a.level) + ' · ' + count(m) + ' lit');
    put('target', scope());
    field('lines').placeholder = command('gain 50');
    button('paste').disabled = !copy;
    q('marker').style.transform = 'rotate(' + g.hue + 'deg)';
    q('swatch').style.background = `linear-gradient(90deg,${a.color} 49%,#101018 49% 51%,${m.color} 51%)`;
    q('swatch').title = 'Average tint before and after · ' + a.color + ' / ' + m.color;
    for (const k of Object.keys(controls) as Field[]) {
      const v = g[k],
        { min, max } = controls[k];
      field(k).value = field('n-' + k).value = String(v);
      field(k).style.setProperty('--pct', pct((v - min) / (max - min)));
    }
    const layers = contributingLayers(draft, look, zone).map((i) => focus().layers[i].name);
    const also = zoneOrder.filter(
      (z) =>
        z !== zone && focus().balance?.[z] && draft.fixtures.some((f) => inZone(f, z) && inZone(f, zone)),
    );
    const notes = also.length
      ? 'Also affected by ' + also.map(label).join(', ')
      : layers.length
        ? layers.join(' · ')
        : 'No enabled layer reaches this zone';
    q('layers').innerHTML =
      `<span>${icon('Layers', 13)} ${layers.length} ${layers.length === 1 ? 'layer' : 'layers'}</span><span title="${esc(notes)}">${esc(notes)}</span>`;
    const cell = (m?: ZoneMeter) => (m?.count ? '<span>' + pct(m.level) + '</span>' : '<span>–</span>');
    const compare = (['heads', 'pixels'] as const).filter((z) => meter.zones[z].count || ref?.zones[z].count);
    q('compare').innerHTML =
      `<div><span>Fixture mean</span>${ref ? '<span>Source</span>' : ''}<span>Before</span><span>After</span></div>` +
      compare
        .map(
          (z) =>
            `<div><span>${z === 'heads' ? 'Heads' : 'Pixels'}</span>${ref ? cell(ref.zones[z]) : ''}${cell(before.zones[z])}${cell(meter.zones[z])}</div>`,
        )
        .join('');
    if (ref)
      button('match').disabled =
        field('scope').value !== 'one' || !m.share || meter.zones.all.mean <= ref.zones.all.mean;
    const metric = (name: string, now: string, was: string, help: string) =>
      `<div title="${esc(help)}"><span>${name}</span><strong>${now}</strong><small>${was}</small></div>`;
    q('meters').innerHTML =
      metric(
        'Pixel mean',
        pct(meter.zones.all.mean),
        'Before ' + pct(before.zones.all.mean),
        'Entire rig · mean of the brightest RGB channel per pixel',
      ) +
      (ref
        ? metric(
            'Source rig',
            pct(ref.zones.all.mean),
            ref.zones.all.lit + ' lit',
            'Original patch · all pixels',
          )
        : '') +
      metric('Zone share', pct(m.share), 'Was ' + pct(a.share), 'Selected zone’s share of the total signal') +
      metric(
        'Full scale',
        pct(m.clip),
        'Was ' + pct(a.clip),
        'Zone samples at maximum RGB. Full scale may be intentional.',
      ) +
      (!ref
        ? metric('Zone peak', pct(m.peak), 'Was ' + pct(a.peak), 'Highest channel value in the selected zone')
        : '');
  }
  function renderRail() {
    const list = bank(),
      i = current();
    const name = look.slot ? 'P' + look.slot + '.' + (i + 1) : pad(i + 1);
    mode(view);
    put('look', name + '  ' + focus().name);
    field('bank').value = String(look.slot ?? 0);
    field('cue').innerHTML = list
      .map((c, n) => `<option value="${n}">${pad(n + 1)} · ${esc(c.name)}</option>`)
      .join('');
    field('cue').value = String(i);
    q('rail').innerHTML = list
      .map(
        (c, n) =>
          `<button data-bmc="${n}" title="${pad(n + 1)} · ${esc(c.name)}" style="--tint:#55576f" aria-current="${i === n}">${pad(n + 1)}</button>`,
      )
      .join('');
    button('back').disabled = !i;
    button('next').disabled = i === list.length - 1;
    centerRail();
    const scopeField = field('scope');
    (scopeField as unknown as HTMLSelectElement).options[2].text = look.slot ? 'All steps' : 'All cues';
    for (const id of ['first', 'last']) {
      field(id).max = String(list.length);
      field(id).value = String(i + 1);
    }
  }
  function centerRail() {
    const rail = q('rail'),
      el = rail.children[current()] as HTMLElement;
    if (el) rail.scrollLeft = el.offsetLeft - (rail.clientWidth - el.offsetWidth) / 2;
  }
  const briefs = ['', ''];
  function switchStory(on: boolean) {
    cancel();
    if (ai) {
      briefs[+story] = field('brief').value;
      field('brief').value = briefs[+on];
      field('brief').placeholder = on
        ? 'Blue intro, magenta drop, gold finale…'
        : 'Dim the wall, keep the heads…';
    }
    story = on;
    field('lines').value = '';
    q('chapters').hidden = !story;
    root.querySelector<HTMLElement>('.bm-inner')!.hidden = story;
    button('copy').parentElement!.hidden = story;
    put(
      'heading',
      story ? (ai ? 'Story assistant' : 'Chapter hues') : ai ? 'Balance assistant' : 'Balance commands',
    );
    field('lines').setAttribute(
      'aria-label',
      story ? 'Eight chapter hues in order' : 'Editable balance commands',
    );
    field('lines').setAttribute('rows', story ? '1' : '2');
    root.classList.toggle('bm-scoring', story);
    if (!story || field('scope').value !== 'range') {
      field('scope').value = story ? 'all' : 'one';
      q('range').hidden = true;
    }
    renderGrade();
  }
  function ranges() {
    return field('scope').value === 'range'
      ? [+field('first').value - 1, +field('last').value - 1]
      : field('scope').value === 'one'
        ? [current(), current()]
        : [0, bank().length - 1];
  }
  function plot() {
    press('story', story);
    q('storyboard').hidden = !story;
    q('meters').hidden = story;
    root.querySelector<HTMLElement>('.bm-foot')!.hidden = story;
    if (!story) return;
    const [first, last] = ranges();
    const arc = palette(),
      amount = +field('amount').value / 100;
    put('coverage', last === first ? 'Look ' + (first + 1) : 'Looks ' + (first + 1) + '–' + (last + 1));
    const summary = arcSummary(draft, look, zone, first, last);
    for (const [i, key] of sceneOrder.entries()) {
      const slider = field('tone-' + key);
      const hits = summary.chapters[i].count;
      slider.value = field('angle-' + key).value = String(arc[key]);
      slider.parentElement!.style.setProperty('--chip', 'hsl(' + arc[key] + ' 93% 64%)');
      slider.parentElement!.classList.toggle('bm-absent', !hits);
      put('hits-' + key, String(hits));
    }
    field('lines').value = arcLine(arc);
    put('power', pct(amount));
    field('amount').style.setProperty('--pct', pct(amount));
    storyCache = scoreArc(draft, look, zone, first, last, arc, amount);
    const steps = storyCache.steps;
    q('samples').innerHTML =
      steps
        .map(
          (x) =>
            `<button data-bms="${x.index}" style="background:${x.color}" title="${pad(x.index + 1)} · ${esc(x.chapter)}" aria-label="${pad(x.index + 1)} · ${esc(x.chapter)}"></button>`,
        )
        .join('') || '<span>No active colors here. Try another zone.</span>';
    put('intent', label(zone) + ' · ' + steps.length + ' ' + (steps.length === 1 ? 'look' : 'looks'));
    button('score').disabled = !steps.length;
  }
  function refreshRail() {
    const rail = q('rail'),
      list = bank(),
      colors = railTints(draft, look, zone);
    for (let i = 0; i < list.length; i++) {
      const el = rail.children[i] as HTMLElement;
      el.classList.toggle('bm-touched', !!list[i].balance);
      el.style.setProperty('--tint', colors[i]);
    }
    plot();
  }
  let refreshTimer = 0;
  function render() {
    button('undo').disabled = !back.length;
    button('redo').disabled = !forward.length;
    button('save').disabled = draft === source;
    clearTimeout(refreshTimer);
    if (drag && bank().length > 50) refreshTimer = window.setTimeout(refreshRail, 90);
    else refreshRail();
    renderZones();
    renderGrade();
  }
  function cancel() {
    request?.abort();
    request = undefined;
    if (ai && root.isConnected) button('ask').innerHTML = icon('Sparkles') + '<span>Draft</span>';
  }
  function clear() {
    cancel();
    field('lines').value = '';
    drag = '';
    status(ai ? 'AI · review before applying' : 'Edit a line or try Example');
  }
  function preview(next: Show, info: string) {
    cancel();
    draft = next;
    mode('after');
    meter = draft === source ? before : measureLook(draft, look, music);
    render();
    status(info);
  }
  function apply(lines: string[], gesture = '') {
    record(balancePlan(draft, lines, look.cue), gesture);
  }
  function record(next: Show, gesture = '', assistant = false) {
    balanceEdit(draft, next, assistant);
    if (story) switchStory(false);
    if (!gesture || drag !== gesture) {
      back.push(draft);
      if (back.length > 64) back.shift();
    }
    forward.length = 0;
    drag = gesture;
    preview(next, 'Previewing · ' + scope());
  }
  function set(value: string, gesture = '') {
    const line = command(value);
    apply([line], gesture);
    field('lines').value = line;
  }
  function history(undo: boolean) {
    const target = undo ? back : forward;
    if (!target.length) return;
    (undo ? forward : back).push(draft);
    clear();
    preview(target.pop()!, undo ? 'Edit undone' : 'Edit restored');
  }
  function showAudio() {
    press('play', running);
    if (!button('listen')) return;
    button('listen').innerHTML = icon(monitor.loading ? 'CircleStop' : listen ? 'Volume2' : 'VolumeX');
    press('listen', listen);
  }
  function mute() {
    listen = false;
    monitor.cancel();
    showAudio();
    status('Could not play audio.', true);
  }
  function sync() {
    start = performance.now() - (age + (follow ? time() : 0)) * 1000;
    button('flow').disabled = !!look.slot;
    press('flow', follow);
    button('play').innerHTML = icon(running ? 'Pause' : 'Play');
    if (!running || !listen) monitor.cancel();
    else if (!monitor.loading) {
      try {
        if (monitor.active)
          monitor.loop(
            follow ? 0 : time(),
            follow ? source.duration : duration(),
            follow ? time() + age : age,
          );
        else
          monitor.prepare(() => {
            if (running && listen && root.open) {
              monitor.loop(
                follow ? 0 : time(),
                follow ? source.duration : duration(),
                follow ? time() + age : age,
              );
              showAudio();
            }
          }, mute);
      } catch {
        mute();
      }
    }
    showAudio();
  }
  function navigate(i: number, slot = look.slot ?? 0, position?: number) {
    if (slot) follow = false;
    const next = slot ? { cue: 0, slot, step: i } : { cue: i };
    cueFor(draft, next);
    const inRange =
      slot === (look.slot ?? 0) &&
      field('scope').value === 'range' &&
      i + 1 >= +field('first').value &&
      i + 1 <= +field('last').value;
    const first = field('first').value,
      last = field('last').value;
    look = next;
    clear();
    age = position !== undefined ? position - time() : running ? 0 : duration() * 0.38;
    before = measureLook(source, look, music);
    ref = reference && measureLook(reference, look, music);
    meter = draft === source ? before : measureLook(draft, look, music);
    renderRail();
    if (inRange) {
      field('first').value = first;
      field('last').value = last;
    } else {
      if (!story || field('scope').value === 'range') field('scope').value = 'one';
      q('range').hidden = true;
    }
    render();
    if (position === undefined) sync();
    if (!story && grade() !== neutralGrade && field('scope').value === 'one')
      field('lines').value = command(gradeText(grade()));
  }
  function tryClose() {
    if (draft !== source && !q('discard')) {
      const warning = document.createElement('div');
      warning.id = 'bm-discard';
      warning.innerHTML =
        '<strong>Discard your balance edits?</strong><button type="button">Keep working</button><button type="button">Discard</button>';
      warning.setAttribute('role', 'alertdialog');
      warning.setAttribute('aria-label', 'Discard your balance edits?');
      warning.setAttribute('aria-modal', 'true');
      for (const child of Array.from(root.children)) (child as HTMLElement).inert = true;
      root.append(warning);
      const [keep, discard] = Array.from(warning.querySelectorAll('button'));
      keep.onclick = tryClose;
      discard.onclick = () => root.close();
      keep.focus();
    } else if (q('discard')) {
      q('discard').remove();
      for (const child of Array.from(root.children)) (child as HTMLElement).inert = false;
      button('close').focus();
    } else root.close();
  }
  if (nested) {
    document.body.append(root);
    document.body.classList.remove('tr-open');
  }
  document.body.classList.add('bm-open');
  root.className = 'bm-dialog';
  root.setAttribute('aria-label', 'Cue balance');
  root.innerHTML = balanceView(
    source,
    ai,
    nested,
    soundtrack,
    canMonitor(source.duration, track.buffer),
    !!reference,
  );
  bind('close', tryClose);
  bind('save', () => {
    serializeTourShow(draft);
    save(draft);
    root.close();
  });
  bind('download', () => download(draft.name + '.show.json', serializeTourShow(draft)));
  bind('csv', () =>
    download(
      'Balance ' + balanceTarget(look) + '.csv',
      meterCSV(draft, balanceTarget(look), before, meter),
      'text/csv',
    ),
  );
  bind('play', () => {
    running = !running;
    sync();
  });
  bind('flow', () => {
    follow = !follow;
    if (follow) {
      running = true;
      clear();
      status('Following the song · edit to loop this look');
    } else status('Looping this cue');
    sync();
  });
  const hold = () => {
    if (follow) {
      follow = false;
      sync();
      status('Looping this cue');
    }
  };
  for (const event of ['pointerdown', 'focusin', 'input']) {
    root.addEventListener(
      event,
      (e) => {
        if (
          (e.target as HTMLElement).closest(
            '.bm-grade,#bm-story,#bm-storyboard,#bm-match,#bm-undo,#bm-redo,#bm-close',
          )
        )
          hold();
      },
      { capture: true, signal: events.signal },
    );
  }
  bind('listen', () => {
    listen = !listen;
    if (listen) running = true;
    sync();
  });
  field('scrub').oninput = () => {
    running = false;
    const ratio = field('scrub').valueAsNumber;
    if (follow) {
      const at = Math.min(source.duration - 0.000001, ratio * source.duration);
      navigate(cueAt(source.cues, at), 0, at);
    } else age = duration() * ratio;
    sync();
  };
  for (const k of ['source', 'before', 'after'] as const) bind(k, () => mode(k));
  bind('story', () => {
    switchStory(!story);
    plot();
    status(story ? 'Scores this zone from cue chapters. Gain stays fixed.' : 'Preview only');
  });
  field('arc').onchange = () => {
    cancel();
    attempt(plot);
  };
  for (const key of sceneOrder) {
    const change = (v: number) =>
      attempt(() => {
        cancel();
        custom = { ...palette(), [key]: Math.min(359, Math.max(0, Math.round(v))) };
        field('arc').value = 'custom';
        plot();
        status('Custom colors · preview to apply');
      });
    field('tone-' + key).oninput = () => change(+field('tone-' + key).value);
    field('angle-' + key).onchange = () => change(+field('angle-' + key).value);
  }
  field('amount').oninput = () => attempt(plot);
  q('samples').onclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-bms]');
    if (el) attempt(() => navigate(+el.dataset.bms!));
  };
  bind('score', () => {
    if (field('lines').value.trim() !== arcLine(palette())) {
      custom = readArc(field('lines').value.trim());
      field('arc').value = 'custom';
    }
    plot();
    const result = storyCache!;
    if (!result.steps.length) return;
    const tag = arcs[field('arc').value] ?? 'Custom',
      here = result.steps.find((x) => x.index === current());
    const assistant = field('arc').value === 'custom' && suggestedStory === arcLine(palette());
    record(result.show, '', assistant);
    field('lines').value = here?.line ?? '';
    status(tag + ' · ' + result.steps.length + ' edited' + (here ? ' · ' + here.chapter : ''));
  });
  bind('back', () => navigate(current() - 1));
  bind('next', () => navigate(current() + 1));
  field('cue').onchange = () => attempt(() => navigate(+field('cue').value));
  field('bank').onchange = () => attempt(() => navigate(0, +field('bank').value));
  q('rail').onclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-bmc]');
    if (el) attempt(() => navigate(+el.dataset.bmc!));
  };
  bind('zones', () => {
    fixtures = false;
    fixture = -1;
    renderZones();
  });
  bind('fixtures', () => {
    fixtures = true;
    renderZones();
  });
  field('find').oninput = renderZones;
  q('list').onclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!el) return;
    if (el.dataset.bmz) {
      zone = el.dataset.bmz as BalanceZone;
      clear();
      render();
    }
    if (el.dataset.bmf) {
      const i = +el.dataset.bmf;
      fixture = fixture === i ? -1 : i;
      mode('after');
      renderZones();
    }
  };
  for (const k of ['scope', 'first', 'last']) {
    field(k).onchange = () =>
      attempt(() => {
        clear();
        q('range').hidden = field('scope').value !== 'range';
        const i = current() + 1;
        let a = Math.max(1, Math.min(i, Math.round(+field('first').value || i))),
          b = Math.min(bank().length, Math.max(i, Math.round(+field('last').value || i)));
        if (k === 'scope') {
          a = i;
          b = Math.min(bank().length, i + 2);
        }
        field('first').value = String(a);
        field('last').value = String(b);
        if (story) plot();
        renderGrade();
        if (!q('range').hidden) status('Range includes the previewed look.');
      });
  }
  bind('undo', () => history(true));
  bind('redo', () => history(false));
  bind('copy', () => {
    copy = { ...grade() };
    button('paste').disabled = false;
    status('Copied ' + label(zone));
  });
  bind('paste', () => {
    if (copy) set(gradeText(copy));
  });
  bind('reset', () => set('reset'));
  for (const [key, value] of Object.entries({
    half: 'gain 50',
    mono: 'saturation 0',
    bold: 'saturation 140',
  }))
    bind(key, () => set(value));
  function shift(delta: number) {
    const mode = field('scope').value;
    const a = mode === 'range' ? +field('first').value - 1 : mode === 'one' ? current() : 0;
    const b = mode === 'range' ? +field('last').value - 1 : mode === 'one' ? current() : bank().length - 1;
    record(rotateZone(draft, look, zone, a, b, delta));
    field('lines').value = a === b ? command('hue ' + units(grade()).hue) : '';
    status('Rotated ' + (b - a + 1) + ' ' + (b > a ? 'looks' : 'look') + ' by ' + delta + '°');
  }
  bind('flip', () => shift(180));
  bind('warm', () => shift(30));
  bind('cool', () => shift(-30));
  for (const k of Object.keys(controls) as Field[]) {
    const { min, max } = controls[k];
    field(k).oninput = () => attempt(() => set(k + ' ' + field(k).value, k));
    field(k).onchange = field(k).onblur = () => {
      drag = '';
    };
    field(k).ondblclick = () => attempt(() => set(k + ' ' + units(neutralGrade)[k]));
    const n = field('n-' + k);
    n.onchange = () =>
      attempt(() => {
        if (n.value === '') renderGrade();
        else set(k + ' ' + Math.max(min, Math.min(max, Math.round(n.valueAsNumber))));
      });
  }
  const wheel = q('wheel');
  function rotate(e: PointerEvent) {
    const rect = wheel.getBoundingClientRect(),
      x = e.clientX - rect.left - rect.width / 2,
      y = e.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) > 12)
      attempt(() => set('hue ' + Math.round((Math.atan2(x, -y) * 180) / Math.PI), 'ring'));
  }
  wheel.onpointerdown = (e) => {
    wheel.setPointerCapture(e.pointerId);
    rotate(e);
  };
  wheel.onpointermove = (e) => {
    if (wheel.hasPointerCapture(e.pointerId)) rotate(e);
  };
  wheel.onlostpointercapture = () => {
    drag = '';
  };
  wheel.ondblclick = () => attempt(() => set('hue 0'));
  bind('match', () => {
    if (!ref || field('scope').value !== 'one') return;
    const line = trimToReference(draft, look, scope(), zone, meter, ref.zones.all.mean, music);
    apply([line]);
    field('lines').value = line;
    status('Gain ' + units(grade()).gain + '% · check the look');
  });
  bind('sample', () => {
    cancel();
    if (story) {
      if (ai)
        field('brief').value = 'Blue intro, violet build, magenta drop, amber breakdown and a gold finale';
      else {
        custom = readArc('arc 220 198 270 185 320 35 48 225');
        field('arc').value = 'custom';
        plot();
      }
      status(ai ? 'Draft a story with AI.' : 'Review the custom chapter hues.');
      return;
    }
    field('lines').value = command('gain 60 hue -25 saturation 125');
    if (ai) field('brief').value = 'Set ' + zone + ' gain to 60% and shift its hue to -25 degrees';
    status('Edit the command, then preview.');
  });
  bind('try', () => {
    if (story) {
      button('score').click();
      return;
    }
    const lines = scopedLines(field('lines').value.trim().split(/\r?\n/), scope(), meter);
    record(balancePlan(draft, lines, look.cue), '', suggestedLines === lines.join('\n'));
  });
  if (ai) {
    const ask = async () => {
      if (request) {
        cancel();
        status('Draft canceled');
        return;
      }
      const target = scope();
      const job = (request = new AbortController());
      button('ask').innerHTML = icon('CircleStop') + '<span>Stop</span>';
      status('Drafting with AI…');
      try {
        if (story) {
          const [first, last] = ranges();
          const context = arcContext(draft, look, zone, first, last);
          const response = await requestStory(field('brief').value, context, job.signal);
          if (request !== job) return;
          custom = response;
          suggestedStory = arcLine(response);
          field('arc').value = 'custom';
          plot();
          guardProgram(draft, storyCache!.show);
          status('Review all eight hues, then preview.');
          return;
        }
        const text = await balanceSuggestion(
          field('brief').value,
          draft,
          look,
          meter,
          target,
          zone,
          job.signal,
        );
        if (request !== job) return;
        guardProgram(draft, balancePlan(draft, text.split('\n'), look.cue));
        field('lines').value = suggestedLines = text;
        status('Review, then preview.');
      } catch (e) {
        if (request === job) status(message(e), true);
      } finally {
        if (request === job) cancel();
      }
    };
    bind('ask', () => void ask().catch((e) => status(message(e), true)));
    field('brief').onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        button('ask').click();
      }
    };
    for (const id of ['brief', 'lines'])
      field(id).oninput = () => {
        if (request) {
          cancel();
          status('Draft canceled');
        }
      };
  }
  const abort = events,
    { signal } = abort;
  window.addEventListener('resize', centerRail, { signal });
  root.addEventListener(
    'scroll',
    () => document.body.style.setProperty('--bm-scroll', -root.scrollTop + 'px'),
    { signal },
  );
  root.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      tryClose();
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (e) => {
      if ((e.target as HTMLElement).matches('input,select,textarea') || q('discard')) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z' || key === 'y') {
          e.preventDefault();
          history(key === 'z' && !e.shiftKey);
        }
      } else if (key === ' ' || key === 'a') {
        e.preventDefault();
        if (e.repeat) return;
        if (key === ' ') button('play').click();
        else mode(view === 'after' ? 'before' : 'after');
      }
    },
    { signal },
  );
  root.addEventListener(
    'close',
    () => {
      clearTimeout(refreshTimer);
      cancel();
      abort.abort();
      monitor.close();
      document.body.classList.remove('bm-open');
      document.body.style.removeProperty('--bm-scroll');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
      if (nested) {
        root.remove();
        document.body.classList.add('tr-open');
        onClose!(look);
      }
    },
    { once: true },
  );
  root.showModal();
  mode('after');
  clear();
  renderRail();
  render();
  sync();
  return (stamp: number) => {
    if (running) {
      const playhead =
        (monitor.seconds() ?? Math.max(0, (stamp - start) / 1000)) %
        Math.max(0.0001, follow ? source.duration : duration());
      if (follow) {
        const i = cueAt(source.cues, playhead);
        if (i !== look.cue) navigate(i, 0, playhead);
        age = playhead - time();
      } else age = playhead;
    }
    const at = time() + Math.min(age, Math.max(0, duration() - 0.000001));
    const ratio = follow ? at / source.duration : age / duration();
    field('scrub').value = String(ratio);
    field('scrub').style.setProperty('--pct', pct(ratio));
    put('time', clock(at, true));
    return {
      show: view === 'source' && reference ? reference : view === 'before' ? source : draft,
      fixture: view === 'source' ? -1 : fixture,
      at,
      index: look.cue,
      camera: field('camera').value,
      running,
      executor: look.slot,
      executorStep: look.slot ? (look.step ?? 0) + 1 : undefined,
      isolatedStep: !!look.slot,
      music: music?.(at),
      demo: !music,
      balancedPreview: true,
      followMusic: follow,
    };
  };
}
