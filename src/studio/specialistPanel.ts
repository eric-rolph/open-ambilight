import { download, esc, icon, btn } from './ui';
import { type Show } from './model';
import { getClock, rateName } from './syncClock';
import {
  blankDirection,
  boundary,
  dispositions,
  mergeDirections,
  reviewTeams,
  teamDirections,
  type MergeChoice,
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
    const teams = reviewTeams;
    container.className = 'sp-review';
    container.innerHTML = `<div class="cv-heading"><h3>Specialist review</h3><span>Rev ${id} · ${rateName(getClock(show).rate)} fps</span></div>
      <p class="cv-warning">${icon('CircleHelp', 16)} <span>${boundary}</span></p>
      <div id="sp-main"><div class="sp-tools">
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
      <div class="cv-actions">
        <button class="box" id="sp-team-save" hidden>Save team</button>
        <button class="box" id="sp-merge">Merge notes</button>
        <input type="file" id="sp-incoming" hidden accept=".json"/>
      </div>
      <small>Overlaps count other active simulations. Choose a clip to edit its preview.</small>
      </div>
      <p id="sp-result" role="status"></p>
      <div id="sp-review-merge" hidden></div>
      <div id="sp-list">
      <div id="sp-grid"></div><div class="cv-foot"><button class="box" id="sp-before">Previous</button>
        ${btn('fx', 'Waves', 'Effects timeline')}<button class="box" id="sp-after">Next</button></div></div>`;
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
      q('#sp-team-save').hidden = team === 0;
      q('#sp-team-save').textContent = 'Save ' + teams[team] + ' notes';
      q('#sp-merge').textContent = team ? 'Merge ' + teams[team] + ' notes' : 'Merge notes';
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
        edits++;
        team = Number(b.dataset.sp);
        page = 0;
        message('');
        render();
      };
    for (const step of [-1, 1])
      q(step < 0 ? '#sp-before' : '#sp-after').onclick = () => {
        page += step;
        render();
        area.scrollTop = 0;
      };
    const error = (e: unknown) => message(e instanceof Error ? e.message : 'Could not process review.');
    q('#sp-team-save').onclick = () => {
      try {
        const name = teams[team];
        download(name + ' notes ' + id + '.json', teamDirections(show, revision, notes, name));
        message(name + ' notes exported · ' + id);
      } catch (e) {
        error(e);
      }
    };
    const incoming = q('#sp-incoming');
    q('#sp-merge').onclick = () => incoming.click();
    incoming.onchange = async () => {
      const f = incoming.files?.[0];
      incoming.value = '';
      if (!f) return;
      const version = ++edits;
      try {
        if (f.size > 6 * 1024 * 1024) throw Error('Choose a notes file under 6 MiB.');
        const text = await f.text();
        if (!container.isConnected || version !== edits) return;
        const plan = mergeDirections(show, revision, notes, text, teams[team]);
        const n = plan.changes.length;
        const summary = teams[team] + ' · ' + (n - plan.conflicts) + ' new · ' + plan.conflicts +
          ' conflicting · ' + plan.unchanged + ' unchanged or empty · ' + plan.skipped + ' outside filter';
        message(summary);
        if (!n) return;
        const pane = q('#sp-review-merge');
        const choices = new Map<string, MergeChoice>();
        q('#sp-main').hidden = q('#sp-list').hidden = true;
        pane.hidden = false;
        pane.innerHTML = `<div class="sp-tools">
          <strong>Review notes · ${esc(f.name)}</strong>
          <p>Choose which complete note to keep for each conflict. New notes will be added together.</p>
          <div class="cv-actions"><button class="box" id="sp-cancel">Cancel</button>
          <button class="box" id="sp-apply">Apply merge</button></div>
          <small id="sp-progress" role="status"></small></div>
          <div id="sp-comparison"></div>
          <div class="cv-foot"><button class="box" id="sp-back">Previous</button>
          <small id="sp-merge-page"></small><button class="box" id="sp-next">Next</button></div>`;
        const describe = (d: Direction) => `<strong>${esc(d.owner || 'Unassigned')} · ${esc(d.status)}</strong>
          <span>${esc(d.note || 'No note')}</span>`;
        let offset = 0;
        const progress = () => {
          const pending = plan.conflicts - choices.size;
          q('#sp-apply').disabled = pending > 0;
          q('#sp-progress').textContent = pending ? pending + ' choices remaining' : 'Ready to merge';
        };
        const compare = () => {
          const end = Math.min(n, offset + count);
          q('#sp-comparison').innerHTML = plan.changes.slice(offset, end)
            .map(({ row, current, value, conflict }, i) => {
              const pick = (source: MergeChoice, label: string, d: Direction) =>
                `<label><input type="radio" name="sp-${row.index}" value="${source}" data-pick="${offset + i}"
                ${choices.get(row.id) === source ? 'checked' : ''}><span>${label}${describe(d)}</span></label>`;
              return `<fieldset><legend>FX ${row.index + 1} · ${esc(row.name)} · ${row.team}</legend>
                <small>${esc(row.cue)} · ${row.when}</small>
                ${conflict ? '<div>' + pick('local', 'Keep local', current) + pick('incoming', 'Use incoming', value) + '</div>'
                  : '<div class="sp-add">New note' + describe(value) + '</div>'}</fieldset>`;
            }).join('');
          q('#sp-back').disabled = !offset;
          q('#sp-next').disabled = end >= n;
          q('#sp-merge-page').textContent = (offset + 1) + '–' + end + ' of ' + n;
          area.scrollTop = 0;
          progress();
        };
        q('#sp-comparison').onchange = (e) => {
          const input = e.target as HTMLInputElement;
          const key = plan.changes[Number(input.dataset.pick)].row.id;
          choices.set(key, input.value as MergeChoice);
          progress();
        };
        q('#sp-next').onclick = () => { offset += count; compare(); };
        q('#sp-back').onclick = () => { offset -= count; compare(); };
        const close = (status: string) => {
          pane.replaceChildren();
          pane.hidden = true;
          q('#sp-main').hidden = q('#sp-list').hidden = false;
          message(status);
          render();
          area.scrollTop = 0;
        };
        q('#sp-cancel').onclick = () => close('Merge cancelled. Local notes unchanged.');
        q('#sp-apply').onclick = () => {
          try {
            notes = plan.apply(choices);
            keep();
            edits++;
            const kept = [...choices.values()].filter((v) => v === 'local').length;
            close('Merged ' + (n - kept) + ' notes · Kept ' + kept + ' local choices. Save notes to keep a copy.');
          } catch (e) {
            error(e);
          }
        };
        compare();
      } catch (e) {
        error(e);
      }
    };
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
      const version = ++edits;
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
