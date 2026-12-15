import { validateGraph, type Graph } from './graph';
import { decodeGesture, maxGestureBytes, type GestureTake } from './gestures';
import { checkedMorph, type Morph } from './morph';
import { decode, encode, type Lane, type Surface, type Zone } from './routes';
export type Routing = { lanes: Lane[]; graph?: Graph };
export type SignalSession = Routing & { morph?: Morph; take?: GestureTake; replay?: boolean };
export const sessionBytes = maxGestureBytes + 131072;
const schema = 'open-ambilight/signals-2';
export function encodeSession(surface: Surface, session: SignalSession) {
  const { lanes, graph, morph, take, replay } = session;
  return JSON.stringify({ schema, surface, lanes, graph, morph, take, replay: !!take && !!replay });
}
export function decodeSession(text: string, surface: Surface, available: Zone[]): SignalSession {
  if (text.length > sessionBytes) throw Error('Choose a smaller Signals session.');
  const x = JSON.parse(text);
  if (x?.schema === 'open-ambilight/signals-1') {
    const lanes = decode(text, surface);
    if (lanes.some((l) => !available.includes(l.zone)))
      throw Error('A route needs a group missing from this stage.');
    return { lanes };
  }
  if (
    x?.schema !== schema ||
    x.surface !== surface ||
    typeof x.replay !== 'boolean' ||
    (x.replay && !x.take) ||
    Object.keys(x).some(
      (k) => !['schema', 'surface', 'lanes', 'graph', 'morph', 'take', 'replay'].includes(k),
    )
  )
    throw Error('Choose a Signals session for this workspace.');
  const lanes = decode(encode(surface, x.lanes), surface);
  if (lanes.some((l) => !available.includes(l.zone)))
    throw Error('This stage is missing a group in the file.');
  const graph = 'graph' in x ? validateGraph(x.graph, lanes.length) : undefined;
  const morph = 'morph' in x ? checkedMorph(x.morph, surface, available) : undefined;
  const take = 'take' in x ? decodeGesture(JSON.stringify(x.take), surface, available) : undefined;
  return { lanes, graph, morph, take, replay: x.replay };
}
