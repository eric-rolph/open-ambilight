import './graphPanel.css';
import {
  createElement,
  AudioLines,
  Cable,
  SlidersHorizontal,
  Plus,
  Network,
  Trash2,
  ArrowUpRight,
  GripVertical,
} from 'lucide';
import {
  graphBounds,
  kinds,
  makeNode,
  sockets,
  validateGraph,
  type Graph,
  type GraphNode,
  type GraphKind,
  type GraphEngine,
} from './graph';
import { sources, targets, zones, type Lane, type Source } from './routes';

const glyph = (shape: typeof Cable, size = 15) =>
  createElement(shape, { width: size, height: size, 'aria-hidden': 'true', 'stroke-width': 1.7 }).outerHTML;
const opts = (rows: Record<string, string>) =>
  Object.entries(rows)
    .map(([v, k]) => `<option value="${v}">${k}</option>`)
    .join('');
const modes = Object.fromEntries(Object.entries(kinds).filter(([k]) => k !== 'input'));
const label = (n: GraphNode) => (n.kind === 'input' ? sources[n.source!] : kinds[n.kind]);
const hint = (n: GraphNode) => {
  switch (n.kind) {
    case 'input':
      switch (n.source) {
        case 'cc':
        case 'note':
          return 'Ch ' + n.channel + ' · ' + n.number;
        case 'x':
        case 'y':
        case 'down':
          return 'Touch pad';
        case 'osc':
          return 'Preview level';
        default:
          return 'Sound';
      }
    case 'add':
      return 'A + B · limit 100%';
    case 'max':
      return 'Higher of A and B';
    case 'multiply':
      return 'A × B';
    case 'mix':
      return 'A → B · ' + n.value + '%';
    case 'gate':
      return 'Open at ' + n.value + '%';
    case 'constant':
      return n.value + '%';
    case 'invert':
      return '100% − A';
    case 'envelope':
      return n.attack + ' / ' + n.release + ' ms';
  }
};
const column = 204,
  row = 116,
  width = 158;
const fixed = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));
const nodeBy = (g: Graph, key: string) => g.nodes.find((n) => n.id === key)!;
const nextId = (g: Graph) => {
  let i = 1;
  while (nodeBy(g, 'n' + i)) i++;
  return 'n' + i;
};
function arrange(graph: Graph) {
  const columns = new Map<string, number>();
  function depth(n: GraphNode): number {
    if (columns.has(n.id)) return columns.get(n.id)!;
    const d = Math.max(n.a ? 1 + depth(nodeBy(graph, n.a)) : 0, n.b ? 1 + depth(nodeBy(graph, n.b)) : 0);
    columns.set(n.id, d);
    return d;
  }
  const counts = new Map<number, number>();
  return graph.nodes.map((n) => {
    const d = depth(n);
    let x = d % 20;
    while ((counts.get(x) ?? 0) >= 20) x = (x + 1) % 20;
    const y = counts.get(x) ?? 0;
    counts.set(x, y + 1);
    return { ...n, x: 28 + x * column, y: 24 + y * row };
  });
}

type Destination = { lane: number } | { node: string; key: 'a' | 'b' };
type Drag = {
  pointer: number;
  id: string;
  x: number;
  y: number;
  left: number;
  top: number;
  moved?: boolean;
  wire?: boolean;
};
const defaults =
  'Drag a wire from a right socket to a left socket, or click both. Click a connected input to detach.';

