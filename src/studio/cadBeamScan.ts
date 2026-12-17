import { beamRig, beamSpot, type BeamSpot } from './cadBeam';
import { followBeam, type BeamKey } from './cadBeamFollow';
import { followWidth, type WidthKey } from './cadBeamWidthFollow';
import { holdOptics } from './cadAimHold';
import { cadFrames, cadTimeline } from './cadTimeline';
import type { Show } from './model';
import type { TraceMusicData } from './outputTrace';

type Rig = ReturnType<typeof beamRig>;
type Head = NonNullable<ReturnType<Rig['heads']['get']>>;
export type BeamScanInput = {
  before: Show;
  after: Show;
  index: number;
  music: TraceMusicData;
  fromStart?: boolean;
  source: string;
  to: string;
  sourceMount?: Head['mount'];
  toMount?: Head['mount'];
};

/** Zero-based tick from the cue GO, absolute seconds and relative cue position. */
export type BeamMoment = { tick: number; at: number; fraction: number };
export type BeamPeak = BeamMoment & { value: number };
type Obstacle = { name: string; strikes: number; hits: number };
export type BeamScanSide = {
  pieces: number;
  triangles: number;
  missing: string[];
  lit: number;
  onDeck: number;
  clear: number;
  strikes: number;
  firstStrike?: BeamMoment;
  shaded: number;
  firstShade?: BeamMoment;
  hits: number;
  tested: number;
  objects: Obstacle[];
};

export type BeamScanBin = BeamMoment & {
  frames: number;
  clearPairs: number;
  gap?: number;
  diameter?: number;
  diameterTick?: number;
  gapTick?: number;
  drive: number;
  beforeStrike: boolean;
  afterStrike: boolean;
  beforeShade: boolean;
  afterShade: boolean;
  mismatch: boolean;
};

export type BeamScan = {
  fromStart: boolean;
  historyFrames: number;
  frames: number;
  rate: number;
  start: number;
  duration: number;
  before: BeamScanSide;
  after: BeamScanSide;
  clearPairs: number;
  litMismatch: number;
  firstMismatch?: BeamMoment;
  meanGap?: number;
  peakGap?: BeamPeak;
  peakDiameter?: BeamPeak;
  meanDiameter?: number;
  widthPairs: number;
  lens?: ReturnType<typeof followWidth> | { issue: string };
  zoomLimitDegPerSecond?: number;
  peakMotorRate?: BeamPeak;
  zoomSteps?: number;
  peakDrive?: BeamPeak;
  bins: BeamScanBin[];
  motion?: ReturnType<typeof followBeam> | { issue: string };
};
export type BeamScanMessage = { progress: number } | { result: BeamScan } | { error: string };

function side(rig: Rig, id: string, mount: Head['mount']) {
  const head = rig.heads.get(id);
  if (!head) throw Error('Choose a source and receiver with a beam in their respective plots.');
  // Linked bodies are session-local. The calling tab resolves both poses,
  // including an absent mount when its render budget selected a generic body.
  head.mount = mount;
  const summary: BeamScanSide = {
    pieces: rig.scenery.pieces,
    triangles: rig.scenery.triangles,
    missing: rig.scenery.missing,
    lit: 0,
    onDeck: 0,
    clear: 0,
    strikes: 0,
    shaded: 0,
    hits: 0,
    tested: 0,
    objects: [],
  };
  const objects = new Map<string, Obstacle>();
  function counter(name: string) {
    const known = objects.get(name);
    if (known) return known;
    const row = { name, strikes: 0, hits: 0 };
    objects.set(name, row);
    summary.objects.push(row);
    return row;
  }
  function observe(spot: BeamSpot, moment: BeamMoment) {
    if (spot.lit) summary.lit++;
    if (spot.hit) summary.onDeck++;
    if (spot.strike) {
      summary.strikes++;
      summary.firstStrike ??= moment;
      counter(spot.strike.name).strikes++;
    }
    if (spot.shadow) {
      const { hits, tested } = spot.shadow;
      summary.tested += tested;
      summary.hits += hits.length;
      if (hits.length) {
        summary.shaded++;
        summary.firstShade ??= moment;
        for (const hit of hits) counter(hit.name).hits++;
      }
    }
    if (spot.hit && !spot.strike) {
      summary.clear++;
      return spot.hit;
    }
  }
  return { summary, observe };
}

