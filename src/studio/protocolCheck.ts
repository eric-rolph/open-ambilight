import { children, readScene } from './mvr';
import { type Show } from './model';
import { encodeMSC, readMSCCommand, validMSCList } from './msc';
import { callNumber, validateCallNumbers } from './callNumbers';
import { ArtClock } from './artTimeCode';
import { MtcReader } from './mtc';
import { formatCode, fps, framesPerDay } from './timecode';
import { supported, timePackets } from './clockWire';
export { timePackets } from './clockWire';
import { ltcWav, inspectLtc } from './ltc';
import { getClock } from './syncClock';
import { buildPatch } from './patch';
import type { RoutePlan } from './dmxRoutes';

function vlq(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 0xfffffff) throw Error('MIDI delta out of range.');
  const out = [value & 127];
  for (let n = value >>> 7; n; n >>>= 7) out.unshift((n & 127) | 128);
  return out;
}

/** Type 0 SMF. 1,000 ticks per quarter at 60 BPM gives one millisecond per tick.
 * Track starts at elapsed zero. Markers and directed GO use the same cue label. */
export function cueMidi(show: Show, device: number, list: string) {
  if (!show.cues.length || !validMSCList(list)) throw Error('Select a cue list with a valid address.');
  validateCallNumbers(show.cues);
  const data = [0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40];
  let at = 0;
  for (const [i, cue] of show.cues.entries()) {
    const event = encodeMSC(i, device, list, 1, cue);
    const time = Math.round(cue.time * 1000);
    const marker = new TextEncoder().encode(callNumber(cue, i) + ' ' + cue.name);
    data.push(
      ...vlq(time - at),
      255,
      6,
      ...vlq(marker.length),
      ...marker,
      0,
      240,
      ...vlq(event.length - 1),
      ...event.slice(1),
    );
    at = time;
  }
  data.push(...vlq(Math.round(show.duration * 1000) - at), 255, 47, 0);
  const file = new Uint8Array(22 + data.length);
  file.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 3, 232, 77, 84, 114, 107]);
  new DataView(file.buffer).setUint32(18, data.length);
  file.set(data, 22);
  return file;
}

export async function checkClocks(show: Show, device: number, list: string) {
  const { rate, origin } = getClock(show);
  const cases = supported.filter((r) => r === rate);
  const results = [];
  for (const [i, q] of show.cues.entries()) {
    const decoded = readMSCCommand(encodeMSC(i, device, list, 1, q), device, show.cues, list);
    if (decoded?.cue !== i || decoded.command !== 'go') throw Error('MSC address mismatch at ' + q.name);
  }
  results.push(
    show.cues.length + ' MSC GO messages decoded for device ' + device + (list ? ' · list ' + list : ''),
  );
  const length = Math.ceil(fps(rate) * 2);
  const sample = await inspectLtc(ltcWav(origin, length, rate), rate);
  if (sample.count < length - 3 || sample.breaks) throw Error('LTC decoding lost a frame.');
  results.push(sample.count + ' consecutive LTC labels at ' + rate + ' fps');
  if (!cases.length) results.push('MTC and ArtTimeCode skipped. This rate has no matching wire label.');
  for (const r of cases) {
    const host = '127.0.0.1';
    const clock = new ArtClock({
      version: 1,
      protocol: 'artnet',
      bind: host,
      source: host,
      stream: 1,
      rate: r,
      start: formatCode(origin, r),
    });
    const midi = new MtcReader(device);
    const step = 1000 / fps(r);
    const start = timePackets(r, origin, device, 1);
    const locate = midi.push(start.locate, 0);
    if (!locate || Math.abs(locate.seconds - origin / fps(r)) > 0.00001)
      throw Error('MTC locate disagrees with show origin.');
    for (let i = 0; i < length; i++) {
      const now = i * step;
      const { art, quarter } = timePackets(r, origin + i, device, 1);
      clock.receive(art, host, now);
      if (i % 2 === 0)
        quarter.forEach((part, j) => {
          const result = midi.push(part, now + (j * step) / 4);
          if (
            j === 7 &&
            (!result || Math.abs(result.seconds - ((origin + i + 2) % framesPerDay(r)) / fps(r)) > 0.00001)
          )
            throw Error('MTC quarter-frame mismatch.');
        });
    }
    const report = clock.sample((length - 1) * step);
    if (!report.locked || report.rejected || report.code !== formatCode(origin + length - 1, r))
      throw Error('ArtTimeCode lock failed.');
    results.push('MTC locate and ' + Math.ceil(length / 2) + ' quarter-frame cycles verified');
    results.push(report.accepted + ' ArtTimeCode labels verified through ' + report.code);
  }
  return results;
}

