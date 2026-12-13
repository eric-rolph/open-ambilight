import { groups, validateRig, type Fixture } from './model';
import { buildPatch, type Patch } from './patch';

export type Budgets = ReadonlyMap<string, number>;
export type CircuitEdit = Partial<Pick<Fixture, 'circuit' | 'watts' | 'cable'>>;
export type CircuitDraft = { fixtures: Fixture[]; budgets: Budgets };
export const budgetFormat = 'open-ambilight/circuit-budgets/1';
export const budgetLimit = 16 * 1024 * 1024;
const nameOf = (s: string) => (s.trim() ? s : '');
const validName = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 256 && !/[\x00-\x1f]/.test(s);
const validBudget = (w: unknown): w is number =>
  typeof w === 'number' && Number.isFinite(w) && w > 0 && w <= Number.MAX_SAFE_INTEGER;
export function changeBudget(budgets: Budgets, circuit: string, watts?: number): Budgets {
  if (!validName(circuit) || !circuit.trim()) throw Error('Choose a named circuit to set a planning budget.');
  if (watts !== undefined && !validBudget(watts)) throw Error('Enter a positive budget in watts.');
  if (budgets.get(circuit) === watts) return budgets;
  if (watts !== undefined && !budgets.has(circuit) && budgets.size >= 8192)
    throw Error('Save up to 8,192 circuit budgets.');
  const next = new Map(budgets);
  if (watts === undefined) next.delete(circuit);
  else next.set(circuit, watts);
  return next;
}

export function writeBudgets(budgets: Budgets) {
  return JSON.stringify(
    { format: budgetFormat, budgets: Array.from(budgets, ([circuit, watts]) => ({ circuit, watts })) },
    null,
    2,
  );
}
export function readBudgets(raw: string): Budgets {
  if (raw.length > budgetLimit || new TextEncoder().encode(raw).length > budgetLimit)
    throw Error('Choose a circuit budget file up to 16 MiB.');
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (data?.format !== budgetFormat || !Array.isArray(data.budgets) || data.budgets.length > 8192)
    throw Error('Choose a Studio circuit budget JSON file with up to 8,192 rows.');
  const result = new Map<string, number>();
  for (const [index, item] of data.budgets.entries()) {
    if (
      !validName(item?.circuit) ||
      !item.circuit.trim() ||
      !validBudget(item.watts) ||
      result.has(item.circuit)
    )
      throw Error('Budget row ' + (index + 1) + ' needs a unique circuit name and a positive wattage.');
    result.set(item.circuit, item.watts);
  }
  return result;
}

export function changedFixture(before: Fixture, after: Fixture) {
  return before.circuit !== after.circuit || before.cable !== after.cable || before.watts !== after.watts;
}
export function changeCircuits(fixtures: Fixture[], selected: ReadonlySet<string>, edit: CircuitEdit) {
  if (!selected.size) throw Error('Select fixtures in the schedule.');
  if (!Object.keys(edit).length || Object.keys(edit).some((k) => !['circuit', 'watts', 'cable'].includes(k)))
    throw Error('Set a circuit, fixture wattage or cable length.');
  if ('circuit' in edit && !validName(edit.circuit)) throw Error('Use a circuit name up to 256 characters.');
  for (const key of ['watts', 'cable'] as const) {
    if (key in edit && !(Number.isFinite(edit[key]) && edit[key]! >= 0 && edit[key]! <= 100000))
      throw Error('Use a value between 0 and 100,000 for each fixture.');
  }
  let matched = 0,
    changed = false;
  const next = fixtures.map((f) => {
    if (!selected.has(f.id)) return f;
    matched++;
    const n = { ...f, ...edit };
    if (!changedFixture(f, n)) return f;
    changed = true;
    return n;
  });
  if (matched !== selected.size) throw Error('Fixture selection changed. Select those fixtures again.');
  if (!changed) return fixtures;
  validateRig(next);
  return next;
}

