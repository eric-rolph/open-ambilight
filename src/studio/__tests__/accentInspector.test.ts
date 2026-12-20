import { afterAll, expect, it, vi } from 'vitest';
import { History } from '../history';
import { sampleCadCue } from '../mvrCadPreview';
import { layerPanel, setShutter, setSpin } from '../panels';
import { buildPatch, encodeDmx } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { fieldKept, fieldSource } from '../programFields';

vi.hoisted(() => {
  const element = () => ({ outerHTML: '<svg></svg>', setAttribute() {}, appendChild() {}, addEventListener() {} });
  vi.stubGlobal('document', { getElementById: element, createElement: element, createElementNS: element });
});

afterAll(() => vi.unstubAllGlobals());

it('distinguishes an explicit stop and open shutter from inheriting a prior layer or fixture default', () => {
  const show = createShow('blank');
  const profile = factory.find(p => p.catalog === 'ayrton-cobra-39')!;
  const unit = applyPersonality(fixture('moving_head', 'truss'), profile, true);
  unit.strobe = { mode: 'strobe', rate: 13 };
  show.fixtures = [unit];
  const shared = { target: 'truss', effect: 'solid', signal: 'off', level: 1 } as const;
  show.cues[0].layers = [
    makeLayer(shared), // Top layer wins over lower layers on each assigned axis.
    makeLayer({ ...shared, panSpin: 0.5, tiltSpin: -0.5 }),
  ];
  const history = new History(show);
  const layer = () => history.show.cues[0].layers[0];
  const read = () => {
    const recall = sampleCadCue(history.show, { index: 0 }, 0.5);
    const bytes = encodeDmx(buildPatch(history.show.fixtures), recall.frame.rgb, false, recall.outputAim);
    return [...bytes.slice(15, 18)]; // Cobra CH6–8, pan spin, tilt spin, shutter.
  };
  const original = read();
  expect(original[0]).toBeGreaterThan(127);
  expect(original[1]).toBeGreaterThan(193);
  expect(original[2]).toBe(58);
  setSpin(layer(), 'panSpin', 0);
  setSpin(layer(), 'tiltSpin', 0);
  setShutter(layer(), 'open');
  history.commit('operator');
  expect(layer().strobe).toEqual({ mode: 'open', rate: 0, tube: 0 });
  expect(read()).toEqual([0, 0, 15]);
  setSpin(layer(), 'panSpin', 'inherit');
  history.commit('operator');
  expect(read()).toEqual([original[0], 0, 15]);
  setSpin(layer(), 'tiltSpin', 'inherit');
  setShutter(layer(), 'inherit');
  history.commit('operator');
  expect(read()).toEqual(original);
  for (const key of ['strobe', 'panSpin', 'tiltSpin']) {
    expect(layer()).not.toHaveProperty(key);
    expect(fieldSource(layer(), key)).toBe('operator');
    expect(fieldKept(layer(), key)).toBe(true);
  }
  history.move(false);
  expect(read()).toEqual([original[0], 0, 15]);
  history.move(true);
  expect(read()).toEqual(original);
});

it('shows inherited spin separately from zero and the encoded tube level even with an open shutter', () => {
  const layer = makeLayer({ tiltSpin: 0 });
  const cue = createShow('blank').cues[0];
  const html = () => layerPanel(layer, 0, cue);
  expect(html()).toContain('<option value="inherit" selected>Inherit');
  expect(html()).toContain('<output>Inherit</output>');
  expect(html()).toContain('data-act="stopSpin:panSpin"');
  expect(html()).toContain('data-act="inheritSpin:tiltSpin"');
  expect(html()).not.toContain('data-key="strobe.tube"');
  layer.strobe = { mode: 'pulse', rate: 8, duty: 0.4 };
  expect(html()).toMatch(/data-key="strobe.tube"[^>]*value="0"/);
  setShutter(layer, 'thunder');
  expect(layer.strobe).toMatchObject({ mode: 'thunder', rate: 8, duty: 0.4, tube: 0 });
  setShutter(layer, 'open');
  layer.strobe.tube = 0.6;
  expect(html()).toContain('<option value="open" selected>Open');
  expect(html()).toMatch(/data-key="strobe.tube"[^>]*value="0.6"/);
  expect(html()).not.toContain('data-key="strobe.rate"');
});