type Line = { label: string; detail: string; issue?: boolean };
const integer = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;
function word(v: unknown, fallback = '') {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v !== 'string' || v.length > 1024 || /[\0-\x1f]/.test(v))
    throw Error('Invalid text in inventory.');
  return v;
}
function rows(value: unknown, max: number): Record<string, unknown>[] {
  if (
    !Array.isArray(value) ||
    value.length > max ||
    value.some((x) => !x || typeof x !== 'object' || Array.isArray(x))
  )
    throw Error('Invalid inventory list.');
  return value;
}
function ip(value: unknown) {
  const host = word(value);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.split('.').some((n) => +n > 255 || String(+n) !== n))
    throw Error('Invalid inventory address.');
  return host;
}

// E1.20 A-13 and A-14. Keep unknown or manufacturer-specific codes visible.
const units = [
  '',
  '°C',
  'V DC',
  'V AC peak',
  'V AC RMS',
  'A DC',
  'A AC peak',
  'A AC RMS',
  'Hz',
  'Ω',
  'W',
  'kg',
  'm',
  'm²',
  'm³',
  'kg/m³',
  'm/s',
  'm/s²',
  'N',
  'J',
  'Pa',
  's',
  '°',
  'sr',
  'cd',
  'lm',
  'lx',
  'IRE',
  'B',
];
export function sensorMeasure(unitCode: number, code: number) {
  const power = [0, 1, 2, 3, 6, 9, 12, 15, 18, 21, 24];
  const exponent = code <= 10 ? -power[code] : code >= 17 ? power[code - 16] : undefined;
  const unit = units[unitCode] ?? 'unit ' + unitCode;
  return (value: unknown) => {
    if (!integer(value, -32768, 32767)) throw Error('Invalid RDM value.');
    const amount =
      exponent === undefined ? value + ' (prefix ' + code + ')' : Number(value + 'e' + exponent);
    return (amount + ' ' + unit).trim();
  };
}
function readingLines(row: Record<string, unknown>, lines: Line[]) {
  const readings = rows(row.readings ?? [], 8);
  const seen = new Set<number>();
  for (const s of readings) {
    if (
      lines.length >= 24000 ||
      !integer(row.sensors, 1, 255) ||
      !integer(s.number, 0, row.sensors - 1) ||
      seen.has(s.number) ||
      !integer(s.unit, 0, 255) ||
      !integer(s.prefix, 0, 255) ||
      !integer(s.value, -32768, 32767)
    )
      throw Error('Invalid RDM reading.');
    seen.add(s.number);
    const low = s.normalMin,
      high = s.normalMax;
    if (
      (low !== null && !integer(low, -32768, 32767)) ||
      (high !== null && !integer(high, -32768, 32767)) ||
      (low !== null && high !== null && low > high)
    )
      throw Error('Invalid RDM normal range.');
    const outside = (low !== null && s.value < Number(low)) || (high !== null && s.value > Number(high));
    const measure = sensorMeasure(s.unit, s.prefix);
    const details = [measure(s.value)];
    if (low !== null) details.push('Normal min ' + measure(low));
    if (high !== null) details.push('Normal max ' + measure(high));
    if (outside) details.push('Outside reported range');
    if (s.lowest !== undefined || s.highest !== undefined)
      details.push('Observed ' + measure(s.lowest) + ' to ' + measure(s.highest));
    if (s.recorded !== undefined) details.push('Recorded ' + measure(s.recorded));
    if (s.sampledAt) details.push(word(s.sampledAt));
    lines.push({
      label: [word(row.uid), 'Sensor ' + s.number, word(s.description)].filter(Boolean).join(' · '),
      detail: details.join(' · '),
      issue: outside,
    });
  }
  return readings.length;
}

