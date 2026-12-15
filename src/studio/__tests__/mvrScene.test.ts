import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { validateShow } from '../model';
import { exportMvr } from '../mvr';
import { groupKey, mvrDraft, sceneGroups } from '../mvrDraft';
import { inspectMvr } from '../mvrScene';
import { createShow, fixture } from '../presets';
import { createPiece, maxTriangles } from '../scenic';
import { writeGLB } from '../scenicGltf';
import { readTourFile, serializeTransfer, loadTransfer } from '../tourData';

const scene = 'GeneralSceneDescription.xml';
const venue = { width: 20, height: 10, depth: 12 };
const lamp = '70480b8b-042d-4753-a9d6-f743036cf254';
const uuid = (n: number) => '430fc899-b1b3-4af7-b79d-' + String(n).padStart(12, '0');
const part = (n: number, tag: string, file = 'deck.glb') => `<${tag} uuid="${uuid(n)}">
  <Matrix>{1,0,0}{0,1,0}{0,0,1}{${n * 1000},0,500}</Matrix>
  <Geometries><Geometry3D fileName="${file}"/></Geometries>
</${tag}>`;
const objects = part(1, 'SceneObject') + part(2, 'Truss');
const triangle = [0, 0, 0, 1, 0, 0, 1, 0, -1];

function archive(parts = objects, points = triangle, edit = (xml: string) => xml) {
  const light = fixture('moving_head', 'truss', 0.6, 0.5, 0.5, { id: lamp, dmxChannel: 13 });
  const files = unzipSync(exportMvr([light], venue));
  const xml = strFromU8(files[scene]).replace('</ChildList>', parts + '</ChildList>');
  return zipSync(
    {
      [scene]: strToU8(edit(xml)),
      'deck.glb': new Uint8Array(writeGLB(Float32Array.from(points))),
    },
    { level: 0 },
  );
}

function localShow() {
  const show = createShow('blank');
  show.venue = { width: 16, height: 8, depth: 8 };
  show.fixtures = [fixture('spot', 'truss', 0.25, 0.25, 0.75, { id: 'local' })];
  show.cues[0].focus = { local: { pan: 14, tilt: 19 } };
  show.set = [
    { ...createPiece('panel', show.venue), fixtureId: 'local', x: 1, y: -1, z: 0 },
    { ...createPiece('truss', show.venue), hung: ['local'] },
  ];
  return validateShow(show);
}

