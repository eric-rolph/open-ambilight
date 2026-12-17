import { type Fixture, type Show, type Cue } from './model';
import { type GoboWheel, goboWheels, goboSlots, wheelSelector, driveWidth, isWheel } from './goboSlots';
import { type TrackingRow, type Edit, editTrackingBatch, instruction } from './tracking';
import { guardProtectedTracking } from './trackingCommands';
import { fieldKept } from './programFields';
import { serializeNative } from './fixtureStorage';
import { cook } from './recipeDesk';

export type OpticalIntent = 'inherit' | 'texture' | 'fan' | 'halo' | 'clear';
type Request = Exclude<OpticalIntent, 'inherit'>;
type Review = { applied: number; kept: number; unavailable: number; detail: string };
type Wheel = { key: GoboWheel; open: string; slots: string[]; inserted: boolean; drive: boolean };
type Unit = { f: Fixture; wheels: Wheel[]; texture?: Wheel; fan?: Wheel; halo?: Wheel };

// All positions come from the same verified selector table as the patch.
// Do not infer a motor from a label, or treat a numbered macro as a detent.
function units(show: Pick<Show, 'fixtures'>): Unit[] {
  return show.fixtures
    .filter((f) => f.enabled)
    .map((f) => {
      const wheels: Wheel[] = [];
      const mode = f.personality;
      if (mode?.catalog)
        for (const key of goboWheels) {
          const [open, ...positions] = goboSlots(f, key);
          if (!open || open.byte !== 0 || !open.value.endsWith(':0')) continue;
          const slots = positions.filter((s) => /:[1-9]\d*$/.test(s.value)).map((s) => s.value);
          if (!slots.length) continue;
          wheels.push({
            key,
            open: open.value,
            slots,
            inserted: (mode.channels[wheelSelector(mode, key)].value ?? 0) !== open.byte,
            drive: !!driveWidth(mode, key),
          });
        }
      const get = (key: GoboWheel) => wheels.find((w) => w.key === key);
      const preferred =
        f.group === 'floor' ? 'secondGobo' : f.group === 'wings' ? 'fixedGobo' : 'indexedGobo';
      return {
        f,
        wheels,
        texture: get(preferred) ?? get('indexedGobo') ?? get('fixedGobo') ?? get('secondGobo'),
        fan: get('prism2'),
        halo: get('prism1'),
      };
    });
}

/** Hardware counts only. Ownership and cue boundaries are checked at compile time. */
export function opticalInventory(show: Pick<Show, 'fixtures'>) {
  const rig = units(show);
  return {
    enabled: rig.length,
    texture: rig.filter((u) => u.texture).length,
    fan: rig.filter((u) => u.fan).length,
    halo: rig.filter((u) => u.halo).length,
    clear: rig.filter((u) => u.wheels.length).length,
  };
}

const lanes = ['gobo', ...goboWheels] as const;
function reservations(show: Show) {
  const reserved = new Set<string>();
  // A mark can prepare all wheel attributes before the marked cue. Playback
  // steps can also be called at any point, independently of the main clock.
  for (const cue of show.cues)
    for (const [id, mark] of Object.entries(cue.marks ?? {}))
      if (mark.lanes.includes('gobo')) reserved.add(id);
  for (const x of show.executors ?? [])
    for (const step of x.steps)
      for (const [id, row] of Object.entries(step.tracking ?? {}))
        if (lanes.some((k) => row[k])) reserved.add(id);
  return reserved;
}

// Keep authored spans separate from generated restorations. An unprotected
// release frees the lane on the following cue. Never replace the release.
function owners(cue: Cue, active: Map<string, TrackingRow>) {
  const touched = new Set<string>();
  for (const [id, row] of Object.entries(cue.tracking ?? {})) {
    for (const key of lanes) {
      const move = row[key];
      if (!move) continue;
      touched.add(id);
      const held = active.get(id) ?? {};
      if (move.value !== null || move.protected || move.kind === 'block')
        Object.assign(held, { [key]: move });
      else delete held[key];
      if (Object.keys(held).length) active.set(id, held);
      else active.delete(id);
    }
  }
  return touched;
}

type Selection = { key: GoboWheel; value: string };
function selection(unit: Unit, intent: Request, cue: Cue): Selection[] {
  if (intent === 'clear')
    return unit.wheels.filter((w) => w.inserted).map((w) => ({ key: w.key, value: w.open }));
  const wheel = unit[intent]!;
  const { f } = unit;
  const motion = cue.arc?.motion ?? 50;
  const mirror = f.x < 0.5 ? 'forward' : 'reverse';
  let suffix = '',
    slot = 0;
  if (intent === 'texture') {
    // A returning phrase reuses its motif. Stage roles provide complementary
    // artwork without implying that two manufacturers share the same glass.
    const motif =
      cue.phraseFamily ??
      { steady: 0, rise: 3, fall: 4, strike: 2, swell: 1, echo: 5, breathe: 6 }[cue.arc?.shape ?? 'steady'];
    slot = (motif + (f.group === 'floor' ? 1 : f.group === 'wings' ? 2 : 0)) % wheel.slots.length;
    if (wheel.drive) suffix = '@index' + Math.round(12 + 76 * f.x);
  } else if (intent === 'fan' && wheel.drive) {
    // Splay the linear inserts across the physical rig, independent of patch order.
    const spread = 0.2 + (0.6 * (cue.arc?.width ?? 80)) / 100;
    suffix = '@index' + Math.round(50 + 100 * (f.x - 0.5) * spread);
  } else if (intent === 'halo' && wheel.drive) {
    suffix = motion > 0 ? '@' + mirror + Math.max(1, Math.round(motion * 0.4)) : '@index50';
  }
  return [{ key: wheel.key, value: wheel.slots[slot] + suffix }];
}

