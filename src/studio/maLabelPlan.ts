import { maXmlCopy, parseMaObjectXml } from './maObjects';

type Edit = { number: number; label: string };
export type LabelPlan = { edits: Edit[]; blocked?: string };

// A printable list for a human operator in a duplicate show. No network,
// clipboard, macro import, command execution or implicit selected sequence.
export function maLabelPlan(original: Uint8Array, revision: Uint8Array): LabelPlan | undefined {
  const source = parseMaObjectXml(original);
  if (source?.kind !== 'sequence') return;
  const target = parseMaObjectXml(revision);
  if (target?.kind !== 'sequence') throw Error('Choose a revised sequence.');
  const edited = new Map(target.labels.map((l) => [l.number, l.value]));
  const copy = maXmlCopy(source.raw);
  const edits: Edit[] = [];
  for (const record of source.labels) {
    const label = edited.get(record.number);
    if (label === undefined) throw Error('A cue was removed from the revision.');
    if (label === record.value) continue;
    const cue = record.fields[0];
    const parts = Array.from(cue.childNodes).filter((n) => n.nodeType === 1 && n.nodeName === 'Part');
    const part = record.fields[1];
    if (
      parts.length &&
      (parts.length !== 1 || !part || !/^(?:0+(?:\.0+)?)?$/.test(part.getAttribute('No')?.trim() ?? ''))
    )
      return {
        edits: [],
        blocked:
          'Cue ' +
          record.number +
          ' has independent or multiple parts. Review the labels manually on the desk.',
      };
    if (!valid(label))
      return {
        edits: [],
        blocked:
          'Review cue ' +
          record.number +
          ' manually. Label text accepts up to 80 letters, digits, spaces, underscores or hyphens.',
      };
    copy.label(record, label);
    edits.push({ number: record.number, label });
  }
  const expected = copy.finish();
  if (expected.length !== revision.length || expected.some((v, i) => v !== revision[i]))
    throw Error('Only cue labels and their matching default parts can change in a label plan.');
  if (edits.length) return { edits };
}
function valid(s: string) {
  return s.trim() === s && /^[\p{L}\p{M}\p{N} _-]{1,80}$/u.test(s) && s.trim().length > 0;
}
export function maLabelLines(plan: LabelPlan, slot: string) {
  if (!/^[1-9]\d{0,4}$/.test(slot)) throw Error('Enter the sequence number from the offline copy.');
  if (plan.blocked || !plan.edits.length) throw Error('Review labels on the console.');
  return plan.edits.map(({ number, label }) => {
    if (!Number.isSafeInteger(number) || number < 1 || number > 999999999 || !valid(label))
      throw Error('Invalid cue number or label.');
    return 'Label Sequence ' + slot + ' Cue ' + number + ' "' + label + '"';
  });
}
