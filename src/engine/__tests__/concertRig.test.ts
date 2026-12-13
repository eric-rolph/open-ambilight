import { describe, expect, it } from 'vitest';
import {
  applyMatricksSymmetry,
  applyNegativeSpaceScaling,
  CONCERT_ACCENTS,
  CONCERT_GENRES,
  CONCERT_PALETTES,
  CONCERT_PHASERS,
  CONCERT_SYMMETRIES,
  CONCERT_WASHES,
  getGenreProfile,
  ModularConcertEngine,
  mutateConcertLook,
  TOTAL_COMBINATIONS,
} from '../concertRig';
import { analyzeSpectrumBins, createAgcOnsetState } from '../../driver/audioReactive';
import { AudioAnalysisFrame, ConcertRigConfig, RGB } from '../../types';

const SAMPLE_DROP: AudioAnalysisFrame = {
  active: true,
  bass: 0.92,
  mid: 0.74,
  treble: 0.82,
  bands5: [0.9, 0.92, 0.7, 0.74, 0.82],
  kickOnset: 0.88,
  snareOnset: 0.76,
  hihatOnset: 0.68,
  overall: 0.84,
  songSection: 'drop',
  buildTension: 0,
  dropImpact: 0.9,
  beatCount: 16,
  bpmEstimate: 128,
  dominantPitch: 0.65,
  spectralCentroid: 0.6,
  silenceSec: 0,
};

