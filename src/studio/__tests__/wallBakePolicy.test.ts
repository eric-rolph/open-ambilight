import { expect, it } from 'vitest';
import { arrange } from '../../walls/score';
import { nightfallShowcase } from '../nightfallShowcase';
import { recordingMap } from '../nightfallRecording';
import { autoPatch } from '../patch';
import { pixelDefaults } from '../pixelLook';
import { createShow, fixture, makeLayer } from '../presets';
import { setKept } from '../programFields';
import { bindWall } from '../projectWall';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { buildPlan } from '../showPlan';
import { wallBakePlan } from '../wallBakePolicy';

function rig() {
  const s = createShow('blank');
  s.duration = 9;
  s.beatSha256 = 'a'.repeat(64);
  s.beatOffset = 0;
  s.fixtures = autoPatch([
    fixture('matrix', 'center', 0.5, 0.5, 0.5, { id: 'tile', ledCount: 4 }),
    fixture('strip', 'wings', 0.2, 0.5, 0.5, { id: 'rail', ledCount: 8 }),
  ]);
  s.cues = [0, 3, 6].map((time, i) => ({
    id: 'q' + i,
    name: 'Cue ' + i,
    notes: '',
    time,
    fade: i ? 0.5 : 0,
    focus: {},
    layers: [makeLayer({ target: 'all', level: 0.8 })],
  }));
  s.wallScore = bindWall(s, {
    format: 'open-ambilight/walls-1',
    scenes: [arrange()[0]],
    mask: 2,
    mesh: true,
    mix: 0,
  });
  return s;
}

it('selects the actual Nightfall cabinets and uses the revised AI shot without disturbing its strip program', () => {
  const s = nightfallShowcase();
  const plan = wallBakePlan(s, 0, s.duration);
  expect(plan.panels).toHaveLength(128);
  expect(plan.emitters).toBe(8192);
  expect(plan.heldCues).toEqual([5, 21]);
  expect(plan.eligible(6, 31)).toBe(true);
  expect(plan.score.scenes).toEqual(arrange());
  const next = buildPlan(
    s,
    { cue: 6, layer: 0, fixture: -1 },
    'rescore sections 6 keep 7 keep/crown 32 keep @040',
    recordingMap(),
    'cad-score-v1',
  ).show;
  const revised = wallBakePlan(next, 30.5, 32);
  expect(revised.eligible(6, 31)).toBe(true);
  expect(revised.score.scenes.findLast((c) => c.time <= 31)).toMatchObject({ look: 15, pinned: true });
  expect(s.wallScore).toBeUndefined();
  s.name = 'Custom';
  expect(() => wallBakePlan(s, 0, 2)).toThrow(/linked/);
}, 20000);

it('keeps authored dark and white cuts after adding a score to the second demo', () => {
  const s = rig();
  s.duration = 207.16;
  s.cues[0].id = 'tell-q1';
  s.cues[1].name = 'White screen';
  s.cues[2].layers[0].name = 'Screen · Opening';
  s.cues[2].layers[0].target = 'center';
  s.wallScore = bindWall(s, s.wallScore!.score);
  expect(wallBakePlan(s, 0, 9).heldCues).toEqual([0, 1]);
});

it('accepts linked shader masks and cabinet locks, rejects missing, malformed and stale scores', () => {
  const s = rig();
  s.wallScore!.mapping = [{ id: 'tile', uv: [0.5, 0.5, 0, 1, -1, 0] }];
  const saved = structuredClone(s);
  const plan = wallBakePlan(s, 0, s.duration);
  expect(plan.score).toMatchObject({ mesh: true, mask: 2 });
  expect(plan.panels.map((f) => f.id)).toEqual(['tile']);
  expect(s).toEqual(saved);
  s.wallScore!.mapping[0].uv[2] = Infinity;
  expect(() => wallBakePlan(s, 0, 1)).toThrow(/cabinet/);
  s.wallScore = saved.wallScore;
  s.wallScore!.music = 'b'.repeat(64);
  expect(() => wallBakePlan(s, 0, 1)).toThrow(/recording/);
  delete s.wallScore;
  expect(() => wallBakePlan(s, 0, 1)).toThrow(/linked/);
});

it('refuses media-dependent shots at either end of a slice but allows an isolated procedural excerpt', () => {
  const s = rig(),
    score = s.wallScore!.score;
  score.scenes.push({ ...score.scenes[0], time: 3, slot: 1 }, { ...score.scenes[0], time: 6 });
  expect(wallBakePlan(s, 0, 3).heldCues).toEqual([]);
  expect(wallBakePlan(s, 0, 3).eligible(1, 3)).toBe(false);
  expect(() => wallBakePlan(s, 2, 4)).toThrow(/external media/);
  expect(() => wallBakePlan(s, 4, 7)).toThrow(/external media/);
  expect(wallBakePlan(s, 6, 9).emitters).toBe(4);
  score.mix = 1;
  expect(() => wallBakePlan(s, 6, 9)).toThrow(/media mix/);
});

