import { validateShow, type Show } from './model';
import { expandDeclarations, serializeAutosave } from './fixtureStorage';
import { saveWorkspace, workspaceJSON } from './workspaceStorage';
import { recordEdits, type Author } from './programFields';
import { detachEdits } from './library';

export const storeKey = 'open-ambilight-studio-6';
export type SnapshotAction = 'edit' | 'undo' | 'redo' | 'checkpoint';
export type SnapshotSink = (text: string, show: Show, action: SnapshotAction, local: boolean) => void;

/** A missing effect, truss or authorship tag cannot prove a project was untouched.
 * Route the demo to a second key once. Leave the original, its set list and any
 * recovery checkpoints at the same address, even when local storage is full. */
export function showcaseWorkspace(key: string, earlier: (s: Show) => boolean, previous: boolean, reopen = false) {
  const next = key + '-headline';
  const marker = key + '-headline-slot';
  const unchanged = { key, switchLabel: '', previous: false };
  try {
    const selected = localStorage.getItem(marker);
    const saved = localStorage.getItem(key);
    const hasCurrent = !!localStorage.getItem(next) || !!localStorage.getItem(next + '-running-order');
    const separate = selected === next || hasCurrent ||
      (selected !== key && !!saved && earlier(JSON.parse(workspaceJSON(saved))));
    const current = separate ? next : key;
    if (selected !== current) {
      try { localStorage.setItem(marker, current); } catch { /* No write is needed to read either show. */ }
    }
    if (!separate) return unchanged;
    const prior = !!saved || !!localStorage.getItem(key + '-running-order');
    if (prior && (previous || (reopen && !hasCurrent))) return { key, switchLabel: 'Back to Showcase', previous: true };
    return { key: next, switchLabel: prior ? 'Resume saved show' : '', previous: false };
  } catch {
    // Leave an unreadable autosave to the existing recovery path.
    return unchanged;
  }
}

// Keep set lists, linked files and Assistant drafts on their original keys.
// A new home edition may need its own slot. Once chosen, honor the user's
// subsequent edits even if they replace the entire show or remove its layers.
export function homeProject(view: string | null, resume = false, isEarlierDemo?: (show: Show) => boolean) {
  const extended = storeKey + '-home-extended';
  const festival = storeKey + '-home-festival';
  const showcase = storeKey + '-home-showcase';
  const choice = storeKey + '-festival-slot';
  const edition = storeKey + '-showcase-slot';
  let main = festival, workspace = false, priorHome = false, savedFestival = false, savedMain = false;
  try {
    const exists = (key: string) => !!(localStorage.getItem(key) || localStorage.getItem(key + '-running-order'));
    workspace = exists(storeKey);
    priorHome = exists(extended);
    savedFestival = exists(festival);
    const selected = localStorage.getItem(choice);
    if (!savedFestival && (selected === storeKey || (!selected && !workspace && !priorHome))) {
      if (!selected) localStorage.setItem(choice, storeKey);
      main = storeKey;
    }
    const editionKey = localStorage.getItem(edition);
    if (exists(showcase) || editionKey === showcase) main = showcase;
    else if (editionKey === storeKey || editionKey === festival) main = editionKey;
    else if (isEarlierDemo) {
      const saved = localStorage.getItem(main);
      if (saved && isEarlierDemo(JSON.parse(workspaceJSON(saved)))) main = showcase;
    }
    savedMain = exists(main);
    if (editionKey !== main && isEarlierDemo) localStorage.setItem(edition, main);
  } catch { /* Read-only storage or an unreadable project. boot() handles recovery. */ }
  const previous = [
    { key: festival, view: 'workspace-festival', exists: savedFestival },
    { key: extended, view: 'workspace-extended', exists: priorHome },
    { key: storeKey, view: 'workspace', exists: workspace },
  ].filter(slot => slot.exists && slot.key !== main);
  const requested = previous.find(slot => slot.view === view);
  const key = view === 'workspace' ? storeKey
    : requested?.key ?? (resume && !savedMain ? previous[0]?.key : undefined) ?? main;
  const saved = key !== main;
  return {
    key,
    saved,
    switchLabel: saved ? 'Back to Studio' : previous.length ? 'Resume saved show' : '',
    destination: saved || !previous.length ? './' : './?show=' + previous[0].view,
    olderWorkspace: !saved && previous.slice(1).some(slot => slot.key === storeKey),
    olderExtended: !saved && previous.slice(1).some(slot => slot.key === extended),
  };
}

