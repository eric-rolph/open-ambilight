import { describe, expect, it } from 'vitest';
import { parseBeamReply, readBeamProposal } from '../beamDirection';

const current = { x: 5.4, depth: 2.2, diameter: 0 };
const original = { ...current, diameter: 3.175 };
const deck = { width: 34, depth: 20, canSize: true, current, original };
describe('Scoped deck target suggestions', () => {
  it('keeps user dimensions in metres and removes provider metadata', () => {
    expect(parseBeamReply(JSON.stringify(original), deck)).toEqual(original);
    expect(readBeamProposal({ ...current, model: 'local' }, deck, true)).toEqual(current);
    expect(readBeamProposal({ x: 34, depth: 0, diameter: 0 }, { ...deck, canSize: false })).toEqual({
      x: 34,
      depth: 0,
      diameter: 0,
    });
    expect(() => readBeamProposal(original, { ...deck, canSize: false })).toThrow();
    expect(() => readBeamProposal(original, deck, true)).toThrow();
    expect(() => readBeamProposal({ ...current, model: 'local' }, deck)).toThrow();
  });
  it.each([
    '{"depth":0,"diameter":0,"x":0,"x":2}',
    '{"depth":2,"diameter":0,"x":1e999}',
    '{"x":1,"depth":2,"diameter":0,"apply":true}',
    '{"x":1,"depth":false,"diameter":0}',
    '{"x":1,"depth":2,"diameter":null}',
    '{"x":1,"depth":2,"diameter":-0.01}',
    '{"x":34.1,"depth":2,"diameter":0}',
    '{"x":10,"depth":-1,"diameter":0}',
    '[1,2,0]',
  ])('rejects malformed, ambiguous and out-of-bounds drafts %s', (raw) => {
    expect(() => parseBeamReply(raw, deck)).toThrow();
  });
});