// Compare the per-channel average drive used for each preview lamp. A
// blocked beam can retain its full drive. These are byte levels, not lux.
function rgbDelta(a: Uint8Array | undefined, b: Uint8Array | undefined) {
  function mean(rgb: Uint8Array | undefined, k: number) {
    if (!rgb?.length) return 0;
    let sum = 0;
    for (let i = k; i < rgb.length; i += 3) sum += rgb[i];
    return (3 * sum) / rgb.length;
  }
  let peak = 0;
  for (let k = 0; k < 3; k++) peak = Math.max(peak, Math.abs(mean(a, k) - mean(b, k)));
  return peak;
}

function peak(old: BeamPeak | undefined, moment: BeamMoment, value: number) {
  return old && old.value >= value ? old : { ...moment, value };
}

/** One deterministic, uninterrupted pass over the two main timelines.
 * Player buffers are borrowed until next(). Keep only aggregates, event
 * positions and at most 256 bins regardless of the cue duration. */
export function scanBeams(input: BeamScanInput, progress?: (fraction: number) => void): BeamScan {
  const { before, after, index, music, source, to } = input;
  if (!Number.isInteger(index) || !before.cues[index]) throw Error('Choose a main cue to scan.');
  progress?.(0);
  const left = beamRig(before),
    right = beamRig(after);
  const a = side(left, source, input.sourceMount),
    b = side(right, to, input.toMount);
  const start = before.cues[index].time;
  const duration = (before.cues[index + 1]?.time ?? before.duration) - start;
  // Progress includes the replay, but event ticks, aggregates and fitted
  // paths always start at the selected GO. Keep at most 101 updates.
  const estimate = cadFrames(duration);
  const prior = input.fromStart ? cadFrames(start) : 0;
  let lastProgress = 0;
  function reportProgress(frames: number) {
    const percent = Math.floor((frames * 100) / (prior + estimate));
    if (percent > lastProgress && percent < 100) {
      progress?.(percent / 100);
      lastProgress = percent;
    }
  }
  const timeline = cadTimeline(before, after, index, music, 0, input.fromStart, (f) =>
    reportProgress(f * prior),
  );
  const bins = Math.min(256, estimate);
  const report: BeamScan = {
    fromStart: timeline.current.fromStart,
    historyFrames: timeline.current.historyFrames,
    frames: 0,
    rate: timeline.rate,
    start,
    duration,
    before: a.summary,
    after: b.summary,
    clearPairs: 0,
    litMismatch: 0,
    widthPairs: 0,
    bins: [],
  };
  const rate = right.heads.get(to)!.f.zoomRate;
  if (rate !== undefined) {
    report.zoomLimitDegPerSecond = rate;
    report.zoomSteps = 0;
  }
  let lastZoom: number | undefined;
  const samples: BeamKey[] = [];
  const widths: WidthKey[] = [];
  let sumGap = 0,
    sumWidth = 0,
    priority = -1;
  for (;;) {
    const { motorBefore, motorAfter, at, fraction, last } = timeline.current;
    const moment = { tick: report.frames++, at, fraction };
    const x = beamSpot(left, source, motorBefore),
      y = beamSpot(right, to, motorAfter);
    const p = a.observe(x, moment),
      q = b.observe(y, moment);
    if (p && x.lit && samples.length === moment.tick && moment.tick <= 3600 * timeline.rate) {
      const time = moment.tick / timeline.rate;
      samples.push({ time, x: p.x, depth: p.depth });
      if (x.diameter && x.diameter > 0) widths.push({ time, diameter: x.diameter });
    }
    // Measure actual continuous virtual poses, including transitions.
    // Exclude the opening seek and any gaps rather than assuming zero.
    if (rate !== undefined) {
      const zoom = motorAfter.aim.get(to)?.zoom;
      if (zoom !== undefined && lastZoom !== undefined) {
        report.peakMotorRate = peak(report.peakMotorRate, moment, Math.abs(zoom - lastZoom) * timeline.rate);
        report.zoomSteps!++;
      }
      lastZoom = zoom;
    }
    const drive = rgbDelta(motorBefore.rgb.get(source), motorAfter.rgb.get(to));
    report.peakDrive = peak(report.peakDrive, moment, drive);
    const mismatch = x.lit !== y.lit;
    if (mismatch) {
      report.litMismatch++;
      report.firstMismatch ??= moment;
    }
    const slot = Math.min(bins - 1, Math.floor((moment.tick * bins) / estimate));
    let bin = report.bins[slot];
    if (!bin) {
      bin = report.bins[slot] = {
        ...moment,
        frames: 0,
        clearPairs: 0,
        drive: 0,
        beforeStrike: false,
        afterStrike: false,
        beforeShade: false,
        afterShade: false,
        mismatch: false,
      };
      priority = -1;
    }
    const beforeShade = !!x.shadow?.hits.length,
      afterShade = !!y.shadow?.hits.length;
    const gap = p && q ? Math.hypot(p.x - q.x, p.depth - q.depth) : undefined;
    // A bin's jump prioritizes an actual obstruction over a larger clear
    // gap. The global extrema always retain their own exact frame.
    const rank = y.strike ? 5 : x.strike ? 4 : mismatch ? 3 : afterShade ? 2 : beforeShade ? 1 : 0;
    if (rank > priority || (rank === 0 && priority === 0 && gap !== undefined && gap > (bin.gap ?? -1))) {
      Object.assign(bin, moment);
      priority = rank;
    }
    bin.frames++;
    bin.drive = Math.max(bin.drive, drive);
    bin.beforeStrike ||= !!x.strike;
    bin.afterStrike ||= !!y.strike;
    bin.beforeShade ||= beforeShade;
    bin.afterShade ||= afterShade;
    bin.mismatch ||= mismatch;
    if (gap !== undefined) {
      bin.clearPairs++;
      if (gap > (bin.gap ?? -1)) bin.gapTick = moment.tick;
      bin.gap = Math.max(bin.gap ?? 0, gap);
      report.clearPairs++;
      report.peakGap = peak(report.peakGap, moment, gap);
      sumGap += gap;
      if (x.diameter !== undefined && y.diameter !== undefined) {
        const delta = Math.abs(x.diameter - y.diameter);
        report.widthPairs++;
        sumWidth += delta;
        if (delta > (bin.diameter ?? -1)) bin.diameterTick = moment.tick;
        bin.diameter = Math.max(bin.diameter ?? 0, delta);
        report.peakDiameter = peak(report.peakDiameter, moment, delta);
      }
    }
    if (last) break;
    reportProgress(prior + report.frames);
    timeline.next();
  }
  if (report.widthPairs) report.meanDiameter = sumWidth / report.widthPairs;
  if (report.clearPairs) report.meanGap = sumGap / report.clearPairs;
  for (const s of [report.before, report.after])
    s.objects.sort((x, y) => y.strikes - x.strikes || y.hits - x.hits);
  try {
    if (report.frames > 3600 * timeline.rate + 1) throw Error('Follow a cue up to one hour long.');
    if (report.before.missing.length)
      throw Error('Restore missing scenery in the original before transferring a path.');
    if (samples.length !== report.frames)
      throw Error('The original needs a single lit, unblocked center on deck throughout the cue.');
    report.motion = followBeam(right, to, samples);
  } catch (e) {
    report.motion = {
      issue: e instanceof Error ? e.message : 'Check the movement on the receiving fixture.',
    };
  }
  // A receiver can reproduce the movement even when a fixed lens, a
  // protection or a range limit rules out transferring the diameter.
  if ('keys' in report.motion) {
    try {
      if (widths.length !== report.frames) throw Error('A lit diameter is required on every original frame.');
      report.lens = followWidth(right, to, report.motion.keys, widths, holdOptics(after, index, to));
    } catch (e) {
      report.lens = { issue: e instanceof Error ? e.message : 'Check the receiver’s zoom range.' };
    }
  }
  progress?.(1);
  return report;
}
