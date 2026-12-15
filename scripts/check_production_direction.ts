/** In-memory synthetic cue test for check_production_direction.py. No file or device outputs. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arcContext, readProposals } from '../src/studio/arcPlan';
import { inventory } from '../src/studio/equipment';
import { validateShow } from '../src/studio/model';
import { autoPatch, buildPatch, encodeDmx } from '../src/studio/patch';
import { applyPersonality } from '../src/studio/personalities';
import { createShow, fixture } from '../src/studio/presets';
import { productionBatch } from '../src/studio/productionModel';
import { opticalInventory, orchestrateOptics } from '../src/studio/productionOptics';
import { directProduction, compileProduction } from '../src/studio/productionScore';
import { touringModes } from '../src/studio/touring';
import { trackingAt } from '../src/studio/tracking';

const show = createShow('blank');
show.duration = 24;
show.bpm = 120;
show.fixtures = autoPatch([
  applyPersonality(
    fixture('moving_head', 'truss'),
    touringModes().find((p) => p.catalog === 'rivale-42')!,
    true,
  ),
  fixture('matrix', 'center', 0.5, 0.5, 0.5, { ledCount: 16 }),
]);
show.cues = ['Suspense', 'Drop', 'Outro'].map((name, i) => ({
  ...show.cues[0],
  id: 'probe' + i,
  name,
  time: i * 8,
}));
validateShow(show);
const meters = [26, 95, 44].map((energy, i) => ({
  energy,
  bass: energy - 4,
  air: energy - 8,
  attacks: energy - 10,
  tone: energy - 12,
  rise: [-10, 69, -51][i],
  peak: 8 * i + 0.5,
  reason: 'Synthetic passage',
}));
const targets = [0, 1, 2];
const story = ['withhold', 'impact', 'release'].map((role, i) => ({
  role,
  target: [16, 92, 38][i],
  accent: meters[i].peak,
}));
const batch = productionBatch(inventory(show.fixtures), 'matrix', ['fog'], {
  story,
  optics: opticalInventory(show),
});
const rows = arcContext(show, meters, targets);
if (process.argv[2] === 'context') {
  console.log(
    JSON.stringify({
      task: 'arc',
      style: 'festival',
      duration: show.duration,
      bpm: show.bpm,
      cues: rows,
      targets: [1, 2, 3],
      brief:
        'Create a story with a quiet opening, one impact and a gentle release. Cue 1 optical inherit. Cue 2 optical fan. Cue 3 optical inherit.',
      production: batch.contextFor(rows, targets),
    }),
  );
} else {
  const data = JSON.parse(readFileSync(0, 'utf8'));
  const looks = readProposals(data, targets);
  batch.read(data, targets);
  const plan = directProduction(show, meters, show, 'matrix', ['fog']);
  for (const [i, p] of plan.entries()) Object.assign(p, batch.choices.get(i), { light: looks.edits.get(i) });
  const draft = compileProduction(
    show,
    plan,
    {
      lighting: true,
      pixels: true,
      effects: true,
      projection: false,
      replacePixels: false,
      match: true,
    },
    ['fog'],
  );
  assert.equal(buildPatch(draft.show.fixtures).valid, true);
  const levels = draft.show.cues.map((c) => c.arc!.level);
  assert(levels[1] > levels[0] && levels[1] > levels[2]);
  const optics = targets.map((i) => batch.choices.get(i)?.optic ?? 'inherit');
  assert.deepEqual(optics, ['inherit', 'fan', 'inherit']);
  assert(draft.show.effects?.every((e) => e.kind === 'fog') ?? true);
  const replay = orchestrateOptics(
    { ...show, cues: show.cues.map((c, i) => ({ ...c, arc: draft.show.cues[i].arc })) },
    optics,
  );
  const { cues, fixtures } = validateShow(replay.show);
  const head = fixtures[0];
  const track = trackingAt(cues, cues[1])?.get(head.id);
  assert.match(track?.prism2 ?? '', /^rivale-42:1@index\d+$/);
  assert.equal(trackingAt(cues, cues[2])?.get(head.id)?.prism2, undefined);
  const patch = buildPatch(fixtures);
  const bytes = encodeDmx(
    patch,
    new Map([[head.id, Uint8Array.of(40, 50, 60)]]),
    false,
    new Map([[head.id, { pan: 0, tilt: 0, prism2: track!.prism2 }]]),
  );
  const at = patch.rows[0].spans[0].offset + 28;
  assert.equal(bytes[at], 192);
  assert(bytes[at + 1] > 0 && bytes[at + 1] < 128);
  console.log(
    JSON.stringify({
      levels,
      optics,
      patterns: targets.map((i) => batch.choices.get(i)?.pattern ?? 'none'),
      effects: draft.decisions.map((row) => row.effect ?? 'none'),
      patchValid: true,
      fanAndRestore: true,
      simulatedSelectorAndIndex: [bytes[at], bytes[at + 1]],
    }),
  );
}
