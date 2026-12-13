import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { exportCsv, importCsv, exportMvr, importMvrForStudio } from '../exchange';
import { framePreset, type Framing } from '../framing';
import { detachEdits, linkLayer, makeEntry, syncLibrary, unlinkLayer } from '../library';
import { validateShow } from '../model';
import { applyPersonality, type Personality, type Channel } from '../personalities';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { PlayerRenderer } from '../playerRenderer';
import { createShow, fixture, makeLayer } from '../presets';

const crop = (): Framing => ({ cuts: [0, 0.2, 0.4, 0.6], angles: [-30, -15, 15, 30], rotation: 45 });
const rig = (): Framing => ({ ...framePreset('portrait'), rotation: -7.25 });
function rehearsal() {
  const show = createShow('blank');
  const mode: Personality = {
    manufacturer: 'Test',
    name: 'Profile',
    mode: '11 ch',
    cells: 1,
    panRange: 540,
    tiltRange: 270,
    channels: [
      { name: 'Dimmer', role: 'dimmer' },
      { name: 'Shutter', role: 'shutterOpen', value: 22 },
      ...([1, 2, 3, 4] as const).flatMap((i): Channel[] => [
        { name: 'Cut ' + i, role: `blade${i}`, range: [0, 255, 0, 1] },
        { name: 'Angle ' + i, role: `blade${i}Rot`, range: [0, 255, -30, 30] },
      ]),
      { name: 'Rotation', role: 'shaperRot', range: [0, 255, -90, 90] },
    ],
  };
  const f = applyPersonality(fixture('spot', 'truss'), mode, true);
  f.framing = rig();
  f.rotation = 17;
  show.fixtures = [f];
  show.duration = 8;
  show.master = 1;
  show.cues = [0, 4].map((time) => ({
    id: 'cue' + time,
    time,
    fade: 0,
    name: 'Focus ' + time,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        target: 'truss',
        level: 1,
        signal: 'off',
        movement: 'hold',
        effect: 'solid',
        colors: ['#ffffff', '#ffffff', '#ffffff'],
        iris: 0.75,
        frost: 0.1,
        framing: crop(),
      }),
    ],
  }));
  const source = show.cues[0].layers[0];
  const beam = makeEntry(show, 'beam', 'Balcony crop', source),
    color = makeEntry(show, 'color', 'Daylight', source);
  show.library = [beam, color];
  for (const cue of show.cues) {
    linkLayer(cue.layers[0], beam);
    linkLayer(cue.layers[0], color);
  }
  return validateShow(show);
}

describe('framing across Studio, production and player files', () => {
  it('round trips custom angles, signed module rotation and physical ranges separately from fixture roll', () => {
    const { fixtures, venue } = rehearsal();
    const csv = importCsv(exportCsv(fixtures));
    const mvr = importMvrForStudio(exportMvr(fixtures, venue), venue).fixtures;
    for (const result of [csv, mvr]) {
      expect(result[0]).toMatchObject({ framing: rig(), rotation: 17, personality: fixtures[0].personality });
      result[0].framing!.angles[0] = 12;
      expect(fixtures[0].framing).toEqual(rig());
    }
  });

  it('stores independent copies, syncs linked edits and detaches only beam on a local cut change', () => {
    const show = validateShow(JSON.parse(JSON.stringify(rehearsal())));
    const [first, second] = show.cues.map((c) => c.layers[0]);
    const [beam, color] = show.library!;
    expect(beam.values.framing).toEqual(crop());
    expect(detachEdits(show)).toBe(0);
    beam.values.framing!.angles[3] = 17;
    syncLibrary(show);
    expect(first.framing!.angles[3]).toBe(17);
    expect(second.framing!.angles[3]).toBe(17);
    expect(first.framing!.cuts).not.toBe(second.framing!.cuts);
    first.framing!.cuts[1] = 0.133;
    expect(detachEdits(show)).toBe(1);
    expect(first.links).toEqual({ color: color.id });
    expect(second.links).toEqual({ beam: beam.id, color: color.id });
    expect(beam.values.framing!.cuts[1]).toBe(0.2);
    beam.values.framing = framePreset('diamond');
    syncLibrary(show);
    expect(second.framing).toEqual(framePreset('diamond'));
    expect(first.framing!.cuts[1]).toBe(0.133);
    expect(show.fixtures[0].framing).toEqual(rig());
    expect(() => validateShow(show)).not.toThrow();
  });

  it('recovers a complete production ZIP and its standalone patch and palette paperwork', async () => {
    const show = rehearsal();
    const archive = productionZip(show);
    const restored = importBundle(createShow('blank'), await readBundle(new Blob([archive])));
    const files = unzipSync(archive);
    expect(restored).toEqual(show);
    expect(validateShow(JSON.parse(strFromU8(files['show.json'])))).toEqual(show);
    expect(importCsv(strFromU8(files['lighting/patch.csv']))).toEqual(show.fixtures);
    expect(importMvrForStudio(files['lighting/rig.mvr'], show.venue).fixtures[0].framing).toEqual(rig());
    expect(strFromU8(files['lighting/library.csv'])).toContain('45°');
    const cues = parseBundle(strFromU8(files['modules/cues.json']));
    expect(cues).toMatchObject({ kind: 'cues', cues: show.cues, library: show.library });
  });

  it('plays the stored cue crop instead of the fixture defaults and holds it during blackout', async () => {
    const show = rehearsal();
    const saved = await packPlayer({ mode: 'timeline', show, audio: 'clock', sensitivity: 1 });
    const { plan, bins } = await unpackPlayer(saved.bytes);
    expect(plan.show).toEqual(show);
    const player = new PlayerRenderer(plan, bins);
    player.sample(0, { action: 'go' });
    const live = player.sample(1000);
    const dark = player.sample(1000, { action: 'blackout' });
    const expected = [0, 0, 51, 64, 102, 191, 153, 255, 191];
    expect(live.packet[10]).toBeGreaterThan(0);
    expect(live.packet[11]).toBe(22);
    expect([...live.packet.slice(12, 21)]).toEqual(expected);
    expect([...dark.packet.slice(10, 21)]).toEqual([0, 0, ...expected]);
    expect((await packPlayer(plan)).digest).toBe(saved.digest);
  });
});

