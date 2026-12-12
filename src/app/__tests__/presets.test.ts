import { describe, expect, it } from 'vitest';
import {
  applyPreviewCalibration,
  computePlaylistProgress,
  filterScenesByCategory,
  getModeHeroTitle,
  MOOD_PRESETS,
  stepPlaylistTime,
  stepSelectedSceneId,
} from '../presets';
import { RGB, SceneMeta } from '../../types';

const SAMPLE_SCENES: SceneMeta[] = [
  {
    id: 'nerf_duel',
    name: 'Nerf Dart Dueling Blasters',
    category: 'arcade-action',
    defaultDuration: 26,
    description: 'Blaster duel',
  },
  {
    id: 'mario',
    name: 'Super Mario Bros.',
    category: 'retro-game',
    defaultDuration: 26,
    description: 'Retro run',
  },
  {
    id: 'aurora',
    name: 'Northern Lights Aurora',
    category: 'ambient-flow',
    defaultDuration: 24,
    description: 'Ambient glow',
  },
];

describe('MOOD_PRESETS and scene filtering', () => {
  it('defines valid hex colors for every curated mood preset', () => {
    expect(MOOD_PRESETS.length).toBe(9);
    for (const preset of MOOD_PRESETS) {
      expect(preset.name.trim().length).toBeGreaterThan(0);
      expect(preset.hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('filters scenes by category or returns all scenes', () => {
    expect(filterScenesByCategory(SAMPLE_SCENES, 'all')).toHaveLength(3);
    expect(filterScenesByCategory(SAMPLE_SCENES, 'retro-game').map((s) => s.id)).toEqual(['mario']);
    expect(filterScenesByCategory(SAMPLE_SCENES, 'cosmic-physics')).toEqual([]);
  });
});

describe('getModeHeroTitle', () => {
  it('formats hero titles for each app mode', () => {
    const base = { solidColor: '#00e5ff', selectedSceneId: 'mario' };
    expect(getModeHeroTitle('solid', base, SAMPLE_SCENES)).toBe('Static Solid Color: #00E5FF');
    expect(getModeHeroTitle('screen', base, SAMPLE_SCENES)).toBe('🖥️ Screen Edge Ambilight Mirroring');
    expect(getModeHeroTitle('audio', base, SAMPLE_SCENES)).toBe('🎵 Sound & Music Reactive Visualizer');
    expect(getModeHeroTitle('scene', base, SAMPLE_SCENES)).toBe('Super Mario Bros.');
    expect(getModeHeroTitle('playlist', base, SAMPLE_SCENES)).toBeNull();
  });
});

describe('playlist progress and scene navigation math', () => {
  it('computes scene index, progress ratio, and wraps cleanly across cycles', () => {
    expect(computePlaylistProgress(0, 20, 3)).toEqual({
      sceneIndex: 0,
      progressRatio: 0,
      totalCycle: 60,
    });
    expect(computePlaylistProgress(30, 20, 3)).toEqual({
      sceneIndex: 1,
      progressRatio: 0.5,
      totalCycle: 60,
    });
    expect(computePlaylistProgress(65, 20, 3)).toEqual({
      sceneIndex: 0,
      progressRatio: 0.25,
      totalCycle: 60,
    });
    expect(computePlaylistProgress(10, 0, 3)).toEqual({
      sceneIndex: 0,
      progressRatio: 0,
      totalCycle: 0,
    });
  });

  it('steps playlist time forward and backward with wrap-around', () => {
    expect(stepPlaylistTime(5, 20, 3, 1)).toBe(20);
    expect(stepPlaylistTime(45, 20, 3, 1)).toBe(0);
    expect(stepPlaylistTime(5, 20, 3, -1)).toBe(40);
    expect(stepPlaylistTime(25, 20, 3, -1)).toBe(0);
  });

  it('steps locked scene ID forward and backward with wrap-around and unknown fallback', () => {
    expect(stepSelectedSceneId('nerf_duel', SAMPLE_SCENES, 1)).toBe('mario');
    expect(stepSelectedSceneId('aurora', SAMPLE_SCENES, 1)).toBe('nerf_duel');
    expect(stepSelectedSceneId('nerf_duel', SAMPLE_SCENES, -1)).toBe('aurora');
    expect(stepSelectedSceneId('unknown_id', SAMPLE_SCENES, 1)).toBe('mario');
  });
});

describe('applyPreviewCalibration', () => {
  it('applies startOffset, reverseStrip, and whiteBalance scaling', () => {
    const pixels: RGB[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const calibrated = applyPreviewCalibration(pixels, false, 1, [0.5, 0.8, 1.0]);
    expect(calibrated).toEqual([
      [0, 0.8, 0],
      [0, 0, 1],
      [0.5, 0, 0],
    ]);

    const reversed = applyPreviewCalibration(pixels, true, 0, [1, 0.5, 0.5]);
    expect(reversed).toEqual([
      [0, 0, 0.5],
      [0, 0.5, 0],
      [1, 0, 0],
    ]);
  });
});
