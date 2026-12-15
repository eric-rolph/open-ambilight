import { download, esc, icon, btn } from './ui';
import { type Show } from './model';
import { getClock, rateName } from './syncClock';
import {
  blankDirection,
  boundary,
  dispositions,
  readDirections,
  reviewBrief,
  saveDirections,
  specialistRevision,
  specialistRows,
  type Directions,
  type Direction,
} from './specialistReview';
import './specialistPanel.css';

// Separate from the player and show history. Reopening the same design in the
// current tab restores recent notes. Never apply them to a different revision.
const recent = new Map<string, Directions>();

export async function openSpecialists(area: HTMLElement, show: Show) {
  const container = document.createElement('div');
  area.replaceChildren(container);
  container.textContent = 'Checking production revision…';
  try {
    const revision = await specialistRevision(show);
    if (!container.isConnected) return;
    let notes: Directions = recent.get(revision) ?? new Map();
    const keep = () => {
      recent.delete(revision);
      recent.set(revision, notes);
      if (recent.size > 3) recent.delete(recent.keys().next().value!);
    };
    const rows = specialistRows(show),
      id = revision.slice(0, 10);
    const teams = ['All', 'Laser', 'Pyro', 'Other FX'];
    container.className = 'sp-review';
    container.innerHTML = `<div class="cv-heading"><h3>Specialist review</h3><span>Rev ${id} · ${rateName(getClock(show).rate)} fps</span></div>
      <p class="cv-warning">${icon('CircleHelp', 16)} <span>${boundary}</span></p>
      <div class="sp-tools">
        <div class="cv-actions">
          <button class="box" id="sp-brief">${icon('Download', 14)} Discussion brief</button>
          <button class="box" id="sp-notes">Save notes</button>
          <button class="box" id="sp-load">Load notes</button>
          <input type="file" id="sp-file" hidden accept=".json"/>
          ${btn('audience', 'Eye', 'Audience review', 'Review occupied areas and evidence offline', 'box')}
        </div>
        <small>Notes stay in this tab for three recent revisions. Save them separately before closing or editing the show. Omitting a clip only changes the brief.</small>
      </div>
      <div class="sp-tabs">${teams.map((team, i) => `<button data-sp="${i}">${team} <b>${rows.filter((r) => !i || r.team === team).length}</b></button>`).join('')}</div>
      <small>Overlaps count other active simulations. Choose a clip to edit its preview.</small>
      <p id="sp-result" role="status"></p>
      <div id="sp-grid"></div><div class="cv-foot"><button class="box" id="sp-before">Previous</button>
        ${btn('fx', 'Waves', 'Effects timeline')}<button class="box" id="sp-after">Next</button></div>`;
    const q = (selector: string) => container.querySelector<HTMLInputElement>(selector)!;
    const result = q('#sp-result'),
      grid = q('#sp-grid');
    let team = 0,
      page = 0,
      edits = 0;
    const count = 40;
    const message = (text: string) => {
      result.textContent = text;
    };
    function render() {
      for (const b of container.querySelectorAll<HTMLButtonElement>('[data-sp]'))
        b.setAttribute('aria-pressed', String(Number(b.dataset.sp) === team));
      const visible = rows.filter((r) => !team || r.team === teams[team]);
      q('#sp-before').disabled = page === 0;
      q('#sp-after').disabled = (page + 1) * count >= visible.length;
      grid.innerHTML =
        visible
          .slice(page * count, (page + 1) * count)
          .map((r) => {
            const d = notes.get(r.id) ?? blankDirection();
            return `<div class="sp-entry" data-record="${r.index}">
          <button type="button" class="sp-name" data-act="fx:${r.index}">
            <strong>${esc(r.name)} ${icon('ChevronRight', 13)}</strong>
            <small>FX ${r.index + 1} · ${r.kind} · Cue ${esc(r.cue)}</small>
          </button>
          <div class="sp-when">${r.when}<small>${r.visible ? (r.overlaps === 1 ? '1 overlap' : r.overlaps + ' overlaps') : 'Muted or zero level'} · ${r.team}</small></div>
          <label>Action<select data-edit="status">${dispositions.map((s) => `<option ${d.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
          <label>Owner<input data-edit="owner" maxlength="100" placeholder="Unassigned" value="${esc(d.owner)}"></label>
          <label class="sp-note">Discussion note<input data-edit="note" maxlength="400" value="${esc(d.note)}" placeholder="Creative intent, alternative or reference"></label>
        </div>`;
          })
          .join('') || '<p>No clips here. Add a simulation in the effects timeline.</p>';
    }
    const gridInput = (e: Event) => {
      const field = e.target as HTMLInputElement;
      if (!field.dataset.edit) return;
      const n = Number(field.closest<HTMLElement>('[data-record]')!.dataset.record);
      const key = show.effects![n].id;
      notes.set(key, {
        ...(notes.get(key) ?? blankDirection()),
        [field.dataset.edit]: field.value,
      } as Direction);
      keep();
      edits++;
      message('Changes in this tab · Save notes to keep a copy.');
    };
    grid.oninput = gridInput;
    for (const b of container.querySelectorAll<HTMLButtonElement>('[data-sp]'))
      b.onclick = () => {
        team = Number(b.dataset.sp);
        page = 0;
        render();
      };
    for (const step of [-1, 1])
      q(step < 0 ? '#sp-before' : '#sp-after').onclick = () => {
        page += step;
        render();
        area.scrollTop = 0;
      };
    const error = (e: unknown) => message(e instanceof Error ? e.message : 'Could not process review.');
    q('#sp-notes').onclick = () => {
      try {
        download('Rehearsal notes ' + id + '.json', saveDirections(show, revision, notes));
        message('Notes exported · ' + id);
      } catch (e) {
        error(e);
      }
    };
    q('#sp-brief').onclick = () => {
      try {
        download(
          'Discussion brief ' + id + '.txt',
          reviewBrief(show, revision, notes),
          'text/plain;charset=utf-8',
        );
        message('Brief exported · ' + id);
      } catch (e) {
        error(e);
      }
    };
    const file = q('#sp-file');
    q('#sp-load').onclick = () => file.click();
    file.onchange = async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      const version = edits;
      try {
        if (f.size > 6 * 1024 * 1024) throw Error('Choose a notes file under 6 MiB.');
        const draft = readDirections(show, revision, await f.text());
        if (!container.isConnected || version !== edits) return;
        if (notes.size && !confirm('Replace the notes for this revision with the selected file?')) return;
        notes = draft;
        keep();
        edits++;
        render();
        message('Loaded notes for ' + notes.size + ' clips.');
      } catch (e) {
        error(e);
      }
    };
    render();
  } catch (e) {
    container.textContent = e instanceof Error ? e.message : 'Could not verify the production revision.';
  }
}
