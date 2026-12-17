import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { neutralArc } from '../arcLook';
import { ShowEngine } from '../engine';
import { validateShow, type Show } from '../model';
import { recordingMap } from '../nightfallRecording';
import { productionNightfall } from '../nightfallRig';
import { nightfallShowcase } from '../nightfallShowcase';
import { buildPatch, encodeDmx } from '../patch';
import { pixelSurfaces } from '../pixelCommands';
import { pixelInput, pixelLooks, pixelOn } from '../pixelLook';
import { createShow } from '../presets';
import { fieldSource, recordEdits, setKept } from '../programFields';
import { scoreSectionPixels, sectionPixelEligibility, sectionPixelSurfaces } from '../sectionPixels';
import { styles, type Style } from '../score';
import type { Moment } from '../songScan';

const drop: Moment = {
  time: 0,
  scene: 'drop',
  energy: 1,
  brightness: 1,
  bass: 1,
  confidence: 1,
  reason: '',
  motif: 1,
};

function strip(m = drop, next?: Moment, style: Style = 'prism') {
  const show = createShow('strip120');
  const before = structuredClone(show);
  expect(scoreSectionPixels(show, 0, style, m, next, sectionPixelSurfaces(show))).toEqual({ added: 1 });
  recordEdits(before, show, 'assistant');
  expect(fieldSource(show.cues[0], 'pixels')).toBe('assistant');
  return validateShow(show).cues[0].pixels!;
}

it('scores measured passages independently of cue names, with a breath before the release', () => {
  const build = { ...drop, scene: 'build' } as const;
  const early = strip(build, build),
    late = strip(build, drop);
  expect(late.speed).toBeGreaterThan(early.speed);
  expect(late.detail).toBeGreaterThan(early.detail);
  expect(strip({ ...drop, scene: 'suspense' }, drop)).toMatchObject({ speed: 0, response: 0, level: 5 });
  const hit = strip();
  expect(hit).toMatchObject({ target: 'strip', pattern: 'chevrons', palette: 'source' });
  expect(hit.level).toBeGreaterThan(late.level);
  expect(hit.response).toBeGreaterThan(strip({ ...drop, bass: 0 }).response);
  expect(hit.detail).toBeGreaterThan(strip({ ...drop, brightness: 0 }).detail);
  expect(hit.level).toBeGreaterThan(strip({ ...drop, energy: 0 }).level);
  expect(hit.speed).toBeGreaterThan(strip(drop, undefined, 'velvet').speed);
  expect(strip({ ...drop, scene: 'breakdown' }).speed).toBeLessThan(0);
  for (const style of Object.keys(styles) as Style[]) strip({ ...drop, scene: 'finale' }, undefined, style);
});

function render(show: Show) {
  const e = new ShowEngine();
  e.prepare(show.fixtures);
  return e.render({
    show,
    cue: show.cues[6],
    previous: show.cues[5],
    time: 32.62,
    audio,
    mix: 1,
    blackout: false,
  });
}

it('writes three complementary tracks on Nightfall, leaving the rest of the patch unchanged', () => {
  const show = productionNightfall(false, 'redrocks');
  const base = render(show),
    surfaces = sectionPixelSurfaces(show);
  const { moments } = recordingMap();
  expect(scoreSectionPixels(show, 6, 'prism', moments[6], moments[7], surfaces)).toEqual({ added: 3 });
  const restored = validateShow(JSON.parse(JSON.stringify(show)));
  const [wall, rim, ambient] = pixelLooks(restored.cues[6]);
  expect([wall.target, rim.target, ambient.target]).toEqual(['matrix', 'strip-rim', 'strip-ambient']);
  expect(rim.speed).toBe(Math.round(-wall.speed / 2));
  expect(rim.level).toBeLessThan(wall.level);
  expect(ambient.level).toBeLessThan(rim.level);
  const result = render(restored);
  const changed = new Set();
  for (const f of show.fixtures) {
    if (base.rgb.get(f.id)!.some((v, i) => result.rgb.get(f.id)![i] !== v)) changed.add(pixelInput(f));
  }
  expect(changed).toEqual(new Set(['matrix-center', 'strip-rim', 'strip-ambient']));
  const patch = buildPatch(show.fixtures);
  const bytes = (frame: typeof base) => encodeDmx(patch, frame.rgb, false, frame.aim);
  const old = bytes(base);
  expect(bytes(result).some((v, i) => v !== old[i])).toBe(true);
});

it('leaves the existing Showcase pixel tracks intact, even on a partial bank', () => {
  const show = nightfallShowcase(),
    surfaces = sectionPixelSurfaces(show);
  const before = JSON.stringify(show.cues);
  for (const [i, cue] of show.cues.entries()) {
    if (!cue.pixels) continue;
    expect(scoreSectionPixels(show, i, 'ice', drop, undefined, surfaces).added).toBe(0);
  }
  expect(JSON.stringify(show.cues)).toBe(before);
});

