import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { ArcStyle } from './arcDesign';
import { arcPalettes } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import type { LightScope } from './lightDirection';
import type { Show } from './model';
import { ensembleTracks, linkPixels, pixelSteps, pixelSurfaces, readPixels, scoredPixels } from './pixelCommands';
import { directPixels, exactPixels, initialPixels, pixelFields, type PixelField } from './pixelDirection';
import { paintPixels, patterns, physicalBank, pixelInput, pixelBrush, pixelKind, pixelLabels, pixelOn, pixelRanges,
  pixelTargets, pixelTitle, type PixelLook, type PixelPattern, type PixelTarget } from './pixelLook';
import { dialog, icon, opts } from './ui';

type Edit = ReturnType<typeof pixelSteps>;
type Host = {
  state: () => { show: Show; scope: LightScope; steps: string; pending: boolean; busy: boolean; refine: boolean };
  meters: () => ArcEvidence[];
  begin: (task: AbortController) => void;
  aim: (scope: LightScope) => void;
  timeline: () => void;
  playhead: () => string | undefined;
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
export const drawPattern = (canvas: HTMLCanvasElement, brush: ReturnType<typeof pixelBrush>) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const bytes = new Uint8Array(w*h*3);
    paintPixels(bytes, sample, brush);
    const image = ctx.createImageData(w,h);
    for (let n=0, j=0; n<bytes.length; n+=3, j+=4) {
      image.data[j]=bytes[n];
      image.data[j+1]=bytes[n+1];
      image.data[j+2]=bytes[n+2];
      image.data[j+3]=255;
    }
    ctx.putImageData(image,0,0);
  };

