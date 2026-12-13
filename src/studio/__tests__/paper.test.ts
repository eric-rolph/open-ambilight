import { afterEach, describe, it, expect, vi } from 'vitest';
import { exportCueCsv } from '../exchange';
import { createShow } from '../presets';
import { printPlan } from '../paper';

function sample() {
  const show = createShow('arena');
  show.name = '=Title & <demo>';
  show.fixtures[0].name = 'Spot <1>';
  show.fixtures[0].circuit = 'A & B';
  show.cues[1].notes = '@Singer, "stand"\n<instructions>';
  show.cues[1].focus = { [show.fixtures[0].id]: { pan: 55.5, tilt: -5 } };
  show.cues[1].time = 15.125;
  return show;
}

function fakePrinter() {
  let cleanup: () => void = () => {};
  const remove = vi.fn(),
    append = vi.fn(),
    print = vi.fn();
  const root = { id: '', innerHTML: '', remove };
  vi.stubGlobal('document', { body: { append }, createElement: () => root });
  vi.stubGlobal('window', {
    addEventListener(name: string, handler: () => void) {
      if (name === 'afterprint') cleanup = handler;
    },
    removeEventListener: vi.fn(),
    print,
  });
  return { root, print, append, remove, finish: () => cleanup() };
}

afterEach(() => vi.unstubAllGlobals());

describe('Crew paperwork', () => {
  it('prints and exports the same effective stack calls without changing track timings', () => {
    const p = fakePrinter();
    const show = sample();
    show.cues[0].trigger = { kind: 'time', value: 42 };
    show.cues[1].trigger = { kind: 'time', value: 1.125 };
    show.cues[2].trigger = { kind: 'follow', value: 0 };
    show.cues[3].trigger = { kind: 'follow', value: 2 };
    show.cues[4].trigger = { kind: 'beats', value: 3.5 };
    show.cues[5].trigger = { kind: 'hit', signal: 'hat', value: 72 };
    const csv = exportCueCsv(show).split('\r\n');
    expect(csv[0]).toMatch(/Notes,Live stack$/);
    expect(csv[2]).toContain('00:00:15.125');
    printPlan(show);
    for (const [i, call] of [
      'GO',
      'Time 1.125 s',
      'Follow',
      'Follow + 2 s',
      '3.5 beats',
      'Hi-hat 72%',
      'GO',
    ].entries()) {
      expect(csv[i + 1].endsWith(',"' + call + '"')).toBe(true);
      expect(p.root.innerHTML).toContain('<td>' + call + '</td>');
    }
    expect(p.root.innerHTML).not.toContain('Time 42 s');
    p.finish();
  });

  it('exports timings, fades, active palettes, focus references and escaped multi-line notes', () => {
    const show = sample();
    const csv = exportCueCsv(show);
    expect(csv).toContain('"\u0027=Title & <demo>",2,"Verse","00:00:15.125",15.125,14.875,2,128,85');
    expect(csv).toContain('"\u0027@Singer, ""stand""\n<instructions>"');
    expect(csv).toContain('#1  55.5° / -5°');
    expect(csv).toContain(show.cues[1].layers[0].colors.join(' '));
    expect(csv.split('\r\n')).toHaveLength(show.cues.length + 2);
  });
  it('prints a self-contained numbered elevation, totals, patch, focus and cue notes then cleans up', () => {
    const p = fakePrinter();
    const show = sample();
    printPlan(show);
    expect(p.print).toHaveBeenCalledTimes(1);
    expect(p.append).toHaveBeenCalledWith(p.root);
    expect(p.root.id).toBe('oa-paper');
    const html = p.root.innerHTML;
    for (const value of [
      '<svg',
      'Front elevation',
      'Patch schedule',
      '1.001',
      'All circuits',
      'Base focus',
      'Cue sheet',
      'Recorded focus',
      '#1  55.5° / -5°',
      'Spot &lt;1&gt;',
      'A &amp; B',
      '&lt;instructions&gt;',
    ]) {
      expect(html).toContain(value);
    }
    expect(html).not.toContain('<demo>');
    expect(p.remove).not.toHaveBeenCalled();
    p.finish();
    expect(p.remove).toHaveBeenCalledOnce();
  });
  it('lists reviewed custom mode channels once per mode, escaping imported labels', () => {
    const p = fakePrinter();
    const show = sample();
    for (const f of show.fixtures.slice(0, 2))
      f.personality = {
        manufacturer: '<Demo>',
        name: 'Special',
        mode: 'Profile & optics',
        cells: 1,
        panRange: 540,
        tiltRange: 270,
        channels: [
          { name: 'Dim', role: 'dimmer' },
          { name: 'Pan', role: 'pan' },
          { name: '<Custom>', role: 'wheel', value: 42 },
        ],
      };
    printPlan(show);
    expect(p.root.innerHTML).toContain('Channel assignments');
    expect(p.root.innerHTML).toContain('&lt;Demo&gt; Special · Profile &amp; optics');
    expect(p.root.innerHTML.split('&lt;Custom&gt;')).toHaveLength(2);
    expect(p.root.innerHTML).not.toContain('<Custom>');
    p.finish();
  });
  it('keeps matrix elevations vector-only without a rasterizable pattern per panel', () => {
    const p = fakePrinter();
    printPlan(createShow('wall'));
    expect(p.root.innerHTML).toContain('<polygon points=');
    expect(p.root.innerHTML).not.toContain('<pattern');
    expect(p.root.innerHTML).not.toContain('NaN');
    p.finish();
  });
  it('flags overlapping fixtures by address and removes the print view if the print dialog fails', () => {
    const p = fakePrinter();
    const show = sample();
    show.fixtures[1].dmxChannel = 1;
    p.print.mockImplementation(() => {
      throw new Error('Unavailable');
    });
    expect(() => printPlan(show)).toThrow('Unavailable');
    expect(p.root.innerHTML).toContain('Overlap at 1.1');
    expect(p.remove).toHaveBeenCalledOnce();
  });
});
