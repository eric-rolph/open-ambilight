/** Read Wire patch documents as inert data only. No dependency loading or node execution. */
type Row = [string, unknown];
type Control = { id: string; key: string; type: 'float' | 'integer'; value: number };
type Dict = Record<string, unknown>;
type Span = { start: number; end: number };
const limit = 16 * 1024 * 1024;
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error('Resolume Wire · ' + message);
}
function dict(value: unknown): Dict {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object.');
  return value as Dict;
}
function scalar(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
const idPattern = /^(?:0|[1-9]\d{0,14})$/;
const spanKey = (path: string[]) => JSON.stringify(path);

// JSON.parse validates syntax. A token pass rejects duplicate fields, keeps
// unknown numbers beyond JS precision distinct and locates exact source spans.
function decode(bytes: Uint8Array) {
  check(bytes.length && bytes.length <= limit, 'Choose an uncompressed JSON patch of up to 16 MiB.');
  const text = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes);
  let source: unknown;
  try {
    source = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    throw Error('Resolume Wire · Choose an uncompiled .wire JSON patch.');
  }
  const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[\[\]{}:,]/g;
  let count = 0;
  const spans = new Map<string, Span>();
  const exact: Row[] = [];
  function next() {
    const t = tokens.exec(text);
    check(t && ++count < 2000000, 'Patch token limit exceeded.');
    return t[0];
  }
  function scan(token: string, path: string[]) {
    check(path.length <= 64, 'Patch nesting exceeds 64 levels.');
    if (token === '{' || token === '[') {
      const fields = new Set<string>();
      let current = next(),
        index = 0;
      while (current !== '}' && current !== ']') {
        if (token === '[') scan(current, [...path, String(index++)]);
        else {
          check(current.length <= 4096, 'Field name too long.');
          const key: string = JSON.parse(current);
          check(!fields.has(key), 'Duplicate field in the patch.');
          fields.add(key);
          next();
          scan(next(), [...path, key]);
        }
        current = next();
        if (current === ',') current = next();
      }
      return;
    }
    if (!/^[-0-9]/.test(token)) return;
    const value = Number(token);
    check(Number.isFinite(value), 'Invalid numeric value.');
    const digits = token
      .split(/[Ee]/)[0]
      .replace(/[-.]/g, '')
      .replace(/^0+|0+$/g, '');
    if (
      digits.length > 15 ||
      (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
      (value === 0 && digits)
    )
      exact.push([spanKey(path), token]);
    if (
      path[0] === 'patch' &&
      path[1] === 'nodes' &&
      ((path.length === 5 && path[3] === 'bounds' && ['x', 'y'].includes(path[4])) ||
        (path.length === 6 && path[3] === 'constants' && path[5] === 'value'))
    )
      spans.set(spanKey(path), { start: tokens.lastIndex - token.length, end: tokens.lastIndex });
  }
  scan(next(), []);
  return { root: dict(source), text, spans, exact };
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, ordered((value as Dict)[k])]),
  );
}
function read(bytes: Uint8Array) {
  const decoded = decode(bytes);
  const version = dict(decoded.root.formatVersion);
  check(version.major === 1 && version.minor === 1 && version.patch === 0, 'Use Wire patch format 1.1.0.');
  const patch = dict(decoded.root.patch);
  const nodes = dict(patch.nodes);
  const ids = Object.keys(nodes);
  check(
    ids.length && ids.length <= 8192 && ids.every((id) => idPattern.test(id)),
    'Use 1–8,192 uniquely numbered nodes.',
  );
  check(Array.isArray(patch.connections) && patch.connections.length <= 65536, 'Invalid connection list.');
  const wired = new Map<string, Set<string>>();
  const links = new Set<string>();
  for (const edge of patch.connections) {
    const link = dict(edge);
    for (const end of ['from', 'to'] as const) {
      const ep = link[end];
      check(
        Array.isArray(ep) &&
          ep.length === 2 &&
          Number.isSafeInteger(ep[0]) &&
          Object.hasOwn(nodes, ep[0]) &&
          typeof ep[1] === 'string' &&
          ep[1].trim() &&
          ep[1].length <= 1024,
        'Missing node or invalid connection endpoint.',
      );
      if (end === 'to') {
        const id = String(ep[0]);
        if (!wired.has(id)) wired.set(id, new Set());
        wired.get(id)!.add(ep[1]);
      }
    }
    const pair = JSON.stringify([link.from, link.to]);
    check(!links.has(pair), 'Duplicate connection.');
    links.add(pair);
  }
  const order = patch.inputOrder;
  if (order !== undefined) {
    if (Array.isArray(order)) {
      for (const id of order)
        check(Number.isSafeInteger(id) && Object.hasOwn(nodes, id), 'Missing input node.');
    } else {
      const { groups, roots } = dict(order);
      const table = dict(groups);
      const seen = new Set<string>();
      const visit = (items: unknown, depth: number) => {
        check(Array.isArray(items) && depth <= 64, 'Invalid input group tree.');
        for (const item of items) {
          const { node, group } = dict(item);
          if (node !== undefined)
            check(
              group === undefined && Number.isSafeInteger(node) && Object.hasOwn(nodes, String(node)),
              'Missing input node.',
            );
          else {
            const id = String(group);
            check(
              Number.isSafeInteger(group) && Object.hasOwn(table, id) && !seen.has(id),
              'Missing or repeated input group.',
            );
            seen.add(id);
            visit(dict(table[id]).children, depth + 1);
          }
        }
      };
      visit(roots, 0);
      check(seen.size === Object.keys(table).length, 'Unassigned input group.');
    }
  }

  const controls: Control[] = [],
    positions: { id: string; x: number; y: number }[] = [];
  for (const id of ids) {
    const node = dict(nodes[id]),
      kind = dict(node.class),
      bounds = dict(node.bounds);
    check(
      typeof kind.id === 'string' &&
        kind.id.trim() &&
        kind.id.length <= 512 &&
        Number.isSafeInteger(kind.version) &&
        typeof node.name === 'string',
      'Missing node name or class.',
    );
    const { x, y, width, height } = bounds;
    check(
      scalar(x) && scalar(y) && scalar(width) && scalar(height) && width > 0 && height > 0,
      'Invalid node bounds.',
    );
    positions.push({ id, x, y });
    for (const [key, c] of Object.entries(dict(node.constants))) {
      const { type, value } = dict(c);
      if (
        (type !== 'float' && type !== 'integer') ||
        !scalar(value) ||
        (type === 'integer' && !Number.isSafeInteger(value)) ||
        wired.get(id)?.has(key) ||
        !/^[a-z][a-z0-9 _-]{0,127}$/i.test(key)
      )
        continue;
      controls.push({ id, key, type, value });
    }
  }
  return { ...decoded, patch, nodes, positions, controls, connections: patch.connections };
}