describe('MVR scene review', () => {
  it('carries the same scene through an alternate-rig transfer and its saved map', async () => {
    const original = localShow();
    const data = archive();
    const file = { name: 'venue.mvr', size: data.length, arrayBuffer: async () => data.buffer } as File;
    const transfer = await readTourFile(original, file);
    expect(transfer.destination.set).toHaveLength(2);
    const saved = loadTransfer(original, JSON.parse(serializeTransfer(original, transfer)));
    expect(saved.destination.set).toEqual(transfer.destination.set);
    expect(original.fixtures[0].id).toBe('local');
  });

  it('matches non-RFC plot UUIDs regardless of case without dropping cue programming', async () => {
    const id = '00000000-0000-0000-0000-0000000000AD';
    const show = localShow();
    const data = await inspectMvr(archive(), show.venue);
    const incoming = data.rig!.fixtures[0];
    incoming.id = id.toLowerCase();
    incoming.mvr = { sourceId: incoming.id, fixtureId: '23' };
    const local = mvrDraft(show, data, 'rig', new Set()).next;
    local.fixtures[0] = { ...incoming, id, mvr: { sourceId: id, fixtureId: '23' }, x: 0.37 };
    local.cues[0].focus = { [id]: { pan: 5, tilt: 15 } };
    const update = mvrDraft(local, data, 'xyz', new Set()).update!;
    expect(update).toMatchObject({ matched: 1, changed: 1, ignored: 0, unmatched: 0 });
    const again = mvrDraft(local, data, 'rig', new Set()).next;
    expect(again.fixtures[0]).toMatchObject({ id, mvr: { sourceId: id, fixtureId: '23' } });
    expect(again.cues[0].focus).toEqual(local.cues[0].focus);
    expect(incoming.id).toBe(id.toLowerCase());
  });

  it('refuses a whole-rig shift when a below-deck fixture changes the source datum', async () => {
    const show = localShow();
    const data = await inspectMvr(archive(), show.venue);
    const original = mvrDraft(show, data, 'rig', new Set()).next;
    data.floor = -1000;
    expect(() => mvrDraft(original, data, 'xyz', new Set())).toThrow(/deck heights/);
    const below = mvrDraft(original, data, 'rig', new Set()).next;
    expect(below.venue.mvrFloorMm).toBe(-1000);
    expect(mvrDraft(below, data, 'xyz', new Set()).update?.changed).toBe(0);
  });

  it('never fabricates a match by list position for an anonymous fixture', async () => {
    const broken = archive(objects, triangle, (xml) => xml.replace('uuid="' + lamp + '"', ''));
    const data = await inspectMvr(broken, venue);
    expect(data.rig).toBeUndefined();
    expect(data.fixtureErrors.join()).toMatch(/fixture UUID/);
    expect(data.items).toHaveLength(2);
  });

  it('counts shared files once, applies placements independently and replaces the selected parts in one draft', async () => {
    const show = localShow(),
      before = structuredClone(show);
    const data = await inspectMvr(archive(), show.venue);
    expect(data).toMatchObject({ files: 1, placements: 2, fixtureErrors: [], sceneryErrors: [] });
    const groups = sceneGroups(data);
    expect([...groups.values()]).toEqual([
      { layer: 'Lighting', category: 'SceneObject', count: 1 },
      { layer: 'Lighting', category: 'Truss', count: 1 },
    ]);
    const draft = mvrDraft(show, data, 'both', new Set(groups.keys()));
    expect(draft).toMatchObject({ original: 2, drawn: 2, added: 2 });
    expect(draft.next.venue).toMatchObject(venue);
    expect(draft.next.fixtures).toMatchObject([{ id: lamp, dmxChannel: 13 }]);
    expect(draft.next.set).toMatchObject([
      { id: 'mvr-' + uuid(1), x: 11.5, y: 0.5, z: 6.5, width: 1, depth: 1 },
      { id: 'mvr-' + uuid(2), x: 12.5, y: 0.5, z: 6.5 },
    ]);
    expect(draft.next.cues[0].focus).toEqual({});
    expect(show).toEqual(before);
  });

  it('retains scenery at deck-relative positions and detaches obsolete fixture anchors in a rig swap', async () => {
    const show = localShow();
    const data = await inspectMvr(archive(), show.venue);
    const { next } = mvrDraft(show, data, 'rig', new Set());
    expect(next.set).toMatchObject([
      { id: show.set![0].id, x: 7, y: 5, z: 8 },
      { id: show.set![1].id, x: 10, z: 6 },
    ]);
    expect(next.set![0].fixtureId).toBeUndefined();
    expect(next.set![1].hung).toBeUndefined();
    expect(show.set![0].fixtureId).toEqual('local');
    expect(show.set![1].hung).toEqual(['local']);
  });

  it('selects classes, keeps the local deck origin and prevents appending a duplicate object', async () => {
    const show = localShow();
    const data = await inspectMvr(archive(), show.venue);
    const selection = new Set([groupKey(data.items[1])]);
    expect(() => mvrDraft(show, data, 'set', new Set())).toThrow(/select/i);
    const { next } = mvrDraft(show, data, 'set', selection, true);
    expect(next.set).toHaveLength(3);
    expect(next.set!.slice(0, 2)).toEqual(show.set);
    expect(next.set![2]).toMatchObject({ id: 'mvr-' + uuid(2), x: 10.5, y: 0.5, z: 4.5 });
    expect(next.cues).toEqual(show.cues);
    expect(next.fixtures).toEqual(show.fixtures);
    expect(() => mvrDraft(next, data, 'set', selection, true)).toThrow(/already contains/);
    expect(mvrDraft(next, data, 'set', selection).next.set).toEqual(next.set!.slice(2));
  });

  it('allows valid scenery when the fixture patch fails without substituting generic fixtures', async () => {
    const show = localShow();
    const broken = archive(objects, triangle, (xml) => xml.replace('>13</Address>', '>0</Address>'));
    const data = await inspectMvr(broken, show.venue);
    expect(data.rig).toBeUndefined();
    expect(data.fixtureErrors.join()).toMatch(/address/i);
    expect(data.sceneryErrors).toEqual([]);
    const all = new Set(sceneGroups(data).keys());
    for (const mode of ['both', 'rig', 'xyz'] as const)
      expect(() => mvrDraft(show, data, mode, all)).toThrow(/patch/);
    const { next } = mvrDraft(show, data, 'set', all);
    expect(next.fixtures).toEqual(show.fixtures);
    expect(next.set).toHaveLength(2);
  });

  it('recognizes a scenery-only file and names unclassified parts by layer', async () => {
    const only = archive(objects, triangle, (xml) =>
      xml
        .replace(/<Fixture [\s\S]*?<\/Fixture>/, '')
        .replace('<Geometries>', `<Classing>${uuid(33)}</Classing><Geometries>`)
        .replace('</Layers>', `</Layers><AUXData><Class uuid="${uuid(33)}" name="None"/></AUXData>`),
    );
    const data = await inspectMvr(only, venue);
    expect(data.geometryOnly).toBe(true);
    expect(data.items[0].source.name).toMatch(/^Lighting/);
    expect(data.items[0].category).toBe('None');
  });

  it('isolates missing models from valid placements and lets a revision touch only matching XYZ', async () => {
    const show = localShow();
    show.fixtures.push(fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: lamp, dmxChannel: 60, enabled: false }));
    const data = await inspectMvr(archive(objects + part(3, 'Support', 'lost.glb')), show.venue);
    expect(data.sceneryErrors.join()).toContain('lost.glb');
    expect(data.placements).toBe(2);
    expect(data.fixtureErrors).toEqual([]);
    const { update, next } = mvrDraft(show, data, 'xyz', new Set());
    expect(update).toMatchObject({ matched: 1, changed: 1, unmatched: 1, ignored: 0 });
    expect(next).toEqual({
      ...show,
      fixtures: [show.fixtures[0], { ...show.fixtures[1], x: 0.625, y: 0.375 }],
    });
  });

  it('reduces an oversized combined preview and restores full geometry when a single class fits', async () => {
    const points: number[] = [];
    for (let y = 0; y < 80; y++)
      for (let x = 0; x < 80; x++) {
        const a = [x, y, 0],
          b = [x + 1, y, 0],
          c = [x + 1, y + 1, 0],
          d = [x, y + 1, 0];
        points.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    const show = localShow();
    const data = await inspectMvr(archive(objects, points), show.venue);
    expect(data.sceneryErrors).toEqual([]);
    const all = mvrDraft(show, data, 'both', new Set(sceneGroups(data).keys()));
    expect(all.original).toBe(25600);
    expect(all.drawn).toBeLessThanOrEqual(maxTriangles);
    expect(all.drawn).toBeGreaterThan(0);
    const first = mvrDraft(show, data, 'both', new Set([groupKey(data.items[0])]));
    expect(first).toMatchObject({ original: 12800, drawn: 12800, added: 1 });
    const { x, y, z, width, height, depth } = first.next.set![0];
    expect(all.next.set![0]).toMatchObject({ x, y, z, width, height, depth });
  });
});
