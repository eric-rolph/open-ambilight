import { describe, expect, it, vi } from 'vitest';
import { ConsoleInput, paintConsole } from '../consoleInput';
import { wheelMotion, wheelWord } from '../goboSlots';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';
import { readDrive } from '../wheelReadback';

function consoleRig(id: string) {
  const show = createShow('blank');
  const profile = touringModes().find((mode) => mode.catalog === id)!;
  const f = applyPersonality({ ...fixture('spot', 'truss'), id: 'head', dmxChannel: 7 }, profile, true);
  const base = f.dmxChannel - 1;
  show.fixtures = [f];
  const patch = buildPatch([f]);
  const slots = encodeDmx(patch, new Map([['head', Uint8Array.of(35, 75, 90)]])).slice(10, 522);
  const unresolved = new Map<string, string>();
  const records = new Map([[1, { slots, expires: 100 }]]);
  const frame = { rgb: new Map(), aim: new Map() };
  const decode = (now = 0) =>
    paintConsole(frame, { records }, now, patch, show, false, undefined, unresolved).aim.get('head')!;
  const write = (channel: number, ...values: number[]) => slots.set(values, base + channel - 1);
  return { slots, unresolved, decode, write, patch, show };
}

describe('Console optical readback', () => {
  it.each([['lucius-43', 17, 19], ['lucius-68', 23, 26]] as const)(
    '%s decodes entire selector ranges and every macro without applying a second spin',
    (mode, circular, linear) => {
      const { write, decode, unresolved } = consoleRig(mode);
      write(circular, 63, 255);
      write(linear, 63, 255);
      expect(decode()).toMatchObject({ prism1: mode + ':0', prism2: mode + ':0' });
      for (const byte of [64, 127]) {
        write(circular, byte, 128);
        write(linear, byte, 255, ...(mode === 'lucius-68' ? [255] : []));
        expect(decode()).toMatchObject({ prism1: mode + ':1@forward100', prism2: mode + ':1@reverse100' });
      }
      for (let byte = 128; byte <= 255; byte++) {
        write(circular, byte, 250);
        write(linear, byte, 0, ...(mode === 'lucius-68' ? [0] : []));
        expect(decode().prism1).toBe(mode + ':macro' + (1 + Math.floor((byte - 128) / 8)));
        expect(decode().prism2).toBe(mode + ':1');
        expect(unresolved.size).toBe(0);
      }
      expect(decode(100).prism1).toBeUndefined();
    },
  );

  it.each([['rivale-42', 27, 29], ['rivale-65', 39, 42]] as const)(
    '%s keeps each prism independent at selector boundaries and preserves incoming data',
    (mode, first, second) => {
      const { slots, write, decode, unresolved } = consoleRig(mode);
      write(first, 127, 255);
      write(second, 128, 0);
      expect(decode()).toMatchObject({ prism1: mode + ':0', prism2: mode + ':1' });
      write(first, 255, 128);
      write(second, 255, 194);
      const input = slots.slice();
      // In standard mode, 1% and 2% share coarse byte 194.
      expect(decode()).toMatchObject({
        prism1: mode + ':1@forward100', prism2: mode + (mode === 'rivale-42' ? ':1@reverse2' : ':1@reverse1'),
      });
      expect(slots).toEqual(input);
      expect(unresolved.size).toBe(0);
    },
  );

  it('keeps shake, scroll and stopped drive states distinct from detents', () => {
    const { write, decode, unresolved } = consoleRig('lucius-68');
    write(15, 69, 0, 0);
    write(18, 77, 0, 0);
    write(21, 77);
    expect(decode()).toMatchObject({
      indexedGobo: 'lucius-68:6', secondGobo: 'lucius-68:7', fixedGobo: 'lucius-68:7',
    });
    for (const byte of [78, 190, 222, 255]) {
      write(18, byte);
      expect(decode().secondGobo).toBeUndefined();
      expect(unresolved.get('head')).toContain('Gobo 2 · unsupported selector ' + byte);
    }
    write(18, 70, 191, 168);
    expect(decode().secondGobo).toBe('lucius-68:7');
    expect(unresolved.get('head')).toContain('unknown angle');
    write(18, 70, 64, 53);
    expect(decode().secondGobo).toBe('lucius-68:7@index50');
    expect(unresolved.size).toBe(0);
    write(15, 70);
    expect(decode().indexedGobo).toBeUndefined();
    expect(unresolved.get('head')).toContain('unsupported selector 70');
    decode(100);
    expect(unresolved.size).toBe(0);
  });

  it('surfaces unsupported selectors on the desk and clears them after disarming', async () => {
    const { write, slots, patch, show } = consoleRig('rivale-65');
    write(35, 100);
    const bytes = new Uint8Array(16 + slots.length);
    bytes.set([79, 65, 67, 49, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 2, 0]);
    bytes.set(slots, 16);
    const monitor = new ConsoleInput(vi.fn());
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bytes)));
    try {
      await monitor.start();
      monitor.preview(patch, show);
      expect(monitor.status).toContain('1 unresolved · Fixed gobo · unsupported selector 100');
      monitor.preview(patch, show, true);
      expect(monitor.status).not.toContain('unresolved');
    } finally {
      monitor.stop();
      vi.unstubAllGlobals();
    }
  });

  it('rounds unquantized drives to nearby values inside their own function', () => {
    expect(readDrive(20, 2)).toBe('');
    expect(readDrive(32766, 2)).toBe('@index100');
    expect(readDrive(32769, 2)).toBe('@forward100');
    expect(readDrive(48638, 2)).toBe('@forward1');
    expect(readDrive(49665, 2)).toBe('@reverse1');
    expect(readDrive(65534, 2)).toBe('@reverse100');
    expect(readDrive(255 * 256, 2)).toBe('@reverse98');
  });

  it.each([1, 2] as const)('preserves every canonical %i-byte drive value', (width) => {
    for (const kind of ['index', 'forward', 'reverse'] as const) {
      for (let percent = kind === 'index' ? 0 : 1; percent <= 100; percent++) {
        const shift = width === 1 ? 8 : 0;
        const value = wheelWord({ kind, percent }) >> shift;
        const suffix = readDrive(value, width);
        if (!value) expect(suffix).toBe('');
        else {
          const motion = wheelMotion('lucius-43:1' + suffix)!;
          expect(motion.kind).toBe(kind);
          expect(wheelWord(motion) >> shift).toBe(value);
        }
      }
    }
    for (const b of [190, 191, 192, 193]) expect(readDrive(width === 1 ? b : b * 256, width)).toBeUndefined();
  });
});