const command = (id: string, label: string) => `<button type="button" id="sa-px-${id}">${label}</button>`;
export function pixelControls(launcher: boolean) {
  return `<div id="sa-px-desk" hidden>
    <label id="sa-px-link-label"><input type="checkbox" id="sa-px-link"> Add matching pixels to lighting drafts</label>
    <details id="sa-px">
      <summary>${icon('Grid3x3',15)}<span>Pixel design</span><small id="sa-px-summary"></small></summary>
      <div id="sa-px-target"></div>
      <label id="sa-px-roll"><input type="checkbox" id="sa-px-lanes" checked> Track timeline <small>Shift-click to select a range</small></label>
      <div id="sa-px-tracks" role="group" aria-label="Pixel tracks"></div>
      <button type="button" id="sa-px-ensemble" title="Score empty surfaces from this cue’s lead, keeping programmed looks"></button>
      <div class="sa-px-grid">
        <label>Surface<select id="sa-px-surface"></select></label>
        <label>Colors<select id="sa-px-color">${opts(palettes,'source')}</select></label>
      </div>
      <div id="sa-px-hint"></div>
      <div id="sa-px-patterns">${selectors.map(key =>
        `<button type="button" data-pixel-pattern="${key}"><canvas width="${w}" height="${h}" aria-hidden="true"></canvas>${patterns[key]}</button>`
      ).join('')}</div>
      <div class="sa-px-grid">${ranges.map(k => {
        const [min,max] = pixelRanges[k];
        return `<label>${pixelLabels[k]}<output for="sa-px-${k}"></output>
          <input type="range" id="sa-px-${k}" min="${min}" max="${max}" step="1" aria-label="Pixel ${pixelLabels[k]}"></label>`;
      }).join('')}</div>
      <div class="sa-actions">${command('score','Match music')}${command('reverse','Reverse')}${command('reset','Use layers')}${command('copy','Copy look')}</div>
      <div id="sa-px-clipboard" hidden><span></span>${command('paste','Paste look')}${command('forget','Clear')}</div>
      <div id="sa-px-message" role="status"></div>
      ${launcher ? `<div id="sa-px-ai-controls">
        <label for="sa-px-brief">Direct the pixels</label>
        <textarea id="sa-px-brief" rows="2" maxlength="1600" placeholder="Slow spirals, then open into chevrons on the release"></textarea>
        <label id="sa-px-exact" hidden><input type="checkbox" id="sa-px-pin" checked><span></span></label>
        <fieldset><legend>Allow AI to change</legend>${pixelFields.map(field =>
          `<label><input type="checkbox" value="${field}" ${field === 'palette' ? '' : 'checked'}>${pixelLabels[field]}</label>`
        ).join('')}</fieldset>
        <button type="button" class="box" id="sa-px-ai">${icon('Sparkles')} Draft pixels with AI</button>
      </div>` : ''}
      <p>Sliders preview on release. Changes affect only the selected surface. A group takes priority over the base pattern.</p>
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
  let copied: PixelLook | undefined;
  let reference = 0;
  const stop = () => task?.abort();
  const fields = () => Array.from(el('ai-controls').querySelectorAll<HTMLInputElement>('fieldset input:checked'),
    node => node.value as PixelField);
  function showExact(count: number) {
    if (!launcher) return;
    const exact = exactPixels(brief.value.trim(),count,fields());
    const label = el('exact');
    label.hidden = !Object.keys(exact).length;
    label.querySelector('span')!.textContent = 'Keep exact · ' + ranges.filter(k => exact[k] !== undefined)
      .map(k => pixelLabels[k]+' '+exact[k]+(k === 'level' || k === 'response' ? '%' : '')).join(' · ');
  }
  function status(message = '', failed = false) {
    el('message').textContent = message;
    el('message').classList.toggle('sa-failed', failed);
  }
  function thumbnails(p: PixelLook) {
    if (!box.open) return;
    const cue = host.state().show.cues[reference];
    if (!cue) return;
    cards.forEach((button, i) => {
      const look = { ...p, level: 100, pattern: selectors[i] };
      drawPattern(button.querySelector('canvas')!, pixelBrush(cue, look, 1.5, EMPTY_AUDIO_ANALYSIS));
    });
  }
  const meter = (k: typeof ranges[number]) => {
    const input = slider(k);
    input.style.setProperty('--pct', ((+input.value - +input.min) * 100 / (+input.max - +input.min)) + '%');
    input.parentElement!.querySelector('output')!.value = input.value + (k === 'detail' ? '' : '%');
  };
  function refresh(clearMessage = true) {
    const { show, scope } = host.state();
    showExact(scope?.ids.length ?? 0);
    const counts = pixelSurfaces(show);
    const kinds = pixelTargets.filter(k => counts[k] && (k === pixelKind(k) ||
      counts[k] !== counts[pixelKind(k)] || chosen === k || show.cues.some(c => pixelOn(c,k))));
    el('desk').hidden = !kinds.length;
    if (!kinds.length || !scope?.ids.length) { link.checked = false; host.timeline(); return; }
    const active = scope.ids.filter(i => show.cues[i] && !show.cues[i].arc?.locked);
    const current = host.playhead();
    const first = active.find(i => show.cues[i].id === current) ?? active[0] ?? scope.ids[0];
    reference = first;
    const cue = show.cues[first];
    if (!cue) return;
    const requested = chosen ?? cue.pixels?.target;
    const kind = requested && counts[requested] ? requested : kinds[0];
    const p = initialPixels(show, first, kind);
    const linked = !!pixelOn(cue,kind);
    const inherited = !linked && pixelOn(cue,pixelKind(kind));
    const rows = kinds.filter(k => k !== pixelKind(k) ||
      !kinds.some(other => other !== k && pixelKind(other) === k));
    const base = (k: PixelTarget) => !rows.includes(k);
    const label = (k: PixelTarget) => base(k) ? k === 'matrix' ? 'Matrix base' : 'Strip base' : pixelTitle(k);
    surface.replaceChildren(...kinds.map(k => new Option(label(k), k)));
    surface.value = kind;
    el('summary').textContent = (linked || inherited ? patterns[p.pattern] : label(kind)) +
      ' · ' + counts[kind].toLocaleString() + ' LEDs';
    el('tracks').hidden = rows.length < 2;
    if (box.open && rows.length > 1) {
      el('tracks').replaceChildren(...rows.map(k => {
        const own = pixelOn(cue,k), look = own ?? pixelOn(cue,pixelKind(k));
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.pxTrack = k;
        button.setAttribute('aria-pressed', String(k === kind));
        button.title = counts[k].toLocaleString() + ' LEDs · ' +
          (own ? 'Programmed' : look ? 'Inherited from base' : 'Using layers');
        button.innerHTML = `<canvas width="${w}" height="${h}" aria-hidden="true"></canvas>
          <span>${label(k)}</span><small>${look ? patterns[look.pattern] : 'Layers'}</small>
          <output>${look ? look.level + '%' : '—'}</output>`;
        if (look) drawPattern(button.querySelector('canvas')!,pixelBrush(cue,{...look,level:100},1.5,EMPTY_AUDIO_ANALYSIS));
        button.onclick = () => {
          stop(); chosen = k; refresh();
          el('tracks').querySelector<HTMLButtonElement>(`[data-px-track="${k}"]`)?.focus({preventScroll:true});
        };
        return button;
      }));
    }
    const ensemble = el<HTMLButtonElement>('ensemble');
    ensemble.hidden = rows.length < 2;
    if (box.open && !ensemble.hidden) {
      const missing = active.reduce((n,i) => n + ensembleTracks(show.cues[i],show.cues[i+1],counts).length,0);
      ensemble.disabled = !missing;
      ensemble.textContent = missing ? 'Fill ' + missing + ' empty ' + (missing === 1 ? 'track' : 'tracks') : 'All tracks programmed';
    }
    const overlap = base(kind) ? rows.filter(k => pixelKind(k) === kind && pixelOn(cue,k)) : [];
    el('hint').textContent = inherited ? 'Follows ' + label(pixelKind(kind)) + '. Editing creates a separate look.'
      : overlap.length ? 'Group looks take priority on ' + overlap.map(label).join(' and ') + '.' : '';
    const routed = new Set<string>();
    for (const f of show.fixtures) {
      if (!f.enabled || !f.pixelFeed) continue;
      const feed = pixelInput(f), bank = physicalBank(f);
      if (feed && bank && (kind === feed || kind === pixelKind(feed))) routed.add(pixelTitle(bank));
    }
    if (routed.size) el('hint').prepend('Routed to ' + [...routed].join(', ') + '. ');
    el('target').textContent = scope.label + (scope.ids.length > 1 ?
      ' · ' + active.length + ' editable · showing cue ' + (first + 1) : active.length ? '' : ' · locked');
    color.value = p.palette;
    for (const k of ranges) { slider(k).value = String(p[k]); meter(k); }
    cards.forEach((button,i) => button.setAttribute('aria-pressed', String(linked && selectors[i] === p.pattern)));
    el<HTMLButtonElement>('reset').disabled = !active.some(i => pixelOn(show.cues[i],kind));
    el<HTMLButtonElement>('copy').disabled = !linked && !inherited;
    el<HTMLButtonElement>('paste').disabled = !active.length;
    el('reset').textContent = kind !== pixelKind(kind) && active.some(i => pixelOn(show.cues[i],pixelKind(kind)))
      ? 'Use base' : 'Use layers';
    el<HTMLButtonElement>('reverse').disabled = !active.some(i => initialPixels(show,i,kind).speed);
    thumbnails(p);
    host.timeline();
    if (clearMessage && !task) status();
  }

  function preview(change: (p: PixelLook, i: number) => PixelLook | undefined, scope?: LightScope, ai = false) {
    const state = host.state();
    if (state.pending || state.busy) throw Error('Finish or preview your other edit first.');
    const selection = scope ?? state.scope;
    const edit = pixelSteps(state.show, selection.ids, i => change(initialPixels(state.show,i,target()),i),
      state.steps, state.refine, target());
    const summary = (ai ? 'AI · ' : '') + 'Pixels · ' + edit.changed + (edit.changed === 1 ? ' cue' : ' cues') +
      (edit.locked ? ' · ' + edit.locked + ' locked and skipped' : '');
    chosen = target();
    host.commit(edit, selection, summary);
    if (!box.open) box.open = true;
    status(summary);
  }
  function manual(change: Parameters<typeof preview>[0]) {
    stop();
    try { preview(change); }
    catch (e) { refresh(); status(e instanceof Error ? e.message : 'Check the pixel settings.', true); }
  }
  function fill(scope: LightScope) {
    const state = host.state();
    if (state.pending || state.busy) throw Error('Finish or preview your other edit first.');
    const counts = pixelSurfaces(state.show);
    let locked = 0, tracks = 0;
    const ids = scope.ids.filter(i => {
      const cue = state.show.cues[i];
      if (cue.arc?.locked) { locked++; return false; }
      const add = ensembleTracks(cue, state.show.cues[i+1], counts);
      tracks += add.length;
      return !!add.length;
    });
    if (!ids.length) throw Error('No empty tracks on unlocked cues.');
    const text = linkPixels(scope.ids,'ensemble',state.steps);
    const summary = 'Filled ' + tracks + (tracks === 1 ? ' track' : ' tracks') + ' · ' + ids.length +
      (ids.length === 1 ? ' cue' : ' cues') + (locked ? ' · ' + locked + ' locked and skipped' : '');
    host.commit({first:ids[0],text,changed:ids.length,locked},scope,summary);
    status(summary);
  }
  async function ask(prompt: string, selection?: LightScope) {
    if (task) return stop();
    const { show, scope, pending, busy } = host.state();
    if (!launcher || pending || busy) return status('Finish or preview your other edit first.', true);
    if (!prompt) { brief.focus(); return status('Describe a pixel change first.', true); }
    const aim = selection ?? scope;
    showExact(aim.ids.length);
    const allow = fields(), pin = el<HTMLInputElement>('pin').checked;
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
      const edits = await directPixels(show, host.meters(), aim.ids, target(), style, prompt, allow, request.signal, status,pin);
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
    } else { stop(); host.timeline(); }
  };
  slider('lanes').onchange = host.timeline;
  surface.onchange = () => { stop(); chosen = target(); refresh(); };
  el('ensemble').onclick = () => {
    stop();
    try { fill(host.state().scope); }
    catch (e) { status(e instanceof Error ? e.message : 'Check the pixel settings.',true); }
  };
  cards.forEach((button,i) => button.onclick = () => manual(p => ({...p, pattern: selectors[i]})));
  color.onchange = () => manual(p => ({...p, palette: color.value as PixelLook['palette']}));
  for (const k of ranges) {
    slider(k).oninput = () => {
      stop();
      meter(k);
      const {show} = host.state();
      thumbnails({...initialPixels(show,reference,target()), [k]: +slider(k).value});
    };
    slider(k).onchange = () => manual(p => ({...p, [k]: +slider(k).value}));
  }
  el('score').onclick = () => {
    const { cues } = host.state().show;
    manual((p,i) => scoredPixels(cues[i],p.target,cues[i+1]));
  };
  el('reverse').onclick = () => manual(p => ({...p,speed:-p.speed}));
  el('reset').onclick = () => manual(() => undefined);
  el('copy').onclick = () => {
    const { show } = host.state();
    copied = initialPixels(show,reference,target());
    const clip = el('clipboard');
    clip.hidden = false;
    clip.querySelector('span')!.textContent = 'Cue ' + (reference + 1) + ' · ' + patterns[copied.pattern] + ' · ' + copied.level + '%';
    clip.title = pixelTitle(target()) + ' · ' + palettes[copied.palette] + ' · Speed ' + copied.speed + '%';
    status('Copied six settings. Choose a destination and paste to preview.');
  };
  el('paste').onclick = () => {
    const look = copied;
    if (look) manual(p => ({...look,target:p.target}));
  };
  el('forget').onclick = () => { copied = undefined; el('clipboard').hidden = true; status(); };
  if (launcher) {
    el('ai').onclick = () => void ask(brief.value.trim());
    const changed = () => { stop(); showExact(host.state().scope?.ids.length ?? 0); };
    brief.oninput = changed;
    brief.onkeydown = e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void ask(brief.value.trim()); }
    };
    el('ai-controls').onchange = changed;
  }
  return {
    refresh,
    choose: (k: PixelTarget) => { chosen = k; },
    target,
    expanded: () => box.open && slider('lanes').checked && !el('desk').hidden,
    link: () => link.checked && !el('desk').hidden ? target() : undefined,
    direct(words: string, scope: LightScope, ai: boolean) {
      const match = /^(?:the )?(pixels?|wall|video wall|led wall|strips?|(?:backline|ambient|rim|overhead|side towers|center stage|footlights) (?:strips?|panels?))\s+(.+)$/i.exec(words);
      if (!match) return false;
      if (el('desk').hidden) throw Error('Add a matrix or LED strip to this rig first.');
      if (!/^pixel/i.test(match[1])) {
        const token = match[1].toLowerCase().replace(/^rim /,'backline ').replace(/(panel|strip)$/,'$1s');
        const kind = pixelTargets.find(k => pixelTitle(k).toLowerCase() === token)
          ?? (token === 'strips' ? 'strip' : 'matrix');
        if (!pixelSurfaces(host.state().show)[kind]) throw Error('This rig has no enabled ' + kind + ' surface.');
        chosen = kind;
      }
      host.aim(scope);
      box.open = true;
      if (/^(ensemble|fill empty tracks)$/i.test(match[2])) fill(scope);
      else if (ai) { brief.value = match[2]; void ask(match[2],scope); }
      else preview(p => /^clear$/i.test(match[2]) ? undefined : readPixels(match[2],p),scope);
      return true;
    },
  };
}