export function graphPanel(
  el: HTMLElement,
  graph: Graph,
  lanes: Lane[],
  change: (next: Graph) => void,
  selectLane: (i: number) => void,
) {
  graph = validateGraph(graph, lanes.length);
  const root = document.createElement('section');
  root.className = 'sg-graph';
  root.setAttribute('aria-label', 'Signal graph');
  root.innerHTML = `<div class="sg-tools">
  <select aria-label="New node type"><optgroup label="Inputs">${opts(sources)}</optgroup><optgroup label="Processing">${opts(modes)}</optgroup></select>
  <button type="button" class="sg-add">${glyph(Plus)} Add node</button>
  <button type="button" class="sg-arrange" title="Arrange nodes in signal order">${glyph(Network)} Arrange</button>
  <span class="sg-count"></span>
 </div>
 <div class="sg-viewport" tabindex="0" aria-label="Signal wiring canvas">
   <div class="sg-sheet"><svg class="sg-wires" aria-hidden="true"></svg><div class="sg-cards"></div></div>
 </div>
 <div class="sg-properties"></div>
 <div class="sg-tip" role="status"></div>`;
  el.append(root);
  const at = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const view = at('.sg-viewport'),
    sheet = at('.sg-sheet'),
    cards = at('.sg-cards'),
    summary = at('.sg-properties');
  const svg = root.querySelector('svg.sg-wires')!;
  const add = at<HTMLButtonElement>('.sg-add'),
    type = at<HTMLSelectElement>('.sg-tools select');
  type.value = 'bass';
  let selected = graph.nodes[0]?.id,
    route = -1;
  let source = '',
    dest: Destination | undefined,
    drag: Drag | undefined;
  let floating: { x: number; y: number } | undefined;
  let outX = 0;
  let editingNumber = false;
  let lastMeter = -Infinity;
  const meters = new Map<string, HTMLElement>();
  const reads: { id: string; card: HTMLElement; out: HTMLOutputElement }[] = [];
  const tip = (msg = defaults, bad = false) => {
    const p = at('.sg-tip');
    p.textContent = msg;
    p.classList.toggle('sg-problem', bad);
  };
  const clear = () => {
    source = '';
    dest = undefined;
    floating = undefined;
    drag = undefined;
  };
  function edit(next: Graph) {
    try {
      change(validateGraph(next, lanes.length));
      return true;
    } catch (e) {
      clear();
      draw();
      tip(e instanceof Error ? e.message : 'Check the node settings.', true);
      return false;
    }
  }
  function patch(id: string, diff: Partial<GraphNode>) {
    edit({ ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...diff } : n)) });
  }
  function endpoint(port: Destination) {
    return 'lane' in port ? graph.outputs[port.lane] : nodeBy(graph, port.node)[port.key];
  }
  function connect(port: Destination, from: string) {
    clear();
    const next = structuredClone(graph);
    if ('lane' in port) {
      next.outputs[port.lane] = from || null;
      selected = '';
      route = port.lane;
    } else {
      const n = nodeBy(next, port.node);
      if (from) n[port.key] = from;
      else delete n[port.key];
      selected = port.node;
      route = -1;
    }
    if (edit(next)) tip(from ? 'Connected.' : 'lane' in port ? 'Direct route restored.' : 'Wire removed.');
  }
  function remove(id: string) {
    clear();
    const next = structuredClone(graph);
    next.nodes = next.nodes.filter((n) => n.id !== id);
    for (const n of next.nodes) {
      if (n.a === id) delete n.a;
      if (n.b === id) delete n.b;
    }
    next.outputs = next.outputs.map((key) => (key === id ? null : key));
    selected = '';
    route = -1;
    if (edit(next)) tip('Node removed. Any disconnected routes use their direct inputs.');
  }
  function resize() {
    const maxX = Math.max(0, ...graph.nodes.map((n) => n.x));
    outX = Math.max(240, view.clientWidth - width - 26, maxX + column);
    sheet.style.width = outX + width + 24 + 'px';
    sheet.style.height = Math.max(24 + (lanes.length - 1) * row, ...graph.nodes.map((n) => n.y)) + row + 'px';
    for (const o of cards.querySelectorAll<HTMLElement>('[data-output]')) o.style.left = outX + 'px';
    wires();
  }
  function positions() {
    const points = new Map<string, { x: number; y: number }>();
    for (const [id, element] of meters) points.set(id, { x: element.offsetLeft, y: element.offsetTop });
    return points;
  }
  function wires() {
    const pts = positions();
    const paths: string[] = [];
    function wire(id: string, x: number, y: number, active = false) {
      const p = pts.get(id);
      if (!p) return;
      const sx = p.x + width,
        sy = p.y + 42;
      const turn = Math.max(30, Math.abs(x - sx) * 0.43);
      paths.push(
        `<path class="${active ? 'sg-pending' : id === selected ? 'sg-hot' : ''}" d="M${sx} ${sy} C${sx + turn} ${sy} ${x - turn} ${y} ${x} ${y}"/>`,
      );
    }
    for (const n of graph.nodes) {
      const p = pts.get(n.id);
      if (!p) continue;
      if (n.a) wire(n.a, p.x, p.y + (sockets(n.kind).length === 1 ? 42 : 24));
      if (n.b) wire(n.b, p.x, p.y + 60);
    }
    graph.outputs.forEach((id, i) => {
      if (id) wire(id, outX, 24 + i * row + 42);
    });
    if (source && floating) wire(source, floating.x, floating.y, true);
    svg.innerHTML = paths.join('');
  }
  function summaryFields() {
    const n = nodeBy(graph, selected);
    const editWire = (key: string, current: string | null | undefined, caption: string, fallback: string) =>
      `<label>${caption}<select data-wire="${key}"><option value="">${fallback}</option>${graph.nodes.map((other, i) => (other.id === selected ? '' : `<option value="${other.id}" ${current === other.id ? 'selected' : ''}>${i + 1} · ${label(other)}</option>`)).join('')}</select></label>`;
    if (!n) {
      summary.innerHTML = lanes[route]
        ? `<strong>Route ${route + 1}</strong>${editWire('out', graph.outputs[route], 'Feed', 'Direct · ' + sources[lanes[route].source])}<button type="button" class="sg-route">Edit route ${glyph(ArrowUpRight)}</button>`
        : '<span>Select a node to edit it, or a destination to change its route.</span>';
      const open = summary.querySelector<HTMLButtonElement>('.sg-route');
      if (open) open.onclick = () => selectLane(route);
      return;
    }
    const num = (
      key: 'number' | 'channel' | 'value' | 'attack' | 'release',
      title: string,
      max: number,
      min = 0,
    ) =>
      `<label>${title}<input type="number" data-field="${key}" min="${min}" max="${max}" step="1" value="${n[key]}"></label>`;
    let fields = '';
    if (n.kind === 'input') {
      fields = `<label>Source<select data-field="source">${opts(sources)}</select></label>`;
      if (n.source === 'cc' || n.source === 'note')
        fields += num('channel', 'MIDI ch', 16, 1) + num('number', n.source === 'cc' ? 'CC' : 'Note', 127);
    }
    if (n.value !== undefined)
      fields += num(
        'value',
        n.kind === 'mix' ? 'B %' : n.kind === 'gate' ? 'Open %' : 'Level %',
        100,
        n.kind === 'gate' ? 1 : 0,
      );
    if (n.kind === 'envelope')
      fields += num('attack', 'Attack ms', 3000) + num('release', 'Release ms', 5000);
    summary.innerHTML =
      `<strong>${graph.nodes.indexOf(n) + 1} · ${kinds[n.kind]}</strong>` +
      sockets(n.kind)
        .map((k) => editWire(k, n[k], k.toUpperCase(), 'No input'))
        .join('') +
      fields +
      `<button type="button" class="sg-delete" title="Remove node" aria-label="Remove ${label(n)}">${glyph(Trash2)}</button>`;
    if (n.source) at<HTMLSelectElement>('[data-field="source"]').value = n.source;
    at('.sg-delete').onclick = () => remove(n.id);
  }
  summary.onchange = (event) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)) return;
    const key = field.dataset.wire;
    if (key) {
      connect(key === 'out' ? { lane: route } : { node: selected, key: key as 'a' | 'b' }, field.value);
      summary.querySelector<HTMLElement>(`[data-wire="${key}"]`)?.focus({ preventScroll: true });
      return;
    }
    const property = field.dataset.field;
    if (!property) return;
    if (!field.checkValidity() || !field.value) {
      const n = nodeBy(graph, selected);
      field.value = String(n[property as keyof GraphNode]);
      tip(
        'Enter a whole number from ' + field.getAttribute('min') + ' to ' + field.getAttribute('max') + '.',
        true,
      );
      return;
    }
    if (field instanceof HTMLInputElement) {
      // A blur commits this field during Tab or pointerdown. Keep the next focus target alive.
      editingNumber = true;
      try {
        patch(selected, { [property]: Number(field.value) });
      } finally {
        editingNumber = false;
      }
    } else {
      patch(selected, { source: field.value as Source });
      summary.querySelector<HTMLElement>('[data-field="source"]')?.focus({ preventScroll: true });
    }
  };

  function focusCard() {
    for (const el of cards.querySelectorAll<HTMLElement>('.sg-card')) {
      el.classList.toggle('sg-active', el.dataset.node === selected || Number(el.dataset.output) === route);
    }
    for (const el of cards.querySelectorAll<HTMLElement>('[data-pin]')) {
      el.classList.toggle('sg-armed', !!source && el.dataset.pin === source);
    }
    summaryFields();
    wires();
  }
  function draw() {
    clear();
    tip();
    meters.clear();
    reads.length = 0;
    lastMeter = -Infinity;
    if (!nodeBy(graph, selected)) selected = '';
    if (!lanes[route]) route = -1;
    at('.sg-count').textContent = graph.nodes.length + ' / ' + graphBounds.nodes;
    add.disabled = graph.nodes.length >= graphBounds.nodes;
    const card = (
      data: string,
      x: number,
      y: number,
      name: string,
      sub: string,
      type: string,
      category: string,
    ) => {
      const icon = type === 'input' ? AudioLines : type === 'output' ? Cable : SlidersHorizontal;
      return `<article class="sg-card sg-${type}" ${data} style="left:${x}px;top:${y}px">
      <button type="button" class="sg-title" title="${name} · ${sub}" aria-label="${category} · ${name}">
       <span>${glyph(icon, 13)}${category}${type !== 'output' ? glyph(GripVertical, 14) : ''}</span>
       <b>${name}</b><small>${sub}</small>
      </button>`;
    };
    const incoming = (key: string, name: string, id?: string | null, two = false) =>
      `<button type="button" data-in="${key}" class="sg-pin sg-in${id ? ' sg-full' : ''}${two ? ' sg-dual' : ''}" aria-label="${name} · ${id ? 'Disconnect or replace' : 'Connect'} input ${key.toUpperCase()}" title="${id ? 'Click to disconnect' : 'Choose source'}">${two ? key.toUpperCase() : ''}</button>`;
    cards.innerHTML =
      graph.nodes
        .map((n, i) => {
          const ports = sockets(n.kind),
            name = label(n),
            kind = n.kind === 'input' ? 'input' : 'math';
          return (
            card(
              `data-node="${n.id}"`,
              n.x,
              n.y,
              name,
              hint(n),
              kind,
              String(i + 1).padStart(2, '0') + ' · ' + (kind === 'input' ? 'Source' : 'Process'),
            ) +
            ports.map((k) => incoming(k, name, n[k], ports.length === 2)).join('') +
            `<button type="button" class="sg-pin sg-out" data-pin="${n.id}" title="Connect output" aria-label="Connect ${i + 1} · ${name} output"></button><output>—</output><i></i></article>`
          );
        })
        .join('') +
      lanes
        .map(
          (lane, i) =>
            card(
              `data-output="${i}"`,
              outX,
              24 + i * row,
              targets[lane.target],
              zones[lane.zone],
              'output',
              'Route ' + (i + 1),
            ) +
            incoming('route', 'Route ' + (i + 1), graph.outputs[i]) +
            `<output title="Feed before route mapping">${!lane.on ? 'Off' : graph.outputs[i] ? '—' : 'Direct'}</output><i></i></article>`,
        )
        .join('');
    cards.querySelectorAll<HTMLElement>('[data-node]').forEach((n) => meters.set(n.dataset.node!, n));
    cards.querySelectorAll<HTMLElement>('.sg-card').forEach((card) => {
      const i = Number(card.dataset.output);
      const id = card.dataset.node ?? (lanes[i]?.on ? graph.outputs[i] : null);
      if (id) reads.push({ id, card, out: card.querySelector('output')! });
    });
    resize();
    focusCard();
  }
  function destination(pin: HTMLElement): Destination {
    const data = pin.closest<HTMLElement>('.sg-card')!.dataset;
    return data.node ? { node: data.node, key: pin.dataset.in as 'a' | 'b' } : { lane: Number(data.output) };
  }
  function chooseInput(pin: HTMLElement) {
    const port = destination(pin);
    if (source || endpoint(port)) connect(port, source);
    else {
      dest = port;
      for (const p of cards.querySelectorAll('.sg-pin')) p.classList.toggle('sg-armed', p === pin);
      tip('Choose an output socket to complete this wire. Escape cancels.');
    }
  }
  function chooseOutput(id: string) {
    if (dest) {
      connect(dest, id);
      return;
    }
    source = source === id ? '' : id;
    selected = id;
    route = -1;
    focusCard();
    tip(
      source ? 'Choose a left socket to connect ' + label(nodeBy(graph, id)) + '. Escape cancels.' : defaults,
    );
  }
  function cancel() {
    clear();
    tip();
    for (const pin of cards.querySelectorAll('.sg-armed')) pin.classList.remove('sg-armed');
    wires();
  }
  cards.onclick = (event) => {
    const b = (event.target as Element).closest('button');
    if (!b) return;
    if (b.dataset.pin) {
      chooseOutput(b.dataset.pin);
      return;
    }
    if (b.dataset.in) {
      chooseInput(b);
      return;
    }
    cancel();
    const data = b.closest<HTMLElement>('.sg-card')!.dataset;
    selected = data.node ?? '';
    route = selected ? -1 : Number(data.output);
    focusCard();
  };
  cards.onpointerdown = (event) => {
    if (event.button !== 0 || drag) return;
    const b = (event.target as Element).closest('button');
    const id = b?.closest<HTMLElement>('[data-node]')?.dataset.node;
    if (!b || !id || b.dataset.in) return;
    const n = nodeBy(graph, id);
    b.setPointerCapture(event.pointerId);
    drag = {
      pointer: event.pointerId,
      id,
      x: event.clientX,
      y: event.clientY,
      left: n.x,
      top: n.y,
      wire: !!b.dataset.pin,
    };
  };
  cards.onpointermove = (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const dx = event.clientX - drag.x,
      dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    selected = drag.id;
    route = -1;
    if (drag.wire) {
      source = drag.id;
      const r = sheet.getBoundingClientRect();
      floating = { x: event.clientX - r.left, y: event.clientY - r.top };
    } else {
      const el = meters.get(drag.id)!;
      el.style.left = Math.max(16, fixed(drag.left + dx, graphBounds.x)) + 'px';
      el.style.top = fixed(drag.top + dy, graphBounds.y) + 'px';
    }
    wires();
  };
  cards.onpointerup = (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { id, moved, wire } = drag;
    drag = undefined;
    if (!moved) return;
    if (wire) {
      const pin = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-in]');
      if (pin && cards.contains(pin)) connect(destination(pin), id);
      else draw();
    } else {
      const el = meters.get(id)!;
      patch(id, { x: el.offsetLeft, y: el.offsetTop });
    }
  };
  cards.onpointercancel = () => draw();
  view.onclick = (event) => {
    if (!(event.target as Element).closest('.sg-card')) cancel();
  };
  root.onkeydown = (event) => {
    if (event.key === 'Escape' && (source || dest || drag)) {
      event.stopPropagation();
      event.preventDefault();
      draw();
      return;
    }
    const el = (event.target as Element).closest<HTMLElement>('[data-node]');
    if (!el || !(event.target as Element).classList.contains('sg-title')) return;
    const id = el.dataset.node!,
      n = nodeBy(graph, id);
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      remove(id);
      return;
    }
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!dx && !dy) return;
    event.preventDefault();
    event.stopPropagation();
    selected = id;
    route = -1;
    const amount = event.shiftKey ? 32 : 8;
    patch(id, {
      x: Math.max(16, fixed(n.x + dx * amount, graphBounds.x)),
      y: fixed(n.y + dy * amount, graphBounds.y),
    });
    meters.get(id)?.querySelector('button')?.focus();
  };
  add.onclick = () => {
    const id = nextId(graph);
    const input = Object.hasOwn(sources, type.value);
    const kind = input ? 'input' : (type.value as GraphKind);
    const prev = nodeBy(graph, selected);
    const n = makeNode(kind, id, 28 + Math.round(view.scrollLeft), 24 + Math.round(view.scrollTop));
    if (input) n.source = type.value as Source;
    if (prev && sockets(kind).length) {
      n.x = prev.x + column;
      n.y = prev.y;
      n.a = prev.id;
    }
    // Avoid obscuring a wire or node when adding a second branch.
    for (let i = 0; i <= graph.nodes.length; i++) {
      if (n.y > graphBounds.y) {
        n.y = 24;
        n.x += column;
      }
      if (n.x > graphBounds.x) n.x = 28;
      if (!graph.nodes.some((other) => Math.abs(other.x - n.x) < width + 18 && Math.abs(other.y - n.y) < 100))
        break;
      n.y += row;
    }
    selected = id;
    route = -1;
    if (edit({ ...graph, nodes: [...graph.nodes, n] })) {
      meters.get(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      tip(
        n.a
          ? 'Input A is connected to the selected node. Wire the new output to a route.'
          : 'Connect the right socket to a node or route.',
      );
    }
  };
  at('.sg-arrange').onclick = () => {
    if (edit({ ...graph, nodes: arrange(graph) })) view.scrollTo(0, 0);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(view);
  draw();
  return {
    update(next: Graph, l: Lane[]) {
      graph = validateGraph(next, l.length);
      lanes = l;
      if (editingNumber) {
        const n = nodeBy(graph, selected),
          card = meters.get(selected);
        if (n && card) {
          card.querySelector('small')!.textContent = hint(n);
          card.querySelector('button')!.title = label(n) + ' · ' + hint(n);
          tip();
          return;
        }
      }
      draw();
    },
    meter(engine: GraphEngine) {
      const now = performance.now();
      if (now - lastMeter < 48) return;
      lastMeter = now;
      for (const { id, card, out } of reads) {
        const v = engine.values.get(id);
        const label = v === undefined ? '—' : Math.round(v * 100) + '%';
        if (out.textContent !== label) {
          out.textContent = label;
          card.style.setProperty('--read', String(v ?? 0));
        }
      }
    },
    dispose() {
      observer.disconnect();
      root.remove();
      meters.clear();
      reads.length = 0;
    },
  };
}
