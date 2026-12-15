import { replacePage } from './executorDesign';
import type { Executor, ExecutorFrame } from './executors';
import type { Show } from './model';
import { playbackClaims } from './playbackTracking';
import { attributeLabel, rowAttributes } from './tracking';
import { openTracking } from './trackingPanel';
import { byId, dialog, esc, icon, open, toast } from './ui';
import './playbackTracking.css';

export function openPlaybackTracking(
  show: Show, x: Executor, step: number, sample: () => ExecutorFrame[], save: (next: Show) => void,
) {
  const enabled = x.trackingPriority !== undefined;
  const moves = x.steps.reduce((n, q) =>
    n + Object.values(q.tracking ?? {}).reduce((k, row) => k + rowAttributes(row).length, 0), 0);
  const scope = 'Playback ' + x.slot + ' · ' + x.name;
  const hasAsserts = show.take?.some(e => e.executor === x.id && e.action === 'assert');
  open('Playback tracking', `<div id="pt">
    <header><div><strong>${esc(scope)}</strong>
      <p>${x.steps.length} steps · ${moves} stored moves · ${enabled ? 'Tracking' : 'Snapshot mix'}</p></div>
      <label>Priority <input id="pt-priority" type="number" min="0" max="100" step="1" required value="${x.trackingPriority ?? 50}"></label>
    </header>
    <p>${enabled ? 'Each step plays only its tracked attributes.' :
      'Saving your first move switches this playback to tracking. Its original layer snapshots stay stored and stop playing.'}
      Higher priority wins. At equal priority, the most recent move wins. Assert reclaims carried values on GO’s current step.</p>
    <div class="pt-tools">
      <button class="primary" id="pt-edit">${icon('Rows3',15)} Program moves</button>
      ${enabled ? '<button id="pt-save">Save priority</button><button id="pt-remove">Restore snapshots</button>' : ''}
    </div>
    <div class="pt-tools"><h3>Active claims</h3><button id="pt-refresh">${icon('RotateCcw',14)} Refresh</button></div>
    <p>Sampled across all pages, strongest claim first. Faders and fades can reveal the values underneath. A release returns control to the next claim or the stage mix.</p>
    <div id="pt-list"></div>
    <p>Saving stops running playbacks. Gobo artwork is preview only.</p>
  </div>`);
  const priority = byId<HTMLInputElement>('pt-priority');
  function commit(next: Executor) { save(replacePage(show, [next])); }
  byId('pt-edit').onclick = () => {
    if (!priority.reportValidity()) return;
    const value = priority.valueAsNumber;
    const selected = Object.keys(x.steps[step].tracking ?? {})[0];
    try {
      openTracking({ ...show, cues: x.steps, duration: 86400 }, step, selected,
        steps => commit({ ...x, trackingPriority: value, steps }), scope);
    } catch (e) { toast(e); }
  };
  if (enabled) {
    byId('pt-save').onclick = () => {
      if (!priority.reportValidity()) return;
      commit({ ...x, trackingPriority: priority.valueAsNumber });
      dialog.close();
    };
    byId('pt-remove').onclick = () => {
      if (hasAsserts) return toast('Remove Assert events for this playback in the event list first.');
      if (moves && !confirm('Remove ' + moves + ' stored tracking moves from ' + scope + ' and restore its layer snapshots?')) return;
      const next = structuredClone(x);
      delete next.trackingPriority;
      for (const q of next.steps) delete q.tracking;
      commit(next);
      dialog.close();
    };
  }
  function refresh() {
    const claims = playbackClaims(sample());
    const rows: string[] = [];
    let count = 0;
    for (const f of show.fixtures) {
      const list = claims.get(f.id);
      if (!list) continue;
      for (const c of list.reverse()) {
        if (++count > 300) continue;
        const owner = c.bus.x;
        rows.push(`<tr class="${owner.id === x.id ? 'pt-selected' : ''}">
          <td>${esc(f.name)}</td><td>${esc(attributeLabel(c.attr))}</td>
          <td>${owner.slot} · ${esc(owner.name)}</td><td>S${c.source + 1}</td>
          <td>P${owner.trackingPriority}</td><td>${c.to === undefined ? 'Releasing' : Math.round(c.frame.level * 100) + '%'}</td></tr>`);
      }
    }
    byId('pt-list').innerHTML = count ? `<table><thead><tr><th>Fixture</th><th>Attribute</th><th>Playback</th><th>Source</th><th>Priority</th><th>Fader</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table>${count > 300 ? '<p>Showing the first 300 of ' + count + ' claims.</p>' : ''}`
      : '<p>No active tracking playbacks. Press GO on a programmed playback to inspect its claims.</p>';
  }
  byId('pt-refresh').onclick = refresh;
  refresh();
}
