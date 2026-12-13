import { framePreset, type FramePreset } from './framing';
import type { Moment } from './songScan';
import { clamp, type Layer } from './model';

export const beamStyles = {
  sections: 'Follow song sections',
  phrases: 'Draw phrase curves',
  rig: 'Keep fixture settings',
};
export const framingStyles = {
  rig: 'Keep fixture settings',
  theatre: 'Theatre · isolate and reveal',
  facets: 'Concert · angular cuts',
};

/** Opt in to a framing part separately from iris/frost. A drop opens the
 * overhead bank in one cue, while the side light can answer at an angle. */
export function scoreFrames(
  layers: Layer[],
  moment: Moment,
  style: keyof typeof framingStyles,
  contrast: number,
  visit: number,
) {
  if (style === 'rig') return;
  const { scene, brightness, bass, energy, motif } = moment;
  const stage = style === 'theatre';
  const shapes: Record<Moment['scene'], FramePreset> = {
    intro: stage ? 'portrait' : 'letterbox',
    groove: stage ? 'box' : visit % 2 ? 'trapezoid' : 'diamond',
    build: stage ? 'letterbox' : 'trapezoid',
    suspense: stage ? 'portrait' : 'slit',
    drop: 'open',
    breakdown: stage ? 'portrait' : 'box',
    finale: 'open',
    outro: stage ? 'portrait' : 'letterbox',
  };
  const seen = new Set<string>();
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.enabled || !l.level || l.target === 'all' || seen.has(l.target)) continue;
    if (
      !l.choreography &&
      layers.some((other) => other.target === l.target && other.enabled && other.level && other.choreography)
    )
      continue;
    seen.add(l.target);
    const side = l.target === 'wings';
    const answer = !stage && scene === 'drop' && side;
    const frame = framePreset(answer ? 'diamond' : shapes[scene]);
    const sign = (side ? -1 : 1) * ((motif + visit) % 2 ? -1 : 1);
    if (scene === 'build') {
      const cut = Math.round(100 * (0.2 + 0.16 * clamp(energy * contrast))) / 100;
      frame.cuts[0] = frame.cuts[2] = cut;
    }
    if (!stage && ['build', 'groove', 'breakdown', 'intro', 'suspense'].includes(scene)) {
      const tilt = Math.round(contrast * (5 + 20 * clamp(0.5 + brightness - bass)));
      frame.rotation = sign * (frame.rotation || tilt);
    }
    l.framing = frame;
  }
}
const percent = (n: number) => Math.round(clamp(n) * 100) / 100;

/** Score only the first optical voice for a bank. An all-rig shadow or
 * highlight shouldn't flatten the contrast between lead and response. */
export function scoreBeams(
  layers: Layer[],
  moment: Moment,
  style: keyof typeof beamStyles,
  contrast: number,
  visit: number,
) {
  if (style === 'rig') return;
  const { scene, energy, bass, brightness } = moment;
  const soft = scene === 'intro' || scene === 'breakdown' || scene === 'outro';
  const peak = scene === 'drop' || scene === 'finale';
  const airy = clamp(0.5 + (brightness - bass) * 0.7);
  const lift = scene === 'build',
    hush = scene === 'suspense';
  const banks = new Set<Layer['target']>();
  // targetPose resolves the last authored value per attribute, in layer order.
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.level || l.target === 'all' || banks.has(l.target)) continue;
    if (
      !l.choreography &&
      layers.some((other) => other.target === l.target && other.level && other.choreography)
    )
      continue;
    banks.add(l.target);
    // A video wall often owns the lead. Give overhead profiles the full
    // downbeat too, then let the side banks answer on their own phrases.
    const answer = banks.size > 1 && !(peak && l.target === 'truss');
    const bank = answer ? (visit % 2 ? 1 : -1) : 0;
    const aperture = hush ? 0.32 : lift ? 0.6 : peak ? (answer ? 0.83 : 1) : soft ? 0.84 : 0.73;
    const diffusion = hush
      ? 0
      : peak
        ? answer
          ? 0.1
          : 0
        : lift
          ? 0.1
          : soft
            ? 0.34 + 0.35 * airy
            : 0.14 + 0.1 * airy;
    const diameter = percent(
      aperture + (peak ? 0 : (energy - 0.5) * 0.16) + bank * 0.06 + (1 - contrast) * 0.12,
    );
    const haze = percent(diffusion * (1 - 0.24 * energy));
    l.iris = diameter;
    l.frost = haze;
    if (style !== 'phrases' || !l.choreography) continue;
    const { beats, keys } = l.choreography;
    for (const key of keys) {
      const t = key.at / beats;
      // For repeating figures both endpoints meet. Lead and response breathe
      // in counterphase. The entering downbeat always gets a clear, open lead.
      const wave = Math.sin(t * Math.PI) ** 2;
      const pulse = wave * (answer ? -1 : 1);
      const depth = 0.56 + 0.44 * contrast;
      let iris = diameter,
        frost = haze;
      if (lift) {
        iris += depth * (0.28 - 0.55 * t);
        frost += 0.31 * airy * (1 - t) - haze * t;
      } else if (hush || scene === 'outro') {
        iris *= 1 - (hush ? 0.45 : 0.62) * t;
        frost += scene === 'outro' ? 0.24 * t : 0;
      } else if (peak) {
        const gain = key.level ?? 1;
        iris -= depth * (1 - gain) * 0.38;
        frost += wave * (answer ? 0.24 : 0.08) * airy;
      } else {
        iris += pulse * (soft ? 0.1 : 0.17) * depth;
        frost += pulse * (soft ? -0.21 : 0.12) * depth;
      }
      key.iris = percent(iris);
      key.frost = percent(frost);
    }
  }
}
