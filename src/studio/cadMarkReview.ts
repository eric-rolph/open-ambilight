import { callNumber } from './callNumbers';
import { markReview } from './markReview';
import type { Show } from './model';
import './cadMarkReview.css';

// A held or locked destination still depends on the dark interval before it.
// Compare the entire merged score after each choice, including the GO clock.
export function cadMarkReview(original: Show, proposed: Show) {
  const rows = markReview(proposed, original, { includeWarnings: true, useCalls: true });
  let changed = 0, warnings = 0;
  const destinations = Array.from(rows, ([index, entries]) => {
    let issues = 0;
    for (const row of entries) {
      if (row.before !== row.after) changed += row.count;
      if (row.warning) issues += row.count;
    }
    warnings += issues;
    const cue = proposed.cues[index];
    const label = 'Cue ' + callNumber(cue, index) + ' · ' + cue.name;
    return { index, label, issues, entries };
  }).sort((a, b) => Number(!!b.issues) - Number(!!a.issues));
  return {
    destinations, changed, warnings,
    fields(index: number) {
      return (rows.get(index) ?? [])
        .filter((m) => m.before !== m.after)
        .map((m) => ({ label: m.label, before: m.before ?? 'None', after: m.after ?? 'Removed' }));
    },
  };
}

export function mountCadMarkReview(host: HTMLElement, inspect: (index: number) => void) {
  let current: ReturnType<typeof cadMarkReview> | undefined;
  host.hidden = true;
  host.innerHTML = `
    <div role="status" data-mark-status></div>
    <small>Each fixture needs time to move in darkness. Check the previous cue even if you kept the destination look.</small>
    <div class="mi-mark-nav">
      <select id="mi-mark-cue" aria-label="Move in black destination"></select>
      <button type="button" class="box" data-mark-prev>View previous cue</button>
      <button type="button" class="box" data-mark-target>View destination</button>
    </div>
    <div class="mi-mark-list" tabindex="0" role="region" aria-label="Move in black timing"></div>`;
  const status = host.querySelector<HTMLElement>('[data-mark-status]')!;
  const select = host.querySelector<HTMLSelectElement>('#mi-mark-cue')!;
  const list = host.querySelector<HTMLElement>('.mi-mark-list')!;
  const previous = host.querySelector<HTMLButtonElement>('[data-mark-prev]')!;
  const target = host.querySelector<HTMLButtonElement>('[data-mark-target]')!;
  select.onchange = draw;
  function draw() {
    const active = current?.destinations[select.selectedIndex];
    if (!active) return;
    previous.disabled = active.index === 0;
    previous.onclick = () => inspect(active.index - 1);
    target.onclick = () => inspect(active.index);
    list.replaceChildren(...active.entries.map((row) => {
      const entry = document.createElement('div');
      entry.classList.toggle('mi-mark-warning', !!row.warning);
      const title = document.createElement('strong');
      title.textContent = row.label + (row.before === row.after ? ' · Existing warning' : row.warning ? ' · Review' : '');
      entry.append(title);
      if (row.before !== row.after) {
        const before = document.createElement('small');
        before.textContent = 'Before · ' + (row.before ?? 'None');
        entry.append(before);
      }
      const after = document.createElement('span');
      after.textContent = 'Now · ' + (row.after ?? 'Removed');
      entry.append(after);
      return entry;
    }));
    list.scrollTop = 0;
  }
  return {
    update(original: Show, proposed: Show) {
      const last = select.value;
      current = cadMarkReview(original, proposed);
      const { changed, warnings, destinations } = current;
      host.hidden = !destinations.length;
      host.classList.toggle('mi-mark-warnings', !!warnings);
      status.textContent = host.hidden ? '' : 'Moves in black · ' + changed + ' changed · ' +
        warnings + (warnings === 1 ? ' needs review' : ' need review');
      select.replaceChildren(...destinations.map(({ label, index, issues }) =>
        new Option(label + (issues ? ' · ' + issues + ' to review' : ''), String(index))));
      if (destinations.some((d) => String(d.index) === last)) select.value = last;
      if (!host.hidden) draw();
      else list.replaceChildren();
    },
    fields(index: number) {
      return current?.fields(index) ?? [];
    },
  };
}
