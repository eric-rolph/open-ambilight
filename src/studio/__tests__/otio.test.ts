import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createShow } from '../presets';
import { makeFx } from '../fx';
import { importOtio, exportOtio } from '../otio';
import { importBundle, productionZip, readBundle } from '../bundle';

function sample() {
  const s = createShow('four');
  s.effects = [
    makeFx('snow', 1.75, 120, 120, 6),
    makeFx('fog', 0, 120, 120, 3),
    makeFx('snow', 4.5, 120, 120, 3),
    makeFx('snow', 9.125, 120, 120, 2),
  ];
  s.effects[2].enabled = false;
  return s;
}
const document = () => JSON.parse(exportOtio(sample()));
const decode = (o: unknown) => importOtio(JSON.stringify(o));
const time = (value: number, rate = 24) => ({ OTIO_SCHEMA: 'RationalTime.1', value, rate });
const range = (start: number, duration: number, rate = 24) => ({
  OTIO_SCHEMA: 'TimeRange.1',
  start_time: time(start, rate),
  duration: time(duration, rate),
});
const ns = 'org.openambilight.studio';

describe('OpenTimelineIO visual previews', () => {
  it('keeps optional live trigger metadata on markers without changing FX import or track time', () => {
    const s = sample();
    s.cues[1].trigger = { kind: 'hit', signal: 'snare', value: 40 };
    s.cues[2].trigger = { kind: 'beats', value: 0.125 };
    const root = JSON.parse(exportOtio(s));
    const markers = root.tracks.markers;
    expect(markers[0].metadata[ns]).not.toHaveProperty('trigger');
    for (const i of [1, 2]) {
      expect(markers[i].metadata[ns].trigger).toEqual(s.cues[i].trigger);
      expect(markers[i].marked_range.start_time.value).toBe(s.cues[i].time * 30);
    }
    expect(decode(root).effects).toEqual(s.effects);
    expect(decode(root)).not.toHaveProperty('cues');
  });

  it('uses a stack of nonoverlapping video rows, real gaps and instantaneous lighting markers', () => {
    const s = sample(),
      root = JSON.parse(exportOtio(s));
    expect(root.OTIO_SCHEMA).toBe('Timeline.1');
    expect(root.tracks.OTIO_SCHEMA).toBe('Stack.1');
    expect(root.tracks.markers).toHaveLength(s.cues.length);
    expect(root.tracks.markers[1]).toMatchObject({
      OTIO_SCHEMA: 'Marker.2',
      name: 'Cue 2 · ' + s.cues[1].name,
      marked_range: range(s.cues[1].time * 30, 0, 30),
    });
    const rows = root.tracks.children;
    expect(rows.map((r: { name: string }) => r.name)).toEqual(['Low fog 1', 'Snow 1', 'Snow 2']);
    for (const row of rows) {
      expect(row.OTIO_SCHEMA).toBe('Track.1');
      expect(row.kind).toBe('Video');
      let frames = 0;
      for (const child of row.children) {
        frames += child.source_range.duration.value;
        if (child.OTIO_SCHEMA === 'Clip.2') {
          expect(child.media_references.DEFAULT_MEDIA.OTIO_SCHEMA).toBe('MissingReference.1');
          expect(child.metadata[ns].clip.id).toBeTruthy();
        } else expect(child.OTIO_SCHEMA).toBe('Gap.1');
      }
      expect(frames).toBeCloseTo(s.duration * 30, 8);
    }
    expect(rows[1].children[0].source_range).toEqual(range(0, 52.5, 30));
    expect(rows[2].children[1].enabled).toBe(false);
  });
  it.each([24, 30, 30000 / 1001, 60, 120])(
    'round-trips at %f fps with source list order, seeds, fades and mutes intact',
    (rate) => {
      const s = sample();
      s.effects![1].duration = 3.007153;
      const b = importOtio(exportOtio(s, rate));
      expect(b.effects).toEqual(s.effects);
      expect(b.duration).toEqual(s.duration);
      expect(b.bpm).toBe(s.bpm);
    },
  );
  it('edits like the OTIO 0.18.1 reference library with track and stack trims, mixed rates and linear speed', () => {
    const root = document();
    const [fog, snow, snow2] = root.tracks.children;
    snow.children[0].source_range = range(0, 60);
    const clip = snow.children[1];
    clip.source_range = range(48, 90);
    clip.name = 'Re-timed snow';
    clip.effects = [{ OTIO_SCHEMA: 'LinearTimeWarp.1', time_scalar: 2 }];
    snow.source_range = range(24, 240);
    root.tracks.source_range = range(12, 240);
    fog.enabled = false;
    snow2.children[1].enabled = true;
    root.global_start_time = time(86400);
    const b = decode(root);
    expect(b.duration).toBe(10);
    expect(b.effects.map((c) => [c.start, c.duration, c.speed, c.enabled])).toEqual([
      [1, 3.75, 2, true],
      [0, 2.5, 1, false],
      [4, 3, 1, true],
      [6.125, 2, 1, true],
    ]);
    expect(b.effects[0].name).toBe('Re-timed snow');
    expect(b.effects[0].fadeIn + b.effects[0].fadeOut).toBeCloseTo(3.75, 8);
  });
  it('supports splitting a clip, a single-frame trim and removing source_range without fetching linked media', () => {
    const root = document(),
      row = root.tracks.children[0],
      clip = row.children[0];
    const first = structuredClone(clip);
    first.source_range = range(0, 1);
    row.children.unshift(first);
    clip.source_range = null;
    clip.media_references.DEFAULT_MEDIA.OTIO_SCHEMA = 'ExternalReference.1';
    clip.media_references.DEFAULT_MEDIA.target_url = 'https://example.invalid/unused.mov';
    const b = decode(root);
    expect(b.effects).toHaveLength(5);
    expect(new Set(b.effects.map((c) => c.id)).size).toBe(5);
    const parts = b.effects.filter((c) => c.kind === 'fog');
    expect(parts[0].duration).toBeCloseTo(1 / 24, 10);
    expect(parts[1].start).toBeCloseTo(1 / 24, 10);
    expect(parts[1].duration).toEqual(3);
    expect(parts[0].seed).toEqual(parts[1].seed);
    expect(JSON.stringify(b)).not.toContain('target_url');
  });
  it('imports only authored FX rows and never overwrites cue times or unrelated domains', async () => {
    const s = sample(),
      root = JSON.parse(exportOtio(s));
    root.tracks.markers[0].marked_range = range(30, 0);
    root.tracks.children.push({
      OTIO_SCHEMA: 'Track.1',
      name: 'Editor Audio',
      kind: 'Audio',
      metadata: {},
      children: [{ OTIO_SCHEMA: 'Clip.2', metadata: {} }],
    });
    const b = await readBundle(new File([JSON.stringify(root)], 'Review.OTIO'));
    expect(b.kind).toBe('effects');
    const target = createShow('desk'),
      imported = importBundle(target, b);
    expect(imported.cues).toEqual(target.cues);
    expect(imported.fixtures).toEqual(target.fixtures);
    expect(imported.effects).toEqual(s.effects);
    const archive = unzipSync(productionZip(s));
    expect(importOtio(strFromU8(archive['effects/previews.otio'])).effects).toEqual(s.effects);
  });
  it('retains the show length in an empty document and disables previews on muted tracks', () => {
    const s = sample();
    s.effects = [];
    expect(importOtio(exportOtio(s))).toMatchObject({ duration: s.duration, effects: [] });
    const root = document();
    root.tracks.enabled = false;
    expect(decode(root).effects.every((c) => !c.enabled)).toBe(true);
  });
  it('rejects unsupported edits, missing ownership information and malformed clips before import', () => {
    expect(() => importOtio('invalid')).toThrow();
    expect(() => exportOtio(sample(), 0)).toThrow();
    for (const broken of [
      { metadata: {} },
      { source_range: range(0, -1) },
      { source_range: range(0, 42, 0) },
      { source_range: range(0, 86401, 1) },
      { OTIO_SCHEMA: 'Transition.1' },
      { effects: [{ OTIO_SCHEMA: 'FreezeFrame.1' }] },
      { effects: [{ OTIO_SCHEMA: 'LinearTimeWarp.1', time_scalar: -1 }] },
      { effects: [{ OTIO_SCHEMA: 'LinearTimeWarp.1', time_scalar: 5 }] },
      { enabled: 'false' },
    ]) {
      const root = document();
      Object.assign(root.tracks.children[0].children[0], broken);
      expect(() => decode(root)).toThrow();
    }
    const root = document();
    root.tracks.children[0].children[0].metadata[ns].clip.endpoint = 'not a supported field';
    expect(() => decode(root)).toThrow(/Unexpected field/);
    delete root.metadata[ns];
    expect(() => decode(root)).toThrow(/metadata/);
    const other = document();
    other.tracks.children = [];
    expect(() => decode(other)).toThrow(/No Studio/);
  });
});
