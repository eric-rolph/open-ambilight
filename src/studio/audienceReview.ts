import { bowlReview, type BowlVolume } from './audienceGeometry';
import { protections, validateRecords, type AudienceRecords, type OccupiedArea } from './audienceRecords';
import { laserDemand } from './controlCoverage';
import { laserPreviewLimit } from './fx';
import type { Show } from './model';
import { patternReview } from './patternReview';
import { projectionConflicts, proposeProjection, type ProjectionDesign } from './projection';
import { rockRoom } from './rockPlots';

export function runs(values: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < values.length; i++) {
    const start = values[i];
    while (values[i + 1] === values[i] + 1) i++;
    parts.push(start === values[i] ? String(start) : start + '–' + values[i]);
  }
  return parts.join(', ') || 'None flagged';
}

export const reviewLimits = [
  'Virtual geometry only. No clearance, exposure assessment, device verification or authorization.',
  'Full motion envelopes can overstate intersections. Neither the artwork plane nor visual fade is a physical termination.',
  'Estimated seating includes side stairs and the mixing position. Add any missing areas, including the pit, wings and upper concourse. No survey or measured occupancy.',
  'Excludes beam size, scatter, reflections, physical stops, faults, real-world alignment and airspace. Qualified site review is required.',
  'Only authored Studio laser clips are reviewed. Intervals follow programmed projection changes. Cue off has no simulated sources. Muted and zero-level designs are reviewed separately. No external input or live overrides.',
];

function toBox(a: OccupiedArea, i: number): BowlVolume {
  return {
    row: i + 1,
    kind: a.kind === 'crew' ? 'crew' : 'audience',
    x0: a.x - a.width / 2,
    x1: a.x + a.width / 2,
    d0: a.distance - a.depth / 2,
    d1: a.distance + a.depth / 2,
    h0: a.rise,
    h1: a.rise + a.height,
  };
}

export function occupiedAreas(s: Show, r: AudienceRecords) {
  const v = s.venue;
  return [
    ...(s.projection?.zones ?? []).map((z) => ({
      name: z.name,
      kind: z.kind,
      x: (z.x + z.w / 2 - 0.5) * v.width,
      distance: -(z.z + z.d / 2) * v.depth,
      rise: (1 - z.y - z.h) * v.height,
      width: z.w * v.width,
      height: z.h * v.height,
      depth: z.d * v.depth,
      origin: 'Laser design',
    })),
    ...r.areas.map((a) => ({ ...a, origin: 'Audience review' })),
  ];
}

export type Sweep = ReturnType<typeof bowlReview> & { areas: number[][]; method: string };
export type CueStudy = ReturnType<typeof laserDemand>['rows'][number] & { sweep: Sweep };
export function summarize(s: Sweep, source = -1) {
  const matches = (ids: number[]) => (source === -1 ? ids.length > 0 : ids.includes(source));
  const audience = s.rows.filter((r) => matches(r.projectors)).map((r) => r.row);
  const crew = s.rows.filter((r) => matches(r.crew)).map((r) => r.row);
  const areas = s.areas.flatMap((hits, i) => (matches(hits) ? [i] : []));
  return {
    audience,
    crew,
    areas,
    unresolved: source === -1 ? s.unresolved : s.unresolved.filter((i) => i === source),
  };
}

// An interval may have a different bank, artwork or path from the base.
// Reuse envelopes only for the identical resolved design.
export function audienceStudy(show: Show, r: AudienceRecords) {
  validateRecords(r);
  const rock = show.venue.backdrop === 'rock',
    areas = occupiedAreas(show, r),
    boxes = areas.map(toBox);
  const demand = laserDemand(show.effects ?? [], show.projection, show.cues);
  const shared = new Map<ProjectionDesign, Sweep>();
  const study = (item: (typeof demand.rows)[number]): CueStudy => {
    if (item.status === 'Cue off') return { ...item, sweep: {
      rows:[], sources:[], slopes:[], unresolved:[], areas:areas.map(() => []), method:'Projection held dark',
    }};
    const d = item.design;
    const cached = d && shared.get(d);
    if (cached) return { ...item, sweep: cached };
    const measure = (extra?: BowlVolume[]) => d
      ? { ...bowlReview(show, d, r.height, extra), method:'Vector path envelope' }
      : patternReview(show, item.clip, r.height, extra);
    const local = measure(boxes);
    const main = rock || !boxes.length ? measure() : local;
    const hits = areas.map((_, i) => [...(local.rows[i]?.projectors ?? []), ...(local.rows[i]?.crew ?? [])]);
    // Retain local vector overlaps even if forward extrapolation is undefined.
    if (d)
      for (const { zone, projector } of projectionConflicts(d))
        if (!hits[zone].includes(projector)) hits[zone].push(projector);
    const sweep: Sweep = {
      ...main,
      rows: rock ? main.rows : [],
      areas: hits,
    };
    if (d) shared.set(d, sweep);
    return { ...item, sweep };
  };
  const missing = (['audience', 'performer', 'crew'] as const).filter(
    (kind) => !areas.some((a) => a.kind === kind) && !(rock && kind !== 'performer'),
  );
  const owned = new WeakSet<CueStudy>();
  return {
    rock,
    areas,
    missing,
    demand,
    study: (item: (typeof demand.rows)[number]) => {
      const cue = study(item);
      owned.add(cue);
      return cue;
    },
    owns: (cue: CueStudy) => owned.has(cue),
  };
}
export type Study = ReturnType<typeof audienceStudy>;

