import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { paintConsole } from '../consoleInput';
import { fitBeam } from '../beamControl';
import { framePreset, type Framing } from '../framing';
import type { Show } from '../model';
import { buildPatch, encodeDmx, type Patch } from '../patch';
import { applyPersonality, importGdtf, validatePersonality } from '../personalities';
import { fixture } from '../presets';
import { touringModes } from '../touring';

// Recreate only the channel signature with synthetic XML. No manufacturer
// file, model, image or scene is needed by the test suite.
function source() {
  const attributes = [
    'Blade3A',
    'Blade3Rot',
    'Blade4A',
    'Blade4Rot',
    'Blade1A',
    'Blade1Rot',
    'Blade2A',
    'Blade2Rot',
    'ShaperRot',
  ];
  const anchors: Record<number, [string, string]> = {
    1: ['1', 'Shutter1'],
    2: ['2,3', 'Dimmer'],
    27: ['27,28', 'Focus1'],
    38: ['38,39', 'Pan'],
    40: ['40,41', 'Tilt'],
    42: ['42', 'Control1'],
    48: ['48', 'EffectsSync'],
  };
  const channels: string[] = [];
  for (let i = 1; i <= 48; i++) {
    if ([3, 28, 39, 41].includes(i)) continue;
    if (i < 29 || i > 37) {
      const [offset, kind] = anchors[i] ?? [String(i), 'Reserved'];
      channels.push(
        `<DMXChannel Geometry="Head" Offset="${offset}"><LogicalChannel Attribute="${kind}"><ChannelFunction Attribute="${kind}"/></LogicalChannel></DMXChannel>`,
      );
      continue;
    }
    const kind = attributes[i - 29],
      angle = kind.endsWith('Rot'),
      max = i === 37 ? 83 : 30;
    const labels = angle ? ['CCW Max', '', 'Parallel', '', 'CW Max'] : ['Min', '', 'Med', '', 'Max'];
    const sets = [0, 1, 128, 129, 255]
      .map((n, j) => `<ChannelSet Name="${labels[j]}" DMXFrom="${n}/1"/>`)
      .join('');
    channels.push(`<DMXChannel Geometry="Head" Offset="${i}" InitialFunction="Head_${kind}.${kind}.${kind}">
      <LogicalChannel Attribute="${kind}">
      <ChannelFunction Attribute="${kind}" Name="${kind}" DMXFrom="0/1" Default="${angle ? 128 : 0}/1"
      PhysicalFrom="${angle ? max : -0.1}" PhysicalTo="${angle ? -max : 1.1}">${sets}</ChannelFunction>
      </LogicalChannel></DMXChannel>`);
  }
  return `<GDTF DataVersion="1.2"><FixtureType Manufacturer="Martin Professional" Name="MAC Ultra Performance"
    FixtureTypeID="EB46F8DF-374F-4A1A-9C80-C1FA8C3F61A0">
    <DMXModes><DMXMode Name="Basic" Geometry="Base"><DMXChannels>${channels.reverse().join('')}</DMXChannels></DMXMode></DMXModes>
    <Revisions><Revision Date="2023-03-16T20:42:33"/></Revisions></FixtureType></GDTF>`;
}
const mode = (xml = source()) => importGdtf(zipSync({ 'description.xml': strToU8(xml) }))[0];
const lights = new Map([['key', Uint8Array.of(200, 200, 200)]]);
const head = () => applyPersonality({ ...fixture('spot', 'center'), id: 'key', dmxChannel: 9 }, mode(), true);
const target: Framing = { cuts: [0, 0.2, 0.5, 1], angles: [-30, -15, 0, 30], rotation: 90 };
const output = (patch: Patch, f?: Framing, blackout = false) =>
  encodeDmx(patch, lights, blackout, new Map([['key', { pan: 0, tilt: 0, framing: f }]]));