it('skips protected settings, intentional removals, overlays and manual VJ calls without mutating the cue', () => {
  const show = createShow('strip120'),
    surfaces = sectionPixelSurfaces(show);
  for (const key of [
    'layers',
    'pixels',
    'pixelTracks',
    'colors',
    'target',
    'level',
    'videoCall',
    'liveOverlay',
    'locked',
  ]) {
    const cue = (show.cues[0] = structuredClone(show.cues[1]));
    if (key === 'locked') cue.arc = { ...neutralArc(), locked: true };
    else if (key === 'liveOverlay') cue.layers[0].liveOverlay = true;
    else if (key === 'videoCall')
      cue.videoCall = {
        compositionId: '1',
        deckId: '2',
        columnId: '3',
        deck: 'VJ',
        column: 1,
        label: 'Live',
      };
    else if (key === 'pixels') cue.program = { fields: { pixels: 'operator' } };
    else setKept(['layers', 'pixelTracks'].includes(key) ? cue : cue.layers[0], key, true);
    const before = structuredClone(cue);
    const reason = sectionPixelEligibility(cue, surfaces);
    expect(reason, key).toBeTruthy();
    expect(scoreSectionPixels(show, 0, 'chrome', drop, undefined, surfaces)).toEqual({ added: 0, reason });
    expect(cue).toEqual(before);
  }
});

it('respects the physical destination of a transferred feed and masks independent of target', () => {
  const show = createShow('strip120'),
    fixture = show.fixtures[0],
    cue = show.cues[0];
  fixture.pixelFeed = 'matrix-rim';
  const layer = cue.layers[0],
    surfaces = sectionPixelSurfaces(show);
  layer.keepColor = true;
  layer.target = fixture.group;
  expect(sectionPixelEligibility(cue, surfaces)).toBeTruthy();
  layer.target = 'floor';
  layer.mask = [fixture.id];
  expect(sectionPixelEligibility(cue, surfaces)).toBeTruthy();
  layer.mask = ['different-fixture'];
  expect(sectionPixelEligibility(cue, surfaces)).toBeUndefined();
  expect(scoreSectionPixels(show, 0, 'chrome', drop, undefined, surfaces).added).toBe(1);
  expect(cue.pixels?.target).toBe('matrix');
});

it('keeps the rail as lead on strip-only rigs and skips disabled, layers-only or incompatible routes', () => {
  const show = createShow('strip120'),
    fixture = show.fixtures[0],
    cue = show.cues[0];
  fixture.group = 'rim';
  show.fixtures.push({ ...fixture, id: 'floor', group: 'floor' });
  expect(scoreSectionPixels(show, 0, 'chrome', drop, undefined, sectionPixelSurfaces(show)).added).toBe(2);
  expect(pixelOn(cue, 'strip-floor')!.level).toBeLessThan(pixelOn(cue, 'strip-rim')!.level);
  show.fixtures[1].enabled = false;
  fixture.pixelFeed = 'layers';
  expect(sectionPixelEligibility(show.cues[1], sectionPixelSurfaces(show))).toBeTruthy();
  delete fixture.pixelFeed;
  fixture.profile = 'dimmer';
  fixture.ledCount = 1;
  expect(sectionPixelEligibility(show.cues[1], sectionPixelSurfaces(show))).toBeTruthy();
});

it('validates all track values before writing any part of the cue', () => {
  const show = createShow('strip120'),
    before = structuredClone(show.cues[0]);
  expect(() =>
    scoreSectionPixels(show, 0, 'prism', { ...drop, energy: NaN }, undefined, sectionPixelSurfaces(show)),
  ).toThrow(/Pixel level/);
  expect(show.cues[0]).toEqual(before);
});

it('addresses compatible banks explicitly when a shared canvas would also hit a dimmer', () => {
  const show = createShow('strip120'),
    fixture = show.fixtures[0];
  show.fixtures.push({ ...fixture, id: 'dimmer', group: 'floor', profile: 'dimmer', ledCount: 1 });
  expect(scoreSectionPixels(show, 0, 'prism', drop, undefined, pixelSurfaces(show)).added).toBe(1);
  expect(show.cues[0].pixels?.target).toBe('strip-center');
  fixture.pixelFeed = 'matrix-center';
  show.fixtures[1].pixelFeed = 'matrix-rim';
  show.fixtures.push({ ...fixture, id: 'wings', pixelFeed: 'matrix-wings' });
  const surfaces = sectionPixelSurfaces(show);
  expect(scoreSectionPixels(show, 1, 'prism', drop, undefined, surfaces).added).toBe(2);
  expect(pixelLooks(show.cues[1]).map((p) => p.target)).toEqual(['matrix-wings', 'matrix-center']);
  show.fixtures[1].pixelFeed = 'matrix-center';
  expect(sectionPixelSurfaces(show)['matrix-center']).toBe(0);
});
