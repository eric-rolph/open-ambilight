import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { lightingLayerId, stableUuid } from '../mvr';
import { inspectMvr } from '../mvrScene';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { writeGLB } from '../scenicGltf';

const xml = 'GeneralSceneDescription.xml';
const venue = createShow('blank').venue;
const fixtures = ['first', 'second'].map((id, i) =>
  fixture('moving_head', 'truss', 0.4 + i * 0.2, 0.3, 0.4, { id, dmxChannel: 1 + i * 16 }),
);
const plot = exportPortablePlot(fixtures, venue);
const layer = { kind: 'Layer', name: 'Lighting', uuid: lightingLayerId };
const geometry = '<Geometries><Geometry3D fileName="rail.glb"/></Geometries>';

function returned(wrap: (fixture: string) => string) {
  const files = unzipSync(plot);
  files['rail.glb'] = new Uint8Array(writeGLB(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 1)));
  const publicXml = strFromU8(files[xml]).replace(/<UserData>.*?<\/UserData>/s, '');
  files[xml] = strToU8(publicXml.replace(/<Fixture uuid=.*?<\/Fixture>/s, wrap));
  return inspectMvr(zipSync(files), venue, { fixtures, venue });
}

describe('MVR fixture support identity', () => {
  it('distinguishes same-name supports with unchanged world coordinates and identical labels', async () => {
    const load = (id: string) => returned(f =>
      `<GroupObject name="Touring" uuid="${stableUuid('pod')}"><ChildList>
        <Truss name="Bridge" uuid="${stableUuid('bridge')}">${geometry}<ChildList>
          <SceneObject name="  Deck &amp; rail  " uuid="${stableUuid(id).toUpperCase()}">${geometry}<ChildList>
            ${f}
          </ChildList></SceneObject>
        </ChildList></Truss>
      </ChildList></GroupObject>`);
    const a = await load('left');
    const b = await load('right');
    expect(a.fixtureErrors).toEqual([]);
    expect(a.sceneryErrors).toEqual([]);
    expect(a.items.map(i => i.source.id)).toEqual(['mvr-' + stableUuid('bridge'), 'mvr-' + stableUuid('left')]);
    expect(a.rig?.cadMatch).toBe(true);
    expect(a.rig!.fixtures).toEqual(b.rig!.fixtures);
    expect(a.rig!.cadPaths).toEqual(b.rig!.cadPaths);
    expect(a.rig!.cadParents).toEqual([
      [
        layer,
        { kind: 'GroupObject', name: 'Touring', uuid: stableUuid('pod') },
        { kind: 'Truss', name: 'Bridge', uuid: stableUuid('bridge') },
        { kind: 'SceneObject', name: 'Deck & rail', uuid: stableUuid('left') },
      ],
      [layer],
    ]);
    expect(b.rig!.cadParents![0].at(-1)?.uuid).toBe(stableUuid('right'));
  });

  it('retains unverified ancestors without mistaking names or duplicate IDs for identities', async () => {
    const duplicate = stableUuid('reused');
    const study = await returned(f =>
      `<GroupObject name="Pod"><ChildList>
        <Truss name="Bay" uuid="${duplicate}"><ChildList>
          <Truss uuid="00000000-0000-0000-0000-000000000000"><ChildList>
            <Truss uuid="ffffffff-ffff-ffff-ffff-ffffffffffff"><ChildList>
              <SceneObject uuid="not-a-uuid"><ChildList>${f}</ChildList></SceneObject>
            </ChildList></Truss>
          </ChildList></Truss>
        </ChildList></Truss>
      </ChildList></GroupObject>
      <SceneObject uuid="${duplicate.toUpperCase()}"/>`);
    expect(study.fixtureErrors).toEqual([]);
    expect(study.rig!.cadParents![0]).toStrictEqual([
      layer,
      { kind: 'GroupObject', name: 'Pod' },
      { kind: 'Truss', name: 'Bay' },
      { kind: 'Truss', name: '' },
      { kind: 'Truss', name: '' },
      { kind: 'SceneObject', name: '' },
    ]);
  });

  it('aligns repeated breaks and neighbouring fixtures to their own parents with no local rig', async () => {
    const truss = stableUuid('truss');
    const gdtf = zipSync({
      'description.xml': strToU8(`<GDTF DataVersion="1.2"><FixtureType Manufacturer="Test" Name="Split">
        <Geometries><Geometry Name="Body"/></Geometries>
        <DMXModes><DMXMode Name="Dual" Geometry="Body"><DMXChannels>
        ${[1, 2].map(n => `<DMXChannel Offset="1" DMXBreak="${n}" Geometry="Body">
          <LogicalChannel Attribute="Dimmer"><ChannelFunction Attribute="Dimmer"/></LogicalChannel>
        </DMXChannel>`).join('')}
        </DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>`),
    });
    const unit = (id: string, channel: number) => `<Fixture uuid="${stableUuid(id)}">
      <GDTFSpec>Split.gdtf</GDTFSpec><GDTFMode>Dual</GDTFMode>
      <Addresses><Address break="1">2.${channel}</Address><Address>1.${channel}</Address></Addresses>
    </Fixture>`;
    const data = zipSync({
      [xml]: strToU8(`<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers>
        <Layer name="Lighting" uuid="${lightingLayerId}"><ChildList>
          <Truss uuid="${truss}"><ChildList>${unit('one', 1)}</ChildList></Truss>
          ${unit('two', 2)}
        </ChildList></Layer></Layers></Scene></GeneralSceneDescription>`),
      'Split.gdtf': gdtf,
    });
    const study = await inspectMvr(data, venue);
    expect(study.fixtureErrors).toEqual([]);
    const mounted = [layer, { kind: 'Truss', name: '', uuid: truss }];
    expect(study.rig!.cadParents).toEqual([mounted, mounted, [layer], [layer]]);
    expect(study.rig!.cadPaths![1]).toEqual(['Lighting', truss]);
    expect(study.rig!.cadLinks).toBeUndefined();
  });
});
