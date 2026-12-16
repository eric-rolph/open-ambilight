import { expect, it } from 'vitest';
import { strToU8, strFromU8 } from 'fflate';
import {
  handoff,
  inspectProject,
  compareFiles,
  packageProject,
  unpackProject,
  revised,
} from '../nativeProject';
import { readResolume } from '../resolume';
import { productionNightfall } from '../nightfallRig';

const show = productionNightfall(false, 'redrocks');
const empty = '<Column columnIndex="0" uniqueId="8123456789123456789" extra="&gt;"/>';
const full =
  '<Column columnIndex="0" uniqueId="8" name="A"><Params name="Params"><Param name="Name" value="A"/></Params></Column>';
const clip =
  '<Clip layerIndex="0" columnIndex="0" uniqueId="5"><Transport><Params><ParamRange name="Position" value="500"><PhaseSourceTransportTimeline phase="0.25" defaultMillisecondsDuration="2000"/></ParamRange></Params></Transport><VideoTrack path="private.mov"><RenderPass speed="1"/></VideoTrack></Clip>';
const source =
  '<Composition uniqueId="10" numDecks="2" currentDeckIndex="0" compositionIsRelative="1"><versionInfo name="Resolume Arena" majorVersion="7" minorVersion="29"/><CompositionInfo width="1280" height="720"/><Layer uniqueId="901"/><Deck deckIndex="0" uniqueId="11" numColumns="1" numLayers="1">' +
  empty +
  clip +
  '</Deck><Deck deckIndex="1" uniqueId="12" numColumns="1" numLayers="1">' +
  full +
  '<Clip uniqueId="7" columnIndex="0" layerIndex="0"/></Deck></Composition>';
const avc = (xml: string) => new File([xml], 'Tour.avc');
it('prepares one or all decks, including self-closing and mirrored names, without editing source media', async () => {
  const p = await inspectProject(avc(source));
  const { actions } = await handoff(show, p);
  expect(actions).toHaveLength(3);
  const copy = revised(p.file, actions[0].prepare().data);
  const { sent, project } = await unpackProject(await packageProject(p, copy));
  expect(await project.file.text()).toBe(source);
  expect(await sent.text()).toContain(clip);
  const edited = readResolume(new Uint8Array(await sent.arrayBuffer()));
  expect(edited.decks.map((d) => d.columns[0].name)).toEqual(show.cues.slice(0, 2).map((c) => c.name));
  expect(edited.decks[0].columns[0].id).toBe('8123456789123456789');
  expect(edited.decks[1].columns[0].fields).toHaveLength(2);
  expect(strFromU8(actions[1].prepare().data)).toContain(full);
  expect(strFromU8(actions[2].prepare().data)).toContain(empty);
  expect(await compareFiles(show, project.file, sent, p)).toMatchObject({ expected: 2, differences: 2 });
  expect(await compareFiles(show, copy, sent, p)).toMatchObject({ identical: true, differences: 0 });
});
it('flags invalid playhead motion but separates consistent clip progress from changes to the show', async () => {
  const moved = source.replace('value="500"', 'value="1000"').replace('phase="0.25"', 'phase="0.5"');
  const report = await compareFiles(show, avc(source), avc(moved));
  expect(report.differences).toBe(0);
  expect(report.notes.join(' ')).toContain('running position');
  for (const [before, after] of [
    ['phase="0.5"', 'phase="0.2"'],
    ['2000', '1800'],
    ['speed="1"', 'speed="0"'],
    ['private.mov', 'other.png'],
    ['uniqueId="5"', 'uniqueId="6"'],
    ['Relative="1"', 'Relative="0"'],
    ['1280', '1920'],
    ['901', '902'],
    ['name="A"', 'name="Wrong"'],
  ]) {
    const changed = await compareFiles(show, avc(source), avc(moved.replace(before, after)));
    expect(changed.differences, before).toBeGreaterThan(0);
    expect(JSON.stringify(changed)).not.toMatch(/private.mov|other.png/);
  }
});
it('preserves sparse legacy columns for planning while refusing fabricated labels and mismatched mirrors', () => {
  const sparse = source.replace(empty, '').replace(full, '<ColumnAttributes index="0" name="Cue"/>');
  const template = readResolume(strToU8(sparse));
  expect(template.decks[0].columns[0].clips).toHaveLength(1);
  expect(() => template.save(new Map([['11/1', 'Edited']]))).toThrow(/label/);
  expect(() =>
    readResolume(strToU8(source.replace('name="A"', 'name="Other"'))).save(new Map([['12/8', 'Changed']])),
  ).toThrow();
  expect(() => readResolume(strToU8(source.replace(empty, '')))).toThrow(/explicit/);
});
const wire = (x = 2, version = 1, zoom = 1) =>
  new File(
    [
      JSON.stringify({
        formatVersion: { major: 1, minor: 1, patch: 0 },
        patch: {
          nodes: {
            '5': {
              class: { id: 'test', version },
              name: 'Example',
              constants: { amplitude: { type: 'float', value: 0.5 } },
              bounds: { x: 30, y: 20, width: 110, height: 70 },
            },
          },
          connections: [],
          ui: { camera: { x, y: 3, zoom } },
        },
      }),
    ],
    'Operator.wire',
  );
it('keeps pan advisory while flagging graph settings and comparing a reopened combined layout + input revision', async () => {
  const p = await inspectProject(wire());
  const { actions } = await handoff(show, p);
  expect(actions[1].controls?.[0]).toMatchObject({ id: '5', key: 'amplitude', value: 0.5 });
  expect(() => actions[1].prepare(0, NaN)).toThrow();
  const copy = revised(p.file, actions[2].prepare(0, 1.25).data);
  const { sent } = await unpackProject(await packageProject(p, copy));
  const node = JSON.parse(await sent.text()).patch.nodes['5'];
  expect(node).toMatchObject({ bounds: { x: 64, y: 64 }, constants: { amplitude: { value: 1.25 } } });
  expect((await compareFiles(show, p.file, sent)).differences).toBe(2);
  const moved = await compareFiles(show, p.file, wire(42));
  expect(moved.notes.join(' ')).toContain('camera position');
  expect(moved.differences).toBe(0);
  expect((await compareFiles(show, p.file, wire(42, 2))).issues).toEqual([
    'Settings / Node 5 / class · changed',
  ]);
  expect((await compareFiles(show, p.file, wire(42, 1, 2))).differences).toBe(1);
});