it('requires enabled, rectangular, unambiguous, fully patched RGB matrices', () => {
  const run = () => wallBakePlan(s, 0, 1);
  const s = rig(),
    f = s.fixtures[0];
  f.enabled = false;
  expect(run).toThrow(/enable/);
  f.enabled = true;
  f.pixelFeed = 'layers';
  expect(run).toThrow(/pixel feeds/);
  delete f.pixelFeed;
  s.fixtures[1].pixelFeed = 'matrix-center';
  expect(run).toThrow(/pixel feeds/);
  delete s.fixtures[1].pixelFeed;
  Object.assign(f, { projection: [{ x: 0.2, y: 0.3 }] });
  expect(run).toThrow(/projection/);
  Reflect.deleteProperty(f, 'projection');
  f.profile = 'rgbw';
  s.fixtures = autoPatch(s.fixtures);
  expect(run).toThrow(/RGB/);
  s.fixtures[0].profile = 'rgb';
  s.fixtures[1].dmxChannel = s.fixtures[0].dmxChannel;
  expect(run).toThrow(/patch/);
});

it('permits RGB permutations only when each emitter has all three components', () => {
  const s = rig(),
    f = s.fixtures[0];
  const channels = [1, 2, 3, 4].flatMap((cell) =>
    (['blue', 'red', 'green'] as const).map((role) => ({ name: role, role, cell })),
  );
  f.personality = {
    name: 'Cabinet',
    manufacturer: 'Studio',
    mode: 'BGR',
    panRange: 360,
    tiltRange: 180,
    cells: 4,
    channels,
  };
  expect(wallBakePlan(s, 0, 1).emitters).toBe(4);
  channels.pop();
  expect(() => wallBakePlan(s, 0, 1)).toThrow(/RGB/);
  f.ledCount = f.personality.cells = 1;
  f.personality.channels = [
    { name: 'R', role: 'red' },
    { name: 'R2', role: 'red', cell: 1 },
    { name: 'B', role: 'blue' },
  ];
  expect(() => wallBakePlan(s, 0, 1)).toThrow(/RGB/);
});

it('protects inherited cell moves and their release fade on the exact export grid', () => {
  const s = rig();
  s.cues[0].tracking = { tile: { 'cell:2:level': { owner: 'assistant', kind: 'move', value: 0 } } };
  s.cues[2].tracking = { tile: { 'cell:2:level': { owner: 'operator', kind: 'move', value: null } } };
  const plan = wallBakePlan(s, 0, 9);
  expect(plan.heldCues).toEqual([0, 1]);
  expect(plan.partialCues).toEqual([2]);
  expect(plan.reasonAt(2, 6.499)).toMatch(/fade/);
  expect(plan.eligible(2, 6.5)).toBe(true);
  expect(plan.eligible(1, 6.5)).toBe(false);
  expect(plan.eligible(2, NaN)).toBe(false);
  expect(() => wallBakePlan(s, 6.4, 6.51, 100)).not.toThrow();
  expect(() => wallBakePlan(s, 6.41, 6.51, 100)).toThrow(/fade/);
  s.cues[2].tracking.tile['cell:2:level']!.protected = true;
  expect(() => wallBakePlan(s, 6, 9)).toThrow(/Tracked/);
});

it('preserves grouped matrix tracks, explicit keeps, video calls and extended outgoing fade windows', () => {
  const s = rig();
  const [a, b, c] = s.cues;
  a.pixels = { ...pixelDefaults, target: 'strip' };
  a.pixelTracks = [{ ...pixelDefaults, target: 'matrix-center' }];
  b.transition = {
    parts: [
      {
        number: 1,
        name: 'Fade',
        fixtures: ['tile'],
        lanes: ['color'],
        delay: 1,
        duration: 1,
        ease: 'linear',
      },
    ],
  };
  c.videoCall = { compositionId: '1', deckId: '2', columnId: '3', deck: 'Main', column: 1, label: 'Clip' };
  const plan = wallBakePlan(s, 0, 9);
  expect(plan.heldCues).toEqual([0, 2]);
  expect(plan.partialCues).toEqual([1]);
  expect(plan.reasonAt(1, 4.95)).toMatch(/fade/);
  expect(plan.eligible(1, 5)).toBe(true);
  delete c.videoCall;
  setKept(c, 'videoCall', true);
  expect(() => wallBakePlan(s, 6, 9)).toThrow(/video/);
  setKept(b, 'pixels', true);
  expect(() => wallBakePlan(s, 5, 6)).toThrow(/pixel/);
});

