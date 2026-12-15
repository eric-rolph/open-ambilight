import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { ArcStyle } from './arcDesign';
import { arcPalettes } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import type { LightScope } from './lightDirection';
import type { Show } from './model';
import { pixelSteps, pixelSurfaces, readPixels, scoredPixels } from './pixelCommands';
import { directPixels, initialPixels, pixelFields, type PixelField } from './pixelDirection';
import { paintPixels, patterns, pixelBrush, pixelLabels, pixelRanges, type PixelLook, type PixelPattern, type PixelTarget } from './pixelLook';
import { dialog, icon, opts } from './ui';

type Edit = ReturnType<typeof pixelSteps>;
type Host = {
  state: () => { show: Show; scope: LightScope; steps: string; pending: boolean; busy: boolean; refine: boolean };
  meters: () => ArcEvidence[];
  begin: (task: AbortController) => void;
  commit: (edit: Edit, scope: LightScope, summary: string) => void;
};
const ranges = Object.keys(pixelRanges) as (keyof typeof pixelRanges)[];
const palettes = { ...arcPalettes, source: 'Follow lights' };
const selectors = Object.keys(patterns) as PixelPattern[];
const w = 120, h = 48;
const sample = {
  xy: Float32Array.from({ length: w * h * 2 }, (_, j) => j % 2 ?
    Math.floor(j / (2*w)) / (h-1) - .5 : 2 * (Math.floor(j/2) % w) / (w-1) - 1),
  footprint: 1 / h,
};
const command = (id: string, label: string) => `<button type="button" id="sa-px-${id}">${label}</button>`;
export function pixelControls(launcher: boolean) {
  return `<div id="sa-px-desk" hidden>
    <label id="sa-px-link-label"><input type="checkbox" id="sa-px-link"> Add matching pixels to lighting drafts</label>
    <details id="sa-px">
      <summary>${icon('Grid3x3',15)}<span>Pixel design</span><small id="sa-px-summary"></small></summary>
      <div id="sa-px-target"></div>
      <div class="sa-px-grid">
        <label>Surface<select id="sa-px-surface"></select></label>
        <label>Colors<select id="sa-px-color">${opts(palettes,'source')}</select></label>
      </div>
      <div id="sa-px-patterns">${selectors.map(key =>
        `<button type="button" data-pixel-pattern="${key}"><canvas width="${w}" height="${h}" aria-hidden="true"></canvas>${patterns[key]}</button>`
      ).join('')}</div>
      <div class="sa-px-grid">${ranges.map(k => {
        const [min,max] = pixelRanges[k];
        return `<label>${pixelLabels[k]}<output for="sa-px-${k}"></output>
          <input type="range" id="sa-px-${k}" min="${min}" max="${max}" step="1" aria-label="Pixel ${pixelLabels[k]}"></label>`;
      }).join('')}</div>
      <div class="sa-actions">${command('score','Match music')}${command('reverse','Reverse')}${command('reset','Use layers')}</div>
      <div id="sa-px-message" role="status"></div>
      ${launcher ? `<div id="sa-px-ai-controls">
        <label for="sa-px-brief">Direct the pixels</label>
        <textarea id="sa-px-brief" rows="2" maxlength="1600" placeholder="Slow spirals, then open into chevrons on the release"></textarea>
        <fieldset><legend>Allow AI to change</legend>${pixelFields.map(field =>
          `<label><input type="checkbox" value="${field}" ${field === 'palette' ? '' : 'checked'}>${pixelLabels[field]}</label>`
        ).join('')}</fieldset>
        <button type="button" class="box" id="sa-px-ai">${icon('Sparkles')} Draft pixels with AI</button>
      </div>` : ''}
      <p>Changes preview on release. One surface per cue. Patterns replace its RGB layers before fades and master levels. Use layers restores the original pixels.</p>
    </details>
  </div>`;
}

