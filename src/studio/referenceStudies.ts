import { footage } from './referenceContinuityData';
import { trackStudy } from './referenceTrack';
import { references } from './referenceData';
import { makeStudy, type Study } from './referenceScore';

export const films = {
  cabin: {
    name: 'Of The Trees · 2024',
    place: 'Red Rocks',
    id: 'S6m-bfg7GP0',
    resolution: '3840 × 1634',
    note: 'The house silhouette sits inside a blue field. After a camera change, the warm center holds as the surroundings fall away. The scenic frame, haze and separate screens contribute to the image.',
  },
  towers: {
    name: 'Of The Trees · 2023',
    place: 'Red Rocks',
    id: '49Lg-wYi49Q',
    resolution: '3840 × 2160',
    note: 'Narrow columns give way to a cyan field, then sparse green outlines. The video alternates low angles and front views. White haze and lens bloom contribute to the peak.',
  },
  halo: {
    name: 'LSZEE · Night 1',
    place: 'Red Rocks',
    id: 'FsLkAyYJYps',
    resolution: '3840 × 2160',
    note: 'A dark frame, a warm pin and purple edges give way to saturated graphics. The overhead ring and video content are independent of the illuminated stage. Several camera angles are present.',
  },
  backlight: {
    name: 'Bob Moses · Inner Light',
    place: 'Red Rocks',
    id: 'au_1JiE-XM0',
    resolution: '3840 × 1636',
    note: 'Amber edges and a pale rear screen hold the performers in silhouette. Cutaways, camera exposure and the screen affect the measurements.',
  },
  play: {
    name: 'The Outsiders · Broadway',
    place: 'Broadway',
    id: '',
    resolution: '1920 × 1080',
    note: 'These edited trailer shots show warm specials, space between actors and hard light through rain. White promotional lettering contributes to brightness. The edits are not a cue list.',
  },
};
export type Film = keyof typeof films;
export const filmKey = (s: string | null): Film => (s && Object.hasOwn(films, s) ? (s as Film) : 'cabin');
export function filmStudy(key: Film): Study {
  const clips = references[key],
    origin = clips[0].at,
    info = films[key];
  const shots = clips.map((c) => ({ time: +(c.at - origin).toFixed(3), cut: c.cut, visual: c.visual }));
  const study = makeStudy(
    shots,
    key === 'play' ? 'theatre' : 'concert',
    info.name,
    +(shots.at(-1)!.time + 2).toFixed(3),
    origin,
  );
  study.url = info.id ? 'https://www.youtube.com/watch?v=' + info.id : 'https://cdn.sitch.co/outsiders/2.mp4';
  study.frames.forEach((f, i) => {
    f.label = clips[i].label;
    f.source = clips[i].at;
  });
  const points = footage[key].map(({ source, view, cut, label, visual }) => ({
    time: +(source - origin).toFixed(3),
    view,
    cut,
    label,
    visual: visual ?? clips.find((f) => f.at === source)!.visual,
  }));
  return trackStudy(study, points);
}
export function filmLink(key: Film, at: number) {
  const id = films[key].id;
  return id
    ? 'https://www.youtube.com/watch?v=' + id + '&t=' + Math.floor(at) + 's'
    : 'https://cdn.sitch.co/outsiders/2.mp4#t=' + at;
}
