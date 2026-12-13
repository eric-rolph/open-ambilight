import { describe, expect, it } from 'vitest';
import { followsArcColor, keepLayerColor, visibleColors } from '../arcColor';
import { neutralArc } from '../arcLook';
import { makeExecutor } from '../executorDesign';
import { allUses, applyPalette, detachEdits, linkLayer, makeEntry, syncLibrary } from '../library';
import { libraryCommand, paletteSuggestion } from '../libraryCommands';
import { validateShow } from '../model';
import { collect } from '../paletteDesk';
import { createShow } from '../presets';
import { inks, parseRevision, reviseCues } from '../revision';

function concert() {
  const s = createShow('arena');
  const [cue, second, source] = s.cues;
  cue.arc = { ...neutralArc(), palette: 'orchid', locked: true };
  second.arc = { ...neutralArc(), palette: 'rainbow' };
  source.arc = neutralArc();
  const layer = cue.layers[0];
  const color = makeEntry(s, 'color', 'Anchor', layer);
  const level = makeEntry(s, 'level', 'Base', layer);
  s.library = [color, level];
  for (const l of [layer, source.layers[0]]) {
    linkLayer(l, color);
    linkLayer(l, level);
  }
  s.executors = [makeExecutor(2, [cue, second])];
  const playback = s.executors[0].steps[0];
  return { s, cue, layer, second, source, color, level, playback };
}

describe('Editing color under a Song arc', () => {
  it('keeps initial links, repeated-value collection and unrelated changes neutral', () => {
    const { s, level, color } = concert();
    expect(collect(s, 'color').count).toBeGreaterThan(0);
    level.values.level = 0.14;
    color.name = 'Renamed';
    syncLibrary(s);
    for (const { layer } of allUses(s)) expect(layer.keepColor).toBeUndefined();
    expect(validateShow(s)).toBe(s);
  });

  it('previews and applies a new palette identically without pinning untouched links', () => {
    const { s, second, color, cue, layer, playback } = concert();
    const trial = structuredClone(second);
    applyPalette(trial, trial.layers[0], color);
    expect(visibleColors(trial, trial.layers[0])).toEqual(color.values.colors);
    expect(followsArcColor(second, second.layers[0])).toBe(true);
    libraryCommand(s, 'palette 1 link cue 1-2 layer 1', 0, 0);
    expect(second).toEqual(trial);
    expect(followsArcColor(cue, layer)).toBe(true);
    expect(followsArcColor(playback, playback.layers[0])).toBe(true);
    libraryCommand(s, 'palette 1 link executor 2 step all layer 1', 0, 0);
    expect(playback.layers[0].keepColor).toBeUndefined();
    expect(s.executors![0].steps[1].layers[0].keepColor).toBe(true);
    expect(validateShow(s)).toBe(s);
  });

  it('applies changed shared swatches to locked cues and playbacks only where an arc supplies color', () => {
    const { s, cue, layer, playback, second, source, color } = concert();
    const prior = structuredClone(s);
    const suggestion = paletteSuggestion(s, color, 'teal and gold');
    expect(s).toEqual(prior);
    color.values = suggestion;
    syncLibrary(s);
    for (const c of [cue, playback]) {
      expect(c.arc!.locked).toBe(true);
      expect(c.layers[0].keepColor).toBe(true);
      expect(visibleColors(c, c.layers[0])).toEqual([inks.teal, inks.gold, inks.teal]);
      expect(c.layers[0].links?.color).toBe(color.id);
    }
    expect(second.layers[0].keepColor).toBeUndefined();
    expect(source.layers[0].keepColor).toBeUndefined();
    expect(source.layers[0].colors).toEqual(suggestion.colors);
    keepLayerColor(cue, layer, false);
    syncLibrary(s);
    expect(followsArcColor(cue, layer)).toBe(true);
    libraryCommand(s, 'palette 1 color violet', 0, 0);
    expect(visibleColors(cue, layer)).toEqual([inks.violet, inks.violet, inks.violet]);
    expect(validateShow(s)).toBe(s);
  });

  it('preserves original cue data and protects explicit color edits even when stored swatches match', () => {
    const { s, layer } = concert();
    const before = structuredClone(s);
    const rows = [0, 1, 2, 3].map((cueIndex) => ({ cueIndex, layerIndex: 0 }));
    for (const change of [{ colors: layer.colors }, parseRevision('rainbow', layer)]) {
      const next = reviseCues(s.cues, rows, change);
      expect(next.map((c) => c.layers[0].keepColor).slice(0, 4)).toEqual([true, true, undefined, undefined]);
      expect(next[0].layers[1].keepColor).toBeUndefined();
      expect(detachEdits({ ...s, cues: next })).toBe(0);
    }
    const motion = reviseCues(s.cues, rows, { effect: 'wash', movement: 'hold', speedFactor: 0.7 });
    expect(motion.every((c) => !c.layers[0].keepColor)).toBe(true);
    expect(s).toEqual(before);
  });

  it('detaches only an edited layer’s color link, retaining its other shared settings', () => {
    const { s, layer, level, playback } = concert();
    s.cues = reviseCues(s.cues, [{ cueIndex: 0, layerIndex: 0 }], parseRevision('amber', layer));
    expect(detachEdits(s)).toBe(1);
    libraryCommand(s, 'palette 1 color violet', 0, 0);
    expect(s.cues[0].layers[0]).toMatchObject({ keepColor: true, links: { level: level.id } });
    expect(visibleColors(s.cues[0], s.cues[0].layers[0])[0]).toBe(inks.amber);
    expect(visibleColors(playback, playback.layers[0])[0]).toBe(inks.violet);
    expect(validateShow(s)).toBe(s);
  });
});
