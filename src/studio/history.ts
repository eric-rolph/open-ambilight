import { validateShow, type Show } from './model';

export const storeKey = 'open-ambilight-studio-6';

// Choose the home slot once. A visitor can then switch to a local recording,
// build their own show and reload without being sent back to the demo.
export function homeProject(recording: string, previous = false, resume = false) {
  const home = storeKey + '-home-extended';
  const choice = storeKey + '-home-slot';
  let split = false;
  try {
    const selected = localStorage.getItem(choice);
    const hasHome = !!(localStorage.getItem(home) || localStorage.getItem(home + '-running-order'));
    split = selected === home || hasHome;
    if (!split && selected !== storeKey) {
      const project = localStorage.getItem(storeKey);
      if (project) {
        // Keep pre-upgrade projects and their set lists byte-for-byte intact.
        // Do not guess from a user-editable title, duration or fixture count.
        split = true;
        split = JSON.parse(project)?.beatSha256 !== recording;
      }
      localStorage.setItem(choice, split ? home : storeKey);
    }
    if (resume && !hasHome) previous = true;
  } catch {
    // Reading a damaged project or failing to store the choice must never
    // require deleting a save. A full store can still open both projects.
  }
  const saved = split && previous;
  return {
    key: split && !saved ? home : storeKey,
    switchLabel: !split ? '' : saved ? 'Back to Studio' : 'Resume saved show',
    destination: saved ? './' : './?show=workspace',
  };
}

export class History {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private current: string;
  saved = true;
  constructor(
    public show: Show,
    private readonly key = storeKey,
  ) {
    this.current = JSON.stringify(validateShow(show));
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
  private save(next: string) {
    this.current = next;
    try {
      localStorage.setItem(this.key, next);
      this.saved = true;
    } catch {
      this.saved = false;
    }
  }
  cancel() {
    this.show = JSON.parse(this.current);
  }
  commit() {
    let value: string;
    try {
      value = JSON.stringify(validateShow(this.show));
    } catch (e) {
      this.cancel();
      throw e;
    }
    if (value === this.current) return;
    this.append(this.undoStack);
    this.redoStack.length = 0;
    this.save(value);
  }
  move(forward: boolean) {
    const next = (forward ? this.redoStack : this.undoStack).pop();
    if (!next) return;
    this.append(forward ? this.undoStack : this.redoStack);
    this.show = JSON.parse(next);
    this.save(next);
  }
}