function modeDetails(row: Record<string, unknown>, parts: string[]) {
  const counters = [
    [0x400, 'deviceHours', 'Device hours'],
    [0x401, 'lampHours', 'Lamp hours'],
    [0x402, 'lampStrikes', 'Lamp strikes'],
    [0x405, 'powerCycles', 'Power cycles'],
  ] as const;
  const pids = row.supportedParameters;
  if (pids !== undefined) {
    if (!Array.isArray(pids) || pids.length > 1024 || new Set(pids).size !== pids.length ||
        pids.some(pid => !integer(pid, 0, 65535))) throw Error('Invalid RDM parameter list.');
    parts.push(pids.length + ' advertised PIDs' + (pids.length ?
      ' · ' + pids.slice(0,16).map(pid=>'0x'+pid.toString(16).toUpperCase().padStart(4,'0')).join(' ') +
      (pids.length > 16 ? ' …' : '') : ''));
  }
  for (const [pid, key, title] of counters) {
    if (row[key] === undefined) continue;
    if (!Array.isArray(pids) || !pids.includes(pid) || !integer(row[key], 0, 0xffffffff))
      throw Error('Invalid RDM service counter.');
    parts.push(title + ' ' + row[key]);
  }
  if (integer(row.personality, 1, 255))
    parts.push(('Personality ' + row.personality + ' ' + word(row.personalityLabel)).trim());
  if (row.softwareLabel) parts.push('Firmware ' + word(row.softwareLabel));
  if (row.personalitySlots === undefined) return false;
  if (!integer(row.personalitySlots, 0, 512)) throw Error('Invalid personality footprint.');
  if (row.personalitySlots === row.footprint) return false;
  parts.push('Personality reports ' + row.personalitySlots + ' slots · Footprints disagree');
  return true;
}

function rptDetails(row: Record<string, unknown>) {
  const parts = [word(row.uid), word(row.label), word(row.manufacturer), word(row.model)];
  if (integer(row.startAddress, 1, 512) && integer(row.footprint, 1, 513 - row.startAddress))
    parts.push('ch ' + row.startAddress + '–' + (row.startAddress + row.footprint - 1));
  const issue = modeDetails(row, parts);
  if (integer(row.sensors, 0, 255)) parts.push(row.sensors + ' sensors reported');
  return { detail: parts.filter(Boolean).join(' · '), issue };
}

