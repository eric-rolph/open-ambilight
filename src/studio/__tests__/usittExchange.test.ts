import { expect, it } from 'vitest';
import { saveUsitt, readUsitt } from '../usittExchange';
import { buildPatch, encodeDmx } from '../patch';
import { ShowEngine } from '../engine';
import { CueStack } from '../cueStack';
import { trackingAt, editTracking } from '../tracking';
import { productionNightfall } from '../nightfallRig';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import type { Show } from '../model';
const read = (s: string) => readUsitt(new TextEncoder().encode(s));
const save = (s: Show) => new TextDecoder().decode(saveUsitt(s));

function playback(show: Show) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const patch = buildPatch(show.fixtures);
  return (i: number, mix = 1) => {
    const cue = show.cues[i];
    const result = engine.render({
      show,
      cue,
      previous: show.cues[i - 1],
      mix,
      time: cue.time + mix * cue.fade,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
    });
    const buffer = encodeDmx(patch, result.rgb);
    return patch.rows.map((row) => buffer[row.spans[0].offset]);
  };
}

it('imports ordinary ETC-style blocks, protects output and replays the two directional clocks', () => {
  const r = read(
    [
      'Ident 3:0',
      'Manufacturer ETC',
      'Console Expression',
      '$$SoftwareVersion 3.1',
      'Clear All',
      'Patch 1 12<513@100 12<514@80 20<1@Hff',
      'Cue 1.2',
      'Text Window, downstage! a comment',
      'Up 2',
      'Chan 12@HFF',
      'FollowOn 4',
      'Cue 5',
      'Up 2 1',
      'Down 4',
      'Chan 20/FL',
      '$$CueBlock 2',
      'Cue 6',
      'Up 0',
      'Chan',
      'Group 10',
      'Chan 5 50',
      'Sub 3',
      'Chan 5 100',
      'EndData',
    ].join('\r\n'),
  );
  const { show } = r;
  expect(r).toMatchObject({ channels: 2, rows: 3, patched: 3 });
  expect(r.preview[0]).toMatchObject({ name: 'Window, downstage', number: '1.2', fade: 2, lit: 1 });
  expect(show.cues[0].name).toBe('Black standby');
  expect(show.fixtures.every((f) => !f.enabled)).toBe(true);
  expect(playback(show)(1)).toEqual([0, 0, 0]);
  const local = structuredClone(show);
  local.fixtures.forEach((f) => (f.enabled = true));
  const simulate = playback(local);
  expect(simulate(1, 0.5)).toEqual([128, 102, 0]);
  expect(simulate(1)).toEqual([255, 204, 0]);
  expect(simulate(2, 0.25)).toEqual([191, 153, 0]);
  expect(simulate(2, 0.5)).toEqual([128, 102, 128]);
  expect(simulate(2, 1)).toEqual([0, 0, 255]);
  expect(simulate(3, 1)).toEqual([0, 0, 0]);
  const stack = new CueStack(local.cues);
  stack.go(0, 1);
  expect(stack.tick(3999, 120)).toBe(false);
  expect(stack.tick(4000, 120)).toBe(true);
  expect(stack.current).toBe(2);
  expect(stack.automatic).toBe(false);
  const text = save(show);
  expect(text).not.toMatch(/Clear|Group|Sub|\$\$/i);
  expect(text).toContain('Cue 1.2');
  expect(text).toContain('Up 2 1');
  expect(text).toContain('FollowOn 4');
  expect(read(text).preview).toEqual(r.preview);
});

it('keeps partial patches and unpatched channels separate, including edits and explicit returns to black', () => {
  const { show, warnings } = read(
    'PATCH 1 1<1@HFF\nCue 1\nChan 1@H01 5@Hff\nCue 2\nChan 1@H80\nCue 3\nChan\nEnddata',
  );
  expect(warnings.join(' ')).toContain('lack a standard patch');
  const id = show.fixtures[1].id;
  expect(trackingAt(show.cues, show.cues[1])?.get(id)?.level).toBe(0);
  show.cues = editTracking(show.cues, {
    index: 0,
    id,
    attr: 'level',
    owner: 'operator',
    operation: 'track',
    value: 0.45,
  });
  const text = save(show);
  expect(text).toContain('5@45');
  expect(text.match(/^Patch .+/gm)).toEqual(['Patch 1 1<1@HFF']);
  const copy = read(text);
  expect(copy.patched).toBe(1);
  expect(trackingAt(copy.show.cues, copy.show.cues[0])?.get(id)?.level).toBe(0.45);
  expect(trackingAt(copy.show.cues, copy.show.cues[1])?.get(id)?.level).toBe(0);
});

