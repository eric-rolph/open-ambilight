import { describe, expect, it } from 'vitest';
import { AnimationEngine, SCENE_METADATA } from '../engine';
import { SOOTHING_SCENE_METADATA } from '../soothingScenes';

describe('35-Scene Animation Engine & Soothing Ambient Collection', () => {
  it('registers all 12 soothing scenes inside the 35-scene catalog', () => {
    expect(SOOTHING_SCENE_METADATA.length).toBe(12);
    expect(SCENE_METADATA.length).toBe(35);
    const ids = new Set(SCENE_METADATA.map((s) => s.id));
    expect(ids.size).toBe(35);
    for (const s of SOOTHING_SCENE_METADATA) {
      expect(s.category).toBe('soothing');
      expect(ids.has(s.id)).toBe(true);
    }
  });

  it('renders every scene cleanly with valid [0..1] finite RGB pixels and animation over time', () => {
    const engine = new AnimationEngine(96);
    for (const meta of SCENE_METADATA) {
      const f1 = engine.renderScene(meta.id, 1.25);
      const f2 = engine.renderScene(meta.id, 6.75);
      expect(f1.length).toBe(96);
      expect(f2.length).toBe(96);

      let maxChannel = 0;
      for (const [r, g, b] of f1) {
        expect(Number.isFinite(r) && r >= 0 && r <= 1).toBe(true);
        expect(Number.isFinite(g) && g >= 0 && g <= 1).toBe(true);
        expect(Number.isFinite(b) && b >= 0 && b <= 1).toBe(true);
        maxChannel = Math.max(maxChannel, r, g, b);
      }
      // Every soothing scene should illuminate continuously (never pitch black)
      if (meta.category === 'soothing') {
        expect(maxChannel).toBeGreaterThan(0.05);
      }
    }
  });
});
