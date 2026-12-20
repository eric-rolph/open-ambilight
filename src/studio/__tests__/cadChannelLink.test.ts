import { describe, expect, it } from 'vitest';
import { channelLink } from '../cadChannelLink';
import { channelMatches, type ReviewFrame } from '../cadChannelReview';
import { cadChannel, packCadChannels } from '../cadChannels';
import type { Fixture } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { pixelDecoder } from '../pixelDecoder';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

function sample(from: Fixture[], to: Fixture[]): ReviewFrame {
  const before = createShow('blank'), after = createShow('blank');
  before.fixtures = from;
  after.fixtures = to;
  const encode = (fixtures: Fixture[]) => {
    const patch = buildPatch(fixtures);
    const colors = new Map(fixtures.map(f => [f.id, new Uint8Array(3 * f.ledCount).fill(127)]));
    const aims = new Map(fixtures.filter(f => f.enabled).map(f => [f.id, {
      pan: 0, tilt: 0, fixedGobo: f.personality?.catalog + ':2',
    }]));
    return { patch, bytes: encodeDmx(patch, colors, false, aims) };
  };
  const a = encode(from), b = encode(to);
  return {
    before, after,
    packet: packCadChannels(a.patch, b.patch, a.bytes, b.bytes, 1),
    row: { index: 0, name: 'Look' }, age: 1, proposal: 'Review',
  };
}

const head = () => fixture('moving_head', 'truss', 0.5, 0.5, 0.1,
  { id: 'head', dmxUniverse: 1, dmxChannel: 1 });
function rivale(slots: number, enabled = true) {
  return applyPersonality(head(), touringModes().find(m => m.catalog === 'rivale-' + slots)!, enabled);
}
function follow(frame: ReviewFrame, address: string, before = true) {
  const row = cadChannel(frame.packet, channelMatches(frame, 'all', address)[0]);
  return channelLink(frame, row, before);
}

