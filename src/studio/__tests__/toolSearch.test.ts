import { describe, expect, it } from 'vitest';
import { directLookup, exactTool, rankTools, type Command } from '../toolSearch';

const tools: Command[] = [
  ['create', 'Plus', 'Add lights', 'Select a profile', '', 'fixture'],
  ['tools', 'Search', 'Review gear', 'Profile for lights'],
  ['patch', 'Search', 'Lights', 'Check patch'],
  ['list', 'Search', 'Lights and groups', 'Select the rig'],
];

describe('Studio tool search', () => {
  it('keeps common operations distinct from mentions in other descriptions', () => {
    expect(exactTool('Undo')).toBe('undo');
    expect(exactTool('ADD light')).toBe('addFixture');
    expect(exactTool('save as')).toBe('showFiles');
    expect(exactTool('Export show')).toBe('save');
    expect(exactTool('undo history')).toBeUndefined();
    expect(exactTool('Workspace')).toBe('workspace');
    expect(exactTool('Second screen')).toBe('monitor');
  });
  it('keeps reading, merging and returning an MVR distinct', () => {
    expect(exactTool('Compare MVR')).toBe('compareMvr');
    for (const query of ['CAD revision', 'Resume CAD review', 'merge MVR'])
      expect(exactTool(query)).toBe('importMvr:cad');
    expect(exactTool('update MVR')).toBe('reviseMvr');
    expect(exactTool('venue.mvr')).toBeUndefined();
  });
  it('reserves explicit locators for the active production', () => {
    for (const query of ['cue 7', 'fixture #400', 'dmx 1.001', 'DMX 2 / 46', 'cue:.5', 'mvr id LX3'])
      expect(directLookup(query)).toBe(true);
    for (const query of ['U1.035', 'DMX U26.086', 'dmx: u1 / 035', 'Ｕ１．０３５', 'U1.', 'U1..2', 'U32769.513'])
      expect(directLookup(query)).toBe(true);
    for (const query of ['Cue timing', 'dmx output', 'MVR', 'fixture groups', 'Cue7', 'DMX universe routing', 'U2 tour'])
      expect(directLookup(query)).toBe(false);
  });
  it('puts names above descriptions, allows partial tokens and keeps stable ties', () => {
    expect(rankTools(tools, 'lights').map(([id]) => id)).toEqual(['patch', 'list', 'create', 'tools']);
    expect(rankTools(tools, 'lights prof').map(([id]) => id)).toEqual(['create', 'tools']);
    expect(rankTools(tools, 'fixture')[0][0]).toBe('create');
    expect(rankTools(tools, '/')).toEqual([]);
  });
});