export interface CircuitRow {
  fixture: Fixture;
  index: number;
  start: string;
  end: string;
  errors: string[];
  key: string;
}
export interface Circuit {
  key: string;
  budget?: number;
  rows: CircuitRow[];
  watts: number;
  cable: number;
  missing: number;
  conflicts: number;
  universes: number[];
  over: boolean;
  incomplete: boolean;
}
const round = (n: number) => Number(n.toPrecision(14));
const addr = (u: number, c: number) => u + '.' + String(c).padStart(3, '0');
export function circuitBook(fixtures: Fixture[], budgets: Budgets, patch: Patch = buildPatch(fixtures)) {
  const map = new Map<string, Circuit>();
  const addresses = new Map<string, Set<number>>();
  let missing = 0,
    conflicts = 0,
    watts = 0,
    cable = 0,
    unassigned = 0;
  const rows = fixtures.map((f, i) => {
    const key = nameOf(f.circuit),
      p = patch.rows[i];
    // Paperwork edits never move addresses. Reuse the snapshot of patch
    // allocations within a draft, with a guard against reordered fixtures.
    if (
      !p ||
      f.id !== p.id ||
      f.dmxUniverse !== p.fixture.dmxUniverse ||
      f.dmxChannel !== p.fixture.dmxChannel
    )
      throw Error('The patch changed. Reopen the circuit schedule.');
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        budget: budgets.get(key),
        rows: [],
        watts: 0,
        cable: 0,
        missing: 0,
        conflicts: 0,
        universes: [],
        over: false,
        incomplete: !key,
      };
      map.set(key, group);
      addresses.set(key, new Set());
    }
    if (!key) unassigned++;
    group.watts += f.watts;
    group.cable += f.cable;
    watts += f.watts;
    cable += f.cable;
    if (!f.watts) {
      missing++;
      group.missing++;
      group.incomplete = true;
    }
    if (p.errors.length) {
      conflicts++;
      group.conflicts++;
    }
    const used = addresses.get(key)!;
    used.add(f.dmxUniverse);
    for (const part of p.spans) used.add(part.universe);
    const row = {
      fixture: f,
      index: i,
      key,
      start: addr(f.dmxUniverse, f.dmxChannel),
      end: addr(p.endUniverse, p.endChannel),
      errors: p.errors,
    };
    group.rows.push(row);
    return row;
  });
  const circuits = [...map.values()];
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  circuits.sort((a, b) => collator.compare(a.key, b.key));
  for (const c of circuits) {
    c.watts = round(c.watts);
    c.cable = round(c.cable);
    c.universes = [...addresses.get(c.key)!].sort((a, b) => a - b);
    c.over = c.budget !== undefined && c.watts > c.budget;
  }
  return {
    map,
    circuits,
    rows,
    watts: round(watts),
    cable: round(cable),
    missing,
    unassigned,
    conflicts,
    over: circuits.filter((c) => c.over).length,
  };
}
export type CircuitBook = ReturnType<typeof circuitBook>;
export function circuitRows(
  book: CircuitBook,
  key: string | undefined,
  search: string,
  filter: string,
  original: Fixture[],
) {
  const q = search.trim().toLowerCase();
  return (key === undefined ? book.rows : (book.map.get(key)?.rows ?? [])).filter((row) => {
    const { fixture: f, index } = row;
    if (filter === 'incomplete' && row.key && f.watts > 0) return false;
    if (filter === 'over' && !book.map.get(row.key)?.over) return false;
    if (filter === 'patch' && !row.errors.length) return false;
    if (filter === 'edited' && !changedFixture(original[index], f)) return false;
    if (!q) return true;
    if (/^#\d+$/.test(q)) return index + 1 === Number(q.slice(1));
    return [f.name, groups[f.group], f.id, f.circuit, row.start, ...row.errors]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}

export function circuitCsv(book: CircuitBook) {
  const encode = (v: string | number | undefined) => {
    if (v === undefined) return '';
    if (typeof v === 'number') return String(v);
    const guard = /^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(v) ? "'" : '';
    return '"' + guard + v.replaceAll('"', '""') + '"';
  };
  const lines = [
    'Row,Circuit,Fixtures,Known W,Missing W count,Entered cable m,Planning budget W,Over budget,Incomplete,Patch issues,Universes,Fixture number,Fixture ID,Name,Group,Enabled,DMX start,DMX end',
  ];
  const output = (...values: (string | number | undefined)[]) => lines.push(values.map(encode).join(','));
  const yes = (flag: boolean) => (flag ? 'Yes' : 'No');
  for (const c of book.circuits) {
    output(
      'Circuit',
      c.key,
      c.rows.length,
      c.watts,
      c.missing,
      c.cable,
      c.budget,
      c.budget === undefined ? '' : yes(c.over),
      yes(c.incomplete),
      c.conflicts,
      c.universes.join(' '),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    );
    for (const r of c.rows) {
      const f = r.fixture;
      output(
        'Fixture',
        c.key,
        '',
        f.watts || undefined,
        f.watts ? 0 : 1,
        f.cable,
        '',
        '',
        yes(!c.key || !f.watts),
        r.errors.join(' '),
        '',
        r.index + 1,
        f.id,
        f.name,
        groups[f.group],
        yes(f.enabled),
        r.start,
        r.end,
      );
    }
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