export function inspectInventory(show: Show, raw: string, plan?: RoutePlan) {
  let samples = 0,
    rptDevices = 0,
    downstream = 0;
  if (raw.length > 8 * 1024 * 1024) throw Error('Choose a report up to 8 MiB.');
  const data = JSON.parse(raw);
  const lines: Line[] = [];
  if (
    data?.schema === 'open-ambilight/idn-hello-1' &&
    typeof data.simulation === 'boolean' &&
    data.flags &&
    typeof data.flags === 'object' &&
    !Array.isArray(data.flags)
  ) {
    const flags = ['malfunction', 'offline', 'excluded', 'occupied', 'realtime'];
    if (flags.some((k) => typeof data.flags[k] !== 'boolean') || !word(data.unitId) || !word(data.version))
      throw Error('Check the IDN-Hello flags and unit identity.');
    lines.push({
      label: word(data.hostName, 'IDN peer') + ' · ' + ip(data.peer),
      detail:
        word(data.unitId) +
        ' · IDN ' +
        word(data.version) +
        ' · ' +
        (flags.filter((k) => data.flags[k]).join(', ') || 'No flags set'),
      issue: flags.slice(0, 4).some((k) => data.flags[k]),
    });
    if (data.serviceMap === undefined)
      return { simulated: data.simulation, summary: 'IDN-Hello identification only', lines };
    const relays = rows(data.serviceMap?.relays, 255), services = rows(data.serviceMap?.services, 255);
    const via = new Map<number,string>(), ids = new Set<number>(), defaults = new Set<number>();
    const title = (v:unknown) => {
      if (typeof v !== 'string' || new TextEncoder().encode(v).length > 20)
        throw Error('Invalid IDN service name.');
      return word(v, 'Unnamed');
    };
    for (const {relay,name} of relays) {
      if (!integer(relay,1,255) || via.has(relay)) throw Error('Invalid IDN relay.');
      via.set(relay,title(name));
      lines.push({label:'Relay '+relay,detail:title(name)});
    }
    for (const entry of services) {
      const {id,type,relay,name} = entry;
      if (!integer(id,1,255) || ids.has(id) || !integer(type,0,255) || !integer(relay,0,255) ||
          (relay && !via.has(relay)) || typeof entry.default !== 'boolean' ||
          (entry.default && defaults.has(type))) throw Error('Invalid IDN service route.');
      if(entry.default) defaults.add(type);
      ids.add(id);
      lines.push({label:'Service '+id+' · '+title(name),
        detail:'Type '+type+(entry.default?' · Default':'')+(relay?' · Relay '+relay+' · '+via.get(relay):' · Local'),
        issue:type===0});
    }
    return {simulated:data.simulation,summary:'IDN-Hello · '+services.length+' services · '+relays.length+' relays',lines};
  }
  if (
    data?.schema !== 'open-ambilight/discovery-1' ||
    typeof data.simulated !== 'boolean' ||
    !Array.isArray(data.warnings) ||
    data.warnings.length > 4096
  )
    throw Error('Choose a discovery or IDN-Hello JSON report.');
  const nodes = rows(data.nodes, 1024),
    fixtures = rows(data.fixtures, 4096),
    brokers = rows(data.brokers, 64);
  for (const warning of data.warnings) lines.push({ label: 'Review', detail: word(warning), issue: true });
  for (const n of nodes) {
    const ports = rows(n.ports, 4);
    if (ports.some((p) => !integer(p.address, 0, 32767))) throw Error('Invalid Art-Net port.');
    lines.push({
      label: word(n.name, 'Node') + ' · ' + ip(n.ip),
      detail:
        ports
          .map(
            (p) =>
              (p.sacn ? 'sACN ' : 'Art-Net ') +
              p.address +
              (p.rdm ? ' · RDM' : '') +
              (p.merging ? ' · merge' : '') +
              (p.short ? ' · short' : ''),
          )
          .join(' / ') || 'No output ports',
      issue: ports.some((p) => p.short === true),
    });
  }
  const patch = buildPatch(show.fixtures);
  const index = new Map(
    patch.rows.flatMap((r) => r.spans.map((s) => [s.universe + '/' + s.channel, r] as const)),
  );
  // Only retain ranges. A full report can occupy over two million slots.
  const ranges = new Map<string, { start: number; end: number; line: Line }[]>();
  for (const f of fixtures) {
    if (!integer(f.universe, 0, 32767) || !word(f.uid)) throw Error('Invalid RDM port or UID.');
    const host = ip(f.ip);
    const route = plan?.routes.find(
      (r) =>
        r.protocol === 'artnet' &&
        r.ip === host &&
        r.start <= Number(f.universe) &&
        r.start + r.last - r.first >= Number(f.universe),
    );
    const u = route ? route.first + f.universe - route.start : undefined;
    const start = f.startAddress;
    const foot = f.footprint;
    const label = [word(f.label, word(f.model, 'RDM fixture')), word(f.uid)].join(' · ');
    const details = [
      host + ' / Art-Net ' + f.universe,
      [word(f.manufacturer), word(f.model)].filter(Boolean).join(' '),
    ];
    let issue = true;
    if (!integer(start, 1, 512) || !integer(foot, 1, 513 - start)) details.push('No complete DMX footprint');
    else {
      details.push('ch ' + start + '–' + (start + foot - 1));
      const match = u ? index.get(u + '/' + start) : undefined;
      if (!patch.valid) details.push('Resolve patch errors first');
      else if (!u) details.push(plan ? 'No matching route' : 'Review a route plan to compare');
      else if (!match) details.push('U' + u + ' · No matching fixture start');
      else {
        const mode = match.fixture.personality;
        const same = match.channels === foot && match.spans.length === 1;
        const identity =
          !!mode &&
          mode.name.toLowerCase() === word(f.model).toLowerCase() &&
          mode.manufacturer.toLowerCase() === word(f.manufacturer).toLowerCase();
        details.push(
          'U' + u + ' · ' + match.fixture.name,
          same ? 'Footprint agrees' : 'Expected ' + match.channels + ' slots',
          identity ? 'Names agree · Check mode' : 'Check manufacturer and model',
          mode && f.personalityLabel ? 'Studio mode ' + mode.mode : '',
        );
        issue = !same || !identity;
      }
    }
    issue = modeDetails(f, details) || issue;
    if (integer(f.sensors, 0, 255)) details.push(f.sensors + ' sensors reported');
    const line = { label, detail: details.filter(Boolean).join(' · '), issue };
    if (integer(start, 1, 512) && integer(foot, 1, 513 - start)) {
      const port = host + '/' + f.universe;
      const group = ranges.get(port) ?? [];
      group.push({ start, end: start + foot, line });
      ranges.set(port, group);
    }
    lines.push(line);
    samples += readingLines(f, lines);
  }
  for (const group of ranges.values()) {
    group.sort((a, b) => a.start - b.start);
    let furthest = group[0];
    for (const current of group.slice(1)) {
      if (current.start < furthest.end) {
        for (const entry of [current.line, furthest.line]) {
          if (!entry.detail.endsWith('Address conflict')) entry.detail += ' · Address conflict';
          entry.issue = true;
        }
      }
      if (current.end > furthest.end) furthest = current;
    }
  }
  const count = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's');
  const scopes = new Map<string, Set<string>>();
  const idKey = (key:string) => key.replace(/[-:]/g, '').toUpperCase();
  for (const b of brokers) {
    const scope = word(b.scope,'default'), id = idKey(word(b.cid));
    if (id) {
      const entries = scopes.get(scope) ?? new Set<string>();
      entries.add(id);
      scopes.set(scope, entries);
    }
  }
  function mark(line:Line, reason:string) {
    if (!line.detail.includes(reason)) line.detail += ' · ' + reason;
    line.issue = true;
  }
  function remember(map:Map<string, Line>, id:string, line:Line, reason:string) {
    if (!id) return;
    const prior = map.get(id);
    if (prior) { mark(line,reason); mark(prior,reason); }
    else map.set(id,line);
  }
  function counter(key:unknown) {
    if (key == null) return '';
    if (!integer(key,0,0xffffffff)) throw Error('Invalid RPT list change counter.');
    return ' · Revision ' + key;
  }
  for (const b of brokers) {
    if (!integer(b.port, 1, 65535)) throw Error('Invalid broker port.');
    const addresses = b.addresses ?? [];
    if (!Array.isArray(addresses) || addresses.length > 256) throw Error('Invalid broker addresses.');
    const identity = [
      ...new Set([word(b.host), ...addresses.map(ip)]),
      String(b.port),
      word(b.scope, 'default'),
      word(b.manufacturer),
      word(b.model),
      word(b.uid),
      word(b.cid),
    ];
    const clients = rows(b.clients ?? [],4096);
    identity.push(b.clients==null ? 'Client list unavailable' : count(clients.length,'client'));
    const multiple = (scopes.get(word(b.scope,'default'))?.size ?? 0) > 1;
    if (multiple) identity.push('Multiple broker identities in this scope');
    lines.push({
      label: word(b.name, 'RDMnet broker'),
      detail: identity.filter(Boolean).join(' · '),
      issue: multiple,
    });
    const cids=new Map<string,Line>();
    for (const c of clients) {
      if (lines.length >= 24000) throw Error('Too many client records.');
      const client = rptDetails(c);
      const endpoints = rows(c.endpoints ?? [], 4096);
      const fields = [client.detail, word(c.cid)];
      if (word(c.bindingCid)) fields.push('Binding ' + word(c.bindingCid));
      if (c.role === 'device') {
        rptDevices++;
        fields.push((c.endpoints == null ? 'Endpoint list unavailable' : count(endpoints.length, 'endpoint'))+counter(c.endpointChange));
      }
      lines.push({
        label: 'RPT ' + word(c.role),
        detail: fields.filter(Boolean).join(' · '),
        issue: client.issue,
      });
      remember(cids,idKey(word(c.cid)),lines[lines.length-1],'Duplicate client CID');
      samples += readingLines(c, lines);
      const seen = new Set<number>();
      for (const port of endpoints) {
        if (
          lines.length >= 24000 ||
          !integer(port.number, 1, 63999) ||
          seen.has(port.number) ||
          (port.type !== 'physical' && port.type !== 'virtual')
        )
          throw Error('Invalid RPT endpoint.');
        seen.add(port.number);
        const label = 'Endpoint ' + port.number + ' · ' + port.type;
        const devices = rows(port.responders ?? [], 4096);
        const route = [word(port.endpointLabel)];
        const mapped=port.dmxUniverse, enabled=port.rdmEnabled, state=port.discoveryState, count=port.deviceCount;
        if (mapped!==undefined) {
          if (!integer(mapped,0,63999) && mapped!==65535) throw Error('Invalid endpoint universe.');
          route.push(mapped===0?'DMX unpatched':mapped===65535?'Composite universe':'Universe '+mapped);
        }
        if (port.endpointMode!==undefined) {
          if (!['disabled','input','output'].includes(String(port.endpointMode))) throw Error('Invalid endpoint mode.');
          route.push(word(port.endpointMode));
        }
        if (enabled!==undefined) {
          if (typeof enabled!=='boolean') throw Error('Invalid RDM traffic state.');
          route.push(enabled?'RDM enabled':'RDM disabled');
        }
        if (state!==undefined) {
          if (!['idle','incremental','full','incomplete'].includes(String(state)) ||
              (count!==null && !integer(count,0,63999))) throw Error('Invalid endpoint discovery state.');
          route.push('Discovery '+state+' · '+(count===null?'count unknown':count+' discovered'));
        }
        const mismatch=!!port.responders && state==='idle' && count!=null && count!==devices.length;
        if (mismatch) route.push('Device count differs from responder list');
        lines.push({
          label,
          detail:[word(c.label, word(c.uid)),...route,
            (port.responders ? devices.length + ' downstream' : 'Responder list unavailable') + counter(port.responderChange),
          ].filter(Boolean).join(' · '),
          issue:mismatch || state==='incomplete',
        });
        const uids=new Map<string,Line>();
        const occupied = new Map<number, Line>();
        for (const device of devices) {
          if (++downstream > 4096 || lines.length >= 24000 || !word(device.uid))
            throw Error('Invalid RPT responder list.');
          lines.push({ label: 'Endpoint ' + port.number + ' · RDM', ...rptDetails(device) });
          const line=lines[lines.length-1];
          remember(uids,idKey(word(device.uid)),line,'Duplicate responder UID');
          const first=device.startAddress;
          if (integer(first,1,512) && integer(device.footprint,1,513-first)) {
            for(let slot=first;slot<first+device.footprint;slot++) {
              const prior=occupied.get(slot);
              if(prior) {
                mark(prior,'Address conflict on endpoint');
                mark(line,'Address conflict on endpoint');
              } else occupied.set(slot,line);
            }
          }
          samples += readingLines(device, lines);
        }
      }
    }
  }
  return {
    simulated: data.simulated,
    summary: [
      count(nodes.length, 'node'),
      count(fixtures.length, 'Art-Net responder'),
      count(brokers.length, 'broker'),
      rptDevices ? count(rptDevices, 'RPT device') : '',
      downstream ? downstream + ' downstream' : '',
      samples ? count(samples, 'sensor reading') : '',
    ]
      .filter(Boolean)
      .join(' · '),
    lines,
  };
}

