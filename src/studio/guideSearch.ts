import type { taskGuides } from './taskGuides';

type Guide = ReturnType<typeof taskGuides>[number];
const phrases: Record<string, string[]> = {
  song: [
    'light my song',
    'sync lights to music',
    'lights to music',
    'light to music',
    'music reactive',
    'sound reactive',
    'start with music',
  ],
  rig: [
    'build my rig',
    'set up lights',
    'add my lights',
    'set up a stage',
    'build a stage',
    'set up a strip',
  ],
  direct: [
    'ai lighting',
    'use ai',
    'ai show design',
    'protect my edits',
    'edit ai cues',
    'direct a show with ai',
  ],
  theatre: ['program cues', 'make cues', 'create a cue stack', 'run a play', 'theatre cues'],
  return: [
    'review cad',
    'review a drawing',
    'venue drawing',
    'changed truss',
    'review a returned mvr',
    'review a plot',
    'compare dmx channels',
    'review a repatch',
    'compare rig changes',
    'compare stages',
    'compare sightlines',
    'before and after',
    'check mount offsets',
  ],
  handoff: [
    'round trip',
    'roundtrip',
    'move between apps',
    'switch software',
    'transfer a project',
    'app compatibility',
    'other apps',
    'share a show',
    'open a project from another app',
    'check a returned project',
    'transfer my show',
    'move my show to another app',
  ],
  check: [
    'test my rig', 'test without hardware', 'virtual rehearsal', 'practice offline', 'rehearse a show',
    'check playback timing', 'why are my lights lagging', 'why are my lights skipping',
    'find skipped frames', 'check for dropped frames', 'test a show without lights',
  ],
};

// Phrase matching keeps file names, operator commands and short searches out
// of the guided route. Only match guides available for this show.
export function guideMatch(guides: Guide[], query: string) {
  const text = query
    .trim()
    .toLowerCase()
    .replace(/[?!]+$/, '')
    .replace(/[-\s]+/g, ' ')
    .replace(/^(?:(?:how (?:can|do|should) i|how to|i want to|help me|guide) )/, '');
  return guides.find((g) => g.name.toLowerCase() === text || phrases[g.id]?.includes(text));
}
