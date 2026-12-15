import type { Show } from './model';
import { buildPatch } from './patch';
import { previewCue } from './patchSample';

const schema = 'open-ambilight/ma-observation-1';
const keys = ['host', 'subtype', 'build', 'showStatus', 'pool', 'page', 'sequence', 'currentCue'] as const;
const universeValid = (u: number) => Number.isInteger(u) && u >= 1 && u <= 1024;

/** Run explicitly on the host. Only a validated numeric universe is interpolated.
 * Hex strings avoid quoting and array ambiguities in the host's ExportJson. */
export function hostReader(universe: number) {
  if (!universeValid(universe)) throw Error('Select a grandMA3 universe from 1 to 1024.');
  return `-- Open Ambilight: read host context and one universe. Exports a local file only.
return function()
  local u = ${universe}
  local function read(fn)
    local ok, s = pcall(fn)
    if not ok or type(s) ~= "string" or #s > 1024 then return "" end
    return (s:gsub(".", function(c) return string.format("%02x", string.byte(c)) end))
  end
  local capture = {
    schema = "${schema}", universe = u,
    host = read(HostType), subtype = read(HostSubType),
    build = read(function() return BuildDetails().BigVersion end),
    showStatus = read(GetShowFileStatus),
    pool = read(function() return DataPool().Name end),
    page = read(function() return CurrentExecPage().Name end),
    sequence = read(function() return SelectedSequence().Name end),
    currentCue = read(function() return GetCurrentCue().Name end),
    slots = ""
  }
  local ok, levels = pcall(GetDMXUniverse, u, false)
  if ok and type(levels) == "table" then
    local bytes = {}
    for n = 1, 512 do
      local v = levels[n]
      if type(v) ~= "number" or v < 0 or v > 255 or v ~= math.floor(v) then break end
      bytes[n] = string.format("%02x", v)
    end
    if #bytes == 512 then capture.slots = table.concat(bytes) end
  end
  local directory = GetPath(Enums.PathType.Library)
  if not directory or directory == "" then
    Printf("Open Ambilight: no library directory")
    return
  end
  for n = 1, 100 do
    local file = directory .. GetPathSeparator() .. "OpenAmbilight_U" .. u .. "_" .. n .. ".json"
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
