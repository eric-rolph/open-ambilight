import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { paintConsole } from '../consoleInput';
import { ShowEngine } from '../engine';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality, importOfl, type Channel, type ChannelRole } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';

const [white] = importOfl(JSON.stringify({
  name: 'White wash',
  availableChannels: { White: { capability: { type: 'ColorIntensity', color: 'White' } } },
  modes: [{ name: '1-channel', channels: ['White'] }],
}), 'Test');
const slots = (cell: number | undefined, ...roles: ChannelRole[]): Channel[] =>
  roles.map(role => ({ name: role, role, cell }));

function rig(...channels: Channel[]) {
  const mode = channels.length
    ? { ...white, channels, cells: Math.max(1, ...channels.map(c => c.cell ?? 0)) }
    : white;
  const show = createShow('strip120');
  show.master = show.levels.center = 1;
  show.fixtures = autoPatch([applyPersonality(fixture('spot', 'center'), mode, true)]);
  const patch = buildPatch(show.fixtures);
  const id = show.fixtures[0].id;
  const render = () => {
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const cue = show.cues[0];
    cue.layers = [makeLayer({ effect: 'solid', colors: ['#aa0000', '#aa0000', '#aa0000'],
      target: 'all', signal: 'off', level: 1 })];
    const frame = engine.render({ show, cue, time: 0, cueAge: 0, mix: 1,
      audio: EMPTY_AUDIO_ANALYSIS, blackout: false });
    return [...frame.rgb.get(id)!];
  };
  const send = (...rgb: number[]) => {
    const colors = new Map([[id, Uint8Array.from(rgb)]]);
    const frame = encodeDmx(patch, colors);
    const data = frame.slice(10, 10 + patch.channels);
    const records = new Map([[1, { slots: data, expires: 100 }]]);
    const decoded = paintConsole({ rgb: new Map(), aim: new Map() },
      { protocol: 'Art-Net', start: 0, records }, 0, patch, show);
    const blackout = encodeDmx(patch, colors, true, undefined, frame);
    expect(blackout.slice(10, 10 + patch.channels)).toEqual(new Uint8Array(patch.channels));
    return { bytes: [...data], rgb: [...decoded.rgb.get(id)!] };
  };
  return { render, send };
}

it('maps a saturated cue to neutral peak light in the OFL white-only preview and raw encoder', () => {
  expect(white.channels.map(ch => ch.role)).toEqual(['white']);
  const { render, send } = rig();
  expect(render()).toEqual([170, 170, 170]);
  expect(send(170, 0, 0)).toEqual({ bytes: [170], rgb: [170, 170, 170] });
  expect(send(0, 0, 0)).toEqual({ bytes: [0], rgb: [0, 0, 0] });
});

it('applies the peak only once with a master dimmer and reversed 16-bit white pair', () => {
  const { render, send } = rig(...slots(undefined, 'whiteFine', 'dimmer', 'white', 'dimmerFine'));
  expect(render()).toEqual([170, 170, 170]);
  expect(send(7, 98, 25)).toEqual({ bytes: [255, 98, 255, 98], rgb: [98, 98, 98] });
});

it('retains independent white cells with master and local dimmers', () => {
  const { send } = rig(...slots(undefined, 'dimmer'), ...slots(1, 'white'), ...slots(2, 'dimmer', 'white'));
  expect(send(90, 0, 0, 0, 180, 0)).toEqual({ bytes: [180, 128, 255, 255], rgb: [90, 90, 90, 180, 180, 180] });
  expect(send(0, 0, 180, 0, 0, 0)).toEqual({ bytes: [180, 255, 0, 0], rgb: [180, 180, 180, 0, 0, 0] });
});

it('normalizes local dimmers against the shared white channel without double dimming', () => {
  const { send } = rig(...slots(undefined, 'white'), ...slots(1, 'dimmer'), ...slots(2, 'dimmer'));
  expect(send(90, 0, 0, 0, 180, 0)).toEqual({ bytes: [180, 128, 255], rgb: [90, 90, 90, 180, 180, 180] });
});

it('preserves component extraction for partial color and mixed master/cell assignments', () => {
  const { render, send } = rig(...slots(undefined, 'white', 'red'));
  expect(render()).toEqual([170, 0, 0]);
  expect(send(93, 7, 19)).toEqual({ bytes: [7, 86], rgb: [93, 7, 7] });
  expect(send(0, 255, 0).bytes).toEqual([0, 0]);
  const mixed = rig(...slots(undefined, 'red'), ...slots(1, 'white'), ...slots(2, 'white'));
  expect(mixed.send(100, 0, 0, 90, 30, 10).bytes).toEqual([100, 0, 10]);
});
