import { DATA_LOSS_MS, type LightingCapture, type Stream } from './lightingCapture';
import { multicastAddress, type RoutePlan } from './dmxRoutes';
import type { PatchedPort } from './routePatch';

export type Incident = 'loss' | 'stop' | 'both';
export type Drill = { primary: number; standby: number; incident: Incident };
export const phaseTimes = [0, 2000, 2000 + DATA_LOSS_MS, 6500, 8000];
export const phaseNames = {
  primary: 'Primary',
  standby: 'Standby',
  hold: 'Primary still selected',
  tie: 'Equal priority',
  none: 'No source',
};
export function drillAt(settings: Drill, ms: number): keyof typeof phaseNames {
  const { primary, standby, incident } = settings;
  if (![primary, standby].every((n) => Number.isInteger(n) && n >= 0 && n <= 200))
    throw Error('Use whole priority values from 0 through 200.');
  if (!Number.isFinite(ms) || ms < 0 || ms > phaseTimes[4]) throw Error('Invalid rehearsal time.');
  const dropout = ms >= phaseTimes[1] && ms < phaseTimes[3];
  const eligible = !dropout || (incident !== 'stop' && ms < phaseTimes[2]);
  const backup = incident !== 'both' || eligible;
  if (!eligible) return backup ? 'standby' : 'none';
  if (primary === standby) return 'tie';
  if (standby > primary) return 'standby';
  return dropout ? 'hold' : 'primary';
}
export function drillPhases(settings: Drill) {
  return phaseTimes
    .slice(0, -1)
    .map((start, i) => ({ start, end: phaseTimes[i + 1], state: drillAt(settings, start) }));
}

export function compareDestinations(ports: PatchedPort[], plan?: RoutePlan, capture?: LightingCapture) {
  const streamIndex = new Map<string, Stream[]>(),
    portIndex = new Map(ports.map((p) => [p.universe, p]));
  const key = (protocol: string, ip: string, u: number) => protocol + '/' + ip + '/' + u;
  for (const stream of capture?.streams ?? []) {
    const k = key(stream.protocol, stream.to, stream.universe);
    if (!streamIndex.has(k)) streamIndex.set(k, []);
    streamIndex.get(k)!.push(stream);
  }
  const responses = new Map<string, Set<number>>();
  for (const node of capture?.nodes ?? []) {
    if (!responses.has(node.ip)) responses.set(node.ip, new Set());
    for (const p of node.ports) if (!p.sacn) responses.get(node.ip)!.add(p.address);
  }
  const targets = [];
  const coverage = new Set<number>();
  for (const route of plan?.routes ?? []) {
    const { protocol } = route;
    for (let u = route.first; u <= route.last; u++) {
      const port = portIndex.get(u);
      if (!port) continue;
      coverage.add(u);
      const address = route.start + u - route.first;
      const ip = route.ip === 'multicast' ? multicastAddress(address) : route.ip;
      const required = port.pieces.reduce((n, p) => Math.max(n, p.last), 0);
      const streams = streamIndex.get(key(protocol, ip, address)) ?? [];
      const active = streams.filter((s) => !s.stale);
      const findings: string[] = [];
      const node = responses.get(ip);
      if (capture && protocol === 'artnet' && node && !node.has(address))
        findings.push('No matching Art-Net port in observed replies');
      if (capture && !streams.length) findings.push('No direct data in file');
      else if (streams.length && !active.length) findings.push('All streams ended or timed out');
      const short = streams.filter((s) => s.shortest < required);
      if (short.length) findings.push('Packet ends before slot ' + required);
      if (streams.some((s) => s.discontinuities)) findings.push('Sequence discontinuity');
      if (streams.some((s) => s.unresolved)) findings.push('Unpaired sync request');
      if (protocol === 'artnet' && active.length > 1) findings.push('Multiple Art-Net senders');
      let candidate: string | undefined;
      if (protocol === 'sacn' && active.length) {
        const top = active.reduce((v, s) => Math.max(v, s.priority!), 0);
        const leaders = active.filter((s) => s.priority === top);
        if (leaders.length === 1) candidate = leaders[0].name + ' · ' + top;
        else findings.push('Priority tie at ' + top);
        if (streams.some((s) => s.maxGap >= DATA_LOSS_MS)) findings.push('Source gap ≥ 2.5 s');
      }
      targets.push({
        universe: u,
        address,
        ip,
        protocol,
        required,
        fixtures: port.pieces.length,
        streams: streams.length,
        candidate,
        findings,
      });
    }
  }
  return { targets, missing: ports.filter((p) => !coverage.has(p.universe)).map((p) => p.universe) };
}
