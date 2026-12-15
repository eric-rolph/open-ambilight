import { hostReader, patchReader, readDeskFile, compareHostObservation, compareDeskPatch } from './consoleHost';
import { observerCommand, reviewSession, sampleSession } from './consoleSession';
import type { Show } from './model';
import { download, esc } from './ui';

export function sessionTools(local: boolean, docs: string) {
  return `<div class="cv-work">
    <div class="cv-heading"><h3>Console feedback</h3><span>OSC · Read only</span></div>
    <small>Inspect Eos cues and selected parameters, or monitor grandMA3 executor inputs and object feedback. ${local ? 'Watching reads an existing helper. Stop the helper in its terminal to end any Eos queries.' : 'Live feedback requires the local launcher.'}</small>
    <div class="cv-actions">
      ${local ? '<button class="box" type="button" id="desk-watch">Watch local desk</button>' : ''}
      <button class="box" type="button" id="desk-configure" aria-expanded="false" aria-controls="desk-options">Set up observer</button>
      <button class="box" type="button" id="desk-eos">Eos example</button>
      <button class="box" type="button" id="desk-ma3">grandMA3 example</button>
      <button class="box" type="button" id="desk-host-open" aria-expanded="false" aria-controls="desk-host">grandMA3 capture</button>
      <a target="_blank" rel="noopener" href="${docs}console-session.md">Setup guide ↗</a>
    </div>
    <div id="desk-host" hidden>
      <small>Run the Lua component on a held grandMA3 look. Choose one universe or all patched universes. The desk reads them in sequence. Missing grants stay visible.</small>
      <div class="cv-actions">
        <label>Desk universe<input type="number" min="1" max="1024" value="1" id="desk-universe"></label>
        <button type="button" class="box" id="desk-plugin">Download Lua</button>
        <button type="button" class="box" id="desk-whole">Whole patch Lua</button>
        <button type="button" class="box" id="desk-load">Read desk JSON</button>
        <input type="file" id="desk-file" accept=".json" hidden>
      </div>
      <div id="desk-context" style="white-space:pre-line" aria-live="polite"></div>
      <div id="desk-compare" hidden>
        <div class="cv-actions">
          <label>Studio cue<select id="desk-cue" style="display:block;max-width:min(260px,58vw)"></select></label>
          <label>Cue position %<input id="desk-position" type="number" value="50" min="0" max="100"></label>
          <button type="button" class="box" id="desk-preview">Compare slots</button>
          <button type="button" class="box" id="desk-report" disabled>Save comparison</button>
        </div>
        <small>Use the same universe number before routing. Studio samples the cue with demo analysis. Check cue alignment, held values and live overrides separately.</small>
        <div id="desk-difference" class="cv-discovered" style="max-height:250px;overflow:auto"></div>
      </div>
    </div>
    <div id="desk-options" hidden>
      <div class="cv-actions">
        <label>Desk connection
          <select id="desk-transport">
            <option value="length">Eos TCP · 1.0 length</option>
            <option value="slip">Eos TCP · 1.1 SLIP</option>
            <option value="udp">Eos UDP · Passive</option>
            <option value="ma3">grandMA3 UDP · Passive</option>
          </select>
        </label>
        <label>Desk IPv4<input id="desk-source" maxlength="15" style="width:134px" value="127.0.0.1"></label>
        <label>Local IPv4<input id="desk-bind" maxlength="15" style="width:134px" value="127.0.0.1"></label>
        <label><span id="desk-side">Desk port</span><input id="desk-port" inputmode="numeric" maxlength="5" value="3032"></label>
        <label id="desk-prefix-option" hidden>OSC prefix<input id="desk-prefix" maxlength="48" placeholder="Optional"></label>
        <label id="desk-range-option" hidden>Fader range<input id="desk-range" maxlength="10" inputmode="numeric" placeholder="Raw"></label>
      </div>
      <label id="desk-focus-option"><input type="checkbox" id="desk-focus"> Subscribe to pan and tilt feedback</label>
      <div id="desk-patch-option">
        <label><input type="checkbox" id="desk-patch"> Read one channel part every 5 seconds</label>
        <div id="desk-patch-inputs" hidden><div class="cv-actions">
          <label>Channel<input id="desk-channel" inputmode="numeric" maxlength="6" value="1"></label>
          <label>Part (0 for base)<input id="desk-part" inputmode="numeric" maxlength="4" value="1"></label>
        </div><small>Compare desk addresses before routing. Includes Augment3d data when available.</small></div>
      </div>
      <small id="desk-hint"></small>
      <div class="cv-actions"><button type="button" class="box" id="desk-copy">Copy command</button>
        <small>Run in the repository folder. Ctrl+C stops the helper.</small>
      </div>
      <code id="desk-command" style="display:block;user-select:all"></code>
    </div>
    <div id="desk-monitor" hidden>
      <div class="cv-actions">
        <button class="box" type="button" id="desk-stop">Close</button>
        <span id="desk-export" hidden><button class="box" type="button" id="desk-save">Save snapshot</button></span>
      </div>
      <strong id="desk-summary"></strong>
      <small>Last observed values only. Inputs do not confirm playback. Parameter replies carry no fixture ID.</small>
      <div class="cv-discovered" id="desk-rows" style="max-height:250px;overflow:auto"></div>
    </div>
  </div>`;
}

