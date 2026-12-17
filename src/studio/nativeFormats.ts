// Shared by tool search and the native review. Keep parsers out of the startup bundle.
export const platforms = {
  maxpat: {
    title: 'Cycling ’74 Max',
    accepts: ['maxpat'],
    how: 'Edit a saved number or reposition boxes and cord bends. Open only trusted patches in Max. Keep dependencies beside the copy and check the result after saving.',
  },
  wire: {
    title: 'Resolume Wire',
    accepts: ['wire'],
    how: 'Reposition the graph or edit a disconnected numeric input. Save a new patch and review it in Wire. Keep all referenced resources with your copy.',
  },
  avc: {
    title: 'Resolume Arena / Avenue',
    accepts: ['avc'],
    how: 'Edit column labels or prepare a deck from Studio cues. Keep a copy beside the original media. Save As in Resolume, reopen and compare the saved AVC.',
  },
  show: {
    title: 'grandMA3',
    accepts: ['xml', 'mvr', 'zip'],
    how: 'Pair one pool object, a linked sequence and timecode XML pair, or an MVR patch. Import reviewed copies into a spare offline show. Save As, reload, then export the same objects again.',
  },
  vwx: {
    title: 'Vectorworks Spotlight',
    accepts: ['mvr'],
    how: 'Export MVR with linked GDTFs. Use the CAD review to resolve fixture changes. Import the revised MVR in a copy of your drawing, save, reopen and export again.',
  },
  esf: {
    title: 'ETC Eos',
    accepts: ['csv'],
    how: 'Export a CSV with targets, channels or recorded levels. Merge only the reviewed sections into an offline copy. Save, reload and export the same sections.',
  },
  esf3d: {
    title: 'ETC Eos + Augment3d',
    accepts: ['csv', 'esf3d'],
    how: 'Use the embedded scene for mount positions or pair a CSV for Eos data. Save a separate offline copy in Eos, reopen and return the show or the same CSV sections.',
  },
  toe: {
    title: 'TouchDesigner',
    accepts: ['tsv', 'table'],
    how: 'Use a cue Table DAT or start from Studio cues. In a copy of your network, follow the bridge instructions to create a disconnected DAT. Save, reopen and export the table.',
  },
  als: {
    title: 'Ableton Live',
    accepts: ['als'],
    how: 'Update arrangement locators in a copy. Keep media and devices with the Live project. Reopen and save a separate Live Set for comparison.',
  },
  qxw: {
    title: 'QLC+',
    accepts: ['qxw'],
    how: 'Review fixture addresses and save a workspace copy. Check the patch in QLC+ with outputs disconnected. Save under a new name and compare the workspace.',
  },
  xsq: {
    title: 'xLights',
    accepts: ['xsq'],
    how: 'Add a timing track on the sequence frame grid. Save the sequence in xLights, reopen it with its show folder and compare the saved XSQ.',
  },
  rpp: {
    title: 'REAPER',
    accepts: ['rpp'],
    how: 'Review point markers against Studio cues. Open the copy in REAPER, save as a separate project, then reopen and return the saved RPP. Keep its media paths intact.',
  },
};
export type ProjectKind = keyof typeof platforms;
export const nativeTypes = Object.keys(platforms)
  .map((k) => '.' + k)
  .join(',');

/** Only pass a known extension to a command. Never store the user's filename or path as a tool. */
export function projectKindFor(query: string): ProjectKind | undefined {
  const key = query.trim().toLowerCase().split('.').at(-1)!;
  return Object.hasOwn(platforms, key) ? key as ProjectKind : undefined;
}

export function handoffGuide(kind: ProjectKind) {
  const platform = platforms[kind];
  const direct = platform.accepts.includes(kind);
  const companions = platform.accepts.filter(ext => ext !== kind);
  const original = kind.toUpperCase();
  const exports = companions.map(ext => ext.toUpperCase()).join(' or ');
  const files = !exports ? original + ' project'
    : direct ? original + ' project · Optional ' + exports
    : kind === 'toe' ? 'TOE project · Studio cues or ' + exports
    : original + ' original + ' + exports + ' export';
  const scope: Record<ProjectKind, string> = {
    show: 'Compare exported objects or a rig. Keep the show backup in grandMA3.',
    vwx: 'Review the plot in MVR. Save the drawing in Spotlight.',
    esf: 'Check supported CSV fields. Save the show in Eos.',
    esf3d: 'Review supported scene positions or paired Eos data.',
    toe: 'Prepare a cue table or a parameter edit for the local TouchDesigner helper.',
    maxpat: 'Review patch layout and editable numbers in a copy.',
    wire: 'Review graph layout and supported numeric inputs in a copy.',
    avc: 'Review columns and cue links. Keep the original media paths.',
    als: 'Write arrangement locators. Check the tempo and look for changes to tracks and devices.',
    qxw: 'Write addresses. Check fixture identities, functions and control settings.',
    xsq: 'Add a cue track. Check timing marks, model effects and sequence settings.',
    rpp: 'Review point markers. Keep audio files alongside the project.',
  };
  return {
    ...platform, files, scope: scope[kind],
    picker: [...new Set([kind, ...companions, 'zip'])].map(ext => '.' + ext).join(','),
  };
}
