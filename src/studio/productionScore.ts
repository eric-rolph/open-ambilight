import { type Show, type Cue, validateShow } from './model';
import { type ArcLook, arcColors, artistReason } from './arcLook';
import { artistLayers } from './arcColor';
import { type ArcEvidence } from './arcMusic';
import { arcOf, sectionOf } from './arcPlan';
import { type PixelKind, type PixelPattern, pixelKind, pixelLooks, setPixelTrack } from './pixelLook';
import { type Inventory, inventory } from './equipment';
import { scoreLimits } from './scoreSample';
import { callNumber } from './callNumbers';
import { type EffectClip, makeFx } from './fx';
import { proposeProjection, projectionReview, type Formation, type Motif } from './projection';
import { guardProtectedTracking } from './trackingCommands';
import { orchestrateOptics, type OpticalIntent } from './productionOptics';
import { buildPatch } from './patch';
import { fieldKept, scoreArc, recordEdits } from './programFields';

export type Sim = 'laser' | 'fog' | 'confetti';
export type Proposal = {
  use: boolean;
  origin?: 'Score' | 'AI' | 'Edited' | 'Imported' | 'Learned' | 'Refined';
  optic?: OpticalIntent;
  adaptation?: string;
  light: ArcLook;
  surface?: PixelKind;
  pattern?: PixelPattern;
  backing?: 'contrast' | 'follow' | ArcLook['palette'];
  pixelLevel?: number;
  effect?: Sim;
  // Preference edits to a look must not recolor simulated clips.
  effectLight?: ArcLook;
  peak: number;
  reason: string;
  motif: Motif;
  formation: Formation;
};
const partners: Record<ArcLook['palette'], ArcLook['palette']> = {
  ember: 'lagoon',
  glacier: 'gold',
  orchid: 'jade',
  citrus: 'ultraviolet',
  lagoon: 'rose',
  rose: 'lagoon',
  gold: 'glacier',
  prism: 'moon',
  moon: 'ember',
  jade: 'orchid',
  ultraviolet: 'citrus',
  rainbow: 'moon',
  source: 'source',
};
export function backingPalette<T extends Pick<Proposal, 'backing' | 'light'>>(d: T, light: ArcLook = d.light) {
  return d.backing === 'contrast'
    ? partners[light.palette]
    : !d.backing || d.backing === 'follow'
      ? light.palette
      : d.backing;
}
export function availableSurfaces(rig: Inventory) {
  return (['matrix', 'strip'] as const).filter((kind) =>
    rig.enabled.some((r) => r.feed && pixelKind(r.feed) === kind && r.controls.pixels),
  );
}
export function virtualKit(s: Show) {
  return (['laser', 'fog', 'confetti'] as const).filter(
    (k) => (k === 'laser' && s.projection) || s.effects?.some((c) => c.enabled && c.kind === k),
  );
}
export function compatibleArc(arc: ArcLook, rig: Inventory): ArcLook {
  const x = { ...arc };
  if (!rig.counts.color) x.palette = 'source';
  if (!rig.counts.pan && !rig.counts.tilt) x.motion = 0;
  if (!rig.counts.zoom) x.width = 100;
  return x;
}
function overlaps(c: EffectClip, from: number, to: number) {
  return c.start < to && c.start + c.duration > from;
}
export function directProduction(
  show: Show,
  meters: ArcEvidence[],
  scored: Show,
  surface?: PixelKind,
  kit = virtualKit(show),
): Proposal[] {
  const rig = inventory(show.fixtures);
  const surfaces = availableSurfaces(rig);
  if (surface && !surfaces.includes(surface)) throw Error('Select an enabled pixel surface.');
  let lastFx = -Infinity;
  const beat = 60 / show.bpm;
  return show.cues.map((c, i) => {
    const m = meters[i],
      light = compatibleArc(arcOf(scored.cues[i]), rig);
    const scene = sectionOf(c);
    const end = show.cues[i + 1]?.time ?? show.duration;
    const peak = m.peak !== undefined && m.peak >= c.time && m.peak < end - 0.06 ? m.peak : c.time;
    const hit =
      scene === 'drop' ||
      scene === 'finale' ||
      (m.energy >= 78 && (m.rise >= 18 || m.attacks > 70)) ||
      light.shape === 'strike';
    const lift = scene === 'build' || m.rise >= 24 || light.shape === 'rise';
    const quiet = scene === 'breakdown' || m.energy <= 33;
    const returnOf = m.repeat !== undefined;
    const pattern: PixelPattern = hit
      ? returnOf
        ? 'facets'
        : 'blades'
      : lift
        ? 'chevrons'
        : quiet
          ? 'silk'
          : m.bass > m.air + 12
            ? 'ripple'
            : 'orbit';
    const candidates: Sim[] =
      scene === 'finale' ? ['confetti', 'laser'] : hit ? ['laser'] : scene === 'breakdown' ? ['fog'] : [];
    const effect =
      !c.arc?.locked && peak - lastFx >= 8 * beat && end - peak >= 0.06
        ? candidates.find(
            (k) => kit.includes(k) && !show.effects?.some((e) => e.kind === k && overlaps(e, c.time, end)),
          )
        : undefined;
    if (effect) lastFx = peak;
    const reason = light.reason || m.reason || 'Cue dynamics';
    return {
      use: !c.arc?.locked,
      light,
      surface,
      pattern: surface ? pattern : undefined,
      effect,
      peak,
      reason,
      formation: m.bass > m.air ? 'wings' : returnOf ? 'line' : 'arc',
      motif: hit ? 'star' : lift ? 'diamond' : 'wave',
    };
  });
}

