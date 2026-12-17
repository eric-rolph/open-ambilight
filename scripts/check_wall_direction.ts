/** Local rehearsal with the real planner and no media, live outputs or devices. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { productionNightfall } from '../src/studio/nightfallRig';
import { buildPlan, planContext, suggestPlan } from '../src/studio/showPlan';
import { projectWall } from '../src/studio/projectWall';
import { serializeNative } from '../src/studio/fixtureStorage';
import { validateShow } from '../src/studio/model';

const pos = { cue: 0, layer: 0, fixture: -1 };
const brief = 'Make the video wall at the first drop a silver Crown with 125% speed and 80% gain.';
const broad =
  'Direct the video wall for the whole song. Open with a warm horizon, build to energetic ' +
  'cool architecture, retreat to a veil, return to gold for the ending. Vary the motion.';

async function check() {
  const show = productionNightfall(false, 'redrocks');
  const base = buildPlan(show, pos, 'wall 5 look silk colors indigo gold pin').show;
  const anchor = projectWall(base)!.scenes[4];
  const input = (brief: string) => ({ task: 'plan', brief, context: planContext(base, pos, '', brief) });
  const requests = [input(brief), input(broad)];
  if (process.argv[2] === 'context') return requests;
  const replies = JSON.parse(readFileSync(0, 'utf8'));
  // Verify through the Studio request boundary without opening a second server.
  Object.defineProperty(globalThis, 'location', { value: { origin: 'http://127.0.0.1:5191' } });
  let n = 0;
  globalThis.fetch = async (_, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), requests[n]);
    return Response.json(replies[n++]);
  };
  const plans = [];
  for (const request of requests) {
    const lines = await suggestPlan(request.brief, base, pos, '', new AbortController().signal);
    const plan = buildPlan(base, pos, lines);
    const { wallScore, ...rest } = plan.show;
    const { wallScore: previous, ...original } = base;
    assert.deepEqual(rest, original);
    const saved = validateShow(JSON.parse(serializeNative(plan.show)));
    assert.deepEqual(projectWall(saved)!.scenes[4], anchor);
    assert.equal(plan.universes, 101);
    assert.equal(saved.fixtures.length, 400);
    const manual = buildPlan(saved, pos, 'wall 3 gain 57').show;
    assert.equal(projectWall(manual)!.scenes[2].gain, 57);
    assert.deepEqual(projectWall(manual)!.scenes[4], anchor);
    plans.push({ lines: lines.split('\n'), shots: plan.changes.filter((e) => e.type === 'wall').length });
  }
  assert.equal(plans[0].shots, 1);
  assert.match(plans[0].lines[0], /^wall 3 /);
  return { fixtures: 400, universes: 101, pin: 5, manualGain: 57, plans };
}
check()
  .then((report) => console.log(JSON.stringify(report)))
  .catch((error) => {
    console.error(error.message.slice(0, 512));
    process.exitCode = 1;
  });
