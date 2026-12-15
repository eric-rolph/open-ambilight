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
      <a target="_blank" rel="noopener" href="${docs}console-session.md">Setup guide ↗</a>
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
  const transport = area.querySelector<HTMLSelectElement>('#desk-transport')!;
  const refresh = () => {
    const kind = transport.value;
    const tcp = kind === 'length' || kind === 'slip';
    el('prefix-option').hidden = el('range-option').hidden = kind !== 'ma3';
    el('focus-option').hidden = !tcp;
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
      render(sampleSession(show, desk), true);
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
