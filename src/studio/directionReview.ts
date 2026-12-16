import { hueCount, type Look } from './score';

const palette = (look: Look) => look.colors.join('/').toLowerCase();

/** Advisory checks shared by the Studio board and the offline qualification run. */
export function directionReview(looks: readonly Look[], groups: number, brief: string): string[] {
  const notes: string[] = [];
  if (new Set(looks.map((look) => look.effect)).size < 4)
    notes.push('Try at least four gestures. Contrast a steady opening with a moving build.');
  if (new Set(looks.map(palette)).size < 5)
    notes.push('Try five distinct section palettes. Give the breakdown a different accent.');
  const colorful =
    /\b(?:vivid|colou?rful|spectrum|rainbow)\b/i.test(brief) &&
    !/\b(?:neutral|monochrome|monochromatic)\b/i.test(brief);
  if (colorful && hueCount(looks) < 3)
    notes.push('Use at least three lead hues for this brief. Try Color arc.');
  if (groups > 1 && new Set(looks.map((look) => look.lead)).size === 1)
    notes.push('One group leads every section. Hand a phrase to a second group.');
  const drop = looks.find((look) => look.scene === 'drop');
  const finale = looks.find((look) => look.scene === 'finale');
  if (drop && finale) {
    if (drop.effect === finale.effect)
      notes.push('The drop and climax repeat a gesture. Give the climax a new movement.');
    if (palette(drop) === palette(finale))
      notes.push('The drop and climax repeat a palette. Save a new accent for the climax.');
    if (groups >= 3 && drop.lead === finale.lead)
      notes.push('The drop and climax share a lead. Let a different group open the climax.');
  }
  return notes;
}