export type Policies = {
  lighting: boolean;
  optics?: boolean;
  pixels: boolean;
  replacePixels: boolean;
  effects: boolean;
  projection: boolean;
  match: boolean;
};
export type Compiled = {
  show: Show;
  decisions: {
    light: boolean;
    pixels: boolean;
    effect?: Sim;
    note: string;
    origin?: Proposal['origin'];
    intent?: OpticalIntent;
    optics?: ReturnType<typeof orchestrateOptics>['rows'][number];
  }[];
};
export function compileProduction(
  s: Show,
  plan: Proposal[],
  policy: Policies,
  kit = virtualKit(s),
): Compiled {
  if (plan.length !== s.cues.length) throw Error('Review the current cue list first.');
  const rig = inventory(s.fixtures),
    surfaces = availableSurfaces(rig),
    beat = 60 / s.bpm;
  const added: EffectClip[] = [];
  let vector: Proposal | undefined;
  const decisions: Compiled['decisions'] = [];
  const cues = s.cues.map((c, i) => {
    const d = plan[i];
    const result: Compiled['decisions'][number] = { light: false, pixels: false, note: '' };
    if (d.origin) result.origin = d.origin;
    if (d.optic) result.intent = d.optic;
    decisions.push(result);
    if (c.arc?.locked || !d.use) {
      result.note = c.arc?.locked ? 'Locked' : 'Skipped';
      return c;
    }
    const next: Cue = { ...c };
    const light = scoreArc(c,compatibleArc(d.light, rig));
    if (policy.lighting && rig.enabled.length) {
      result.light = JSON.stringify(c.arc) !== JSON.stringify(light);
      if (result.light) {
        next.arc = light;
        if (d.origin === 'Learned' || (light.reason === artistReason && c.arc?.reason !== artistReason))
          next.layers = artistLayers(c, light);
      }
    }
    if (policy.pixels && d.surface && d.pattern) {
      const target = d.surface;
      const exists = pixelLooks(c).some((row) => pixelKind(row.target) === target);
      if (!surfaces.includes(target)) result.note = 'No surface';
      else if ((exists && !policy.replacePixels) || fieldKept(c,'pixels') || fieldKept(c,'pixelTracks')) result.note = 'Kept pixels';
      else {
        // A learned look owns only the base feed. Preserve individual bank
        // overrides, as in the artist draft. A manual full-surface replace
        // still explicitly clears banks on that surface.
        if (d.origin !== 'Learned') {
          const others = pixelLooks(c).filter((row) => pixelKind(row.target) !== target);
          delete next.pixels;
          delete next.pixelTracks;
          for (const row of others) setPixelTrack(next, row.target, row);
        }
        setPixelTrack(next, target, {
          target,
          pattern: d.pattern,
          palette: backingPalette(d, light),
          level: d.pixelLevel ?? light.level,
          detail: light.shape === 'strike' ? 8 : light.shape === 'breathe' ? 2 : 5,
          speed: Math.round(28 + light.level * 0.8),
          response: light.shape === 'strike' ? 85 : 45,
        });
        result.pixels = true;
      }
    }
    const end = s.cues[i + 1]?.time ?? s.duration;
    if (policy.effects && d.effect) {
      const k = d.effect;
      if (!kit.includes(k)) throw Error('Enable the simulated effect in the rehearsal inventory first.');
      if (s.effects?.some((e) => e.kind === k && overlaps(e, c.time, end))) result.note += ' Existing FX';
      else if (d.peak >= c.time && end - d.peak >= 0.05) {
        const clip = makeFx(k, d.peak, end, s.bpm, Math.min(end - d.peak, beat * (k === 'fog' ? 8 : 4)));
        clip.name = 'Production · ' + (i + 1) + ' · ' + k;
        clip.seed = (37 + 641 * i) % 65536;
        const fx = d.effectLight ? scoreArc(c,compatibleArc(d.effectLight,rig)) : light;
        clip.color =
          (arcColors(fx.palette) ?? c.layers.findLast((l) => l.enabled)?.colors)?.[1] ?? clip.color;
        clip.intensity = Math.min(clip.intensity, fx.level / 100);
        if (k === 'laser') {
          clip.pattern = d.motif === 'star' ? 'braid' : d.motif === 'wave' ? 'wave' : 'tunnel';
          clip.phrasing = fx.shape === 'strike' ? 'fold' : 'trade';
          if (!vector) vector = d;
        }
        added.push(clip);
        result.effect = k;
      }
    }
    recordEdits({cues:[c]}, {cues:[next]}, d.origin === 'Edited' ? 'operator' : d.origin === 'AI' ? 'assistant' : 'director');
    return next;
  });
  const show: Show = { ...s, cues };
  if (policy.match) show.equipmentPreview = true;
  else delete show.equipmentPreview;
  if (added.length) show.effects = [...(s.effects ?? []), ...added].sort((a, b) => a.start - b.start);
  if (policy.projection && vector && !s.projection) {
    const ids = added.filter((e) => e.kind === 'laser');
    show.projection = proposeProjection(show, vector.formation, vector.motif, ids[0].count);
    show.projection.clipIds = ids.map((e) => e.id);
  }
  if (policy.optics && plan.some((d) => d.use && d.optic && d.optic !== 'inherit')) {
    const excluded = new Set(plan.flatMap((d, i) => (!d.use || s.cues[i].arc?.locked ? [i] : [])));
    const optical = orchestrateOptics(
      show,
      plan.map((d) => d.optic ?? 'inherit'),
      excluded,
    );
    show.cues = optical.show.cues;
    optical.rows.forEach((row, i) => {
      if (!excluded.has(i) && plan[i].optic && plan[i].optic !== 'inherit') decisions[i].optics = row;
    });
  }
  guardProtectedTracking(s, show);
  return { show: validateShow(show), decisions };
}
export function productionReview(p: Compiled, meters: ArcEvidence[], source: string) {
  const s = p.show,
    patch = buildPatch(s.fixtures),
    rig = inventory(s.fixtures),
    review = scoreLimits(s);
  return {
    purpose: 'Creative handoff for specialist review. No equipment clearance or connection is implied.',
    project: s.name,
    bpm: s.bpm,
    duration: s.duration,
    source,
    patch: { valid: patch.valid, errors: patch.errors, groups: rig.byGroup },
    fixtures: s.fixtures.map((f, i) => ({
      number: i + 1,
      id: f.id,
      universe: f.dmxUniverse,
      channel: f.dmxChannel,
      name: f.name,
      group: f.group,
      enabled: f.enabled,
      mode: f.personality ? [f.personality.manufacturer, f.personality.name, f.personality.mode] : f.profile,
      accessory: f.accessory,
      prismFit: f.prismFit,
      bladeFit: f.bladeFit,
      photometry: f.photometry,
    })),
    cues: s.cues.map((c, i) => {
      const limits = review(i);
      return {
        number: i + 1,
        call: callNumber(c, i),
        time: c.time,
        name: c.name,
        reading: meters[i],
        decision: p.decisions[i],
        arc: c.arc,
        videoCall: c.videoCall,
        pixels: pixelLooks(c),
        gaps: limits.map(l => l.name + ' · ' + l.label),
        limits,
      };
    }),
    virtualEffects: s.effects?.map((c) => ({
      kind: c.kind,
      name: c.name,
      start: c.start,
      duration: c.duration,
      enabled: c.enabled,
    })),
    projection: s.projection ? projectionReview(s.projection, s) : undefined,
  };
}
