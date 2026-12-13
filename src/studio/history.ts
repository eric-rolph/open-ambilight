import { validateShow, type Show } from './model';

export const storeKey = 'open-ambilight-studio-6';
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
