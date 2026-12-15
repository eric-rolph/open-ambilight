import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import { equipment, matchedPose } from '../equipment';
import { catalogGobo, matchingDetent, wheelMotion } from '../goboSlots';
import { buildPatch, encodeDmx, holdChannel } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { trackingIssue } from '../tracking';
import { trackingContext } from '../trackingCommands';
import { vl3600 } from '../vl3600';
import { readVl, vlWord } from '../vlOptics';

function rig(extended: boolean, legacy = false) {
  const show = createShow('blank');
  const f = fixture('moving_head', 'truss', 0.3, 0.2, 0.4, { id: 'a', dmxChannel: 27 });
  const mode = vl3600(extended, legacy);
  show.fixtures = [applyPersonality(f, mode, true)];
  const patch = buildPatch(show.fixtures);
  expect(patch.valid).toBe(true);
  return { show, patch, fixture: show.fixtures[0], id: mode.catalog!, base: f.dmxChannel - 1 };
}
const rgb = new Map([['a', Uint8Array.of(126, 63, 0)]]);

describe.each([false, true])('Vari-Lite banked selectors, extended = %s', (extended) => {
  it('isolates spin and step from static defaults, framing, control and reserved channels', () => {
    const { patch, show, fixture: f, id, base } = rig(extended);
    const aim = {
      pan: f.pan, tilt: f.tilt, zoom: f.zoom, focusDistance: f.focusDistance,
      indexedGobo: id + ':7@stepforward100', secondGobo: id + ':3@reverse1',
      prism1: id + ':1@stepreverse100', prism2: id + ':1@index0',
    };
    const aims = new Map([['a', aim]]);
    const expected = encodeDmx(patch, rgb);
    const offset = base + 9;
    expected.set([118, 255, 255], offset + 20);
    expected.set([148, 127, 244], offset + 24);
    expected.set([18, 0, 0], offset + 38);
    expected.set([8, 0, 0], offset + 41);
    const packet = encodeDmx(patch, rgb, false, aims);
    expect(packet).toEqual(expected);
    const frame = { rgb: new Map(), aim: new Map() };
    const slots = packet.slice(10, 522);
    const rx = { records: new Map([[1, { slots, expires: 30 }]]) };
    const faults = new Map<string, string>();
    function read() {
      return paintConsole(frame, rx, 0, patch, show, false, undefined, faults).aim.get('a')!;
    }
    expect(read()).toMatchObject({ indexedGobo: aim.indexedGobo, secondGobo: aim.secondGobo,
      prism1: aim.prism1, prism2: aim.prism2 });
    expect(faults.size).toBe(0);
    slots[base + 37] = 21;
    expect(read().prism1).toBeUndefined();
    expect(faults.get('a')).toContain('unsupported selector');
    slots[base + 37] = 20;
    slots.set([128, 0], base + 38);
    expect(read().prism1).toBe(id + ':1');
    expect(faults.get('a')).toContain('unknown angle');
    slots[base + 22] = 91;
    expect(read().indexedGobo).toBeUndefined();
    expect(faults.get('a')).toContain('unsupported wheel control');
    for (const dark of [
      encodeDmx(patch, rgb, true, aims), encodeDmx(patch, new Map(), false, aims),
      encodeDmx(patch, new Map([['a', new Uint8Array(3)]]), false, aims),
    ]) {
      for (const [n, detent] of [[20, 38], [24, 68], [38, 8], [41, 8]]) {
        expect([...dark.slice(offset + n, offset + n + 3)]).toEqual([detent, ...(n === 41 ? [0,0] : [127,255])]);
        for (const slot of [n-1,n,n+1]) expect(holdChannel(patch.rows[0].custom!, slot)).toBe(false);
      }
      // Preserving the frame motors must be independent of clearing the four selectors.
      expect(holdChannel(patch.rows[0].custom!, 36)).toBe(true);
    }
  });
  it('preserves legacy static profiles, hides drives from AI and rejects invented controls', () => {
    const { show, patch, fixture: f, id } = rig(extended, true);
    expect(trackingContext(show, 0, 0).join(' ')).not.toMatch(/@forward|VLFX|prism1/);
    expect(trackingIssue(f, 'indexedGobo', id + ':3')).toBeUndefined();
    expect(trackingIssue(f, 'indexedGobo', id + ':3@reverse10')).toBeTruthy();
    expect(trackingIssue(f, 'prism1')).toBeTruthy();
    expect(patch.rows[0].custom?.drives).toBeUndefined();
    const current = rig(extended);
    const token = id + ':2@stepreverse33';
    expect(matchingDetent(current.fixture, f, 'indexedGobo', token)).toBeUndefined();
    expect(matchingDetent(current.fixture, rig(!extended).fixture, 'secondGobo', token))
      .toBe('vl3600-' + (extended ? 49 : 54) + ':2@stepreverse33');
    for (const value of ['0@stepforward10','1@stepreverse0','1@stepindex10','4@index50','1@reverse101'])
      expect(trackingIssue(current.fixture, 'secondGobo', id + ':' + value)).toBeTruthy();
  });
  it('supports independent assistant edits and previews a stepped VLFX insert', () => {
    const { show, fixture: f, id } = rig(extended);
    expect(trackingContext(show, 0, 0).join(' ')).toContain('secondgobo = VLFX');
    const plan = buildPlan(show, { cue: 0, layer: 0, fixture: 0 }, [
      'cue 1 fixture 1 prism1 1@index0 track',
      'cue 1 fixture 1 prism2 1@stepforward40 track',
      'cue 1 fixture 1 secondgobo 3@stepreverse100 track',
    ].join('\n'));
    const row = plan.show.cues[0].tracking!.a;
    expect(row.prism1?.value).toBe(id + ':1@index0');
    expect(row.prism2?.value).toBe(id + ':1@stepforward40');
    expect(row.secondGobo?.value).toBe(id + ':3@stepreverse100');
    const spec = equipment(f);
    const pose = (t: number) => matchedPose(f, { pan: 0, tilt: 0, secondGobo: row.secondGobo!.value! }, spec, t);
    expect(pose(0).gobo).toBe('bars');
    expect(pose(0).rotation).toBe(pose(0.01).rotation);
    expect(pose(0.1).rotation! - pose(0).rotation!).toBeCloseTo(-Math.PI / 6);
  });
});

it('round trips every canonical index, spin and step speed across the selector banks', () => {
  const tested = ['indexedGobo','secondGobo','prism1','prism2'] as const;
  for (const key of tested) {
    for (const drive of ['index', 'forward', 'reverse', 'stepforward', 'stepreverse']) {
      for (let n = drive === 'index' ? 0 : 1; n <= 100; n++) {
        const suffix = '@' + drive + n;
        const token = 'vl3600-49:1' + suffix;
        const selector = catalogGobo(key, token)!.byte;
        const word = vlWord(wheelMotion(token));
        expect(readVl(key, selector, word)).toEqual({ slot: 1, suffix });
      }
    }
  }
  for (const sel of [0,5,41,45,81,85,121,255]) expect(readVl('indexedGobo',sel,0)?.slot).toBe(0);
  for (const sel of [0,10,80,90,160,170,240,255]) expect(readVl('secondGobo',sel,0)?.slot).toBe(0);
  for (const sel of [21, 255]) expect(readVl('prism1',sel,0)).toBeUndefined();
  expect(readVl('prism2', 15, 32756)?.suffix).toBe('@reverse1');
  for (const w of [32757, 32780]) expect(readVl('prism2', 15, w)?.suffix).toBeUndefined();
  expect(readVl('prism2', 15, 32781)?.suffix).toBe('@forward1');
});
