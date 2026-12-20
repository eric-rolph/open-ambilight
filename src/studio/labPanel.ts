import './lab.css';
import { clock, dialog, download, esc, icon, open, opts, toast } from './ui';
import type { StudioAudio } from './audio';
import type { Show } from './model';
import { prepareRig } from './virtualRigPanel';
import { buildPatch } from './patch';
import {
  defaultFaults,
  exampleInput,
  labCoverage,
  labRigs,
  type LabRequest,
  type LabReport,
  type LabRig,
} from './rigLab';
import { faultLabels, type FaultKind, type LabFault } from './labFaults';
import { compareLab, readBaseline, type LabBaseline } from './labCompare';
import { exampleMeter } from './labMeter';
import { callNumber } from './callNumbers';
import { showTime, timingView, duration, samplePreview } from './labTimingView';
import { cueBand, inspect, modeTable, num, tabs, type LabTab } from './labResults';

const numberBox = (id: string, text: string, min: number, max: number, value: number, step = 1) =>
  `<label>${text}<input type="number" id="rl-${id}" required min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
function initial() {
  return `<div id="rl"><div class="rl-row">
 <label>Test rig<select id="rl-rig">${opts(labRigs, 'current')}</select></label>
 <div id="rl-count"></div>
 <button id="rl-save" class="box" hidden>${icon('Download')} Save JSON</button>
 <button id="rl-go" class="primary">${icon('Play')} Run test</button></div>
 <div id="rl-feedback" role="status"></div><progress max="1" hidden></progress>
 <div class="rl-body"><fieldset id="rl-setup">
 <h3>Test settings</h3>
 <label>Startup<select id="rl-startup"><option value="prepared">Prepare before GO</option><option value="cold">Cold start</option></select></label>
 <label>Receiver fault<select id="rl-kind">${opts({ auto: 'Standard suite', none: 'Healthy receiver', ...faultLabels }, 'auto')}</select></label>
 <div id="rl-target"></div>
 <details><summary>Musical markers</summary>
 <label>Custom markers<input type="file" id="rl-markers" accept=".json"></label>
 <button class="rl-link" id="rl-mark-example">Download example JSON</button>
 <small>Override the default timing checks. Use ascending seconds, a scene and a reason. Scenes include drop, finale, accent, suspense and breakdown.</small></details>
 <details><summary>Compare a capture</summary>
 <label>PCAP or PCAPNG<input id="rl-capture" type="file" accept=".pcap,.pcapng,.cap"></label>
 <label>Protocol<select id="rl-proto">${opts({ artnet: 'Art-Net', sacn: 'sACN' }, 'artnet')}</select></label>
 ${numberBox('first', 'Network address of U1', 0, 32767, 0)}
 ${numberBox('offset', 'First packet at show ms', 0, 86400000, 0)}
 <small>Single source · 40 Hz · 16 MiB max</small></details>
 <details><summary>Compare meter readings</summary>
 <label>Open-white samples<input type="file" id="rl-meter" accept=".csv,text/csv"></label>
 <button class="rl-link" id="rl-example">Download example CSV</button>
 <small>Requires an active fit in the fixture inspector. Replace the example with your own readings.</small></details>
 <details><summary>Compare a previous run</summary>
 <label>Saved lab report<input type="file" id="rl-baseline" accept=".json"></label>
 <small>Checks cue timing and DMX changes. Load before or after running.</small></details>
 <button id="rl-clear" class="rl-link" hidden>Clear files</button>
 </fieldset><div class="rl-out"><div id="rl-compare"></div><div id="rl-main"></div></div></div>
 <div class="rl-foot">${icon('Monitor')} Offline only · No equipment output, physical qualification or audience clearance. Laser design stays in simulation.</div></div>`;
}

export function openLab(
  current: Show,
  audio: StudioAudio,
  locate?: (atMs: number, snapshot: Show, monitorUniverse?: number) => void | Promise<void>,
) {
  const saved = structuredClone(current);
  open('Touring rig lab', initial(), true);
  const root = dialog.querySelector<HTMLElement>('#rl')!;
  const el = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('#rl-' + key)!;
  const val = (key: string) => el<HTMLInputElement>(key).value;
  const file = (key: string) => el<HTMLInputElement>(key).files?.[0];
  const go = el<HTMLButtonElement>('go'),
    status = el('feedback'),
    main = el('main'),
    bar = root.querySelector('progress')!;
  const rig = el<HTMLSelectElement>('rig'),
    setup = el<HTMLFieldSetElement>('setup');
  let input: LabRequest['input'],
    patch: ReturnType<typeof buildPatch>,
    focus = 0,
    tab: LabTab = 'cues',
    report: LabReport | undefined;
  let ready = false, frames = new Map<number, Uint8Array>();
  let preview: ReturnType<typeof samplePreview> | undefined;
  let worker: Worker | undefined, abort: AbortController | undefined, baseline: LabBaseline | undefined;
  const show = () => input.plan.show;
  function stop() {
    abort?.abort();
    abort = undefined;
    worker?.terminate();
    worker = undefined;
    setup.disabled = rig.disabled = false;
    bar.hidden = true;
    go.innerHTML = icon('Play') + ' Run test';
    go.disabled = !patch.valid;
  }
  dialog.addEventListener(
    'close',
    () => {
      if (!dialog.open || !root.isConnected) {
        stop();
        preview?.destroy();
        preview = undefined;
        frames.clear();
      }
    },
    { once: true },
  );
  const error = (e: unknown) => {
    status.className = 'rl-red';
    status.textContent = String(e);
  };
  function compare() {
    const box = el('compare');
    box.textContent = '';
    if (!baseline) return;
    if (!report) {
      box.textContent = 'Baseline ready · ' + baseline.cues.length + ' cues';
      return;
    }
    const diff = compareLab(report, baseline);
    box.className = diff.incompatible.length || diff.changed.length ? 'rl-warn' : 'rl-ok';
    box.textContent = diff.incompatible.length
      ? 'Incompatible baseline · ' + diff.incompatible.join(', ')
      : (diff.changed.length ? 'Changed cue positions · ' + diff.changed.join(', ') : 'All cue fingerprints match') +
        ' · p99 change ' + diff.deltaP99.toFixed(2) + ' ms' +
        (diff.deltaOverBudget === undefined ? '' : ' · Cycles over 25 ms · ' +
          (diff.deltaOverBudget > 0 ? '+' : '') + diff.deltaOverBudget);
  }
  function selectedCycle() {
    const t = report?.result.timing;
    return ready ? t?.slowestReady : t?.byCue[focus];
  }
  function display() {
    compare();
    const r = report;
    el('save').hidden = !r;
    if (!r) {
      const s = show(),
        banks = labCoverage(patch);
      main.innerHTML = `<div class="rl-map"><h3>${esc(s.name)}</h3><p>${clock(s.duration, true)} · ${s.cues.length} cues · ${num(Math.ceil(s.duration * 40))} frames at 40 Hz</p>
       ${cueBand(s, focus)}<div class="rl-scale"><span>00:00</span><span>${clock(s.duration)}</span></div>
       <label>Inspect cue<select id="rl-pick">${opts(Object.fromEntries(s.cues.map((q, i) => [i, callNumber(q, i) + ' · ' + q.name + ' · ' + clock(q.time, true)])), focus)}</select></label>
       <small>${esc([...new Set(s.cues[focus].layers.map((l) => l.effect))].join(' · ') || 'No layers')} · Select a cue to position a custom fault.</small></div>
       <h3>Patch coverage</h3>${modeTable(banks)}
       <small>Slot totals cover all units in each mode. Fixed includes shutter gates. Lux fits count fixtures with an active calibration. Tests use a separate copy of the show.</small>`;
      return;
    }
    const res = r.result;
    main.innerHTML = `<div class="rl-line"><strong>${num(res.frames)} frames</strong><span>${esc(res.signal)} · ${res.preparationFrames ? 'Prepared' : 'Cold start'}</span><span>p99 · ${res.p99Ms.toFixed(2)} ms</span><button class="rl-link" id="rl-worst">Slowest · ${duration(r.worst)} at ${showTime(r.peakMs)} ↗</button></div>
   <div class="rl-tabs">${Object.entries(tabs)
     .map(([k, v]) => `<button data-tab="${k}" aria-pressed="${tab === k}">${v}</button>`)
     .join('')}</div>
   ${tab === 'timing' ? timingView(r, focus, ready, rig.value === 'current' && !!locate) : inspect(r, tab, focus)}`;
    const cycle = selectedCycle();
    if (tab === 'timing' && cycle) {
      preview ??= samplePreview(show(), patch);
      preview.display(main, cycle, frames.get(cycle.tick));
    }
    const tr = main.querySelector<HTMLElement>('tr[aria-selected="true"]');
    if (tr) tr.closest('.rl-scroll')!.scrollTop = Math.max(0, tr.offsetTop - 72);
  }
  function reset() {
    preview?.destroy();
    preview = undefined;
    frames.clear();
    ready = false;
    report = undefined;
    status.className = '';
    status.textContent = patch.valid ? '' : patch.errors[0];
    tab = 'cues';
    display();
  }
  function configure() {
    const k = val('kind'),
      s = show(),
      defaults = defaultFaults(s, patch),
      d = defaults[0],
      t = el('target');
    if (!patch.valid || !d) {
      t.textContent = 'Enable a fixture in a valid patch.';
      go.disabled = true;
      return;
    }
    if (k === 'auto' || k === 'none') {
      t.innerHTML =
        k === 'none'
          ? '<p>Run the clean decoder and blackout checks only.</p>'
          : `<p>${defaults.length} isolated faults · ${d.duration * 25} ms</p><p>U${d.universe} at ${clock(d.start / 40, true)} · Hold the last frame, cut signal and delay delivery by ${d.delay * 25} ms.</p><p>Fixture ${d.fixture} · Simulate power loss${defaults.length === 5 ? ' and freeze the motor at its first movement' : ''}.</p>`;
      return;
    }
    const single = k === 'stuck' || k === 'offline';
    const choices = Object.fromEntries(
      patch.rows.flatMap((r, i) => (r.fixture.enabled ? [[i + 1, i + 1 + ' · ' + r.fixture.name]] : [])),
    );
    t.innerHTML =
      (single
        ? `<label>Fixture<select id="rl-unit">${opts(choices, d.fixture)}</select></label>`
        : `<label>Universe<select id="rl-universe">${opts(Object.fromEntries(patch.universes.map((u) => [u, 'U' + u])), d.universe)}</select></label>`) +
      (k === 'channel'
        ? numberBox('slot', 'DMX slot', 1, 512, d.channel) + numberBox('byte', 'Stuck value', 0, 255, 0)
        : '') +
      (k === 'delay' ? numberBox('lag', 'Delay in ms', 25, 5000, 100, 25) : '') +
      numberBox(
        'at',
        'Start in ms',
        25,
        Math.ceil(s.duration * 40) * 25 - 50,
        focus ? Math.ceil(s.cues[focus].time * 40) * 25 : d.start * 25,
        25,
      ) +
      numberBox('length', 'Duration in ms', 25, 60000, d.duration * 25, 25);
  }
  function clearFiles() {
    for (const k of ['capture', 'meter', 'markers', 'baseline']) el<HTMLInputElement>(k).value = '';
    baseline = undefined;
    el('clear').hidden = true;
  }
  function load() {
    clearFiles();
    input =
      rig.value === 'current'
        ? { plan: { mode: 'timeline', sensitivity: audio.sensitivity, show: saved, audio: 'clock' } }
        : exampleInput(rig.value as Exclude<LabRig, 'current'>);
    patch = buildPatch(show().fixtures);
    el('count').textContent =
      `${num(patch.rows.length)} fixtures · ${num(patch.universes.length)} universes · ${num(patch.channels)} slots`;
    focus = 0;
    go.disabled = !patch.valid;
    configure();
    reset();
  }
  function choose(i: number, selector?: string) {
    focus = i;
    ready = false;
    tab = 'cues';
    const field = el<HTMLInputElement>('at');
    // Browsing a completed report must never retime the next fault.
    if (field && !report) field.value = String(Math.max(25, Math.ceil(show().cues[i].time * 40) * 25));
    display();
    if (selector) moveFocus(selector);
  }
  function moveFocus(selector: string) {
    const target = main.querySelector<HTMLElement>(selector);
    if (!target) return;
    target.focus({ preventScroll: true });
    const { top, bottom } = target.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    if (top < bounds.top + 56 || bottom > bounds.bottom) {
      if (target.closest('.rl-tabs')) main.scrollIntoView({ block: 'start' });
      else target.scrollIntoView({ block: 'center' });
    }
  }
  function timing(which: 'ready' | 'full' | 'cue', selector: string) {
    if (!report) return;
    tab = 'timing';
    ready = which === 'ready';
    const t = report.result.timing;
    if (which !== 'cue') focus = (ready ? t.slowestReady : t.slowest).cue - 1;
    display();
    moveFocus(selector);
  }
  async function run() {
    if (abort) {
      stop();
      reset();
      status.textContent = 'Test cancelled';
      return;
    }
    const spec = val('kind'),
      defaults = defaultFaults(show(), patch);
    const number = (k: string, fallback: number) => {
      const field = el<HTMLInputElement>(k);
      if (!field) return fallback;
      if (!field.checkValidity())
        throw Error('Check ' + field.parentElement!.textContent?.trim() + ' · ' + field.validationMessage);
      return Number(field.value);
    };
    const f = defaults[0];
    const faults: LabFault[] =
      spec === 'none'
        ? []
        : spec === 'auto'
          ? defaults
          : [
              {
                ...f,
                kind: spec as FaultKind,
                start: number('at', 0) / 25,
                duration: number('length', 0) / 25,
                fixture: number('unit', f.fixture),
                universe: number('universe', f.universe),
                channel: number('slot', 1),
                value: number('byte', 0),
                delay: number('lag', 100) / 25,
              },
            ];
    const capture = file('capture'),
      meter = file('meter'),
      markers = file('markers');
    if (markers && markers.size > 1024 * 1024) throw Error('Choose a marker JSON up to 1 MiB.');
    if (capture && capture.size > 16 * 1024 * 1024) throw Error('Choose a capture up to 16 MiB.');
    if (meter && meter.size > 1024 * 1024) throw Error('Choose a meter CSV up to 1 MiB.');
    const sync = capture
      ? {
          protocol: val('proto') as 'artnet' | 'sacn',
          firstUniverse: number('first', 0),
          startMs: number('offset', 0),
        }
      : undefined;
    reset();
    const job = (abort = new AbortController());
    const live = () => !job.signal.aborted && root.isConnected && dialog.open;
    setup.disabled = rig.disabled = true;
    go.textContent = 'Cancel test';
    bar.hidden = false;
    bar.value = 0;
    status.textContent = val('startup') === 'prepared' ? 'Preparing opening transitions on a separate player…' : 'Preparing isolated test…';
    const fail = (e: unknown) => {
      if (live()) {
        stop();
        error(e);
      }
    };
    try {
      const request: LabRequest = {
        input:
          rig.value === 'current'
            ? await prepareRig(saved, audio, job.signal, (p) => (bar.value = p))
            : { ...input },
        faults,
      };
      request.input.prepare = val('startup') === 'prepared';
      if (capture && sync) request.capture = { ...sync, file: await capture.arrayBuffer() };
      if (meter) request.meterCsv = await meter.text();
      if (markers) request.markers = JSON.parse(await markers.text());
      if (!live()) return;
      bar.value = 0;
      worker = new Worker(new URL('./rigLab.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = (e) => fail(e.message || 'Lab worker unavailable');
      worker.onmessage = ({ data }) => {
        if (!live()) return;
        if (data.error) return fail(data.error);
        if (!data.report) {
          bar.value = data.progress;
          status.textContent = 'Decoding receiver frames · ' + Math.floor(bar.value * 100) + '%';
          return;
        }
        stop();
        frames = data.frames;
        const r: LabReport = (report = data.report);
        status.className = r.flags.length ? 'rl-red' : r.review.length ? 'rl-warn' : 'rl-ok';
        status.textContent = [
          r.flags.length ? 'Discrepancy' : r.review.length ? 'Review' : 'Checks passed',
          ...r.flags,
          ...r.review,
        ].join(' · ');
        if (rig.value === 'current' && saved.beatSha256 && r.result.signal === 'clock') {
          if (!r.flags.length) status.className = 'rl-warn';
          status.append(' · Beat grid only. Reattach the matching recording to check music response.');
        }
        if (r.unused || r.result.mismatches.length) {
          const button = document.createElement('button');
          button.id = 'rl-coverage';
          button.className = 'rl-link';
          button.textContent = 'Review channels';
          status.append(' · ', button);
        }
        tab =
          r.result.mismatches.some(m => m.accent) ? 'gear' : capture || meter
            ? 'bench'
            : markers
              ? 'music'
              : spec !== 'auto' && spec !== 'none'
                ? 'faults'
                : 'cues';
        display();
        // On narrow screens the setup form fills the first viewport.
        if (main.getBoundingClientRect().top > innerHeight - 160)
          main.scrollIntoView({ block: 'start' });
      };
      worker.postMessage(request);
    } catch (e) {
      fail(e);
    }
  }
  root.onchange = async (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rl-rig') {
      load();
      return;
    }
    if (t.id === 'rl-pick') {
      choose(+t.value, '#rl-pick');
      return;
    }
    if (t.id === 'rl-cycle') {
      focus = +t.value;
      timing('cue', '#rl-cycle');
      return;
    }
    if (t.closest('#rl-bytes')) return;
    if (t.type === 'file') el('clear').hidden = false;
    if (t.id === 'rl-baseline') {
      const b = file('baseline');
      baseline = undefined;
      compare();
      if (!b) return;
      try {
        if (b.size > 16 * 1024 * 1024) throw Error('Choose a lab report up to 16 MiB.');
        const base = readBaseline(JSON.parse(await b.text()));
        if (file('baseline') === b) {
          baseline = base;
          compare();
        }
      } catch (e) {
        if (file('baseline') === b) el('compare').textContent = String(e);
      }
      return;
    }
    if (t.id === 'rl-kind') configure();
    if (t.id === 'rl-proto') {
      const a = el<HTMLInputElement>('first');
      a.value = a.min = t.value === 'sacn' ? '1' : '0';
      a.max = t.value === 'sacn' ? '63999' : '32767';
    }
    reset();
  };
  root.onclick = async (e) => {
    const t = e.target as Element,
      b = t.closest<HTMLElement>('button,[data-cue]');
    if (b?.id === 'rl-go') {
      run().catch(error);
      return;
    }
    if (b?.id === 'rl-save' && report)
      download('rig-lab-' + rig.value + '.json', JSON.stringify(report, null, 2));
    if (b?.id === 'rl-example') download('example-meter.csv', exampleMeter, 'text/csv');
    if (b?.id === 'rl-mark-example')
      download(
        'example-markers.json',
        JSON.stringify([{ time: 3.5, scene: 'drop', reason: 'Kick returns' }], null, 2),
      );
    if (b?.id === 'rl-clear') {
      clearFiles();
      reset();
    }
    if (b?.id === 'rl-coverage') {
      tab = 'gear';
      display();
      main.scrollIntoView({ block: 'start' });
      moveFocus('[data-tab="gear"]');
      return;
    }
    if (b?.id === 'rl-worst' || b?.id === 'rl-full') return timing('full', '#rl-full');
    if (b?.id === 'rl-ready') return timing('ready', '#rl-ready');
    if (b?.id === 'rl-inspect') return timing('cue', '#rl-cycle');
    if ((b?.id === 'rl-design' || b?.id === 'rl-rehearse') && locate && rig.value === 'current') {
      const cycle = selectedCycle();
      if (!cycle || !preview) return;
      try {
        await locate(cycle.atMs, saved, b.id === 'rl-rehearse' ? preview.universe() : undefined);
      } catch (e) {
        if (!dialog.open || !root.isConnected) return toast(e, 6200);
        error(e);
        status.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (b?.dataset.tab) {
      tab = b.dataset.tab as LabTab;
      if (tab === 'timing') return timing('full', '[data-tab="timing"]');
      display();
      moveFocus('[data-tab="' + tab + '"]');
    }
    if (b?.dataset.cue) {
      const kind = b.matches('tr') ? 'tr' : '.rl-cut';
      choose(+b.dataset.cue, kind + '[data-cue="' + b.dataset.cue + '"]');
    }
    if (t.closest('#rl-svg')) {
      const rect = el('svg').getBoundingClientRect(),
        time = ((e.clientX - rect.left) / rect.width) * show().duration;
      choose(show().cues.reduce((a, q, i) => (q.time <= time ? i : a), 0));
    }
  };
  root.onkeydown = (e) => {
    const tr = (e.target as HTMLElement).closest<HTMLElement>('tr[data-cue]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      choose(Number(tr.dataset.cue), 'tr[data-cue="' + tr.dataset.cue + '"]');
    }
  };
  load();
}
