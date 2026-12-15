import { festivalNightfall } from '../walls/rig';
import { pixelCommand } from './pixelCommands';
import type { PixelPattern } from './pixelLook';

// Saved result from the local director. A fixed score keeps this mix
// reproducible on the website and editable without a model or connection.
type Row = [pattern: PixelPattern, level: number, speed: number, detail: number, response: number];
const score: Row[] = [
  ['silk', 46, 20, 2, 20], // First light
  ['silk', 46, 20, 2, 20], // Glass strings
  ['blades', 58, 55, 3, 44], // The pulse
  ['blades', 58, 56, 3, 44], // Climbing notes
  ['blades', 72, 89, 6, 66], // Last turn
  ['silk', 6, 0, 1, 0], // Cut to blue
  ['chevrons', 84, 94, 4, 75], // Open water
  ['ripple', 64, 49, 4, 48], // Current
  ['ripple', 64, 50, 4, 48], // Blue to jade
  ['ripple', 64, 50, 4, 48], // Refraction
  ['blades', 72, 89, 6, 66], // Suspended
  ['chevrons', 84, 94, 4, 75], // Ultraviolet
  ['facets', 66, 62, 5, 68], // Counterline
  ['facets', 66, 63, 5, 68], // Fire on the rim
  ['facets', 66, 63, 5, 68], // Runway
  ['blades', 72, 90, 6, 66], // High tide
  ['ripple', 58, -18, 3, 24], // Weightless
  ['ripple', 58, -18, 3, 24], // Piano reflection
  ['blades', 72, 90, 6, 44], // Under the surface
  ['blades', 72, 90, 6, 44], // Rising gold
  ['blades', 72, 89, 6, 66], // Coil
  ['silk', 6, -30, 1, 0], // Hold the breath
  ['chevrons', 84, 94, 4, 75], // Firebreak
  ['facets', 66, 64, 5, 68], // Afterimage
  ['ripple', 64, -50, 4, 48], // Mirror bass
  ['facets', 66, 63, 5, 68], // Reversal
  ['blades', 72, 89, 6, 66], // A single thread
  ['orbit', 89, 100, 5, 82], // Full spectrum
  ['facets', 66, 63, 5, 68], // Amber horizon
  ['silk', 42, -24, 2, 16], // Last downbeat
  ['silk', 42, -23, 2, 16], // No drums
  ['silk', 14, 10, 1, 8], // Last pluck
];

export function counterpoint() {
  const show = festivalNightfall();
  show.cues.forEach((cue, i) => {
    const [pattern, level, speed, detail, response] = score[i];
    cue.pixels = { target: 'matrix', palette: 'source', pattern, level, speed, detail, response };
  });
  return show;
}

/** Reproduce the reviewed two-step draft against Counterpoint. Both
 * steps use the same selection and validation as an operator edit. */
export function threeVoices() {
  const show = counterpoint();
  pixelCommand(show,show.cues.map((_,i) => i),'ensemble');
  pixelCommand(show,[6],'strip-rim orbit speed -50');
  return show;
}
