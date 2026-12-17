import { expect, it } from 'vitest';
import { exportVersions, rehearsal, type Rehearsal } from '../assistantVersions';
import { agentDraft } from '../agentDraft';
import { captureDirection } from '../artistAssistant';
import { planArtistOrder, type ArtistOrder } from '../artistScope';
import { readOffers, sharedScore, replayOffer } from '../linkReview';
import { nightfallShowcase } from '../nightfallShowcase';

const pos = { cue: 6, layer: 1, fixture: 4 };
const order: ArtistOrder = {
  cues: [23],
  fields: ['pattern', 'optic'],
  surface: 'matrix',
  replacePixels: false,
};
async function session(prior?: Rehearsal) {
  const show = nightfallShowcase();
  const example = agentDraft(
    show,
    { lines: ['cue 7 arc orchid', 'cue 7 design matrix pattern orbit backing jade pixels 61 optic fan'] },
    'capture',
  ).plan.show;
  const { samples } = captureDirection(show, example, [7], undefined, { surface: 'matrix', optics: true });
  const { source } = await sharedScore(show, undefined, {
    view: show,
    time: 31,
    position: pos,
    draft: prior,
  });
  const current = prior ? replayOffer(show, undefined, source, prior).show : show;
  const result = planArtistOrder(show, current, samples, order, prior?.text ?? '');
  const expected = rehearsal([prior?.text, ...result.lines].filter(Boolean).join('\n'), prior?.pos ?? pos);
  const check = (...drafts: Rehearsal[]) =>
    readOffers(
      show,
      undefined,
      source,
      exportVersions(
        source,
        drafts.map((draft, i) => ({
          draft,
          created: 100 + i,
          project: 'home',
          base: source.source,
          name: 'Review ' + i,
          colors: [],
          cue: 0,
          time: 0,
        })),
      ),
      prior,
      new AbortController().signal,
      { order, anchor: pos, samples },
    );
  return { check, expected };
}
it('independently reproduces restricted returns, rejecting extra scope, a shifted anchor or new future targets', async () => {
  const { check, expected } = await session();
  const [accepted] = await check(expected);
  expect(accepted.kind).toBe('source');
  expect(accepted.draft.text).toBe('cue 23 design artist matrix pattern orbit optic fan');
  const text = expected.text;
  for (const bad of [
    { ...expected, pos: { ...pos, fixture: -1 } },
    { ...expected, focus: { ids: [6, 22], first: 6 } },
    { ...expected, text: text + '\nmaster 55%' },
    { ...expected, text: text.replace('matrix', 'matrix replace') },
    { ...expected, text: text.replace('optic fan', 'optic texture') },
    { ...expected, text: text.replace('23', '12') },
    { ...expected, text: 'cue 23 arc artist orchid\n' + text },
  ])
    await expect(check(bad)).rejects.toThrow(/artist|selection|review|draft|protected/i);
  await expect(check(expected, expected)).rejects.toThrow(/exactly one artist/i);
}, 45000);
it('recreates a private prefix with stable IDs and refuses to replace it with an alternative', async () => {
  const before = rehearsal('set add truss Private bridge\ncue 8 arc lock', { cue: 1, layer: 0, fixture: -1 });
  const { check, expected } = await session(before);
  expect((await check(expected))[0].kind).toBe('extended');
  await expect(
    check({ ...expected, text: expected.text.replace('Private bridge', 'Other truss') }),
  ).rejects.toThrow(/draft|artist/i);
  await expect(check({ ...expected, text: expected.text.split('\n').at(-1)! })).rejects.toThrow(
    /draft|artist/i,
  );
}, 25000);
