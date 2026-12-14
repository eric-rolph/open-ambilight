import { makeFx, type EffectClip } from '../studio/fx';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { readCmx, loadList } from './edl';
import { type Scene, type Score } from './score';

export async function openEdit(file: File, music = recordingHash, length = recordingLength): Promise<Score> {
  if (file.size > 1024 * 1024) throw Error('Choose a score up to 1 MB.');
  const data = await file.text();
  if (file.name.toLowerCase().endsWith('.edl'))
    return {
      format: 'open-ambilight/walls-1',
      scenes: readCmx(data, length),
      mesh: false,
      mix: 100,
      mask: 0,
    };
  return loadList(JSON.parse(data), music, length);
}

export function effectsFor(base: EffectClip[], cue: Scene, end: number, bpm: number) {
  if (!cue.laser || cue.laser === 'score') return base;
  const keep = base.filter((c) => c.kind !== 'laser');
  if (cue.laser !== 'off' && end > cue.time) {
    const clip = makeFx('laser', cue.time, end, bpm, end - cue.time);
    keep.push({
      ...clip,
      id: 'wall-laser',
      seed: 432,
      count: 2,
      color: cue.flare,
      pattern: cue.laser,
      spectrum: 0.22,
      phrasing: cue.laser === 'braid' ? 'trade' : 'fold',
    });
  }
  return keep;
}