const start = 10 + 8 + 28;
const frameBytes = (data: Uint8Array) => [...data.slice(start, start + 9)];
const expected = [0, 0, 64, 64, 128, 128, 255, 255, 255];
const neutral = [0, 128, 0, 128, 0, 128, 0, 128, 128];

describe('full-curtain frame import', () => {
  it('uses the verified projected order in the Basic 48-slot revision, independent of XML order', () => {
    const p = mode();
    validatePersonality(p);
    expect(p.channels.slice(28, 37).map((c) => c.role)).toEqual([
      'blade1',
      'blade1Rot',
      'blade2',
      'blade2Rot',
      'blade3',
      'blade3Rot',
      'blade4',
      'blade4Rot',
      'shaperRot',
    ]);
    expect(p.channels[28]).toMatchObject({ name: 'Blade 1 · Top', range: [0, 255, -0.1, 1.1] });
    expect(p.channels[29].range).toEqual([0, 255, -30, 30]);
    expect(p.channels[36].range).toEqual([0, 255, -83, 83]);
    expect(applyPersonality(fixture('spot', 'center'), p).enabled).toBe(false);
  });
  it('declines the whole frame on uncertain orientation, profile, dependency or function', () => {
    const original = source();
    for (const [input, replacement] of [
      ['Martin Professional', 'Someone else'],
      ['MAC Ultra Performance', 'Another model'],
      ['EB46F8DF', 'EE46F8DF'],
      ['2023-03-16', '2024-03-16'],
      ['DataVersion="1.2"', 'DataVersion="1.1"'],
      ['Name="Basic"', 'Name="Extended"'],
      ['Head_Blade2A.', 'Head_Blade3A.'],
      ['Offset="48"', 'Offset="49"'],
      ['Name="Parallel"', 'Name="Rotate"'],
      ['Name="Min"', 'Name="Pulse"'],
      ['Name="Med"', 'Name="Med" PhysicalFrom="1"'],
      ['Name="Blade2Rot"', 'Name="Blade2Rot" ModeMaster="Head_Color1"'],
      ['Name="Blade3A"', 'Name="Blade3A" DMXProfile="Curve"'],
      ['PhysicalFrom="-0.1"', 'PhysicalFrom="0"'],
      ['PhysicalTo="-83"', 'PhysicalTo="83"'],
      ['Default="128/1"', 'Default="0/1"'],
      ['</ChannelFunction>', '</ChannelFunction><ChannelFunction Attribute="NoFeature" DMXFrom="200/1"/>'],
      ['</DMXChannels>', '</DMXChannels><Relations><Relation Master="Head_Blade3A"/></Relations>'],
      [
        '<DMXModes>',
        '<AttributeDefinitions><Attributes><Attribute Name="Blade2Rot" PhysicalUnit="Frequency"/></Attributes></AttributeDefinitions><DMXModes>',
      ],
    ]) {
      const xml = original.replace(input, replacement);
      expect(xml).not.toBe(original);
      const profile = mode(xml);
      expect(
        profile.channels.slice(28, 37).every((c) => c.role === 'off' && c.range === undefined),
        input,
      ).toBe(true);
      expect(profile.channels[1].role).toBe('dimmer');
    }
  });
  it('rejects partial maps, crossed addresses and invalid ranges when loading an edited profile', () => {
    const p = mode();
    for (const [i, range] of [
      [28, [0, 255, 1, 0]],
      [29, [0, 255, -31, 31]],
      [29, [0, 255, 30, -30]],
      [36, [0, 256, -83, 83]],
      [36, [0, 255, -90, 90]],
    ] as const) {
      const q = structuredClone(p);
      q.channels[i].range = [...range];
      expect(() => validatePersonality(q)).toThrow();
    }
    const partial = structuredClone(p);
    partial.channels[30] = { name: 'Unused', role: 'off' };
    expect(() => validatePersonality(partial)).toThrow();
    const swap = structuredClone(p);
    [swap.channels[28], swap.channels[32]] = [swap.channels[32], swap.channels[28]];
    expect(() => validatePersonality(swap)).toThrow();
  });
});

