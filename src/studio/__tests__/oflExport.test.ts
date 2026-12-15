import { describe, expect, it } from 'vitest';
import { exportOflMode } from '../oflExport';
import { importOfl, type ChannelRole, type Personality } from '../personalities';
function mode(roles: ChannelRole[]): Personality {
  return {
    name: 'Test',
    manufacturer: 'Studio',
    mode: 'Basic',
    cells: 1,
    panRange: 620,
    tiltRange: 240,
    channels: roles.map((role) => ({ name: role, role })),
  };
}
describe('OFL planning file', () => {
  it('retains fine aliases, gaps, angles and a nonadjacent zoom byte', () => {
    const p = mode([
      'pan',
      'tilt',
      'dimmer',
      'panFine',
      'off',
      'tiltFine',
      'zoom',
      'focus',
      'zoomFine',
      'red',
      'green',
      'blue',
    ]);
    p.channels[6].range = [0, 65535, 5, 48];
    const raw = exportOflMode(p);
    expect(JSON.parse(raw).modes[0].channels[4]).toBe(null);
    const [read] = importOfl(raw, p.manufacturer);
    expect(read.channels.map((c) => c.role)).toEqual(p.channels.map((c) => c.role));
    expect(read.channels[6].range).toEqual(p.channels[6].range);
    expect(read).toMatchObject({ panRange: 620, tiltRange: 240 });
  });
  it('keeps a shared master and 120 RGB cells in their original slot order', () => {
    const p = mode(['dimmer']);
    p.cells = 120;
    for (let cell = 1; cell <= 120; cell++)
      for (const role of ['red', 'green', 'blue'] as const)
        p.channels.push({ role, cell, name: role + ' ' + cell });
    const raw = exportOflMode(p);
    expect(JSON.parse(raw).matrix.pixelCount).toEqual([120, 1, 1]);
    const [read] = importOfl(raw, p.manufacturer);
    expect(read.channels.map((c) => [c.role, c.cell])).toEqual(p.channels.map((c) => [c.role, c.cell]));
  });
  it('rejects lost cell ownership, unsupported functions and reversed travel', () => {
    const p = mode(['red', 'red']);
    p.cells = 2;
    p.channels[0].cell = 2;
    p.channels[1].cell = 1;
    expect(() => exportOflMode(p)).toThrow(/round trip/);
    expect(() => exportOflMode(mode(['red', 'wheel']))).toThrow(/Slot 2/);
    const m = mode(['red', 'pan']);
    m.channels[1].range = [0, 255, 310, -310];
    expect(() => exportOflMode(m)).toThrow(/Reversed/);
  });
});
