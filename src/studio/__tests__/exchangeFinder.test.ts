import { it, expect, vi } from 'vitest';
import { findExchange } from '../exchangeFinder';
import { platforms } from '../nativeProject';

vi.mock('../ui', () => ({ icon: () => '', esc: String }));

it('prioritizes the native review for each recognized project filename', () => {
  for (const ext of [...Object.keys(platforms), 'native.zip']) {
    expect(findExchange('Touring copy 1.' + ext.toUpperCase())[0]?.target).toBe('native');
    expect(findExchange('.' + ext)[0]?.target).toBe('native');
  }
});

it('retains related exchange workflows for vendor searches and filenames', () => {
  for (const [vendor, file, target] of [
    ['grandMA3', 'tour.show', 'ma3'],
    ['Vectorworks', 'stage.vwx', 'mvr'],
    ['TouchDesigner', 'wall.toe', 'td'],
    ['REAPER', 'sound.rpp', 'rpp'],
    ['Eos', 'house.esf', 'eos'],
  ]) {
    expect(findExchange(vendor)[0]?.target).toBe(target);
    expect(findExchange(file).map((entry) => entry.target)).toContain(target);
  }
  expect(findExchange('Studio.production.zip')[0]?.target).toBe('zip');
  expect(findExchange('unknown.opaque')).toEqual([]);
});
