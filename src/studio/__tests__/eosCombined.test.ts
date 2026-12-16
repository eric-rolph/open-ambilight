import { describe, it, expect } from 'vitest';
import { combinedEos } from '../eosCombined';
import { createShow, fixture } from '../presets';
import { productionNightfall } from '../nightfallRig';
import { buildPatch } from '../patch';
import { reviewDesk } from '../deskExchange';
import { reviewEosTargets } from '../eosTargets';
import { checkReturn } from '../nativeReturn';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(data);
function rig() {
  const show = createShow('blank');
  show.cues = show.cues
    .slice(0, 2)
    .map((c, i) => ({
      ...c,
      name: ['House, dark', 'Roof'][i],
      notes: i ? '' : 'Watch "ice"\nNow',
      fade: i + 1,
    }));
  show.fixtures = [
    fixture('spot', 'truss', 0.4, 0.5, 0.2, { profile: 'dimmer', dmxUniverse: 3, dmxChannel: 7 }),
  ];
  return show;
}
const header =
  'TARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,CUE_NOTES,TIME_DATA,DURATION,FOLLOW';
const rows = '1,1,1,,Old,Copy,2,2,\r\n1,1,2,,Other,Keep,4,4,';
const targets = (body = rows, h = header) => 'START_TARGETS\r\n' + h + '\n' + body + '\r\nEND_TARGETS\n';
const patch = 'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n1,Dimmer,"1/3"\nEND_CHANNELS\n';
const extra = 'START_CUSTOM\nKEY,OTHER\nA,"Artist, keep"\nEND_CUSTOM\n';
const levels = 'START_LEVELS\nTARGET,LEVEL\n1,100\nEND_LEVELS\n';
const edited = (source: string) =>
  source
    .replace('Old,Copy', '"House, dark","Watch ""ice""\nNow"')
    .replace('Other,Keep', 'Roof,Keep')
    .replace('"1/3"', '"3/7"');

