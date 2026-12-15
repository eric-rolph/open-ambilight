import { reviewSession, sampleSession } from './consoleSession';
import type { Show } from './model';
import { download, esc } from './ui';

export function sessionTools(local: boolean, docs: string) {
  return `<div class="cv-work">
    <div class="cv-heading"><h3>Console feedback</h3><span>OSC · Read only</span></div>
    <small>Compare Eos cue labels or inspect grandMA3 executors and object values. ${local ? 'Watching reads an existing helper. Stop the helper in its terminal to end any Eos queries.' : 'Live feedback requires the local launcher.'}</small>
    <div class="cv-actions">
      ${local ? '<button class="box" type="button" id="desk-watch">Watch local desk</button>' : ''}
      <button class="box" type="button" id="desk-eos">Eos example</button>
      <button class="box" type="button" id="desk-ma3">grandMA3 example</button>
      <a target="_blank" rel="noopener" href="${docs}console-session.md">Setup guide ↗</a>
    </div>
    <div id="desk-monitor" hidden>
      <div class="cv-actions">
        <button class="box" type="button" id="desk-stop">Close</button>
        <span id="desk-export" hidden><button class="box" type="button" id="desk-save">Save snapshot</button></span>
      </div>
      <strong id="desk-summary"></strong>
      <small>Last observed values only. Label matches do not prove cue identity or playback ownership.</small>
      <div class="cv-discovered" id="desk-rows" style="max-height:250px;overflow:auto"></div>
    </div>
  </div>`;
}

export function wireSession(area: HTMLElement, show: Show) {
  const el = (key: string) => area.querySelector<HTMLButtonElement>('#desk-' + key)!;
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
