import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from '../history';
import { exportCsv, importCsv, exportMvr, importMvr } from '../exchange';
import { createShow, templates, migrateClassic } from '../presets';
import { cueAt, mergeRig, fitToTrack, summarize, validateShow, fixtureNumbers, resolveMask } from '../model';
import { StudioAudio } from '../audio';
import { ShowEngine } from '../engine';
import type { AppSettings } from '../../types';
import { AudioReactiveDriver, EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Editing and reopening shows', () => {
  it.each(Object.keys(templates))('can save, load and validate %s', (id) => {
    const show = createShow(id);
    expect(validateShow(JSON.parse(JSON.stringify(show)))).toEqual(show);
  });
  it('rejects bad cue times or coerced effect names and recovers the last good show', () => {
    const history = new History(createShow());
    const saved = JSON.stringify(history.show);
    history.show.cues[1].time = 0;
    expect(() => history.commit()).toThrow();
    history.show.cues.at(-1)!.time = history.show.duration;
    expect(() => history.commit()).toThrow();
    Object.assign(history.show.cues[0].layers[0], { effect: ['solid'] });
    expect(() => history.commit()).toThrow();
    expect(JSON.stringify(history.show)).toBe(saved);
  });
  it('retains precisely the surviving focus IDs across external edits', () => {
    const show = createShow();
    const [a, b] = show.fixtures;
    const aim = { pan: 44, tilt: -14 };
    show.cues[2].focus = { [a.id]: aim, [b.id]: aim };
    const csv = exportCsv([a]);
    const mvr = exportMvr([a], show.venue);
    for (const list of [importCsv(csv), importMvr(mvr, show.venue).fixtures]) {
      const edited = mergeRig(show, list);
      expect(edited.cues[2].focus).toEqual({ [a.id]: aim });
      expect(edited.scenic).toBe(true);
    }
    expect(show.cues[2].focus[b.id]).toEqual(aim);
    expect(mergeRig(show, []).scenic).toBe(false);
  });
  it('counts the entire connected load even if a fixture is currently muted', () => {
    const [a, b] = createShow('four').fixtures;
    a.enabled = false;
    const data = summarize([a, b]);
    expect(data.watts).toBe(a.watts + b.watts);
    expect(data.cable).toBe(a.cable + b.cable);
  });
  it('keeps undo and redo available on quota failure and drops a stale redo branch', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw Error('quota');
      },
    });
    const h = new History(createShow());
    h.show.master = 0.5;
    h.commit();
    expect(h.saved).toBe(false);
    h.move(false);
    expect(h.show.master).toBe(0.85);
    h.move(true);
    expect(h.show.master).toBe(0.5);
    h.move(false);
    h.show.name = 'Edited';
    h.commit();
    expect(h.redoable).toBe(false);
  });
  it('fits cues to local files and runs live input on the saved show length', async () => {
    const s = createShow();
    fitToTrack(s, 300);
    expect(cueAt(s.cues, 112.499)).toBe(2);
    expect(cueAt(s.cues, 112.5)).toBe(3);
    vi.spyOn(AudioReactiveDriver.prototype, 'start').mockResolvedValue(true);
    let ms = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => ms);
    const a = new StudioAudio();
    await a.select('mic');
    a.setLiveDuration(s.duration);
    ms = 181000;
    expect(a.time).toBe(181);
    ms = 312000;
    expect(a.time).toBe(12);
    a.pause();
    await a.play();
    expect(a.duration).toBe(300);
    a.dispose();
  });
});

describe('Fixture selections', () => {
  it('resolves ranges once and follows fixture IDs after reorder or removal', () => {
    const s = createShow('four');
    const [a, b, c, d] = s.fixtures;
    const mask = resolveMask('1,3-4, 4', s.fixtures);
    expect(mask).toEqual([a.id, c.id, d.id]);
    expect(fixtureNumbers(mask, [b, c, a, d])).toBe('2-4');
    const layer = s.cues[0].layers[0];
    layer.mask = mask;
    layer.signal = 'off';
    layer.effect = 'solid';
    s.cues[0].layers = [layer];
    const engine = new ShowEngine();
    engine.prepare(s.fixtures);
    const frame = engine.render({
      show: s,
      cue: s.cues[0],
      mix: 1,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      time: 0,
    });
    expect(frame.rgb.get(b.id)?.some(Boolean)).toBe(false);
    expect(frame.rgb.get(c.id)?.some(Boolean)).toBe(true);
    const after = mergeRig(s, [b]);
    expect(validateShow(after).cues[0].layers[0].mask).toEqual([]);
  });
  it('rejects reversed ranges and out-of-bounds numbers', () => {
    const fs = createShow('four').fixtures;
    for (const bad of ['1-5', '3-2', 'x', '-1', '0', '1,']) expect(() => resolveMask(bad, fs)).toThrow();
  });
});

it('migrates a Classic console look without copying output addresses, credentials, or shared color references', () => {
  const classic: Partial<AppSettings> = {
    brightness: 0.9,
    wledHost: '192.168.1.99',
    stageLayout: {
      presetName: 'Desk',
      useSpatialMapping: true,
      stageSource: 'auto',
      activeHolidayId: '',
      fixtures: createShow('four').fixtures,
    },
    aiDirector: {
      provider: 'offline',
      cloudflareUrl: '',
      cloudflareModel: '',
      apiKey: 'test-token',
      customBaseUrl: '',
      customModel: '',
      ollamaUrl: '',
      ollamaModel: '',
      styleDirective: '',
      compactness: 'balanced',
      customPromptTemplate: '',
      autoDetectSpotify: false,
    },
    concertRig: {
      genre: 'edm_redrocks',
      palette: 'red_rocks',
      customPalette: ['#ee7755', '#c40404', '#ffff00'],
      wash: 'canyon_wash',
      phaser: 'squeeze_fanout',
      accent: 'none',
      texture: 'none',
      symmetry: 'linear',
      transition: 'smooth_fade',
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: false,
      negativeSpaceScaling: false,
      pitchSynesthesia: false,
    },
  };
  const show = migrateClassic(classic);
  expect(show.fixtures).toHaveLength(4);
  expect(JSON.stringify(show)).not.toContain('test-token');
  expect(JSON.stringify(show)).not.toContain(classic.wledHost!);
  show.cues[0].layers[0].colors[0] = '#ffffff';
  expect(show.cues[1].layers[0].colors[0]).toBe('#ee7755');
});
