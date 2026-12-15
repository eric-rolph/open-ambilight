import { expect, it } from 'vitest';
import { runTouringVectors } from '../touringVectors';
import { encodeDmx } from '../patch';
import { touringModes } from '../touring';
it('checks every factory mode against independent wire examples, even following loss and recovery', () => {
  const results = runTouringVectors();
  expect(results.map((r) => r.mode).sort()).toEqual(
    touringModes()
      .map((p) => p.catalog)
      .sort(),
  );
  expect(results.flatMap((r) => r.mismatches.map((m) => r.mode + ' ' + m))).toEqual([]);
  expect(results.every((r) => r.checks === 4 * 512)).toBe(true);
});
it('detects unexpected writes on an idle control slot without stopping the remaining cases', () => {
  const results = runTouringVectors((...args) => {
    const frame = encodeDmx(...args);
    if (args[0].rows[0].fixture.personality?.catalog === 'rogue-r2x-wash-56') frame[521] = 1;
    return frame;
  });
  const failed = results.filter((r) => r.mismatches.length);
  expect(failed).toHaveLength(1);
  expect(failed[0].mismatches[0]).toBe('lit U1.512 (slot 56) expected 0, got 1');
  expect(failed[0].mismatches).toHaveLength(4);
});
