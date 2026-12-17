// Only explicit workspace exits belong here. Applying a reviewed Song arc,
// Assistant or Refine edit already commits the draft as one reversible change.
const destinations: Record<string, string> = {
  design: 'Design', patch: 'Patch', cues: 'Cues', live: 'Live',
  stackEdit: 'Cue stack', wallTrack: 'Video wall',
  exchange: 'File exchange', showFiles: 'Show files', setlist: 'Set list',
  programmer: 'Cue programmer', programSources: 'Programming sources', tracking: 'Tracking', signals: 'Signals',
  profiles: 'Fixture profiles', addFixture: 'Add lights', independent: 'Independent player',
};
const replacements: Record<string, string> = {
  new: 'New show', open: 'Open file', legacy: 'Classic stage',
  switchHome: 'Switch show', concert: 'Demo show', example: 'Practice show',
  importCsv: 'Import patch', importMvr: 'Import MVR', undo: 'Undo', redo: 'Redo',
};
export type DirectorHandoff = {
  kind: 'continue' | 'replace' | 'input' | 'export';
  destination: string;
};
export function directorHandoff(action: string): DirectorHandoff | undefined {
  const [key, value] = action.split(':');
  if (key === 'save') return { kind: 'export', destination: 'Export show' };
  if (Object.hasOwn(destinations, key)) return { kind: 'continue', destination: destinations[key] };
  if (Object.hasOwn(replacements, key)) return { kind: 'replace', destination: replacements[key] };
  if ((key.endsWith('Demo') && (key !== 'stackDemo' || value)) || key.endsWith('Example'))
    return { kind: 'replace', destination: 'Practice show' };
  if (key === 'loadAudio' || (key === 'source' && value) || key === 'bridgeAudio')
    return { kind: 'input', destination: 'Change music' };
}
