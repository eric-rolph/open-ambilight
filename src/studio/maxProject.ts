/** Offline Max patcher exchange. Never instantiate classes, resolve references or evaluate message text. */
type Dict = Record<string, unknown>;
type Row = [string, unknown];
type Span = { start: number; end: number };
type Control = { id: string; key: string; type: 'integer' | 'float'; value: number };
type Target = { control: Control; path: string[]; min: number; max: number };
type Point = { path: string[]; index: number; x: number; y: number };
const keyOf = (path: string[]) => JSON.stringify(path);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const object = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error('Max · ' + reason);
}
function dict(v: unknown): Dict {
  check(object(v), 'Expected a patcher object.');
  return v;
}
function ordered(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(ordered);
  if (!object(v)) return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, ordered(v[k])]),
  );
}

// Some older Max files use 478. for a floating point value. Accept that
// notation only at a number token. Never normalize strings or reserialize the
// surrounding document. Reject duplicate keys even if their escapes differ.
function decode(bytes: Uint8Array) {
  check(bytes.length && bytes.length <= 16 * 1024 * 1024, 'Choose a Max patcher up to 16 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const lex =
    /[ \t\r\n]*("(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d*)?(?:[eE][+-]?\d+)?|true|false|null|[\[\]{}:,])/y;
  lex.lastIndex = text[0] === '\ufeff' ? 1 : 0;
  const spans = new Map<string, Span>();
  const exact: Row[] = [];
  let total = 0;
  function next() {
    const token = lex.exec(text);
    check(token && ++total <= 2_000_000, 'Malformed or oversized Max patcher.');
    return token[1];
  }
  function parse(path: string[], token: string): unknown {
    check(path.length <= 96, 'Patch nesting exceeds 96 levels.');
    if (token === '{') {
      const result: Dict = Object.create(null);
      let t = next();
      if (t !== '}')
        for (;;) {
          check(t.startsWith('"') && t.length <= 4096, 'Invalid property name.');
          const key = JSON.parse(t) as string;
          check(!Object.hasOwn(result, key), 'Duplicate property in the patch.');
          check(next() === ':', 'Invalid Max object.');
          result[key] = parse([...path, key], next());
          t = next();
          if (t === '}') break;
          check(t === ',', 'Invalid object separator.');
          t = next();
        }
      return result;
    }
    if (token === '[') {
      const result: unknown[] = [];
      let t = next();
      if (t !== ']')
        for (;;) {
          result.push(parse([...path, String(result.length)], t));
          t = next();
          if (t === ']') break;
          check(t === ',', 'Invalid array separator.');
          t = next();
        }
      return result;
    }
    if (
      path.at(-1) === 'text' ||
      ['patching_rect', 'midpoints', 'parameter_initial'].includes(path.at(-2) ?? '')
    ) {
      spans.set(keyOf(path), { start: lex.lastIndex - token.length, end: lex.lastIndex });
    }
    if (token[0] === '"' || ['true', 'false', 'null'].includes(token)) return JSON.parse(token);
    const value = Number(token);
    check(finite(value), 'Invalid number or token.');
    // Preserve differences that would otherwise vanish in a JS number.
    const digits = token
      .split(/[eE]/)[0]
      .replace(/[-.]/g, '')
      .replace(/^0+|0+$/g, '');
    if (
      digits.length > 15 ||
      (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
      (value === 0 && (digits || token.startsWith('-')))
    ) {
      exact.push([keyOf(path), token]);
    }
    return value;
  }
  const root = dict(parse([], next()));
  check(/^[ \t\r\n]*$/.test(text.slice(lex.lastIndex)), 'Unexpected data after patcher.');
  return { root, text, spans, exact };
}

const fits = (value: number, type: Control['type']) =>
  finite(value) &&
  (type === 'integer'
    ? Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
    : Number.isFinite(Math.fround(value)) && (!value || Math.fround(value) !== 0));

function target(id: string, path: string[], box: Dict, driven: boolean): Target | undefined {
  if (
    box.maxclass === 'message' &&
    !driven &&
    typeof box.text === 'string' &&
    /^-?(?:0|[1-9]\d*)(?:\.\d*)?$/.test(box.text) &&
    box.text.length <= 40
  ) {
    const type = box.text.includes('.') ? 'float' : 'integer';
    const value = Number(box.text);
    if (fits(value, type))
      return {
        control: { id, key: 'message', type, value },
        path: [...path, 'text'],
        min: -Infinity,
        max: Infinity,
      };
  }
  if (
    (box.maxclass !== 'number' && box.maxclass !== 'flonum') ||
    box.parameter_enable !== 1 ||
    !object(box.saved_attribute_attributes)
  )
    return;
  const attrs = box.saved_attribute_attributes.valueof;
  if (
    !object(attrs) ||
    attrs.parameter_initial_enable !== 1 ||
    !Array.isArray(attrs.parameter_initial) ||
    attrs.parameter_initial.length !== 1
  )
    return;
  const value = attrs.parameter_initial[0];
  const type = box.maxclass === 'number' ? 'integer' : 'float';
  if (!finite(value) || !fits(value, type)) return;
  const mins = [box.minimum, attrs.parameter_mmin].filter((n) => n !== undefined);
  const maxes = [box.maximum, attrs.parameter_mmax].filter((n) => n !== undefined);
  if (!mins.every(finite) || !maxes.every(finite)) return;
  const min = Math.max(...mins),
    max = Math.min(...maxes);
  if (value < min || value > max) return;
  return {
    control: { id, key: box.maxclass + ' initial', type, value },
    path: [...path, 'saved_attribute_attributes', 'valueof', 'parameter_initial', '0'],
    min,
    max,
  };
}

function read(bytes: Uint8Array) {
  const doc = decode(bytes);
  const rows: Row[] = [],
    guards: Row[] = [],
    targets: Target[] = [];
  const positions: Point[] = [],
    bends: Point[] = [];
  let patchers = 0,
    cords = 0,
    unresolved = 0,
    missingBounds = 0;
  const { patcher, ...envelope } = doc.root;
  guards.push(['Settings / Max document', ordered(envelope)]);
  function visit(p: Dict, path: string[], prefix: string) {
    check(
      ++patchers <= 4096 && (p.fileversion === undefined || p.fileversion === 1),
      'Use a Max patch with fileversion 1 or legacy unversioned patchers.',
    );
    const { boxes, lines, ...settings } = p;
    check(Array.isArray(boxes) && Array.isArray(lines), 'Missing patcher boxes or lines.');
    cords += lines.length;
    check(rows.length + boxes.length <= 16384 && cords <= 65536, 'Patch exceeds the box or cord limit.');
    const label = 'Settings / Patcher ' + (prefix || '/');
    guards.push([label, ordered(settings)]);
    const nodes = new Map<string, Dict>();
    for (const item of boxes) {
      const b = dict(dict(item).box);
      const { id, maxclass } = b;
      check(
        typeof id === 'string' && /^[\w-]{1,96}$/.test(id) && !nodes.has(id),
        'Invalid or duplicate box ID.',
      );
      check(typeof maxclass === 'string' && maxclass.trim() && maxclass.length <= 512, 'Missing box class.');
      for (const n of [b.numinlets, b.numoutlets])
        check(finite(n) && Number.isSafeInteger(n) && n >= 0 && n <= 65536, 'Invalid port count.');
      nodes.set(id, b);
    }
    guards.push([label + ' / stacking order', [...nodes.keys()]]);
    const driven = new Set<string>();
    const links = new Set<string>();
    for (const [index, item] of lines.entries()) {
      const { patchline, ...rest } = dict(item);
      const edge = dict(patchline);
      function endpoint(pair: unknown, attr: 'numinlets' | 'numoutlets') {
        check(
          Array.isArray(pair) &&
            pair.length === 2 &&
            typeof pair[0] === 'string' &&
            /^[\w-]{0,96}$/.test(pair[0]) &&
            Number.isSafeInteger(pair[1]) &&
            pair[1] >= 0 &&
            pair[1] < 65536,
          'Invalid cord endpoint.',
        );
        const node = nodes.get(pair[0]);
        if (!node || pair[1] >= Number(node[attr])) unresolved++;
        if (attr === 'numinlets') driven.add(pair[0]);
        return pair[0] + ':' + pair[1];
      }
      const id = endpoint(edge.source, 'numoutlets') + ' → ' + endpoint(edge.destination, 'numinlets');
      check(!links.has(id), 'Duplicate patch cord.');
      links.add(id);
      const points = edge.midpoints;
      if (points !== undefined) {
        check(
          Array.isArray(points) && points.length % 2 === 0 && points.every(finite),
          'Invalid patch cord bends.',
        );
        if (!prefix)
          for (let i = 0; i < points.length; i += 2)
            bends.push({
              path: [...path, 'lines', String(index), 'patchline', 'midpoints'],
              index: i,
              x: points[i],
              y: points[i + 1],
            });
      }
      guards.push([label + ' / Cord ' + id, ordered([edge, rest])]);
    }
    guards.push([label + ' / cord order', [...links]]);
    for (const [index, item] of boxes.entries()) {
      const { box, ...extra } = dict(item);
      const { patcher: nested, patching_rect, ...metadata } = dict(box);
      const local = String(metadata.id),
        id = prefix + local;
      const nodePath = [...path, 'boxes', String(index), 'box'];
      const rect = patching_rect;
      if (rect === undefined) missingBounds++;
      else {
        check(
          Array.isArray(rect) && rect.length === 4 && rect.every(finite) && rect[2] >= 0 && rect[3] >= 0,
          'Invalid box dimensions.',
        );
        if (!prefix)
          positions.push({ path: [...nodePath, 'patching_rect'], index: 0, x: rect[0], y: rect[1] });
      }
      rows.push(['Box ' + id, rect ?? null]);
      check(rows.length <= 16384, 'Patch exceeds 16,384 boxes.');
      guards.push(['Settings / Box ' + id, ordered([metadata, extra])]);
      const edit = target(id, nodePath, metadata, driven.has(local));
      if (edit) targets.push(edit);
      if (nested !== undefined) visit(dict(nested), [...nodePath, 'patcher'], id + '/');
    }
  }
  visit(dict(patcher), ['patcher'], '');
  check(rows.length, 'Choose a patcher containing at least one box.');
  if (doc.exact.length)
    guards.push([
      'Settings / Max numeric precision',
      doc.exact.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ]);
  const blocked = unresolved || missingBounds;
  if (blocked) targets.length = 0;
  const notes = [
    rows.length +
      ' boxes · ' +
      cords +
      ' patch cords · ' +
      patchers +
      ' patchers · ' +
      targets.length +
      ' saved scalars.',
    'Only embedded patchers are traversed. External objects, scripts, media and runtime behavior require Max.',
  ];
  if (blocked)
    notes.unshift(
      unresolved +
        ' unresolved endpoints and ' +
        missingBounds +
        ' boxes without bounds. Review in Max before editing.',
    );
  return { ...doc, rows, guards, notes, targets, positions, bends, blocked };
}

export function maxInventory(bytes: Uint8Array) {
  const { rows, guards, notes, blocked } = read(bytes);
  return {
    scope: 'Max boxes, patch cords, nested patchers and project settings',
    rows,
    guards,
    notes,
    canEdit: !blocked,
  };
}

export function maxControls(bytes: Uint8Array): Control[] {
  return read(bytes).targets.map((t) => t.control);
}

type Edit = { path: string[]; text: string };
function rewrite(doc: ReturnType<typeof read>, edits: Edit[]) {
  const changes = edits
    .map(({ path, text }) => {
      const span = doc.spans.get(keyOf(path));
      check(span, 'Cannot locate the selected value.');
      return { ...span, text };
    })
    .sort((a, b) => a.start - b.start);
  const parts: string[] = [];
  let cursor = 0;
  for (const { start, end, text } of changes) {
    check(start >= cursor, 'Overlapping patch edits.');
    parts.push(doc.text.slice(cursor, start), text);
    cursor = end;
  }
  parts.push(doc.text.slice(cursor));
  const data = new TextEncoder().encode(parts.join(''));
  read(data);
  return data;
}

/** Shift only the top-level patching canvas. Presentation and embedded coordinates are independent. */
export function writeMaxLayout(bytes: Uint8Array): Uint8Array {
  const doc = read(bytes);
  check(!doc.blocked && doc.positions.length, 'Resolve missing ports or box bounds in Max first.');
  const dx = 64 - Math.min(...doc.positions.map((p) => p.x));
  const dy = 64 - Math.min(...doc.positions.map((p) => p.y));
  const edits: Edit[] = [];
  for (const { path, index, x, y } of [...doc.positions, ...doc.bends]) {
    check(
      Math.max(Math.abs(x), Math.abs(y), Math.abs(x + dx), Math.abs(y + dy)) < 1e8,
      'Canvas is too large for a reliable move.',
    );
    if (dx) edits.push({ path: [...path, String(index)], text: String(x + dx) });
    if (dy) edits.push({ path: [...path, String(index + 1)], text: String(y + dy) });
  }
  return rewrite(doc, edits);
}

export function writeMaxConstant(bytes: Uint8Array, id: string, key: string, value: number): Uint8Array {
  const doc = read(bytes);
  const item = doc.targets.find((t) => t.control.id === id && t.control.key === key);
  check(item, 'Choose an editable saved numeric value.');
  check(
    fits(value, item.control.type) && value >= item.min && value <= item.max,
    'Select a finite value in the saved parameter range and type.',
  );
  if (value === item.control.value) return bytes.slice();
  let text = String(value);
  if (key === 'message') {
    check(!/e/i.test(text), 'Use a decimal message value without an exponent.');
    if (item.control.type === 'float' && Number.isInteger(value)) text += '.0';
    text = JSON.stringify(text);
  }
  return rewrite(doc, [{ path: item.path, text }]);
}
