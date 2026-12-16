import type { Show } from './model';
import { markable } from './marks';

type TaskGuide = { id: string; name: string; note: string; steps: [string, string][] };

/** Each route uses the normal tool actions, approval screens and undo history. */
export function taskGuides(show: Pick<Show, 'fixtures' | 'cues'>): TaskGuide[] {
  const strip = show.fixtures.length === 1 && show.fixtures[0].kind === 'strip';
  const hasMotion = show.fixtures.some(markable);
  const pixels = !hasMotion && show.fixtures.some((f) => f.kind === 'strip' || f.kind === 'matrix');
  const savedMarks = show.cues.some((c) => c.marks && Object.keys(c.marks).length);
  const music: TaskGuide = {
    id: 'song',
    name: 'Light a song',
    note: strip
      ? 'Start with your ' +
        show.fixtures[0].ledCount +
        ' pixels. Preview one musical change before refining the rest.'
      : 'Start with a recording or the current music. Keep a copy of the show before generating new cues.',
    steps: [
      ['source', 'Choose a recording, a shared tab or a microphone. Skip this step to use the demo.'],
      ['conduct', 'Generate a draft. Listen through a build and a drop, then keep the cues you like.'],
      ['arc', 'Compare the quiet and loud sections. Change their energy and lock a favorite cue.'],
      ['refine', 'Try “Teal and amber, half speed”. Compare the looks and accept individual changes.'],
      [
        pixels ? 'media' : 'motion',
        pixels
          ? 'Map an image or video across the pixels.'
          : 'Loop a phrase and adjust its movement on the beat.',
      ],
      ['showFiles', 'Save the show and keep the original music file alongside it.'],
    ],
  };
  const rig: TaskGuide = {
    id: 'rig',
    name: 'Build a rig',
    note: 'For a ready-made strip, house, theatre or festival stage, choose New show above. These tools edit the current production.',
    steps: [
      ['venue', 'Set the room dimensions before placing lights.'],
      ['buildSet', 'Place scenery or import geometry from a 3D drawing.'],
      ['profiles', 'Check the fixture mode or bring in a GDTF or OFL profile.'],
      ['addFixture', 'Choose the type and count. Use Plot in Design to move individual lights.'],
      ['patchStudio', 'Check channel footprints, addresses and overlaps.'],
      ['preflight', 'Review the patch and cue warnings before rehearsal.'],
    ],
  };
  const theatre: TaskGuide = {
    id: 'theatre',
    name: 'Program a cue stack',
    note: 'Use manual GO for a human cue call. Rehearse timed transitions before running the stack.',
    steps: [
      ['programmer', 'Select the fixtures, set levels and record a look.'],
      ['tracking', 'Check which earlier cue supplied each value and where a change carries forward.'],
      ['timing', 'Set fade times and delay individual groups.'],
      hasMotion || savedMarks
        ? ['marks', 'Review which heads can move into place while dark.']
        : ['balance', 'Adjust brightness and color by zone, then compare the next cue.'],
      ['stackEdit', 'Set triggers, then rehearse the running order.'],
      ['monitor', 'Open a read-only second screen for the next cue and its notes.'],
    ],
  };
  const drawing: TaskGuide = {
    id: 'return',
    name: 'Review a venue drawing',
    note: 'Keep the Studio show, the original MVR and the returned MVR together. Start at CAD revision if you already compared them.',
    steps: [
      ['compareMvr', 'Check IDs, addresses and profiles. Continue to CAD revision with the same file.'],
      ['importMvr:cad', 'Match fixtures. Choose Preview in 3D and use Split view to compare the same cue from one camera. Check mount offsets and DMX channels. Save unfinished reviews.'],
      ['programSources:cue', 'Trace the revised cue and check protected decisions.'],
      ['preflight', 'Review the patch after applying. Added fixtures start muted.'],
      ['exchange', 'Save a fresh MVR under Rig & patch. Keep the original archive for its source assets.'],
    ],
  };
  const rehearsal: TaskGuide = {
    id: 'check',
    name: 'Rehearse offline',
    note: 'Leave physical outputs disconnected. A virtual rehearsal cannot qualify the installed equipment.',
    steps: [
      ['preflight', 'Check the show for cue and patch issues.'],
      ['equipment:review', 'Choose a cue with limits. Trace its fixtures or open the layer in Design.'],
      ['rigLab', 'Run Current show. In Timing, select a cue and inspect the stage and fixture channels.'],
      ['workerDesk', 'Choose 40 Hz in Preview only. Press GO, then pause and use Timing history to locate a skipped beat.'],
      ['packages', 'Prepare a recovery copy and a handoff for the crew.'],
    ],
  };
  const direct: TaskGuide = {
    id: 'direct',
    name: 'Direct with AI',
    note: 'Start with the current show. Protect your decisions, try a change and review it before applying.',
    steps: [
      ['programSources:cue', 'Check who made each edit and protect the programming you want to keep.'],
      ['equipment:review', 'Check the current layers first. Open Production score to draft changes and compare them in Rig fit.'],
      ['assist', 'Describe a change to the rig or the look. Review the proposed changes before accepting.'],
      ['refine', 'Revise one musical passage and compare it with the current cues.'],
      ['timing', 'Adjust the transition by hand and rehearse it.'],
      ['showFiles', 'Save a separate version so you can return to the original.'],
    ],
  };
  const handoff: TaskGuide = {
    id: 'handoff',
    name: 'Work with another app',
    note: 'Keep the original and its export together. To compare playback, run Touring rig lab on Current show and save JSON before importing changes.',
    steps: [
      ['exchange', 'Search for an app or file extension. Check the supported direction and what transfers.'],
      ['showFiles', 'Save the current Studio show separately before bringing in changes.'],
      ['exchange:native', 'Pair the original with an exchange file. Reopen a copy in the other app and compare its return.'],
      ['compareMvr', 'For a returned MVR, compare fixture identities and modes before merging. Skip this for other formats.'],
      ['preflight', 'Check the result in Studio and investigate missing channels or cues.'],
      ['rigLab', 'Run Current show again. Use Compare a previous run to load the saved JSON. Check changed cues and held channels.'],
    ],
  };
  if (!show.fixtures.length) {
    // A new plot has no playback, movement or return to compare yet.
    // Keep the complete catalogue accessible through All tools.
    return [
      {
        ...rig,
        note: 'Add a fixture to unlock song, cue, drawing and rehearsal guides. For a ready-made rig, choose New show.',
      },
    ];
  }
  if (show.cues.some((c) => c.trigger || c.callNumber !== undefined))
    return [theatre, music, rig, direct, drawing, handoff, rehearsal];
  return [music, rig, direct, theatre, drawing, handoff, rehearsal];
}