it('resolves default 1:1 and patch-only data without producing cues or a clearing instruction', () => {
  const r = read('Ident 3.0\nSet Channels 513\nSet Patch Default\nEndData');
  expect(r.patched).toBe(513);
  expect(r.show.fixtures[512]).toMatchObject({ dmxUniverse: 2, dmxChannel: 1 });
  expect(r.rows).toBe(0);
  const text = save(r.show);
  expect(text).not.toMatch(/^Cue |^Clear /im);
  expect(read(text).patched).toBe(513);
});

it('handles point cues, delayed snaps, seconds and clocks, and a single directional time', () => {
  const r = read('Cue1\nUp 0\nChan 1 50\nCue2.3\nDown 0:00:01.5 .5\nChan 1 10\n');
  expect(r.preview[1].fade).toBe(2);
  expect(save(r.show)).toContain('Up 1.5 0.5');
  expect(save(r.show)).toContain('Down 1.5 0.5');
});

it('moves 400 dimmers through 32 independent full snapshots and checks all 12,800 encoded bytes', () => {
  const range = Array.from({ length: 400 }, (_, i) => i);
  const input = [
    'Ident 3:0',
    ...range.map((n) => 'Patch 1 ' + (n + 1) + '<' + (Math.floor(n / 25) * 512 + (n % 25) + 1) + '@100'),
  ];
  const values = Array.from({ length: 32 }, (_, i) => range.map((n) => (i * 31 + n * 17) % 256));
  for (const [i, row] of values.entries()) {
    input.push('Cue ' + (i + 1), 'Up 0');
    for (let j = 0; j < 400; j += 6)
      input.push(
        'Chan ' +
          row
            .slice(j, j + 6)
            .map((v, k) => j + k + 1 + '@H' + v.toString(16))
            .join(' '),
      );
  }
  const { show } = read(input.join('\n'));
  const text = save(show);
  expect(text.split('\r\n').every((l) => l.length <= 80)).toBe(true);
  const copy = read(text);
  expect(copy.rows).toBe(32);
  expect(buildPatch(copy.show.fixtures).universes).toHaveLength(16);
  copy.show.fixtures.forEach((f) => (f.enabled = true));
  const frame = playback(copy.show);
  for (let i = 31; i >= 0; i--) expect(frame(i)).toEqual(values[i]);
});

it('diagnoses negative and repeated dimmers instead of guessing their intended universes', () => {
  expect(() => read('Patch 1 1<32767@100 2<-32768@100 3<32767@100')).toThrow(
    /3 assignments, 1 negative addresses, 1 repeated dimmers/,
  );
});
it.each([
  'Cue 1\nChan 1@101',
  'Cue 1\nChan 1@8 1@FF',
  'Cue 1\nChan 1@10\nPart 1',
  'Cue 2\nChan 1@50\nCue 1\nChan 2@4',
  'Cue 1\nChan 1@H33\nLink 2',
  'Patch 2 1<1@100',
  'Cue 1 2\nChan 1@99',
  'Cue 1\n$$ChanMove 1@Hff',
  'Cue 1\nChan 1@Hff\nFollowOn 3',
  'Cue 1\nUP 115 6\nChan 1 100',
  'Patch 1 1<0@100',
  'Set Patch Default\nPatch 1 1<1@100',
  'Patch 1 2<3@0',
  'Ident 3:0\nEndData\nPatch 1 1<1@100',
  'Set Channels 9999\nSet Patch Default',
])('refuses unsupported or ambiguous ASCII input %#', (data) => expect(() => read(data)).toThrow());

it('does not collapse an edited gang, moving heads, cue effects or nonrepresentable percentages', () => {
  const { show } = read('Patch 1 1<1@100 1<2@80\nCue 1\nChan 1 100');
  show.cues[0].tracking![show.fixtures[1].id].level!.value = 0.4;
  expect(() => save(show)).toThrow(/proportion/);
  show.cues[0].tracking![show.fixtures[0].id].level!.value = 0.123;
  show.cues[0].tracking![show.fixtures[1].id].level!.value = 0.123 * 0.8;
  expect(() => save(show)).toThrow(/8-bit levels/);
  show.cues[0].layers[0].effect = 'spark';
  expect(() => save(show)).toThrow(/black base/);
  expect(() => save(productionNightfall(false, 'redrocks'))).toThrow(/MVR/);
});