describe('framing validation at import boundaries', () => {
  it('rejects malformed fixture, layer and shared palette data even with no matching palette links', () => {
    const show = rehearsal();
    for (const cue of show.cues) unlinkLayer(cue.layers[0], 'beam');
    const owners = [show.fixtures[0], show.cues[0].layers[0], show.library![0].values];
    for (const item of owners) {
      const saved = item.framing;
      for (const invalid of [
        null,
        {},
        { ...crop(), rotation: 90.01 },
        { ...crop(), rotation: -91 },
        { ...crop(), rotation: Infinity },
        { ...crop(), angles: [0, 0, 0] },
        { ...crop(), angles: [0, -31, 0, 0] },
        { ...crop(), angles: [31, 0, 0, 0] },
        { ...crop(), angles: [0, 0, 0, NaN] },
        { ...crop(), angles: [0, '0', 0, 0] },
        { ...crop(), cuts: [0, 0, 0, 0, 0] },
        { ...crop(), cuts: new Array(4) },
        { ...crop(), cuts: [0, -0.1, 0, 0] },
        { ...crop(), cuts: [1.1, 0, 0, 0] },
        { ...crop(), cuts: new Float32Array(4) },
        { ...crop(), extra: 1 },
      ]) {
        item.framing = invalid as Framing;
        expect(() => validateShow(show)).toThrow();
      }
      item.framing = saved;
      expect(() => validateShow(show)).not.toThrow();
    }
  });
  it('rejects invalid framing in CSV, Studio MVR metadata, a production file and a player export', async () => {
    const show = rehearsal();
    const csv = exportCsv(show.fixtures);
    const edit = (s: string) => {
      expect(s).toContain('-7.25');
      return s.replace('-7.25', '-95');
    };
    const invalidCsv = edit(csv);
    expect(() => importCsv(invalidCsv)).toThrow();
    const files = unzipSync(exportMvr(show.fixtures, show.venue));
    const scene = 'GeneralSceneDescription.xml';
    files[scene] = strToU8(edit(strFromU8(files[scene])));
    const invalidMvr = zipSync(files);
    expect(() => importMvrForStudio(invalidMvr, show.venue)).toThrow();
    const data = JSON.parse(exportBundle(show, 'show'));
    data.library[0].values.framing.cuts.pop();
    expect(() => parseBundle(JSON.stringify(data))).toThrow();
    show.fixtures[0].framing!.rotation = 95;
    await expect(packPlayer({ mode: 'timeline', show, audio: 'clock', sensitivity: 1 })).rejects.toThrow();
  });
});
