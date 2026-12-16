/** Real player state, pre-encoder levels and serialized OAD2 samples for the
 * isolated Python bench. No user inputs, devices or media are opened here. */
import { writeFileSync } from 'node:fs';
import { productionNightfall } from '../src/studio/nightfallRig';
import { recordingAnalysis, recordingHash } from '../src/studio/nightfallRecording';
import { PlayerCore } from '../src/studio/playerCore';
import { encodeDmx } from '../src/studio/patch';

const show = productionNightfall(false, 'redrocks');
if (show.beatSha256 !== recordingHash) throw Error('Expected the measured Nightfall arrangement.');
const player = new PlayerCore(show, 'timeline', (seconds) => recordingAnalysis(seconds, 1));
const patch = player.patch;
const units = patch.rows.map(({ fixture: f, channels }) => ({
  fixture: f.name,
  mode: f.personality!.catalog ?? 'rgb' + f.ledCount,
  universe: f.dmxUniverse,
  slot: f.dmxChannel,
  channels,
  cells: f.ledCount,
}));
const frames = [];
player.command('go', 0);
// Advance from the start so the transition includes buildup and motor history.
for (let ms = 0; ms < 31000; ms += 25) {
  const { rgb, aim } = player.tick(ms);
  if (ms < 29000) continue;
  const levels = [],
    motors = [];
  for (const { fixture: f } of patch.rows) {
    const target = aim.get(f.id) ?? f;
    const colors = rgb.get(f.id);
    if (!f.enabled || colors?.length !== f.ledCount * 3) throw Error('Unexpected fixture state ' + f.name);
    levels.push(colors);
    motors.push([target.pan, target.tilt, target.zoom ?? null]);
  }
  const status = player.status();
  if (status.blackout || status.state !== 'playing') throw Error('Unexpected transport state');
  frames.push({
    ms,
    cue: status.cue,
    motors,
    rgb: Buffer.concat(levels).toString('base64'),
    wire: Buffer.from(encodeDmx(patch, rgb, false, aim)).toString('base64'),
  });
}
writeFileSync(process.argv[2], JSON.stringify({ units, frames }), { flag: 'wx' });
