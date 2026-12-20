import type { Element } from '@xmldom/xmldom';
import { cadAlternatives, cadCandidate } from './cadReplacements';
import { validFocusId, validRigging, type RigFrame, type Fixture } from './model';
import { children, stableUuid, transform, IDENTITY, type readMvrDocument } from './mvr';
import type { CadRig } from './mvrCad';
import { mvrProfileSets } from './mvrProfiles';
import { factory } from './patchCommands';
import { personalityProfile } from './personalities';
import { pastPlanning, patchProfile, planningModeName } from './patchProfile';
import { plotProfiles } from './portablePlot';

type Document = ReturnType<typeof readMvrDocument>;
type Profile = ReturnType<typeof patchProfile>;

/** Lists contain zero-based Studio rows. Shared profile evidence can establish
 * compatibility for many rows. Only the editor can approve an identity change. */
export type CadLink = {
  uuid: string;
  mode: string;
  spec: string;
  /** Diagnostic only. Never evidence for a pairing or addition. */
  stock?: string;
  compatible: number[];
  alternatives: { row: number; key: string }[];
  path: string[];
  reason?: string;
};

/** An unverified parent stays in the chain without an identity. Its label
 * cannot identify a support, even if it matches exactly one local truss. */
export type CadParent = { kind: string; name: string; uuid?: string };

type Hierarchy = { root: Element; objects: { node: Element }[] };

function duplicateIds(doc: Hierarchy) {
  const ids = new Set<string>();
  const duplicates = new Set<string>();
  const objects = doc.root.getElementsByTagNameNS('*', '*');
  for (let i = 0; i < objects.length; i++) {
    const id = objects.item(i)!.getAttribute('uuid')?.trim().toLowerCase();
    if (!id) continue;
    if (ids.has(id)) duplicates.add(id);
    ids.add(id);
  }
  return duplicates;
}

/** Follow the exact ChildList chain used by the strict transform reader,
 * including identity transforms. Reuse each path across siblings and breaks. */
export function cadAncestry(doc: Hierarchy) {
  type Trail = { path: string[]; parents: CadParent[]; world?: number[]; frames?: RigFrame[] };
  const duplicates = duplicateIds(doc);
  const cache = new Map<Element, Trail>();
  function trace(list: Element | null): Trail {
    if (list?.localName !== 'ChildList') return { path: [], parents: [] };
    const found = cache.get(list);
    if (found) return found;
    const parent = list.parentElement!;
    const outer = trace(parent.parentElement);
    const name = parent.getAttribute('name')?.trim().slice(0, 128) ?? '';
    const raw = parent.getAttribute('uuid') ?? '';
    const uuid = raw.toLowerCase();
    const entry: CadParent = { kind: parent.localName ?? parent.tagName, name };
    if (validFocusId(uuid) && !duplicates.has(uuid)) entry.uuid = uuid;
    const trail: Trail = {
      path: [...outer.path, (name || raw || parent.tagName).slice(0, 128)],
      parents: [...outer.parents, entry],
    };
    // Bake the layer into world space. Never copy arbitrary XML from a
    // vendor drawing. The tolerant inventory can include malformed matrices.
    try {
      if (entry.kind === 'Layer' && !outer.parents.length) {
        trail.world = transform(parent, IDENTITY);
        trail.frames = [];
      } else if (outer.world && outer.frames && outer.frames.length < 32 && entry.uuid &&
          (entry.kind === 'Truss' || entry.kind === 'SceneObject' || entry.kind === 'GroupObject')) {
        const world = transform(parent, outer.world);
        trail.world = world;
        trail.frames = [...outer.frames, { kind: entry.kind, uuid, name, world }];
      }
    } catch {
      // Keep the identity report available without reusable geometry.
    }
    cache.set(list, trail);
    return trail;
  }
  const rows = doc.objects.map(({ node }) => trace(node.parentElement));
  const frames = rows.map((r) => r.frames && validRigging(r.frames) ? r.frames : null);
  return { paths: rows.map((r) => r.path), parents: rows.map((r) => r.parents), duplicates,
    rigging: frames.some(Boolean) ? frames : undefined };
}

export function cadPaths(doc: Document) {
  return cadAncestry(doc).paths;
}

type Candidates = Pick<CadLink, 'compatible' | 'alternatives'>;
type ProfileRows = Candidates & { current: Profile; fixture: Fixture; previous?: Profile[] };

/** Generate and compare a planning archive once per distinct mode and set
 * of home values. The CAD return can rename and repack the entire GDTF. */
