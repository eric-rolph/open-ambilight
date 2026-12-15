/** Offline destination plan. Only the bridge opens sockets, from its own local copy. */
export interface DmxRoute {
  protocol: 'artnet' | 'sacn';
  ip: string;
  first: number;
  last: number;
  start: number;
}

export interface RoutePlan {
  version: 1;
  routes: DmxRoute[];
}

const planKeys = ['version', 'routes'];
const routeKeys = ['protocol', 'ip', 'first', 'last', 'start'];

function exactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isDestination(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 15) return false;
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^(0|[1-9][0-9]{0,2})$/.test(p) || Number(p) > 255))
    return false;
  const [a, , , d] = parts.map(Number);
  return a >= 1 && a <= 223 && d >= 1 && d <= 254;
}

function inRange(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}

/** Validate and return an independent copy with a stable order for comparing bridge and operator files. */
export function validateRoutePlan(value: unknown): RoutePlan {
  if (!exactKeys(value, planKeys) || value.version !== 1 || !Array.isArray(value.routes))
    throw Error('Expected a version 1 route plan with only version and routes.');
  if (value.routes.length < 1 || value.routes.length > 128) throw Error('Use 1 to 128 routes in each plan.');

  const routes: DmxRoute[] = [];
  let count = 0;
  for (const row of value.routes) {
    const label = `Route ${routes.length + 1}`;
    if (!exactKeys(row, routeKeys))
      throw Error(`${label} must contain only protocol, ip, first, last and start.`);
    const { protocol, ip, first, last, start } = row;
    if (protocol !== 'artnet' && protocol !== 'sacn')
      throw Error(`${label} needs protocol “artnet” or “sacn”.`);
    if (!isDestination(ip))
      throw Error(`${label} needs an IPv4 address with first octet 1–223 and last octet 1–254.`);
    if (!inRange(first, 1, 32768) || !inRange(last, first, 32768))
      throw Error(`${label} needs an ascending Studio range from U1 through U32768.`);

    const span = last - first;
    const art = protocol === 'artnet';
    if (!inRange(start, art ? 0 : 1, (art ? 32767 : 63999) - span))
      throw Error(`${label} must fit within ${art ? 'Art-Net 0–32767' : 'sACN 1–63999'}.`);
    count += span + 1;
    if (count > 4096)
      throw Error(`${label} exceeds the plan limit of 4096 output universes including mirrors.`);

    for (const [i, other] of routes.entries()) {
      if (other.protocol !== protocol || other.ip !== ip) continue;
      if (first <= other.last && last >= other.first)
        throw Error(`${label} overlaps the Studio range of route ${i + 1} on the same destination.`);
      if (start <= other.start + other.last - other.first && start + span >= other.start)
        throw Error(`${label} overlaps the output range of route ${i + 1} on the same destination.`);
    }
    routes.push({ protocol, ip, first, last, start });
  }
  return { version: 1, routes };
}

export function parseRoutePlan(text: string): RoutePlan {
  if (text.length > 65536 || new TextEncoder().encode(text).length > 65536)
    throw Error('Choose a route plan of 64 KiB or less.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error('Choose a valid UTF-8 JSON route plan.');
  }
  const plan = validateRoutePlan(data);

  // JSON.parse collapses repeated keys and converts 1.0 and 1e0 to integers.
  // Count all field separators outside strings against the exact, validated shape.
  const syntax = text.replace(/"(?:[^"\\]|\\.)*"/g, '');
  if (syntax.split(':').length - 1 !== planKeys.length + plan.routes.length * routeKeys.length)
    throw Error('Remove duplicate keys from the route plan.');
  if (/[.eE]/.test(syntax)) throw Error('Use integer notation for all route plan numbers.');
  return plan;
}

/** Count only occupied Studio universes, including each configured copy on a different endpoint. */
export function routeCoverage(plan: RoutePlan, universes: readonly number[]) {
  const missing: number[] = [];
  const mirrored: number[] = [];
  const used = plan.routes.map(() => 0);
  let packets = 0;
  for (const universe of new Set(universes)) {
    let copies = 0;
    for (let i = 0; i < plan.routes.length; i++) {
      const row = plan.routes[i];
      if (universe >= row.first && universe <= row.last) {
        used[i]++;
        copies++;
      }
    }
    if (!copies) missing.push(universe);
    if (copies > 1) mirrored.push(universe);
    packets += copies;
  }
  return { missing, mirrored, packets, used };
}

type BridgeCapabilities = {
  outputs?: unknown;
  usbUniverse?: unknown;
  maxUniverse?: unknown;
  maxUniverses?: unknown;
  holdMask?: unknown;
  atmosphere?: unknown;
};

/** Shared by Studio and the standalone player. A USB session pins one specific
 * universe, even when the first frame arrives after a patch edit. */
export function checkRouteHandshake(
  version: unknown,
  actual: unknown,
  expected: RoutePlan | undefined,
  universes: readonly number[],
  bridge?: BridgeCapabilities,
): number | undefined {
  if (bridge) {
    const { outputs, usbUniverse: u } = bridge;
    if (!Array.isArray(outputs) || !outputs.length) throw Error('Missing Studio DMX outputs.');
    if (u !== undefined) {
      if (
        version !== 1 || actual !== undefined || expected !== undefined ||
        typeof u !== 'number' || !Number.isInteger(u) || u < 1 || u > 32768 ||
        bridge.maxUniverse !== u || bridge.maxUniverses !== 1 || bridge.holdMask !== true ||
        bridge.atmosphere !== undefined || outputs.length !== 1 || outputs[0] !== 'ENTTEC DMX USB Pro · U' + u
      ) throw Error('Check the dedicated DMX USB Pro configuration on the bridge.');
      if (universes.length !== 1 || universes[0] !== u)
        throw Error('DMX USB Pro requires a patch occupying only U' + u + '. Check --dmx-usb-universe.');
      return u;
    }
    if (outputs.some((v) => v !== 'Art-Net' && v !== 'sACN'))
      throw Error('Unsupported Studio DMX output.');
  }
  if (version === 1) {
    if (actual !== undefined || expected !== undefined)
      throw Error('This bridge does not support a route plan. Start it with --studio-routes.');
    return;
  }
  if (version !== 2) throw Error('This bridge does not support Studio DMX.');
  if (expected === undefined) throw Error('Review the route plan for this bridge before connecting.');
  if (actual === undefined) throw Error('The bridge did not supply its route plan. Check --studio-routes.');
  const plan = validateRoutePlan(expected);
  if (JSON.stringify(validateRoutePlan(actual)) !== JSON.stringify(plan))
    throw Error('The bridge route plan differs from the reviewed file. Check both copies.');
  const { missing } = routeCoverage(plan, universes);
  if (missing.length) throw Error(`No route for Studio U${missing[0]}. Cover every patched universe.`);
}
