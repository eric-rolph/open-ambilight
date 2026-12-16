import { it, expect, vi } from 'vitest';
import { findExchange } from '../exchangeFinder';
import { platforms } from '../nativeProject';
import { handoffGuide, projectKindFor } from '../nativeFormats';

vi.mock('../ui', () => ({ icon: () => '', esc: String }));

it('routes a filename by extension only and derives the picker from actual companion support', () => {
  for (const [ext, app] of Object.entries(platforms)) {
    const query = 'D:/Private venue/Production.v2.' + ext.toUpperCase();
    const kind = projectKindFor(query)!;
    expect(kind).toBe(ext);
    const guide = handoffGuide(kind);
    expect(guide.picker.split(',').sort()).toEqual([...new Set([ext, ...app.accepts, 'zip'])].map(k => '.' + k).sort());
    const [match] = findExchange(query);
    expect(match).toMatchObject({target:'native', title:app.title, via:guide.files, open:guide.scope});
    expect(JSON.stringify(match)).not.toContain('Private venue');
  }
  expect(handoffGuide('vwx').files).toMatch(/VWX.*MVR/);
  expect(handoffGuide('show').files).toMatch(/XML.*MVR/);
  expect(handoffGuide('esf3d').files).toMatch(/Optional CSV/);
  for (const name of ['constructor', '__proto__', 'festival.native.zip', 'stage.vwx.exe', 'unknown', ''])
    expect(projectKindFor(name)).toBeUndefined();
});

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