export function setupPixels(launcher: boolean, host: Host) {
  const el = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#sa-px-' + key)!;
  const box = dialog.querySelector<HTMLDetailsElement>('#sa-px')!;
  const surface = el<HTMLSelectElement>('surface'), color = el<HTMLSelectElement>('color');
  const link = el<HTMLInputElement>('link'), brief = el<HTMLTextAreaElement>('brief');
  const cards = Array.from(box.querySelectorAll<HTMLButtonElement>('[data-pixel-pattern]'));
  const slider = (k: string) => el<HTMLInputElement>(k);
  const target = () => surface.value as PixelTarget;
  let task: AbortController | undefined;
  let chosen: PixelTarget | undefined;
  const stop = () => task?.abort();

  function status(message = '', failed = false) {
    el('message').textContent = message;
    el('message').classList.toggle('sa-failed', failed);
  }
  function thumbnails(p: PixelLook) {
    if (!box.open) return;
    const { show, scope } = host.state();
    const cue = show.cues[scope.ids.find(i => !show.cues[i]?.arc?.locked) ?? scope.ids[0]];
    if (!cue) return;
    const bytes = new Uint8Array(w*h*3);
    cards.forEach((button, i) => {
      const ctx = button.querySelector('canvas')!.getContext('2d');
      if (!ctx) return;
      const look = { ...p, level: 100, pattern: selectors[i] };
      const brush = pixelBrush(cue, look, 1.5, EMPTY_AUDIO_ANALYSIS);
      paintPixels(bytes, sample, brush);
      const image = ctx.createImageData(w,h);
      for (let n=0, j=0; n<bytes.length; n+=3, j+=4) {
        image.data[j]=bytes[n];
        image.data[j+1]=bytes[n+1];
        image.data[j+2]=bytes[n+2];
        image.data[j+3]=255;
      }
      ctx.putImageData(image,0,0);
    });
  }
  const meter = (k: typeof ranges[number]) => {
    const input = slider(k);
    input.style.setProperty('--pct', ((+input.value - +input.min) * 100 / (+input.max - +input.min)) + '%');
    input.parentElement!.querySelector('output')!.value = input.value + (k === 'detail' ? '' : '%');
  };
  function refresh(clearMessage = true) {
    const { show, scope } = host.state();
    const counts = pixelSurfaces(show);
    const kinds = (['matrix', 'strip'] as const).filter(k => counts[k]);
    el('desk').hidden = !kinds.length;
    if (!kinds.length || !scope?.ids.length) { link.checked = false; return; }
    const active = scope.ids.filter(i => show.cues[i] && !show.cues[i].arc?.locked);
    const first = active[0] ?? scope.ids[0];
    const cue = show.cues[first];
    if (!cue) return;
    const requested = chosen ?? cue.pixels?.target;
    const kind = requested && counts[requested] ? requested : kinds[0];
    const p = initialPixels(show, first, kind);
    const linked = cue.pixels?.target === kind;
    surface.replaceChildren(...kinds.map(k => new Option(k === 'matrix' ? 'Matrix wall' : 'LED strips', k)));
    surface.value = kind;
    el('summary').textContent = (linked ? patterns[p.pattern] : kind === 'strip' ? 'Strips' : 'Wall') +
      ' · ' + counts[kind].toLocaleString() + ' LEDs';
    el('target').textContent = scope.label + (scope.ids.length > 1 ?
      ' · ' + active.length + ' editable · showing cue ' + (first + 1) : active.length ? '' : ' · locked');
    color.value = p.palette;
    for (const k of ranges) { slider(k).value = String(p[k]); meter(k); }
    cards.forEach((button,i) => button.setAttribute('aria-pressed', String(linked && selectors[i] === p.pattern)));
    el<HTMLButtonElement>('reset').disabled = !active.some(i => show.cues[i].pixels);
    el<HTMLButtonElement>('reverse').disabled = !active.some(i => initialPixels(show,i,kind).speed);
    thumbnails(p);
    if (clearMessage && !task) status();
  }

  function preview(change: (p: PixelLook, i: number) => PixelLook | undefined, scope?: LightScope, ai = false) {
    const state = host.state();
    if (state.pending || state.busy) throw Error('Finish or preview your other edit first.');
    const selection = scope ?? state.scope;
    const edit = pixelSteps(state.show, selection.ids, i => change(initialPixels(state.show,i,target()),i),
      state.steps, state.refine);
    const summary = (ai ? 'AI · ' : '') + 'Pixels · ' + edit.changed + (edit.changed === 1 ? ' cue' : ' cues') +
      (edit.locked ? ' · ' + edit.locked + ' locked and skipped' : '');
    chosen = undefined;
    host.commit(edit, selection, summary);
    if (!box.open) box.open = true;
    status(summary);
  }
  function manual(change: Parameters<typeof preview>[0]) {
    stop();
    try { preview(change); }
    catch (e) { refresh(); status(e instanceof Error ? e.message : 'Check the pixel settings.', true); }
  }
  async function ask(prompt: string, selection?: LightScope) {
    if (task) return stop();
    const { show, scope, pending, busy } = host.state();
    if (!launcher || pending || busy) return status('Finish or preview your other edit first.', true);
    if (!prompt) { brief.focus(); return status('Describe a pixel change first.', true); }
    const aim = selection ?? scope;
    const fields = Array.from(el('ai-controls').querySelectorAll<HTMLInputElement>('input:checked'), node => node.value as PixelField);
    const request = task = new AbortController();
    host.begin(request);
    const button = el('ai');
    let finished = false;
    button.textContent = 'Stop drafting';
    request.signal.addEventListener('abort', () => {
      task = undefined;
      button.innerHTML = icon('Sparkles') + ' Draft pixels with AI';
      if (!finished) status('Cancelled. Your draft is unchanged.');
    }, {once:true});
    try {
      const style = dialog.querySelector<HTMLSelectElement>('#sa-light-style')!.value as ArcStyle;
      const edits = await directPixels(show, host.meters(), aim.ids, target(), style, prompt, fields, request.signal, status);
      if (request.signal.aborted || !dialog.open || !box.isConnected) return;
      finished = true;
      request.abort();
      preview((_,i) => edits.get(i), aim, true);
    } catch (e) {
      if (request.signal.aborted && !finished) return;
      finished = true;
      if (!request.signal.aborted) request.abort();
      if (e instanceof DOMException && e.name === 'AbortError') return;
      status((e instanceof Error ? e.message : 'Check your model.') + ' Previous draft kept.',true);
    }
  }

  box.ontoggle = () => {
    if (box.open) {
      refresh(false);
      box.scrollIntoView({block:'start'});
    } else stop();
  };
  surface.onchange = () => { stop(); chosen = target(); refresh(); };
  cards.forEach((button,i) => button.onclick = () => manual(p => ({...p, pattern: selectors[i]})));
  color.onchange = () => manual(p => ({...p, palette: color.value as PixelLook['palette']}));
  for (const k of ranges) {
    slider(k).oninput = () => {
      stop();
      meter(k);
      const {show, scope} = host.state();
      thumbnails({...initialPixels(show,scope.ids[0],target()), [k]: +slider(k).value});
    };
    slider(k).onchange = () => manual(p => ({...p, [k]: +slider(k).value}));
  }
  el('score').onclick = () => {
    const { cues } = host.state().show;
    manual((p,i) => scoredPixels(cues[i],p.target,cues[i+1]));
  };
  el('reverse').onclick = () => manual(p => ({...p,speed:-p.speed}));
  el('reset').onclick = () => manual(() => undefined);
  if (launcher) {
    el('ai').onclick = () => void ask(brief.value.trim());
    brief.oninput = stop;
    brief.onkeydown = e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void ask(brief.value.trim()); }
    };
    el('ai-controls').onchange = stop;
  }
  return {
    refresh,
    link: () => link.checked && !el('desk').hidden ? target() : undefined,
    direct(words: string, scope: LightScope, ai: boolean) {
      const match = /^(?:the )?(pixels?|wall|video wall|led wall|strips?)\s+(.+)$/i.exec(words);
      if (!match) return false;
      if (el('desk').hidden) throw Error('Add a matrix or LED strip to this rig first.');
      if (!/^pixel/i.test(match[1])) {
        const kind = /^strip/i.test(match[1]) ? 'strip' : 'matrix';
        if (!pixelSurfaces(host.state().show)[kind]) throw Error('This rig has no enabled ' + kind + ' surface.');
        chosen = kind;
        surface.value = kind;
      }
      box.open = true;
      if (ai) { brief.value = match[2]; void ask(match[2],scope); }
      else preview(p => /^clear$/i.test(match[2]) ? undefined : readPixels(match[2],p),scope);
      return true;
    },
  };
}
