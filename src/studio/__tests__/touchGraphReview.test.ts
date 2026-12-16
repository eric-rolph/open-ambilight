import { describe, expect, it } from 'vitest';
import { graphReview } from '../touchGraphReview';

// Independent SHA-256 vectors for 'test' and 'abc'. The project contents stay opaque to Studio.
const original = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const returned = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const project = new File(['abc'], 'Return.TOE');
const summary = {
  operators: 13, families: { CHOP: 1, COMP: 3, MAT: 1, SOP: 2, TOP: 6 },
  members: 30, opaqueMembers: 6, unresolvedInputs: 1, connections: 8,
  exportReferences: 2, parameters: 46, customParameters: 3,
};
const comparison = {
  schema: 'open-ambilight/touch-graph-comparison/1',
  inputSHA256: original, returnedSHA256: returned, identical: false,
  summary, returnedSummary: {
    ...summary, operators: 12, families: { ...summary.families, TOP: 5 },
    members: 28, connections: 7, parameters: 45,
  },
  differences: 3, counts: { inputs: 1, parameters: 1, operators: 1 },
  issues: ['/wall/blend · input 1 · changed', '/wall/blend · parameter gain · changed', '/wall/output · removed operator'],
  warnings: ['Original · 1 unresolved input paths', 'Return · 1 unresolved input paths'],
  applicationOpened: false, runtimeVerified: false,
};
const clean = { returnedSummary: summary, differences: 0, counts: {}, issues: [] };
const report = (changes: object = {}) => new File(
  [JSON.stringify({ ...comparison, ...changes })], 'Review.JSON',
);
const check = (changes: object) => graphReview(original, [project, report(changes)]);

describe('TouchDesigner graph review', () => {
  it('binds a real-schema comparison to both selected project digests, in either file order', async () => {
    for (const files of [[project, report()], [report(), project]]) {
      expect(await graphReview(original, files)).toEqual({
        before: [13, 8, 46, 3, 2, 1, 6, 30], after: [12, 7, 45, 3, 2, 1, 6, 28],
        issues: comparison.issues, warnings: comparison.warnings, count: 3,
        name: project.name, hash: returned, identical: false,
      });
    }
  });

  it('distinguishes an archive repack from a byte-identical return', async () => {
    expect(await check(clean)).toMatchObject({ count: 0, identical: false });
    const same = report({ ...clean, inputSHA256: returned, identical: true });
    expect(await graphReview(returned, [project, same])).toMatchObject({ count: 0, identical: true });
  });

  it('keeps missing media separate from the graph even on a byte-identical project', async () => {
    const originalFiles = { present: 1, missing: 0, unverified: 2 };
    const returnedFiles = { present: 0, missing: 1, unverified: 2 };
    const pair = {
      ...clean, inputSHA256: returned, identical: true,
      summary: { ...summary, localDependencies: originalFiles },
      returnedSummary: { ...summary, localDependencies: returnedFiles },
    };
    expect(await graphReview(returned, [project, report(pair)])).toMatchObject({
      count: 0, identical: true, files: { original: [1, 0, 2], returned: [0, 1, 2] },
    });
    for (const missing of [100, -1, '1', NaN]) {
      const localDependencies = { ...returnedFiles, missing };
      await expect(check({ returnedSummary: { ...summary, localDependencies } })).rejects.toThrow(/dependency/);
    }
    await expect(check({ returnedSummary: pair.returnedSummary })).rejects.toThrow(/dependency/);
  });

  it('keeps the full total with only the first 100 issues and accepts Unicode operator names', async () => {
    const issues = Array(100).fill('/雪/' + '💡'.repeat(237));
    const review = await check({
      summary: { ...summary, parameters: 150 }, returnedSummary: { ...summary, parameters: 150 },
      differences: 123, counts: { parameters: 123 }, issues,
    });
    expect(review.count).toBe(123);
    expect(review.issues).toEqual(issues);
  });

  it('rejects an unrelated source, tampered returned bytes or a forged binary match', async () => {
    await expect(graphReview(returned, [project, report()])).rejects.toThrow(/original/);
    await expect(graphReview('abc', [project, report({ inputSHA256: 'abc' })])).rejects.toThrow(/original/);
    await expect(graphReview(original, [new File(['abd'], project.name), report()])).rejects.toThrow(/fingerprint/);
    await expect(check({ ...clean, returnedSHA256: original })).rejects.toThrow(/fingerprint/);
    await expect(check({ ...clean, identical: true })).rejects.toThrow(/fingerprint/);
    await expect(graphReview(returned, [
      project, report({ inputSHA256: returned, identical: true }),
    ])).rejects.toThrow(/Inconsistent/);
  });

  it('requires an exact file pair, bounded sizes and readable UTF-8 JSON', async () => {
    const large = { name: 'big.toe', size: 128 * 1024 * 1024 + 1 } as File;
    for (const files of [
      [report()], [project, project], [project, report(), report()], [report(), large],
      [project, new File([' '.repeat(512 * 1024 + 1)], 'big.json')],
      [new File([], 'empty.toe'), report()], [project, new File([], 'empty.json')],
    ]) await expect(graphReview(original, files)).rejects.toThrow(/together/);
    for (const malformed of ['{', 'null', new Uint8Array([255, 254])])
      await expect(graphReview(original, [project, new File([malformed], 'malformed.json')])).rejects.toThrow();
  });

  it.each([
    { schema: 'open-ambilight/touch-graph/1' }, { runtimeVerified: true },
    { applicationOpened: true }, { applicationOpened: undefined }, { runtimeVerified: 0 },
  ])('rejects wrong schema or runtime claims %j', async change => {
    await expect(check(change)).rejects.toThrow(/original/);
  });

  it.each([
    { operators: 0 }, { members: -1 }, { members: 100_001 }, { parameters: 0.5 },
    { exportReferences: undefined }, { opaqueMembers: 24 }, { unresolvedInputs: 9 },
    { customParameters: 500_000 }, { connections: '8' }, { families: null },
    { families: { TOP: 12 } }, { families: { TOP: 14, MAT: -1 } },
  ])('rejects impossible summary counts %j', async change => {
    await expect(check({ summary: { ...summary, ...change } })).rejects.toThrow(/counts/);
    await expect(check({ returnedSummary: { ...summary, ...change } })).rejects.toThrow(/counts/);
  });

  it.each([
    { issues: [] }, { differences: 2 }, { differences: '3' }, { differences: -1 },
    { counts: undefined }, { counts: { inputs: 1, operators: 1 } }, { counts: { unexpected: 3 } },
    { counts: { inputs: -1, operators: 4 } }, { counts: [1, 2] },
    { ...clean, returnedSummary: { ...summary, parameters: 45 } },
    { ...clean, returnedSummary: { ...summary, families: { COMP: 13 } } },
    { warnings: [null] }, { warnings: ['x'.repeat(241)] }, { issues: ['a', 'b', ''] },
    { warnings: Array(51).fill('x') }, { issues: ['a', 'b', 'line\nbreak'] },
    { issues: Array(101).fill('x'), differences: 101, counts: { inputs: 101 } },
  ])('rejects inconsistent change details %#', async change => {
    await expect(check(change)).rejects.toThrow();
  });
});
