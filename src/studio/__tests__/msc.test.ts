import { describe, expect, it } from 'vitest';
import { encodeMSC, parseMSC, readMSCCommand, validMSCList } from '../msc';
import { createShow } from '../presets';

const go = (payload: string, id = 6, format = 1, command = 1) =>
  Uint8Array.of(0xf0, 0x7f, id, 2, format, command, ...new TextEncoder().encode(payload), 0xf7);

describe('MIDI Show Control input', () => {
  it('follows decimal call numbers through a cue insertion for GO, STOP and RESUME', () => {
    const cues = createShow('desk').cues.slice(0, 5);
    const calls = [1, 1.5, 2, 0.001, 99999.999];
    cues.forEach((c, i) => {
      c.callNumber = calls[i];
    });
    for (const cmd of [1, 2, 3] as const) {
      for (const [i, cue] of cues.entries()) {
        const packet = encodeMSC(i, 6, '1.20', cmd, cue);
        expect(packet).toEqual(go(calls[i] + '\0' + '1.20', 6, 1, cmd));
        expect(readMSCCommand(packet, 6, cues, '1.20')?.cue).toBe(i);
        expect(readMSCCommand(packet, 6, cues, '1.2')).toBeUndefined();
      }
    }
    expect(parseMSC(go('2.000'), 6, cues)?.cue).toBe(2);
    expect(parseMSC(go('001.500'), 6, cues)?.cue).toBe(1);
    for (const text of ['3', '1.499', '1.5000', '1.500.1', '1.501', '2.001', '0'])
      expect(parseMSC(go(text), 6, cues)).toBeUndefined();
    cues[0].callNumber = 1.5;
    expect(parseMSC(go('1.5'), 6, cues)).toBeUndefined();
  });
  it('maps a complete directed lighting GO to one zero-based Studio cue without mutating input', () => {
    const packet = Uint8Array.of(0xf0, 0x7f, 6, 0x02, 0x01, 0x01, 0x34, 0x2e, 0x30, 0x30, 0x30, 0xf7);
    const before = packet.slice();
    expect(parseMSC(packet, 6, 9)).toEqual({ cue: 3, format: 'general' });
    expect(packet).toEqual(before);
    expect(parseMSC(go('001', 0, 2), 0, 10)).toEqual({ cue: 0, format: 'moving' });
    expect(parseMSC(go('512.0', 111), 111, 512)).toEqual({ cue: 511, format: 'general' });
  });

  it('filters a cue list address exactly and never falls through to another list or path', () => {
    expect(validMSCList('')).toBe(true);
    expect(validMSCList('1.20')).toBe(true);
    const addressed = go('7.000\0' + '1.20');
    expect(parseMSC(addressed, 6, 7, '1.20')?.cue).toBe(6);
    for (const list of ['', '1', '1.2', '2.20']) expect(parseMSC(addressed, 6, 7, list)).toBeUndefined();
    expect(parseMSC(go('7'), 6, 7, '1.20')).toBeUndefined();
    expect(parseMSC(go('7\0'), 6, 7)).toBeUndefined();
    expect(parseMSC(go('7\0' + '1.20\0' + '2'), 6, 7, '1.20')).toBeUndefined();
    for (const list of ['1..2', '2.', '.2', 'x', '1\0', '1'.repeat(25)]) {
      expect(validMSCList(list)).toBe(false);
      expect(parseMSC(go('7\0' + list), 6, 7, list)).toBeUndefined();
    }
  });

  it('ignores group and broadcast addresses, other device types, all-call, macros and non-GO commands', () => {
    for (const device of [0x70, 0x7e, 0x7f, 0x80, -1, 6.5, NaN])
      expect(parseMSC(go('1', device), device, 10)).toBeUndefined();
    expect(parseMSC(go('1', 5), 6, 10)).toBeUndefined();
    for (const format of [0, 3, 0x10, 0x20, 0x30, 0x40, 0x60, 0x7f, 0x80])
      expect(parseMSC(go('1', 6, format), 6, 10)).toBeUndefined();
    for (const cmd of [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0x7f])
      expect(parseMSC(go('1', 6, 1, cmd), 6, 10)).toBeUndefined();
  });

  it('rejects out-of-show, fractional, nonnumeric, absent and oversized cue addresses', () => {
    for (const text of [
      '',
      '0',
      '00.000',
      '-1',
      '+1',
      ' 1',
      '3 ',
      '3\n',
      '1e1',
      '5.01',
      '5.001',
      '4.',
      '4..0',
      '4.0000',
      '2.3.4',
      '11',
      '1'.repeat(4096),
    ])
      expect(parseMSC(go(text), 6, 10)).toBeUndefined();
    for (const count of [0, NaN, 5.5, Infinity]) expect(parseMSC(go('3'), 6, count)).toBeUndefined();
  });

  it('does not treat incomplete SysEx, non-real-time data, MTC, notes or concatenated messages as a GO', () => {
    const packet = go('3');
    for (const data of [
      Uint8Array.of(0x90, 36, 127),
      Uint8Array.of(0xf0, 0x7f, 6, 1, 1, 0, 0, 0, 0, 0xf7),
      packet.slice(0, -1),
      packet.with(0, 0),
      packet.with(1, 0x7e),
      packet.with(3, 1),
      packet.with(6, 0x83),
      packet.with(-1, 0),
      Uint8Array.of(...packet, ...packet),
    ])
      expect(parseMSC(data, 6, 10)).toBeUndefined();
  });
});
