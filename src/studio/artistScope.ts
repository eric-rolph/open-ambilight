import { personalizeDirection } from './artistAssistant';
import {
  artistLimit,
  checkedSample,
  checkedSamples,
  type ArtistField,
  type ArtistSample,
} from './artistBook';
import type { Show } from './model';
import type { PixelKind } from './pixelLook';
import type { SongMap } from './songScan';

export type ArtistOrder = {
  cues: number[];
  fields: ArtistField[];
  surface?: PixelKind;
  replacePixels: boolean;
};

export const artistOrderFields: Record<ArtistField, string> = {
  palette: 'Palette',
  shape: 'Envelope',
  level: 'Light level',
  motion: 'Motion',
  width: 'Width',
  pattern: 'Pattern',
  backing: 'Backing color',
  pixelLevel: 'Pixel level',
  optic: 'Optics',
};

const controls = Object.keys(artistOrderFields) as ArtistField[];
const pixel = (key: ArtistField) => key === 'pattern' || key === 'backing' || key === 'pixelLevel';

// Snapshot data crosses the client boundary. Read only explicit JSON values
// and return fresh arrays so no client can mutate a validated selection.
function list(input: unknown, limit: number, error: string): unknown[] {
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > limit ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    Reflect.ownKeys(input).length !== input.length + 1
  )
    throw Error(error);
  const values = [];
  for (let i = 0; i < input.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(input, i);
    if (!descriptor?.enumerable || !('value' in descriptor)) throw Error(error);
    values.push(descriptor.value);
  }
  if (new Set(values).size !== values.length) throw Error(error);
  return values;
}

export function readArtistOrder(raw: unknown, show: Show): ArtistOrder {
  const invalid = 'Choose cues, fields and pixel permissions for the artist request.';
  if (!raw || typeof raw !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(raw)))
    throw Error(invalid);
  const props = new Map<string, unknown>();
  for (const key of Reflect.ownKeys(raw)) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (
      typeof key !== 'string' ||
      !['cues', 'fields', 'surface', 'replacePixels'].includes(key) ||
      !descriptor?.enumerable ||
      !('value' in descriptor)
    )
      throw Error(invalid);
    props.set(key, descriptor.value);
  }

  const cueError = 'Choose 1–48 distinct cue numbers from this show.';
  const cues = list(props.get('cues'), artistLimit, cueError)
    .map((c) => {
      if (typeof c !== 'number' || !Number.isInteger(c) || c < 1 || c > show.cues.length)
        throw Error(cueError);
      return c;
    })
    .sort((a, b) => a - b);
  const fieldError = 'Choose one or more distinct artist fields.';
  const requested = list(props.get('fields'), controls.length, fieldError);
  const fields = controls.filter((field) => requested.includes(field));
  if (fields.length !== requested.length) throw Error(fieldError);
  const replacePixels = props.get('replacePixels');
  if (typeof replacePixels !== 'boolean') throw Error('Specify whether to replace existing pixels.');
  const surface = props.get('surface');
  if (fields.some(pixel)) {
    if (surface !== 'matrix' && surface !== 'strip') throw Error('Choose a matrix or strip for pixel edits.');
    return { cues, fields, surface, replacePixels };
  }
  if (props.has('surface') || replacePixels)
    throw Error('Select pixel fields before choosing a surface or allowing replacement.');
  return { cues, fields, replacePixels };
}

export function artistOrderLabel(order: ArtistOrder): string {
  const ranges: string[] = [];
  for (let i = 0; i < order.cues.length;) {
    const start = order.cues[i++];
    while (i < order.cues.length && order.cues[i] === order.cues[i - 1] + 1) i++;
    const end = order.cues[i - 1];
    ranges.push(start === end ? String(start) : start + '–' + end);
  }
  const labels = [
    (order.cues.length === 1 ? 'Cue ' : 'Cues ') + ranges.join(', '),
    order.fields.map((field) => artistOrderFields[field]).join(', '),
  ];
  if (order.surface) {
    labels.push(order.surface === 'matrix' ? 'Matrix' : 'Strip');
    labels.push(order.replacePixels ? 'Allow pixel replacement' : 'Keep programmed pixels');
  }
  return labels.join(' · ');
}

/** Both Studio and the server derive the same commands from the operator's
 * order. Restrict votes before matching so a withheld edit cannot affect a
 * selected field, for example by shifting the palette used for contrast. */
export function planArtistOrder(
  base: Show,
  current: Show,
  samples: readonly ArtistSample[],
  order: ArtistOrder,
  prior: string,
  map?: SongMap,
): ReturnType<typeof personalizeDirection> {
  const { cues, fields, surface, replacePixels } = readArtistOrder(order, current);
  const seen = new Set<string>();
  const eligible: ArtistSample[] = [];
  const numbers: number[] = [];
  const excluded = new Set<ArtistField>();
  checkedSamples(samples).forEach(({ surface: source, edits, ...music }, index) => {
    const allowed = (Object.keys(edits) as ArtistField[]).filter((field) => {
      if (fields.includes(field) && (!pixel(field) || source === surface)) return true;
      excluded.add(field);
      return false;
    });
    if (!allowed.length) return;
    const selected = checkedSample({
      ...music,
      ...(allowed.some(pixel) && { surface }),
      edits: Object.fromEntries(
        allowed.map((field) => [
          field,
          field === 'backing' && edits[field] === 'source' ? 'follow' : edits[field],
        ]),
      ),
    });
    // Examples differing only in excluded controls have become one vote.
    // Keep its original one-based number for the operator's evidence.
    const key = JSON.stringify(selected);
    if (seen.has(key)) return;
    seen.add(key);
    eligible.push(selected);
    numbers.push(index + 1);
  });
  // One example may target a strip and another a wall. A field supplied
  // by either matching example belongs to the proposal's supported set.
  const unsupported = [...excluded].filter((field) => !eligible.some((s) => s.edits[field] !== undefined));
  if (!eligible.length) {
    const summary = 'No artist examples match the selected fields and surface.';
    return {
      changes: [],
      optics: [],
      lines: [],
      unsupported,
      surface,
      summary,
      skipped: cues.map((cue) => ({ cue, reason: summary })),
      verify() {
        throw Error(summary);
      },
    };
  }
  const result = personalizeDirection(current, eligible, cues, prior, map, base, {
    lighting: fields.some((field) => !pixel(field) && field !== 'optic'),
    optics: fields.includes('optic'),
    surface,
    replacePixels,
  });
  const changes = result.changes.map((change) => {
    if (!fields.includes(change.field) || !cues.includes(change.cue))
      throw Error('Artist adjustment outside the approved fields or cues.');
    return { ...change, examples: change.examples.map((n) => numbers[n - 1]) };
  });
  return { ...result, changes, unsupported };
}

export function checkArtistReturn(
  base: Show,
  current: Show,
  samples: readonly ArtistSample[],
  order: ArtistOrder,
  prior: string,
  map: SongMap | undefined,
  text: string,
  proposed: Show,
): void {
  const result = planArtistOrder(base, current, samples, order, prior, map);
  if (!result.lines.length) throw Error('No eligible changes for this artist request.');
  // Require the shared prefix even if dropping or rewriting it happens to
  // produce the same picture. Then compare the whole replay and ownership.
  if (text !== [prior, ...result.lines].filter(Boolean).join('\n'))
    throw Error('The returned steps differ from the approved artist request or shared draft.');
  result.verify(proposed);
}