/** The same reviewed draft may be retried once storage access returns. */
export class ReviewStorageError extends Error {}

export class History {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private current: string;
  private lastAutosave: string | null | undefined;
  saved = true;
  constructor(
    public show: Show,
    private readonly key = storeKey,
    private readonly snapshot?: SnapshotSink,
    loaded?: { autosave: string | null | undefined },
  ) {
    this.current = serializeAutosave(validateShow(show));
    // Boot may take long enough for another tab to save a newer design.
    // null is a verified empty slot. undefined means the read or parse failed.
    if (loaded) {
      this.lastAutosave = loaded.autosave;
      return;
    }
    try { this.lastAutosave = localStorage.getItem(this.key); } catch { /* Offline editing still works. */ }
  }
  get changedElsewhere() {
    if (this.lastAutosave === undefined) return false;
    try { return this.lastAutosave !== localStorage.getItem(this.key); }
    catch { return false; }
  }
  get undoable() {
    return this.undoStack.length > 0;
  }
  get redoable() {
    return this.redoStack.length > 0;
  }
  private append(stack: string[]) {
    stack.push(this.current);
    let size = 0;
    for (let i = stack.length - 1; i >= 0; i--) {
      size += stack[i].length;
      if (i < stack.length - 1 && (stack.length - i > 60 || size > 24_000_000)) {
        stack.splice(0, i + 1);
        break;
      }
    }
  }
  private save(next: string, action: SnapshotAction) {
    this.current = next;
    try {
      this.lastAutosave = saveWorkspace(this.key, next, storeKey);
      this.saved = true;
    } catch {
      this.saved = false;
    }
    this.publish(action);
  }
  private publish(action: SnapshotAction) {
    // Pass the immutable validated history image on even if this show no
    // longer fits in localStorage. A secondary store cannot cancel an edit.
    try { this.snapshot?.(this.current, this.show, action, this.saved); } catch { /* The workspace remains editable. */ }
  }
  cancel() {
    this.show = expandDeclarations(JSON.parse(this.current));
  }
  commit(author?: Author) {
    let value: string;
    try {
      if (author) recordEdits(JSON.parse(this.current), this.show, author);
      value = serializeAutosave(validateShow(this.show));
    } catch (e) {
      this.cancel();
      throw e;
    }
    if (value === this.current) return;
    this.append(this.undoStack);
    this.redoStack.length = 0;
    this.save(value, 'edit');
  }
  /** Call after checking the proposal's source against the live show. Unlike
   * ordinary edits, a reviewed replacement must save before changing the
   * active show, either history stack or the recovery journal. */
  applyReviewed(next: Show, author?: Author): Show {
    if (serializeAutosave(this.show) !== this.current)
      throw Error('Finish the current edit and reopen the review before applying.');
    const baseline = this.lastAutosave;
    if (baseline === undefined)
      throw Error('Studio could not verify the original autosave. Export the current show and reopen it before applying.');
    // CAD drafts can share layers with the local show. Detach links and
    // record ownership only on the candidate, including on a failed retry.
    const candidate = structuredClone(next);
    detachEdits(candidate);
    if (author) recordEdits(JSON.parse(this.current), candidate, author);
    const value = serializeAutosave(validateShow(candidate));
    const check = () => {
      if (localStorage.getItem(this.key) !== baseline)
        throw Error('Another tab changed the saved show. Reopen Studio and review the changes again.');
    };
    let stored: string;
    try {
      if (value === this.current && this.saved) {
        check();
        return this.show;
      }
      stored = saveWorkspace(this.key, value, storeKey, check);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError')
        throw new ReviewStorageError('The revision did not fit in browser storage. Free space and try again. The show is unchanged.');
      if (error instanceof DOMException && ['SecurityError', 'NotAllowedError'].includes(error.name))
        throw new ReviewStorageError('Studio could not read or save the review. Allow browser storage and try again. The show is unchanged.');
      throw error;
    }
    this.lastAutosave = stored;
    this.saved = true;
    // Persisting an unsaved ordinary edit does not create a second edit.
    if (value === this.current) return this.show;
    this.append(this.undoStack);
    this.redoStack.length = 0;
    this.current = value;
    this.show = candidate;
    this.publish('edit');
    return candidate;
  }
  move(forward: boolean) {
    const next = (forward ? this.redoStack : this.undoStack).pop();
    if (!next) return;
    this.append(forward ? this.undoStack : this.redoStack);
    this.show = expandDeclarations(JSON.parse(next));
    this.save(next, forward ? 'redo' : 'undo');
  }
}
