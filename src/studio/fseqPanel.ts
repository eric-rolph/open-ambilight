import type { TraceMusic } from './outputPanel';
import { cueAt, groups, roles, type Show } from './model';
import { esc, icon, type Icon, download } from './ui';
import { allocFseq, readFseq, type Fseq } from './fseq';
import { renderFseqWorker, fseqSize, type FseqRequest } from './fseqRender';
import { compareFseqWorker } from './fseqCompare';
import { captureFseqLook } from './fseqLook';
import { productionZip } from './bundle';
import { markReview } from './markReview';
import { viewport, mappingControls, sequenceView } from './fseqView';
import './fseqPanel.css';
import { wallProducer, wallSettings } from './fseqWall';
import { wallBakePlan } from './wallBakePolicy';

type Host = {
  back: () => void;
  reset: () => void;
  pick: () => void;
  apply: (s: Show, cue: number) => void;
  send?: (steps: string) => void;
  music?: TraceMusic;
  at: number;
  wallAt?: number;
  cue: number;
};
const count = (n: number) => n.toLocaleString('en-US');
const quantity = (n: number, word: string) => count(n) + ' ' + word + (n === 1 ? '' : 's');
const mib = (n: number) => (n < 1048576 ? Math.ceil(n / 1024) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB');
const btn = (key: string, label: string, symbol?: Icon, main = false) =>
  `<button type="button" id="fq-${key}" class="${main ? 'primary' : 'box'}">${symbol ? icon(symbol, 14) : ''}${label}</button>`;
const num = (key: string, label: string, v: number, step = 'any', min = 0) =>
  `<label>${label}<input id="fq-${key}" type="number" value="${v}" min="${min}" step="${step}"></label>`;
const sourceName = {
  measured: 'Measured timeline',
  recording: 'Recording analysis',
  clock: 'Clock only',
  nightfall: 'Demo synthesis',
};
const fmt = (e: unknown) => (e instanceof Error ? e.message : String(e));
const transport = `<div class="fq-transport" hidden id="fq-transport">
<div class="fq-row"><button id="fq-play" type="button" aria-label="Play sequence" class="primary">${icon('Play')}</button>
<button type="button" id="fq-before" aria-label="Previous frame">${icon('SkipBack', 14)}</button>
<button type="button" id="fq-after" aria-label="Next frame">${icon('SkipForward', 14)}</button>
<input type="range" aria-label="File frame" id="fq-frame" value="1" min="1" max="1" step="1">
<output id="fq-pos" for="fq-frame"></output></div></div>`;

function editor(s: Show) {
  return `<div id="fq-setup"><h4>Render timeline</h4>
 <div class="fq-line">${btn('whole', 'Full show')}${btn('cue', 'Current cue')}${btn('test', '5 s sample')}</div>
 <div class="fq-line">${num('start', 'Start · s', 0)}${num('end', 'End · s', s.duration)}</div>
 <label>Frame interval<select id="fq-step"><option value="20">20 ms · 50 fps</option><option value="25" selected>25 ms · 40 fps</option><option value="40">40 ms · 25 fps</option><option value="50">50 ms · 20 fps</option><option value="100">100 ms · 10 fps</option></select></label>
 <div id="fq-wall-box"${s.fixtures.some((f) => f.kind === 'matrix') ? '' : ' hidden'}>
 <label class="fq-check"><input type="checkbox" id="fq-wall"> Render wall to LED channels</label>
 <div id="fq-wall-options" hidden><label>LED trim · %<input type="number" id="fq-wall-level" min="1" max="100" step="1" value="100"></label>
 <div id="fq-wall-plan" role="status"></div></div>
 <p id="fq-wall-help">Use programmed lighting on the cabinets.</p></div>
 <div id="fq-estimate"></div>
 <p>FSEQ v2 · Uncompressed from U1/1, including gaps. No media, wall flashes or simulated stage effects.</p>
 ${btn('render', 'Render &amp; review', 'Play', true)}
 </div>`;
}
function capture(s: Show) {
  return `<div id="fq-edit" hidden>
 <div class="fq-line"><label>Destination cue<select id="fq-target">${s.cues.map((c, i) => `<option value="${i}">${i + 1} · ${esc(c.name)}</option>`).join('')}</select></label>
 <label>Apply to<select id="fq-scope"><option value="all">All covered fixtures</option><option value="one">Inspected fixture</option>${roles
   .filter((r) => s.fixtures.some((f) => f.group === r))
   .map((r) => `<option value="${r}">${esc(groups[r])}</option>`)
   .join('')}</select></label></div>
 <div class="fq-line"><label>Attributes<select id="fq-mode"><option value="color">Per-cell color &amp; level</option><option value="levels">Fixture levels</option></select></label>
 ${num('scale', 'Level trim · %', 100, '1')}</div>
 <p>Only this cue changes. Positions, optics and patch stay as programmed. Unknown states and incomplete fixtures are excluded.</p>
 <label class="fq-confirm"><input type="checkbox" id="fq-verified"> I checked the fixture order, modes and addresses</label>
 ${btn('review', 'Review cue edit', 'Check', true)}<div id="fq-draft" hidden></div></div>`;
}
function markup(s: Show) {
  return `<div class="fq"><div class="fq-row fq-title">${btn('back', 'Formats', 'ArrowLeft')}<strong id="fq-title">Rendered lighting · FSEQ</strong><span>Offline rehearsal</span></div>
 <div class="fq-work"><div class="fq-screen">${viewport}${transport}
 <div id="fq-summary">${count(s.fixtures.reduce((n, f) => n + f.ledCount, 0))} emitters · Static cue preview. Render to review the encoded frames.</div></div>
 <fieldset id="fq-controls">${editor(s)}
 <div hidden id="fq-inspect">${mappingControls}</div></fieldset></div>
 <fieldset hidden id="fq-actions">
 <div class="fq-row fq-tools">${btn('save', 'Save FSEQ', 'Download', true)}${btn('trim', 'Export range')}${btn('capture', 'Capture look')}
 ${num('offset', 'Start in show · s', 0)}<label class="fq-check" id="fq-compare-option"><input id="fq-compare-wall" type="checkbox"> Wall</label>
 <label id="fq-compare-trim" hidden>Trim %<input id="fq-compare-level" type="number" min="1" max="100" step="1" value="100"></label>
 ${btn('compare', 'Compare with show', 'Activity')}</div>
 <div id="fq-result" role="status" hidden></div>
 <div id="fq-cut" hidden><div class="fq-line">${num('in', 'First frame', 1, '1', 1)}${btn('markIn', 'Set in')}${num('out', 'Last frame', 1, '1', 1)}${btn('markOut', 'Set out')}${btn('clip', 'Save range', 'Download')}</div><p>Inclusive frames · Original channels with zero-filled gaps. Only recognized wall settings travel with the clip.</p></div>
 ${capture(s)}</fieldset>
 <div id="fq-busy" class="fq-row" hidden><span id="fq-task"></span><progress max="1"></progress>${btn('cancel', 'Cancel')}</div>
 <div id="fq-alert" role="alert" hidden></div>
 <div class="fq-row fq-end">${btn('reset', 'New render')}${btn('open', 'Open FSEQ', 'FolderOpen')}<span>Lighting data only · No live output</span></div>
 </div>`;
}

export function fseqPanel(root: HTMLElement, show: Show, initial: File | undefined, host: Host) {
  root.innerHTML = markup(show);
  const get = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('#fq-' + key)!;
  const input = (key: string) => get<HTMLInputElement>(key);
  const val = (key: string) => input(key).valueAsNumber;
  const set = (key: string, v: number) => {
    input(key).value = String(v);
  };
  const button = (key: string) => get<HTMLButtonElement>(key);
  const on = (key: string, fn: () => void) =>
    (button(key).onclick = () => {
      try {
        alert();
        fn();
      } catch (e) {
        alert(e);
      }
    });
  const progress = root.querySelector('progress')!;
  let disposed = false,
    controller: AbortController | undefined,
    anim = 0;
  let original: File | undefined,
    file: Fseq | undefined,
    raw: Uint8Array | undefined,
    fileName = '',
    frame = 0,
    decoded = false;
  const anchor = host.wallAt ?? (cueAt(show.cues, host.at) === host.cue ? host.at : show.cues[host.cue].time);
  const cueIndex = host.wallAt === undefined ? host.cue : cueAt(show.cues, anchor);
  const view = sequenceView(root, show, anchor, invalidate, issue);
  function alert(e?: unknown) {
    if (disposed) return;
    get('alert').hidden = !e;
    get('alert').textContent = e ? fmt(e) : '';
  }
  function issue(e: unknown) {
    pause();
    input('verified').checked = false;
    decoded = false;
    invalidate();
    alert(e);
  }
  function invalidate() {
    get('draft').hidden = true;
    get('draft').replaceChildren();
    if (!get('edit').hidden) button('review').disabled = !input('verified').checked || !decoded;
    button('capture').disabled = !decoded || !view.mapping?.complete.length;
  }
  function report(task: string, fraction: number) {
    get('task').textContent = task + ' · ' + Math.floor(fraction * 100) + '%';
    progress.value = fraction;
  }
  async function work(label: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (controller) return;
    pause();
    alert();
    invalidate();
    const job = (controller = new AbortController());
    report(label, 0);
    get('busy').hidden = false;
    for (const id of ['controls', 'actions']) get<HTMLFieldSetElement>(id).disabled = true;
    get('transport').inert = true;
    try {
      await fn(job.signal);
    } catch (e) {
      if (!job.signal.aborted) alert(e);
    } finally {
      controller = undefined;
      if (!disposed) {
        get('busy').hidden = true;
        get('transport').inert = false;
        for (const id of ['controls', 'actions']) get<HTMLFieldSetElement>(id).disabled = false;
        if (job.signal.aborted) alert('Cancelled. No file or show changes.');
      }
    }
  }
  async function request(
    start: number,
    end: number,
    stepMs: number,
    signal: AbortSignal,
    wallLevel?: number,
  ): Promise<FseqRequest> {
    fseqSize(show, start, end, stepMs, wallLevel);
    const music = host.music
      ? await host.music(signal, (n) => report('Analyzing audio', n))
      : { audio: 'clock' as const, sensitivity: 1 };
    signal.throwIfAborted();
    return { show, start, end, stepMs, ...music, wallLevel };
  }
  function estimate() {
    const el = get('estimate');
    const led = input('wall').checked,
      note = get('wall-plan');
    get('wall-options').hidden = !led;
    get('wall-help').textContent = led
      ? 'Replaces matrix colors with the generated picture. Protected cues and recorded cells keep their lighting.'
      : 'Use programmed lighting on the cabinets.';
    note.classList.remove('fq-warning');
    note.textContent = '';
    try {
      const start = val('start'),
        end = val('end'),
        step = +input('step').value;
      const m = fseqSize(show, start, end, step, led ? val('wall-level') : undefined);
      if (led) {
        const plan = wallBakePlan(show, start, end, step);
        const list = (a: number[]) =>
          a
            .slice(0, 8)
            .map((i) => 'Cue ' + (i + 1))
            .join(', ') + (a.length > 8 ? ' …' : '');
        note.textContent =
          quantity(plan.panels.length, 'cabinet') +
          ' · ' +
          count(plan.emitters) +
          ' LEDs' +
          (plan.heldCues.length ? '\nLighting only · ' + list(plan.heldCues) : '') +
          (plan.partialCues.length ? '\nPartial holds · ' + list(plan.partialCues) : '');
      }
      el.innerHTML = `<b>${mib(m.bytes)}</b>${quantity(m.frames, 'frame')} × ${quantity(m.channels, 'channel')}<br>${m.enabled} enabled · ${quantity(m.universes.length, 'universe')}`;
      button('render').disabled = false;
    } catch (e) {
      el.textContent = led ? '' : fmt(e);
      if (led) {
        note.classList.add('fq-warning');
        note.textContent = fmt(e);
      }
      button('render').disabled = true;
    }
  }
  function range(a: number, b: number) {
    set('start', a);
    set('end', b);
    estimate();
  }
  function pause() {
    if (anim) cancelAnimationFrame(anim);
    anim = 0;
    button('play').innerHTML = icon('Play');
    button('play').setAttribute('aria-label', 'Play sequence');
  }
  function seek(n: number) {
    if (!file) return;
    frame = Math.max(0, Math.min(file.frames - 1, n));
    set('frame', frame + 1);
    input('frame').style.setProperty('--progress', (100 * frame) / Math.max(1, file.frames - 1) + '%');
    get('pos').textContent = count(frame + 1) + ' / ' + count(file.frames);
    decoded = false;
    invalidate();
    try {
      view.render(frame);
      decoded = !!view.mapping && !!view.frame;
      invalidate();
    } catch (e) {
      issue(e);
      throw e;
    }
  }
  function play() {
    if (anim) {
      pause();
      return;
    }
    if (!file) return;
    if (frame === file.frames - 1) seek(0);
    const { stepMs, frames } = file;
    const base = performance.now() - frame * stepMs;
    button('play').innerHTML = icon('Pause');
    button('play').setAttribute('aria-label', 'Pause sequence');
    const tick = (t: number) => {
      if (disposed) return;
      const n = Math.max(frame, Math.floor((t - base) / stepMs));
      try {
        if (n !== frame) seek(n);
      } catch {
        return;
      }
      if (n >= frames) pause();
      else anim = requestAnimationFrame(tick);
    };
    anim = requestAnimationFrame(tick);
  }
  function open(
    bytes: Uint8Array,
    name: string,
    offset = 0,
    origin?: FseqRequest['audio'],
    applied?: Uint8Array,
  ) {
    const seq = readFseq(bytes);
    seq.frame(0);
    const settings = wallSettings(seq.producer);
    input('compare-wall').checked = !!settings;
    get('compare-option').hidden = !settings && get('wall-box').hidden;
    get('compare-trim').hidden = !settings;
    set('compare-level', settings?.level ?? 100);
    view.load(seq, !origin, applied);
    original = origin ? undefined : initial;
    raw = bytes;
    file = seq;
    fileName = name;
    get('setup').hidden = true;
    get('reset').hidden = false;
    for (const id of ['inspect', 'actions', 'transport']) get(id).hidden = false;
    get('title').textContent = name;
    get('summary').textContent = [
      `v${seq.version} · ${seq.compression === 'none' ? 'Uncompressed' : seq.compression.toUpperCase()}`,
      count(seq.storedChannels) + (seq.ranges.length ? ' of ' + count(seq.channels) : '') + ' channels',
      seq.stepMs + ' ms',
      ((seq.frames * seq.stepMs) / 1000).toFixed(3) + ' s',
      origin ? sourceName[origin] : !settings ? seq.producer : undefined,
      settings && 'Wall ' + settings.level + '%',
      applied &&
        count(applied.reduce((sum, n) => sum + n, 0)) + ' / ' + count(applied.length) + ' wall frames',
      seq.media,
    ]
      .filter(Boolean)
      .join(' · ');
    set('offset', settings?.start ?? offset);
    set('out', seq.frames);
    for (const id of ['frame', 'in', 'out']) input(id).max = String(seq.frames);
    if (!origin) button('save').innerHTML = icon('Download', 14) + 'Save original';
    seek(0);
  }
  function destroy() {
    disposed = true;
    controller?.abort();
    pause();
    view.destroy();
    raw = undefined;
    file = undefined;
  }
  function configure() {
    pause();
    alert();
    decoded = false;
    input('verified').checked = false;
    invalidate();
    get('result').hidden = true;
    try {
      view.configure();
      seek(frame);
    } catch (e) {
      issue(e);
    }
  }
  function startRender() {
    void work('Rendering', async (signal) => {
      const req = await request(
        val('start'),
        val('end'),
        +input('step').value,
        signal,
        input('wall').checked ? val('wall-level') : undefined,
      );
      let applied: Uint8Array | undefined;
      const bytes = await renderFseqWorker(
        req,
        signal,
        (n) => report('Rendering', n),
        (mask) => {
          applied = mask;
        },
      );
      signal.throwIfAborted();
      open(
        bytes,
        show.name +
          (req.wallLevel ? ' · Wall ' + req.wallLevel + '%' : '') +
          ' · ' +
          req.start +
          '–' +
          req.end +
          '.fseq',
        req.start,
        req.audio,
        applied,
      );
    });
  }
  function downloadFile(name: string, bytes: Uint8Array) {
    download(name, bytes as Uint8Array<ArrayBuffer>, 'application/octet-stream');
  }
  function clip() {
    if (!file) return;
    const seq = file,
      first = val('in'),
      last = val('out');
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > seq.frames)
      throw Error('Choose a valid range inside the file.');
    void work('Expanding frames', async (signal) => {
      const frames = last - first + 1;
      const settings = wallSettings(seq.producer);
      const start = settings ? (settings.start * 1000 + (first - 1) * seq.stepMs) / 1000 : 0;
      const out = allocFseq(
        { frames, stepMs: seq.stepMs, channels: seq.channels },
        settings && start <= 86400 ? wallProducer(start, settings.level) : undefined,
      );
      let tick = performance.now();
      for (let i = 0; i < frames; i++) {
        out.data.set(seq.frame(i + first - 1), i * seq.channels);
        if (performance.now() - tick > 24) {
          report('Expanding frames', (i + 1) / frames);
          await new Promise((resolve) => setTimeout(resolve, 0));
          signal.throwIfAborted();
          tick = performance.now();
        }
      }
      downloadFile(fileName.replace(/\.fseq$/i, '') + ' · ' + first + '–' + last + '.fseq', out.file);
    });
  }
  function compare() {
    if (!file || !raw) return;
    get('result').hidden = true;
    if (input('layout').value !== 'universe' || val('base') !== 1)
      throw Error('Compare uses absolute addresses. Set 512 per universe and first channel 1.');
    const seq = file,
      data = raw;
    void work('Comparing', async (signal) => {
      const start = val('offset');
      const req = await request(
        start,
        Math.min(show.duration, start + (seq.frames * seq.stepMs) / 1000),
        seq.stepMs,
        signal,
        input('compare-wall').checked ? val('compare-level') : undefined,
      );
      const reportData = await compareFseqWorker(
        req,
        original ?? new Blob([data as Uint8Array<ArrayBuffer>]),
        signal,
        (n) => report('Comparing', n),
      );
      signal.throwIfAborted();
      const { first, mismatchedFrames, mismatchedChannels, changedValues, maxDelta } = reportData;
      const el = get('result');
      if (first) {
        seek(first.frame);
        view.locate(first.channel);
        el.textContent =
          `First difference · frame ${first.frame + 1} · channel ${first.channel} · file ${first.file}, show ${first.studio}. ${quantity(changedValues, 'difference')} across ${quantity(mismatchedFrames, 'frame')} and ${quantity(mismatchedChannels, 'channel')} · max Δ ${maxDelta}.` +
          (req.wallLevel ? ' GPU rendering can vary. Check the score, trim and original renderer.' : '');
      } else
        el.textContent = `Exact match · ${count(seq.frames * seq.channels)} channel values · ${sourceName[req.audio]} · ${seq.stepMs} ms`;
      el.classList.toggle('fq-warning', !!first);
      el.hidden = false;
    });
  }
  function review() {
    pause();
    const map = view.mapping,
      current = view.frame;
    if (!map || !current || !decoded || !input('verified').checked)
      throw Error('Verify your mapping and decode a complete frame first.');
    const scope = input('scope').value,
      index = +input('target').value;
    const chosen = map.complete
      .filter((e) => {
        const f = show.fixtures[e.fixture - 1];
        return (
          !map.unresolved.has(f.id) &&
          (scope === 'all' || (scope === 'one' ? e.fixture === view.selected : f.group === scope))
        );
      })
      .map((e) => e.fixture);
    if (!chosen.length)
      throw Error('No complete, enabled fixtures with understood values in that selection.');
    const draft = captureFseqLook(
      show,
      index,
      current,
      chosen,
      val('scale') / 100,
      input('mode').value === 'levels' ? 'levels' : 'color',
    );
    const marks = [...markReview(draft.show, show)].flatMap(([i, rows]) =>
      rows.map((r) => 'Cue ' + (i + 1) + ' · ' + r.label + ' · ' + (r.after ?? 'removed')),
    );
    const omitted = map.entries.flatMap((e) => {
      const f = show.fixtures[e.fixture - 1];
      if (scope !== 'all' && (scope === 'one' ? e.fixture !== view.selected : f.group !== scope)) return [];
      const reason = e.disabled
        ? 'Disabled'
        : e.missing
          ? 'Missing ' + e.missing + ' slots'
          : map.unresolved.get(f.id);
      return reason ? ['Fixture ' + e.fixture + ' · ' + reason] : [];
    });
    const details = [...omitted, ...draft.skipped, ...marks];
    const el = get('draft');
    el.innerHTML = `<strong>Frame ${frame + 1} → Cue ${index + 1} · ${esc(show.cues[index].name)}</strong>
    <p>${quantity(draft.fixtures, 'fixture')} · ${quantity(draft.cells, 'cell')} · ${draft.clipped} clipped · ${omitted.length + draft.skipped.length} skipped · ${quantity(marks.length, 'mark change')}</p>
    ${draft.cells > 2000 ? '<p>Large per-cell edit. Save the draft ZIP before applying in case browser storage fills up.</p>' : ''}
    ${details.length ? `<details><summary>Review exceptions &amp; marks</summary>${details.map((x) => `<div>${esc(x)}</div>`).join('')}</details>` : ''}
    ${draft.fixtures ? `<div class="fq-row">${btn('apply', 'Apply to cue', 'Check', true)}${btn('zip', 'Save draft ZIP', 'Download')}${draft.steps && host.send ? btn('assist', 'Edit in Assistant', 'Sparkles') : ''}</div>` : ''}`;
    el.hidden = false;
    if (draft.fixtures) {
      on('apply', () => host.apply(draft.show, index));
      on('zip', () =>
        download(show.name + ' · Cue ' + (index + 1) + '.zip', productionZip(draft.show), 'application/zip'),
      );
      if (draft.steps && host.send) on('assist', () => host.send!(draft.steps!));
    }
    el.scrollIntoView({ block: 'nearest' });
  }
  on('open', host.pick);
  on('back', host.back);
  on('reset', host.reset);
  on('cancel', () => controller?.abort());
  on('whole', () => range(0, show.duration));
  on('cue', () => {
    const n = cueIndex;
    range(show.cues[n].time, show.cues[n + 1]?.time ?? show.duration);
  });
  on('test', () => {
    const start = Math.min(anchor, Math.max(0, show.duration - 5));
    range(start, Math.min(show.duration, start + 5));
  });
  on('render', startRender);
  on('play', play);
  on('before', () => {
    pause();
    seek(frame - 1);
  });
  on('after', () => {
    pause();
    seek(frame + 1);
  });
  input('frame').oninput = () => {
    alert();
    pause();
    try {
      seek(val('frame') - 1);
    } catch {
      /* issue displayed */
    }
  };
  for (const key of ['layout', 'base', 'order', 'count']) input(key).onchange = configure;
  for (const key of ['start', 'end', 'step', 'wall', 'wall-level']) input(key).oninput = estimate;
  for (const key of ['mode', 'scope', 'scale', 'target', 'verified']) input(key).oninput = invalidate;
  for (const key of ['offset', 'compare-wall', 'compare-level'])
    input(key).oninput = () => {
      get('result').hidden = true;
      get('compare-trim').hidden = !input('compare-wall').checked;
    };
  input('scale').max = '100';
  set('target', cueIndex);
  on('compare', compare);
  on('save', () => {
    if (raw) downloadFile(fileName, raw);
  });
  on('markIn', () => set('in', frame + 1));
  on('markOut', () => set('out', frame + 1));
  on('clip', clip);
  on('trim', () => {
    pause();
    get('edit').hidden = true;
    get('cut').hidden = !get('cut').hidden;
    invalidate();
  });
  on('capture', () => {
    pause();
    get('cut').hidden = true;
    get('edit').hidden = !get('edit').hidden;
    invalidate();
    get('edit').scrollIntoView({ block: 'nearest' });
  });
  on('review', review);
  get('reset').hidden = true;
  if (host.wallAt !== undefined && !get('wall-box').hidden) {
    input('wall').checked = true;
    const start = Math.round(Math.max(0, Math.min(anchor - 2.5, show.duration - 5)) * 1000) / 1000;
    range(start, Math.min(show.duration, start + 5));
  } else estimate();
  if (initial)
    void work('Reading FSEQ', async (signal) => {
      const bytes = new Uint8Array(await initial.arrayBuffer());
      signal.throwIfAborted();
      open(bytes, initial.name);
    });
  else view.preview();
  return destroy;
}