export function mvrAddresses(show: Show, bytes: Uint8Array) {
  const root = readScene(bytes),
    stack = [root],
    patch = buildPatch(show.fixtures);
  const index = new Map(
    patch.rows.flatMap((r) => r.spans.map((s) => [s.universe + '.' + s.channel, r] as const)),
  );
  const lines: { label: string; detail: string; issue: boolean }[] = [];
  let count = 0;
  const used = new Map<string, number>();
  while (stack.length) {
    const el = stack.pop()!;
    if (el.localName !== 'Fixture') {
      if (!['UserData', 'AUXData', 'Symdef'].includes(el.localName ?? ''))
        for (const child of children(el).reverse()) stack.push(child);
      continue;
    }
    if (++count > 8192) throw Error('Use a scene with at most 8,192 fixtures.');
    const name = el.getAttribute('name') || el.getAttribute('uuid') || 'Fixture ' + count;
    const list = children(el, 'Addresses').flatMap((a) => children(a, 'Address'));
    const breaks = new Set<number>();
    if (!list.length) lines.push({ label: name, detail: 'No DMX address', issue: true });
    for (const entry of list) {
      if (lines.length >= 16384) throw Error('Too many break records.');
      const raw = entry.textContent?.trim() ?? '',
        id = entry.getAttribute('break') ?? '0';
      const absolute = Number(raw) - 1;
      const [u, ch] = /^\d+\.\d+$/.test(raw)
        ? raw.split('.').map(Number)
        : /^\d+$/.test(raw)
          ? [1 + Math.floor(absolute / 512), 1 + (absolute % 512)]
          : [0, 0];
      const addr = u + '.' + ch;
      const ok =
        u >= 1 &&
        u <= 32768 &&
        ch >= 1 &&
        ch <= 512 &&
        /^\d+$/.test(id) &&
        Number.isSafeInteger(+id) &&
        !breaks.has(+id);
      breaks.add(+id);
      const match = ok && patch.valid ? index.get(addr) : undefined;
      const line = {
        label: name + ' · Break ' + id,
        detail: ok
          ? 'U' + addr + ' · ' + (match ? 'Starts at ' + match.fixture.name : 'Check Studio patch')
          : 'Invalid address or duplicate break',
        issue: !match,
      };
      const prior = used.get(addr);
      if (ok && prior !== undefined) {
        for (const record of [lines[prior], line]) {
          record.issue = true;
          if (!record.detail.endsWith('Duplicate start')) record.detail += ' · Duplicate start';
        }
      } else if (ok) used.set(addr, lines.length);
      lines.push(line);
    }
  }
  return {
    summary: count + ' fixture records · Start addresses only · No symbol expansion',
    simulated: false,
    lines,
  };
}
