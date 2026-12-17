import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { agentDraft, evidence } from '../agentDraft';
import { followsArcColor, keepLayerColor, visibleColors } from '../arcColor';
import { arcColors, artistReason, neutralArc } from '../arcLook';
import { loadArc, writeArc } from '../arcPlan';
import { captureDirection, personalizeDirection } from '../artistAssistant';
import { ShowEngine } from '../engine';
import { serializeNative } from '../fixtureStorage';
import { linkLayer, makeEntry, syncLibrary } from '../library';
import { type Show, validateShow } from '../model';
import { createShow, makeLayer } from '../presets';
import { compileProduction, directProduction } from '../productionScore';
import { fieldKept, fieldSource, recordEdits, setKept } from '../programFields';

function strip() {
  const show = createShow('strip120');
  show.master = 1;
  const layer = makeLayer({
    effect: 'solid', signal: 'off', level: 1,
    colors: ['#123456', '#654321', '#aabbcc'],
  });
  const cue = show.cues[0];
  cue.layers = [layer, makeLayer({ enabled: false })];
  return { show, cue, layer };
}

function frame(show: Show) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const out = engine.render({
    cue: show.cues[0], show, time: 0, mix: 1, blackout: false, audio: EMPTY_AUDIO_ANALYSIS,
  });
  return [...out.rgb.get(show.fixtures[0].id)!];
}

function personalize(show: Show) {
  const source = strip().show;
  const jade = agentDraft(source, { lines: ['cue 1 arc jade'] }, 'seed').plan.show;
  const { samples } = captureDirection(source, jade, [1]);
  const result = personalizeDirection(show, samples, [1]);
  expect(result.lines).toEqual(['cue 1 arc artist jade']);
  const next = agentDraft(show, { lines: result.lines }, 'seed').plan.show;
  result.verify(next);
  return next;
}

