import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { exportCsv, importCsv } from '../exchange';
import { validateShow, type Fixture } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality, validatePersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import {
  applyTungstenAmberShift,
  decodeSpinByte,
  encodeSpinByte,
  encodeStrobeByte,
  sampleStrobe,
  validateStrobe,
  type StrobeSpec,
} from '../strobe';
import { touringModes, zoomRange } from '../touring';

const NEW_CATALOG_IDS = [
  'jdc1-normal-23',
  'jdc1-spix-68',
  'color-strike-m-30',
  'color-strike-m-74',
  'ayrton-cobra-39',
  'robe-megapointe-39',
  'robe-spiider-27',
  'robe-spiider-49',
  'robe-tetra2-92',
  'mac-aura-pxl-33',
  'atomic-3000-led-14',
  'x5-bar-1000-88',
  'astera-titan-48',
  'astera-titan-64',
  'molefay-4lite-4',
  'molefay-8lite-8',
  'portman-p1-7',
] as const;

describe('commercial strobe engine, tungsten amber-shift & continuous spin', () => {
  it('evaluates all 6 strobe modes deterministically for any scrubbed timestamp', () => {
    const modes: StrobeSpec['mode'][] = ['open', 'strobe', 'pulse', 'random', 'thunder', 'lightning'];
    for (const mode of modes) {
      const spec: StrobeSpec = { mode, rate: 12, duty: 0.3, tube: 0.9 };
      expect(() => validateStrobe(spec)).not.toThrow();
      const a = sampleStrobe(spec, 4.125, 3);
      const b = sampleStrobe(spec, 4.125, 3);
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
    expect(sampleStrobe({ mode: 'open', rate: 0 }, 1.23, 0)).toBe(1);

    // Strobe mode must alternate between lit (1) and dark (0) across a 10 Hz cycle
    const spec: StrobeSpec = { mode: 'strobe', rate: 10, duty: 0.25 };
    expect(sampleStrobe(spec, 0.01, 0)).toBe(1);
    expect(sampleStrobe(spec, 0.06, 0)).toBe(0);
  });

  it('rejects out-of-range strobe parameters', () => {
    expect(() => validateStrobe({ mode: 'strobe', rate: 99 })).toThrow();
    expect(() => validateStrobe({ mode: 'strobe', rate: 10, duty: 0.01 })).toThrow();
    expect(() => validateStrobe({ mode: 'strobe', rate: 10, tube: 1.5 })).toThrow();
  });

  it('encodes DMX strobe byte into fixture range and honors open value', () => {
    const range: [number, number, number, number] = [10, 250, 0.5, 25];
    expect(encodeStrobeByte(undefined, 255, range, true)).toBe(255);
    expect(encodeStrobeByte(undefined, 255, range, false)).toBe(0);
    expect(encodeStrobeByte({ mode: 'open', rate: 0 }, 255, range, true)).toBe(255);
    const mid = encodeStrobeByte({ mode: 'strobe', rate: 12.75 }, 255, range, true);
    expect(mid).toBeGreaterThanOrEqual(120);
    expect(mid).toBeLessThanOrEqual(140);
  });

  it('applies warm tungsten amber-shift at low intensity without crushing peak output', () => {
    const low = Uint8Array.from([64, 64, 64]);
    applyTungstenAmberShift(low);
    // Low tungsten shifts heavily red/amber relative to blue
    expect(low[0] / Math.max(1, low[2])).toBeGreaterThan(3.0);
    const high = Uint8Array.from([255, 255, 255]);
    applyTungstenAmberShift(high);
    expect(high[0]).toBeGreaterThan(low[0]);
    expect(high[2]).toBeGreaterThan(low[2]);
  });

  it('round-trips continuous 360° pan/tilt spin bytes symmetrically', () => {
    expect(encodeSpinByte(0)).toBe(0);
    expect(decodeSpinByte(0)).toBe(0);
    const cw = encodeSpinByte(0.75);
    const ccw = encodeSpinByte(-0.75);
    expect(cw).not.toBe(ccw);
    expect(decodeSpinByte(cw)).toBeGreaterThan(0.5);
    expect(decodeSpinByte(ccw)).toBeLessThan(-0.5);
  });
});

describe('17 commercial headline touring fixture personalities', () => {
  const allModes = new Map(
    touringModes()
      .filter((m) => m.catalog)
      .map((m) => [m.catalog!, m]),
  );

  it('registers all 17 commercial touring modes with valid footprints and DMX output', () => {
    for (const id of NEW_CATALOG_IDS) {
      const mode = allModes.get(id);
      expect(mode, `Missing mode ${id}`).toBeDefined();
      expect(() => validatePersonality(mode!)).not.toThrow();

      const base = fixture('moving_head', 'truss', 0.5, 0.2, 0.4, {
        id: `test-${id}`,
        name: `Unit ${id}`,
      });
      const applied = applyPersonality(base, mode!, true);
      const patched = autoPatch([applied]);
      const patch = buildPatch(patched);
      expect(patch.valid, `Patch invalid for ${id}: ${patch.errors.join(', ')}`).toBe(true);

      const rgb = new Uint8Array(applied.ledCount * 3).fill(200);
      const dmx = encodeDmx(patch, new Map([[applied.id, rgb]]));
      expect(dmx.byteLength).toBeGreaterThan(8);
    }
  });

  it('supports 0.5° razor pencil beams on Ayrton Cobra and tungsten optics on Molefay / Portman P1', () => {
    const cobra = allModes.get('ayrton-cobra-39')!;
    expect(zoomRange(cobra)[0]).toBeLessThanOrEqual(0.6);

    const cobraFix = applyPersonality(fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { zoom: 0.6 }), cobra, true);
    const show = createShow('blank');
    show.fixtures = autoPatch([cobraFix]);
    show.cues[0].layers[0].zoom = 0.6;
    expect(() => validateShow(show)).not.toThrow();

    const molefay = applyPersonality(fixture('spot', 'ambient'), allModes.get('molefay-8lite-8')!, true);
    const portman = applyPersonality(fixture('spot', 'center'), allModes.get('portman-p1-7')!, true);
    expect(molefay.optic).toBe('tungsten');
    expect(portman.optic).toBe('tungsten');
  });

  it('round-trips strobe specifications and commercial personalities through CSV exchange', () => {
    const jdc = applyPersonality(
      fixture('strip', 'truss', 0.3, 0.2, 0.4, {
        id: 'jdc-csv-1',
        strobe: { mode: 'thunder', rate: 16, duty: 0.25, tube: 0.9 },
      }),
      allModes.get('jdc1-normal-23')!,
      true,
    );
    const show = createShow('blank');
    show.fixtures = autoPatch([jdc]);
    const csv = exportCsv(show.fixtures);
    expect(csv).toContain('Strobe (JSON)');
    const reimported = importCsv(csv);
    expect(reimported).toHaveLength(1);
    expect(reimported[0].strobe).toEqual({ mode: 'thunder', rate: 16, duty: 0.25, tube: 0.9 });
    expect(reimported[0].personality?.catalog).toBe('jdc1-normal-23');
  });

  it('renders all 6 new commercial effects and supports >512 cues (up to 2048)', () => {
    const commercialEffects = ['strobe', 'thunder', 'flyout', 'tiltChase', 'tungsten', 'matrixScan'] as const;
    const fixtures: Fixture[] = Array.from({ length: 8 }, (_, i) =>
      fixture('moving_head', 'truss', 0.1 + i * 0.11, 0.2, 0.4, {
        id: `fx-head-${i}`,
        name: `Head ${i + 1}`,
      }),
    );
    const engine = new ShowEngine();
    engine.prepare(fixtures);

    for (const effect of commercialEffects) {
      const show = createShow('blank');
      show.fixtures = autoPatch(fixtures);
      show.master = 1;
      show.cues[0].layers = [
        makeLayer({
          effect,
          colors: ['#00e5ff', '#ff2bd6', '#ffffff'],
          level: 1,
          signal: 'off',
          strobe: effect === 'strobe' || effect === 'thunder' ? { mode: effect, rate: 12, duty: 0.4, tube: 1 } : undefined,
        }),
      ];
      expect(() => validateShow(show)).not.toThrow();
      const frame = engine.render({
        show,
        cue: show.cues[0],
        mix: 1,
        time: 0.01,
        audio: EMPTY_AUDIO_ANALYSIS,
        blackout: false,
      });
      expect(frame.rgb.size).toBe(8);
      // Verify at least one fixture produces non-zero output
      const maxChannel = Math.max(...Array.from(frame.rgb.values(), (arr) => Math.max(...arr)));
      expect(maxChannel, `Effect ${effect} produced black output`).toBeGreaterThan(0);
    }

    // Verify 600-cue show passes validation (raised from 512 -> 2048)
    const bigShow = createShow('blank');
    bigShow.duration = 7200;
    bigShow.cues = Array.from({ length: 600 }, (_, i) => ({
      ...bigShow.cues[0],
      id: `q-${i + 1}`,
      name: `Cue ${i + 1}`,
      time: i * 10,
      layers: [{ ...bigShow.cues[0].layers[0], id: `l-${i + 1}` }],
    }));
    expect(() => validateShow(bigShow)).not.toThrow();
  });
});
