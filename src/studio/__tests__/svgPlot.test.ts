import { describe, it, expect } from 'vitest';
import { exportSvgPlot, reviewSvgPlot } from '../svgPlot';
import { productionNightfall } from '../nightfallRig';
import { createShow, fixture } from '../presets';
import { stableUuid } from '../mvr';

const show = createShow('blank');
show.venue = { width: 20, height: 10, depth: 10 };
show.fixtures = [
  fixture('spot', 'truss', 0.25, 0.5, 0.8, { name: 'Left <1> & "a"', id: 'one' }),
  fixture('spot', 'wings', 0.5, 0.5, 0.5, { id: 'two', dmxChannel: 5 }),
];
const svg = exportSvgPlot(show);
const first = stableUuid('one');
describe('SVG fixture plan', () => {
  it('keeps all 400 centers including stacked fixtures separate by ID after a bank move', () => {
    const rig = productionNightfall(false, 'redrocks');
    const xml = exportSvgPlot(rig);
    expect(xml.match(/<circle /g)).toHaveLength(400);
    expect(reviewSvgPlot(rig, xml).show).toBe(rig);
    const moved = xml.replace('id="oa-truss"', 'id="oa-truss" transform="translate(250,-125)"');
    const result = reviewSvgPlot(rig, moved);
    expect(result).toMatchObject({ rows: 400, changed: 96 });
    expect(result.show.cues).toBe(rig.cues);
    expect(result.show.fixtures[96]).toBe(rig.fixtures[96]);
    for (let i = 0; i < 96; i++) {
      const f = rig.fixtures[i],
        next = result.show.fixtures[i];
      expect((next.x - f.x) * 34).toBeCloseTo(0.25, 6);
      expect((next.depth - f.depth) * 20).toBeCloseTo(0.125, 6);
      expect(next.y).toBe(f.y);
      expect(next.dmxChannel).toBe(f.dmxChannel);
      expect(next.personality).toBe(f.personality);
    }
    expect(() => reviewSvgPlot(result.show, moved)).toThrow(/exact stage/);
  });

  it('composes group and circle transforms in file order and ignores unrelated decorative edits', () => {
    expect(svg).toContain('Left &lt;1&gt; &amp; &quot;a&quot;');
    const moved = svg
      .replace('translate(5000,2000)', 'matrix(1 0 0 1 5000 2000) rotate(90,0,0) scale(2)')
      .replace('cx="0" cy="0"', 'cx="50" cy="-100" transform="translate(50 -50)"');
    const result = reviewSvgPlot({ ...show, fixtures: [...show.fixtures].reverse() }, moved);
    expect(result.preview).toEqual([
      { number: 2, name: show.fixtures[0].name, before: '5 m, 8 m', after: '5.3 m, 7.8 m' },
    ]);
    expect(result.show.fixtures[1].depth).toBeCloseTo(0.78);
    expect(show.fixtures[0].depth).toBe(0.8);
  });

  it.each(
    [
      svg.replace('oa-pin-' + first, 'missing'),
      svg.replace('oa-unit-' + first, 'oa-unit-unknown'),
      svg.replace('</svg>', '<g id="oa-pin-' + first + '"/></svg>'),
      svg.replace('<circle ', '<circle style="transform:translateX(5px)" '),
      svg.replace('<circle ', '<circle onload="bad()" '),
      svg.replace('<circle ', '<circle fill="url(https://invalid.example/a)" '),
      svg.replace('<circle ', '<circle href="file:///a" '),
      svg.replace('</svg>', '<foreignObject/></svg>'),
      svg.replace('</svg>', '<script/> </svg>'),
      svg.replace('<svg ', '<!DOCTYPE svg><svg '),
      svg.replace('translate(5000,2000)', 'translate(50%,50%)'),
      svg.replace('translate(5000,2000)', 'matrix(0 0 0 0 0 0)'),
      svg.replace('translate(5000,2000)', 'translate(-1 2)'),
      svg.replace('id="oa-deck"', 'id="oa-deck" transform="translate(10,0)"'),
      svg.replace('viewBox="', 'viewBox="5 '),
    ].map((file, index) => [index, file] as const),
  )('rejects incompatible or ambiguous plot %i atomically', (_, file) => {
    const original = structuredClone(show);
    expect(() => reviewSvgPlot(show, file)).toThrow();
    expect(show).toEqual(original);
  });
});
