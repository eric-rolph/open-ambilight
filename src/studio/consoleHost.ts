import type { Show } from './model';
import { buildPatch } from './patch';
import { previewCue, previewPatch } from './patchSample';

const schema = 'open-ambilight/ma-observation-1';
const rigSchema = 'open-ambilight/ma-patch-1';
const keys = ['host', 'subtype', 'build', 'showStatus', 'pool', 'page', 'sequence', 'currentCue'] as const;
const universeValid = (u: number) => Number.isInteger(u) && u >= 1 && u <= 1024;

/** Run explicitly on the host. Only a validated numeric universe is interpolated.
 * Hex strings avoid quoting and array ambiguities in the host's ExportJson. */
export function hostReader(universe: number) {
  if (!universeValid(universe)) throw Error('Select a grandMA3 universe from 1 to 1024.');
  return reader([universe], false);
}

export function patchReader(show: Show) {
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  if (!patch.universes.length || !patch.universes.every(universeValid))
    throw Error('Whole-patch capture requires every Studio universe to be within 1–1024.');
  return reader(patch.universes, true);
}

function reader(universes: number[], whole: boolean) {
  const list = universes.join(',');
  return `-- Open Ambilight: read host context and granted levels. Exports a local file only.
return function()
  ${whole ? 'local requested = {' + list + '}' : 'local u = ' + list}
  local function read(fn)
    local ok, s = pcall(fn)
    if not ok or type(s) ~= "string" or #s > 1024 then return "" end
    return (s:gsub(".", function(c) return string.format("%02x", string.byte(c)) end))
  end
  local capture = {
    schema = "${whole ? rigSchema : schema}", ${whole ? 'requested = "' + list + '"' : 'universe = u'},
    host = read(HostType), subtype = read(HostSubType),
    build = read(function() return BuildDetails().BigVersion end),
    showStatus = read(GetShowFileStatus),
    pool = read(function() return DataPool().Name end),
    page = read(function() return CurrentExecPage().Name end),
    sequence = read(function() return SelectedSequence().Name end),
    currentCue = read(function() return GetCurrentCue().Name end)
  }
  local function sample(u)
    local ok, levels = pcall(GetDMXUniverse, u, false)
    if not ok or type(levels) ~= "table" then return "" end
    local bytes = {}
    for n = 1, 512 do
      local v = levels[n]
      if type(v) ~= "number" or v < 0 or v > 255 or v ~= math.floor(v) then break end
      bytes[n] = string.format("%02x", v)
    end
    if #bytes == 512 then return table.concat(bytes) end
    return ""
  end
  ${whole ? 'for _, number in ipairs(requested) do capture["u" .. number] = sample(number) end' : 'capture.slots = sample(u)'}
  local directory = GetPath(Enums.PathType.Library)
  if not directory or directory == "" then
    Printf("Open Ambilight: no library directory")
    return
  end
  for n = 1, 100 do
    local file = directory .. GetPathSeparator() .. "OpenAmbilight_${whole ? 'Patch' : 'U" .. u .. "' }_" .. n .. ".json"
    local exists = FileExists(file)
    if exists == false or exists == 0 then
      local saved = ExportJson(file, capture)
      if saved == true or saved == 1 then
        Printf("Open Ambilight: saved %s", file)
      else
        Printf("Open Ambilight: export failed")
      end
      return
    end
  end
  Printf("Open Ambilight: no free observation file")
end
`;
}

