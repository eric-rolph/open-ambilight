import { expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { maLabelLines, maLabelPlan } from '../maLabelPlan';
import { checkReturn } from '../nativeReturn';
import { createShow } from '../presets';
const text = (label: string) =>
  '<GMA3 DataVersion="2.5.1.1"><Sequence Tracking="Yes"><Cue No="  1" Name="' +
  label +
  '"><Part Name="' +
  label +
  '"><PresetData><Phaser IDType="0" ID="301" Attribute="ColorRGB_R" GridPos="85"><Step Absolute="*100" Accel="*0" AbsolutePhys="*0"/></Phaser></PresetData></Part></Cue><Cue No="2" Name="Keep"/></Sequence></GMA3>';
const original = strToU8(text('Intro'));
const revised = strToU8(text('First light'));
it('generates only explicit offline label lines for the intended sequence and existing changed cues', () => {
  const plan = maLabelPlan(original, revised)!;
  expect(maLabelLines(plan, '9001')).toEqual(['Label Sequence 9001 Cue 1 "First light"']);
  expect(maLabelPlan(original, original)).toBeUndefined();
  for (const id of ['', '0', '0001', '1.0', '1;', '1 Cue 3', '3\n', '100000'])
    expect(() => maLabelLines(plan, id)).toThrow();
  expect(() => maLabelPlan(original, strToU8(text('First light').replace('*100', '*80')))).toThrow(
    /Only cue/,
  );
  expect(() => maLabelPlan(original, strToU8(text('First light').replace('No="2"', 'No="3"')))).toThrow(
    /removed/,
  );
});
it('leaves separate parts, unsafe text and out of scope numbering to the operator', () => {
  const file = (label: string, extra: string) => strToU8(text(label).replace('</Part>', '</Part>' + extra));
  expect(
    maLabelPlan(file('Intro', '<Part No="2"/>'), file('First light', '<Part No="2"/>'))?.blocked,
  ).toMatch(/multiple/);
  expect(maLabelPlan(original, strToU8(text('A &amp; B')))?.blocked).toMatch(/manually/);
  for (const label of ['Test"', '; Go', 'Test$', '<cmd>', 'A\\', 'Two\nlines', ' ', ' A', 'A'.repeat(81)])
    expect(() => maLabelLines({ edits: [{ number: 1, label }] }, '1')).toThrow();
  expect(() => maLabelLines({ edits: [{ number: 1.5, label: 'Home' }] }, '1')).toThrow();
});
it('brings changed cue values into view even when the grid changes too', () => {
  const after = strToU8(
    text('Intro').replace('GridPos="85"', '').replace('*100', '*95.4').replace('*0', '0'),
  );
  const report = checkReturn(createShow(), 'xml', original, after);
  expect(report.issues).toHaveLength(1);
  expect(report.issues[0]).toMatch(/Step 1 · Absolute .*95\.4.*GridPos.*through Cue 2/);
  expect(report.notes[0]).toMatch(/Absolute × 1.*Accel × 1.*GridPos × 1/);
});
