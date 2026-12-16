/** One sample every 25 ms of show time, regardless of how fast the offline worker runs. */
export const rigHz = 40;
export const cycleMs = 1000 / rigHz;

export type Cycle = {
  tick: number;
  atMs: number;
  cue: number;
  renderMs: number;
  encodeMs: number;
  decodeMs: number;
  checkMs: number;
  readyMs: number;
  totalMs: number;
};

// Keep exact p99 for the original measurement and the shorter path to the
// encoded frame. Only keep a representative cycle per cue in the report.
// The assembled breakdown always comes from ONE tick, never summed maxima.
export class RigTiming {
  private readonly full: Float64Array;
  private readonly ready: Float64Array;
  private readonly cues: (Cycle | null)[];
  private slowestReady?: Cycle;
  private slowest?: Cycle;
  private overBudget = 0;
  private readyOver = 0;
  private consecutive = 0;
  private longest = 0;

  constructor(frames: number, cueCount: number) {
    this.full = new Float64Array(frames);
    this.ready = new Float64Array(frames);
    this.cues = Array(cueCount).fill(null);
  }

  sample(tick: number, index: number, start: number, rendered: number, encoded: number, decoded: number, end: number) {
    const totalMs = this.full[tick] = end - start;
    const readyMs = this.ready[tick] = encoded - start;
    if (readyMs > cycleMs) this.readyOver++;
    if (totalMs > cycleMs) {
      this.overBudget++;
      this.longest = Math.max(this.longest, ++this.consecutive);
    } else this.consecutive = 0;
    const cue = this.cues[index];
    if (!cue || totalMs > cue.totalMs || !this.slowestReady || readyMs > this.slowestReady.readyMs) {
      const cycle = {
        tick, atMs: tick * cycleMs, cue: index + 1, totalMs, readyMs,
        renderMs: rendered - start, encodeMs: encoded - rendered,
        decodeMs: decoded - encoded, checkMs: end - decoded,
      };
      if (!cue || totalMs > cue.totalMs) this.cues[index] = cycle;
      if (!this.slowest || totalMs > this.slowest.totalMs) this.slowest = cycle;
      if (!this.slowestReady || readyMs > this.slowestReady.readyMs) this.slowestReady = cycle;
    }
    return totalMs;
  }

  finish() {
    if (!this.slowest || !this.slowestReady) throw Error('No rehearsal frames measured.');
    const rank = Math.floor(this.full.length * 0.99);
    return {
      p99Ms: this.full.sort()[rank],
      overBudget: this.overBudget,
      timing: {
        budgetMs: cycleMs,
        readyP99Ms: this.ready.sort()[rank],
        readyOver: this.readyOver,
        longestOver: this.longest,
        slowest: this.slowest,
        slowestReady: this.slowestReady,
        byCue: this.cues,
      },
    };
  }
}
