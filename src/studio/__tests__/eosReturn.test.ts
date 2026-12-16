import { expect, it } from 'vitest';
import { eosInventory } from '../eosReturn';

const header = 'START_TARGETS\nTARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,FOLLOW,EXTRA\n';
const parent = '1,3,4.5,,House,F3,"A,B"\n';
const part = '1,3,4.5,1,Beam,,X\n';
const rest =
  'END_TARGETS\nSTART_CHANNELS\nCHANNEL,ADDRESS\n45,1/3\nEND_CHANNELS\n' +
  'START_LEVELS\nTARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,TARGET_PART_NUMBER,CHANNEL,PARAMETER_TYPE,LEVEL\n' +
  '1,3,4.5,1,45,1,45.0000\nEND_LEVELS\nSTART_OTHER\nOPAQUE\nKeep\nEND_OTHER\n';
const inspect = (s: string) => eosInventory(new TextEncoder().encode(s));

it('reports exact Eos list, cue, part, channel, parameter and field while retaining opaque values', () => {
  const source = header + parent + part + rest;
  const scan = inspect(source);
  const map = new Map(scan.rows);
  expect(map.size).toBe(source.trim().split('\n').length);
  expect(map.get('Cue 3/4.5')).toContainEqual(['FOLLOW', 'F3']);
  expect(map.get('Cue 3/4.5')).toContainEqual(['EXTRA', 'A,B']);
  expect(map.get('Cue 3/4.5 / Part 1')).toContainEqual(['LABEL', 'Beam']);
  expect(map.get('Patch / Channel 45')).toContainEqual(['ADDRESS', '1/3']);
  expect(map.get('Cue 3/4.5 / Part 1 / Channel 45 / Parameter 1')).toContainEqual(['LEVEL', '45.0000']);
  expect([...map.values()]).toContainEqual(['Keep']);
  expect(inspect(source.replace('Keep', 'Keep ')).rows).not.toEqual(scan.rows);
  expect(inspect(source.replace('Beam', '"Beam"').replaceAll('\n', '\r\n'))).toEqual(scan);
});

it('distinguishes reorder from data changes without treating repeated identities as equivalent', () => {
  const scan = inspect(header + parent + part + rest);
  const reordered = inspect(header + part + parent + rest);
  expect(new Map(reordered.rows)).toEqual(new Map(scan.rows));
  expect(reordered.guards).not.toEqual(scan.guards);
  const duplicate = inspect(header + parent + part + part.replace('Beam', 'Other') + rest);
  expect(new Map(duplicate.rows).get('Cue 3/4.5 / Part 1 / Record 2')).toContainEqual(['LABEL', 'Other']);
  expect(duplicate.notes.join(' ')).toContain('repeated');
});
