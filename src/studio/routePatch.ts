import { type DmxRoute, type RoutePlan, multicastAddress, validateRoutePlan } from './dmxRoutes';
import type { Patch } from './patch';
import { parameterCount } from './dmxParameters';

/** Pack occupied universes in patch order, splitting rows at gaps and node boundaries. */
export function distributeRoutes(
  universes: readonly number[],
  protocol: DmxRoute['protocol'],
  firstIp: string,
  ports: number,
  start: number,
): RoutePlan {
  if (!universes.length) throw Error('Patch at least one universe first.');
  if (!Number.isInteger(ports) || ports < 1 || ports > 4096) throw Error('Use 1 to 4096 universes per node.');
  // Validate the origin before incrementing it. Never roll into a different address block.
  validateRoutePlan({ version: 1, routes: [{ protocol, ip: firstIp, first: 1, last: 1, start }] });
  const prefix = firstIp.slice(0, firstIp.lastIndexOf('.') + 1);
  const suffix = Number(firstIp.slice(prefix.length));
  if (suffix + Math.floor((universes.length - 1) / ports) > 254)
    throw Error('The last node would exceed .254. Choose a lower address or more universes per node.');
  const routes: DmxRoute[] = [];
  for (const [i, u] of universes.entries()) {
    const node = Math.floor(i / ports),
      offset = i % ports;
    const prev = routes.at(-1);
    if (prev && offset && prev.last + 1 === u) prev.last = u;
    else routes.push({ protocol, ip: prefix + (suffix + node), first: u, last: u, start: start + offset });
  }
  return validateRoutePlan({ version: 1, routes });
}

export interface PatchedPort {
  universe: number;
  slots: number;
  pieces: { name: string; first: number; last: number }[];
}
export function patchPorts(patch: Patch): PatchedPort[] {
  const index = new Map<number, PatchedPort>(
    patch.universes.map((universe) => [universe, { universe, slots: 0, pieces: [] }]),
  );
  for (const row of patch.rows) {
    const width = row.channels / (row.custom ? 1 : row.fixture.ledCount);
    for (const span of row.spans) {
      const port = index.get(span.universe);
      if (!port) continue;
      const n = width * span.count;
      port.slots += n;
      port.pieces.push({ name: row.fixture.name || row.id, first: span.channel, last: span.channel + n - 1 });
    }
  }
  for (const port of index.values()) port.pieces.sort((a, b) => a.first - b.first);
  return [...index.values()];
}

export function portParameters(patch: Patch) {
  const counts = new Map<number, number>();
  for (const row of patch.rows) {
    for (const { universe, count } of row.spans) {
      // Custom modes always occupy a single span.
      const amount = row.custom ? parameterCount(row) : (parameterCount(row) / row.fixture.ledCount) * count;
      counts.set(universe, (counts.get(universe) ?? 0) + amount);
    }
  }
  return counts;
}

export const routeLabels = { artnet: 'Art-Net', sacn: 'sACN' };
export function targetsFor(plan: RoutePlan, u: number) {
  return plan.routes.flatMap((r, i) =>
    u < r.first || u > r.last
      ? []
      : [{ number: i + 1, protocol: routeLabels[r.protocol], ip: r.ip === 'multicast' ? multicastAddress(r.start + u - r.first) : r.ip, output: r.start + u - r.first }],
  );
}
export function routeWorksheet(plan: RoutePlan, ports: PatchedPort[]): string {
  const result = [
    'Studio universe,Fixture count,Occupied slots,Route,Protocol,Destination IPv4,Output universe',
  ];
  for (const { universe, pieces, slots } of ports) {
    const targets = targetsFor(plan, universe);
    if (!targets.length) throw Error('Missing route for U' + universe + '.');
    for (const target of targets)
      result.push(
        [universe, pieces.length, slots, target.number, target.protocol, target.ip, target.output].join(','),
      );
  }
  return result.join('\r\n') + '\r\n';
}
