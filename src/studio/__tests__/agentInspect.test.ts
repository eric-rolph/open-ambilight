import { describe, expect, it } from 'vitest';
import { agentCue, agentFixtures, agentOverview } from '../agentInspect';
import { validateShow } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { applyPersonality } from '../personalities';
import { templateSources } from '../programFields';

describe('Local production inspection', () => {
  const night = nightfallShowcase();
  templateSources(night);

  it('reports the complete Nightfall timeline and capabilities of the installed rig', () => {
    const overview = agentOverview(night);
    expect(overview).toMatchObject({
      duration: 182.72, cueCount: 32, omittedCues: 0,
      rig: { fixtures: 400, enabled: 400, pixels: 9600, profiles: { catalog: 240, custom: 160, generic: 0 },
        capabilities: { pan: 192, tilt: 240, pixels: 208 } },
      patch: { valid: true, universes: 101, channels: 40440, requiresReview: true },
    });
    expect(overview.timeline).toHaveLength(32);
    expect(overview.timeline[6]).toMatchObject({ cue: 7, name: 'Open water', music: { sceneAtStart: 'drop' } });
    expect(overview.timeline.at(-1)).toMatchObject({ cue: 32, name: 'Last pluck' });
    expect(JSON.stringify(overview).length).toBeLessThan(12000);
  });

  it('returns compiled channel evidence and advances pages without duplicates', () => {
    const page = agentFixtures(night, 1, 25);
    expect(page).toMatchObject({ start: 1, nextStart: 26, total: 400 });
    expect(page.fixtures).toHaveLength(25);
    expect(page.fixtures[0]).toMatchObject({
      fixture: 1, id: night.fixtures[0].id, color: 'CMY', nativeBlades: true,
      profile: { source: 'catalog', catalog: 'rivale-65', manufacturer: 'Ayrton',
        slots: { mapped: 47, held: 3, fixed: 1, off: 14, unassigned: 0 } },
      patch: { universe: 1, channel: 1, endChannel: 65, channels: 65 },
    });
    expect(page.fixtures[0].profile.mappedRoles).toContain('opticMotion');
    expect(page.fixtures[0].controls).toContain('zoom');
    expect(page.fixtures[0].wheels).toContainEqual(expect.objectContaining({ wheel: 'prism1', rotation: true }));
    expect(JSON.stringify(page).length).toBeLessThan(32000);
    const last = agentFixtures(night, 400, 25);
    expect(last.nextStart).toBeNull();
    expect(last.fixtures).toHaveLength(1);
    expect(last.fixtures[0]).toMatchObject({ fixture: 400, profile: { source: 'custom' }, cells: 8 });
  });

  it('distinguishes beat keys, focus marks, stem peaks and preview-only movement', () => {
    const release = agentCue(night, 7, 2);
    expect(release).toMatchObject({
      cue: 7, callNumber: 7, id: night.cues[6].id, time: night.cues[6].time, end: night.cues[7].time,
      music: { sceneAtStart: 'drop', stemPeaks: { kick: expect.any(Number), bass: expect.any(Number) } },
      selectedLayer: { layer: 2, maskSize: 16, program: { origin: 'template' },
        choreography: { beats: 16, loop: true } },
    });
    expect(release.layers[1]).toMatchObject({ layer: 2, enabledTargets: 16, phraseKeys: 25,
      rigLimits: ['House movement · preview only'] });
    expect(release.selectedLayer?.choreography?.keys[2]).toEqual(
      { ...night.cues[6].layers[1].choreography!.keys[2], key: 3 });
    expect(release.pixelTracks[0]).toMatchObject({ target: 'strip-ambient', pattern: 'ripple' });
    expect(release.simulatedEffects.some(f => f.kind === 'laser')).toBe(true);
    const intro = agentCue(night, 1, 2);
    expect(intro.selectedLayer?.focusPath?.keys).toHaveLength(5);
    expect(intro.selectedLayer?.focusPath?.keys[0]).toMatchObject({ key: 1, time: 0 });
    expect(intro.tracking).toMatchObject({ editsHere: 24, operator: 24, protectedOnRegeneration: 24 });
    expect(agentCue(night, 7).selectedLayer).toBeUndefined();
  });

  it('distinguishes a 120-pixel strip from moving heads and checks overlaps beyond a requested page', () => {
    const s = createShow('strip120');
    expect(agentFixtures(s, 1, 1).fixtures[0]).toMatchObject({
      profile: { source: 'generic', mappedRoles: ['red', 'green', 'blue'] },
      cells: 120, feed: 'strip-center', patch: { channels: 360, endChannel: 360 },
    });
    s.cues[0].layers[0].zoom = 8;
    expect(agentCue(s, 1).layers[0].rigLimits).toContain('Zoom unavailable · 1/1');
    s.fixtures.push({ ...s.fixtures[0], enabled: false, id: 'other' });
    expect(agentOverview(s)).toMatchObject({ rig: { fixtures: 2, enabled: 1 }, patch: { valid: false } });
    expect(agentFixtures(s, 1, 1).fixtures[0].patch.errors[0]).toMatch(/overlap/i);
    s.fixtures = [];
    expect(agentFixtures(s, 1, 1)).toEqual({ total: 0, start: 1, nextStart: null, fixtures: [] });
  });

  it('does not inflate a quarter-million-pixel strip into individual output slots', () => {
    const s = createShow('strip120');
    s.fixtures[0].ledCount = 250000;
    const page = agentFixtures(validateShow(s), 1, 1);
    expect(page.fixtures[0]).toMatchObject({
      cells: 250000, patch: { channels: 750000, endUniverse: 1471, endChannel: 300 },
      profile: { slots: { mapped: 750000 } },
    });
    expect(JSON.stringify(page).length).toBeLessThan(1000);
  });

  it('keeps imported GDTF declarations separate from mapped controls and private attachments', () => {
    const s = createShow('strip120');
    s.fixtures[0] = applyPersonality(s.fixtures[0], {
      manufacturer: 'Local', name: 'Bench dimmer', mode: 'Unit', cells: 1, panRange: 1, tiltRange: 1,
      channels: [{ name: 'Intensity', role: 'dimmer' }, { name: 'Zoom', role: 'off' }],
      fidelity: {
        source: 'GDTF', root: 'body', beams: [], geometry: [], attributes: [],
        channels: [{ attribute: 'Zoom', geometry: 'body', instance: 'lens', offsets: [2], functions: [] }],
        wheels: [{ name: 'Wheel', slots: [{ name: 'Pattern', mediaFileName: 'private/video.mp4' }] }],
      },
    });
    const page = agentFixtures(validateShow(s), 1, 1);
    expect(page.fixtures[0]).toMatchObject({
      enabled: false, controls: [],
      profile: { source: 'GDTF', declaredChannels: 1, mappedRoles: ['dimmer'], slots: { off: 1, mapped: 1 } },
    });
    expect(JSON.stringify(page)).not.toContain('private');
  });

  it('reports multipart GO timing separately from the base fade and ordinal', () => {
    const s = createShow('strip120');
    s.cues[0].callNumber = 13.5;
    s.cues[0].transition = { parts: [{
      number: 1, name: 'Long fade', lanes: ['up'], fixtures: [s.fixtures[0].id],
      delay: 2, duration: 5, ease: 'smooth',
    }] };
    const cue = agentCue(validateShow(s), 1);
    expect(cue).toMatchObject({ cue: 1, callNumber: 13.5, transitionSeconds: 7,
      transition: { partCount: 1, parts: [{ delay: 2, duration: 5, fixtures: 1 }] } });
    expect(cue.fade).toBeLessThan(cue.transitionSeconds);
  });

  it('uses the actual preservation policy, including protected human edits carried across cues', () => {
    const s = createShow('strip120');
    const id = s.fixtures[0].id;
    const cue = s.cues[0];
    cue.program = { origin: 'director', fields: { fade: 'operator' } };
    cue.layers[0].program = { origin: 'assistant', fields: { level: 'operator', speed: 'operator' },
      pinned: ['colors'], released: ['speed'] };
    cue.tracking = { [id]: { 'cell:5:level': { value: .4, kind: 'move', owner: 'operator' } } };
    s.cues[2].tracking = { [id]: { 'cell:5:level': { value: null, kind: 'move', owner: 'operator' } } };
    validateShow(s);
    const first = agentCue(s, 1, 1);
    expect(first.program.protected).toContain('fade');
    expect(first.selectedLayer?.program.fields).toMatchObject({ level: 'operator', speed: 'operator' });
    expect(first.layers[0].protected.sort()).toEqual(['colors', 'level']);
    expect(agentCue(s, 2).tracking).toMatchObject({ inherited: 1, editsHere: 0, protectedOnRegeneration: 1 });
    expect(agentCue(s, 2).tracking.examples[0]).toMatchObject({
      fixture: 1, originCue: 1, attribute: 'cell:5:level', value: .4, protectedOnRegeneration: true,
    });
    expect(agentCue(s, 3).tracking).toMatchObject({ inherited: 0, editsHere: 1, protectedOnRegeneration: 0 });
  });

  it('uses interval-matched measurements only and excludes media, untrusted paths and private text', () => {
    const s = createShow('strip120');
    s.name = 'C:\\Private\\secret.show';
    s.lyrics = [{ text: 'secret lyrics' }];
    s.cues[0].name = '../secret.wav';
    s.cues[0].notes = 'secret notes';
    s.cues[0].layers[0].name = 'https://example.test/secret';
    s.fixtures[0].name = 'secret.wav';
    s.cues[0].live = { start: 0, end: 15, energy: 48, bass: 21, air: 34, attacks: 9, tone: 13, rise: 3, peak: 1 };
    validateShow(s);
    const view = agentCue(s, 1, 1);
    expect(view.music).toMatchObject({ source: 'live capture', energy: 48, peak: 1 });
    expect(JSON.stringify([agentOverview(s), view, agentFixtures(s, 1, 1)])).not.toMatch(/secret|Private/);
    view.layers[0].colors[0] = '#123456';
    expect(s.cues[0].layers[0].colors[0]).not.toBe('#123456');
    s.cues[1].time++;
    expect(agentCue(s, 1).music).toBeUndefined();
    expect(agentCue({ ...night, beatSha256: undefined }, 7).music).toBeUndefined();
  });

  it('bounds long timelines and checks one-based selectors', () => {
    const s = createShow('strip120');
    s.duration = 512;
    s.cues = Array.from({ length: 512 }, (_, i) => ({ ...s.cues[0], time: i, id: 'q' + i, name: 'a'.repeat(256) }));
    const o = agentOverview(validateShow(s));
    expect(o.omittedCues).toBe(448);
    expect(o.timeline).toHaveLength(64);
    expect(o.timeline.at(-1)?.cue).toBe(512);
    expect(o.timeline[0].name.length).toBeLessThanOrEqual(64);
    expect(agentCue(s, 512).end).toBe(512);
    for (const invalid of [0, -1, .5, 513, NaN, Infinity]) {
      expect(() => agentCue(s, invalid)).toThrow(RangeError);
      expect(() => agentCue(s, 1, invalid)).toThrow(RangeError);
      expect(() => agentFixtures(s, invalid, 10)).toThrow(RangeError);
      expect(() => agentFixtures(s, 1, invalid)).toThrow(RangeError);
    }
    expect(() => agentFixtures(s, 1, 26)).toThrow(RangeError);
  });
});
