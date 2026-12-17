import { expect, it } from 'vitest';
import { agentDraft } from '../agentDraft';
import { artistReason, neutralArc } from '../arcLook';
import {
  applyDesignCommand,
  applyDesigns,
  designSteps,
  parseDesign,
  readDesignStep,
  type Design,
} from '../designCommands';
import { validateShow } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { pixelDefaults, pixelOn } from '../pixelLook';
import { maxCommand, planSteps } from '../planSteps';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';
import { trackingAt } from '../tracking';

const combined = 'matrix replace pattern orbit backing jade pixels 61 optic fan';
const request: Design = {
  surface: 'matrix',
  replace: true,
  pattern: 'orbit',
  backing: 'jade',
  pixelLevel: 61,
  optic: 'fan',
};
const strip = () => createShow('strip120');

it('decodes numbered cues into zero-based designs including a mixed-surface passage', () => {
  expect(parseDesign(combined)).toEqual(request);
  expect(parseDesign('optic texture')).toEqual({ optic: 'texture' });
  expect(parseDesign('strip backing follow')).toMatchObject({ surface: 'strip', backing: 'follow' });
  const mixed = readDesignStep('cue 7-8 design artist ' + combined + ' | strip pattern silk optic clear');
  expect(mixed?.artist).toBe(true);
  expect([...mixed!.requests.keys()]).toEqual([6, 7]);
  expect(mixed!.requests.get(6)).toEqual(request);
  expect(mixed!.requests.get(7)).toMatchObject({ surface: 'strip', pattern: 'silk', optic: 'clear' });
  const held = readDesignStep('cue 510-512 design optic halo');
  expect(held?.artist).toBe(false);
  expect([...held!.requests.keys()]).toEqual([509, 510, 511]);
  for (const req of held!.requests.values()) expect(req.optic).toBe('halo');
});

it('round trips sparse and repeated requests without writing the gaps or exceeding the plan limits', () => {
  const requests = new Map<number, Design>();
  for (let i = 0; i < 32; i++) {
    if (i === 6 || i === 19) continue;
    requests.set(i, i < 4 || i % 2 ? request : { ...request, pattern: 'chevrons', pixelLevel: i + 1 });
  }
  for (const artist of [true, false]) {
    const lines = designSteps(requests, artist);
    expect(planSteps(lines.join('\n'))).toEqual(lines);
    const decoded = new Map<number, Design>();
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(maxCommand);
      const result = readDesignStep(line)!;
      expect(result.artist).toBe(artist);
      for (const [i, next] of result.requests) {
        const previous = decoded.get(i) ?? {};
        for (const key of Object.keys(next)) expect(previous).not.toHaveProperty(key);
        decoded.set(i, { ...previous, ...next });
      }
    }
    expect(decoded).toEqual(requests);
  }
  expect(readDesignStep(designSteps(new Map([[0, request]]))[0])?.artist).toBe(true);
});

it('rejects malformed syntax, unsupported routes, duplicate attributes and unsafe cue ranges', () => {
  for (const suffix of [
    '',
    'artist',
    'matrix',
    'matrix replace',
    'matrix optic halo',
    'strip-rim pattern orbit',
    'replace pattern silk',
    'backing jade',
    'pattern ripple',
    'pixels 60',
    'optic inherit',
    'matrix pixels 0',
    'strip pixels 101',
    'strip pixels 5.5',
    'strip pixels NaN',
    'strip pixels -3',
    'matrix backing purple',
    'strip pattern toString',
    'strip pattern silk pattern blades',
    'optic fan optic texture',
    'matrix backing follow backing jade',
    'strip pixels 50 pixels 80',
    'matrix pattern silk strip',
    'matrix replace replace pattern silk',
    'matrix pattern silk | optic fan',
    'matrix pattern silk optic',
    'matrix pattern\nsilk',
    'matrix\tpattern silk',
    'matrix pattern silk unknown',
    'optic fan\ncue 1 design optic fan',
  ])
    expect(() => parseDesign(suffix), suffix).toThrow();
  for (const line of [
    'cue 1 pixels matrix silk',
    'cue 1 design',
    'cue 1 design artist',
    'cue 0 design optic fan',
    'cue 3-2 design optic fan',
    'cue 513 design optic fan',
    'cue 1-999999999 design optic fan',
    'cue 1 design optic fan | optic halo',
    'cue 1-3 design optic fan | optic halo',
    'cue 1 design | optic fan',
    'cue 1 design artist artist optic fan',
    'cue 1 design optic unknown',
    'cue 1 design optic texture\ncue 2 design optic halo',
  ])
    expect(readDesignStep(line), line).toBeUndefined();
});