describe('Follow a mapped control to its other physical address', () => {
  it('follows the Rivale fixed wheel both ways with actual sampled bytes, including muted and enabled modes', () => {
    const frame = sample([rivale(65)], [rivale(42, false)]);
    const copy = structuredClone(frame);
    expect(follow(frame, 'U1.035')).toEqual({ address: 'U1.024', byte: 0, muted: true });
    expect(follow(frame, 'U1.024', false)).toEqual({ address: 'U1.035', byte: 24, muted: false });
    expect(follow(frame, 'U1.035', false)?.address).toBe('U1.051');
    expect(frame).toEqual(copy);
    const virtual = sample([rivale(65)], [rivale(42)]);
    expect(follow(virtual, 'U1.035')).toEqual({ address: 'U1.024', byte: 24, muted: false });
  });
  it('separates wheel selectors from drives, individual native motors and coarse from fine', () => {
    const frame = sample([rivale(65)], [rivale(42)]);
    for (const [source, target] of [
      [32, 21], [33, 22], [34, 23], [37, 26], [39, 27], [40, 28],
      [42, 29], [43, 30], [47, 33], [49, 34], [63, 41],
    ]) {
      expect(follow(frame, 'U1.0' + source)?.address).toBe('U1.0' + target);
      expect(follow(frame, 'U1.0' + target, false)?.address).toBe('U1.0' + source);
    }
    // Unchanged pan, off, fixed, held, and fine lanes dropped in the smaller mode.
    for (const source of [1, 5, 8, 17, 20, 25, 38, 41, 44, 48, 64])
      expect(follow(frame, 'U1.' + source)).toBeUndefined();
  });
  it('uses stable IDs despite reordered fixtures, renamed labels and a different owner at the same address', () => {
    const a = head();
    const other = { ...a, id: 'other', dmxUniverse: 2 };
    const frame = sample([a, other], [
      { ...other, dmxUniverse: 1 },
      { ...rivale(42), name: 'Renamed', dmxUniverse: 2 },
    ]);
    expect(follow(frame, 'U1.002')?.address).toBe('U2.002');
    expect(follow(frame, 'U1.005')?.address).toBe('U2.008');
    expect(follow(frame, 'U1.005', false)?.address).toBe('U2.005');
    expect(follow(frame, 'U1.006')).toBeUndefined(); // RGB is not CMY.
    expect(follow(frame, 'U2.009', false)).toBeUndefined(); // No fine dimmer on a generic head.
  });
  it('links only corresponding emitter components across padding, custom RGB decoders and generic RGBW', () => {
    const strip = fixture('strip', 'rim', 0.5, 0.5, 0.1,
      { ledCount: 8, id: 'strip', profile: 'rgb', dmxUniverse: 3, dmxChannel: 509 });
    const decoded = applyPersonality({ ...strip, dmxUniverse: 5, dmxChannel: 1 }, pixelDecoder(8), true);
    const frame = sample([strip], [decoded]);
    expect(follow(frame, 'U4.001')).toEqual({ address: 'U5.004', byte: 127, muted: false });
    expect(follow(frame, 'U5.005', false)?.address).toBe('U4.002');
    expect(follow(frame, 'U5.005')).toBeUndefined();
    const rgbw = sample([decoded], [{ ...strip, profile: 'rgbw', ledCount: 2 }]);
    expect(follow(rgbw, 'U5.006')?.address).toBe('U4.003');
    expect(follow(rgbw, 'U4.004', false)).toBeUndefined();
    expect(follow(rgbw, 'U5.007')).toBeUndefined();
  });
  it('keeps full local offsets for a quarter-million pixel strip', () => {
    const strip = fixture('strip', 'rim', 0.5, 0.5, 0.1,
      { ledCount: 250000, id: 'strip', profile: 'rgbw', dmxUniverse: 30815, dmxChannel: 1 });
    const frame = sample([strip], [{ ...strip, dmxUniverse: 1 }]);
    expect(follow(frame, 'U32768.064')?.address).toBe('U1954.064');
    expect(follow(frame, 'U1954.064', false)?.address).toBe('U32768.064');
  });
  it('uses declared parts when fine precedes coarse, ignoring even deliberately misleading names', () => {
    const reversed = applyPersonality(head(), {
      name: 'Split', manufacturer: 'Test', mode: 'Reversed', cells: 1, panRange: 540, tiltRange: 270,
      channels: [
        { name: 'Pan', role: 'dimmerFine' },
        { name: 'Dimmer', role: 'off' },
        { name: 'Fine', role: 'dimmer' },
      ],
    }, true);
    const frame = sample([reversed], [rivale(65)]);
    expect(follow(frame, 'U1.001')?.address).toBe('U1.010');
    expect(follow(frame, 'U1.002')).toBeUndefined();
    expect(follow(frame, 'U1.003')?.address).toBe('U1.009');
    expect(follow(frame, 'U1.001', false)).toBeUndefined();
  });
  it('refuses missing or duplicate IDs, single views, invalid modes and snapshot slot mismatches', () => {
    const a = rivale(65), b = rivale(42);
    const frame = sample([a], [b]);
    const original = cadChannel(frame.packet, channelMatches(frame, 'all', 'U1.035')[0]);
    expect(channelLink(frame, { ...original, from: 0 }, true)).toBeUndefined();
    expect(channelLink(frame, { ...original, beforeSlot: 31 }, true)).toBeUndefined();
    const single = { before: 'A', after: 'B', single: true };
    expect(follow({ ...frame, sides: single }, 'U1.035')).toBeUndefined();
    const before = structuredClone(frame.before), after = structuredClone(frame.after);
    before.fixtures.push({ ...a, dmxUniverse: 2 });
    after.fixtures.push({ ...b, dmxUniverse: 2 });
    expect(follow({ ...frame, before }, 'U1.035')).toBeUndefined();
    expect(follow({ ...frame, after }, 'U1.035')).toBeUndefined();
    for (const replacement of [
      { ...b, id: 'other' }, { ...b, dmxChannel: 2 }, { ...b, ledCount: 0 },
    ]) {
      after.fixtures = [replacement];
      expect(follow({ ...frame, after }, 'U1.035')).toBeUndefined();
    }
  });
});