function bytes(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || !/^(?:[0-9a-f]{2})*$/i.test(value)) {
    throw Error('Invalid grandMA3 observation field.');
  }
  return Uint8Array.from(value.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

export function readHostObservation(data: unknown) {
  const packet = data as Record<string, unknown>;
  const universe = packet?.universe;
  if (!packet || packet.schema !== schema || typeof universe !== 'number' || !universeValid(universe)) {
    throw Error('Choose a JSON observation exported by the Studio grandMA3 plug-in.');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const context = {} as Record<(typeof keys)[number], string>;
  for (const key of keys) {
    context[key] = decoder
      .decode(bytes(packet[key]))
      .replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ')
      .trim();
  }
  const slots = bytes(packet.slots);
  if (slots.length !== 0 && slots.length !== 512) throw Error('Expected exactly 512 observed DMX slots.');
  return { context, universe, slots };
}

export type HostObservation = ReturnType<typeof readHostObservation>;

export function readDeskFile(data: unknown) {
  const p = data as Record<string,unknown>;
  if (p?.schema !== rigSchema) return readHostObservation(data);
  if (typeof p.requested !== 'string' || p.requested.length > 5120)
    throw Error('Missing list of captured universes.');
  const ids = p.requested.split(',').map(Number);
  if (ids.length > 1024 || !ids.every(universeValid) || ids.join(',') !== p.requested ||
      new Set(ids).size !== ids.length) throw Error('Invalid or duplicate desk universe.');
  const expected = new Set(['schema', 'requested', ...keys, ...ids.map(id => 'u' + id)]);
  if (Object.keys(p).some(k => !expected.has(k))) throw Error('Unexpected data in desk capture.');
  const {context} = readHostObservation({...p, schema, universe:ids[0], slots:''});
  const samples = new Map<number, Uint8Array>();
  for (const id of ids) {
    const slots = bytes(p['u' + id]);
    if (slots.length && slots.length !== 512) throw Error('Incomplete desk universe ' + id + '.');
    samples.set(id, slots);
  }
  return {context, samples};
}

/** A grant is never inferred from silence. Differences stay compact for large shows. */
export function compareDeskPatch(show: Show, desk: Extract<ReturnType<typeof readDeskFile>, {samples: unknown}>,
  cue: number, fraction: number) {
  const patch = buildPatch(show.fixtures);
  const preview = previewPatch(show, patch, cue, fraction, false);
  const scope = new Set([...patch.universes, ...desk.samples.keys()]);
  const rows = Array.from(scope).sort((a,b) => a-b).map(universe => {
    const observed = desk.samples.get(universe);
    const expected = preview.get(universe);
    const status = !expected ? 'Outside patch' : !observed ? 'Not captured' :
      !observed.length ? 'Unavailable' : 'Compared';
    const differences: [number,number,number][] = [];
    const spans: {first:number; last:number; fixture:string; id:string; differences:number}[] = [];
    let unpatched = 0;
    if (expected && observed?.length === 512) {
      const owners = new Int32Array(512).fill(-1);
      for (const row of patch.rows) {
        const part = row.spans.find(s=>s.universe===universe);
        if (!part) continue;
        const width = row.custom ? row.channels : row.channels / row.fixture.ledCount;
        const last = part.channel - 1 + part.count * width;
        owners.fill(spans.length, part.channel-1, last);
        spans.push({first:part.channel,last,fixture:row.fixture.name,id:row.fixture.id,differences:0});
      }
      for(let i=0;i<512;i++) {
        if (expected[i] === observed[i]) continue;
        differences.push([i+1,expected[i],observed[i]]);
        if(owners[i] < 0) unpatched++;
        else spans[owners[i]].differences++;
      }
    }
    return {universe,status,spans,unpatched,differences};
  });
  const compared = rows.filter(r=>r.status==='Compared').length;
  return {schema:'open-ambilight/ma-patch-comparison-1', context:desk.context, project:show.name,
    cue:cue+1, label:show.cues[cue].name,fraction, compared, expected:patch.universes.length,
    totalDifferences:rows.reduce((sum,r)=>sum+r.differences.length,0),
    unpatched:rows.reduce((sum,r)=>sum+r.unpatched,0), rows,
    differenceFields:['slot','studio','desk'],
    scope:'Sequential desk reads against one Studio preview. Compare a held look on matching internal universe numbers. No fixture or network verification.'};
}

/** Compare the literal desk universe to the same internal Studio universe.
 * Never use imported observations as playback data. */
export function compareHostObservation(show: Show, observed: HostObservation, cue: number, fraction: number) {
  const { universe, slots, context } = observed;
  if (slots.length !== 512) throw Error('No DMX values returned. Check the desk’s universe grant.');
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  if (!patch.universes.includes(universe)) throw Error('Studio has no patch on universe ' + universe + '.');
  const preview = previewCue(show, patch, cue, fraction, false, universe);
  const owners = new Map<number, string>();
  for (const row of patch.rows) {
    const width = row.channels / row.spans.reduce((sum, span) => sum + span.count, 0);
    for (const span of row.spans) {
      if (span.universe !== universe) continue;
      for (let i = 0; i < span.count * width; i++) {
        owners.set(span.channel + i, row.fixture.name + (row.fixture.enabled ? '' : ' (muted)'));
      }
    }
  }
  const differences = [];
  let unpatched = 0;
  for (let i = 0; i < 512; i++) {
    if (preview[i] === slots[i]) continue;
    if (!owners.has(i + 1)) unpatched++;
    differences.push({
      slot: i + 1,
      fixture: owners.get(i + 1) ?? 'Unpatched',
      studio: preview[i],
      desk: slots[i],
    });
  }
  return {
    schema: 'open-ambilight/ma-comparison-1',
    context,
    universe,
    cue: cue + 1,
    label: show.cues[cue].name,
    fraction,
    patched: owners.size,
    unpatchedDifferences: unpatched,
    differences,
    scope:
      'One captured desk universe versus the local Studio cue preview. No network remapping, overrides or physical verification.',
  };
}
