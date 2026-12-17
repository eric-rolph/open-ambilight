import { type Show, validateShow } from './model';
import { applyAimHolds, type AimHold } from './cadAimHold';
import { adaptationCandidate, cadCandidate, cadReplacements, finalizeCadPatch } from './cadReplacements';
import { cadModeImpact, type CadModeTrace } from './cadModeImpact';
import { applyCadRoutes, cadRouteNeeds, type CadRoute } from './cadRoute';
import { equipment, capabilities, capabilityNames } from './equipment';
import { fixturePoint } from './hanging';
import { factory } from './patchCommands';
import { assertSpare, spareId, withSpares, type CadSpare } from './cadSpare';

/** Preflight a second move against programming already reserved in the draft.
 * Exclude its own assignment so an edit can still use the same receivers. */
export function adaptationPreview(show: Show, id: string, choices: Choices, adaptations: Decisions) {
  if (adaptations.size <= Number(adaptations.has(id))) return { show, choices, patch: show };
  const others = new Map(adaptations);
  others.delete(id);
  const modes = new Map(choices);
  modes.delete(id);
  const staged = adaptedReplacements(show, modes, others);
  // Keep the original footprints available to the address planner, along
  // with any already reserved heads from the other decisions.
  const additions = staged.fixtures.slice(show.fixtures.length);
  return {
    show: staged,
    patch: additions.length ? { ...show, fixtures: show.fixtures.concat(additions) } : show,
    choices: new Map(choices.has(id) ? [[id, choices.get(id)!]] : []),
  };
}

export type CadAdaptation = { key: string; routes: CadRoute[]; acknowledged: string[]; spare?: CadSpare; holds?: AimHold[] };
type Decisions = ReadonlyMap<string, CadAdaptation>;
type Choices = ReadonlyMap<string, string>;
type Group = { key: string; label: string; detail: string; rows: CadModeTrace[] };

export function spareIds(adaptations?: Decisions): Set<string> {
  const ids = new Set<string>();
  for (const [id, decision] of adaptations ?? []) if (decision.spare) ids.add(spareId(id));
  return ids;
}

export function rehearsalIds(choices: Choices, adaptations?: Decisions) {
  const ids = new Set(choices.keys());
  for (const { routes } of adaptations?.values() ?? []) for (const route of routes) ids.add(route.to);
  return ids;
}

// A layer is shared across the rig. Never erase a control to satisfy a single
// head. Only allow explicit, unprotected optical limitations that matchedPose
// can model individually. Tracking gets a different, exact transfer below.
const optics = new Map(
  Object.entries({
    iris: 'Iris',
    frost: 'Frost',
    focusDistance: 'Focus distance',
    zoom: 'Zoom',
    framing: 'Framing',
    gobo: 'Gobo',
  }),
);
export function adaptationPlan(show: Show, id: string, key: string, choices: Choices, spare?: CadSpare) {
  const from = show.fixtures.find((f) => f.id === id);
  if (!from) throw Error('The source fixture is no longer in the drawing.');
  const candidate = adaptationCandidate(from, key);
  const impact = cadModeImpact(show, id, key, choices);
  if (!impact) throw Error('Reinspect the fixture on this drawing.');
  const losses = new Map<string, CadModeTrace[]>();
  for (const row of impact.rows) {
    if (row.kind === 'Accessory' || row.kind === 'Calibration')
      throw Error('Review ' + row.detail + ' in Equipment first.');
    if (row.status !== 'blocked' || row.kind === 'Tracking') continue;
    if (row.kind !== 'Layer' || row.protected || !optics.has(row.attribute))
      throw Error(
        row.label +
          ' · ' +
          (row.protected ? 'Protected ' : '') +
          row.kind +
          ' · ' +
          row.detail +
          ' Resolve this instruction in Studio first.',
      );
    const entries = losses.get(row.attribute) ?? [];
    entries.push(row);
    losses.set(row.attribute, entries);
  }
  const needs = cadRouteNeeds(show, id, candidate, new Set([...choices.keys(), id]));
  const a = equipment(from),
    b = equipment(candidate);
  const lost = capabilities.filter((k) => a.controls[k] && !b.controls[k]).map((k) => capabilityNames[k]);
  const groups: Group[] = [];
  for (const [attr, rows] of losses) {
    groups.push({
      key: 'layer.' + attr,
      label:
        optics.get(attr) +
        ' · ' +
        rows.length +
        ' shared layer ' +
        (rows.length === 1 ? 'setting' : 'settings'),
      detail: 'Keep these settings on the other heads. Omit this control on the replacement only.',
      rows,
    });
  }
  if (spare !== undefined) {
    assertSpare(spare);
    const uuid = spareId(id);
    const receiver = show.fixtures.find((f) => f.id === uuid);
    if (
      !receiver?.enabled ||
      receiver.personality?.catalog !== from.personality?.catalog ||
      receiver.zoomRate !== spare.zoomRate ||
      receiver.dmxUniverse !== spare.universe ||
      receiver.dmxChannel !== spare.start ||
      fixturePoint(receiver, show.venue).some(
        (v, i) => Math.abs(v - [spare.x, spare.height, spare.depth][i]) > 1e-9,
      )
    )
      throw Error('Refresh the planned spare before reviewing this transfer.');
    groups.push({
      key: 'spare',
      label: 'Review the additional fixture and patch',
      detail:
        'Planning only. Verify availability, support, clearance, focus, power and cabling. This fixture stays muted.',
      rows: [],
    });
  }
  const review = impact.rows.filter((r) => r.status === 'precision' || r.status === 'review');
  groups.push({
    key: 'rehearsal',
    label: 'Review the new beam and patch in rehearsal',
    detail:
      [
        a.color + ' → ' + b.color,
        b.range ? b.range.join('–') + '° zoom' : 'Fixed beam',
        lost.length ? 'Unavailable ' + lost.join(', ') : '',
      ]
        .filter(Boolean)
        .join(' · ') +
      '. Check aim, travel, timing and electrical load. Moving an instruction changes where the effect appears.',
    rows: review,
  });
  return { candidate, needs, groups };
}

