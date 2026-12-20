import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { ShowEngine } from './engine';
import { isolatedBackground, isolatedExecutor } from './executorRuntime';
import { resolveSequence } from './executors';
import type { Show } from './model';
import type { CadCue } from './mvrCadChoreography';

/** Deterministic direct recall over silence. Independent playback steps are
 * auditioned in isolation, using the same audition mode as the desk. */
export function sampleCadCue(show: Show, row: Pick<CadCue, 'index' | 'slot'>, fraction: number) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  for (const f of show.fixtures) if (!f.enabled) engine.outputAim.delete(f.id);
  const stored = show.executors?.find((x) => x.slot === row.slot);
  const executor = stored && resolveSequence(stored, show.executors!);
  const cue = executor ? executor.steps[row.index] : show.cues[row.index];
  const start = executor ? 0 : cue.time;
  const end = executor ? 4 : (show.cues[row.index + 1]?.time ?? show.duration);
  const age = (end - start) * Math.min(0.99999, Math.max(0, fraction));
  const frame = engine.render({
    show: { ...show, outputAimPreview: false },
    cue: executor ? isolatedBackground(cue) : cue,
    mix: 1,
    time: start + age,
    cueAge: age,
    fxTime: executor ? -1 : start + age,
    blackout: false,
    suppressMarks: true,
    executors: executor ? [isolatedExecutor(executor, show.bpm, age, row.index + 1)] : undefined,
    audio: EMPTY_AUDIO_ANALYSIS,
  });
  return { frame, motor: engine.motorPreview(show.fixtures, start + age), age, outputAim: engine.outputAim };
}
