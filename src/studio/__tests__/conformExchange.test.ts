import { expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { productionNightfall } from '../nightfallRig';
import { productionZip } from '../bundle';
import { reviewMidi } from '../midiExchange';
import { inspectExchange } from '../fileExchange';
const source = productionNightfall(false, 'redrocks');

it('bundles a Max cue check with a marker-only SMF and no device wiring', () => {
  const zip = unzipSync(productionZip(source));
  expect(reviewMidi(source, zip['music/cues.mid'])).toMatchObject({ changed: 0, rows: 32 });
  const raw = strFromU8(zip['music/Cue monitor.maxpat']);
  type Box = { id: string; text: string; maxclass: string; numinlets: number; numoutlets: number };
  type Wire = { source: [string, number]; destination: [string, number] };
  const { patcher }: { patcher: { boxes: { box: Box }[]; lines: { patchline: Wire }[] } } = JSON.parse(raw);
  const boxes = patcher.boxes.map(({ box }) => box);
  const wires = patcher.lines.map(({ patchline }) => patchline);
  const seq = boxes.find((b) => b.text === 'seq cues.mid')!;
  expect(boxes.filter((b) => b.maxclass === 'newobj').map((b) => b.text)).toEqual([
    'seq cues.mid',
    'route meta',
    'route marker cuepoint',
    't b s',
    'i 0',
    '+ 1',
    'prepend set',
    'prepend set',
  ]);
  expect(boxes.some((b) => b.text === 'Received  /  32')).toBe(true);
  const ports = new Map<string, { numinlets: number; numoutlets: number }>(boxes.map((b) => [b.id, b]));
  expect(ports.size).toBe(boxes.length);
  for (const {
    source: [a, out],
    destination: [b, input],
  } of wires) {
    expect(out).toBeLessThan(ports.get(a)!.numoutlets);
    expect(input).toBeLessThan(ports.get(b)!.numinlets);
    if (a === seq.id) expect(out).toBe(2);
  }
  expect(wires.filter((w) => w.destination[0] === seq.id)).toHaveLength(3);
});

it('keeps the real patch available even when a separate cue section fails', async () => {
  const file = new File(
    [
      'START_TARGETS\nLABEL\nCue\nEND_TARGETS\nSTART_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n1,Unit,1\nEND_CHANNELS\n',
    ],
    'example.csv',
  );
  const data = await inspectExchange(source, file);
  if (typeof data === 'string') throw Error('Expected review.');
  expect(data.title).toContain('patch');
  expect(data.warnings[0]).toContain('Cue lists unavailable');
  expect(data.inventory).toHaveLength(1);
});