/** Replay only intent against the current rig. A saved file cannot supply
 * fixture definitions, suppress warnings, or inject a previous compiled cue. */
export function adaptedReplacements(show: Show, choices: Choices, adaptations?: Decisions): Show {
  return applyAimHolds(routedReplacements(show, choices, adaptations), adaptations);
}

// Keep the pre-correction rig for checking operator ownership when editing an existing target.
export function routedReplacements(show: Show, choices: Choices, adaptations?: Decisions): Show {
  if (!adaptations?.size) return cadReplacements(show, choices);
  const spares = new Map<string, CadSpare>();
  const planned = spareIds(adaptations);
  for (const [id, decision] of adaptations) {
    if (!decision.key || choices.get(id) !== decision.key)
      throw Error('The mode changed. Review the transfer again.');
    const receiver = Object.hasOwn(decision, 'spare') ? spareId(id) : undefined;
    if (receiver) {
      assertSpare(decision.spare);
      if (choices.has(receiver) || !decision.routes.some((r) => r.to === receiver))
        throw Error('Assign a passage to this spare or remove it from the plan.');
      spares.set(id, decision.spare);
    }
    if (decision.routes.some((r) => planned.has(r.to) && r.to !== receiver))
      throw Error('A spare is reserved for its own transfer. Select another destination.');
  }
  const next = withSpares(validateShow(structuredClone(show)), spares, choices);
  const before = new Map(next.fixtures.map((f) => [f.id, f]));
  if (before.size !== next.fixtures.length) throw Error('Resolve duplicate fixture IDs.');
  const after = new Map(before);
  const excluded = new Set(choices.keys());
  for (const [id, decision] of adaptations) {
    const { candidate, groups } = adaptationPlan(next, id, decision.key, choices, decision.spare);
    const accepted = new Set(decision.acknowledged);
    if (
      accepted.size !== decision.acknowledged.length ||
      accepted.size !== groups.length ||
      groups.some((g) => !accepted.has(g.key))
    )
      throw Error('Review every optical change before staging this mode.');
    applyCadRoutes(next, id, candidate, excluded, decision.routes);
    after.set(id, candidate);
  }
  for (const [id, key] of choices) {
    if (adaptations.has(id)) continue;
    const f = before.get(id),
      p = factory.find((p) => p.catalog === key);
    if (!f || !p) throw Error('Review the staged fixture and mode.');
    if (key !== f.personality?.catalog) after.set(id, cadCandidate(f, p));
  }
  // Destinations keep their own profiles and address. Mark them muted only
  // after every route has been checked against the original playback state.
  for (const id of rehearsalIds(choices, adaptations)) if (!choices.has(id)) after.get(id)!.enabled = false;
  return finalizeCadPatch(next, before, after);
}
