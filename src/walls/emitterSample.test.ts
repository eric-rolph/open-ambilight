import { expect, it } from 'vitest';
import { matrixColumn, matrixGrid } from '../engine/matrixWiring';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { nightfallShowcase } from '../studio/nightfallShowcase';
import { createShow, fixture } from '../studio/presets';
import { bindWall } from '../studio/projectWall';
import { emitterLayout } from './emitterSample';
import { arrange, lookPresets, wallFrame } from './score';

it('retains the 128 Nightfall cabinet crops and every wired cell in a partial row', () => {
  const show = nightfallShowcase();
  const { count, layout, sites, rgb, festival } = emitterLayout(show);
  expect(festival).toBe(true);
  expect(count).toBe(8192);
  expect(layout).toHaveLength(128);
  expect(rgb.size).toBe(128);
  expect(layout[0].uv).toEqual([1 / 32, 1 / 16, 1 / 16, 0, 0, 1 / 8]);
  // Partial last row in the first cabinet, then wrap to cabinet 2.
  for (const [index, column, row] of [
    [0, 0, 0],
    [4, 4, 0],
    [5, 4, 1],
    [9, 0, 1],
    [63, 3, 12],
    [64, 5, 0],
    [8191, 78, 103],
  ]) {
    expect(sites[index * 6]).toBeCloseTo((column + 0.5) / 80, 6);
    expect(sites[index * 6 + 1]).toBeCloseTo((row + 0.5) / 104, 6);
  }
});

it('projects the rotated winding including right-to-left partial rows and ignores disabled units', () => {
  const show = createShow('blank');
  show.venue = { width: 20, height: 10, depth: 15 };
  const matrix = fixture('matrix', 'center', 0.5, 0.5, 0.5, {
    ledCount: 7,
    width: 0.2,
    height: 0.1,
    rotation: 90,
  });
  const shape = matrixGrid(matrix);
  expect(shape).toEqual({ columns: 4, rows: 2 });
  expect(matrixColumn(6, shape.columns)).toBe(1);
  const points = computeFixtureLedCoords(matrix);
  expect(points[0].y).toBeCloseTo(0.4);
  expect(points[4].y).toBeCloseTo(0.6);
  expect(points[6].y).toBeCloseTo(0.5 - 0.1 / 3);
  show.fixtures = [matrix, { ...matrix, id: 'spare', enabled: false }];
  const { sites, rgb } = emitterLayout(show);
  expect(sites).toHaveLength(42);
  expect(rgb.size).toBe(1);
  expect(sites[0]).toBeCloseTo(0.625);
  expect(sites[1]).toBeCloseTo(0.125);
  expect(sites[36]).toBeCloseTo(0.375);
  expect(sites[37]).toBeCloseTo(0.375);
});

it('rejects absent panels, duplicate IDs and nonrectangular projections before starting the GPU', () => {
  const s = createShow('strip120');
  expect(() => emitterLayout(s)).toThrow(/rectangular/);
  const panel = fixture('matrix', 'center');
  s.fixtures = [panel, panel];
  expect(() => emitterLayout(s)).toThrow(/layout/);
  s.fixtures = [Object.assign(panel, { projection: [{ x: 0, y: 0 }] })];
  expect(() => emitterLayout(s)).toThrow(/paths/);
});

const chrome = import.meta.env.VITE_WEBGL_TEST_CHROME;
it.runIf(chrome)(
  'matches all 16 clean feeds in a worker, including masked, mirrored and off-image crops',
  async () => {
    const { build } = await import('vite');
    const { chromium } = await import('playwright-core');
    const compiled = await build({
      configFile: false,
      publicDir: false,
      logLevel: 'error',
      build: {
        write: false,
        lib: { entry: 'src/walls/emitterSample.test.worker.ts', formats: ['iife'], name: 'Worker' },
      },
    });
    const bundle = Array.isArray(compiled) ? compiled[0] : compiled;
    if (!('output' in bundle)) throw Error('No worker bundle');
    const code = bundle.output.find((f) => f.type === 'chunk' && f.isEntry);
    if (!code || code.type !== 'chunk') throw Error('Missing worker');
    const show = createShow('blank');
    show.beatSha256 = 'b'.repeat(64);
    show.fixtures = ['plain', 'mirror', 'outside'].map((id, i) =>
      fixture('matrix', i === 1 ? 'wings' : 'center', 0.5, 0.5, 0.5, {
        id,
        width: 0.4,
        height: 0.2,
        ledCount: 128,
      }),
    );
    show.levels.wings = 0.5;
    show.levels.center = 1;
    show.wallScore = bindWall(show, {
      format: 'open-ambilight/walls-1',
      scenes: [arrange()[0]],
      mix: 0,
      mask: 0,
      mesh: false,
    });
    show.wallScore.mapping = [
      { id: 'outside', uv: [2, 2, 1, 0, 0, 1] },
      { id: 'mirror', uv: [0.5, 0.5, -1, 0, 0, 1] },
      { id: 'plain', uv: [0.5, 0.5, 1, 0, 0, 1] },
    ];
    const frames = lookPresets().map((p, i) => ({
      ...wallFrame([{ ...p, time: 0 }], 3.71, []),
      mask: i % 3,
      mix: 0,
      mesh: true,
    }));
    const browser = await chromium.launch({
      executablePath: chrome,
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    });
    try {
      const page = await browser.newPage();
      const { guards, muted, results } = await page.evaluate(
        ({ src, show, frames }) =>
          new Promise<{
            guards: boolean[];
            muted: boolean;
            results: { feed: number[]; plain: number[]; mirror: number[]; outside: number[] }[];
          }>((resolve, reject) => {
            const worker = new Worker(
              URL.createObjectURL(new Blob([src], { type: 'application/javascript' })),
            );
            worker.onerror = (e) => reject(Error(e.message));
            worker.onmessage = ({ data }) => {
              const results = data.results.map(
                ({ feed, bytes }: { feed: Uint8Array; bytes: Map<string, Uint8Array> }) => ({
                  feed: [...feed],
                  plain: [...bytes.get('plain')!],
                  mirror: [...bytes.get('mirror')!],
                  outside: [...bytes.get('outside')!],
                }),
              );
              worker.terminate();
              resolve({ ...data, results });
            };
            worker.postMessage({ show, frames });
          }),
        { src: code.code, show, frames },
      );
      expect(guards).toEqual(Array(7).fill(true));
      expect(muted).toBe(true);
      expect(results).toHaveLength(16);
      for (const [look, { feed, plain, mirror, outside }] of results.entries()) {
        expect(outside.every((v) => v === 0)).toBe(true);
        expect(
          plain.some((v) => v > 0),
          'Black look ' + look,
        ).toBe(true);
        let worst = 0;
        for (let i = 0; i < 128; i++) {
          const y = Math.floor(i / 16);
          const x = y % 2 ? 15 - (i % 16) : i % 16;
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let j = 0; j < 4; j++)
              for (let k = 0; k < 4; k++) sum += feed[((31 - 4 * y - j) * 64 + 4 * x + k) * 4 + c];
            worst = Math.max(
              worst,
              Math.abs(plain[i * 3 + c] - sum / 16),
              Math.abs(mirror[(i + 15 - 2 * (i % 16)) * 3 + c] - sum / 32),
            );
          }
        }
        expect(worst, 'Look ' + look).toBeLessThan(2);
      }
    } finally {
      await browser.close();
    }
  },
  30000,
);
