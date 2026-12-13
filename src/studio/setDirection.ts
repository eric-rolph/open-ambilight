import { localRequest } from './director';
import type { Show } from './model';
import { productionCommand } from './productionCommands';
import { inks } from './revision';
import { origin, triangles, type Point3, type SetPiece } from './scenic';
import { planSteps } from './showPlan';

const shapes: Record<string, SetPiece['kind']> = {
  box: 'box',
  riser: 'box',
  platform: 'box',
  wall: 'panel',
  panel: 'panel',
  backdrop: 'panel',
  column: 'cylinder',
  cylinder: 'cylinder',
  house: 'house',
  stairs: 'stairs',
  steps: 'stairs',
  truss: 'truss',
  mesh: 'mesh',
};
const shape = Object.keys(shapes).join('|');
const length = String.raw`(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mm|cm|meters?|metres?|m|ft|feet|foot|inches|inch|in|['"])?`;
const distance = (raw: string, fallback = '') => {
  const [, n, u] = raw.trim().match(/^([\d.]+)\s*(.*)$/)!;
  const unit = u || fallback;
  return (
    +n *
    (unit === 'mm'
      ? 0.001
      : unit === 'cm'
        ? 0.01
        : /^(ft|feet|foot|')$/.test(unit)
          ? 0.3048
          : /^(in|inch|inches|")$/.test(unit)
            ? 0.0254
            : 1)
  );
};
const vector = (values: number[]) => values.map((x) => String(+x.toFixed(8))).join(' ');
const addPattern = new RegExp(
  `^(?:add|build|create|hang|place|put|make) (?:a |an )?(?:(${length}) (?:wide )?)?(${shape})(?: (?:called|named) (.+))?$`,
  'i',
);
const objectPattern = new RegExp(
  `^(?:(?:that|this|the|my|our|selected) )?(?:(?:set )?piece #?(\\d+)|"([^"]+)"|(${shape})|(?:set )?piece|its?|that|this|the copy|the last piece)(?: |$)`,
  'i',
);
const movePattern = /^(?:move|slide|shift|nudge|push|pull|lift|raise|lower|bring)$/;
const direction = 'up|down|left|right|back|forward|upstage|downstage';
const moveFirst = new RegExp(`^(${direction}) (?:(?:by|another|by another) )?(${length})$`);
const moveLast = new RegExp(`^(?:(?:by|another|by another) )?(${length}) (?:to (?:the )?)?(${direction})$`);
const coordinates =
  /^(?:to|at) (?:x ?=? ?)?(-?[\d.]+)[, ]+?(?:y ?=? ?)?(-?[\d.]+)[, ]+?(?:z ?=? ?)?(-?[\d.]+)(?: ?(?:m|meters?|metres?))?$/;
const singleSize = new RegExp(
  `^(?:to |by |another )?(${length}) (wide|wider|narrower|high|tall|taller|shorter|deep|deeper|shallower)$`,
);
const tripleSize = new RegExp(
  `^(?:to )?(${length})\\s*(?:by|x|×)\\s*(${length})\\s*(?:by|x|×)\\s*(${length})$`,
);
const editHelp = 'Try “Add a truss”, “Move it up 50 cm”, “Make it 8 m wide” or “Align it to the back”.';
const clauses = /(?:,\s*|\s+)(?:and then |then |and )/i;
function numericWords(text: string) {
  const numbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  return text.replace(
    /\b(?:one|two|three|four|five|six|seven|eight|nine|ten)(?= (?:metres?|meters?|foot|feet|inches?|cm|mm|m|ft|degrees?)\b)/g,
    (n) => String(numbers.indexOf(n)),
  );
}

function bounds(show: Show, p: SetPiece) {
  const center = origin(p, show.venue, new Map(show.fixtures.map((f) => [f.id, f])));
  if (!center) throw Error('Choose a valid anchor before aligning this piece.');
  const lo: Point3 = [Infinity, Infinity, Infinity],
    hi: Point3 = [-Infinity, -Infinity, -Infinity];
  triangles(p, center, (a, b, c) => {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], a[k], b[k], c[k]);
      hi[k] = Math.max(hi[k], a[k], b[k], c[k]);
    }
  });
  return { lo, hi };
}