describe('Artist direction and protected layer colors', () => {
  it('keeps a human swatch visible across the 120-pixel frame, preview and replay', () => {
    const { show, layer } = strip();
    const original = structuredClone(show);
    original.cues[0].layers[0].colors[0] = '#ffffff';
    recordEdits(original, show, 'operator');
    const before = serializeNative(show);
    const next = personalize(show);
    expect(serializeNative(show)).toBe(before);
    const cue = next.cues[0], [lead, other] = cue.layers;
    expect(cue.arc?.palette).toBe('jade');
    expect(lead.keepColor).toBe(true);
    expect(fieldSource(lead, 'keepColor')).toBe('assistant');
    expect(fieldKept(lead, 'colors')).toBe(true);
    expect(visibleColors(cue, lead)).toEqual(layer.colors);
    expect(followsArcColor(cue, other)).toBe(true);
    expect(visibleColors(cue, other)[0]).toBe(arcColors('jade')![1]);
    expect(frame(next)).toEqual(Array(120).fill([18, 52, 86]).flat());
    expect(next.cues.slice(1)).toEqual(show.cues.slice(1));
    const restored = validateShow(JSON.parse(serializeNative(next)));
    expect(frame(restored)).toEqual(frame(show));
    expect(serializeNative(restored)).toBe(serializeNative(next));
    const reloaded = loadArc(show, writeArc(next), [0]);
    expect(writeArc(reloaded)).toBe(writeArc(next));
    expect(frame(reloaded)).toEqual(frame(show));
  });

  it('respects explicit Follow, release, dark rests, masks and intentional Keep', () => {
    const { show, cue, layer } = strip();
    setKept(layer, 'colors', true);
    const other = () => makeLayer({ program: { fields: { colors: 'operator' } } });
    cue.layers = [layer, other(), other(), other(), other(), other(), other(), other()];
    const [, follow, released, dark, mask, kept, explicit, allowed] = cue.layers;
    keepLayerColor(cue, follow, true);
    const before = structuredClone(show);
    keepLayerColor(cue, follow, false);
    recordEdits(before, show, 'operator');
    setKept(released, 'colors', false);
    dark.colors = ['#000000', '#000000', '#000000'];
    mask.blend = 'multiply';
    kept.keepColor = true;
    explicit.keepColor = false;
    setKept(allowed, 'keepColor', false);
    const next = personalize(show).cues[0];
    expect(next.layers[0].keepColor).toBe(true);
    expect(next.layers.slice(1)).toEqual(cue.layers.slice(1));
    expect(next.layers.map(l => followsArcColor(next, l))).toEqual([
      false, true, true, false, false, false, true, true,
    ]);
  });

  it('retains a protected color reference without detaching it or pinning unowned links', () => {
    const { show, cue, layer } = strip();
    const entry = makeEntry(show, 'color', 'Shared color', layer);
    show.library = [entry];
    for (const l of cue.layers) linkLayer(l, entry);
    setKept(layer, 'links', true);
    const next = personalize(show);
    const [lead, other] = next.cues[0].layers;
    expect(lead).toMatchObject({ keepColor: true, links: { color: entry.id } });
    expect(followsArcColor(next.cues[0], other)).toBe(true);
    next.library![0].values.colors = ['#3300ff', '#00ff33', '#223344'];
    syncLibrary(next);
    expect(visibleColors(next.cues[0], lead)).toEqual(next.library![0].values.colors);
    expect(lead.links?.color).toBe(entry.id);
  });

  it('reviews the Keep decision on a parent draft and rejects a replay that removes it', () => {
    const { show, layer } = strip();
    setKept(layer, 'colors', true);
    const parent = agentDraft(show, { lines: ['cue 1 layer 1 level 42%'] }, 'seed');
    const current = parent.plan.show;
    const jade = agentDraft(show, { lines: ['cue 1 arc jade'] }, 'seed', parent).plan.show;
    const { samples } = captureDirection(current, jade, [1]);
    const out = personalizeDirection(current, samples, [1], parent.draft.text, undefined, show);
    const { plan } = agentDraft(show, { lines: out.lines }, 'seed', parent);
    out.verify(plan.show);
    expect(plan.changes.flatMap((row) => row.fields)).toContainEqual({
      label: expect.stringContaining('Color source'), before: 'Follow arc', after: 'Keep layer color',
    });
    const lead = plan.show.cues[0].layers[0];
    expect(lead.level).toBeCloseTo(0.42);
    expect(lead.keepColor).toBe(true);
    expect(layer.keepColor).toBeUndefined();
    delete lead.keepColor;
    expect(() => out.verify(plan.show)).toThrow(/differs/);
  });

  it('preserves existing active palettes and ordinary manual arc edits', () => {
    const { show, cue, layer } = strip();
    setKept(layer, 'colors', true);
    const manual = agentDraft(show, { lines: ['cue 1 arc gold'] }, 'seed').plan.show;
    expect(followsArcColor(manual.cues[0], manual.cues[0].layers[0])).toBe(true);
    cue.arc = { ...neutralArc(), palette: 'rose', reason: artistReason };
    const old = validateShow(JSON.parse(serializeNative(show)));
    expect(visibleColors(old.cues[0], old.cues[0].layers[0])).toEqual(arcColors('rose'));
    delete cue.arc.reason;
    const next = personalize(show).cues[0];
    expect(next.layers).toEqual(cue.layers);
    expect(visibleColors(next, next.layers[0])).toEqual(arcColors('jade'));
    const level = agentDraft(show, { lines: ['cue 1 arc artist level 88'] }, 'seed').plan.show;
    expect(level.cues[0].layers).toEqual(cue.layers);
  });

  it('applies the same color guard in production scoring, including a disabled lighting pass', () => {
    const { show, layer } = strip();
    setKept(layer, 'colors', true);
    const rows = directProduction(show, evidence(show), show);
    rows[0].origin = 'Learned';
    rows[0].light.palette = 'jade';
    const policy = {
      lighting: true, effects: false, projection: false, match: false, pixels: false, replacePixels: false,
    };
    const next = compileProduction(show, rows, policy).show;
    expect(layer.keepColor).toBeUndefined();
    expect(next.cues[0].layers[0].keepColor).toBe(true);
    expect(fieldSource(next.cues[0].layers[0], 'keepColor')).toBe('director');
    expect(frame(next)).toEqual(frame(show));
    expect(compileProduction(show, rows, { ...policy, lighting: false }).show).toEqual(show);
  });
});