function profileIndex(fixtures: Fixture[], modes: Set<string>) {
  const { links } = plotProfiles(fixtures);
  const signatures = new Map<string, ProfileRows>();
  const factoryModes = new Map(factory.map((p) => [p.catalog!, p]));
  function group(f: Fixture, known?: Profile) {
    const signature = JSON.stringify([f.profile, f.personality, f.ledCount]);
    let rows = signatures.get(signature);
    if (!rows) {
      const current = known ?? patchProfile(f);
      rows = { current, fixture: f, compatible: [], alternatives: [] };
      signatures.set(signature, rows);
    }
    return rows;
  }
  fixtures.forEach((f, row) => {
    group(f, links[row]).compatible.push(row);
    // Compare optics, calibration, cells and operator home values first.
    // Reconciliation checks capacity at the address the operator selects.
    for (const { key } of cadAlternatives(f, true)) {
      const rows = group(cadCandidate(f, factoryModes.get(key)!));
      rows.alternatives.push({ row, key });
    }
  });
  const index = new Map<string, ProfileRows[]>();
  for (const rows of signatures.values()) {
    const mode = rows.current.mode;
    if (!modes.has(mode)) continue;
    if (!index.has(mode)) index.set(mode, []);
    index.get(mode)!.push(rows);
  }
  return index;
}

/** This path follows a successful strict read but a failed complete-rig
 * match. Verify each file independently. An uncertain row cannot borrow
 * evidence from an adjacent fixture, a matching name or its DMX address. */
export function cadLinks(
  bytes: Uint8Array,
  doc: Document,
  rig: CadRig,
  paths: string[][],
  duplicates = duplicateIds(doc),
): CadLink[] {
  const local = new Set(rig.fixtures.map((f) => stableUuid(f.id).toLowerCase()));
  if (local.size !== rig.fixtures.length) throw Error('Duplicate public fixture UUID in Studio.');
  const rows = doc.objects.map(({ node, breakCount, address }, i): CadLink => {
    const uuid = node.getAttribute('uuid')?.toLowerCase() ?? '';
    const file = children(node, 'GDTFSpec')[0];
    const assignment = children(node, 'GDTFMode')[0];
    const spec = file?.textContent?.trim() ?? '';
    const mode = assignment?.textContent?.trim() ?? '';
    const start = address?.textContent?.trim();
    const link: CadLink = { uuid, mode, spec, path: paths[i], compatible: [], alternatives: [] };
    if (breakCount !== 1) link.reason = 'Review all DMX breaks together in Patch.';
    else if (!uuid || duplicates.has(uuid) || stableUuid(doc.fixtures[i].id).toLowerCase() !== uuid)
      link.reason = 'The fixture UUID is ambiguous or differs from its Studio identity.';
    else if (!start || start === '0') link.reason = 'The fixture has no verified DMX address.';
    else if (!spec || !mode || children(file).length || children(assignment).length)
      link.reason = 'A single embedded profile and mode are required.';
    return link;
  });
  const eligible = rows.filter((r) => !r.reason);
  if (!eligible.length) return rows;
  const resolve = mvrProfileSets(bytes, new Set(eligible.map((r) => r.spec)));
  const profiles = profileIndex(rig.fixtures, new Set(eligible.map((r) => r.mode)));
  // Share the candidate lists across repeated fixtures. This also avoids a
  // quadratic transfer to the main thread on large, single-product rigs.
  const verified = new Map<string, Candidates>();
  const stock = new Map<string, string | undefined>();
  const generated = new Map<string, Profile>();
  for (const link of eligible) {
    const id = JSON.stringify([link.spec, link.mode]);
    let choices = verified.get(id);
    if (!choices) {
      choices = { compatible: [], alternatives: [] };
      for (const p of profiles.get(link.mode) ?? []) {
        if (!resolve.matches(link.spec, p.current.bytes)) {
          p.previous ??= pastPlanning.map((version) => patchProfile(p.fixture, version));
          if (!p.previous.some((v) => v.mode === link.mode && resolve.matches(link.spec, v.bytes))) continue;
        }
        choices.compatible.push(...p.compatible);
        choices.alternatives.push(...p.alternatives);
      }
      // Different Studio settings can share a planning archive. Keep the
      // local patch order when candidates span several setting groups.
      choices.compatible.sort((a, b) => a - b);
      choices.alternatives.sort((a, b) => a.row - b.row);
      verified.set(id, choices);
    }
    // A known UUID may have come back with an entirely different product.
    // Only the exact embedded planning profile can unlock the read-only
    // demonstration of lost instructions. Keep the pairing lists unchanged.
    if (local.has(link.uuid)) {
      if (!stock.has(id)) {
        const matches = factory.filter(p => {
          if (planningModeName(p) !== link.mode) return false;
          if (!generated.has(p.catalog!)) generated.set(p.catalog!, patchProfile({
            profile: personalityProfile(p), personality: p, ledCount: p.cells,
          }));
          return resolve.matches(link.spec, generated.get(p.catalog!)!.bytes);
        });
        stock.set(id, matches.length === 1 ? matches[0].catalog : undefined);
      }
      if (stock.get(id)) link.stock = stock.get(id);
    }
    link.compatible = choices.compatible;
    link.alternatives = choices.alternatives;
    if (!link.compatible.length && !link.alternatives.length)
      link.reason = 'No matching embedded Studio profile or compatible factory mode could be verified.';
  }
  return rows;
}
