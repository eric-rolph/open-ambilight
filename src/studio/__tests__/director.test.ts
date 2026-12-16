import { describe, it, vi, afterEach, expect } from 'vitest';
import { StudioAudio } from '../audio';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { Director, localRequest } from '../director';
import { directorHandoff } from '../directorHandoff';
import { createShow, palettes } from '../presets';
import { harmony, hue, library } from '../harmony';
import { ShowEngine } from '../engine';
import { roles, validateShow } from '../model';
import {
  activeRoles,
  builtIn,
  demoMap,
  grade,
  colorRoot,
  hueCount,
  initialDirection,
  musicScore,
  stageMap,
  styles,
  validateConcept,
  type Style,
} from '../score';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('Hosted show creation', () => {
  it('separates workspace changes, destructive replacements and exports from review tools', () => {
    for (const a of ['design', 'cues', 'patch', 'live', 'stackEdit', 'stackEdit:4', 'exchange:native', 'exchange:search:MVR', 'showFiles', 'programSources:cue', 'addFixture'])
      expect(directorHandoff(a)?.kind).toBe('continue');
    for (const a of ['new', 'open', 'importMvr:cad', 'concert:nightfall', 'trackingDemo', 'deskExample', 'stackDemo:strip'])
      expect(directorHandoff(a)?.kind).toBe('replace');
    for (const a of ['loadAudio', 'source:mic', 'source:system'])
      expect(directorHandoff(a)?.kind).toBe('input');
    expect(directorHandoff('save')?.kind).toBe('export');
    for (const a of ['project', 'project:find', 'conduct', 'close', 'stackDemo', 'source', 'aiTake',
      'assist', 'refine', 'arc', 'aiWrite', 'black', 'disconnect', 'play', 'constructor'])
      expect(directorHandoff(a)).toBeUndefined();
  });
  it('protects a variation, control change or marked hit while keeping demo auditions frictionless', async () => {
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    const audio = new StudioAudio();
    const fresh = () => new Director(audio, createShow('four'), () => {});
    const d = fresh();
    d.seek(1);
    d.toggleHold();
    expect(d.hasDraft).toBe(false);
    // The bundled demo obtains a File when decoding finishes, too.
    vi.spyOn(audio, 'pickedFile', 'get').mockReturnValue({ name: 'demo.mp3' } as File);
    const bundled = vi.spyOn(audio, 'recordingHash', 'get').mockReturnValue('built-in');
    expect(d.hasDraft).toBe(false);
    bundled.mockReturnValue(undefined);
    expect(d.hasDraft).toBe(true);
    vi.restoreAllMocks();
    const contrast = d.direction.contrast;
    d.direction.contrast = 0.23;
    d.rebuild();
    expect(d.hasDraft).toBe(true);
    d.direction.contrast = contrast;
    d.rebuild();
    expect(d.hasDraft).toBe(false);
    await d.design(true);
    expect(d.hasDraft).toBe(true);
    d.dispose();
    const marked = fresh();
    marked.trigger('drop', false);
    expect(marked.hasDraft).toBe(true);
    marked.dispose();
    audio.dispose();
  });
  it('keeps the outgoing score unavailable until input selection finishes', () => {
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    const audio = new StudioAudio();
    const d = new Director(audio, createShow('four'), () => {});
    expect(d.ready).toBe(true);
    audio.loading = true;
    expect(d.pending).toBe(true);
    expect(d.ready).toBe(false);
    // A failed selection restores the original input.
    audio.loading = false;
    expect(d.pending).toBe(false);
    expect(d.ready).toBe(true);
    d.dispose();
    audio.dispose();
  });
  it('recomposes the same cue times from measured sound and changes the movement on a new variation', () => {
    const show = createShow('four');
    const available = activeRoles(show.fixtures);
    const map = demoMap(120, 128);
    const acoustic = { low: 0.14, air: 0.44, attacks: 0.1, pitch: 5, tone: 0.88 };
    const bass = { low: 0.85, air: 0.12, attacks: 0.87, pitch: 8, tone: 0.2 };
    const compose = (profile: typeof acoustic, variation = 0) =>
      musicScore('prism', variation, 128, map.moments, available, profile);
    const a = compose(acoustic),
      b = compose(bass),
      c = compose(bass, 1);
    expect(a).toEqual(compose(acoustic));
    expect(a.looks[1].effect).not.toBe(b.looks[1].effect);
    expect(a.looks[1].speed).toBeLessThan(b.looks[1].speed);
    expect(a.looks[0].colors).not.toEqual(b.looks[0].colors);
    expect(c.looks[1].effect).not.toBe(b.looks[1].effect);
    for (const concept of [a, b, c]) {
      const cues = stageMap(map, concept, initialDirection, available);
      expect(cues.map((c) => c.time)).toEqual(map.moments.map((m) => m.time));
      expect(validateShow({ ...show, cues })).toBeTruthy();
      for (const look of concept.looks) expect(available).toContain(look.lead);
    }
  });
  it('creates editable live cues from PC audio without requiring a local model or sending requests', async () => {
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const audio = new StudioAudio();
    audio.source = 'system';
    const show = createShow('four');
    const d = new Director(audio, show, () => {}, {
      automatic: true,
      direction: { ...initialDirection, quality: 'deep' },
      variation: 0,
      brief: 'private',
    });
    expect(d.direction.quality).toBe('offline');
    expect(d.ready).toBe(false);
    expect(d.hasDraft).toBe(false);
    for (let i = 0; i < 22 * 50; i++) {
      const t = i / 50,
        bass = 0.19 + 0.75 * Math.exp(-6 * (t % 0.5));
      d.update(
        {
          ...EMPTY_AUDIO_ANALYSIS,
          active: true,
          overall: 0.4,
          bass,
          treble: 0.32,
          bands5: [bass, bass, 0.32, 0.32, 0.32],
        },
        1000 + t * 1000,
        0,
      );
    }
    expect(d.bpm).toBe(120);
    expect(d.ready).toBe(true);
    expect(d.hasDraft).toBe(true);
    const snap = d.snapshot;
    expect(snap.cues.length).toBeGreaterThan(2);
    expect(validateShow({ ...show, ...snap })).toBeTruthy();
    await d.design(true);
    expect(d.snapshot.cues.map((c) => c.time)).toEqual(snap.cues.map((c) => c.time));
    expect(d.snapshot.cues[0].layers[0].colors).not.toEqual(snap.cues[0].layers[0].colors);
    expect(d.concept.model).toBe('');
    expect(fetch).not.toHaveBeenCalled();
    d.dispose();
  });
  it('makes an editable volume-based show when detailed scanning is unavailable', async () => {
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    vi.stubGlobal('Worker', undefined);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const audio = new StudioAudio();
    audio.source = 'file';
    audio.peaks = new Float32Array(1024).fill(0.15, 0, 320).fill(0.99, 320, 760).fill(0.22, 760);
    vi.spyOn(audio, 'fileBuffer', 'get').mockReturnValue({
      duration: 60,
      sampleRate: 48000,
      numberOfChannels: 2,
      length: 60 * 48000,
    } as AudioBuffer);
    const show = createShow();
    const d = new Director(audio, show, () => {});
    await vi.waitFor(() => expect(d.ready).toBe(true));
    expect(d.scanIssue).toMatch(/waveform/);
    expect(d.snapshot.cues.length).toBeGreaterThan(2);
    expect(validateShow({ ...show, ...d.snapshot })).toBeTruthy();
    await d.design(true);
    expect(fetch).not.toHaveBeenCalled();
    d.dispose();
  });
  it('continues to offer local model design from the Windows launcher', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    const fetch = vi.fn(async () => Response.json({ ...builtIn('velvet'), model: 'mock-model' }));
    vi.stubGlobal('fetch', fetch);
    const audio = new StudioAudio();
    const d = new Director(audio, createShow(), () => {});
    await d.design();
    expect(fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:5193/api/direct',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(d.concept.model).toBe('mock-model');
    expect(d.hasDraft).toBe(true);
    d.dispose();
  });
});
describe('Show score', () => {
  it('separates the major sections of a near-monochrome concept without changing the underlying model', () => {
    const act = builtIn('prism');
    for (const [i, look] of act.looks.entries())
      look.colors = ['#111111', i % 2 ? '#fc1015' : '#900600', '#ffffff'];
    const copy = structuredClone(act);
    expect(hueCount(act.looks)).toBe(1);
    const dir = { ...initialDirection, rule: 'arc' } as const;
    const graded = act.looks.map((l) => grade(l, dir, colorRoot(act.looks)));
    expect(hueCount(graded)).toBeGreaterThanOrEqual(5);
    expect(graded.every((l) => l.colors[0] === '#111111' && l.colors[2] === '#ffffff')).toBe(true);
    expect(Math.abs(hue(graded[4].colors[1]) - hue(graded[0].colors[1]))).toBeCloseTo(180, 0);
    expect(graded[7].colors[1].slice(1, 3)).toBe('fc');
    expect(stageMap(demoMap(120, 128), act, dir, [...roles]).some((c) => c.name === 'Inversion')).toBe(true);
    expect(act).toEqual(copy);
  });
  it('makes distinct harmonies with valid colors, including hues across the seam', () => {
    expect(library.length).toEqual(96);
    expect(new Set(library.map((v) => v.colors.join())).size).toEqual(96);
    expect(harmony(-30, 'triad')).toEqual(harmony(330, 'triad'));
    expect(hue('#00ffff')).toBe(180);
    expect(palettes.length).toBeGreaterThan(110);
    for (const set of library) for (const color of set.colors) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('can regrade a whole show and suppress or require full spectrum peaks without changing the original', () => {
    const act = builtIn('candy');
    const copy = structuredClone(act);
    expect(grade(act.looks[2], { ...initialDirection, rule: 'split' }).colors).not.toEqual(
      act.looks[2].colors,
    );
    for (const rainbow of ['peaks', 'finale', 'none'] as const) {
      const cues = stageMap(demoMap(120, 128), act, { ...initialDirection, rule: 'triad', rainbow }, [
        ...roles,
      ]);
      expect(cues.filter((c) => c.layers.some((l) => l.effect === 'rainbow')).map((c) => c.time)).toEqual(
        rainbow === 'peaks' ? [45, 105] : rainbow === 'finale' ? [105] : [],
      );
    }
    expect(act).toEqual(copy);
  });
  it('renders musical contrast on a four-strip rig and hands repeated grooves to different groups', () => {
    const show = createShow('four');
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    for (const style of Object.keys(styles) as Style[]) {
      const available = activeRoles(show.fixtures);
      const cues = stageMap(demoMap(120, 128), builtIn(style), { ...initialDirection, style }, available);
      expect(validateShow({ ...show, cues })).toBeTruthy();
      const light = (i: number) => {
        const cue = cues[i];
        const audio = {
          ...EMPTY_AUDIO_ANALYSIS,
          active: true,
          overall: 0.84,
          bass: 0.81,
          kickOnset: 1,
          mid: 0.52,
        };
        const frame = engine.render({ show, cue, mix: 1, time: cue.time + 0.1, audio, blackout: false });
        return [...frame.rgb.values()].reduce((sum, lights) => sum + lights.reduce((t, x) => t + x, 0), 0);
      };
      expect(light(5)).toBeGreaterThan(5 * light(4));
      expect(light(10)).toBeGreaterThan(5 * light(9));
      const leads = cues.map((c) => c.layers.find((l) => l.name.startsWith('Lead'))?.target);
      expect(leads[1]).not.toBe(leads[2]);
    }
  });
  it('rejects missing scenes and CSS or unsupported effects from an invalid score', () => {
    const score = { ...builtIn('ice'), model: 'mock' };
    const look = score.looks[0];
    expect(validateConcept(score).looks).toHaveLength(8);
    expect(() => validateConcept({ ...score, looks: score.looks.slice(1) })).toThrow();
    for (const diff of [
      { effect: 'toString' },
      { lead: '__proto__' },
      { colors: ['#000000', 'url(test)', '#fff000'] },
      { level: NaN },
    ]) {
      expect(() =>
        validateConcept({ ...score, looks: [{ ...look, ...diff }, ...score.looks.slice(1)] }),
      ).toThrow();
    }
  });
});
describe('Director transport', () => {
  it('marks a manual cut, follows the timeline after a hold, and saves editable cues without modifying the show', () => {
    const show = createShow();
    const audio = new StudioAudio();
    const before = structuredClone(show);
    const d = new Director(audio, show, () => {});
    d.direction.quality = 'offline';
    d.styleChanged();
    const frame = (t: number) => d.update(EMPTY_AUDIO_ANALYSIS, t * 1000, t);
    expect(frame(44).buildTension).toBeGreaterThan(0.8);
    expect(frame(45).dropImpact).toBe(1);
    expect(d.mix).toEqual(1);
    d.trigger('outro');
    frame(66);
    expect(d.active.scene).toBe('outro');
    d.toggleHold();
    expect(d.active.scene).toBe('groove');
    frame(77);
    d.trigger('drop', false);
    frame(120);
    d.trigger('drop', false);
    const saved = validateShow({ ...show, ...d.snapshot });
    expect(saved.cues.find((c) => c.time === 77)?.notes).toContain('operator');
    expect(show).toEqual(before);
    d.dispose();
  });
  it('preserves performed cues across transient Spotify timeline loss and restores marked hits on repeat', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    let position = 62,
      online = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          online
            ? { track: 'Signal - Return', duration: 215, timeline: true, position, playing: true }
            : { track: '', timeline: false },
        ),
      ),
    );
    const audio = new StudioAudio();
    audio.source = 'spotify';
    const d = new Director(audio, createShow(), () => {});
    d.direction.quality = 'offline';
    d.styleChanged();
    const poll = async (t: number) => {
      d.update(EMPTY_AUDIO_ANALYSIS, performance.now() + t * 1000, 0);
      await new Promise((resolve) => setTimeout(resolve, 1));
    };
    await poll(2);
    expect(d.synced).toBe(true);
    d.trigger('drop', false);
    online = false;
    await poll(4);
    expect(d.synced).toBe(false);
    position = 62.52;
    online = true;
    await poll(6);
    expect(d.synced).toBe(true);
    expect(d.snapshot.cues.find((c) => c.time === 62)?.notes).toContain('operator');
    position = 0;
    await poll(8);
    expect(d.replayCount).toBe(1);
    position = 61.75;
    await poll(10);
    await poll(10.25);
    expect(d.active.scene).toBe('drop');
    expect(d.active.reason).toContain('Reprise');
    d.dispose();
  });
  it('does not submit a song plan during silence', () => {
    const audio = new StudioAudio();
    audio.source = 'mic';
    const d = new Director(audio, createShow(), () => {});
    const design = vi.spyOn(d, 'design').mockResolvedValue();
    d.update(EMPTY_AUDIO_ANALYSIS, performance.now() + 4000, 0);
    expect(design).not.toHaveBeenCalled();
    d.dispose();
  });
  it('lets the latest plan wait for a busy GPU, and cancels pending retries on disposal', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    vi.useFakeTimers();
    const fetch = vi
      .fn(async () => Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ title: 'Test' }));
    vi.stubGlobal('fetch', fetch);
    const abort = new AbortController();
    const pending = localRequest('direct', {}, abort.signal);
    await vi.advanceTimersByTimeAsync(410);
    await expect(pending).resolves.toEqual({ title: 'Test' });
    const next = localRequest('direct', {}, abort.signal);
    await vi.advanceTimersByTimeAsync(50);
    abort.abort();
    await expect(next).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe('Musical head programming', () => {
  it('contracts the build and releases the stage with inspectable travel, zoom and pattern cues', () => {
    const map = demoMap(120, 128);
    const concept = builtIn('prism', 0);
    const show = createShow('amphitheatre');
    const paint = (motion: number) =>
      stageMap(map, concept, { ...initialDirection, motion }, activeRoles(show.fixtures));
    const cues = paint(1);
    const layer = (index: number) => cues[index].layers[0];
    expect(layer(3).zoom).toBeLessThan(layer(5).zoom!);
    expect(layer(4).travel).toBe(0);
    expect(layer(5).travel).toBeGreaterThan(layer(3).travel!);
    expect(layer(10).gobo).toBe('prism');
    expect(paint(0.2)[5].layers[0].travel).toBeLessThan(layer(5).travel!);
    expect(validateShow({ ...show, cues })).toBeTruthy();
  });
});