describe('Eos combined offline CSV copy', () => {
  it('preserves opaque sections, other lists, levels, blank-destination notes, quoting and mixed line endings', () => {
    const show = rig();
    const original = structuredClone(show);
    const source =
      '\ufeff' + levels + patch + extra + targets(rows + '\n1,1,1,1,Part,Wait,1,1,\n1,6,1,,Encore,Lift,1,1,');
    const actions = combinedEos(show, bytes(source));
    expect(actions).toHaveLength(2);
    expect(actions[0].label).toContain('List 1');
    const { data, summary, notes } = actions[0].prepare();
    expect(text(data)).toBe(edited(source));
    expect(checkReturn(show, 'csv', bytes(source), data).issues).toHaveLength(3);
    expect(summary).toContain('2 parent cues matched');
    expect(notes.join(' ')).toMatch(/recorded levels/);
    expect(notes.join(' ')).toMatch(/part records/);
    expect(notes.join(' ')).not.toMatch(/Select only Patch/);
    expect(show).toEqual(original);
  });
  it.each([true, false])('retains multibyte text, quoted address spans and UTF-16 endianness %#', (le) => {
    const convert = (s: string) => {
      const view = new DataView(new ArrayBuffer((s.length + 1) * 2));
      view.setUint16(0, 0xfeff, le);
      for (let i = 0; i < s.length; i++) view.setUint16(i * 2 + 2, s.charCodeAt(i), le);
      return new Uint8Array(view.buffer);
    };
    const show = rig();
    show.cues[1].name = 'Lumière 雪';
    const source = targets() + patch;
    expect(combinedEos(show, convert(source))[0].prepare().data).toEqual(
      convert(edited(source).replace('Roof', 'Lumière 雪')),
    );
  });
  it('keeps fade changes opt-in and respects unsupported precision and triggers', () => {
    const show = rig();
    show.cues[1].fade = 0.065;
    const source = targets() + patch;
    const [plain, fades] = combinedEos(show, bytes(source));
    expect(text(plain.prepare().data)).toBe(edited(source));
    const result = fades.prepare();
    expect(fades.label).toContain('simple fades');
    expect(text(result.data)).toBe(edited(source).replace('2,2,', '1,1,'));
    expect(result.notes.join(' ')).toContain('detailed timing');
    show.cues[0].transition = { parts: [] };
    expect(text(combinedEos(show, bytes(source))[1].prepare().data)).toBe(edited(source));
  });
  it('offers row order only for equal-length lists and warns that numbers are ignored', () => {
    const show = rig();
    const source = patch + targets(rows.replace('1,1,1,,', '1,1,0.01,,') + '\n1,3,5,,Unmatched,Keep,1,1,');
    const options = combinedEos(show, bytes(source));
    expect(options).toHaveLength(2);
    expect(options.every((x) => x.label.includes('By row order'))).toBe(true);
    const result = options[0].prepare();
    expect(result.notes.join(' ')).toContain('ignoring cue numbers');
    expect(text(result.data)).toBe(edited(source));
  });
  it.each([
    targets(rows.replace('2,2,', '2,2,F3')),
    targets(rows.replace('2,2,', '2,4,')),
    targets('1,1,1,,Old,Copy,2,2,,4', header + ',VENDOR_FADE_DELAY'),
    targets('1,1,1,,Old,Copy,2,2,,6', header + ',BEAM_TIME'),
    targets('1,1,1,,Old,Copy,2,2,\n1,1,1,1,Part,Keep,1,1,'),
    levels + targets(),
  ])('withholds duration edits for advanced or uncertain timing %#', (source) => {
    const actions = combinedEos(rig(), bytes(source + patch));
    expect(actions).toHaveLength(1);
    expect(text(actions[0].prepare().data)).toBe(edited(source + patch));
  });
  it.each([
    patch,
    targets(),
    extra + levels,
    targets() + patch.replace('1,Dimmer', '90,Dimmer'),
    targets() + patch.replace('1/3', '1/3<7'),
    targets() + patch.replace('"1/3"', ''),
    targets() + patch.replace('END_CHANNELS', ''),
    targets().replace('END_TARGETS', '') + patch,
    targets('1,1,1.25,,Odd,Hold,1,1,') + patch,
    'START_LEVELS\n' + targets() + patch + '\nEND_LEVELS',
  ])('does not offer an unsupported combined action %#', (source) => {
    expect(combinedEos(rig(), bytes(source))).toEqual([]);
  });
  it('rejects unsafe cue text without returning a partial patch copy', () => {
    const show = rig(),
      source = bytes(patch + targets());
    show.cues[0].name = '=now()';
    expect(() => combinedEos(show, source)[0].prepare()).toThrow(/formula/);
    expect(text(source)).toEqual(patch + targets());
  });
  it('reviews one Nightfall touring copy with all 400 addresses and 32 cue names in their original order', () => {
    const show = productionNightfall(false, 'redrocks');
    const calls = show.cues
      .map((_, i) => '1,1,' + (i + 1) + ',,Test,,1,1,')
      .reverse()
      .join('\r\n');
    const channels = buildPatch(show.fixtures).rows.map(({ fixture: f, channels }, i) => {
      const at = f.dmxUniverse * 512 + f.dmxChannel;
      return [i + 1, f.profile, at + '<' + (at + channels - 1)].join(',');
    });
    const source = bytes(
      targets(calls) +
        'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n' +
        channels.join('\n') +
        '\nEND_CHANNELS\n',
    );
    const { data } = combinedEos(show, source)[0].prepare();
    expect(checkReturn(show, 'csv', source, data).issues).toHaveLength(432);
    expect(reviewDesk(show, data)).toMatchObject({ changed: 0, rows: 400 });
    expect(reviewEosTargets(show, data)).toMatchObject({ changed: 0, rows: 32 });
  });
});
