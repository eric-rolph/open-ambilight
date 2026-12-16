import { ShowEngine } from './engine';
import { type Show } from './model';
import { applyLine, beginProgrammer, type Session } from './programmer';
import { addressed } from './recipeDesk';
import { editTrackingBatch, trackingAt, validAttribute, type Edit, type TrackedLook } from './tracking';
import './liveProgrammer.css';

// Compile just the manual layer on command input, never on the frame clock.
// A blank tracking row is essential. Otherwise a cue's inherited values could
// silently turn into manual holds that defeat the next GO.
export function heldValues(s: Session) {
  if (!s.held.length) return;
  const edits: Edit[] = s.held.map(({ member, attr, value }) => {
    const key = addressed(attr, member.cell);
    if (!validAttribute(key)) throw Error('Choose a tracked attribute.');
    return { id: member.id, index: 0, attr: key, value, owner: 'operator', operation: 'track' };
  });
  const list = editTrackingBatch([{ ...s.show.cues[s.index], tracking: undefined }], edits);
  return trackingAt(list, list[0]);
}
export function previewCommand(show: Show, index: number, text: string, last?: Session) {
  const line = text.trim();
  if (line.length > 512 || /[\r\n]/.test(line) || !/^(?:fixture|group|at|clear|world|filter)\b/i.test(line))
    throw Error('Use Fixture, Group, World, Filter, At or Clear. Store in the cue editor.');
  const base = last
    ? { ...last, show: { ...show, desk: show.desk ?? last.show.desk }, index }
    : { ...beginProgrammer(show, index), points: [] };
  return applyLine(base, line);
}

export class LiveProgrammer {
  private scratch?: Session;
  private value?: ReadonlyMap<string, TrackedLook>;
  private preview?: ShowEngine;
  private refresh?: () => void;
  private draft = '';
  private expanded = false;
  private recent = '';
  get active() {
    return !!this.scratch;
  }
  get values() {
    return this.value;
  }
  get renderer() {
    return this.preview;
  }
  handoff(show: Show, index: number) {
    if (!this.scratch) return;
    return { ...this.scratch, show: { ...show, desk: show.desk ?? this.scratch.show.desk }, index };
  }
  release() {
    this.scratch = this.value = this.preview = undefined;
    this.recent = this.draft = '';
    this.refresh?.();
  }

  mount(
    panel: HTMLElement,
    context: () => { show: Show; index: number; engine: ShowEngine; allowed: boolean },
    dirty: () => void,
    edit: () => void,
  ) {
    const details = document.createElement('details');
    details.id = 'live-programmer';
    details.open = this.expanded || this.active;
    details.innerHTML = `<summary>Programmer <span></span></summary>
      <div><small>Stage preview only · Stop faders to store</small>
      <input aria-label="Live programmer command" maxlength="512" placeholder="Fixture 1 Thru 8 At 50" spellcheck="false" autocomplete="off">
      <div><button type="button" class="box">Enter</button><button type="button" class="box">Clear</button><button type="button" class="box">Release all</button></div>
      <output aria-live="polite"></output>
      <button type="button" class="box">Open cue editor</button></div>`;
    panel.prepend(details);
    const entry = details.querySelector('input')!;
    const [go, clear, reset, editor] = details.querySelectorAll('button');
    const status = details.querySelector('output')!;
    details.ontoggle = () => {
      if (details.isConnected) this.expanded = details.open;
    };
    entry.oninput = () => {
      this.draft = entry.value;
    };
    this.refresh = () => {
      const s = this.scratch;
      entry.value = this.draft;
      details.querySelector('span')!.textContent = this.value ? s!.held.length + ' held' : 'Preview';
      details.classList.toggle('holding', !!this.value);
      clear.textContent = ['Clear', 'Deactivate', 'Release'][s?.clearStage ?? 0];
      clear.disabled = reset.disabled = !s;
      editor.textContent = this.value ? 'Review in cue editor' : 'Open cue editor';
      status.textContent = s
        ? [
            this.recent,
            s.points.length + ' selected · ' + s.held.filter((h) => h.active).length + ' active',
          ].join('\n')
        : 'Try 1.3 for a cell or At color #6699ff after selection.';
    };
    this.refresh();
    const execute = (text: string) => {
      try {
        const { show, index, engine, allowed } = context();
        if (!allowed)
          throw Error('Use disconnected Live preview without other inputs, blackout or recording.');
        const next = previewCommand(show, index, text, this.scratch);
        const values = heldValues(next);
        if (values && !this.preview) {
          const preview = new ShowEngine(engine.speedMasters);
          preview.prepare(show.fixtures, undefined, false);
          this.preview = preview;
        }
        if (!values) this.preview = undefined;
        this.scratch = next;
        this.value = values;
        this.recent = text.trim();
        this.draft = '';
        if (!values && !next.points.length && !next.clearStage && !next.world && !next.filter) this.release();
        this.refresh!();
        dirty();
        entry.focus();
      } catch (e) {
        status.textContent = (e as Error).message;
      }
    };
    go.onclick = () => execute(entry.value);
    clear.onclick = () => execute('Clear');
    reset.onclick = () => {
      this.release();
      dirty();
    };
    entry.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.repeat && !e.isComposing) {
        e.preventDefault();
        execute(entry.value);
      }
      if (e.key === 'ArrowUp' && this.recent) {
        e.preventDefault();
        entry.value = this.draft = this.recent;
      }
    };
    editor.onclick = edit;
  }
}
