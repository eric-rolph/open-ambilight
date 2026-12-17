import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { arcPalettes } from './arcLook';
import { pixelBacking } from './artistPixels';
import { applyDesigns, designSteps, type Design } from './designCommands';
import { inventory } from './equipment';
import { openFrameReview } from './frameReview';
import type { Show } from './model';
import type { TraceMusic } from './outputPanel';
import {
  patterns,
  pixelBrush,
  pixelColors,
  pixelDefaults,
  pixelKind,
  pixelLooks,
  pixelOn,
  type PixelPattern,
  type PixelKind,
} from './pixelLook';
import { drawPattern } from './pixelPanel';
import { inserts } from './productionDirection';
import { opticalInventory } from './productionOptics';
import { availableSurfaces } from './productionScore';
import { clock, esc, icon, opts } from './ui';
import './designDesk.css';

type Context = {
  source: Show;
  base: Show;
  current: Show;
  cue: number;
  music: TraceMusic;
  edit?: { artist: boolean; requests: Map<number, Design> };
  prepare(lines: string[]): { show: Show; stage(cue: number): void };
};
const paletteNames: Record<string, string> = { ...arcPalettes };
delete paletteNames.source;

export function openDesignDesk(ctx: Context) {
  const { base, current, edit } = ctx;
  const surfaces = availableSurfaces(inventory(base.fixtures));
  const rig = opticalInventory(base);
  const view = document.createElement('dialog');
  view.id = 'design-desk';
  view.setAttribute('aria-labelledby', 'dd-title');
  const choices = edit ? [...edit.requests.keys()] : base.cues.map((_, i) => i);
  const opticChoices = Object.entries(inserts)
    .map(([key, name]) => {
      if (key === 'inherit') return '<option value="">Keep tracking</option>';
      const count = rig[key as NonNullable<Design['optic']>];
      return (
        '<option value="' + key + '" ' + (!count ? 'disabled' : '') + '>' + name + ' · ' + count + '</option>'
      );
    })
    .join('');
  view.innerHTML = `
    <header><div><small>${edit?.artist ? 'Artist direction' : edit ? 'Edit step' : 'Show assistant'}</small>
      <h2 id="dd-title">Pixels &amp; optics</h2></div>
      <button id="dd-close" aria-label="Close pixels and optics">${icon('X', 18)}</button></header>
    <div class="dd-body">
      <label class="dd-cue">Cue<select id="dd-cue">${choices.map((i) => `<option value="${i}">${i + 1} · ${esc(base.cues[i].name)} · ${clock(base.cues[i].time)}${base.cues[i].arc?.locked ? ' · Locked' : ''}</option>`).join('')}</select></label>
      <section>
        <div class="dd-row"><h3>${icon('Grid3x3', 15)} Pixel surface</h3>
          <select id="dd-surface" aria-label="Pixel surface">${surfaces.map((s) => '<option value="' + s + '">' + (s === 'matrix' ? 'Matrix' : 'Strip') + '</option>').join('')}<option value="">Keep pixels</option></select></div>
        <div id="dd-pixels">
          <div class="dd-row"><span>Pattern</span><button id="dd-reset">Keep pattern</button></div>
          <div class="dd-patterns" role="group" aria-label="Pixel pattern">${Object.entries(patterns)
            .map(
              ([k, v]) =>
                `<button data-pattern="${k}" aria-pressed="false"><canvas width="120" height="48" aria-hidden="true"></canvas>${v}</button>`,
            )
            .join('')}</div>
          <div class="dd-fields">
          <label>Backing color<div class="dd-palette"><i id="dd-swatches"></i>
            <select id="dd-backing">${opts({ '': 'Keep color', follow: 'Follow lights', contrast: 'Contrast', ...paletteNames }, '')}</select></div></label>
          <div class="dd-fader"><span class="dd-row"><label for="dd-level">Pixel level</label><button id="dd-keep-level" type="button">Keep level</button></span>
            <div class="dd-meter"><input id="dd-level" type="range" min="1" max="100" aria-label="Pixel level"><output id="dd-value" for="dd-level"></output></div></div>
          </div>
          <label id="dd-allow"><input type="checkbox" id="dd-replace"> Allow changes to this programmed surface. Keep individual bank overrides.</label>
        </div>
        <p id="dd-routing"></p>
      </section>
      <section>
        <div class="dd-row"><h3>${icon('Aperture', 16)} Optical insert</h3>
          <select id="dd-optic" aria-label="Optical insert">${opticChoices}</select></div>
        <p id="dd-coverage"></p>
      </section>
      <p id="dd-status" role="status"></p>
    </div>
    <footer><button class="box" id="dd-compare">${icon('Columns2', 15)} Compare stage</button>
      <button class="primary" id="dd-stage">${icon('Eye', 15)} ${edit ? 'Update preview' : 'Add to preview'}</button></footer>`;
  document.body.append(view);
  view.onclose = () => view.remove();
  view.onkeydown = (event) => event.stopPropagation();
  const get = <T extends HTMLElement = HTMLElement>(key: string) => view.querySelector<T>('#dd-' + key)!;
  const select = (key: string) => get<HTMLSelectElement>(key);
  const btn = (key: string) => get<HTMLButtonElement>(key);
  const cue = select('cue'),
    surface = select('surface'),
    optic = select('optic'),
    backing = select('backing');
  const replace = get<HTMLInputElement>('replace'),
    level = get<HTMLInputElement>('level');
  const patternsList = view.querySelectorAll<HTMLButtonElement>('[data-pattern]');
  const requests = new Map(edit?.requests);
  let i = choices.includes(ctx.cue) ? ctx.cue : choices[0];
  let d: Design;
  let pending: ReturnType<Context['prepare']> | undefined;
  const error = (e: unknown) => {
    get('status').textContent = e instanceof Error ? e.message : String(e);
    get('status').classList.add('dd-error');
    pending = undefined;
    btn('compare').disabled = btn('stage').disabled = true;
  };
  function redraw() {
    const c = base.cues[i],
      s = surface.value as PixelKind | '';
    const look = s ? pixelOn(c, s) : undefined;
    const old = look ?? pixelDefaults;
    const paint = {
      ...old,
      palette: d.backing ? pixelBacking(d.backing, c.arc?.palette ?? 'source') : old.palette,
      level: d.pixelLevel ?? old.level,
    };
    const locked = !!c.arc?.locked || c.arc?.level === 0;
    view
      .querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>(
        'section input,section select,section button',
      )
      .forEach((el) => (el.disabled = locked));
    get('pixels').hidden = !s;
    get('routing').textContent = s
      ? (look
          ? 'Original · ' + patterns[look.pattern] + ' at ' + look.level + '%'
          : 'New surface · ' + patterns[d.pattern ?? old.pattern] + ' at ' + paint.level + '%') +
        (s === 'matrix' ? ' · Compare in Patch view to see pixels beneath video.' : '')
      : surfaces.length
        ? 'Pixel programming stays unchanged.'
        : 'This setup has no routed matrix or strip.';
    get('allow').hidden = !s || !pixelLooks(c).some((p) => pixelKind(p.target) === s);
    replace.checked = !!d.replace;
    backing.value = d.backing === 'source' ? 'follow' : (d.backing ?? '');
    optic.value = d.optic ?? '';
    optic.disabled = locked || !rig.clear;
    level.value = String(paint.level);
    level.style.setProperty('--amount', paint.level + '%');
    get('value').textContent = paint.level + '%';
    btn('keep-level').disabled = locked || d.pixelLevel === undefined;
    btn('reset').disabled = locked || !d.pattern;
    if (s) {
      get('swatches').style.background = 'linear-gradient(90deg,' + pixelColors(c, paint).join(',') + ')';
      for (const button of patternsList) {
        const pattern = button.dataset.pattern as PixelPattern;
        button.setAttribute('aria-pressed', String(d.pattern === pattern));
        drawPattern(
          button.querySelector('canvas')!,
          pixelBrush(c, { ...paint, pattern, level: 100 }, 1.5, EMPTY_AUDIO_ANALYSIS),
        );
      }
    }
    get('coverage').textContent = rig.clear
      ? 'Counts show compatible fixtures before reservations.'
      : 'No compatible optical wheels on this rig.';
    get('status').classList.remove('dd-error');
    const hasPixels = !!(d.pattern || d.backing || d.pixelLevel);
    d = {
      ...d,
      surface: hasPixels && s ? s : undefined,
      replace: (replace.checked && !get('allow').hidden) || undefined,
    };
    if (locked)
      return error(
        c.arc?.locked
          ? 'Cue locked. Choose another cue or unlock it in the draft first.'
          : 'Blackout protected. Choose another cue.',
      );
    cue.disabled = false;
    if (!d.surface && !d.optic) {
      // Never silently resurrect the old choice when moving between cues.
      if (edit && choices.length > 1) {
        cue.disabled = true;
        return error('Choose a design for this cue before moving to another. Close to discard changes.');
      }
      btn('compare').disabled = btn('stage').disabled = true;
      pending = undefined;
      get('status').textContent = 'Choose a pattern, color, level or optical insert to preview.';
      return;
    }
    const command = d.surface ? d : { optic: d.optic };
    requests.set(i, Object.fromEntries(Object.entries(command).filter(([, value]) => value !== undefined)));
    try {
      const commands = designSteps(requests, edit?.artist ?? false);
      const r = applyDesigns(base, requests, edit?.artist ?? false).reviews.find((r) => r.cue === i + 1);
      if (r) get('coverage').textContent = r.detail + (r.restore ? ' · Restore at cue ' + r.restore : '');
      pending = ctx.prepare(commands);
      get('status').textContent =
        (edit?.artist ? 'Artist preference retained. ' : '') +
        (requests.size > 1 ? requests.size + ' cues in this step. ' : '') +
        'Review the draft before applying it to your show.';
      btn('compare').disabled = btn('stage').disabled = false;
    } catch (e) {
      error(e);
    }
  }
  function load(index: number) {
    i = index;
    cue.value = String(i);
    d = { ...requests.get(i) };
    surface.value = d.surface ?? (d.optic ? '' : (surfaces[0] ?? ''));
    redraw();
  }
  cue.onchange = () => {
    if (!edit) requests.clear();
    load(+cue.value);
  };
  surface.onchange = () => {
    d = { optic: d.optic };
    redraw();
  };
  backing.onchange = () => {
    d.backing = (backing.value as Design['backing']) || undefined;
    redraw();
  };
  optic.onchange = () => {
    d.optic = (optic.value as Design['optic']) || undefined;
    redraw();
  };
  replace.onchange = () => {
    d.replace = replace.checked;
    redraw();
  };
  patternsList.forEach(
    (b) =>
      (b.onclick = () => {
        d.pattern = b.dataset.pattern as PixelPattern;
        redraw();
      }),
  );
  btn('reset').onclick = () => {
    delete d.pattern;
    redraw();
  };
  btn('keep-level').onclick = () => {
    delete d.pixelLevel;
    redraw();
  };
  level.oninput = () => {
    d.pixelLevel = +level.value;
    level.style.setProperty('--amount', level.value + '%');
    get('value').textContent = level.value + '%';
    btn('compare').disabled = btn('stage').disabled = true;
    pending = undefined;
  };
  level.onchange = redraw;
  btn('close').onclick = () => view.close();
  btn('stage').onclick = () => {
    if (!pending) return;
    try {
      pending.stage(i);
      view.close();
    } catch (e) {
      error(e);
    }
  };
  btn('compare').onclick = () => {
    if (!pending) return;
    const c = pending.show.cues[i],
      end = pending.show.cues[i + 1]?.time ?? pending.show.duration;
    openFrameReview({
      original: current,
      draft: pending.show,
      source: ctx.source,
      at: c.time + Math.min((end - c.time) * 0.65, Math.max(c.fade + 0.25, 0.75)),
      initialWall: d.surface === 'matrix' ? 'patch' : 'show',
      music: ctx.music,
      name: 'Pixels & optics',
      camera: 'front',
      versions: [],
      seekLabel: 'Back to pixels & optics',
      seek() {},
    });
  };
  load(i);
  view.showModal();
}