it('rejects ambiguous selections and values outside the project cue limit', () => {
  for (const i of [-1, 512, 1.5, NaN, Infinity]) expect(() => designSteps(new Map([[i, request]]))).toThrow();
  const show = strip();
  const before = structuredClone(show);
  for (const ids of [[], [-1], [0, 0], [1.5]])
    expect(() => applyDesignCommand(show, ids, 'strip pattern orbit')).toThrow();
  expect(show).toEqual(before);
});

it('applies per-cue pixel settings and keeps unrequested fields independent', () => {
  const show = strip();
  show.cues[0].arc = { ...neutralArc(), palette: 'ember' };
  show.cues[0].pixels = { ...pixelDefaults, target: 'strip', speed: -92, response: 7, level: 38 };
  applyDesignCommand(show, [0, 1], 'strip replace backing contrast | strip pattern orbit pixels 100');
  expect(show.cues[0].pixels).toEqual({
    ...pixelDefaults,
    target: 'strip',
    speed: -92,
    response: 7,
    level: 38,
    palette: 'lagoon',
  });
  expect(show.cues[1].pixels).toEqual({ ...pixelDefaults, target: 'strip', pattern: 'orbit', level: 100 });
  expect(show.cues[0].arc?.reason).toBeUndefined();
  expect(show.cues[1].arc?.reason).toBeUndefined();
  validateShow(show);
});

it('rejects unavailable and protected output without partially changing the first cue', () => {
  for (const reason of [
    'locked',
    'blackout',
    'dark pixels',
    'pinned',
    'no optic',
    'no matrix',
    'count',
    'range',
  ]) {
    const show = strip();
    const cue = show.cues[1];
    let text = 'artist strip replace pattern orbit';
    const ids = [0, 1];
    if (reason === 'locked') cue.arc = { ...neutralArc(), locked: true };
    if (reason === 'blackout') cue.arc = { ...neutralArc(), level: 0 };
    if (reason === 'dark pixels') cue.pixels = { ...pixelDefaults, target: 'strip', level: 0 };
    if (reason === 'pinned') cue.program = { pinned: ['pixelTracks'] };
    if (reason === 'no optic') text += ' | strip pixels 77 optic fan';
    if (reason === 'no matrix') text += ' | matrix pattern orbit';
    if (reason === 'count') text += ' | strip pixels 77 | strip pixels 51';
    if (reason === 'range') ids[1] = show.cues.length;
    const before = structuredClone(show);
    expect(() => applyDesignCommand(show, ids, text), reason).toThrow();
    expect(show, reason).toEqual(before);
  }
});

it('stamps only the selected Nightfall cue, drives real prism slots and restores the next look', () => {
  const show = nightfallShowcase();
  const before = structuredClone(show.cues);
  const look = trackingAt(show.cues, show.cues[7]);
  applyDesignCommand(show, [6], 'artist ' + combined);
  const cue = show.cues[6];
  expect(cue.arc?.reason).toBe(artistReason);
  expect(pixelOn(cue, 'matrix')).toMatchObject({ pattern: 'orbit', palette: 'jade', level: 61 });
  expect(pixelOn(cue, 'strip-ambient')).toEqual(pixelOn(before[6], 'strip-ambient'));
  const changes = Object.values(cue.tracking ?? {}).filter((r) => r.prism2?.owner === 'assistant');
  expect(changes.length).toBeGreaterThan(0);
  for (const move of changes) expect(move.prism2?.value).toMatch(/:1@/);
  expect(trackingAt(show.cues, show.cues[7])).toEqual(look);
  expect(show.cues[7].arc).toEqual(before[7].arc);
  expect(show.cues.slice(0, 6)).toEqual(before.slice(0, 6));
  expect(show.cues.slice(8)).toEqual(before.slice(8));
  validateShow(show);
});