// Reconstruct the conversational focus after editing, loading or undoing steps.
// Indices refer to the proposed show. Newly built pieces get fresh ids on each preview.
export function setFocus(show: Show, draft: string) {
  const count = show.set?.length ?? 0;
  if (!count) return -1;
  for (const line of draft.trim().split(/\r?\n/).reverse()) {
    const match = line.trim().match(/^set (add|clear|last|\d+)(?: (\w+))?/i);
    if (!match) continue;
    if (match[2]?.toLowerCase() === 'remove') return -1;
    const i = /^(last|add)$/i.test(match[1]) || /^duplicate$/i.test(match[2]) ? count - 1 : +match[1] - 1;
    return i < count && i >= 0 ? i : -1;
  }
  return count === 1 ? 0 : -1;
}

// Translate one short direction at a time. Reuse the ordinary stage editor on
// a private working copy so each clause sees the last one's geometry.
export function directSet(source: Show, selected: number, prompt: string) {
  if (!prompt.trim() || prompt.length > 800 || /[\x00-\x1f;\u2028\u2029]/.test(prompt))
    throw Error('Use one short direction. Join edits with “then”.');
  const show = { ...source };
  const steps: string[] = [];
  let i = selected;
  function emit(command: string) {
    const line = 'set ' + command;
    productionCommand(show, line, 0);
    steps.push(line);
  }
  for (const sentence of prompt
    .trim()
    .replace(/[.!?]+$/, '')
    .split(clauses)) {
    const clause = sentence
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^(?:please |can you |could you )/i, '');
    const add = clause.match(addPattern);
    if (add) {
      const kind = shapes[add[2].toLowerCase()];
      emit('add ' + kind + (add[3] ? ' ' + add[3] : ''));
      i = show.set!.length - 1;
      if (add[1]) {
        const { height, depth } = show.set![i];
        emit(`${i + 1} size ` + vector([distance(add[1].toLowerCase()), height, depth]));
      }
      continue;
    }
    const [verb, ...words] = clause.split(' ');
    let action = verb.toLowerCase();
    const obj = words.join(' ').match(objectPattern);
    if (obj?.[1]) i = +obj[1] - 1;
    else if (obj?.[2] || obj?.[3]) {
      const matches = (show.set ?? [])
        .map((p, n) => ({ p, n }))
        .filter(({ p }) =>
          obj[2] ? p.name.toLowerCase() === obj[2].toLowerCase() : p.kind === shapes[obj[3].toLowerCase()],
        );
      if (!matches.length) throw Error('That piece was not found in the draft. Check its name or number.');
      if (matches.length === 1) i = matches[0].n;
      else if (!matches.some((m) => m.n === i) || !/^that |^this |^selected /i.test(obj[0]))
        throw Error('Several pieces match. Select one and say “it” or specify a piece number.');
    } else if (obj?.[0].toLowerCase().startsWith('the last piece')) i = (show.set?.length ?? 0) - 1;
    const p = show.set?.[i];
    if (!p) throw Error('Choose a set piece, specify its number or add one first.');
    const raw = words.join(' ').slice(obj?.[0].length ?? 0);
    let args = numericWords(raw.toLowerCase());
    if (action === 'align' && /^(?:to|with) piece #?\d+$/.test(args)) args = 'center ' + args;
    if (/^(widen|narrow)$/.test(action)) {
      args += action === 'widen' ? ' wider' : ' narrower';
      action = 'make';
    }
    const edit = (line: string) => emit(`${i + 1} ${line}`);
    const move = (dx: number, dy: number, dz: number) =>
      edit('position ' + vector([p.x + dx, p.y + dy, p.z + dz]));
    const ground =
      (/^(ground|deck)$/.test(action) && !args) ||
      (/^(put|place|move|rest|lower)$/.test(action) && /^(?:on|to) (?:the )?(deck|floor|ground)$/.test(args));
    const absolute = args.match(coordinates);
    if (absolute && /^(move|put|place|position)$/.test(action)) {
      const center = origin(p, show.venue, new Map(show.fixtures.map((f) => [f.id, f])));
      if (!center) throw Error('Choose a valid anchor before positioning this piece.');
      move(+absolute[1] - center[0], +absolute[2] - center[1], +absolute[3] - center[2]);
    } else if (ground) edit('deck');
    else if (action === 'fit' && /^(?:to (?:the )?stage)?$/.test(args)) edit('fit');
    else if (/^(duplicate|copy|clone)$/.test(action) && !args) {
      edit('duplicate');
      i = show.set!.length - 1;
    } else if (/^(name|rename)$/.test(action) && args) edit('name ' + raw.replace(/^to /i, ''));
    else if (
      /^(align|center|centre|place|move|put)$/.test(action) &&
      (/^(center|centre)$/.test(action) ||
        /^(?:to |at |on )?(?:the )?(left|right|top|bottom|back|front|upstage|downstage|cent(?:er|re))\b/.test(
          args,
        )) &&
      !moveFirst.test(args)
    ) {
      const edge = (/^(center|centre)$/.test(action) ? 'center ' + args : args)
        .trim()
        .match(
          /^(?:(?:to|at|on) )?(?:the )?(left|right|top|bottom|back|front|upstage|downstage|center|centre)(?: edge)?(?: (?:(?:of|on|with|to) )?(?:the )?(?:stage|deck|piece #?(\d+)))?$/,
        );
      if (!edge) throw Error('Try “Align it to the left of the stage” or “Align its top with piece 2”.');
      const other = edge[2] ? show.set?.[+edge[2] - 1] : undefined;
      if (edge[2] && (!other || other === p)) throw Error('Align with a different piece in this draft.');
      const a = bounds(show, p),
        b = other
          ? bounds(show, other)
          : { lo: [0, 0, 0], hi: [show.venue.width, show.venue.height, show.venue.depth] };
      const delta = [0, 0, 0];
      if (/^cent/.test(edge[1])) {
        for (const k of [0, 2]) delta[k] = (b.hi[k] + b.lo[k] - a.hi[k] - a.lo[k]) / 2;
      } else {
        const k = /^(left|right)$/.test(edge[1]) ? 0 : /^(top|bottom)$/.test(edge[1]) ? 1 : 2;
        const bound = /^(right|top|back|upstage)$/.test(edge[1]) ? 'hi' : 'lo';
        delta[k] = b[bound][k] - a[bound][k];
      }
      move(delta[0], delta[1], delta[2]);
    } else if (movePattern.test(action)) {
      const motion = /^(raise|lift)$/.test(action)
        ? 'up ' + args
        : action === 'lower'
          ? 'down ' + args
          : args;
      const first = motion.match(moveFirst),
        last = motion.match(moveLast);
      if (!first && !last)
        throw Error('Give a distance and direction, such as “Raise it 30 cm” or “Move it 2 ft left”.');
      const dir = first?.[1] ?? last![2],
        n = distance(first?.[2] ?? last![1]);
      move(
        dir === 'left' ? -n : dir === 'right' ? n : 0,
        dir === 'down' ? -n : dir === 'up' ? n : 0,
        /^(forward|downstage)$/.test(dir) ? -n : /^(back|upstage)$/.test(dir) ? n : 0,
      );
    } else if (/^(turn|rotate|yaw|pitch|roll|tilt)$/.test(action)) {
      const m = args.match(
        /^(?:(to|by|another) )?(-?[\d.]+)(?:\s*(?:°|degrees?|deg))?(?: (?:around|about|on) (?:the )?([xyz])(?: axis)?)?$/,
      );
      if (!m) throw Error('Try “Rotate it 30 degrees” or “Roll it to 90”.');
      const v = [p.yaw, p.pitch, p.roll],
        k = m[3] ? 'yxz'.indexOf(m[3]) : action === 'roll' ? 2 : /^(tilt|pitch)$/.test(action) ? 1 : 0;
      v[k] = (m[1] === 'to' ? 0 : v[k]) + +m[2];
      edit('rotation ' + vector(v));
    } else if (
      /^(make|resize|scale|size|set)$/.test(action) &&
      (args.match(singleSize) || args.match(tripleSize))
    ) {
      const size = [p.width, p.height, p.depth],
        single = args.match(singleSize);
      if (single) {
        const k = /^(wide|narrow)/.test(single[2]) ? 0 : /^(deep|shallow)/.test(single[2]) ? 2 : 1;
        const d = distance(single[1]);
        size[k] = single[2].endsWith('er')
          ? size[k] + (/^(shorter|narrower|shallower)$/.test(single[2]) ? -d : d)
          : d;
      } else {
        const m = args.match(tripleSize)!;
        const unit = m[3].replace(/^[\d.]+\s*/, '');
        size.splice(0, 3, ...m.slice(1).map((x) => distance(x, unit)));
      }
      const grounded = Math.abs(bounds(show, p).lo[1]) < 1e-6;
      edit('size ' + vector(size));
      if (grounded && Math.abs(bounds(show, show.set![i]).lo[1]) > 1e-6) edit('deck');
    } else if (/^(paint|color|colour|make)$/.test(action) && /^(?:it )?(?:#[\da-f]{6}|[a-z]+)$/.test(args))
      edit('color ' + args);
    else throw Error(editHelp);
  }
  return planSteps(steps.join('\n'));
}

// A model has to emit complete triples. Preserve the dimensions or axes the
// designer didn't ask to move, even if the model rounded or invented them.
function editScope(prompt: string) {
  const text = prompt.toLowerCase();
  const axes = {
    size: [
      /\b(width|wide[rs]?|widen|narrower|narrow)\b/,
      /\b(height|high|tall|taller|shorter)\b/,
      /\b(depth|deep|deeper|shallower)\b/,
    ],
    position: [
      /\b(left|right|sideways)\b/,
      /\b(raise|lift|higher|lower|up|down|elevation)\b/,
      /\b(back|forward|upstage|downstage)\b/,
    ],
    rotation: [/\byaw\b/, /\b(tilt|pitch)\b/, /\broll\b/],
  };
  const color =
    /\b(colou?r|paint|tint|shade|warmer|cooler)\b|#[\da-f]{6}/.test(text) ||
    text.split(/\W+/).some((word) => Object.hasOwn(inks, word));
  const active = {
    size: axes.size.some((re) => re.test(text)) || /\b(size|resize|scale|bigger|smaller|larger)\b/.test(text),
    position:
      axes.position.some((re) => re.test(text)) ||
      /\b(position|move|shift|place|center|align|offset)\b/.test(text),
    rotation: axes.rotation.some((re) => re.test(text)) || /\b(turn|rotate|rotation|spin)\b/.test(text),
    color,
    deck: /\b(deck|ground|floor)\b/.test(text),
    fit: /\bfit\b/.test(text),
  };
  const requested = Object.entries(active)
    .filter(([, enabled]) => enabled)
    .map(([name]) => name);
  return {
    instruction: requested.length
      ? `Return one set command for each requested control (${requested.join(', ')}). Calculate new absolute values from the current geometry.`
      : 'Use absolute position, size, rotation or color only as needed.',
    controls: requested.length ? requested : ['position', 'size', 'rotation', 'color'],
    limit(verb: string, values: string[], p: SetPiece) {
      if (verb !== 'size' && verb !== 'position' && verb !== 'rotation') return values;
      const keep = axes[verb].map((re) => re.test(text));
      if (!keep.some(Boolean)) return values;
      const before =
        verb === 'size'
          ? [p.width, p.height, p.depth]
          : verb === 'position'
            ? [p.x, p.y, p.z]
            : [p.yaw, p.pitch, p.roll];
      return values.map((v, i) => (keep[i] ? v : vector([before[i]])));
    },
  };
}

// Exact dimensions and relative distances are arithmetic. Bind these locally so
// the model can style a piece without confusing its size with the stage size.
function preciseEdits(show: Show, index: number, prompt: string) {
  const result = new Map<string, string>();
  const copy = { ...show };
  for (const part of prompt.replace(/[.!?]+$/, '').split(clauses)) {
    const clause = part.split(/\s+for\s+/i)[0].trim();
    if (!/\d/.test(numericWords(clause.toLowerCase()))) continue;
    let local: string[];
    try {
      local = directSet(copy, index, clause);
    } catch {
      continue;
    }
    if (
      !local.every(
        (line) =>
          line.startsWith('set ' + (index + 1) + ' ') &&
          /^set \d+ (position|rotation|size|deck)\b/.test(line),
      )
    )
      continue;
    for (const line of local) {
      productionCommand(copy, line, 0);
      result.set(line.split(' ')[2], line);
    }
  }
  return result;
}

export async function suggestSet(show: Show, index: number, prompt: string, signal: AbortSignal) {
  const p = show.set?.[index];
  if (!p) throw Error('Select a piece first. Use “Add a truss” with Preview edit to create one.');
  if (!prompt.trim() || prompt.length > 800) throw Error('Describe the change in 1 to 800 characters.');
  const n = index + 1;
  const scope = editScope(prompt);
  const precise = preciseEdits(show, index, prompt);
  const brief = `Edit only set piece ${n}. ${scope.instruction} Keep unspecified values. ${prompt.trim()}`;
  const context = `Stage width height depth ${vector([show.venue.width, show.venue.height, show.venue.depth])} m. X right Y up Z back.
Piece ${n} ${p.kind} ${p.fixtureId ? 'fixture-relative offset' : 'center'} ${vector([p.x, p.y, p.z])}, size ${vector([p.width, p.height, p.depth])}, rotation yaw pitch roll ${vector([p.yaw, p.pitch, p.roll])} degrees, color ${p.color}.`;
  signal.throwIfAborted();
  const reply = await localRequest('direct', { task: 'plan', brief, context }, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(reply?.commands) ||
    !reply.commands.length ||
    reply.commands.some((c: unknown) => typeof c !== 'string' || /[\r\n]/.test(c))
  )
    throw Error('The model returned no usable set edits. Try Preview edit.');
  const steps = planSteps(reply.commands.join('\n'));
  const copy = { ...show };
  const proposed = new Map<string, string>();
  const seen = new Set<string>();
  for (const line of steps) {
    const m = line.match(/^set (\d+) (position|size|rotation|color|deck|fit)\b/i);
    if (!m || m[1] !== String(n) || seen.has(m[2].toLowerCase()))
      throw Error(
        'Ask AI can only edit one selected piece, once per control. Review the piece or simplify the request.',
      );
    const verb = m[2].toLowerCase();
    seen.add(verb);
    productionCommand({ ...copy }, line, 0);
    if (!scope.controls.includes(verb) || precise.has(verb)) continue;
    const args = scope.limit(verb, line.split(/\s+/).slice(3), p);
    proposed.set(verb, ['set', String(n), verb, ...args].join(' '));
  }
  const changes: string[] = [];
  for (const adjusted of [...precise.values(), ...proposed.values()]) {
    const before = copy.set![index];
    productionCommand(copy, adjusted, 0);
    const after = copy.set![index];
    if ((Object.keys(before) as (keyof SetPiece)[]).some((key) => before[key] !== after[key]))
      changes.push(adjusted);
  }
  if (!changes.length)
    throw Error('No change to the requested controls. Try a more specific direction or use Preview edit.');
  return changes;
}
