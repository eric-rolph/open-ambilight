import { replacePage } from './executorDesign';
import type { ClaimTarget, Executor, ExecutorFrame } from './executors';
import type { Show } from './model';
import { playbackClaims } from './playbackTracking';
import { editPlaybackRules } from './playbackRulePanel';
import { labelPriority } from './playbackRules';
import { attributeLabel, rowAttributes, trackLabel, trackedSources, type Instruction } from './tracking';
import { byId, dialog, esc, icon, open, toast } from './ui';
import './playbackTracking.css';

export function openPlaybackTracking(
  show: Show,
  x: Executor,
  step: number,
  sample: () => ExecutorFrame[],
  save: (next: Show) => void,
  readOnly = false,
  reclaim?: (target: ClaimTarget, expectedStep: number) => boolean,
  recording = false,
) {
  const enabled = x.trackingPriority !== undefined;
  const moves = x.steps.reduce(
    (n, q) => n + Object.values(q.tracking ?? {}).reduce((k, row) => k + rowAttributes(row).length, 0),
    0,
  );
  const scope = 'Playback ' + x.slot + ' · ' + x.name;
  const hasAsserts = show.take?.some((e) => e.executor === x.id && (e.action === 'assert' || e.action === 'reclaim'));
  open(
    'Playback tracking',
    `<div id="pt">
    <header><div><strong>${esc(scope)}</strong>
      <p>${x.steps.length} ${x.steps.length === 1 ? 'step' : 'steps'} · ${moves} stored ${moves === 1 ? 'move' : 'moves'} · ${enabled ? 'Tracking' : 'Snapshot mix'}</p></div>
      <label>Priority <input id="pt-priority" type="number" min="0" max="100" step="1" required value="${x.trackingPriority ?? 50}" ${readOnly ? 'disabled' : ''}></label>
    </header>
    <p>${
      enabled
        ? 'Each step plays only its tracked attributes.'
        : 'Saving your first move switches this playback to tracking. Its original layer snapshots stay stored and stop playing.'
    }
      Assert on a running playback reclaims values without advancing.</p>
    <section id="pt-rules" aria-label="Playback rules"></section>
    ${x.exclusive ? `<p class="pt-exclusive">Exclusive group ${x.exclusive} · GO releases other playbacks in this group. Click the playback name to change its group.</p>` : ''}
    <div class="pt-tools" id="pt-actions">
      <button class="primary" id="pt-edit">${icon('Rows3', 15)} Program moves</button>
      ${enabled ? '<button id="pt-save">Save rules</button><button id="pt-remove">Restore snapshots</button>' : ''}
    </div>
    <div class="pt-tools"><h3>Active claims</h3>
      <input type="search" id="pt-filter" aria-label="Filter by fixture, attribute or playback" placeholder="Fixture, attribute or playback">
      <button id="pt-refresh">${icon('RotateCcw', 14)} Refresh</button></div>
    <p>All pages, in priority order. Values precede fades and faders. HTP compares actual levels per cell. The source shows the stored move and any later Assert.</p>
    ${reclaim ? `<div id="pt-live"><strong>${recording ? 'Recording' : 'Live Assert'}</strong>
      <span id="pt-result" role="status">Reclaim a parameter or a fixture from playback ${x.slot}. Priority rules still apply.</span></div>` : ''}
    <div id="pt-list"></div>
    <div id="pt-pages" hidden><button id="pt-prev">Previous</button><span role="status" id="pt-range"></span><button id="pt-next">Next</button></div>
    <p>${recording ? 'Targeted Asserts are recorded in the take.' : readOnly ? 'Return to disconnected rehearsal to edit stored moves.' : 'Saving stops running playbacks.'} Gobo artwork is preview only. Factory wheel moves affect mapped DMX channels.</p>
  </div>`,
    true,
  );
  dialog.classList.add('playback-tracking');
  const priority = byId<HTMLInputElement>('pt-priority');
  const read = editPlaybackRules(show, x, step, readOnly);
  function commit(next: Executor) {
    save(replacePage(show, [next]));
  }
  byId('pt-edit').onclick = async () => {
    const state = read();
    if (!state) return;
    const { draft, index } = state;
    const selected = Object.keys(draft.steps[index].tracking ?? {})[0];
    try {
      const { openTracking } = await import('./trackingPanel');
      if (!priority.isConnected || !dialog.open || readOnly) return;
      openTracking(
        { ...show, cues: draft.steps, duration: 86400 },
        index,
        selected,
        (steps) => commit({ ...draft, steps }),
        scope,
      );
    } catch (e) {
      toast(e);
    }
  };
  if (enabled) {
    byId('pt-save').onclick = () => {
      const state = read();
      if (!state) return;
      try {
        commit(state.draft);
        dialog.close();
      } catch (e) {
        toast(e);
      }
    };
    byId('pt-remove').onclick = () => {
      if (hasAsserts) return toast('Remove Assert events for this playback in the event list first.');
      if (
        moves &&
        !confirm(
          'Remove ' + moves + ' stored tracking moves from ' + scope + ' and restore its layer snapshots?',
        )
      )
        return;
      const next = structuredClone(x);
      delete next.trackingPriority;
      delete next.hardLtp;
      delete next.priorityClass;
      delete next.assertAll;
      for (const q of next.steps) {
        delete q.tracking;
        delete q.assert;
      }
      commit(next);
      dialog.close();
    };
  }
  if (readOnly) byId('pt-actions').remove();
  const filter = byId<HTMLInputElement>('pt-filter');
  let claims = playbackClaims(sample());
  let offset = 0;
  const pageSize = 100;
  function draw(): void {
    const query = filter.value.trim().toLowerCase();
    const rows: string[] = [];
    const actions: { target: ClaimTarget; step: number; label: string }[] = [];
    const active = new Map<number, ReturnType<typeof trackedSources>>();
    const fixtureActions = new Set<string>();
    let count = 0;
    for (const f of show.fixtures) {
      const list = claims.get(f.id);
      if (!list) continue;
      for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        const owner = c.bus.x;
        const label = attributeLabel(c.attr);
        if (
          query &&
          ![f.name, label, owner.name, String(owner.slot)].some((s) => s.toLowerCase().includes(query))
        )
          continue;
        if (++count <= offset || count > offset + pageSize) continue;
        const target = c.to === undefined ? 'Releasing' : trackLabel({ value: c.to } as Instruction, c.attr);
        let tools = '';
        if (reclaim && owner.id === x.id && c.to !== undefined) {
          if (!active.has(c.bus.step)) active.set(c.bus.step, trackedSources(owner.steps, c.bus.step));
          const row = active.get(c.bus.step)!.get(f.id);
          const button = (attr: ClaimTarget['attr'], text: string, kind: string) => {
            const name = f.name + ' · ' + kind;
            const i = actions.push({ target: { fixture: f.id, attr }, step: c.bus.step, label: name }) - 1;
            return `<button type="button" data-reclaim="${i}" aria-label="Assert ${esc(name)}">${text}</button>`;
          };
          if (row?.[c.attr]?.value === c.to) {
            tools = button(c.attr, 'Assert', label);
            if (!fixtureActions.has(f.id)) {
              tools += button('all', 'Fixture', 'All tracked parameters');
              fixtureActions.add(f.id);
            }
          }
        }
        rows.push(`<tr class="${owner.id === x.id ? 'pt-selected' : ''}">
          <td>${esc(f.name)}</td><td>${esc(label)}</td><td>${esc(target)}</td>
          ${reclaim ? '<td class="pt-assert-tools">' + tools + '</td>' : ''}
          <td>${owner.slot} · ${esc(owner.name)}</td><td>S${c.source + 1}${c.reclaimed !== undefined ? ' · Assert S' + (c.reclaimed + 1) : ''}</td>
          <td>${esc(labelPriority(owner))}</td><td>${Math.round(c.frame.level * 100)}%</td></tr>`);
      }
    }
    if (offset && offset >= count) {
      offset = Math.max(0, Math.floor((count - 1) / pageSize) * pageSize);
      return draw();
    }
    byId('pt-list').innerHTML = count
      ? `<table><thead><tr><th>Fixture</th><th>Attribute</th><th>Target</th>${reclaim ? '<th>Reclaim</th>' : ''}<th>Playback</th><th>Source</th><th>Priority</th><th>Fader</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table>`
      : query
        ? '<p>No matching claims. Clear the search to see all active playbacks.</p>'
        : '<p>No active tracking playbacks. Press GO on a programmed playback to inspect its claims.</p>';
    byId('pt-list').scrollTop = 0;
    byId('pt-list').onclick = (e) => {
      const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-reclaim]');
      if (!reclaim || !button) return;
      const action = actions[Number(button.dataset.reclaim)];
      const ok = reclaim(action.target, action.step);
      byId('pt-result').textContent = ok
        ? 'Asserted ' + action.label + ' · S' + (action.step + 1) + ' · Priority rules apply'
        : 'Playback changed or stopped. Nothing asserted. Review the refreshed values.';
      const list = byId('pt-list');
      const top = list.scrollTop;
      claims = playbackClaims(sample());
      draw();
      list.scrollTop = top;
    };
    byId('pt-pages').hidden = count <= pageSize;
    byId('pt-range').textContent = offset + 1 + '–' + Math.min(offset + pageSize, count) + ' of ' + count;
    byId<HTMLButtonElement>('pt-prev').disabled = !offset;
    byId<HTMLButtonElement>('pt-next').disabled = offset + pageSize >= count;
  }
  byId('pt-prev').onclick = () => {
    offset -= pageSize;
    draw();
  };
  byId('pt-next').onclick = () => {
    offset += pageSize;
    draw();
  };
  byId('pt-refresh').onclick = () => {
    claims = playbackClaims(sample());
    offset = 0;
    draw();
  };
  filter.oninput = () => {
    offset = 0;
    draw();
  };
  draw();
}
