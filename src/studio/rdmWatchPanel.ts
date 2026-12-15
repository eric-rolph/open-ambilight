import { esc, download } from './ui';
import './rdmWatch.css';
import { exampleTrace, maxTrace, readWatch, watchStatus, type Trace } from './rdmWatch';

type Picker = (options: { multiple: boolean }) => Promise<FileSystemFileHandle[]>;
const picker = () => (window as Window & { showOpenFilePicker?: Picker }).showOpenFilePicker;

export function sensorTools(docs: string) {
  return `<div id="rdm-scope" hidden>
    <div class="cv-heading"><h3>Sensor watch</h3>
      <a href="${docs}rig-discovery.md#sensor-watch" target="_blank" rel="noopener">Local recorder guide ↗</a></div>
    <small>Inspect a local ArtRdm or RDMnet trace. The recorder runs separately. No device commands from Studio.</small>
    <div class="cv-actions">
      <button type="button" class="box" id="rw-demo">Try example</button>
      <button type="button" class="box" id="rw-open">Open trace</button>
      <input type="file" hidden id="rw-file" accept=".jsonl">
      ${picker() ? '<button type="button" class="box" id="rw-follow">Follow local file</button>' : ''}
      <button type="button" class="box" id="rw-stop" hidden>Stop following</button>
      <button type="button" class="box" id="rw-save" hidden>Save copy</button>
    </div>
    <strong id="rw-state" role="status"></strong>
    <div id="rw-graph"></div>
  </div>`;
}

const time = (at: number) => new Date(at).toISOString().slice(11, 19);
function chart(trace: Trace) {
  const { points, start, last, measure, sensor } = trace;
  if (!points.length) return '';
  const good = points.flatMap((p) => (p.value === undefined ? [] : [p.value]));
  const lo = good.length ? Math.min(...good) : 0,
    hi = good.length ? Math.max(...good) : 0;
  const y = (n: number) => (hi === lo ? 35 : 64 - (58 * (n - lo)) / (hi - lo));
  const width = Math.max(last - start, 1);
  const limits = [sensor?.normalMin, sensor?.normalMax].flatMap((n) =>
    n != null && n >= lo && n <= hi
      ? [`<path d="M0 ${y(n)}H800" stroke="#ffc574" stroke-dasharray="4 5"/>`]
      : [],
  );
  let path = '';
  const marks = points.map((p, i) => {
    const x = 5 + (790 * (p.at - start)) / width;
    const title = esc(time(p.at) + ' · ' + (p.error ?? measure(p.value)));
    if (p.value === undefined)
      return `<path d="M${x} 0v70" stroke="#f6959f" stroke-dasharray="3 4" stroke-width="2"><title>${title}</title></path>`;
    const h = y(p.value);
    path += (i && !points[i - 1].error ? ' L' : ' M') + x + ' ' + h;
    return `<circle cx="${x}" cy="${h}" r="3.6" fill="${p.outside ? '#ffc574' : '#7de0ce'}"><title>${title}</title></circle>`;
  });
  const range = good.length ? 'Observed ' + measure(lo) + ' – ' + measure(hi) : 'No values';
  return `<figure><svg viewBox="0 0 800 70" preserveAspectRatio="none" role="img" aria-label="${esc(range)}">
    ${limits.join('')}<path d="${path}" stroke="#7de0ce" stroke-width="2" fill="none"/>${marks.join('')}</svg>
    <figcaption><span>${time(start)}</span><span>${esc(range)}</span><span>${time(last)}</span></figcaption></figure>`;
}