it('replays a long design through the Studio planner without introducing false reservations between cues', () => {
  const original = strip();
  const profile = touringModes().find((m) => m.catalog === 'rivale-42')!;
  const head = applyPersonality(fixture('moving_head', 'truss'), profile, true);
  original.fixtures = autoPatch([...original.fixtures, head]);
  validateShow(original);
  const requests = new Map<number, Design>();
  for (let i = 0; i < 6; i++)
    requests.set(i, {
      surface: 'strip',
      pattern: i % 2 ? 'chevrons' : 'silk',
      pixelLevel: 51 + i,
      backing: 'ultraviolet',
      optic: i % 2 ? 'texture' : 'fan',
    });
  const lines = designSteps(requests);
  expect(lines.length).toBeGreaterThan(1);
  const next = agentDraft(original, { lines }, 'local').plan.show;
  for (const [i, request] of requests) {
    const cue = next.cues[i];
    expect(pixelOn(cue, 'strip')).toMatchObject({
      pattern: request.pattern,
      level: request.pixelLevel,
      palette: request.backing,
    });
    expect(cue.arc?.reason).toBe(artistReason);
    const hold = trackingAt(next.cues, cue)?.get(head.id);
    expect(hold?.[i % 2 ? 'indexedGobo' : 'prism2']).toMatch(/^rivale-42:/);
  }
  expect(trackingAt(next.cues, next.cues[6])?.get(head.id)).toBeUndefined();
  expect(next.cues[6].arc).toEqual(original.cues[6].arc);
  expect(original.cues.every((c) => !c.pixels && !c.tracking)).toBe(true);
  validateShow(next);
});

it('keeps the same wheel values when stamping bare cues and packing a long passage in reverse', () => {
  const original = strip();
  const head = applyPersonality(
    fixture('moving_head', 'truss'),
    touringModes().find((m) => m.catalog === 'rivale-42')!,
    true,
  );
  original.fixtures = autoPatch([...original.fixtures, head]);
  const c = original.cues[0];
  original.cues = Array.from({ length: 49 }, (_, i) => ({
    ...structuredClone(c),
    id: 'c' + i,
    arc: undefined,
    time: i * 2,
  }));
  validateShow(original);
  const requests = new Map<number, Design>();
  for (let i = 0; i < 48; i++)
    requests.set(i, { optic: i % 3 === 0 ? 'texture' : i % 3 === 1 ? 'halo' : 'fan' });
  const expected = applyDesigns(original, requests, false).show;
  const lines = designSteps(requests);
  expect(lines.length).toBeGreaterThan(1);
  const next = agentDraft(original, { lines }, 'local').plan.show;
  expect(next.cues.map((c) => c.tracking)).toEqual(expected.cues.map((c) => c.tracking));
  expect(next.cues.slice(0, 48).every((c) => c.arc?.reason === artistReason)).toBe(true);
  expect(next.cues[48].arc).toBeUndefined();
});

it('does not mark an unchanged shared surface as personalized', () => {
  const original = strip();
  original.cues[0].pixels = { ...pixelDefaults, target: 'strip' };
  applyDesignCommand(original, [0], 'artist strip replace pattern silk');
  expect(original.cues[0].arc?.reason).not.toEqual(artistReason);
});

it('refuses to strand a wheel, shift an edited cue or lose the generated restore in a later step', () => {
  const show = nightfallShowcase();
  for (const lines of [
    ['cue 32 design optic fan', 'cue 2 remove'],
    ['cue 7 design optic fan', 'cue 8 remove'],
    ['cue 7 design optic fan', 'cue 8 fixture 1 prism2 1@forward20 only'],
  ])
    expect(() => agentDraft(show, { lines }, 'seed')).toThrow(/moved|restore|wheel|reserved/);
  expect(() => agentDraft(show, { lines: ['cue 2 remove', 'cue 6 design optic fan'] }, 'seed')).not.toThrow();
});