describe('framing wire and console agreement', () => {
  it('holds all nine mechanical slots through blackout, with zero cuts and parallel angles when unprogrammed', () => {
    const h = head(),
      patch = buildPatch([h]);
    expect(frameBytes(output(patch))).toEqual(neutral);
    expect(frameBytes(output(patch, target))).toEqual(expected);
    expect(frameBytes(output(patch, target, true))).toEqual(expected);
    expect(frameBytes(output(buildPatch([{ ...h, framing: target }])))).toEqual(expected);
    for (let i = 36; i <= 44; i++) expect(patch.holdMask![i >> 3] & (1 << (i & 7))).not.toBe(0);
    const muted = buildPatch([{ ...h, enabled: false }]);
    expect(frameBytes(encodeDmx(muted, lights))).toEqual(Array(9).fill(0));
  });
  it('reads the signed blade angles, both parallel stops, overtravel and actual ±83° module limit', () => {
    const patch = buildPatch([head()]);
    const slots = output(patch, target, true).slice(10, 522);
    const scene = { master: 1, levels: { center: 1 } } as Show;
    const records = new Map([[1, { slots, expires: 100 }]]);
    const read = () =>
      paintConsole(
        { rgb: new Map(), aim: new Map() },
        { protocol: 'sACN', start: 1, records },
        0,
        patch,
        scene,
      ).aim.get('key')!.framing!;
    const f = read();
    expect(f.cuts[0]).toBe(0);
    expect(f.cuts[1]).toBeCloseTo(0.2, 2);
    expect(f.cuts[2]).toBeCloseTo(0.5, 2);
    expect(f.cuts[3]).toBe(1);
    expect(f.angles[0]).toBe(-30);
    expect(f.angles[1]).toBeCloseTo(-30 + (64 * 60) / 255, 8);
    expect(f.angles.slice(2)).toEqual([0, 30]);
    expect(f.rotation).toBe(83);
    slots[37] = 127;
    slots[44] = 127;
    expect(read().angles[0]).toBe(0);
    expect(read().rotation).toBe(0);
    slots[44] = 0;
    expect(read().rotation).toBe(-83);
    const inverted = { ...target, rotation: -90 };
    expect(frameBytes(output(patch, inverted))[8]).toBe(0);
  });
  it('calibrates the preview to the actual wire positions without modifying shared show values', () => {
    const h = head();
    const patch = buildPatch([h]);
    const saved = structuredClone(target);
    Object.freeze(saved.cuts);
    Object.freeze(saved.angles);
    Object.freeze(saved);
    const fitted = fitBeam(h.personality!, { pan: 0, tilt: 0, framing: saved }).framing!;
    expect(fitted).not.toBe(saved);
    expect(fitted.cuts).not.toBe(saved.cuts);
    expect(fitted.angles).not.toBe(saved.angles);
    expect(fitted.rotation).toBe(83);
    expect(fitted.cuts[2]).toBeCloseTo(-0.1 + (128 * 1.2) / 255, 8);
    expect(fitted.angles[1]).toBeCloseTo(-30 + (64 * 60) / 255, 8);
    expect(saved).toEqual(target);
    expect(frameBytes(output(patch, fitted))).toEqual(expected);
    expect(fitBeam(h.personality!, { pan: 0, tilt: 0, framing: fitted }).framing).toEqual(fitted);
    expect(fitBeam(h.personality!, { pan: 0, tilt: 0 }).framing).toBeUndefined();
    expect(fitBeam(touringModes()[0], { pan: 0, tilt: 0, framing: saved }).framing).toEqual(saved);
  });
  it('never derives framing roles from factory A/B channel names', () => {
    for (const p of touringModes()) {
      const patch = buildPatch([applyPersonality({ ...fixture('spot', 'center'), id: 'key' }, p, true)]);
      expect(output(patch, framePreset('diamond'))).toEqual(output(patch));
    }
  });
});
