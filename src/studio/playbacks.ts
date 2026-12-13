import { type Cue, type Layer, groups, roles, effects, uid } from './model';
import { makeLayer } from './presets';

export const buskEffects = {
  wash: effects.wash,
  mirror: effects.mirror,
  cascade: effects.cascade,
  tunnel: effects.tunnel,
  aurora: effects.aurora,
  pulse: effects.pulse,
  fan: effects.fan,
  rainbow: effects.rainbow,
  marquee: effects.marquee,
  blocks: effects.blocks,
  curtain: effects.curtain,
  blinders: effects.blinders,
  tracer: effects.tracer,
};
export const buskColors = [0, 6, 9, 15, 10, 12, 4, 17, 11, 1, 3, 13];

/** Live playbacks remain separate from the stored show until explicitly recorded.
 * A stable layer per target lets the engine reuse LUTs even during cue fades. */
export class LiveLooks {
  target: Layer['target'] = 'all';
  private overrides = new Map<Layer['target'], Layer>();
  private activeCues = new WeakMap<Cue, Cue>();
  private draft = makeLayer({
    name: 'Live wash',
    effect: 'wash',
    level: 0.84,
    blend: 'normal',
    signal: 'off',
    speed: 1,
    movement: 'auto',
  });
  get current() {
    return this.overrides.get(this.target) ?? this.draft;
  }
  get on() {
    return this.overrides.has(this.target);
  }
  get count() {
    return this.overrides.size;
  }
  private invalidate() {
    this.activeCues = new WeakMap();
  }
  setTarget(t: Layer['target']) {
    if (t !== 'all' && !roles.includes(t)) return;
    this.draft = { ...structuredClone(this.current), id: uid(), target: t };
    this.target = t;
  }
  edit(changes: Partial<Layer>) {
    const next = {
      ...this.current,
      ...changes,
      liveOverlay: true,
      target: this.target,
      name: 'Live · ' + (this.target === 'all' ? 'Full rig' : groups[this.target]),
    };
    // One live look can span several cues, including a fade from Source to
    // a colored arc. Keep a deliberate color choice across both sides.
    if (changes.colors || changes.effect === 'rainbow') next.keepColor = true;
    this.overrides.set(this.target, next);
    this.invalidate();
  }
  release(all = false) {
    this.draft = { ...this.current, id: uid() };
    if (all) {
      this.overrides.clear();
      this.target = 'all';
      this.draft.target = 'all';
    } else this.overrides.delete(this.target);
    this.invalidate();
  }
  overlay(cue: Cue) {
    if (!this.overrides.size) return cue;
    let cached = this.activeCues.get(cue);
    if (!cached) {
      const stack = [...roles, 'all' as const].flatMap((r) => this.overrides.get(r) ?? []);
      cached = { ...cue, layers: [...stack, ...cue.layers] };
      this.activeCues.set(cue, cached);
    }
    return cached;
  }
  record(cue: Cue) {
    if (!this.count) throw Error('Select a live color or movement first.');
    this.invalidate();
    const next = this.overlay(cue);
    if (next.layers.length > 24)
      throw Error('This would exceed 24 layers. Release some groups or remove a stored layer.');
    cue.layers = [
      ...next.layers.slice(0, this.count).map((l) => ({ ...structuredClone(l), id: uid() })),
      ...cue.layers,
    ];
    this.release(true);
  }
}
