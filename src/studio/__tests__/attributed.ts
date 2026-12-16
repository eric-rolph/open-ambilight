import type { Show } from '../model';
import { recordEdits, type Author } from '../programFields';

/** A raw editor operation supplies the values. The draft also records its source. */
export function attributed(before: Show, expected: Show, author: Author = 'assistant') {
  const copy = structuredClone(expected);
  recordEdits(before, copy, author);
  return copy;
}