/** Never expose labels, resource paths, personal metadata, constants or plugin
 * payloads in a human-readable diff. The native return renderer redacts guards. */
export function wireInventory(bytes: Uint8Array) {
  const { root, patch, nodes, connections, positions, controls, exact } = read(bytes);
  const rows: Row[] = [],
    guards: Row[] = [];
  const { patch: _patch, ...envelope } = root;
  const { nodes: _nodes, connections: _links, ...settings } = patch;
  // Wire recenters the editor when reopening a patch. Keep this separate
  // from the graph bounds, camera nodes, zoom and any other patch settings.
  let pan: string | undefined;
  const ui = settings.ui as Dict | undefined;
  const camera = ui?.camera as Dict | undefined;
  let precision = exact;
  if (camera && !Array.isArray(camera) && scalar(camera.x) && scalar(camera.y)) {
    const { x, y, ...rest } = camera;
    const keys = new Set(['x', 'y'].map((k) => spanKey(['patch', 'ui', 'camera', k])));
    pan = JSON.stringify([x, y, exact.filter(([key]) => keys.has(key))]);
    precision = exact.filter(([key]) => !keys.has(key));
    settings.ui = { ...ui, camera: rest };
  }
  guards.push(
    ['Settings / Wire document', ordered(envelope)],
    ['Settings / Wire patch', ordered(settings)],
    ['Settings / Wire connections', ordered(connections)],
  );
  if (precision.length)
    guards.push([
      'Settings / Wire numeric precision',
      precision.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ]);
  for (const { id, x, y } of positions) {
    const { bounds, class: kind, attributes, hidden, ...data } = dict(nodes[id]);
    const { width, height, x: _x, y: _y, ...extra } = dict(bounds);
    rows.push(['Node ' + id, { x, y, width, height }]);
    const key = 'Settings / Node ' + id;
    guards.push([key, ordered([data, extra])], [key + ' / class', ordered(kind)]);
    if (attributes !== undefined) guards.push([key + ' / attributes', ordered(attributes)]);
    if (hidden !== undefined) guards.push([key + ' / hidden fields', ordered(hidden)]);
  }
  const notes = [
    positions.length +
      ' nodes · ' +
      connections.length +
      ' connections · ' +
      controls.length +
      ' unconnected scalar inputs.',
    'Connection endpoints match node IDs. Port behavior, plugins, media and native rendering require Wire.',
  ];
  return {
    scope: 'Wire nodes, layout, connections, controls and project settings',
    rows,
    guards,
    notes,
    pan,
  };
}
export function wireControls(bytes: Uint8Array): Control[] {
  return read(bytes).controls;
}

