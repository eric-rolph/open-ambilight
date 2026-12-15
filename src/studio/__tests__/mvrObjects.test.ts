import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import { mvrObjects } from '../mvrObjects';

const id = (n: number) => 'a0000000-0000-0000-0000-' + String(n).padStart(12, '0');
const move = (x: number) => `<Matrix>{1,0,0}{0,1,0}{0,0,1}{${x},0,0}</Matrix>`;
const mesh = (file = 'deck.glb') => `<Geometry3D fileName="${file}">${move(10)}</Geometry3D>`;
const instance = (n: number) => `<Symbol symdef="${id(n).toUpperCase()}">${move(20)}</Symbol>`;
const symbol = (n: number, parts: string) =>
  `<Symdef uuid="${id(n)}"><ChildList>${parts}</ChildList></Symdef>`;
const object = (n: number, parts: string, meta = '', tag = 'SceneObject') =>
  `<${tag} uuid="${id(n)}">${meta}<Geometries>${parts}</Geometries></${tag}>`;
function read(objects: string, defs = '') {
  const dom = new DOMParser().parseFromString(
    `<GeneralSceneDescription><Scene>
      <Layers><Layer name="House"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{100,200,300}</Matrix>
        <ChildList>${objects}</ChildList>
      </Layer></Layers><AUXData>${defs}</AUXData>
    </Scene></GeneralSceneDescription>`, 'application/xml');
  return mvrObjects(dom.documentElement!);
}

describe('MVR scenic placements', () => {
  it('composes parent, symbol and mesh transforms without changing sibling frames', () => {
    const member = object(1, mesh() + instance(3) + instance(4),
      `${move(2)}<Classing>${id(2).toUpperCase()}</Classing>`, 'Truss');
    const result = read(`<GroupObject>${move(50)}<ChildList>${member}</ChildList></GroupObject>`,
      `<Class name="Rigging" uuid="${id(2)}"/>` + symbol(3, instance(4)) + symbol(4, mesh('rail.GLB')));
    expect(result.issues).toEqual([]);
    const [item] = result.items;
    expect(item).toMatchObject({id:id(1), layer:'House', category:'Rigging', kind:'Truss'});
    expect(item.name.length).toBeGreaterThan(0);
    expect(item.parts.map(p=>p.file)).toEqual(['deck.glb','rail.GLB','rail.GLB']);
    expect(item.parts.map(p=>p.world.slice(9))).toEqual([[100,262,300],[100,302,300],[100,282,300]]);
    expect(item.parts[0].world.slice(0,9)).toEqual([0,1,0,-1,0,0,0,0,1]);
  });

  it('retains supported scenery and never substitutes projector or fixture bodies', () => {
    const tags = ['Fixture','Projector','FocusPoint','Support','VideoScreen','SceneObject'];
    const result = read(tags.map((tag,i) => object(i+1, mesh(), '', tag)).join(''));
    expect(result.issues).toEqual([]);
    expect(result.items.map(i=>i.kind)).toEqual(tags.slice(3));
  });

  it('rejects ambiguous UUIDs and unresolved symbols or classes without losing independent objects', () => {
    const bad = object(1,mesh()) + object(1,mesh()).replace(id(1),id(1).toUpperCase()) +
      object(2,instance(5)) + object(3,instance(6)) + object(4,mesh(),`<Classing>${id(8)}</Classing>`);
    const result = read(bad + object(7,mesh()), symbol(5,mesh()) + symbol(5,mesh()));
    expect(result.items.map(i=>i.id)).toEqual([id(7)]);
    expect(result.issues).toHaveLength(5);
    expect(result.issues.join(' ')).toMatch(/Duplicate UUID.*Unresolved Symdef.*Classing/);
  });

  it('keeps no partial placement for a broken object', () => {
    const result = read(object(1,mesh()+instance(2)) + object(4,mesh('bad.3ds')) +
      object(5,mesh('../bad.glb')) + object(6,mesh(),'<ChildPosition/>') +
      object(7,mesh(),'<Matrix>NaN</Matrix>') + object(8,'') + object(9,mesh()),
      symbol(2,instance(3)) + symbol(3,instance(2)));
    expect(result.items.map(i=>i.id)).toEqual([id(9)]);
    expect(result.issues).toHaveLength(6);
    for (const reason of ['Cyclic', 'GLB', 'ChildPosition', 'transform', 'Geometries'])
      expect(result.issues.join(' ')).toContain(reason);
  });

  it('bounds deep and exponentially branching symbol references', () => {
    function graph(n:number, repeated:number) {
      const refs = Array.from({length:n},(_,i)=>symbol(i+2,
        i+1===n ? mesh() : instance(i+3).repeat(repeated)));
      return read(object(1,instance(2)),refs.join(''));
    }
    expect(graph(50,1).issues.join()).toMatch(/nesting/);
    const result=graph(8,10);
    expect(result.issues.join()).toMatch(/limit/);
    expect(result.items).toEqual([]);
  });
});
