import { afterEach, describe, expect, it, vi } from 'vitest';
import { suggestRevision } from '../creativeEdit';
import { createShow, makeLayer } from '../presets';

function setup(reply: unknown, status = 200) {
  const controller = new AbortController();
  const cue = createShow('four').cues[0];
  cue.notes = 'private artist name';
  const layer = makeLayer({ target: 'rim', mask: ['private fixture id'], movement: 'lattice', zoom: 12 });
  const context = { cue, layer, count: 4 };
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(reply, { status }));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  return {
    controller,
    context,
    request,
    run: (prompt = 'half speed') => suggestRevision(prompt, context, controller.signal),
  };
}

afterEach(() => vi.unstubAllGlobals());
describe('local lighting revision', () => {
  it('sends only sample controls to the existing Director and never modifies the selected layers', async () => {
    const s = setup({ revision: { speedFactor: 0.5 } });
    const original = structuredClone(s.context);
    expect(await s.run()).toEqual({ speedFactor: 0.5 });
    expect(s.context).toEqual(original);
    const [url, init] = s.request.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:5193/api/direct');
    expect(init.headers).toMatchObject({ 'X-Studio-Input': 'director' });
    const { colors, effect, level, speed, spread, amount, signal, blend } = s.context.layer;
    expect(JSON.parse(String(init.body))).toEqual({
      task: 'revision',
      brief: 'half speed',
      count: 4,
      current: {
        colors,
        effect,
        level,
        speed,
        spread,
        amount,
        signal,
        blend,
        movement: 'lattice',
        zoom: 12,
        fade: original.cue.fade,
      },
    });
  });
  it('sends current framing, accepts a sparse blade correction and catches movement or pattern mixups', async () => {
    const revision = { framing: { angles: [null, null, null, -8] } };
    const s = setup({ revision });
    s.context.layer.framing = { cuts: [0, 0.13, 0, 0.3], angles: [0, -3, 0, 3], rotation: 15 };
    expect(await s.run('Change the left blade angle to -8 degrees')).toEqual(revision);
    expect(JSON.parse(String(s.request.mock.calls[0][1].body)).current.framing).toEqual(
      s.context.layer.framing,
    );
    await expect(
      setup({ revision: { framing: { rotation: -91 } } }).run('Frame rotate -20'),
    ).rejects.toThrow();
    await expect(setup({ revision: { movement: 'diamond' } }).run('Frame diamond')).rejects.toThrow(
      /diamond motion/,
    );
    await expect(setup({ revision: { gobo: 'open' } }).run('Frame open')).rejects.toThrow(/clearing a gobo/);
  });
  it('accepts a sparse optic adjustment and rejects unintended ring gobos', async () => {
    const s = setup({ revision: { iris: 0.4, frost: 0 } });
    s.context.layer.iris = 1;
    s.context.layer.frost = 0.5;
    expect(await s.run('Iris 40%, frost 0%')).toEqual({ iris: 0.4, frost: 0 });
    const [, init] = s.request.mock.calls[0];
    expect(JSON.parse(String(init.body)).current).toMatchObject({ iris: 1, frost: 0.5 });
    const gobo = setup({ revision: { gobo: 'iris' } });
    await expect(gobo.run('Iris 40%')).rejects.toThrow(/ring pattern/);
    await expect(gobo.run('Gobo iris')).resolves.toEqual({ gobo: 'iris' });
  });
  it('keeps named house paths in preview when the model shortens their name', async () => {
    const s = setup({ revision: { movement: 'fan', effect: 'fan', zoom: 6 } });
    expect(await s.run('Make it glacial blue with a slow opening fan, zoom 6 degrees.')).toEqual({
      movement: 'canopy',
      zoom: 6,
    });
    const side = setup({ revision: { movement: 'sweep', effect: 'pulse' } });
    expect(await side.run('House · Side sweep with pulse')).toEqual({ movement: 'rake', effect: 'pulse' });
    await expect(side.run('Keep the opening fan')).rejects.toThrow(/single path/);
    await expect(side.run('No opening fan or scissors.')).rejects.toThrow(/single path/);
  });
  it('does not contact loopback from a hosted page or for an invalid selection', async () => {
    const s = setup({});
    await expect(s.run(' ')).rejects.toThrow(/1,600/);
    await expect(s.run('A'.repeat(1601))).rejects.toThrow(/1,600/);
    s.context.count = 0;
    await expect(s.run()).rejects.toThrow(/layers/);
    s.context.count = 1;
    vi.stubGlobal('location', { origin: 'https://lighting.example' });
    await expect(s.run()).rejects.toThrow(/launcher/);
    expect(s.request).not.toHaveBeenCalled();
  });
  it('discards a result when the selection changes while the model is responding', async () => {
    const s = setup({ revision: { effect: 'pulse' } });
    const pending = s.run();
    s.controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(s.run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.request).toHaveBeenCalledTimes(1);
  });
  it.each([{ looks: [] }, { error: 'Use up to 512 characters for track.' }])(
    'detects score-only launchers and does not fall back',
    async (reply) => {
      const s = setup(reply, 'error' in reply ? 400 : 200);
      await expect(s.run()).rejects.toThrow(/updated Windows launcher/);
      expect(s.request).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    {},
    { level: 2 },
    { speed: 1, speedFactor: 0.5 },
    { target: 'all', effect: 'pulse' },
    { colors: ['#ff4411'] },
    { mask: [] },
    { master: 1 },
    { movement: 'constructor' },
  ])('validates the returned controls independently of the launcher', async (revision) => {
    await expect(setup({ revision }).run()).rejects.toThrow();
  });
});