export function wireSession(area: HTMLElement, show: Show) {
  const el = (key: string) => area.querySelector<HTMLButtonElement>('#desk-' + key)!;
  const config = el('options'),
    open = el('configure'),
    copy = el('copy'),
    command = el('command');
  const input = (id: string) => area.querySelector<HTMLInputElement>('#desk-' + id)!;
  const host = el('host'),
    toggle = el('host-open'),
    context = el('context'),
    diff = el('difference'),
    compare = el('compare'),
    report = el('report'),
    cue = area.querySelector<HTMLSelectElement>('#desk-cue')!;
  let observed: ReturnType<typeof readDeskFile> | undefined;
  let revision = 0;
  const clearReport = () => {
    diff.replaceChildren();
    report.disabled = true;
    report.onclick = null;
  };
  toggle.onclick = () => {
    host.hidden = !host.hidden;
    toggle.setAttribute('aria-expanded', String(!host.hidden));
    if (!host.hidden && !cue.options.length) {
      cue.replaceChildren(...show.cues.map((c, i) => new Option(i + 1 + ' · ' + c.name, String(i))));
      const first = show.fixtures.find((f) => f.dmxUniverse >= 1 && f.dmxUniverse <= 1024);
      input('universe').value = String(first?.dmxUniverse ?? 1);
    }
  };
  el('plugin').onclick = () => {
    try {
      const u = input('universe').valueAsNumber;
      download('Desk observation U' + u + '.lua', hostReader(u), 'text/plain;charset=utf-8');
    } catch (e) {
      context.textContent = (e as Error).message;
      compare.hidden = true;
      clearReport();
    }
  };
  el('load').onclick = () => input('file').click();
  el('whole').onclick = () => {
    try {
      download('Desk patch.lua', patchReader(show), 'text/plain;charset=utf-8');
    } catch (e) {
      context.textContent = (e as Error).message;
      compare.hidden = true;
      clearReport();
    }
  };
  input('file').onchange = async () => {
    const file = input('file').files?.[0];
    input('file').value = '';
    if (!file) return;
    const current = ++revision;
    observed = undefined;
    clearReport();
    compare.hidden = true;
    context.textContent = 'Reading desk observation…';
    try {
      if (file.size > 2 * 1024 * 1024) throw Error('Desk observation files are limited to 2 MiB.');
      const data = JSON.parse(await file.text());
      if (current !== revision) return;
      observed = readDeskFile(data);
      const c = observed.context;
      const label = 'samples' in observed ? 'Patch · ' + observed.samples.size + ' requested' :
        'Desk U' + observed.universe;
      context.textContent = [
        label + ' · ' + [c.host, c.subtype, c.build, c.showStatus].filter(Boolean).join(' · '),
        'DataPool ' + (c.pool || '—') + ' · Page ' + (c.page || '—'),
        'Selected sequence ' + (c.sequence || '—') + ' · Last activated cue ' + (c.currentCue || '—'),
        'samples' in observed ? [...observed.samples.values()].filter(s=>s.length===512).length +
          ' complete universes. Compare to identify gaps and changes.' : observed.slots.length
          ? '512 observed slot values. Choose the corresponding Studio cue.'
          : 'Desk values unavailable. Check the universe grant.',
      ].join('\n');
      compare.hidden = 'slots' in observed && observed.slots.length === 0;
    } catch (e) {
      if (current === revision)
        context.textContent =
          e instanceof SyntaxError ? 'Invalid JSON. Check the host export.' : (e as Error).message;
    }
  };
  cue.onchange = clearReport;
  input('position').oninput = clearReport;
  el('preview').onclick = () => {
    clearReport();
    if (!observed) return;
    try {
      if ('samples' in observed) {
        const result = compareDeskPatch(show,observed,Number(cue.value),input('position').valueAsNumber/100);
        const title = document.createElement('strong');
        title.textContent = result.compared + ' of ' + result.expected + ' patch universes compared · ' +
          result.totalDifferences.toLocaleString() + ' slot differences · ' + result.unpatched + ' unpatched';
        diff.append(title);
        const issues = result.rows.filter(row=>row.status!=='Compared' || row.differences.length);
        const select = document.createElement('select');
        select.setAttribute('aria-label','Universe to inspect');
        select.style.maxWidth='100%';
        const details = document.createElement('div');
        for (const r of issues) select.add(new Option('U' + r.universe + ' · ' +
          (r.status==='Compared' ? r.differences.length + ' differences' : r.status),String(r.universe)));
        if (issues.length) {
          diff.append(document.createElement('br'),select,details);
          const draw = () => {
            const r = issues[select.selectedIndex];
            details.replaceChildren();
            if (r.status!=='Compared') {
              details.textContent = r.status === 'Outside patch' ? 'Desk universe outside this Studio patch.' :
                'No complete values. Check the console grant and the patch revision.';
              return;
            }
            for (const [slot,studio,desk] of r.differences) {
              const span = r.spans.find(s=>s.first<=slot && s.last>=slot);
              const line = document.createElement('div');
              line.textContent = 'U' + r.universe + '.' + slot + ' · ' + (span?.fixture ?? 'Unpatched') +
                ' · Desk ' + desk + ' · Studio ' + studio;
              details.append(line);
            }
          };
          select.onchange = draw;
          draw();
        }
        report.disabled = false;
        report.onclick = () => download('Desk patch comparison.json', JSON.stringify(result));
        return;
      }
      const result = compareHostObservation(
        show,
        observed,
        Number(cue.value),
        input('position').valueAsNumber / 100,
      );
      const count = result.differences.length;
      const summary = document.createElement('strong');
      summary.textContent =
        count +
        ' of 512 slots differ · ' +
        result.patched +
        ' patched · ' +
        result.unpatchedDifferences +
        ' differences outside the patch';
      diff.append(summary);
      for (const item of result.differences) {
        const line = document.createElement('div');
        line.textContent =
          'Slot ' + item.slot + ' · ' + item.fixture + ' · Desk ' + item.desk + ' · Studio ' + item.studio;
        diff.append(line);
      }
      report.disabled = false;
      report.onclick = () =>
        download('Desk comparison U' + result.universe + '.json', JSON.stringify(result, null, 2));
    } catch (e) {
      diff.textContent = (e as Error).message;
    }
  };
  const transport = area.querySelector<HTMLSelectElement>('#desk-transport')!;
  const refresh = () => {
    const kind = transport.value;
    const tcp = kind === 'length' || kind === 'slip';
    el('prefix-option').hidden = el('range-option').hidden = kind !== 'ma3';
    el('focus-option').hidden = !tcp;
    el('patch-option').hidden = !tcp;
    const patch = tcp && input('patch').checked;
    el('patch-inputs').hidden = !patch;
    el('side').textContent = tcp ? 'Desk port' : 'Local port';
    el('hint').textContent = tcp
      ? 'Match Eos framing and port. Running this command opens TCP and requests ping, version and session data.'
      : 'Match the console’s OSC destination to this computer. No messages are sent to the desk.';
    copy.textContent = 'Copy command';
    try {
      command.textContent = observerCommand({
        transport: kind,
        source: input('source').value,
        bind: input('bind').value,
        port: input('port').value,
        focus: tcp && input('focus').checked,
        patch: patch ? { channel: input('channel').value, part: input('part').value } : undefined,
        prefix: input('prefix').value,
        faderRange: input('range').value,
      });
      copy.disabled = false;
    } catch (error) {
      command.textContent = (error as Error).message;
      copy.disabled = true;
    }
  };
  open.onclick = () => {
    config.hidden = !config.hidden;
    open.setAttribute('aria-expanded', String(!config.hidden));
    if (!config.hidden) refresh();
  };
  config.oninput = refresh;
  transport.onchange = () => {
    input('port').value =
      ({ length: '3032', slip: '3037' } as Record<string, string>)[transport.value] ?? '8099';
    input('focus').checked = false;
    input('patch').checked = false;
    refresh();
  };
  copy.onclick = async () => {
    const text = command.textContent;
    if (text && !copy.disabled) {
      try {
        await navigator.clipboard.writeText(text);
        if (text === command.textContent) copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Select the command to copy';
      }
    }
  };
  const monitor = el('monitor'),
    rows = el('rows'),
    summary = el('summary'),
    stop = el('stop'),
    save = el('save'),
    snapshot = el('export'),
    watch = el('watch');
  let active: AbortController | undefined, timer: number | undefined;
  const reset = () => {
    active?.abort();
    active = undefined;
    window.clearTimeout(timer);
    monitor.hidden = true;
    rows.replaceChildren();
    snapshot.hidden = true;
    save.onclick = null;
    if (watch) watch.disabled = false;
  };
  stop.onclick = reset;
  const render = (data: unknown, example: boolean) => {
    const report = reviewSession(show, data);
    summary.textContent = (example ? 'Example · ' : '') + report.summary;
    rows.innerHTML = report.lines
      .map(
        (r) =>
          `<div><b>${r.issue ? 'Review · ' : ''}${esc(r.label)}</b><small>${esc(r.detail)}</small></div>`,
      )
      .join('');
    snapshot.hidden = example;
    if (!example) {
      const capturedAt = new Date().toISOString();
      save.onclick = () =>
        download('Desk OSC.json', JSON.stringify({ ...(data as object), capturedAt }, null, 2));
    }
  };
  for (const desk of ['eos', 'ma3'] as const)
    el(desk).onclick = () => {
      reset();
      monitor.hidden = false;
      stop.textContent = 'Close';
      const demo = sampleSession(show, desk);
      if (demo.stream) {
        demo.stream.watchPatch = { channel: 17, part: 1 };
        demo.patch = {
          channel: 17, part: 1, uid: '00000000-0000-0000-0000-000000000017', index: -1,
          label: 'Example wash', manufacturer: 'Studio', model: 'Example RGBW', start: 513,
          end: 516, intensity: 0, partCount: 1, ageMs: 190,
          position: { xyz: [3, 1, 6], orientation: [10, 20, 0], fpe: 1 },
        };
      }
      render(demo, true);
    };
  if (watch)
    watch.onclick = () => {
      reset();
      const controller = (active = new AbortController());
      document.addEventListener('visibilitychange', reset, { signal: controller.signal });
      window.addEventListener('pagehide', reset, { signal: controller.signal });
      monitor.hidden = false;
      watch.disabled = true;
      stop.textContent = 'Stop watching';
      summary.textContent = 'Reading the local helper…';
      const current = () =>
        active === controller && monitor.isConnected && monitor.closest('dialog')?.open && !document.hidden;
      const poll = async () => {
        if (!current()) {
          if (active === controller) reset();
          return;
        }
        const timeout = window.setTimeout(() => controller.abort(), 1800);
        try {
          const res = await fetch('http://127.0.0.1:5209/api/console-session', {
            cache: 'no-store',
            redirect: 'error',
            signal: controller.signal,
          });
          if (!res.ok) throw Error();
          const data = await res.json();
          if (!current()) {
            if (active === controller) reset();
            return;
          }
          render(data, false);
          timer = window.setTimeout(poll, 500);
        } catch {
          if (active !== controller) return;
          reset();
          monitor.hidden = false;
          stop.textContent = 'Close';
          summary.textContent =
            'Feedback unavailable. Check scripts/console_session.py and the setup guide, then try again.';
        } finally {
          window.clearTimeout(timeout);
        }
      };
      void poll();
    };
}