const names = { texture: 'Gobo texture', fan: 'Linear prism', halo: 'Circular prism', clear: 'Open wheels' };
const encoder = new TextEncoder();
const size = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

/** Return a candidate main stack and a fixture-level explanation per cue.
 * No controls in a profile, executor or output plan are changed. */
export function orchestrateOptics(
  show: Show,
  intents: readonly OpticalIntent[],
  excluded: ReadonlySet<number> = new Set(),
) {
  if (
    show.cues.length !== intents.length ||
    show.cues.some(
      (_, i) =>
        typeof intents[i] !== 'string' || (intents[i] !== 'inherit' && !Object.hasOwn(names, intents[i])),
    )
  )
    throw Error('Choose one supported optical intent for every cue.');
  const rows: Review[] = show.cues.map(() => ({ applied: 0, kept: 0, unavailable: 0, detail: '' }));
  const skip = (i: number) => excluded.has(i) || !!show.cues[i]?.arc?.locked;
  if (intents.every((intent, i) => intent === 'inherit' || skip(i))) return { show, rows };
  const rig = units(show);
  const reserved = reservations(show);
  const patch = show.desk && new Map(show.fixtures.map((f) => [f.id, f]));
  const active = new Map<string, TrackingRow>();
  const cues = show.cues.slice();
  let changed = false;
  let remaining: number | undefined;
  for (let i = 0; i < cues.length; i++) {
    const cue = show.cues[i],
      intent = intents[i],
      row = rows[i];
    const touched = owners(cue, active);
    if (intent === 'inherit' || skip(i)) continue;
    // A linked recipe owns its resolved members even during a dark step.
    if (show.desk && patch)
      for (const line of cue.recipes ?? []) {
        const { p, members } = cook(show.desk, line, patch);
        if (p.attr === 'gobo' || isWheel(p.attr))
          for (const { id } of members) touched.add(id);
      }
    const edits: Edit[] = [];
    const savedGobos = cue.layers.filter(l=>l.enabled && (fieldKept(l,'gobo') || !!l.links?.beam));
    let boundary = 0,
      open = 0,
      busy = 0;
    for (const unit of rig) {
      const { id } = unit.f;
      if (intent === 'clear' ? !unit.wheels.length : !unit[intent]) {
        row.unavailable++;
        continue;
      }
      if (
        active.has(id) ||
        touched.has(id) ||
        reserved.has(id) ||
        savedGobos.some(l=>l.mask ? l.mask.includes(id) : l.target==='all' || l.target===unit.f.group) ||
        (intent !== 'clear' && unit.wheels.some((w) => w.inserted))
      ) {
        busy++;
        continue;
      }
      const moves = selection(unit, intent, cue);
      if (!moves.length) {
        open++;
        continue;
      }
      if (skip(i + 1) && moves.some((m) => !instruction(show.cues[i + 1], id, m.key))) {
        boundary++;
        continue;
      }
      for (const { key, value } of moves)
        edits.push({ id, index: 0, attr: key, value, owner: 'assistant', operation: 'only' });
      row.applied++;
    }
    row.kept = busy + boundary + open;
    if (edits.length) {
      // A two-cue window is sufficient because the source scan excludes all
      // held instructions. Adjacent moves replace only our own null restore.
      const before = cues.slice(i, i + 2);
      const after = editTrackingBatch(before, edits);
      remaining ??= 16 * 1024 * 1024 - encoder.encode(serializeNative(show)).length;
      const growth = size(after) - size(before);
      if (growth > remaining) {
        row.kept += row.applied;
        row.applied = 0;
        row.detail = 'Optics skipped · 16 MiB project limit';
        continue;
      }
      remaining -= growth;
      cues[i] = after[0];
      if (after[1] !== before[1]) cues[i + 1] = after[1];
      changed = true;
    }
    row.detail = [
      names[intent] + ' · ' + row.applied + ' programmed',
      busy && busy + ' reserved',
      boundary && boundary + ' need a writable restore',
      open && open + ' already open',
      row.unavailable && row.unavailable + ' unsupported',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  if (!changed) return { show, rows };
  const result = { ...show, cues };
  guardProtectedTracking(show, result);
  return { show: result, rows };
}
