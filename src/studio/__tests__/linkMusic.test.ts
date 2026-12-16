import { expect, it } from 'vitest';
import { festivalNightfall } from '../../walls/rig';
import { linkMusic, readLinkMusic } from '../linkMusic';
import { sharedScore } from '../linkReview';
import type { TraceMusicData } from '../outputTrace';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from '../playerAudioSpectrum';
import { createShow } from '../presets';

const frames = (seconds:number) => seconds * PLAYER_AUDIO_BINS * PLAYER_AUDIO_HZ;

it('shares recorded frequency data for just one snapshot, independent of exported steps and the portable fingerprint', async () => {
  const show = createShow('strip120');
  const state = { view:show, position:{ cue:0, layer:0, fixture:-1 }, time:0 };
  const plain = await sharedScore(show,undefined,state);
  expect(plain.payload).not.toHaveProperty('music');
  const backing = new Uint8Array(frames(show.duration) + 256);
  const bins = backing.subarray(128, backing.length - 128);
  bins.set([1,2,3,254,255], 24573);
  bins[bins.length - 1] = 195;
  const sample = { audio:'recording' as const, sensitivity:1.235, bins, file:'private-song.wav', raw:[3,4,5] };
  const shared = await sharedScore(show,undefined,state,sample);
  const { music, ...rest } = shared.payload;
  expect(shared.source).toEqual(plain.source);
  expect(rest).toEqual(plain.payload);
  expect(Object.keys(music!).sort()).toEqual(['audio','bins','sensitivity']);
  expect(music!.bins!.length).toBe(4 * Math.ceil(bins.length / 3));
  const restored = readLinkMusic(JSON.parse(JSON.stringify(music)),show)!;
  expect(restored.audio).toBe(sample.audio);
  expect(restored.sensitivity).toBe(sample.sensitivity);
  expect(restored.bins!.length).toBe(bins.length);
  expect(restored.bins!.every((v,i)=>v===bins[i])).toBe(true);
  expect((await sharedScore(show,undefined,state)).payload).not.toHaveProperty('music');
  expect(readLinkMusic(undefined,show)).toBeUndefined();
});

it('checks each kind of source, exact Nightfall identity, and sensitivity bounds', () => {
  const show = createShow('strip120'), measured = festivalNightfall();
  const sample:TraceMusicData = { audio:'measured', sensitivity:.2 };
  expect(readLinkMusic(linkMusic(measured,sample),measured)).toEqual(sample);
  expect(() => readLinkMusic(sample,{...measured, duration:measured.duration + .1})).toThrow();
  expect(() => linkMusic(show,sample)).toThrow();
  expect(() => linkMusic(measured,{audio:'nightfall',sensitivity:1})).toThrow();
  for (const audio of ['nightfall', 'clock'] as const) {
    const data = {audio,sensitivity:3};
    expect(readLinkMusic(linkMusic(show,data),show)).toEqual(data);
    expect(() => linkMusic(show,{...data,bins:new Uint8Array()})).toThrow();
  }
  for (const sensitivity of [.19,3.1,NaN,Infinity,'1',null])
    expect(() => readLinkMusic({audio:'clock',sensitivity},show)).toThrow();
});

it('rejects malformed or oversized spectrum frames without reflecting untrusted input', () => {
  const show = {...createShow('strip120'), duration:1};
  const sample:TraceMusicData = { audio:'recording', sensitivity:1, bins:new Uint8Array(frames(1)) };
  const data = linkMusic(show,sample);
  for (const value of [null, false, [], {}, 'confidential', {...data, audio:'stream'}, {...data, file:'confidential'},
    {...data, audio:'clock'}, {...data, bins:null}, {...data, bins:[1]}, {...data, bins:'confidential'},
    {...data, bins:data.bins!.slice(0,-4)}, {...data, bins:'    '+data.bins!.slice(4)},
    {...data, bins:data.bins!.slice(0,-3)+'B=='}, {...data, bins:'A'.repeat(4*Math.ceil(16*1024*1024/3)+4)}])
    expect(() => readLinkMusic(value,show)).toThrow(/^Output check analysis does not match the shared show\.$/);
  expect(() => readLinkMusic(data,{...show,duration:1.14})).toThrow();
  for (const bins of [undefined,new Uint8Array(0),new Uint8Array(frames(1)-1),new Uint8Array(frames(2))])
    expect(() => linkMusic(show,{...sample,bins})).toThrow();
  expect(() => linkMusic(show,{...sample,bins:new Uint8Array(16*1024*1024+256)})).toThrow(/16 MiB/);
});
