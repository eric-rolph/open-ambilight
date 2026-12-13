import { it, expect } from 'vitest';
import { AnimationEngine, SCENE_METADATA } from '../engine';
it('keeps the full catalog in bounds and frozen on pause, even on a short run', () => {
  for (const n of [10, 24, 96, 120, 1000]) {
    const engine = new AnimationEngine(n);
    for (const { id } of SCENE_METADATA) {
      for (let i = 0; i < (n === 10 ? 210 : 12); i++) {
        const frame = engine.renderScene(id, i / 24);
        if (frame.length !== n || !frame.every((p) => p?.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)))
          throw Error(id + ' at ' + n + ' LEDs, frame ' + i);
        if (i === 4) expect(engine.renderScene(id, i / 24)).toEqual(frame);
      }
    }
  }
});
it('keeps an independent simulation clock for the incoming track during a fade', () => {
  const list = SCENE_METADATA.filter((x) => ['breakout', 'pacman'].includes(x.id));
  const e = new AnimationEngine(120),
    parallel = new AnimationEngine(120);
  for (let i = 0; i <= 60; i++) {
    const t = 1 + i / 60;
    const mixed = e.renderPlaylist(t, 2, 1, list);
    if (i === 0) continue;
    const incoming = parallel.renderScene(list[1].id, t);
    if (i === 60) expect(mixed.pixels).toEqual(incoming);
  }
});
