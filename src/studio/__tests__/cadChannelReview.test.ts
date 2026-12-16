import { describe, expect, it } from 'vitest';
import {
  channelCsv,
  channelMatches,
  channelStatus,
  channelWord,
  type ReviewFrame,
} from '../cadChannelReview';
import { cadChannel, packCadChannels } from '../cadChannels';
import { createShow, fixture } from '../presets';
import { buildPatch, encodeDmx } from '../patch';
import { makeExecutor } from '../executorDesign';
import { sampleCadCue } from '../mvrCadPreview';
import { applyPersonality } from '../personalities';
import { pixelDecoder } from '../pixelDecoder';
import type { Show } from '../model';
import { touringModes } from '../touring';

function sample(before: Show, after: Show): ReviewFrame {
  const left = buildPatch(before.fixtures),
    right = buildPatch(after.fixtures);
  const colors = new Map<string, Uint8Array>();
  return {
    before,
    after,
    packet: packCadChannels(left, right, encodeDmx(left, colors), encodeDmx(right, colors), 3),
    proposal: 'Proposed',
    row: { index: 0, name: 'Look' },
    age: 0.25,
  };
}
function example() {
  const show = createShow('blank');
  show.fixtures = [
    fixture('strip', 'rim', 0.5, 0.5, 0.1, {
      name: 'Front LED',
      ledCount: 2,
      id: 'front',
      dmxUniverse: 1,
      dmxChannel: 509,
    }),
  ];
  return show;
}
describe('Paused comparison', () => {
  it('keeps the first missing byte distinct from zero and selects exact addresses across padding', () => {
    const a = example(),
      b = structuredClone(a);
    b.fixtures[0].dmxChannel = 506;
    b.fixtures[0].name = '=2+2';
    const frame = sample(a, b);
    expect(channelMatches(frame, 'bytes', '')).toHaveLength(0);
    expect(channelMatches(frame, 'differences', '')).toHaveLength(9);
    expect(channelMatches(frame, 'all', 'U1')).toHaveLength(6);
    expect(channelMatches(frame, 'all', 'U1.512')).toHaveLength(0);
    expect(channelMatches(frame, 'released', 'u2.1')).toEqual(Uint32Array.of(6));
    expect(channelMatches(frame, 'added', 'red')).toEqual(Uint32Array.of(0));
    expect(channelMatches(frame, 'all', '#1')).toHaveLength(9);
    expect(channelMatches(frame, 'all', 'FRONT LED')).toHaveLength(6);
    expect(channelMatches(frame, 'assignment', '')).toEqual(Uint32Array.of(3, 4, 5));
    expect(channelStatus(frame, cadChannel(frame.packet, 3))).toBe('Reassigned');
    const text = channelCsv(frame, channelMatches(frame, 'added', '1.506'));
    expect(text.split('\r\n')).toHaveLength(3);
    expect(text).toContain(`"Added","","","","","","","","front","'=2+2","RGB",1,"LED 1 · Red","Yes",0`);
    expect(() => channelCsv(frame, new Uint32Array(100001))).toThrow(/Narrow/);
  });
  it('limits lookup buffers to the requested slots even on a million-channel strip', () => {
    const a = example();
    Object.assign(a.fixtures[0], { profile: 'rgbw', ledCount: 250000, dmxUniverse: 30815, dmxChannel: 1 });
    const frame = sample(a, a);
    expect(frame.packet.count).toBe(1_000_000);
    for (const query of ['DMX U32768.064', 'dmx: u32768 / 64', 'Ｕ３２７６８．０６４', '32768:64']) {
      const result = channelMatches(frame, 'all', query);
      expect(result).toEqual(Uint32Array.of(999999));
      expect(result.buffer.byteLength).toBe(4);
    }
    const first = channelMatches(frame, 'all', 'U30815');
    expect(first.buffer.byteLength).toBe(512 * 4);
    expect(first[511]).toBe(511);
    expect(channelMatches(frame, 'all', 'U32768')).toHaveLength(64);
    for (const query of ['U30814', 'U32768.065', 'U30815.513', 'U30816.0', 'U30815..1', '#0'])
      expect(channelMatches(frame, 'all', query)).toHaveLength(0);
    const white = channelMatches(frame, 'all', 'White');
    expect(white).toHaveLength(250000);
    expect(white[249999]).toBe(999999);
  });
  it('invalidates label matches by owner and preserves LED numbers and filters', () => {
    const a = example();
    a.fixtures.push({ ...a.fixtures[0], name: 'Floor', id: 'floor', dmxUniverse: 4, dmxChannel: 1 });
    const b = structuredClone(a);
    b.fixtures.reverse();
    b.fixtures[0].name = 'Deck';
    const frame = sample(a, b);
    expect(channelMatches(frame, 'all', 'LED 2 · Blue')).toEqual(Uint32Array.of(5, 11));
    expect(channelMatches(frame, 'all', 'LED 1')).toEqual(Uint32Array.of(0, 1, 2, 6, 7, 8));
    expect(channelMatches(frame, 'all', 'Deck')).toEqual(Uint32Array.of(6, 7, 8, 9, 10, 11));
    expect(channelMatches(frame, 'assignment', 'DMX U4.003')).toHaveLength(0);
    expect(channelMatches(frame, 'all', 'U3')).toHaveLength(0);
  });
  it.each([
    [0, 90],
    [90, -90],
  ])('flags only coarse and fine tilt when a GLP rail rolls from %i to %i°', (from, to) => {
    const a = example();
    const mode = touringModes().find((m) => m.catalog === 'x4-bar-20-89')!;
    a.fixtures = [applyPersonality(fixture('strip', 'truss', 0.5, 0.5, 0.5, { rotation: from }), mode, true)];
    const b = structuredClone(a);
    b.fixtures[0].rotation = to;
    const frame = sample(a, b);
    expect(channelMatches(frame, 'assignment', '')).toEqual(Uint32Array.of(0, 1));
    expect(channelMatches(frame, 'differences', 'tilt fine')).toEqual(Uint32Array.of(1));
    expect(channelStatus(frame, cadChannel(frame.packet, 1))).toContain('Remapped');
    b.fixtures[0].rotation = from + 360;
    expect(channelMatches(sample(a, b), 'assignment', '')).toHaveLength(0);
  });
  it('detects a changed declaration at the same local slot with identical bytes', () => {
    const a = example();
    a.fixtures = [applyPersonality(fixture('moving_head', 'truss', 0.5, 0.5, 0.1), pixelDecoder(8), true)];
    const b = structuredClone(a);
    b.fixtures[0].personality!.channels[0].name = 'Custom red';
    const frame = sample(a, b);
    expect(channelMatches(frame, 'assignment', '')).toEqual(Uint32Array.of(0));
    expect(channelMatches(frame, 'differences', 'custom red')).toEqual(Uint32Array.of(0));
    expect(channelStatus(frame, cadChannel(frame.packet, 0))).toBe('Remapped');
    expect(channelMatches(frame, 'bytes', '')).toHaveLength(0);
  });
  it('reads verified high and low bytes in either order even when a mode changes', () => {
    const show = example(),
      next = example();
    const head = fixture('moving_head', 'truss', 0.5, 0.5, 0.1, { id: 'unit' });
    show.fixtures = [head];
    next.fixtures = [
      applyPersonality(head, {
        name: 'Reverse',
        manufacturer: 'Test',
        mode: 'Split',
        cells: 1,
        panRange: 540,
        tiltRange: 270,
        channels: [
          { name: 'Fine', role: 'dimmerFine' },
          { name: 'Null', role: 'off' },
          { name: 'Coarse', role: 'dimmer' },
        ],
      }),
    ];
    const a = buildPatch(show.fixtures),
      b = buildPatch(next.fixtures);
    const left = encodeDmx(a, new Map()),
      right = encodeDmx(b, new Map());
    left.set([0x12, 0x34], a.rows[0].spans[0].offset);
    right.set([0x56, 0, 0x78], b.rows[0].spans[0].offset);
    const frame = { ...sample(show, next), packet: packCadChannels(a, b, left, right, 1) };
    expect(channelWord(frame, cadChannel(frame.packet, 1), true)).toMatchObject({
      coarse: 1,
      fine: 2,
      value: 0x1234,
    });
    for (const index of [0, 2]) {
      expect(channelWord(frame, cadChannel(frame.packet, index), false)).toMatchObject({
        coarse: 3,
        fine: 1,
        value: 0x7856,
      });
    }
    expect(channelWord(frame, cadChannel(frame.packet, 1), false)).toBeUndefined();
    expect(channelWord(frame, cadChannel(frame.packet, 4), false)).toBeUndefined();
  });

  it('emits no preview aim for a muted head and labels isolated snapshots with elapsed time only', () => {
    const a = example();
    a.fixtures = [fixture('moving_head', 'truss', 0.5, 0.5, 0.1, { id: 'head', enabled: false })];
    a.executors = [makeExecutor(2, [a.cues[0]])];
    const row = {
      slot: 2,
      index: 0,
      name: 'Entrance',
      layers: 0,
      effects: [],
      paths: 0,
      tracked: 0,
      focuses: 0,
      adjusted: 0,
      skipped: 0,
    };
    const recall = sampleCadCue(a, row, 0.25);
    expect(recall.outputAim.has('head')).toBe(false);
    expect(recall.frame.fxTime).toBe(-1);
    expect(sampleCadCue(a, { ...row, slot: undefined }, 0.25).frame.fxTime).toBeGreaterThan(0);
    const patch = buildPatch(a.fixtures);
    const raw = encodeDmx(patch, recall.frame.rgb, false, recall.outputAim);
    const frame = {
      ...sample(a, a),
      packet: packCadChannels(patch, patch, raw, raw, recall.age),
      row,
      age: recall.age,
    };
    expect(channelCsv(frame, channelMatches(frame, 'all', ''))).toContain(
      '"Isolated playback",2,1,"Entrance","",1,',
    );
    for (let i = 0; i < 8; i++) expect(cadChannel(frame.packet, i).to).toBe(0);
  });
});
