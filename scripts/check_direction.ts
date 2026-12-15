/** Re-score the bundled measured song in memory. Never contact a provider or open a device. */
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { productionNightfall } from '../src/studio/nightfallRig';
import { recordingAnalysis, recordingMap } from '../src/studio/nightfallRecording';
import {
  activeRoles,
  initialDirection,
  stageMap,
  styles,
  validateConcept,
  grade,
  colorRoot,
  hueCount,
} from '../src/studio/score';
import { inventory, fitGenerated } from '../src/studio/equipment';
import { validateShow } from '../src/studio/model';
import { ShowEngine } from '../src/studio/engine';
import { buildPatch, encodeDmx } from '../src/studio/patch';
import { createHash } from 'node:crypto';

const source = productionNightfall(false, 'redrocks'),
  map = recordingMap();
const roles = activeRoles(source.fixtures),
  rig = inventory(source.fixtures);
if (process.argv[2] === 'context') {
  console.log(
    JSON.stringify({
      track: 'Nightfall',
      style: styles.prism,
      roles,
      equipment: rig.byGroup,
      live: false,
      variation: 1,
      bpm: map.bpm,
      moments: map.moments,
      brief:
        'Direct an original concert. Develop a recognizable motif around the hook. Transform it after the long break. Choose the colors, motion, leads and intensity yourself.',
    }),
  );
} else {
  const concept = validateConcept(JSON.parse(readFileSync(0, 'utf8')));
  assert(concept.looks.every((l) => roles.includes(l.lead)));
  const direction = { ...initialDirection };
  if (process.argv.includes('--color-arc')) direction.rule = 'arc';
  const root = colorRoot(concept.looks);
  const looks = concept.looks.map((l) => grade(l, direction, root));
  const cues = stageMap(map, concept, direction, roles, source.fixtures);
  fitGenerated(cues, rig);
  // Isolate this score from the sample's preprogrammed FX, executors and tracking.
  const show = validateShow(
    JSON.parse(
      JSON.stringify({
        ...source,
        name: concept.title + (direction.rule === 'arc' ? ' · Color arc' : ''),
        cues,
        take: undefined,
        executors: undefined,
        effects: undefined,
      }),
    ),
  );
  const engine = new ShowEngine(),
    patch = buildPatch(show.fixtures);
  assert(patch.valid);
  engine.prepare(show.fixtures);
  const frames = show.cues.map((cue, i) => {
    const m = map.moments[i];
    assert.equal(cue.time, m.time);
    const t = cue.time + ((cues[i + 1]?.time ?? show.duration) - cue.time) * 0.7;
    const frame = engine.render({
      show,
      cue,
      time: t,
      mix: 1,
      audio: recordingAnalysis(t, 1),
      blackout: false,
    });
    const bytes = encodeDmx(patch, frame.rgb, false, engine.outputAim);
    const rgb = [...frame.rgb.values()];
    let sum = 0,
      lit = 0;
    for (const px of rgb) {
      let peak = 0;
      for (const v of px) peak = Math.max(peak, v);
      if (peak) lit++;
      sum += peak / 255;
    }
    return {
      cue: i + 1,
      scene: m.scene,
      time: m.time,
      lit,
      meanPeak: +(sum / rgb.length).toFixed(4),
      digest: createHash('sha256').update(bytes).digest('hex'),
    };
  });
  assert(frames.length === map.moments.length && frames.length >= 8);
  const effects = new Set(concept.looks.map((l) => l.effect)).size;
  const palettes = new Set(looks.map((l) => l.colors.join())).size;
  const leads = new Set(concept.looks.map((l) => l.lead)).size;
  const releases = frames.filter((f) => ['drop', 'finale'].includes(f.scene));
  const holds = frames.filter((f) => f.scene === 'suspense');
  assert(releases.length && releases.every((f) => f.lit));
  const different = new Set(frames.map((f) => f.digest)).size;
  const issues = [];
  const [drop, finale] = [looks[4], looks[6]];
  if (hueCount(looks) < 3) issues.push('Fewer than three distinct lead hues');
  if (drop.lead === finale.lead) issues.push('Finale repeats the drop lead');
  if (drop.effect === finale.effect || drop.colors.join() === finale.colors.join())
    issues.push('Climax repeats the drop');
  if (new Set(concept.looks.map((l) => l.name.split(' ').at(-1))).size < 4) issues.push('Repetitive names');
  if (leads < 2) issues.push('Only one lead group');
  if (effects < 4 || palettes < 5) issues.push('Low variation');
  if (different < frames.length * 0.75) issues.push('Repeated frames');
  if (
    holds.length &&
    Math.max(...holds.map((f) => f.meanPeak)) >= Math.max(...releases.map((f) => f.meanPeak))
  )
    issues.push('Suspense as bright as climax');
  const output = process.argv.slice(2).find((arg) => arg !== '--color-arc');
  if (output) writeFileSync(output, JSON.stringify(show), { flag: 'wx' });
  console.log(
    JSON.stringify({
      fixtures: show.fixtures.length,
      universes: patch.universes.length,
      cues: frames.length,
      different,
      palettes,
      harmony: direction.rule,
      originalHues: hueCount(concept.looks),
      leadHues: hueCount(looks),
      sectionColors: looks.map((l) => ({ scene: l.scene, colors: l.colors })),
      effects,
      leads,
      issues,
      frames,
    }),
  );
}
