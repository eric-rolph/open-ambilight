import { DemoWallSource } from '../walls/demo';
import { wallSampler } from '../walls/emitterSample';
import type { AudioAnalysisFrame } from '../types';
import type { Frame } from './engine';
import type { FseqRequest } from './fseqFrames';
import { wallBakePlan } from './wallBakePolicy';

export function wallProducer(start: number, level?: number) {
  if (level === undefined) return;
  if (!Number.isInteger(level) || level < 1 || level > 100) throw Error('Set LED wall trim to 1–100%.');
  if (!Number.isFinite(start) || start < 0 || start > 86400) throw Error('Choose a valid wall start time.');
  return 'Open Ambilight Wall 1 - ' + level + '% - ' + start + 's';
}

// A hint for the comparison controls only. Never use this to modify a project or patch.
export function wallSettings(producer?: string) {
  const match = /^Open Ambilight Wall 1 - (\d{1,3})% - ([0-9.e+-]{1,24})s$/.exec(producer ?? '');
  if (!match) return;
  const level = Number(match[1]),
    start = Number(match[2]);
  if (level > 0 && level <= 100 && start >= 0 && start <= 86400 && wallProducer(start, level) === producer)
    return { start, level };
}

export function wallCapture(req: FseqRequest) {
  const { start, end, stepMs, wallLevel } = req;
  if (wallLevel === undefined) return;
  wallProducer(start, wallLevel);
  const show = { ...req.show, effects: undefined };
  const plan = wallBakePlan(show, start, end, stepMs);
  const source = new DemoWallSource();
  const gain = wallLevel / 100;
  const mix = new Map<string, Uint8Array>();
  const trimmed = new Map<string, Uint8Array>();
  let sampler: ReturnType<typeof wallSampler> | undefined;
  return {
    render(frame: Frame, preview: Frame, cue: number, time: number, music?: AudioAnalysisFrame) {
      if (preview.matrixImage || !plan.eligible(cue, time)) return frame.rgb;
      const picture = source.sample(show, time, false, plan.score, preview, undefined, true, music);
      if (!picture) throw Error('No wall image at ' + time.toFixed(3) + ' s. Check the cue and surface.');
      sampler ??= wallSampler(show);
      const panels = sampler.sample(picture.frame);
      // The engine and GPU sampler both reuse their buffers. Never write into either.
      for (const [id, rgb] of frame.rgb) mix.set(id, rgb);
      for (const { id, ledCount } of plan.panels) {
        const rgb = panels.get(id);
        if (!rgb || rgb.length !== ledCount * 3 || frame.rgb.get(id)?.length !== rgb.length)
          throw Error('Wall sampling did not cover the entire cabinet. Check the patch.');
        if (gain === 1) mix.set(id, rgb);
        else {
          let out = trimmed.get(id);
          if (!out) trimmed.set(id, (out = new Uint8Array(rgb.length)));
          for (let i = 0; i < rgb.length; i++) out[i] = Math.round(rgb[i] * gain);
          mix.set(id, out);
        }
      }
      return mix;
    },
    destroy() {
      sampler?.destroy();
      sampler = undefined;
    },
  };
}