function graph(trace: Trace) {
  const { points, sensor, measure } = trace;
  const last = points.at(-1);
  const status = last?.value === undefined ? 'No reading' : measure(last.value);
  const events = points.flatMap((p) => {
    const note = [p.error, p.recovered ? 'Signal recovered' : '', p.outside ? 'Outside reported range' : '']
      .filter(Boolean)
      .join(' · ');
    return note
      ? [
          `<small>${time(p.at)} · ${esc(note)}${p.value === undefined ? '' : ' · ' + esc(measure(p.value))}</small>`,
        ]
      : [];
  });
  const color = last?.outside || last?.error ? '#ffc574' : '#d2dcef';
  const recoveries = points.filter((p) => p.recovered).length;
  return `<div class="cv-heading"><b>${esc(sensor?.description || 'Sensor')} · ${esc(trace.target)}</b>
    <strong style="color:${color}">Last sample · ${esc(status)}</strong></div>
    <small>${esc(trace.route)} · ${new Date(trace.start).toISOString().slice(0, 10)} UTC · ${points.length}/${trace.samples} samples</small>
    ${chart(trace)}
    <small>${esc(trace.limits)}</small>
    <p>${points.filter((p) => p.outside).length} outside reported range · ${points.filter((p) => p.error).length} missed · ${recoveries} ${recoveries === 1 ? 'recovery' : 'recoveries'}</p>
    <div class="rw-events">${events.reverse().join('')}</div>`;
}

export function wireSensor(area: HTMLElement) {
  // The outer tab container survives navigation. Pin callbacks to this panel only.
  const container = area.querySelector<HTMLElement>('#rdm-scope')!;
  const launcher = area.querySelector<HTMLElement>('#cv-watch')!;
  const el = (id: string) => container.querySelector<HTMLElement>('#' + id)!;
  const panel = container,
    state = el('rw-state'),
    output = el('rw-graph');
  const input = el('rw-file') as HTMLInputElement;
  let generation = 0;
  let trace: Trace | undefined;
  function stop() {
    generation++;
    el('rw-stop').hidden = true;
    if (trace) state.textContent = watchStatus(trace, false);
    return generation;
  }
  function show(next: Trace, follow = false) {
    state.textContent = watchStatus(next, follow);
    state.classList.toggle(
      'rw-warning',
      /Stale|Missing|Check clock|target changed|incomplete/.test(state.textContent),
    );
    if (trace?.full !== next.full) output.innerHTML = graph(next);
    trace = next;
    el('rw-save').hidden = false;
  }
  function error(e: unknown) {
    stop();
    trace = undefined;
    output.replaceChildren();
    el('rw-save').hidden = true;
    state.classList.add('rw-warning');
    state.textContent = e instanceof Error ? e.message : 'Unable to open trace.';
  }
  async function read(file: File, follow = false) {
    if (file.size > maxTrace) throw Error('Choose a trace up to 512 KiB.');
    return readWatch(await file.text(), follow);
  }
  launcher.onclick = () => {
    panel.hidden = !panel.hidden;
    launcher.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) stop();
    else panel.scrollIntoView({ block: 'nearest' });
  };
  el('rw-demo').onclick = () => {
    stop();
    show(readWatch(exampleTrace()));
  };
  el('rw-open').onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const run = stop();
    try {
      const next = await read(file);
      if (generation === run) show(next);
    } catch (e) {
      if (generation === run) error(e);
    }
  };
  el('rw-save').onclick = () => {
    if (trace) download('Sensor trace.jsonl', trace.full, 'application/x-ndjson');
  };
  el('rw-stop').onclick = stop;
  el('rw-follow')?.addEventListener('click', async () => {
    const run = stop();
    try {
      const [handle] = await picker()!.call(window, { multiple: false });
      if (generation !== run) return;
      el('rw-stop').hidden = false;
      let previous = '';
      const active = () =>
        generation === run && panel.isConnected && !panel.hidden && panel.closest('dialog')?.open;
      while (active()) {
        const next = await read(await handle.getFile(), true);
        if (!active()) return;
        if (!next.full.startsWith(previous))
          throw Error('The trace was replaced. Select it again to follow.');
        previous = next.full;
        show(next, true);
        if (next.finished) {
          stop();
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
      }
    } catch (e) {
      if (generation === run && !(e instanceof DOMException && e.name === 'AbortError')) error(e);
    }
  });
}
