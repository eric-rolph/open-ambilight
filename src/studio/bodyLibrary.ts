import type { EquipmentBody } from './equipment';
import type { Fixture, Venue } from './model';
import type { BodyLink } from './equipmentCatalog';
import { stockBody } from './patchMoving';
import { fixtureFrame, place } from './equipmentPose';
import { isLamp } from './heads';
import { stableUuid } from './mvr';

type Bound = { studio?: boolean; key: string; body: EquipmentBody; source: string };
const linked = new Map<string, Bound>();
const signature = (f: Fixture) =>
  JSON.stringify([
    f.kind,
    f.profile,
    f.ledCount,
    f.personality?.manufacturer,
    f.personality?.name,
    f.personality?.mode,
    f.personality?.catalog,
    f.personality?.cells,
    f.personality?.panRange,
    f.personality?.tiltRange,
    f.personality?.channels.map((c) => [c.role, c.cell, c.value, c.range]),
  ]);
/** Reconnect an exact inventory without touching the patch. A verified CAD
 * return already passed the full embedded file and UUID comparison. For
 * other inputs require the same identities and complete editable slot map. */
export function rematchBodies(
  current: Fixture[],
  rig: { fixtures: Fixture[]; cadMatch?: boolean },
  entries: BodyLink[],
) {
  if (current.length !== rig.fixtures.length || !entries.length) return [];
  const indexes = new Map(current.map((f, i) => [stableUuid(f.id).toLowerCase(), i]));
  if (indexes.size !== current.length) return [];
  const positions: number[] = [];
  for (const f of rig.fixtures) {
    const key = stableUuid(f.id).toLowerCase();
    const to = indexes.get(key);
    if (to === undefined || (!rig.cadMatch && signature(f) !== signature(current[to]))) return [];
    positions.push(to);
    indexes.delete(key);
  }
  return entries.flatMap((entry) => {
    const rows = entry.rows
      .map((i) => positions[i])
      .filter((i) => current[i] && readyBody(current[i], entry.body));
    return rows.length ? [{ ...entry, studio: entry.studio || rig.cadMatch, rows }] : [];
  });
}
export function clearBodies() {
  linked.clear();
}
export function readyBody(f: Fixture, body: EquipmentBody) {
  // Split assemblies have local cell indices. One row cannot provide all
  // of their pixel streams, even if the per-break cell counts happen to match.
  if ((body.breakCount ?? 1) > 1 || body.beams.some(b => b.dmxBreak !== undefined)) return false;
  if (!body.parts.length || !body.beams.length || body.beams.length > 1024) return false;
  if (
    body.beams.some(
      (b) =>
        b.cell !== undefined &&
        (!Number.isInteger(b.cell) || b.cell < 1 || b.cell > Math.min(f.ledCount, 2048)),
    )
  )
    return false;
  if (isLamp(f)) {
    return (
      body.beams.filter((b) => !b.glow).length === 1 &&
      (f.kind !== 'moving_head' ||
        (!!body.tilt && !!body.pan && body.beams.some((b) => !b.glow && b.joint === 'tilt')))
    );
  }
  return body.beams.every((b) => b.glow && b.cell);
}
/** Private mesh data is held once per mode for the session. Do not insert
 * third-party model data in public shows, history, AI input or storage. */
export function bindBodies(fixtures: Fixture[], entries: BodyLink[]) {
  const next = new Map<string, Bound>();
  for (const { rows, body, source, studio } of entries)
    for (const i of rows) {
      const f = fixtures[i];
      if (!f || !readyBody(f, body)) continue;
      next.set(f.id, { key: signature(f), source, body, studio });
    }
  clearBodies();
  for (const [k, v] of next) linked.set(k, v);
}
export function linkedBody(f: Fixture) {
  const b = linked.get(f.id);
  return b?.key === signature(f) ? b : undefined;
}
export function bodyInventory(fixtures: Fixture[]) {
  const groups = new Map<EquipmentBody, BodyLink>();
  fixtures.forEach((f, i) => {
    const match = linkedBody(f);
    if (!match) return;
    const { source, body, studio } = match;
    const entry = groups.get(body) ?? { source, body, studio, rows: [] };
    entry.rows.push(i);
    groups.set(body, entry);
  });
  return [...groups.values()];
}
const standard = (f: Fixture) =>
  f.kind === 'moving_head' && f.personality?.catalog
    ? stockBody(f.personality.channels.some((c) => c.role === 'white'))
    : undefined;
export function stageBodies(fixtures: Fixture[]) {
  const batches = new Map<EquipmentBody, { fixture: Fixture; stock: boolean }[]>();
  const replaced = new Set<Fixture>();
  let total = 0;
  const costs = new Map<EquipmentBody, number>();
  for (const fixture of fixtures) {
    const entry = linkedBody(fixture),
      body = entry?.body ?? standard(fixture);
    if (!body) continue;
    // Limit both vertex memory and instanced work on very large inventories.
    const faces =
      costs.get(body) ?? body.parts.reduce((n, p) => n + p.indices.length / 3, 0) + body.beams.length * 20;
    costs.set(body, faces);
    if (total + faces > 520000 || (!batches.has(body) && batches.size >= 48)) continue;
    const batch = batches.get(body) ?? [];
    if (batch.length >= 2048) continue;
    batch.push({ fixture, stock: !entry || (!!entry.studio && !!fixture.personality?.catalog) });
    replaced.add(fixture);
    batches.set(body, batch);
    total += faces;
  }
  return { batches, replaced };
}

export function bodyFrame(f: Fixture, body: EquipmentBody, v: Venue, stock: boolean) {
  if (!stock) return fixtureFrame(f, v);
  // A Studio-created unit is located by its tilt pivot. A GDTF import
  // instead supplies the actual suspension origin and world orientation.
  const base = fixtureFrame(f, v);
  if (f.group === 'floor') {
    for (const k of [2, 6, 10]) base[k] *= -1;
  }
  const [x, y, z] = place(base, body.tilt?.origin ?? [0, 0, 0], 0);
  base[3] -= x;
  base[7] -= y;
  base[11] -= z;
  return base;
}
