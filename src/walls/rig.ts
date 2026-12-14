import { fxSourceX } from '../studio/fx';
import type { SetPiece } from '../studio/scenic';
import { nightfallRecordingShow } from '../studio/nightfallRecording';

// Only the height datum is from Denver's A302 section. All other dimensions,
// support positions and cabinet counts are authored for this visualization.
export const study = {
  width: 35, height: (42 * 12 + 2) * 0.0254, depth: 19, backdrop: 'rock' as const,
};
export const wall = {
  columns: 16, rows: 8, pitchPixels: 112, cabinet: 1, thickness: 0.095,
  elevation: 1.1, depth: study.depth * 0.91,
};
export const raster = [wall.columns * wall.pitchPixels, wall.rows * wall.pitchPixels] as const;

// The Studio wall and its suspension share the same stage-relative bounds.
// Face coordinates use the renderer's top-down Y axis.
export const festivalFace = { width: .462, height: .516, y: .316, depth: .947 };

export function festivalNightfall() {
  const show = nightfallRecordingShow('amphitheatre', 'concert', true);
  const { width, height, depth } = show.venue;
  return dressStage(show, width * festivalFace.width, height * (1 - festivalFace.y), depth * festivalFace.depth).show;
}

// This derived show is for the lab only. The original patch and its matrix
// samples stay intact in Studio. Supply one depth-tested face per cabinet.
export function rehearsal() {
  const show = nightfallRecordingShow();
  show.venue = { ...study };
  show.fixtures = show.fixtures.filter(f => f.kind !== 'matrix');
  return dressStage(show, wall.columns * wall.cabinet, wall.elevation + wall.rows * wall.cabinet, wall.depth);
}

function dressStage(show: ReturnType<typeof nightfallRecordingShow>, span: number, top: number, front: number) {
  const parts: SetPiece[] = [];
  const { width: w, height: h, depth: d } = show.venue;
  function piece(name: string, x: number, y: number, z: number, width: number, height: number,
    depth: number, kind: SetPiece['kind'] = 'box', color = '#515968') {
    parts.push({ name, id: 'wall-' + parts.length, x, y, z, width, height, depth,
      kind, color, yaw: 0, pitch: 0, roll: 0 });
  }
  const z = front + wall.thickness / 2;
  piece('Wall header', w / 2, top + 0.18, z, span + 0.4, 0.36, 0.36, 'truss');
  for (const x of [0.65 - span / 2, 0, span / 2 - 0.65]) {
    piece('Header drop', w / 2 + x, (h + top) / 2, z, 0.045, h - top, 0.045);
    piece('Hoist body', w / 2 + x, top + 0.49, z, 0.32, 0.28, 0.24);
  }
  for (const f of show.fixtures) {
    const y = (1 - f.y) * h;
    if (f.kind === 'strip') {
      piece(f.name, f.x * w, y, f.depth * d + 0.07, f.width * w, 0.15, 0.12, 'box', '#383d4c');
    } else if (f.group === 'floor') {
      piece('Deck base', f.x * w, y / 2, f.depth * d, 0.46, y, 0.45, 'box', '#222535');
    }
  }
  const railScale = w / study.width;
  for (const y of [0.3, 0.835]) piece('Pixel support', w / 2, h * (1 - y), d * 0.78 + 0.18, 25.6 * railScale, 0.1, 0.11);
  for (const x of [-12 * railScale, 0, 12 * railScale])
    piece('Pixel rail drop', w / 2 + x, h * 0.565, d * 0.78 + 0.18, 0.04, h * 0.8, 0.04);
  piece('Apron rail', w / 2, 0.05, 0.075 * d + 0.07, w, 0.1, 0.14);

  // Nightfall intentionally reuses a projector between cues. Its simulated
  // aperture always sits at the same coordinates as the FX renderer.
  const sources = new Map<string, string[]>();
  for (const clip of show.effects ?? []) {
    for (let i = 0; i < clip.count; i++) {
      const x = fxSourceX(clip, i) * w, y = h * (1 - clip.y), depth = d * clip.depth;
      const key = [clip.kind, x.toFixed(4), y, depth].join('/');
      const used = sources.get(key);
      if (used) { used.push(clip.id); continue; }
      sources.set(key, [clip.id]);
      const hung = clip.kind === 'laser';
      const size = hung ? 0.36 : 0.48;
      piece(clip.kind + ' body', x, y, depth + size / 2 + .055, size * 1.2, size, size, 'box', '#394152');
      // Leave the optical origin ahead of the housing in the depth buffer.
      piece(clip.kind + ' outlet', x, y, depth + .04, size * 0.52, size * 0.43, 0.055, 'box', '#111624');
      if (hung) piece('Projector mount', x, y + 0.26, depth + 0.18, 0.059, 0.52, 0.06);
      else if (y > size / 2)
        piece('FX stand', x, (y - size / 2) / 2, depth + size / 2, 0.28, y - size / 2, 0.27);
    }
  }
  piece('Projection rail', w / 2, 0.7 * h, 0.78 * d + 0.18, w, 0.12, 0.1);
  piece('Rail header', w / 2, 0.972 * h, 0.78 * d + 0.18, w * .95, .26, .28, 'truss');
  show.set = parts;
  return { show, sources };
}
