import { describe, expect, it } from 'vitest';
import { analyzeSpectrumBins, createAgcOnsetState } from '../../driver/audioReactive';
import { BeatOverlayProcessor, ConcertMusicEngine, MUSIC_ROUTINES } from '../musicShow';
import { AudioAnalysisFrame, RGB } from '../../types';

describe('AGC + Spectral-Flux Onset Beat Engine', () => {
  it('gates silence cleanly to zero', () => {
    const state = createAgcOnsetState();
    const silent = new Uint8Array(256);
    const frame = analyzeSpectrumBins(silent, 1.0, state, 100);
    expect(frame.active).toBe(true);
    expect(frame.overall).toBe(0);
    expect(frame.bass).toBe(0);
  });

  it('detects sharp kick drum onset even at quiet Spotify playback volume', () => {
    const state = createAgcOnsetState();
    // Feed quiet ambient bed for 10 frames so rolling average settles low
    const bed = new Uint8Array(256).fill(10);
    for (let i = 0; i < 10; i++) {
      analyzeSpectrumBins(bed, 1.0, state, i * 20);
    }
    // Sudden kick spike in low bins (1..7)
    const kick = new Uint8Array(256).fill(10);
    for (let b = 1; b < 8; b++) kick[b] = 95;
    const hit = analyzeSpectrumBins(kick, 1.0, state, 400);
    expect(hit.bass).toBeGreaterThan(0.5);
    expect(hit.kickOnset).toBeGreaterThan(0.35);
  });

  it('detects snare onset in mid-frequency bins', () => {
    const state = createAgcOnsetState();
    const bed = new Uint8Array(256).fill(8);
    for (let i = 0; i < 10; i++) {
      analyzeSpectrumBins(bed, 1.0, state, i * 20);
    }
    const snare = new Uint8Array(256).fill(8);
    for (let b = 12; b < 45; b++) snare[b] = 140;
    const hit = analyzeSpectrumBins(snare, 1.0, state, 400);
    expect(hit.mid).toBeGreaterThan(0.5);
    expect(hit.snareOnset).toBeGreaterThan(0.3);
  });

  it('never deadlocks kick detection on loud EDM or room-mic low-end hum', () => {
    const state = createAgcOnsetState();
    // Simulate constant loud low-end room/mic hum (~180/255) with 128 BPM kick peaks (~245/255)
    let kicksDetected = 0;
    let lastBeatCount = 0;
    for (let step = 0; step < 60; step++) {
      const nowMs = step * 80; // 12.5 Hz steps (~4.8 seconds)
      const isKick = step % 6 === 0; // every 480ms = 125 BPM
      const bins = new Uint8Array(256).fill(45);
      for (let b = 0; b < 8; b++) bins[b] = isKick ? 245 : 175;
      const frame = analyzeSpectrumBins(bins, 1.0, state, nowMs);
      if (frame.beatCount > lastBeatCount) {
        kicksDetected++;
        lastBeatCount = frame.beatCount;
      }
    }
    expect(kicksDetected).toBeGreaterThanOrEqual(5);
    expect(state.bpmEstimate).toBeGreaterThanOrEqual(118);
    expect(state.bpmEstimate).toBeLessThanOrEqual(135);
  });
});

describe('8-Routine Concert Music Light Show', () => {
  const hotBeat: AudioAnalysisFrame = {
    active: true,
    bass: 0.9,
    mid: 0.7,
    treble: 0.8,
    bands5: [0.85, 0.9, 0.65, 0.7, 0.8],
    kickOnset: 0.88,
    snareOnset: 0.72,
    hihatOnset: 0.65,
    overall: 0.82,
    songSection: 'drop',
    buildTension: 0,
    dropImpact: 0.8,
    beatCount: 8,
    bpmEstimate: 128,
    dominantPitch: 0.65,
    spectralCentroid: 0.55,
    silenceSec: 0,
  };

  it('renders valid normalized RGB frames across all 8 concert routines for 5x24 strips', () => {
    const engine = new ConcertMusicEngine();
    const segs = [24, 24, 24, 24, 24];

    for (const meta of MUSIC_ROUTINES) {
      const res = engine.render(120, meta.id, hotBeat, 2.5, segs, 24);
      expect(res.activeRoutine.id).toBe(meta.id);
      expect(res.pixels).toHaveLength(120);
      let energy = 0;
      for (const [r, g, b] of res.pixels) {
        expect(Number.isFinite(r) && r >= 0 && r <= 1).toBe(true);
        expect(Number.isFinite(g) && g >= 0 && g <= 1).toBe(true);
        expect(Number.isFinite(b) && b >= 0 && b <= 1).toBe(true);
        energy += r + g + b;
      }
      expect(energy).toBeGreaterThan(1.0);
    }
  });

  it('auto-rotates cleanly through concert routines over time', () => {
    const engine = new ConcertMusicEngine();
    const first = engine.render(96, 'auto', hotBeat, 1.0, [24, 24, 24, 24], 20);
    const second = engine.render(96, 'auto', hotBeat, 21.0, [24, 24, 24, 24], 20);
    expect(first.activeRoutine.id).not.toBe(second.activeRoutine.id);
  });
});

describe('BeatOverlayProcessor (4 Beat FX Modes)', () => {
  const kickFrame: AudioAnalysisFrame = {
    active: true,
    bass: 0.85,
    mid: 0.4,
    treble: 0.75,
    bands5: [0.8, 0.85, 0.4, 0.4, 0.75],
    kickOnset: 0.9,
    snareOnset: 0.75,
    hihatOnset: 0.8,
    overall: 0.75,
    songSection: 'drop',
    buildTension: 0,
    dropImpact: 0.6,
    beatCount: 4,
    bpmEstimate: 126,
    dominantPitch: 0.5,
    spectralCentroid: 0.5,
    silenceSec: 0,
  };

  it('pumps brightness in pump mode', () => {
    const proc = new BeatOverlayProcessor();
    const base: RGB[] = [[0.5, 0.5, 0.5]];
    const out = proc.applyOverlay(base, 'pump', kickFrame, 1.0, 0.016);
    expect(out[0][0]).toBeGreaterThan(0.65);
  });

  it('accelerates animation speed in kinetic mode on kick hits', () => {
    const proc = new BeatOverlayProcessor();
    const mul = proc.getKineticSpeedMultiplier('kinetic', kickFrame, 0.016);
    expect(mul).toBeGreaterThan(1.8);
  });

  it('launches visible shockwave ring over dark scene in shockwave mode', () => {
    const proc = new BeatOverlayProcessor();
    const dark: RGB[] = Array.from({ length: 48 }, () => [0, 0, 0] as RGB);
    // Advance slightly so ring radiates from center
    const out = proc.applyOverlay(dark, 'shockwave', kickFrame, 1.0, 0.05);
    const totalLum = out.reduce((s, c) => s + c[0] + c[1] + c[2], 0);
    expect(totalLum).toBeGreaterThan(0.5);
  });

  it('adds hi-hat sparkles and snare hue shifts in sparkle mode', () => {
    const proc = new BeatOverlayProcessor();
    const redStrip: RGB[] = Array.from({ length: 60 }, () => [0.6, 0.0, 0.0] as RGB);
    const out = proc.applyOverlay(redStrip, 'sparkle', kickFrame, 1.2, 0.016);
    const maxBlue = Math.max(...out.map((c) => c[2]));
    const maxGreen = Math.max(...out.map((c) => c[1]));
    expect(maxGreen).toBeGreaterThan(0.05);
    expect(maxBlue).toBeGreaterThan(0.2);
  });
});
