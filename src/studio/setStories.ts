import type { SetList } from './setlist';
import { matchingCues } from './cueCommands';
import type { Scene } from './songScan';

// Every recipe is editable text. Its first change is the featured moment for
// comparison, while each cue keeps the original score's timing and groups.
export const stories: { name: string; detail: string; moments: Partial<Record<Scene, string>> }[] = [
  {
    name: 'Violet surge',
    detail: 'Gold fans on the drop, violet shadows and a spectrum finale.',
    moments: {
      drop: 'lead violet and gold, effect impact, opening fan, kick, gobo prism',
      intro: 'lead indigo, analogous, aurora, half speed',
      groove: 'lead violet and teal, pixels, bass',
      build: 'lead violet, split complementary, zipper, snare',
      suspense: 'all indigo, level 8%, hold still',
      breakdown: 'lead ice and violet, constellation, movement pendulum, half speed',
      finale: 'lead rainbow, tilt wave, gobo open, volume',
      outro: 'lead violet, monochromatic, half speed',
    },
  },
  {
    name: 'Northern lights',
    detail: 'Slow glacial veils open into mint and coral spirals.',
    moments: {
      drop: 'lead teal, split complementary, vortex, movement corkscrew, bass',
      intro: 'lead navy and teal, aurora, half speed',
      groove: 'lead teal, analogous, mirror, movement wave',
      build: 'lead emerald and ice, tracer, movement cross, snare',
      suspense: 'all navy, level 6%, hold still',
      breakdown: 'lead cyan, pastels, aurora, gobo petals, half speed',
      finale: 'lead teal, triadic, cascade, fly out, kick',
      outro: 'lead ice and navy, effect wash, hold still',
    },
  },
  {
    name: 'Ember to gold',
    detail: 'Warm tungsten, crimson chases and a broad amber release.',
    moments: {
      drop: 'lead crimson and gold, pulse, scissors, kick',
      intro: 'lead 2700K, effect solid, hold still',
      groove: 'lead crimson, analogous, marquee, bass',
      build: 'lead amber and crimson, tunnel, movement diamond, snare',
      suspense: 'all crimson, level 9%, hold still',
      breakdown: 'lead peach and amber, spark, gobo dots, half speed',
      finale: 'lead amber and gold and white, radial, opening fan, volume',
      outro: 'lead 2400K, hold still, half brightness',
    },
  },
];

export function storySteps(list: SetList, which: number) {
  const lines = Object.entries(stories[which].moments)
    .filter(([value]) => list.items.some((it) => matchingCues(it.show.cues, { value, quoted: false }).length))
    .map(([section, look]) => 'song all cue ' + section + ' layer ' + look);
  if (!lines.length) throw Error('No matching music sections. Score your tracks or edit by cue number.');
  return lines.join('\n');
}
