import { arcLayerColors } from './arcColor';
import { arcPalettes } from './arcLook';
import { beamControls } from './beamControl';
import { activeBlades } from './bladeCalibration';
import { cadAccentChanges } from './cadAccents';
import { cadPoseIssue, cadRecipeChanged, projectCadModes } from './cadReplacements';
import { callNumber } from './callNumbers';
import { equipment, inventory, layerLimits, layerUnits } from './equipment';
import type { Executor } from './executors';
import { battenSign } from './fixtureAxis';
import { hasRates } from './fixtureRates';
import {
  catalogGobo,
  goboSlots,
  isWheel,
  matchingDetent,
  wheelMotion,
  wheelSelector,
  type GoboWheel,
} from './goboSlots';
import { compareFixtureModes, describeFixtureMode } from './modeReview';
import { effects, moves, patterns, type Cue, type Fixture, type Layer, type Show } from './model';
import { isNative } from './nativeFrame';
import { slotAddress } from './outputReview';
import { factory } from './patchCommands';
import { activePhotometry } from './photometry';
import { pixelInput, pixelKind, pixelOn } from './pixelLook';
import { asserted, labelPriority } from './playbackRules';
import { activeFit } from './prismPreview';
import { cuePreserves, layerPreserves } from './programming';
import { fieldKept, fieldSource } from './programFields';
import { cook } from './recipeDesk';
import { touringChart } from './touring';
import { apertureTransferIssue, transferSteps } from './transferHistory';
import {
  attributeLabel,
  instructionIssue,
  preserveTrackingInterval,
  rowAttributes,
  trackLabel,
  trackingIssue,
  type Attribute,
} from './tracking';

const rank = { blocked: 0, precision: 1, review: 2, preserved: 3 };
type Status = keyof typeof rank;
export type CadModeTrace = {
  status: Status;
  kind: string;
  attribute: string;
  label: string;
  detail: string;
  protected: boolean;
  owner?: string;
  /** One-based positions in this stack. A call number is only a display label. */
  first?: number;
  last?: number;
  playback?: number;
  followers?: number[];
  transfers?: ReturnType<typeof transferSteps>;
};
export type CadModeImpact = {
  muted: boolean;
  rows: CadModeTrace[];
  blockers: number;
  precision: number;
  review: number;
  preserved: number;
  protected: number;
  notes: string[];
};

const modes = new Map(factory.map((p) => [p.catalog!, p]));
const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' · ');
const source = (item: Layer | Cue, field: string) => ({
  owner: fieldSource(item, field),
  protected: ('effect' in item ? layerPreserves(item) : cuePreserves(item)).has(field),
});
const percent = (n: number) => +(100 * n).toFixed(3) + '%';

function wheelAddress(f: Fixture, attr: GoboWheel) {
  const channel = f.dmxChannel + wheelSelector(f.personality!, attr);
  return channel > 512 ? 'Beyond U' + f.dmxUniverse : 'U' + slotAddress(f.dmxUniverse, channel);
}

// Color may drive several channels. A stationary wheel slot never uses the rotation drive.
function precisionControls(attr: string, fine: string[], value?: unknown) {
  if (isWheel(attr) && !(typeof value === 'string' && wheelMotion(value))) return [];
  const key = attr.split(':').pop()!;
  const aliases: Record<string, string[]> = {
    color: ['red', 'green', 'blue', 'cyan', 'magenta', 'yellow', 'white'],
    level: ['dimmer'],
    focusDistance: ['focus'],
    movement: ['pan', 'tilt'],
  };
  return fine.filter((k) => (aliases[key] ?? [key]).includes(k));
}

/** Lazy, read-only trace of authored dependencies, including modes that cannot
 * be staged. Address fit and transaction approval belong to the CAD review. */