describe('Red Rocks / GrandMA3 5-Layer Modular Concert Engine', () => {
  it('exposes 86,016 orthogonal combinations across 5 layers', () => {
    expect(TOTAL_COMBINATIONS).toBe(12 * 8 * 14 * 8 * 8);
    expect(TOTAL_COMBINATIONS).toBe(86016);
  });

  it('renders valid normalized RGB pixels across every Wash, Phaser, Accent, Palette & MAtricks Symmetry', () => {
    const engine = new ModularConcertEngine();
    const segs = [24, 24, 24, 24, 24];
    const baseCfg: ConcertRigConfig = {
      genre: 'edm_redrocks',
      palette: 'red_rocks',
      wash: 'canyon_wash',
      phaser: 'squeeze_fanout',
      accent: 'blinders',
      symmetry: 'center_wings',
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: true,
      negativeSpaceScaling: true,
      pitchSynesthesia: true,
    };

    const maxLen = Math.max(
      CONCERT_PALETTES.length,
      CONCERT_WASHES.length,
      CONCERT_PHASERS.length,
      CONCERT_ACCENTS.length,
      CONCERT_SYMMETRIES.length
    );
    for (let k = 0; k < maxLen; k++) {
      const cfg: ConcertRigConfig = {
        ...baseCfg,
        palette: CONCERT_PALETTES[k % CONCERT_PALETTES.length].id,
        wash: CONCERT_WASHES[k % CONCERT_WASHES.length].id,
        phaser: CONCERT_PHASERS[k % CONCERT_PHASERS.length].id,
        accent: CONCERT_ACCENTS[k % CONCERT_ACCENTS.length].id,
        symmetry: CONCERT_SYMMETRIES[k % CONCERT_SYMMETRIES.length].id,
      };
      const res = engine.render(120, cfg, SAMPLE_DROP, 1.0 + k * 0.25, segs);
      expect(res.pixels).toHaveLength(120);
      for (const [r, g, b] of res.pixels) {
        expect(Number.isFinite(r) && r >= 0 && r <= 1).toBe(true);
        expect(Number.isFinite(g) && g >= 0 && g <= 1).toBe(true);
        expect(Number.isFinite(b) && b >= 0 && b <= 1).toBe(true);
      }
    }
  });

  it('applies MAtricks center_wings and per_strip symmetries accurately on a 5x24 chain', () => {
    const grad: RGB[] = Array.from({ length: 120 }, (_, i) => [i / 119, 0, 1 - i / 119]);
    const wings = applyMatricksSymmetry(grad, 'center_wings', [24, 24, 24, 24, 24], 0);
    expect(wings[0][0]).toBeCloseTo(wings[119][0], 2);

    const perStrip = applyMatricksSymmetry(grad, 'per_strip', [24, 24, 24, 24, 24], 0);
    // Strip 1 LED 0 matches Strip 2 LED 0 and Strip 5 LED 0!
    expect(perStrip[0]).toEqual(perStrip[24]);
    expect(perStrip[0]).toEqual(perStrip[96]);
  });

  it('keeps Genre Show Director mutations strictly inside genre-authentic pools (e.g. Lo-Fi has no harsh strobes)', () => {
    const lofiProfile = getGenreProfile('lofi_acoustic');
    let cfg: ConcertRigConfig = {
      genre: 'lofi_acoustic',
      palette: 'acoustic_hearth',
      wash: 'ember_glow',
      phaser: 'vocal_ribbons',
      accent: 'none',
      symmetry: 'linear',
      autoEvolve: true,
      evolveBeats: 16,
      useSectionDirector: true,
      negativeSpaceScaling: true,
      pitchSynesthesia: true,
    };

    for (let i = 0; i < 20; i++) {
      cfg = mutateConcertLook(cfg, () => (i * 0.37) % 1);
      expect(lofiProfile.palettes).toContain(cfg.palette);
      expect(lofiProfile.washes).toContain(cfg.wash);
      expect(lofiProfile.phasers).toContain(cfg.phaser);
      expect(lofiProfile.accents).toContain(cfg.accent);
      expect(lofiProfile.symmetries).toContain(cfg.symmetry);
      expect(cfg.accent).not.toBe('snare_strobe');
      expect(cfg.accent).not.toBe('blinders');
    }
    expect(CONCERT_GENRES.length).toBe(7);
  });

  it('supports live LD Blinder Hold and Blackout Hold punting overrides', () => {
    const engine = new ModularConcertEngine();
    const cfg: ConcertRigConfig = {
      genre: 'edm_redrocks',
      palette: 'cyber_laser',
      wash: 'velvet_void',
      phaser: 'moving_lasers',
      accent: 'none',
      symmetry: 'linear',
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: true,
      negativeSpaceScaling: true,
      pitchSynesthesia: true,
    };

    engine.setBlackoutHeld(true);
    const black = engine.render(24, cfg, SAMPLE_DROP, 1.0);
    expect(black.pixels.every(([r, g, b]) => r === 0 && g === 0 && b === 0)).toBe(true);

    engine.setBlackoutHeld(false);
    engine.setBlinderHeld(true);
    const blind = engine.render(24, cfg, SAMPLE_DROP, 1.05);
    expect(blind.pixels[0][0]).toBeGreaterThan(0.95);
    expect(blind.pixels[0][1]).toBeGreaterThan(0.9);
  });

  it('transitions Song Section Director from calm breakdown/verse to explosive DROP on heavy bass surge', () => {
    const state = createAgcOnsetState();
    const quiet = new Uint8Array(256).fill(12);
    for (let i = 0; i < 12; i++) {
      analyzeSpectrumBins(quiet, 1.0, state, i * 25);
    }
    // Build-up snare/treble ticks
    for (let i = 0; i < 10; i++) {
      const build = new Uint8Array(256).fill(15);
      for (let b = 20; b < 90; b++) build[b] = 120 + (i % 2) * 50;
      analyzeSpectrumBins(build, 1.0, state, 400 + i * 130);
    }
    // Massive bass drop
    const drop = new Uint8Array(256).fill(40);
    for (let b = 1; b < 10; b++) drop[b] = 240;
    const hit = analyzeSpectrumBins(drop, 1.0, state, 1900);
    expect(hit.songSection).toBe('drop');
    expect(hit.dropImpact).toBeGreaterThan(0.8);
    expect(hit.beatCount).toBeGreaterThan(0);
  });

  it('tracks melodic dominantPitch higher when high notes play vs low notes', () => {
    const lowState = createAgcOnsetState();
    const lowBins = new Uint8Array(256).fill(4);
    lowBins[4] = 220;
    let lowFrame = analyzeSpectrumBins(lowBins, 1.0, lowState, 100);
    for (let i = 0; i < 8; i++) lowFrame = analyzeSpectrumBins(lowBins, 1.0, lowState, 120 + i * 20);

    const highState = createAgcOnsetState();
    const highBins = new Uint8Array(256).fill(4);
    highBins[60] = 220;
    let highFrame = analyzeSpectrumBins(highBins, 1.0, highState, 100);
    for (let i = 0; i < 8; i++) highFrame = analyzeSpectrumBins(highBins, 1.0, highState, 120 + i * 20);

    expect(highFrame.dominantPitch).toBeGreaterThan(lowFrame.dominantPitch + 0.35);
  });

  it('applies Negative Space Active Strip Scaling (1 center strip in breakdown -> all 5 in drop)', () => {
    const fullWhite: RGB[] = Array.from({ length: 120 }, () => [1, 1, 1] as RGB);
    const segs = [24, 24, 24, 24, 24];
    const brk = applyNegativeSpaceScaling(fullWhite, 'breakdown', 0, segs);
    // Center strip (Strip 3, LED #60) stays 100%, outer strip (Strip 1, LED #0) dims to ~9%
    expect(brk[60][0]).toBeCloseTo(1.0, 2);
    expect(brk[0][0]).toBeLessThan(0.15);

    const drop = applyNegativeSpaceScaling(fullWhite, 'drop', 0, segs);
    expect(drop[0][0]).toBeCloseTo(1.0, 2);
    expect(drop[60][0]).toBeCloseTo(1.0, 2);
  });

  it('renders smooth Track-End Afterglow embers during inter-track silence', () => {
    const engine = new ModularConcertEngine();
    const cfg: ConcertRigConfig = {
      genre: 'edm_redrocks',
      palette: 'red_rocks',
      wash: 'canyon_wash',
      phaser: 'melody_comet',
      accent: 'pyro_cannon',
      symmetry: 'center_out_strips',
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: true,
      negativeSpaceScaling: true,
      pitchSynesthesia: true,
    };
    const silent: AudioAnalysisFrame = {
      ...SAMPLE_DROP,
      bass: 0,
      mid: 0,
      treble: 0,
      overall: 0,
      silenceSec: 1.5,
    };
    const out = engine.render(120, cfg, silent, 2.0, [24, 24, 24, 24, 24]);
    const totalLum = out.pixels.reduce((s, c) => s + c[0] + c[1] + c[2], 0);
    expect(totalLum).toBeGreaterThan(1.0);
  });
});
