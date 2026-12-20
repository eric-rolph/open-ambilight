import './fx.css';
import { openAudience } from './audiencePanel';
import { projectionFor, resolveCueProjection } from './projection';
import { clamp, cueAt, type Show } from './model';
import { visibleColors } from './arcColor';
import { isLauncher } from './audio';
import { buildPlan, suggestPlan, planSteps } from './showPlan';
import type { StudioAudio } from './audio';
import {
  type EffectClip,
  type EffectKind,
  fxKinds,
  fxMounts,
  patternsFor,
  laserControls,
  laserPreviewLimit,
  laserPhrases,
  fxLevel,
  makeFx,
  retimeFx,
  validateEffects,
} from './fx';
import { fxStyles, scoreFx, type FxStyle } from './fxScore';
import { dialog, esc, clock, icon, opts, type Icon } from './ui';
import { cameraAngles, cameraFor } from './gpu/camera';
import type { SongMap } from './songScan';

const round = (n: number) => +n.toFixed(4);
const position = (n: number) => round(n * 100) + '%';
const button = (id: string, title: string, i: Icon, text = '') =>
  `<button id="fx-${id}" type="button" title="${title}" aria-label="${title}">${icon(i, 15)}${text}</button>`;
const colors: Record<EffectKind, string> = {
  laser: '#57e7cc',
  flame: '#ff9065',
  spark: '#ffd780',
  fog: '#9bbdf9',
  haze: '#b89dec',
  jet: '#a4e4fb',
  confetti: '#ff90bd',
  snow: '#b1d4ff',
  bubbles: '#8be8f3',
  firework: '#ffae76',
};
export function openFxPanel(
  base: Show,
  initial: number,
  audio: StudioAudio,
  map: SongMap | undefined,
  apply: (draft: Show) => void,
  close: () => void,
  frozen = false,
  initialClip?: number,
  initialTime?: number,
) {
  const local = isLauncher();
  const draft = { ...base, effects: structuredClone(base.effects ?? []) };
  const duration = draft.duration;
  const beat = 60 / draft.bpm;
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#fx-' + id)!;
  const menu = (id: string) => $<HTMLSelectElement>(id);
  const startAudio = audio.time,
    wasPlaying = audio.playing;
  let at = clamp(initial, 0, duration - 1e-6);
  let synced = !frozen,
    playing = !frozen && audio.playing,
    stamp = 0,
    before = false,
    applied = false;
  const closest =
    draft.effects.filter((c) => fxLevel(c, at)).at(-1) ??
    draft.effects.find((c) => c.start >= at) ??
    draft.effects.at(-1);
  let chosen = closest?.id;
  const clip = () => draft.effects.find((c) => c.id === chosen);
  const state = () => JSON.stringify({ effects: draft.effects, chosen });
  const past: string[] = [],
    future: string[] = [];
  function buttons() {
    $<HTMLButtonElement>('undo').disabled = !past.length;
    $<HTMLButtonElement>('redo').disabled = !future.length;
    $('before').setAttribute('aria-pressed', String(before));
    $('play').innerHTML = icon(playing ? 'Pause' : 'Play');
    $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('play').title = playing ? 'Pause (Space)' : 'Play (Space)';
    $('follow').setAttribute('aria-pressed', String(synced));
  }
  function save(prev: string) {
    if (prev !== state()) {
      // The renderer caches the installed projector housings by the committed
      // bank. Invalidate that cache once after editing, outside the frame loop.
      draft.effects = draft.effects.slice();
      past.push(prev);
      if (past.length > 50) past.shift();
      future.length = 0;
      before = false;
      buttons();
    }
  }
  function travel(stack: string[], other: string[]) {
    const next = stack.pop();
    if (!next) return;
    other.push(state());
    const x = JSON.parse(next);
    chosen = x.chosen;
    draft.effects = x.effects;
    before = false;
    if (clip()) seek(peak(clip()!));
    draw();
    inspect();
    buttons();
  }
  function seek(t: number) {
    at = clamp(t, 0, duration - 1e-6);
    synced = false;
    playing = false;
    if (audio.seekable && audio.playing) audio.pause();
    buttons();
  }
  function toggle() {
    if (playing) {
      seek(at);
      return;
    }
    if (at >= duration - 0.001) at = 0;
    synced = audio.seekable;
    if (audio.seekable) {
      audio.seek((at * audio.duration) / duration);
      void audio.play();
    }
    playing = true;
    stamp = 0;
    buttons();
  }
  function peak(c: EffectClip) {
    return c.start + Math.min(c.duration * 0.5, Math.max(0.22, c.fadeIn));
  }
  const cameras = Object.fromEntries(cameraAngles.map((a, i) => [i, a.name]));
  document.body.classList.add('fx-open');
  dialog.className = 'fx-editor';
  dialog.setAttribute('aria-label', 'Effects timeline');
  dialog.innerHTML = `<div class="fx-bar">
  <div class="fx-group"><strong>${icon('Waves', 18)} Effects</strong><small>${frozen ? 'Snapshot · ' + clock(duration) : 'Preview only'}</small></div>
  <div class="fx-group"><select id="fx-style" aria-label="Score style">${opts(fxStyles, 'festival')}</select>${button('score', 'Generate effects from the musical sections', 'Sparkles', 'Score FX')}</div>
  <div class="fx-group">${button('undo', 'Undo effect edit', 'Undo2')}${button('redo', 'Redo effect edit', 'Redo2')}${button('before', 'Compare with original', 'Eye', 'Original')}</div>
  <div class="fx-group">${button('cancel', 'Cancel effects', 'X')}${button('apply', 'Apply effects', 'Check', 'Apply')}</div>
 </div>
 <div class="fx-preview">
   <select id="fx-camera" aria-label="Preview angle">${opts(cameras, 5)}</select>
   ${button('place', 'Place selected row on the stage', 'Move', 'Place')}
   <svg id="fx-map" aria-label="Click or drag to place the selected row" hidden></svg>
   <div id="fx-live"></div>
   <div id="fx-info" role="status" hidden></div>
 </div>
 <div class="fx-inspector"><div class="fx-add"><select id="fx-kind" aria-label="Effect type">${opts(fxKinds, 'laser')}</select>${button('add', 'Insert effect at playhead', 'Plus', 'Add FX')}</div>
 <details id="fx-write"><summary>${icon('Sparkles', 14)} ${local ? 'FX assistant' : 'FX commands'}</summary>
 ${
   local
     ? `<textarea id="fx-brief" aria-label="Describe effects" rows="2" maxlength="1600" placeholder="Add a teal laser fan at the drop for 4 seconds"></textarea>
 ${button('ask', 'Draft with the selected model', 'Sparkles', 'Draft with AI')}
 <p>The selected model sees the brief, cue and layer names and a summary of the effects.</p>`
     : '<p>Use one step per line. Local Studio also accepts natural language with AI.</p>'
 }
 <textarea id="fx-steps" rows="4" maxlength="6000" spellcheck="false" aria-label="Effect commands" placeholder="fx add laser drop 4&#10;fx last color teal"></textarea>
 <div class="fx-group">${button('fill', 'Edit the selected clip', 'SquarePen', 'Selected')}${button('draft', 'Use commands in this draft', 'Play', 'Preview')}</div>
 <p id="fx-note" role="status">Preview changes the draft. Apply saves it.</p>
 </details>
 <div id="fx-fields"></div>
 <p>Simulation only. Dimensions, output and color are artistic estimates. FX clips never send device commands.</p></div>
 <div class="fx-bed"><div class="fx-controls">
  <div class="fx-group">${button('back', 'Jump to start', 'SkipBack')}${button('play', 'Play', 'Play')}<b id="fx-time"></b><small> / ${clock(duration)}</small>
  ${audio.seekable ? '' : button('follow', 'Follow live input', 'AudioLines', 'Follow')}${audio.seekable ? '<span id="fx-follow" hidden></span>' : ''}</div>
  <span id="fx-cue"></span>
  <div class="fx-group"><select id="fx-snap" aria-label="Snap to grid">${opts({ free: 'Free', beat: 'Beat', bar: 'Bar', cue: 'Cue starts' }, 'beat')}</select>
   <select id="fx-zoom" aria-label="Timeline zoom">${opts({ 1: 'Fit show', 2: '2×', 4: '4×', 8: '8×', 16: '16×', 32: '32×', 64: '64×' }, 1)}</select></div>
 </div>
 <div id="fx-scroll"><div id="fx-lanes"></div></div></div>`;
  const lanes = $('lanes'),
    scroll = $('scroll');
  const surface = dialog.querySelector<SVGSVGElement>('#fx-map')!;
  let placing = false;
  let lastGuide = '';
  function guide() {
    const c = clip();
    const active = c && !before;
    $<HTMLButtonElement>('place').disabled = !active;
    $('place').setAttribute('aria-pressed', String(placing && !!active));
    const visible = !!active && placing;
    surface.toggleAttribute('hidden', !visible);
    if (!visible || !c) return;
    const { clientWidth: w, clientHeight: h } = surface;
    const view = cameraAngles[+menu('camera').value];
    const key = [w, h, view.name, c.x, c.y, c.depth, c.count, c.spread].join();
    if (key === lastGuide || w * h === 0) return;
    lastGuide = key;
    const cam = cameraFor(base.venue, view, w, h);
    const project = (x: number) => cam.project(x, c.y, c.depth);
    const half = c.count === 1 ? 0 : Math.min(c.x, 1 - c.x) * c.spread;
    const dot = project(c.x);
    const points = Array.from({ length: c.count }, (_, i) =>
      project(c.x + half * ((2 * i) / Math.max(1, c.count - 1) - 1)),
    );
    const line = points.map((p) => p.x + ',' + p.y).join(' ');
    surface.innerHTML = `<polyline points="${line}"/>${points.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3"/>`).join('')}<circle cx="${dot.x}" cy="${dot.y}" r="9" class="fx-cross"/>`;
  }
  $('place').onclick = () => {
    const c = clip();
    if (!c) return;
    placing = !placing;
    if (placing) {
      seek(peak(c));
      tell('Drag the row on stage. Use Upstage for depth.');
    }
    guide();
  };
  surface.onpointerdown = (e) => {
    const c = clip();
    if (!placing || !c || before || e.button !== 0) return;
    const prev = state();
    const r = surface.getBoundingClientRect();
    const cam = cameraFor(base.venue, cameraAngles[+menu('camera').value], r.width, r.height);
    const move = (event: PointerEvent) => {
      if (event.pointerId !== e.pointerId) return;
      const result = cam.onDepth(event.clientX - r.left, event.clientY - r.top, c.depth);
      if (!result) return;
      c.x = round(clamp(result.x));
      c.y = round(clamp(result.y));
      guide();
      for (const key of ['x', 'y'] as const) {
        const input = $('fields').querySelector<HTMLInputElement>('[data-f="' + key + '"]')!;
        input.value = String(c[key]);
        input.style.setProperty('--pct', position(c[key]));
        input.nextElementSibling!.textContent = Math.round(c[key] * 100) + '%';
      }
    };
    surface.setPointerCapture(e.pointerId);
    move(e);
    surface.onpointermove = move;
    surface.onlostpointercapture = () => {
      surface.onpointermove = surface.onlostpointercapture = null;
      save(prev);
      inspect();
    };
  };
  let timer = 0;
  function tell(msg: string) {
    const info = $('info');
    info.textContent = msg;
    info.hidden = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => (info.hidden = true), 4500);
  }
  const pct = (n: number) => position(n / duration);
  function blockStyle(c: EffectClip) {
    return `left:${pct(c.start)};width:${pct(c.duration)};--fx-tint:${colors[c.kind]}`;
  }
  function draw() {
    const zoom = +menu('zoom').value;
    lanes.style.width = `calc((100% - var(--fx-key)) * ${zoom} + var(--fx-key))`;
    const tick =
      [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].find(
        (n) => duration / n / zoom < 10,
      ) ?? 14400;
    const marks = Array.from(
      { length: Math.ceil(duration / tick) },
      (_, i) => `<i style="left:${pct(tick * i)}">${clock(tick * i, tick < 1)}</i>`,
    ).join('');
    const peaks = audio.peaks;
    const wave = peaks.length
      ? `<svg class="fx-wave" viewBox="0 0 1500 24" preserveAspectRatio="none" aria-hidden="true"><path d="${Array.from(
          { length: 1500 },
          (_, i) => {
            const y = Math.max(
              0.5,
              Math.min(12, Math.round(peaks[Math.floor((i * peaks.length) / 1500)] * 12)),
            );
            return `M${i} ${12 - y}v${2 * y}`;
          },
        ).join('')}"/></svg>`
      : '';
    const cues = draft.cues
      .map((c, i) => {
        const active = c.layers.find((l) => l.enabled);
        const color = active ? visibleColors(c, active)[0] : '#252638';
        return `<b style="left:${pct(c.time)};width:${pct((draft.cues[i + 1]?.time ?? duration) - c.time)};--color:${color}" title="${esc(c.name)}">${i + 1} · ${esc(c.name)}</b>`;
      })
      .join('');
    let html = `<div class="fx-lane fx-axis"><span>${round(draft.bpm)} BPM</span><div id="fx-axis">${wave}${marks}${cues}</div></div>`;
    const order = Object.keys(fxKinds) as EffectKind[];
    for (const kind of order) {
      const tracks: { end: number; items: string[] }[] = [];
      const group = draft.effects
        .map((c, i) => ({ c, i }))
        .filter((o) => o.c.kind === kind)
        .sort((a, b) => a.c.start - b.c.start);
      for (const { c, i } of group) {
        let lane = tracks.find((row) => row.end <= c.start);
        if (!lane) {
          lane = { end: 0, items: [] };
          tracks.push(lane);
        }
        lane.end = c.start + c.duration;
        lane.items.push(
          `<button type="button" data-fx-n="${i}" title="${i + 1} · ${esc(c.name)} · ${clock(c.start, true)} · ${round(c.duration)} s" aria-pressed="${chosen === c.id}" class="${c.enabled ? '' : 'off'}" style="${blockStyle(c)}"><i data-edge="start"></i><span>${i + 1} · ${esc(c.name)}</span><i data-edge="end"></i></button>`,
        );
      }
      for (const row of tracks)
        html += `<div class="fx-lane"><span style="--fx-tint:${colors[kind]}">${fxKinds[kind]}</span><div>${row.items.join('')}</div></div>`;
    }
    if (!draft.effects.length)
      html +=
        '<div class="fx-empty">Use Score FX to follow the song, or insert a single effect with Add FX.</div>';
    lanes.innerHTML = html + '<div class="fx-needle"><i id="fx-head"></i></div>';
    $('head').style.left = pct(at);
  }
  function reveal() {
    const axis = $('axis');
    const x = (axis.clientWidth * at) / duration;
    const w = scroll.clientWidth - axis.offsetLeft;
    if (x < scroll.scrollLeft || x > scroll.scrollLeft + w - 8) scroll.scrollLeft = x - w * 0.28;
  }
  function select(c: EffectClip) {
    chosen = c.id;
    before = false;
    seek(peak(c));
    draw();
    inspect();
    reveal();
    lanes.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function insert(c: EffectClip) {
    const prev = state();
    try {
      validateEffects([...draft.effects, c], duration);
    } catch (e) {
      tell((e as Error).message);
      return;
    }
    draft.effects.push(c);
    chosen = c.id;
    save(prev);
    select(c);
  }
  function remove() {
    const c = clip();
    if (!c) return;
    const prev = state();
    draft.effects.splice(draft.effects.indexOf(c), 1);
    chosen = undefined;
    save(prev);
    draw();
    inspect();
  }
  function inspect() {
    const fields = $('fields'),
      c = clip();
    if (!c) {
      fields.innerHTML = `<h3>Design a moment</h3><p>Choose an effect above to insert it at the playhead. Drag a clip to move it or pull either edge to trim. The ruler scrubs through the show.</p>
   <h3>Score the whole song</h3><p>Choose a style and use Score FX. The arrangement follows musical sections, cue colors and tempo. Undo lets you compare styles.</p>`;
      return;
    }
    const patterns = Object.fromEntries(patternsFor(c.kind).map(p => [p, p[0].toUpperCase() + p.slice(1)]));
    const mountLabels = Object.fromEntries(fxMounts.map(m => [m, {
      row: 'Horizontal row',
      curvedArc: 'Curved arc',
      towerLeft: 'Left tower',
      towerRight: 'Right tower',
      trussDown: 'Overhead truss',
    }[m]]));
    const values = {
      ...laserControls,
      divergence: 0,
      chopRate: 0,
      pitch: 0,
      yaw: 0,
      mount: 'row' as const,
      ...c,
      phrasing: c.phrasing ?? 'flow',
    };
    const number = (key: keyof EffectClip, name: string, min = 0, max = duration, step = 0.01) =>
      `<label>${name}<input type="number" min="${min}" max="${max}" step="${step}" data-f="${key}" value="${round(+(values[key] ?? 0))}"></label>`;
    const slider = (key: keyof EffectClip, name: string, limit = 1) => {
      const val = +(values[key] ?? 0);
      return `<label class="fx-slider"><span>${name}</span><input type="range" data-f="${key}" min="0" max="${limit}" step=".01" value="${val}" style="--pct:${position(val / limit)}"><output>${limit === 1 ? Math.round(val * 100) + '%' : round(val) + '×'}</output></label>`;
    };
    fields.innerHTML = `<div class="fx-title"><b>${draft.effects.indexOf(c) + 1} · ${fxKinds[c.kind]}</b>
  ${button('enabled', c.enabled ? 'Mute clip' : 'Unmute clip', c.enabled ? 'Eye' : 'EyeOff')}${button('copy', 'Duplicate clip', 'Copy')}${button('remove', 'Delete clip', 'Trash2')}</div>
  <div class="fx-name"><input type="text" maxlength="128" aria-label="Clip name" data-f="name" value="${esc(c.name)}"><input type="color" aria-label="Effect color" data-f="color" value="${c.color}"></div>
  <div class="fx-pairs">${number('start', 'Start · s')}${number('duration', 'Length · s', 0.001)}${number('fadeIn', 'Fade in · s')}${number('fadeOut', 'Fade out · s')}</div>
  <h3>Appearance</h3>
  ${projectionFor(draft.projection,c)?`<p>Laser design controls this clip’s shape, motion and projector positions. The row and pattern settings below apply when the design is removed.</p>`:''}
  ${slider('intensity', 'Intensity')}${slider('volume', 'Volume')}${slider('spread', 'Spread')}${slider('speed', 'Speed', 4)}
  <div class="fx-pairs"><label>Shape<select data-f="pattern">${opts(patterns, c.pattern)}</select></label>${number('count', 'Sources', 1, 32, 1)}</div>
  ${c.kind === 'laser' ? `<h3>Laser image</h3>
  ${button('audience', 'Audience review for this draft', 'Eye', 'Audience review')}
  ${slider('opening', 'Opening')}${slider('incline', 'Aim down')}${slider('spectrum', 'Spectrum')}${slider('divergence', 'BeamBrush')}
  <div class="fx-pairs">${number('rays', 'Ray count', 3, 24, 1)}${number('chopRate', 'Chopper · Hz', 0, 24, 0.5)}</div>
  <div class="fx-pairs"><label>Phrasing<select data-f="phrasing">${opts(laserPhrases, c.phrasing ?? 'flow')}</select></label></div>` : ''}
  <h3>Row center</h3>${slider('x', 'Across')}${slider('y', 'From top')}${slider('depth', 'Upstage')}
  <div class="fx-pairs"><label>Mount<select data-f="mount">${opts(mountLabels, c.mount ?? 'row')}</select></label>${number('seed', 'Variation', 0, 65535, 1)}</div>
  <div class="fx-pairs"><label>Effect<select data-f="kind">${opts(fxKinds, c.kind)}</select></label></div>`;
    $('remove').onclick = remove;
    if (c.kind === 'laser')
      $('audience').onclick = () => {
        seek(at);
        openAudience(draft, { clipId: c.id });
      };
    $('copy').onclick = () => {
      const t = c.start + c.duration;
      if (t >= duration) {
        tell('Move or trim the clip to make room for a copy.');
        return;
      }
      insert(
        retimeFx(
          { ...c, id: makeFx(c.kind, t, duration, draft.bpm).id },
          t,
          Math.min(c.duration, duration - t),
        ),
      );
    };
    $('enabled').onclick = () => {
      const prev = state();
      c.enabled = !c.enabled;
      save(prev);
      draw();
      inspect();
    };
    fields.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-f]').forEach((el) => {
      const key = el.dataset.f as keyof EffectClip;
      let saved: string | undefined;
      const update = (commit: boolean) => {
        const prev = (saved ??= state()),
          old = { ...c };
        if (el.type === 'number' || el.type === 'range') {
          if (el.value === '') {
            if (commit) {
              el.value = String(c[key] ?? values[key]);
              saved = undefined;
            }
            return;
          }
          Object.assign(c, { [key]: +el.value });
          if (key === 'duration') retimeFx(c, c.start, c.duration);
        } else Object.assign(c, { [key]: el.value.trim() });
        if (key === 'kind' && !patternsFor(c.kind).includes(c.pattern)) c.pattern = 'fan';
        try {
          validateEffects(draft.effects, duration);
        } catch (e) {
          if (!Object.hasOwn(old, key)) delete c[key];
          Object.assign(c, old);
          if (commit) {
            tell('Check the value. Keep both fades within the clip and the clip inside the show.');
            el.value = String(c[key] ?? values[key]);
            saved = undefined;
          }
          return;
        }
        if (el.type === 'range') {
          const max = +(el as HTMLInputElement).max;
          el.style.setProperty('--pct', position(+el.value / max));
          el.nextElementSibling!.textContent = max === 1 ? Math.round(+el.value * 100) + '%' : el.value + '×';
        }
        before = false;
        if (!playing && !(at >= c.start && at < c.start + c.duration)) seek(peak(c));
        if (commit) {
          save(prev);
          saved = undefined;
          draw();
          if (key === 'duration' || key === 'kind') inspect();
          if (key === 'start') {
            seek(peak(c));
            reveal();
          }
        }
      };
      if (el.type === 'range' || el.type === 'color') el.oninput = () => update(false);
      el.onchange = () => update(true);
    });
  }

  const snap = (t: number) => {
    const mode = menu('snap').value;
    if (mode === 'free') return round(t);
    if (mode === 'cue')
      return draft.cues.reduce(
        (best, c) => (Math.abs(t - c.time) < Math.abs(t - best) ? c.time : best),
        duration,
      );
    const step = beat * (mode === 'bar' ? 4 : 1),
      offset = map?.offset ?? 0;
    return t <= step * 0.5 ? 0 : Math.round((t - offset) / step) * step + offset;
  };
  lanes.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('.fx-lane > span')) return;
    const axis = $('axis').getBoundingClientRect();
    if (e.clientX < axis.left) return;
    e.preventDefault();
    const hit = target.closest<HTMLButtonElement>('[data-fx-n]')?.dataset.fxN;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('#fx-fields [data-f]')) focused.blur();
    const b =
      hit === undefined ? undefined : lanes.querySelector<HTMLButtonElement>('[data-fx-n="' + hit + '"]');
    const c = b ? draft.effects[+b.dataset.fxN!] : undefined;
    const edge = target.dataset.edge;
    if (c) {
      chosen = c.id;
      before = false;
      seek(peak(c));
      inspect();
      lanes.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
      b!.setAttribute('aria-pressed', 'true');
    } else seek(((e.clientX - axis.left) * duration) / axis.width);
    const prev = state(),
      start = c?.start ?? 0,
      len = c?.duration ?? 0,
      end = start + len;
    const original = c ? { ...c } : undefined;
    lanes.setPointerCapture(e.pointerId);
    let moved = false;
    lanes.onpointermove = (m) => {
      if (!c) {
        seek(((m.clientX - axis.left) * duration) / axis.width);
        return;
      }
      if (!moved && Math.abs(m.clientX - e.clientX) < 3) return;
      moved = true;
      const delta = ((m.clientX - e.clientX) * duration) / axis.width;
      const grid = m.shiftKey ? round : snap;
      const min = Math.min(0.04, len);
      let left = start,
        right = end;
      if (edge === 'start') left = clamp(grid(start + delta), 0, end - min);
      else if (edge === 'end') right = clamp(grid(end + delta), start + min, duration);
      else {
        left = clamp(grid(start + delta), 0, duration - len);
        right = left + len;
      }
      retimeFx(Object.assign(c, original), left, right - left);
      b!.style.cssText = blockStyle(c);
      at = peak(c);
      for (const k of ['start', 'duration', 'fadeIn', 'fadeOut'] as const) {
        $('fields').querySelector<HTMLInputElement>('[data-f="' + k + '"]')!.value = String(round(c[k]));
      }
    };
    lanes.onlostpointercapture = () => {
      lanes.onpointermove = lanes.onlostpointercapture = null;
      if (c) {
        save(prev);
        draw();
        inspect();
      }
    };
  };
  lanes.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-fx-n]');
    if (e.detail === 0 && b) select(draft.effects[+b.dataset.fxN!]);
  };
  menu('zoom').onchange = () => {
    draw();
    reveal();
  };
  $('undo').onclick = () => travel(past, future);
  $('redo').onclick = () => travel(future, past);
  $('before').onclick = () => {
    before = !before;
    buttons();
  };
  $('play').onclick = toggle;
  $('back').onclick = () => seek(0);
  $('follow').onclick = () => {
    synced = true;
    playing = audio.playing;
    buttons();
  };
  $('add').onclick = () =>
    insert(makeFx(menu('kind').value as EffectKind, Math.min(at, duration - 0.05), duration, draft.bpm));
  $('score').onclick = () => {
    const prev = state();
    try {
      const style = menu('style').value as FxStyle;
      draft.effects = scoreFx(base, style, map);
      const first =
        draft.effects.find((c) => ['jet', 'flame', 'confetti'].includes(c.kind)) ?? draft.effects[0];
      chosen = first?.id;
      save(prev);
      if (first) select(first);
      else {
        draw();
        inspect();
      }
      tell(
        `${draft.effects.length} clips · ${fxStyles[style]} · ${map ? 'Analyzed sections' : 'Cue structure'}`,
      );
    } catch (e) {
      tell((e as Error).message);
    }
  };
  const editor = $<HTMLTextAreaElement>('steps');
  const note = (s: string) => ($('note').textContent = s);
  const pos = () => ({ cue: cueAt(base.cues, at), layer: 0, fixture: -1 });
  const selectedNumber = () => draft.effects.findIndex((x) => x.id === chosen) + 1;
  const steps = (text: string) => {
    const lines = planSteps(text);
    if (lines.some((l) => !/^fx\s/i.test(l)))
      throw Error('Use only FX steps here. Open Show assistant for rig or lighting changes.');
    return lines.join('\n');
  };
  let request: AbortController | undefined;
  if (local) {
    const brief = $<HTMLTextAreaElement>('brief');
    $('ask').onclick = async () => {
      if (request) {
        request.abort();
        return;
      }
      const task = (request = new AbortController());
      $('ask').textContent = 'Stop drafting';
      const number = selectedNumber();
      const snapshot = state();
      const text = brief.value.replace(
        /\b(?:the )?(?:selected|this) (?:clip|effect|fx)\b/gi,
        number ? 'FX ' + number : 'selected effect',
      );
      try {
        note('Drafting with AI…');
        const lines = await suggestPlan(text, draft, pos(), '', task.signal);
        if (task.signal.aborted) return;
        if (snapshot !== state()) throw Error('The timeline changed during drafting. Request a new draft.');
        editor.value = steps(lines);
        editor.rows = clamp(lines.split('\n').length, 3, 8);
        note('Review the steps, then preview them. Nothing has changed yet.');
      } catch (e) {
        note(task.signal.aborted ? 'Draft canceled.' : (e as Error).message);
      } finally {
        if (!task.signal.aborted || editor.isConnected) $('ask').textContent = 'Draft with AI';
        request = undefined;
      }
    };
  }
  $('fill').onclick = () => {
    const n = selectedNumber();
    editor.value = n ? 'fx ' + n + ' intensity 75%\nfx ' + n + ' color teal' : 'fx add laser current 1';
    editor.focus();
  };
  $('draft').onclick = () => {
    try {
      const plan = buildPlan(draft, pos(), steps(editor.value), map);
      const prev = state();
      const clips = plan.show.effects ?? [];
      const moment = plan.steps.at(-1)?.previewTime;
      const originals = new Map(draft.effects.map((c) => [c.id, c]));
      const changed = new Set(
        clips.filter((c) => JSON.stringify(c) !== JSON.stringify(originals.get(c.id))).map((c) => c.id),
      );
      draft.effects = clips;
      const target =
        (moment !== undefined
          ? clips.findLast((c) => changed.has(c.id) && c.start <= moment && c.start + c.duration > moment)
          : undefined) ??
        clips.find((c) => changed.has(c.id)) ??
        clip();
      chosen = target?.id;
      save(prev);
      if (target) select(target);
      else {
        draw();
        inspect();
      }
      note(`${plan.steps.length} steps in the draft. Undo to revert or Apply to save.`);
    } catch (e) {
      note((e as Error).message);
    }
  };
  $('cancel').onclick = () => dialog.close();
  $('apply').onclick = () => {
    try {
      validateEffects(draft.effects, duration);
      apply(draft);
      applied = true;
      dialog.close();
    } catch (e) {
      tell((e as Error).message);
    }
  };
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).matches('input,select,textarea')) return;
    if (e.key === ' ') {
      e.preventDefault();
      toggle();
    }
    if (e.key === 'Delete') remove();
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) travel(future, past);
        else travel(past, future);
      }
      if (e.key.toLowerCase() === 'y') {
        e.preventDefault();
        travel(future, past);
      }
    }
  };
  dialog.addEventListener('keydown', keys);
  dialog.addEventListener(
    'close',
    () => {
      request?.abort();
      dialog.removeEventListener('keydown', keys);
      clearTimeout(timer);
      document.body.classList.remove('fx-open');
      dialog.classList.remove('fx-editor');
      if (audio.seekable) {
        if (!wasPlaying && audio.playing) audio.pause();
        audio.seek(applied ? (at * audio.duration) / duration : startAudio);
        if (wasPlaying && !audio.playing) void audio.play();
      }
      close();
    },
    { once: true },
  );
  if (frozen) $('follow').hidden = true;
  dialog.showModal();
  if (initialClip !== undefined && draft.effects[initialClip]) {
    const target = draft.effects[initialClip];
    chosen = target.id;
    seek(initialTime !== undefined && initialTime >= target.start && initialTime < target.start + target.duration
      ? initialTime : peak(target));
  }
  draw();
  inspect();
  buttons();
  if (frozen)
    tell(
      'Editing a live snapshot through ' +
        clock(duration, true) +
        '. Apply keeps only this recorded interval.',
    );
  let last = -1000;
  return (now: number, relative: number) => {
    if (synced) {
      at = clamp(relative * duration, 0, duration - 1e-6);
      if (audio.playing !== playing) {
        playing = audio.playing;
        buttons();
      }
    } else if (playing && stamp) {
      at += (now - stamp) / 1000;
      if (at >= duration) at = 0;
    }
    stamp = now;
    const show = before ? base : draft;
    const index = cueAt(show.cues, at);
    if (now - last >= 32) {
      last = now;
      guide();
      $('time').textContent = clock(at, true);
      $('head').style.left = pct(at);
      $('cue').textContent = index + 1 + ' · ' + show.cues[index].name;
      const override = show.cues[index].projection;
      const active = (show.effects ?? []).filter((c) => fxLevel(c, at) > 0);
      const dark = override?.enabled === false && active.some(c => c.kind === 'laser');
      const live = dark ? active.filter(c => c.kind !== 'laser') : active;
      const design = resolveCueProjection(show.projection,override);
      const requested = live.reduce((n,c) => n + (c.kind === 'laser' ? projectionFor(design,c)?.projectors.length ?? c.count : 0), 0);
      const limited = requested > laserPreviewLimit;
      const summary = dark ? 'Lasers held dark by cue' : limited
        ? `WebGL limit · ${laserPreviewLimit} of ${requested} virtual sources`
        : requested ? `${requested} laser source${requested === 1 ? '' : 's'}` : '';
      const title = (before ? 'Original  /  ' : '') + [summary, ...live.map(c=>c.name)].filter(Boolean).join('  ·  ');
      $('live').classList.toggle('fx-limited', limited);
      if ($('live').textContent !== title) $('live').textContent = title;
      if (playing && +menu('zoom').value > 1) reveal();
    }
    return { show, at, index, fixture: -1, camera: menu('camera').value, running: playing };
  };
}
