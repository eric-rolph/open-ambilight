import { validateShow, type Show } from './model';
import { expandDeclarations, serializeAutosave } from './fixtureStorage';
import { saveWorkspace } from './workspaceStorage';
import { recordEdits, type Author } from './programFields';

export const storeKey = 'open-ambilight-studio-6';
export type SnapshotAction = 'edit' | 'undo' | 'redo' | 'checkpoint';
export type SnapshotSink = (text: string, show: Show, action: SnapshotAction, local: boolean) => void;

// A returning user can have both a workspace and a separate extended
// Nightfall project, each with its own set list. Leave both slots intact.
// Fresh installs retain the ordinary workspace key (also used by the launcher).
export function homeProject(view: string | null, resume = false) {
  const extended = storeKey + '-home-extended';
  const festival = storeKey + '-home-festival';
  const choice = storeKey + '-festival-slot';
  let main = festival, workspace = false, priorHome = false, savedFestival = false;
  try {
    const exists = (key: string) => !!(localStorage.getItem(key) || localStorage.getItem(key + '-running-order'));
    workspace = exists(storeKey);
    priorHome = exists(extended);
    savedFestival = exists(festival);
    const selected = localStorage.getItem(choice);
    if (!savedFestival && (selected === storeKey || (!selected && !workspace && !priorHome))) {
      // If the choice cannot be stored, keep the dedicated key on reload.
      if (!selected) localStorage.setItem(choice, storeKey);
      main = storeKey;
    }
  } catch { /* Private browsing can disable local storage. */ }
  const previous = main !== storeKey && (workspace || priorHome);
  const resumeOld = resume && !savedFestival && previous;
  const key = view === 'workspace' ? storeKey
    : view === 'workspace-extended' && priorHome ? extended
    : resumeOld ? (priorHome ? extended : storeKey) : main;
  const saved = key !== main;
  return {
    key,
    saved,
    switchLabel: saved ? 'Back to Studio' : previous ? 'Resume saved show' : '',
    destination: saved ? './' : priorHome ? './?show=workspace-extended' : './?show=workspace',
    // Both earlier projects remain one click away from the Show menu.
    olderWorkspace: previous && !saved && priorHome && workspace,
  };
}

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
  ) {
    this.current = serializeAutosave(validateShow(show));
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
    // Pass the immutable validated history image on even if this show no
    // longer fits in localStorage. A secondary store cannot cancel an edit.
    try { this.snapshot?.(next, this.show, action, this.saved); } catch { /* The workspace remains editable. */ }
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
  move(forward: boolean) {
    const next = (forward ? this.redoStack : this.undoStack).pop();
    if (!next) return;
    this.append(forward ? this.undoStack : this.redoStack);
    this.show = expandDeclarations(JSON.parse(next));
    this.save(next, forward ? 'redo' : 'undo');
  }
}