type Parsed = ReturnType<typeof read>;
function rewrite(doc: Parsed, edits: { path: string[]; value: number }[]) {
  const changes = edits
    .map(({ path, value }) => {
      const span = doc.spans.get(spanKey(['patch', 'nodes', ...path]));
      check(span && scalar(value), 'Invalid numeric edit.');
      return { ...span, value };
    })
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  const output: string[] = [];
  for (const { start, end, value } of changes) {
    check(start >= cursor, 'Conflicting changes.');
    output.push(doc.text.slice(cursor, start), String(value));
    cursor = end;
  }
  const data = new TextEncoder().encode(output.join('') + doc.text.slice(cursor));
  read(data);
  return data;
}

/** Move the entire graph together, preserving spacing and connections. */
export function writeWireLayout(bytes: Uint8Array): Uint8Array {
  const doc = read(bytes);
  const dx = 64 - Math.min(...doc.positions.map((n) => n.x)),
    dy = 64 - Math.min(...doc.positions.map((n) => n.y));
  const edits: { path: string[]; value: number }[] = [];
  for (const { id, x, y } of doc.positions) {
    check(Math.max(Math.abs(x), Math.abs(y)) < 1e8, 'Graph too large for a reliable move.');
    if (dx) edits.push({ path: [id, 'bounds', 'x'], value: x + dx });
    if (dy) edits.push({ path: [id, 'bounds', 'y'], value: y + dy });
  }
  return rewrite(doc, edits);
}
export function writeWireConstant(bytes: Uint8Array, id: string, key: string, value: number): Uint8Array {
  const doc = read(bytes);
  const control = doc.controls.find((item) => item.id === id && item.key === key);
  check(control, 'Choose an unconnected numeric scalar.');
  check(
    scalar(value) &&
      (control.type === 'integer'
        ? Number.isSafeInteger(value)
        : Number.isFinite(Math.fround(value)) && (value === 0 || Math.fround(value) !== 0)),
    'Choose a finite number in the selected input type.',
  );
  if (control.value === value) return bytes.slice();
  return rewrite(doc, [{ path: [id, 'constants', key, 'value'], value }]);
}
