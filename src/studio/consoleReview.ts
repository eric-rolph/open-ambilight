import type { Show } from './model';

const clean = (value: string) => value.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ').trim();

// No user text in executable Lua syntax. Each UTF-8 byte is a three-digit decimal escape.
function literal(value: string) {
  return (
    '"' +
    Array.from(new TextEncoder().encode(clean(value)), (n) => '\\' + String(n).padStart(3, '0')).join('') +
    '"'
  );
}

/** A native read-only sequence check, for an operator to run in a local plug-in component.
 * Never writes the show, invokes a command or transmits anything. Only cue labels are embedded. */
export function sequenceReview(show: Pick<Show, 'cues'>) {
  if (!show.cues.length || show.cues.length > 512) throw Error('Choose a show with 1–512 cues.');
  const labels = show.cues.map((c) => literal(c.name));
  return `-- Open Ambilight / selected sequence label audit. Read-only.
-- Each entry is a quoted UTF-8 label encoded as decimal byte escapes.
local expected = {
  ${labels.join(',\n  ')}
}
return function()
  local sequence = SelectedSequence()
  if not sequence then
    Printf("Open Ambilight: select a sequence first")
    return
  end
  local rows = sequence:Children() or {}
  local seen, names, hits = {}, {}, {}
  local duplicates = 0
  for _, s in ipairs(expected) do
    if seen[s] then duplicates = duplicates + 1 end
    seen[s] = true
  end
  for index, row in ipairs(rows) do
    if row:GetClass() == "Cue" then
      local name = tostring(row.name or ""):gsub("%c", " "):match("^%s*(.-)%s*$")
      names[index] = name
      hits[name] = (hits[name] or 0) + 1
    end
  end
  local last, matched, extras = 0, 0, 0
  for number, label in ipairs(expected) do
    local found = nil
    if label ~= "" then
      for j = last+1, #rows do
        if names[j] == label then found = j; break end
      end
    end
    if found then
      last = found
      matched = matched + 1
      names[found] = nil
      if hits[label] > 1 then
        Printf("Review repeated desk label at Studio cue %d, child %d", number, found)
      end
    else
      Printf("Review Studio cue %d (missing, blank or out of order): %s", number, label)
    end
  end
  for j = 1, #rows do
    if names[j] then
      extras = extras + 1
      Printf("Unmatched desk child %d: %s", j, names[j])
    end
  end
  Printf("Studio labels in order %d/%d, other desk children %d, repeated Studio labels %d", matched, #expected, extras, duplicates)
  Printf("Review cue numbers, parts, timing, tracking and patch independently.")
end
`;
}

type Signal = { kind: string; address: string; value: string; ageMs: number };
export const deskKinds = {
  eos: [
    'Eos event',
    'Eos pending',
    'Eos active',
    'Cue text',
    'Cue progress',
    'Parameter',
    'Wheel',
    'Channel',
  ],
  ma3: ['Executor', 'Button', 'Object fader', 'Fader delta', 'Encoder input', 'Key input'],
};
const control =
  /^\/(?:[\w.-]{1,48}\/)?(?:DataPool[1-9]\d{0,5}\/)?(?:Page[1-9]\d{0,5}\/)?(Fader|Encoder|Key)[1-9]\d{0,5}$/;
const object = /^\/(?:[\w.-]{1,48}\/)?\d{1,6}(?:\.\d{1,6}){1,14} · [\p{L}\p{N}_ +.-]{1,48}$/u;

function validSignal(s: Signal) {
  if (
    !s ||
    typeof s.value !== 'string' ||
    // Python limits text in Unicode code points. JavaScript counts UTF-16 units.
    s.value.length > 320 ||
    Array.from(s.value).length > 160 ||
    typeof s.address !== 'string' ||
    s.address.length > 256 ||
    !Number.isSafeInteger(s.ageMs) ||
    s.ageMs < 0
  )
    return false;
  switch (s.kind) {
    case 'Page fader': // Previously saved monitor snapshots.
      return /^\/(?:gma3\/)?Page\d{1,6}\/Fader\d{1,6}$/.test(s.address);
    case 'Executor':
      return control.exec(s.address)?.[1] === 'Fader';
    case 'Encoder input':
      return control.exec(s.address)?.[1] === 'Encoder';
    case 'Key input':
      return control.exec(s.address)?.[1] === 'Key';
    case 'Button':
    case 'Object fader':
    case 'Fader delta':
      return object.test(s.address);
    case 'Cue text':
      return ['active', 'pending'].includes(s.address);
    case 'Cue progress':
      return s.address === 'Global';
    case 'Channel':
      return /^\d{1,10}$/.test(s.address);
    case 'Wheel':
      return /^[1-9]\d{0,5}$/.test(s.address);
    case 'Parameter':
      return /^[\w.-]{1,48}$/.test(s.address);
    case 'Eos active':
    case 'Eos event':
    case 'Eos pending':
      return /^\d{1,6}\/\d{1,6}(?:\.\d{1,4})?$/.test(s.address);
    default:
      return false;
  }
}

export function signalName(kind: string) {
  switch (kind) {
    case 'Executor':
      return 'Fader input';
    case 'Eos active':
      return 'Eos transition';
    case 'Parameter':
      return 'Selected parameter';
    case 'Wheel':
      return 'Active wheel';
    case 'Channel':
      return 'Active channel';
    default:
      return kind;
  }
}

export function consoleSnapshot(show: Pick<Show, 'cues'>, signals: unknown) {
  if (!Array.isArray(signals) || signals.length > 64 || !signals.every(validSignal))
    throw Error('Choose a valid console monitor snapshot.');
  const rows: Signal[] = signals;
  const lines = rows.map((s) => {
    const value = clean(s.value);
    let match = '';
    if (s.kind === 'Eos event') {
      const label = s.value.length > 160 ? undefined : /^(fire|stop|resume) · (.+)$/.exec(value)?.[2]?.trim();
      const matches = show.cues.flatMap((c, i) => (label && clean(c.name) === label ? [i + 1] : []));
      match =
        matches.length === 1
          ? ' · Studio label #' + matches[0]
          : matches.length
            ? ' · Ambiguous label (' + matches.length + ')'
            : ' · No matching label';
    }
    return {
      label: signalName(s.kind) + ' · ' + s.address,
      detail: value + match + ' · ' + (s.ageMs / 1000).toFixed(2) + ' s old at capture',
      issue: s.ageMs > 2000 || (s.kind === 'Eos event' && !match.startsWith(' · Studio label #')),
    };
  });
  return {
    simulated: false,
    summary: 'OSC console snapshot · Last observed values only. Labels do not prove cue identity.',
    lines,
  };
}
