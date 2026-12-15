import { describe, expect, it } from 'vitest';
import {
  applyNegativeSpaceScaling,
  applyStripSymmetry,
  CONCERT_ACCENTS,
  CONCERT_GENRES,
  CONCERT_PALETTES,
  CONCERT_PHASERS,
  CONCERT_SYMMETRIES,
  CONCERT_TEXTURES,
  CONCERT_TRANSITIONS,
  CONCERT_WASHES,
  getGenreProfile,
  ModularConcertEngine,
  mutateConcertLook,
  TOTAL_COMBINATIONS,
} from '../concertRig';
import { buildCompactCuePrompt, buildOfflineCueSheet, PROMPT_STYLE_PRESETS } from '../aiShowDirector';
import { renderTheatricalScene, THEATRICAL_SCENE_METADATA } from '../theatricalScenes';
import { analyzeSpectrumBins, createAgcOnsetState } from '../../driver/audioReactive';
import { mergePeakHoldPixels } from '../../driver/webHidMsi';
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

describe('Modular concert engine', () => {
  it('keeps saved preset IDs playable with descriptive display names', () => {
    expect(CONCERT_PHASERS.find(p => p.id === 'color_bump')?.name).toBe('Stepped Color Bump');
    expect(CONCERT_PHASERS.find(p => p.id === 'daft_matrix')?.name).toContain('Four-Beat Matrix');
    expect(CONCERT_PHASERS.find(p => p.id === 'odesza_drumline')?.name).toContain('Drumline Cadence');
    expect(CONCERT_PALETTES.find(p => p.id === 'odesza_gold')?.name).toBe('Golden Hour');
    expect(THEATRICAL_SCENE_METADATA.find(s => s.id === 'tomorrowland_pulse')?.name).toBe('Kinetic Facade');
    expect(renderTheatricalScene('tomorrowland_pulse', 24, 1)).toHaveLength(24);
  });

  it('retains supplied song credits while directing original looks', () => {
    const artist = 'Daft Punk';
    const sheet = buildOfflineCueSheet('Around the World', artist);
    expect(sheet.artist).toBe(artist);
    expect(sheet.cues.some(c => c.phaser === 'daft_matrix')).toBe(true);
    expect(sheet.storyArc).not.toContain(artist);
    expect(PROMPT_STYLE_PRESETS.map(p => p.label).join(' ')).not.toContain(artist);
    const prompt = buildCompactCuePrompt('Around the World', artist);
    expect(prompt).toContain(artist);
    expect(prompt).toContain('original concert light show');
  });

  it('exposes 1,327,104 orthogonal combinations across 6 layers', () => {
    expect(TOTAL_COMBINATIONS).toBe(12 * 8 * 18 * 8 * 8 * 12);
    expect(TOTAL_COMBINATIONS).toBe(1327104);
  });

  it('renders valid normalized RGB pixels across all washes, phasers, accents, textures, palettes and strip symmetries', () => {
    const engine = new ModularConcertEngine();
    const segs = [24, 24, 24, 24, 24];
    const baseCfg: ConcertRigConfig = {
      genre: 'edm_redrocks',
      palette: 'red_rocks',
      wash: 'canyon_wash',
      phaser: 'squeeze_fanout',
      accent: 'blinders',
      texture: 'champagne_glitter',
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
      CONCERT_TEXTURES.length,
      CONCERT_SYMMETRIES.length
    );
    for (let k = 0; k < maxLen; k++) {
      const cfg: ConcertRigConfig = {
        ...baseCfg,
        palette: CONCERT_PALETTES[k % CONCERT_PALETTES.length].id,
        wash: CONCERT_WASHES[k % CONCERT_WASHES.length].id,
        phaser: CONCERT_PHASERS[k % CONCERT_PHASERS.length].id,
        accent: CONCERT_ACCENTS[k % CONCERT_ACCENTS.length].id,
        texture: CONCERT_TEXTURES[k % CONCERT_TEXTURES.length].id,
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

  it('applies center_wings and per_strip symmetries accurately on a 5x24 chain', () => {
    const grad: RGB[] = Array.from({ length: 120 }, (_, i) => [i / 119, 0, 1 - i / 119]);
    const wings = applyStripSymmetry(grad, 'center_wings', [24, 24, 24, 24, 24], 0);
    expect(wings[0][0]).toBeCloseTo(wings[119][0], 2);

    const perStrip = applyStripSymmetry(grad, 'per_strip', [24, 24, 24, 24, 24], 0);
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
    expect(CONCERT_GENRES.length).toBe(9);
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

  it('supports all 4 musical transition styles (snap_cut, blackout_slam, center_wipe, smooth_fade) & bespoke AI hex palettes', () => {
    expect(CONCERT_TRANSITIONS.map((tr) => tr.id)).toEqual([
      'snap_cut',
      'blackout_slam',
      'center_wipe',
      'smooth_fade',
    ]);
    const engine = new ModularConcertEngine();
    const white: RGB[] = Array.from({ length: 24 }, () => [1, 1, 1] as RGB);
    const cfg: ConcertRigConfig = {
      genre: 'classical_cinematic',
      palette: 'red_rocks',
      customPalette: ['#00ff00', '#0000ff', '#ffff00'],
      wash: 'canyon_wash',
      phaser: 'orchestral_swell',
      accent: 'none',
      texture: 'fairy_twinkle',
      symmetry: 'linear',
      contrast: 0.35,
      trailDecay: 0.5,
      motionSpeed: 1.2,
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: true,
      negativeSpaceScaling: false,
      pitchSynesthesia: false,
    };

    // Blackout slam immediately dims to ~4% for 115ms before full reveal
    engine.triggerCrossfade(white, 'blackout_slam');
    const slammed = engine.render(24, cfg, SAMPLE_DROP, 1.0);
    expect(slammed.pixels[12][0]).toBeLessThan(0.1);
    expect(slammed.pixels[12][1]).toBeLessThan(0.1);

    // Snap cut shows bespoke green/blue palette immediately on frame 1 (zero white crossfade bleed!)
    engine.triggerCrossfade(white, 'snap_cut');
    const snapped = engine.render(24, cfg, SAMPLE_DROP, 1.3);
    expect(snapped.pixels[12][1] + snapped.pixels[12][2]).toBeGreaterThan(0.2);

    // Center wipe cleanly blends center new pixels before outer edges
    engine.triggerCrossfade(white, 'center_wipe');
    const wiped = engine.render(24, cfg, SAMPLE_DROP, 1.35);
    expect(wiped.pixels).toHaveLength(24);
  });

  it('runs PLL Beat-Grid clock cleanly and peak-hold latches sharp transients for 10 FPS WebHID', () => {
    const state = createAgcOnsetState();
    const quiet = new Uint8Array(256).fill(20);
    const f1 = analyzeSpectrumBins(quiet, 1.0, state, 100);
    const f2 = analyzeSpectrumBins(quiet, 1.0, state, 350);
    expect(f1.beatPhase).toBeGreaterThanOrEqual(0);
    expect(f2.beatPhase).toBeGreaterThan(f1.beatPhase!);

    const live: RGB[] = [[0.1, 0.1, 0.1], [0.2, 0.2, 0.2]];
    const peak: RGB[] = [[1.0, 0.8, 0.2], [0.1, 0.1, 0.1]];
    const merged = mergePeakHoldPixels(live, peak, 0.72);
    expect(merged[0][0]).toBeGreaterThan(0.7); // sharp transient spike preserved!
    expect(merged[1][0]).toBeCloseTo(0.2, 2); // dimmer peak never dims the live pixel!
  });
});