it('honors dark banks, layer ownership and fixture masks without claiming unrelated edits', () => {
  const s = rig(),
    [a, b, c] = s.cues;
  const below = makeLayer({ mask: ['rail'], target: 'all', keepColor: true });
  a.layers.push(below);
  b.layers.push(makeLayer({ mask: ['tile'], target: 'wings' }));
  c.layers[0].target = 'wings';
  expect(wallBakePlan(s, 0, 9).heldCues).toEqual([1, 2]);
  setKept(a.layers[0], 'colors', true);
  expect(() => wallBakePlan(s, 0, 3)).toThrow(/Protected/);
  setKept(a.layers[0], 'colors', false);
  a.balance = { center: { gain: 0, hue: 0, saturation: 1 } };
  expect(() => wallBakePlan(s, 0, 3)).toThrow(/Dark/);
  delete a.balance;
  a.layers[0].colors = ['#000000', '#000000', '#000000'];
  expect(() => wallBakePlan(s, 0, 3)).toThrow(/Dark/);
});

it('retains opaque black overrides, multiply-only banks and keyed musical rests', () => {
  const s = rig(),
    [a, b, c] = s.cues;
  a.layers.unshift(
    makeLayer({
      effect: 'solid',
      colors: ['#000000', '#ffffff', '#ffffff'],
      level: 1,
      signal: 'off',
      blend: 'normal',
    }),
  );
  b.layers[0].blend = 'multiply';
  c.layers[0].choreography = {
    beats: 4,
    loop: false,
    keys: [
      { at: 0, ease: 'hold', level: 0 },
      { at: 2, ease: 'hold', level: 1 },
      { at: 4, ease: 'hold', level: 1 },
    ],
  };
  s.bpm = 120;
  const plan = wallBakePlan(s, 0, 9);
  expect(plan.heldCues).toEqual([0, 1]);
  expect(plan.reasonAt(2, 6.75)).toMatch(/keyframe/);
  expect(plan.eligible(2, 7)).toBe(true);
  expect(() => wallBakePlan(s, 6.5, 6.99)).toThrow(/keyframe/);
});

it('holds only the actual targets of a cooked recipe', () => {
  const s = rig(),
    desk = emptyDesk();
  s.desk = desk;
  desk.groups = [{ n: 1, name: 'Selection', points: selectGrid(s.fixtures, 'all') }];
  desk.presets = [
    {
      n: 1,
      name: 'Tint',
      attr: 'color',
      scope: 'universal',
      steps: [stepValue('#123456')],
      bpm: 120,
      master: 0,
    },
  ];
  s.cues[0].recipes = [{ part: 1, preset: 1, group: 1, spread: defaultSpread, timed: false }];
  expect(() => wallBakePlan(s, 0, 3)).toThrow(/recipe/);
  desk.worlds = [{ n: 1, name: 'Rails', ids: ['rail'] }];
  s.cues[0].recipes[0].world = 1;
  expect(wallBakePlan(s, 0, 3).heldCues).toEqual([]);
});

it('retains recorded looks, tracked claims, release tails and lyric accents during seeks', () => {
  const s = rig(),
    step = structuredClone(s.cues[0]);
  s.executors = [
    {
      id: 'play',
      slot: 1,
      name: 'Play',
      steps: [step],
      mode: 'manual',
      beat: 1,
      level: 1,
      attack: 0,
      release: 0.5,
      blend: 'replace',
      motion: false,
      exclusive: 0,
    },
  ];
  s.take = [
    { executor: 'play', action: 'go', at: 0.4 },
    { executor: 'play', action: 'off', at: 0.8 },
  ];
  s.lyrics = [
    {
      text: 'Now',
      time: 2,
      accent: { target: 'center', color: '#ff1122', level: 1, duration: 0.5, shape: 'hit' },
    },
  ];
  const plan = wallBakePlan(s, 0, 3);
  expect(plan.partialCues).toEqual([0]);
  expect(plan.reasonAt(0, 1.1)).toMatch(/playback/);
  expect(plan.eligible(0, 1.31)).toBe(true);
  expect(plan.eligible(0, 0.3)).toBe(true);
  expect(plan.reasonAt(0, 0.4)).toMatch(/playback/);
  expect(plan.reasonAt(0, 2.25)).toMatch(/Lyric/);
  expect(() => wallBakePlan(s, 0.5, 1)).toThrow(/playback/);
  step.layers[0].target = 'wings';
  expect(wallBakePlan(s, 0.5, 1).heldCues).toEqual([]);
  s.executors[0].trackingPriority = 50;
  step.tracking = { tile: { color: { kind: 'move', value: '#1133ff', owner: 'operator' } } };
  expect(() => wallBakePlan(s, 0.5, 1)).toThrow(/tracking/);
});