export function cadModeImpact(
  show: Show,
  id: string,
  key: string,
  choices: ReadonlyMap<string, string>,
): CadModeImpact | undefined {
  const before = new Map(show.fixtures.map((f) => [f.id, f]));
  const f = before.get(id);
  if (!f || !modes.has(key)) return;
  const after = projectCadModes(show, id, key, choices);
  const to = after.get(id)!;
  const rows: CadModeTrace[] = [];
  const notes = [
    'Spans show stored values until the next instruction in that stack. Live overrides can change the result.',
    'Preserved controls keep their programming. Verify light output and movement in rehearsal.',
  ];
  if (!f.enabled) notes.unshift('Muted fixture. The trace includes its stored cues and layer targets.');
  const summary = describeFixtureMode(to);
  const { fineLost, lost } = compareFixtureModes(f, to, summary);
  // A missing fine channel only means 8-bit resolution if the corresponding
  // coarse channel survives. A CMY → RGBW swap changes the color model.
  const lower = fineLost.filter((k) => summary.roles[k] || isWheel(k) || isNative(k) || k === 'iris');
  const irisStops = beamControls(to.personality!).find((m) => m.key === 'iris')?.stops;
  const a = equipment(f),
    b = equipment(to);
  const same =
    f.personality?.manufacturer === to.personality?.manufacturer &&
    f.personality?.name === to.personality?.name;
  const target = inventory([{ ...to, enabled: true }]);
  const rig = inventory([{ ...f, enabled: true }]);

  function add(row: Omit<CadModeTrace, 'status'>, blocked?: string, review?: string, value?: unknown) {
    const reduced = precisionControls(row.attribute, lower, value);
    if (
      value !== null &&
      (row.attribute === 'color' || row.attribute.endsWith(':color')) &&
      a.color !== b.color
    ) {
      if (!blocked && a.color === 'RGBW') blocked = 'The white emitter would be lost.';
      review = join(review, a.color + ' → ' + b.color + ' · Check color matching.');
    }
    const precision =
      reduced.length && value !== null
        ? reduced.includes('iris') && irisStops
          ? '16-bit → ' + irisStops.length + ' indexed positions'
          : '16-bit → 8-bit' + (reduced.length > 1 ? ' · ' + reduced.join(', ') : '')
        : '';
    const status = blocked ? 'blocked' : precision ? 'precision' : review ? 'review' : 'preserved';
    rows.push({ ...row, status, detail: join(row.detail, blocked, !blocked && precision, review) });
  }

  for (const { field, detail, blocked, review } of cadAccentChanges(f, to, f)) {
    add({ kind: 'Fixture', label: f.name, attribute: field, protected: false, detail }, blocked, review);
  }
  if (f.personality?.catalog !== key) {
    for (const [attribute, active, restored, detail] of [
      ['motor', hasRates(f), false, 'Motor timing'],
      ['framing', activeBlades(f), activeBlades(to), 'Blade calibration'],
      ['prism', activeFit(f), activeFit(to), 'Prism calibration'],
      ['photometry', activePhotometry(f), activePhotometry(to), 'Photometric reference'],
    ] as const) {
      if (active || restored)
        add(
          { kind: 'Calibration', label: 'Equipment', attribute, detail, protected: false },
          active ? 'Review the mode-specific calibration in Equipment.' : '',
          !active && restored ? 'This stored calibration would become active again.' : '',
        );
    }
    if (f.accessory)
      add(
        {
          kind: 'Accessory',
          label: 'Equipment',
          attribute: 'accessory',
          detail: join(f.accessory.name, percent(f.accessory.transmission) + ' transmission'),
          protected: false,
        },
        '',
        'Check accessory fit' +
          (f.accessory.angle === undefined ? '.' : ' and preview override of ' + f.accessory.angle + '°.'),
      );
    const p = f.personality;
    const home = modes.get(p?.catalog ?? '');
    if (p && home) {
      const chart = touringChart(p)?.options;
      const next = to.personality!;
      for (const ch of p.channels) {
        if (ch.value === undefined || !chart?.[ch.name]) continue;
        const match = (c: typeof ch) => c.name === ch.name && c.role === ch.role;
        if (home.channels.find(match)?.value === ch.value) continue;
        const meaning = chart[ch.name][ch.value];
        const carried =
          same && next.channels.some(match) && meaning === touringChart(next)?.options?.[ch.name]?.[ch.value];
        add(
          {
            kind: 'Patch',
            label: 'Edited home',
            attribute: ch.role,
            protected: false,
            detail: join(ch.name, meaning, 'Byte ' + ch.value),
          },
          carried ? '' : 'No verified matching home setting.',
        );
      }
    }
  }

  type Location = Pick<CadModeTrace, 'label' | 'first' | 'last' | 'playback' | 'followers'>;
  function pose(values: Pick<Fixture, 'pan' | 'tilt'>, where: Location, cue?: Cue) {
    for (const axis of ['pan', 'tilt'] as const) {
      const value = values[axis];
      const issue = cadPoseIssue(f!, to, axis, value);
      const rolled = battenSign(f!);
      const motor = rolled && axis === 'pan' ? 'tilt' : axis;
      const mapped = a.controls[motor] && !(rolled && axis === 'tilt');
      if (!mapped && !issue && !cue && !value) continue;
      add(
        {
          ...where,
          kind: 'Focus',
          attribute: axis,
          detail: join(attributeLabel(axis) + ' ' + value + '°', axis !== motor && 'Tilt motor'),
          ...(cue ? source(cue, 'focus') : { protected: false }),
        },
        issue,
        !issue && !mapped ? 'Verify the fixture orientation and motor axes.' : '',
      );
    }
  }
  pose(f, { label: 'Fixture aim' });

  // Read explicit fixture defaults and layer overrides, including control
  // keyframes whose first and last values both differ from the layer default.
  function optics(item: Fixture | Layer, where: Location, cue?: Cue, limits: string[] = []) {
    for (const attr of ['iris', 'frost', 'zoom', 'focusDistance', 'framing', 'gobo'] as const) {
      const value = item[attr];
      const keyed =
        'effect' in item && (attr === 'iris' || attr === 'frost' || attr === 'zoom')
          ? item.choreography?.keys.filter((k) => k[attr] !== undefined).length
          : 0;
      if (value === undefined && !keyed) continue;
      const text =
        typeof value === 'number'
          ? attr === 'zoom'
            ? value + '°'
            : percent(value)
          : attr === 'gobo' && item.gobo
            ? patterns[item.gobo]
            : '';
      const lane = attr === 'focusDistance' ? 'focus' : attr;
      const preview = lane === 'gobo' || !b.controls[lane];
      const fields = 'effect' in item ? source(item, keyed ? 'choreography' : attr) : { protected: false };
      const warning = limits.filter((text) => text.toLowerCase().includes(lane)).join(', ');
      const key = attr === 'focusDistance' ? 'Focus' : attr[0].toUpperCase() + attr.slice(1);
      const range =
        attr === 'zoom' &&
        b.range &&
        item.zoom !== undefined &&
        (item.zoom < b.range[0] || item.zoom > b.range[1])
          ? 'Outside the nominal zoom range.'
          : '';
      add(
        {
          ...where,
          kind: cue ? 'Layer' : 'Fixture',
          attribute: attr,
          detail: join(key, text, keyed ? keyed + ' keyframes' : ''),
          ...fields,
          protected: fields.protected || (!!cue && (!!cue.arc?.locked || fieldKept(cue, 'layers'))),
        },
        lost.includes(lane) ? 'Control would be lost.' : '',
        warning || (!cue && range) || (preview ? 'Check preview against fixture output.' : ''),
      );
    }
  }
  optics(f, { label: 'Fixture defaults' });

  function stack(cues: Cue[], x?: Executor) {
    const playback = x?.slot;
    const followers =
      x && show.executors!.filter((other) => other.sequenceSource === x.id).map((other) => other.slot);
    const prefix =
      x &&
      join(
        'Playback ' + x.slot,
        x.name,
        x.trackingPriority !== undefined && labelPriority(x),
        followers?.length ? 'Shared with playback ' + followers.join(', ') : '',
      );
    const step = (i: number) => (x ? 'Step ' + (i + 1) : 'Cue ' + callNumber(cues[i], i));
    const end = new Map<Attribute, number>();
    // A block, release or cue-only restore starts a new span even if two
    // adjacent samples happen to have the same output. Playback stacks close
    // independently. Shared sequences have only one set of authored steps.
    for (let i = cues.length - 1; i >= 0; i--) {
      const cue = cues[i];
      const first = i + 1;
      const label = join(prefix, step(i), cue.name);
      const where = { label, first, last: first, playback, followers };
      const tracking = cue.tracking && Object.hasOwn(cue.tracking, id) ? cue.tracking[id] : undefined;
      for (const attr of rowAttributes(tracking)) {
        const last = end.get(attr) ?? cues.length;
        end.set(attr, i);
        const move = tracking![attr]!;
        const value = move.value;
        const mapped = isWheel(attr) ? matchingDetent(f!, to, attr, value as string | null) : value;
        const issue =
          mapped === undefined
            ? isWheel(attr) && !goboSlots(to, attr).length
              ? 'This mode has no matching gobo wheel.'
              : 'No matching pattern or rotation control could be verified.'
            : isNative(attr) && !same
              ? 'Blade travel requires the same product.'
              : (move.keys ? instructionIssue(to, attr, move) : trackingIssue(to, attr, mapped)) ??
                apertureTransferIssue(f!.personality, to.personality, attr, mapped);
        const slot = isWheel(attr) && catalogGobo(attr, mapped);
        const cell = value === null && attr.startsWith('cell:');
        const action =
          move.kind === 'block'
            ? 'Block'
            : move.kind === 'restore'
              ? 'Restore'
              : value === null
                ? 'Release'
                : 'Move';
        const claims =
          x && !x.assertAll && value !== null
            ? cues.slice(i, last).flatMap((q, j) => (asserted(q, id, attr) ? [step(i + j)] : []))
            : [];
        const detail = join(
          attributeLabel(attr),
          cell ? 'Follow fixture' : trackLabel(move, attr),
          action,
          slot &&
            isWheel(attr) &&
            wheelAddress(f!, attr) + ' → ' + wheelAddress(to, attr) + ' · Byte ' + slot.byte,
          x?.assertAll && value !== null && 'Assert all on every step',
          claims.length ? 'Assert on ' + claims.join(', ') : '',
        );
        const span = step(i) + (last > first ? ' through ' + step(last - 1) : '');
        add(
          {
            ...where,
            label: join(prefix, span, cue.name),
            last,
            kind: 'Tracking',
            attribute: attr,
            detail,
            ...(move.transfers?.length ? { transfers: transferSteps(move) } : {}),
            protected: preserveTrackingInterval(move, true),
            owner: move.owner,
          },
          issue,
          attr === 'gobo' ? 'Preview pattern only.' : '',
          mapped,
        );
      }

      if (Object.hasOwn(cue.focus, id)) pose(cue.focus[id], where, cue);
      if (cue.marks && Object.hasOwn(cue.marks, id)) {
        const mark = cue.marks[id];
        add(
          {
            ...where,
            kind: 'Mark',
            detail: join(mark.mode, mark.lanes.join(', ')),
            attribute: 'marks',
            ...source(cue, 'marks'),
          },
          '',
          'Rehearse preparation time in darkness.',
        );
      }
      const timing = cue.transition?.individual;
      if (timing && Object.hasOwn(timing, id)) {
        const lanes = Object.entries(timing[id]).map(
          ([lane, w]) => lane + ' ' + percent(w.start) + '–' + percent(w.end),
        );
        add(
          {
            ...where,
            kind: 'Individual fade',
            attribute: 'transition',
            ...source(cue, 'transition'),
            detail: lanes.join(', '),
          },
          '',
          'Rehearse timing against the new mode.',
        );
      }
      for (const part of cue.transition?.parts ?? []) {
        if (!part.fixtures.includes(id)) continue;
        const claim = cue.assert !== 'all' && cue.assert?.parts?.includes(part.number);
        add(
          {
            ...where,
            kind: 'Cue part',
            attribute: 'transition',
            ...source(cue, 'transition'),
            detail: join(
              'Part ' + part.number,
              part.name,
              part.lanes.join(', '),
              'Delay ' + part.delay + 's',
              'Fade ' + part.duration + 's',
              claim && 'Assert part',
            ),
          },
          '',
          'Rehearse timing against the new mode.',
        );
      }
      const refs = cue.assert !== 'all' && cue.assert?.fixtures;
      if (refs && Object.hasOwn(refs, id)) {
        const attrs = refs[id];
        for (const attr of attrs === 'all' ? (['all'] as const) : attrs) {
          add(
            {
              ...where,
              kind: 'Assert',
              attribute: attr,
              ...source(cue, 'assert'),
              detail: attr === 'all' ? 'All parameters' : attributeLabel(attr),
            },
            attr === 'all' ? '' : trackingIssue(to, attr) ?? apertureTransferIssue(f!.personality, to.personality, attr),
            '',
            null,
          );
        }
      }

      for (const r of cue.recipes ?? []) {
        const desk = show.desk!;
        if (!desk.groups.find((g) => g.n === r.group)?.points.some((m) => m.id === id)) continue;
        const prior = cook(desk, r, before);
        let next: typeof prior | undefined;
        let error = '';
        try {
          next = cook(desk, r, after);
        } catch (e) {
          error = e instanceof Error ? e.message : 'Cannot resolve the new group.';
        }
        const changed = !next || cadRecipeChanged(prior.members, next.members);
        const membership = (list: typeof prior | undefined) =>
          list?.members
            .filter((m) => m.id === id)
            .map((m) => (m.cell ? 'Cell ' + m.cell : 'Fixture'))
            .join(', ');
        const old = membership(prior),
          proposed = membership(next);
        if (!changed && !old) continue;
        if (!changed && (prior.p.attr === 'iris' || prior.p.attr === 'frost')) {
          for (const step of prior.steps) {
            const mismatch = apertureTransferIssue(f!.personality, to.personality, prior.p.attr, step.value);
            if (mismatch) { error = mismatch; break; }
          }
        }
        const detail = join(
          'Group ' + r.group,
          'Preset ' + r.preset,
          prior.p.name,
          'Part ' + r.part,
          prior.p.attr === 'focusDistance'
            ? 'Focus'
            : prior.p.attr === 'iris'
              ? 'Iris'
              : prior.p.attr === 'frost'
                ? 'Frost'
                : attributeLabel(prior.p.attr),
          r.timed && 'Timed',
          changed ? (old || 'Excluded') + ' → ' + (proposed || 'Excluded') : old,
          changed && prior.members.length + ' → ' + (next?.members.length ?? 0) + ' members',
        );
        add(
          { ...where, detail, kind: 'Recipe', attribute: prior.p.attr, ...source(cue, 'recipes') },
          error || (changed ? 'Staged modes change recipe membership, order or timing.' : ''),
          '',
          prior.steps.find((s) => typeof s.value === 'string' && wheelMotion(s.value))?.value,
        );
      }

      // Sparse playbacks do not execute the decorative layer snapshots.
      if (x?.trackingPriority !== undefined) continue;
      const input = pixelInput(f!);
      const pixels = input && (pixelOn(cue, input) ?? pixelOn(cue, pixelKind(input)));
      if (pixels) {
        add(
          {
            ...where,
            kind: 'Pixels',
            attribute: 'pixels',
            ...source(cue, pixels === cue.pixels ? 'pixels' : 'pixelTracks'),
            detail: join(pixels.target, pixels.pattern, pixels.level + '%'),
          },
          lost.includes('pixels') ? 'Independent pixels would be lost.' : '',
          input !== pixelInput(to) ? 'The incoming pixel feed changes.' : '',
        );
      }
      for (const layer of cue.layers) {
        if (!layerUnits(rig, layer).length) continue;
        const location = join(
          label,
          layer.name,
          !layer.enabled && 'Disabled',
          !layer.level && 'Dark',
          pixels && !layer.liveOverlay && 'Pixel feed takes color priority',
        );
        const fields = (k: string) => {
          const origin = source(layer, k);
          return { ...origin, protected: origin.protected || !!cue.arc?.locked || fieldKept(cue, 'layers') };
        };
        const arc = arcLayerColors(cue, layer);
        for (const { field, detail, blocked, review } of cadAccentChanges(f!, to, layer)) {
          const label = join(location, x && !x.motion && 'Motion off on playback ' + x.slot);
          add({ ...where, label, kind: 'Layer', attribute: field, ...fields(field), detail }, blocked, review);
        }
        const limits = layerLimits(target, layer).map((l) => l.label.replace(/ · 1\/1$/, ''));
        for (const attr of ['level', 'color'] as const) {
          const fromArc = attr === 'color' && arc;
          const origin = fromArc ? source(cue, 'arc.palette') : fields(attr === 'level' ? attr : 'colors');
          if (fromArc && cue.arc?.locked) origin.protected = true;
          const detail =
            attr === 'level'
              ? 'Level ' + percent(layer.level)
              : join(
                  fromArc && 'Song arc · ' + arcPalettes[cue.arc!.palette],
                  (arc ?? layer.colors).join(' '),
                );
          add(
            {
              ...where,
              label: location,
              kind: 'Layer',
              attribute: attr,
              ...origin,
              detail: join(effects[layer.effect], detail),
            },
            lost.includes(attr) ? 'Control would be lost.' : '',
            attr === 'color' && !b.controls.color ? 'No full color control.' : '',
          );
        }
        const keyedMotion = layer.choreography?.keys.some(
          (k) => k.travel !== undefined || k.phase !== undefined,
        );
        if (layer.focusPath?.active || layer.point || layer.movement || layer.travel || keyedMotion) {
          const k = layer.focusPath?.active
            ? 'focusPath'
            : layer.point
              ? 'point'
              : layer.movement
                ? 'movement'
                : layer.choreography
                  ? 'choreography'
                  : 'travel';
          add(
            {
              ...where,
              label: location,
              kind: 'Layer',
              attribute: 'movement',
              ...fields(k),
              detail: join(
                k === 'focusPath'
                  ? 'Focus path'
                  : k === 'point'
                    ? 'Focus point'
                    : moves[layer.movement ?? 'auto'],
                layer.choreography && layer.choreography.keys.length + ' keys',
              ),
            },
            lost.some((k) => k === 'pan' || k === 'tilt') ? 'Motor control would be lost.' : '',
            limits.filter((text) => /movement|position|pan and tilt/.test(text)).join(', ') ||
              'Check travel and timing in rehearsal.',
          );
        }
        optics(layer, { ...where, label: location }, cue, limits);
      }
    }
  }

  stack(show.cues);
  for (const x of show.executors ?? []) if (x.steps.length) stack(x.steps, x);
  for (const event of show.take ?? []) {
    if (event.target?.fixture !== id) continue;
    const x = show.executors?.find((x) => x.id === event.executor);
    const attr = event.target.attr;
    add(
      {
        kind: 'Recorded assert',
        label: join('Playback ' + x?.slot, event.at + 's'),
        playback: x?.slot,
        attribute: attr,
        detail: attr === 'all' ? 'All parameters' : attributeLabel(attr),
        protected: false,
      },
      attr === 'all' ? '' : trackingIssue(to, attr) ?? apertureTransferIssue(f!.personality, to.personality, attr),
      '',
      null,
    );
  }
  if (rows.some((r) => ['strobe', 'panSpin', 'tiltSpin'].includes(r.attribute)))
    notes.push('Shutter, tube and spin bytes show stored settings at active output. Live levels, fades and overrides can change them.');
  rows.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      Number(b.protected) - Number(a.protected) ||
      (a.playback ?? 0) - (b.playback ?? 0) ||
      (a.first ?? 0) - (b.first ?? 0),
  );
  const count = (s: Status) => rows.filter((row) => row.status === s).length;
  return {
    muted: !f.enabled,
    rows,
    notes,
    blockers: count('blocked'),
    precision: count('precision'),
    review: count('review'),
    preserved: count('preserved'),
    protected: rows.filter((r) => r.protected).length,
  };
}