export function uphillExample(show: Show): Sweep {
  const s = { ...show, venue: rockRoom, projection: undefined };
  const d = proposeProjection(s, 'line', 'diamond', 1),
    y = 1 - 12 / rockRoom.height;
  d.projectors = [{ x: 0.5, y, z: 0.5, name: 'Study', phase: 0 }];
  d.zones = [];
  d.path = [{ x: 0.5, y }];
  d.art = [
    { x: 0.49, y: 0.5 },
    { x: 0.51, y: 0.5 },
  ];
  d.depth = -0.05;
  d.radius = 0.01;
  return { ...bowlReview(s, d, 2), method: 'Illustrative line · 12 m above deck', areas: [] };
}

export function evidenceState(r: AudienceRecords, id: string, revision: string) {
  const e = r.entries[id];
  if (!e?.owner.trim() || !e.reference.trim()) return 'Missing reference';
  if (!e.revision) return 'Unlinked';
  if (!revision) return 'Revision unknown';
  return e.revision === revision ? 'Linked · unverified' : 'Earlier revision';
}
// Each interval is counted once even if multiple sources touch the same volume.
export function reviewSummary(study: Study, cues: CueStudy[]) {
  const scored = cues.filter((c) => c.status === 'Scored');
  const dark = cues.filter((c) => c.status === 'Cue off').length;
  const inactive = cues.length - scored.length - dark;
  const units = new Set(cues.map(c => c.index)).size === cues.length ? 'clips' : 'intervals';
  const n = scored.filter(
    (c) =>
      c.sweep.rows.some((r) => r.projectors.length || r.crew.length) || c.sweep.areas.some((a) => a.length),
  ).length;
  const unresolved = cues.filter((c) => c.sweep.unresolved.length).length;
  return [
    scored.length
      ? `Possible overlaps in ${n} of ${scored.length} scored laser ${units}.`
      : 'No scored laser clips.',
    inactive ? `${inactive} muted or zero-level ${units} reviewed separately.` : '',
    dark ? `Held dark by cue · ${dark}.` : '',
    unresolved ? `Unresolved sources in ${unresolved} ${units}.` : '',
    study.missing.length ? 'Missing occupied areas · ' + study.missing.join(', ') + '.' : '',
    'Specialist review required.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function handoff(
  show: Show,
  r: AudienceRecords,
  revision: string,
  study: Study,
  cues: CueStudy[],
  draft: boolean,
) {
  validateRecords(r);
  if (
    !revision ||
    study.demand.rows.length !== cues.length ||
    study.demand.rows.some(
      (item, i) => !study.owns(cues[i]) || item.clip !== cues[i]?.clip || item.index !== cues[i]?.index,
    )
  )
    throw Error('Wait for revision and geometry checks.');
  const { demand, rock, areas, missing } = study;
  // Include resolved motifs and paths even when a cue supplies the only
  // projection design. Routing and zones are shared, not copied per interval.
  const banks = new Map<ProjectionDesign,number>();
  for (const {design} of cues) if (design && !banks.has(design)) banks.set(design,banks.size+1);
  return {
    format: 'open-ambilight/audience-review/1',
    created: new Date().toISOString(),
    show: show.name,
    draft,
    revision,
    summary: reviewSummary(study, cues),
    limits: reviewLimits,
    venue: show.venue,
    bowl: rock ? 'Estimated Red Rocks model · 70 rows, mix break 8–15' : 'No seating model',
    coordinates:
      'Metres. X from stage centre, distance from apron towards audience, rise above deck. Area centres in plan, base in elevation. Source numbers start at 1.',
    missingOccupancy: missing,
    occupiedAreas: areas,
    records: r,
    evidence: protections.map((p) => ({ ...p, state: evidenceState(r, p.id, revision) })),
    preview: {
      limit: laserPreviewLimit,
      peak: demand.peak,
      overbooked: demand.spans.filter((s) => s.requested > laserPreviewLimit),
    },
    vectorDesign: show.projection,
    projectionBanks: Array.from(banks, ([d, id]) => ({
      id, projectors:d.projectors, art:d.art, closed:d.closed, path:d.path, depth:d.depth, radius:d.radius, beats:d.beats,
    })),
    cues: cues.map(({ clip, index, status, sweep, override, design }) => ({
      clip: show.effects![index],
      projectionBank: design && banks.get(design),
      projectionOverride: override,
      status,
      start: clip.start,
      end: clip.start + clip.duration,
      method: sweep.method,
      sources: sweep.sources.map((source, i) => {
        const a = summarize(sweep, i);
        return {
          id: i + 1,
          name: design?.projectors[i]?.name,
          ...source,
          unresolved: !!a.unresolved.length,
          possibleAudienceRows: a.audience,
          possibleMixRows: a.crew,
          possibleAreas: a.areas.map((k) => ({ id: k + 1, name: areas[k].name, kind: areas[k].kind })),
        };
      }),
    })),
  };
}

export function specialistBrief(packet: ReturnType<typeof handoff>) {
  const r = packet.records;
  const lines = [
    'OPEN AMBILIGHT    /    AUDIENCE REVIEW' + (packet.draft ? '    /    DRAFT' : ''),
    packet.show + '    ·    ' + packet.created,
    'Revision ' + packet.revision,
    packet.summary,
    '',
    ...packet.limits,
    '',
    'SITE AND OCCUPANCY',
    (r.event || 'Event unspecified') +
      '   /   ' +
      (r.site || 'Site unspecified') +
      '   /   ' +
      (r.date || 'Date unspecified'),
    packet.bowl + (packet.bowl.startsWith('Estimated') ? ' · ' + r.height + ' m assumed occupancy' : ''),
    packet.coordinates,
    ...packet.occupiedAreas.map(
      (a, i) =>
        `${i + 1}. ${a.name} (${a.kind}, ${a.origin})    X ${a.x.toFixed(2)}    Distance ${a.distance.toFixed(2)}    Base ${a.rise.toFixed(2)}    W × D × H ${[a.width, a.depth, a.height].map((v) => v.toFixed(2)).join(' × ')}`,
    ),
    '',
    'POSSIBLE OVERLAPS BY SOURCE    /    Seconds from show start',
    ...packet.preview.overbooked.map(
      (s) =>
        `Preview limited from ${s.from.toFixed(2)} to ${s.to.toFixed(2)} s. All ${s.requested} requested sources reviewed.`,
    ),
  ];
  for (const cue of packet.cues) {
    lines.push(
      '',
      `${cue.start.toFixed(2)} – ${cue.end.toFixed(2)} s    ${cue.clip.name}    /    ${cue.status}    /    ${cue.method}`,
    );
    for (const s of cue.sources) {
      const parts = ['  Source ' + s.id + (s.name ? ' · ' + s.name : '')];
      if (s.unresolved) parts.push('UNRESOLVED');
      if (s.possibleAudienceRows.length) parts.push('Audience rows ' + runs(s.possibleAudienceRows));
      if (s.possibleMixRows.length) parts.push('Mix rows ' + runs(s.possibleMixRows));
      for (const a of s.possibleAreas) parts.push('Area ' + a.id + ' · ' + a.name + ' (' + a.kind + ')');
      if (parts.length === 1) parts.push('None flagged within modeled geometry');
      lines.push(parts.join('    /    '));
    }
  }
  lines.push('', 'INDEPENDENT REVIEWS    /    Evidence unverified');
  for (const p of packet.evidence) {
    const e = r.entries[p.id];
    lines.push(
      '',
      p.name + '    /    ' + p.state,
      p.detail,
      'Owner · ' + (e?.owner || 'Missing'),
      'Reference · ' + (e?.reference || 'Missing'),
    );
    if (e?.revision) lines.push('Referenced revision ' + e.revision);
    if (p.url) lines.push(p.url);
  }
  lines.push(
    '',
    'PRODUCTION NOTES',
    r.notes || 'No notes supplied.',
    '',
    'Studio cannot stop laser emission. No operational clearance.',
  );
  return lines.join('\n');
}
