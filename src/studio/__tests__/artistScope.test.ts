import { describe, it, expect } from 'vitest';
import { agentDraft } from '../agentDraft';
import { neutralArc } from '../arcLook';
import { captureDirection } from '../artistAssistant';
import type { ArtistField, ArtistSample } from '../artistBook';
import {
  artistOrderFields,
  artistOrderLabel,
  checkArtistReturn,
  planArtistOrder,
  readArtistOrder,
  type ArtistOrder,
} from '../artistScope';
import { nightfallShowcase } from '../nightfallShowcase';
import { pixelOn } from '../pixelLook';
import { createShow } from '../presets';
import { setKept } from '../programFields';

const one: ArtistOrder = { cues: [1], fields: ['palette'], replacePixels: false };
const all = Object.keys(artistOrderFields) as ArtistField[];

describe('operator selection for reusable artist edits', () => {
  it('enumerates nine controls and validates the selection against the current timeline', () => {
    const show = createShow();
    expect(all).toHaveLength(9);
    const order: ArtistOrder = {
      cues: [3, 1, 2, 5],
      fields: ['optic', 'pattern', 'shape'],
      surface: 'strip',
      replacePixels: true,
    };
    const selected = readArtistOrder(order, show);
    order.cues.length = 0;
    order.fields.length = 0;
    expect(selected).toEqual({
      cues: [1, 2, 3, 5],
      fields: ['shape', 'pattern', 'optic'],
      surface: 'strip',
      replacePixels: true,
    });
    expect(artistOrderLabel(selected)).toBe(
      'Cues 1–3, 5 · Envelope, Pattern, Optics · Strip · Allow pixel replacement',
    );
    expect(artistOrderLabel(readArtistOrder(one, show))).toBe('Cue 1 · Palette');
    const large = { ...show, cues: Array(49).fill(show.cues[0]) };
    const cues = Array.from({ length: 49 }, (_, i) => i + 1);
    expect(() => readArtistOrder({ ...one, cues }, large)).toThrow(/cue/i);
    expect(readArtistOrder({ ...one, cues: cues.slice(0, 48) }, large).cues).toHaveLength(48);
  });

  it('never infers permission, cue, field or surface from malformed input', () => {
    const show = createShow(),
      matrix = { ...one, fields: ['backing'], surface: 'matrix' };
    for (const invalid of [
      undefined,
      null,
      2,
      [],
      {},
      'cue 1',
      Object.create(one),
      { ...one, replacePixels: undefined },
      { ...one, replacePixels: 'false' },
      { ...one, replacePixels: true },
      { ...one, surface: undefined },
      { ...one, surface: 'matrix' },
      { ...one, extra: 1 },
      { ...matrix, surface: undefined },
      { ...matrix, surface: 'strip-rim' },
      { ...matrix, surface: 'toString' },
      { ...matrix, fields: ['pattern', 'pixelLevel', 'optic', 'macro'] },
      { ...one, fields: [Symbol('level')] },
      { ...one, fields: [] },
      { ...one, fields: ['width', 'width'] },
      { ...one, fields: ['constructor'] },
      { ...one, fields: ['__proto__'] },
      { ...one, fields: ['motion', 'palette', 3] },
      { ...one, cues: [0] },
      { ...one, cues: [1.01] },
      { ...one, cues: [NaN] },
      { ...one, cues: [Infinity] },
      { ...one, cues: [] },
      { ...one, cues: [1, 1] },
      { ...one, cues: [show.cues.length + 1] },
      { ...one, cues: ['2'] },
      { ...one, cues: new Array(1) },
      { ...one, cues: Object.assign([1], { foo: 1 }) },
      { ...one, [Symbol()]: true },
      Object.defineProperty({ ...one }, 'other', { value: 1 }),
    ])
      expect(() => readArtistOrder(invalid, show)).toThrow();
    let accessed = false;
    const getter = {
      get() {
        accessed = true;
        return true;
      },
      enumerable: true,
    };
    expect(() => readArtistOrder(Object.defineProperty({ ...one }, 'replacePixels', getter), show)).toThrow();
    expect(() => readArtistOrder({ ...one, cues: Object.defineProperty([1], 0, getter) }, show)).toThrow();
    expect(accessed).toBe(false);
  });

  it('preserves original example numbers and prevents a narrowed profile from manufacturing consensus', () => {
    const show = createShow();
    const after = agentDraft(show, { lines: ['cue 1 arc jade'] }, 'seed').plan.show;
    const [sample] = captureDirection(show, after, [1]).samples;
    const samples: ArtistSample[] = [
      { ...sample, edits: { motion: -10 } },
      { ...sample, edits: { palette: 'jade', motion: -5 } },
      { ...sample, edits: { palette: 'jade', level: -3 } },
    ];
    const first = planArtistOrder(show, show, samples, one, '');
    expect(first.changes).toMatchObject([{ field: 'palette', after: 'jade', examples: [2] }]);
    expect(first.unsupported.sort()).toEqual(['level', 'motion']);
    samples.push({ ...sample, edits: { palette: 'rose' } });
    const result = planArtistOrder(show, show, samples, one, '');
    expect(result.changes).toEqual([]);
    expect(result.skipped[0].reason).toMatch(/disagree/);
    expect(() => checkArtistReturn(show, show, samples, one, '', undefined, '', show)).toThrow(
      /no eligible/i,
    );
    expect(() => planArtistOrder(show, show, [sample, sample], one, '')).toThrow(/duplicate/);
  });

  it('honors the requested surface independently, and never rewrites a held or protected control', () => {
    const show = createShow('strip120');
    const human = agentDraft(
      show,
      { lines: ['cue 1 design strip pattern orbit backing jade pixels 61'] },
      'seed',
    );
    const [sample] = captureDirection(show, human.plan.show, [1], undefined, { surface: 'strip' }).samples;
    const samples: ArtistSample[] = [{ ...sample, surface: 'matrix', edits: { pattern: 'ripple' } }, sample];
    const order: ArtistOrder = { cues: [1], fields: ['pattern'], surface: 'strip', replacePixels: false };
    const initial = planArtistOrder(show, show, samples, order, '');
    expect(initial.changes).toMatchObject([{ field: 'pattern', after: 'orbit', examples: [2] }]);
    expect(initial.unsupported).not.toContain('pattern');
    const empty = planArtistOrder(show, show, [samples[0]], order, '');
    expect(empty.unsupported).toContain('pattern');
    expect(empty.changes).toEqual([]);
    expect(empty.skipped).toMatchObject([{ cue: 1 }]);
    expect(() => empty.verify(show)).toThrow(/examples/);
    const parent = agentDraft(
      show,
      { lines: ['cue 1 pixels strip blades ember level 45 speed -50 detail 4 response 40'] },
      'seed',
    );
    const {
      plan: { show: current },
      draft: { text: prior },
    } = parent;
    expect(planArtistOrder(show, current, samples, order, prior).lines).toEqual([]);
    const allowed = { ...order, replacePixels: true };
    const result = planArtistOrder(show, current, samples, allowed, prior);
    expect(result.lines).toEqual(['cue 1 design artist strip replace pattern orbit']);
    const next = agentDraft(show, { lines: result.lines }, 'seed', parent);
    expect(pixelOn(next.plan.show.cues[0], 'strip')).toEqual({
      ...pixelOn(current.cues[0], 'strip'),
      pattern: 'orbit',
    });
    result.verify(next.plan.show);
    setKept(current.cues[0], 'pixels', true);
    expect(planArtistOrder(show, current, samples, allowed, prior).lines).toEqual([]);
    expect(sample.edits).toEqual({ pattern: 'orbit', backing: 'jade', pixelLevel: -14 });
  });

  it('applies only selected fields of a nine-control example, keeps locked cues and proves the complete returned show', () => {
    const base = nightfallShowcase();
    const edit = agentDraft(
      base,
      {
        lines: [
          'cue 7 arc echo orchid level 85 motion 80 width 70',
          'cue 7 design matrix pattern orbit backing jade pixels 61 optic fan',
        ],
      },
      'seed',
    );
    const { samples } = captureDirection(base, edit.plan.show, [7], undefined, {
      surface: 'matrix',
      optics: true,
    });
    expect(Object.keys(samples[0].edits)).toHaveLength(9);
    const order: ArtistOrder = {
      cues: [12, 23, 28],
      fields: ['optic', 'pattern', 'motion'],
      surface: 'matrix',
      replacePixels: false,
    };
    const parent = agentDraft(base, { lines: ['cue 28 arc lock', 'cue 12 arc level 87'] }, 'seed');
    const current = parent.plan.show,
      prior = parent.draft.text;
    const result = planArtistOrder(base, current, samples, order, prior);
    expect(result.changes.map((c) => c.field)).toEqual([
      'motion',
      'pattern',
      'optic',
      'motion',
      'pattern',
      'optic',
    ]);
    expect(result.skipped).toMatchObject([{ cue: 28, reason: expect.stringMatching(/lock/) }]);
    expect(result.optics).toMatchObject([
      { cue: 12, applied: 144, kept: 24, restore: 13 },
      { cue: 23, applied: 168, restore: 24 },
    ]);
    const next = agentDraft(base, { lines: result.lines }, 'seed', parent);
    const text = next.draft.text,
      proposed = next.plan.show;
    expect(proposed.cues[11].arc?.level).toBe(87);
    expect(proposed.cues[22].arc?.palette).toBe(current.cues[22].arc?.palette);
    expect(pixelOn(proposed.cues[22], 'matrix')).toMatchObject({
      pattern: 'orbit',
      level: 75,
      palette: 'source',
    });
    expect(proposed.cues[27]).toEqual(current.cues[27]);
    const check = (value: string) =>
      checkArtistReturn(base, current, samples, order, prior, undefined, value, proposed);
    check(text);
    for (const invalid of [
      result.lines.join('\n'),
      text + '\ncue 1 arc gold',
      text.replace('matrix', 'matrix replace'),
      text.replace('pattern orbit', 'pattern ripple'),
      text.replace('cue 23', 'cue 24'),
    ])
      expect(() => check(invalid)).toThrow(/steps/i);
    proposed.cues[23].tracking = base.cues[23].tracking;
    expect(() => check(text)).toThrow(/replay differs/);
  }, 30000);

  it('isolates every one of the nine controls, including optical restoration outside the selected cue', () => {
    const base = nightfallShowcase();
    const edit = agentDraft(
      base,
      {
        lines: [
          'cue 7 arc echo orchid level 85 motion 80 width 70',
          'cue 7 design matrix pattern orbit backing jade pixels 61 optic fan',
        ],
      },
      'seed',
    );
    const { samples } = captureDirection(base, edit.plan.show, [7], undefined, {
      surface: 'matrix',
      optics: true,
    });
    for (const field of all) {
      const pixels = field === 'pattern' || field === 'backing' || field === 'pixelLevel';
      const order: ArtistOrder = {
        cues: [23],
        fields: [field],
        replacePixels: false,
        ...(pixels && { surface: 'matrix' as const }),
      };
      const result = planArtistOrder(base, base, samples, order, '');
      expect(result.changes).toMatchObject([{ field, cue: 23, examples: [1] }]);
      const proposal = agentDraft(base, { lines: result.lines }, 'seed').plan.show;
      result.verify(proposal);
      expect(result.unsupported.filter((key) => key !== field)).toHaveLength(8);
      expect(
        proposal.cues.flatMap((c, i) => (JSON.stringify(c) === JSON.stringify(base.cues[i]) ? [] : [i + 1])),
      ).toEqual(field === 'optic' ? [23, 24] : [23]);
      if (field === 'optic') expect(result.optics).toMatchObject([{ cue: 23, restore: 24, applied: 168 }]);
    }
  }, 30000);

  it('requires exact prefix-free text on an unedited show and leaves the operator palette alone', () => {
    const show = createShow();
    const after = agentDraft(show, { lines: ['cue 1 arc jade echo level 80'] }, 'seed').plan.show;
    const { samples } = captureDirection(show, after, [1]);
    setKept(show.cues[0], 'arc.palette', true);
    show.cues[0].arc = { ...neutralArc(), palette: 'ember' };
    const order: ArtistOrder = { ...one, fields: ['palette', 'shape'] };
    const result = planArtistOrder(show, show, samples, order, '');
    expect(result.lines).toEqual(['cue 1 arc artist echo']);
    const next = agentDraft(show, { lines: result.lines }, 'seed');
    checkArtistReturn(show, show, samples, order, '', undefined, next.draft.text, next.plan.show);
    expect(next.plan.show.cues[0].arc?.palette).toBe('ember');
    next.plan.show.fixtures[0].enabled = false;
    expect(() =>
      checkArtistReturn(show, show, samples, order, '', undefined, next.draft.text, next.plan.show),
    ).toThrow(/differs/);
  });
});
