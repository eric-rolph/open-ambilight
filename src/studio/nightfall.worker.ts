import { Nightfall } from './nightfall';

self.onmessage = ({ data: bpm }: MessageEvent<number>) => {
  const stereo = new Nightfall(bpm).render();
  self.postMessage(stereo, { transfer: stereo.map((channel) => channel.buffer) });
};
