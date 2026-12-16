import type { CadDynamicImpact, CadDynamicRow } from './cadDynamicImpact';
import type { CadCue } from './mvrCadChoreography';
import type { Show } from './model';
import { esc } from './ui';

const key = (r: Pick<CadCue, 'index' | 'slot'>) => (r.slot ?? 'main') + '/' + r.index;
const kinds = ['Layer', 'Movement', 'Stagger', 'Pixels'] as const;

// Navigate by consequence without replacing the main cue selector, changing
// transport ownership or using a live playback as the source of truth.
export function cadImpactPanel(
  panel: HTMLElement,
  before: Show,
  select: HTMLSelectElement,
  change: () => void,
) {
  const rows = new Map<string, CadDynamicRow[]>();
  const names = new Map<string, string>();
  let filter: CadDynamicRow['kind'] | undefined;
  let focus: string | undefined;
  let pick = '';
  let cues: CadCue[] = [];
  const indexed = new Map<string, Set<string>>();
  let last = '';
  const choices = () => indexed.get(filter ?? '') ?? new Set<string>();
  function prepare(report: CadDynamicImpact | undefined, next: Show, timeline: CadCue[]) {
    focus = filter = undefined;
    last = pick = '';
    panel.hidden = true;
    panel.replaceChildren();
    rows.clear();
    names.clear();
    indexed.clear();
    cues = timeline;
    if (!report?.rows.length || !cues.length) return;
    for (const [i, f] of before.fixtures.entries()) names.set(f.id, 'Removed · #' + (i + 1) + ' · ' + f.name);
    for (const [i, f] of next.fixtures.entries()) names.set(f.id, '#' + (i + 1) + ' · ' + f.name);
    for (const r of report.rows) {
      const id = key(r);
      if (!rows.has(id)) rows.set(id, []);
      rows.get(id)!.push(r);
      for (const field of ['', r.kind]) {
        if (!indexed.has(field)) indexed.set(field, new Set());
        indexed.get(field)!.add(id);
      }
    }
    panel.hidden = false;
    panel.innerHTML = `<div class="mi-depend-head"><strong>Rig changes</strong><div role="group" aria-label="Find affected cues"></div>
        <button type="button" class="box" data-jump>Next cue</button></div>
        <div data-breakdown></div>
        <small>Shows where the original programming depends on this rig, including muted units. Compare the plots and output to check the result.</small>`;
    const buttons = panel.querySelector('[role=group]')!;
    for (const kind of ['', ...kinds] as const) {
      const count = indexed.get(kind)?.size;
      if (!count) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.kind = kind;
      b.textContent = (kind || 'All') + ' · ' + count;
      b.title = 'Cues and playback steps with ' + (kind ? kind.toLowerCase() : 'any routing') + ' changes';
      b.onclick = () => {
        filter = kind || undefined;
        focus = undefined;
        last = '';
        if (!choices().has(select.value)) jump();
        else change();
      };
      buttons.append(b);
    }
    panel.querySelector<HTMLButtonElement>('[data-jump]')!.onclick = jump;
  }
  function jump() {
    const match = choices();
    for (let i = 1; i <= cues.length; i++) {
      const next = (select.selectedIndex + i) % cues.length;
      if (match.has(key(cues[next]))) {
        select.selectedIndex = next;
        change();
        return;
      }
    }
  }
  function highlight() {
    const id = select.value;
    if (id !== pick) focus = undefined;
    pick = id;
    if (panel.hidden) return;
    if (last === id) return focus;
    last = id;
    for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-kind]'))
      b.setAttribute('aria-pressed', String(b.dataset.kind === (filter ?? '')));
    const matches = choices();
    const jump = panel.querySelector<HTMLButtonElement>('[data-jump]')!;
    jump.disabled = matches.size === 1 && matches.has(id);
    jump.textContent = jump.disabled ? 'Only match' : 'Next match';
    const hits = (rows.get(id) ?? []).filter((r) => !filter || r.kind === filter);
    const body = panel.querySelector<HTMLElement>('[data-breakdown]')!;
    body.innerHTML = hits.length
      ? hits
          .map(
            (r, i) => `<details data-impact="${i}">
      <summary><span>${r.kind}</span> ${esc(r.label)} <b>${esc(r.detail)}</b></summary>
      <label>Highlight fixture<select aria-label="${esc('Highlight ' + r.label)}"></select></label>
      </details>`,
          )
          .join('')
      : '<p>No matching change here. Choose Next match to jump to an affected cue or playback.</p>';
    for (const box of body.querySelectorAll<HTMLDetailsElement>('details')) {
      box.ontoggle = () => {
        const picker = box.querySelector('select')!;
        if (!box.open && picker.value && picker.value === focus) {
          picker.value = '';
          focus = undefined;
          change();
        }
        if (!box.open || picker.options.length) return;
        const ids = hits[Number(box.dataset.impact)].ids;
        picker.replaceChildren(
          new Option('Show all edits', ''),
          ...ids.map((id) => new Option(names.get(id) ?? id, id)),
        );
        picker.onchange = () => {
          for (const other of body.querySelectorAll('select')) if (other !== picker) other.value = '';
          focus = picker.value || undefined;
          change();
        };
      };
    }
    return focus;
  }
  return { prepare, highlight };
}
