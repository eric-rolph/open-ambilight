import type { Show } from './model';

// Both studies are plain, reviewable Assistant commands. The links, timing,
// stage, patch and take use the same editing path as an operator's own show.
export const nightfallStudies = {
  copper: {
    title: 'Copper sky',
    steps: `show name Nightfall · Copper sky
palette "Quiet blue" color #10082e and #3549ad and #e59461
palette "Vocal mark" point downstage 1.5
palette "Narrow special" beam zoom 5
palette "Rising heat" color #d33145 and #ff8840 and #ffe2a7
palette "Roof sweep" move opening fan, half speed
palette "Edge light" beam zoom 5, gobo bars
palette "Electric horizon" color #083678 and #ff561c and #ffe29b
palette "Bridge level" level 32%, signal bass, amount 25%
palette "Electric horizon" duplicate Daybreak
palette "Daybreak" color #ff472c and #ffbc36 and #19ffe5
palette "Daybreak" link cue 11 layer lead
cue 11 layer 6 scissors, zoom 7, travel 85%
cue 11 layer 4 signal kick, amount 60%
cue 6 layer 1 #ff7e24 and #fffcd6
cue 6 layer 2 #ff8d38 and #ef3333
cue 6 layer 3 #ff762a and #329cbd
cue 6 layer 5 #ff8723 and #ff4627
fx 7 color #ffc160
fx 7 volume 65%
fx 14 color #ffe076
cue 11 layer 2 mute
cue 11 layer 6 #ffa22d and #ff4131
cue 11 layer 3 #ff8112 and #fffcd4`,
  },
  glacial: {
    title: 'Glacial bloom',
    steps: `show name Nightfall · Glacial bloom
palette "Quiet blue" color #01164c and #1d51de and #b6fcff
palette "Vocal mark" point right 1.5
palette "Narrow special" beam zoom 8
palette "Rising heat" color #29218a and #7e46ff and #ff508a
palette "Electric horizon" color teal, triadic
palette "Roof sweep" move tilt wave, travel 70%, phase 65%
palette "Edge light" beam zoom 4, gobo dots
palette "Bridge level" level 26%, signal treble, amount 30%
palette "Electric horizon" duplicate Last light
palette "Last light" color #a8ffe3 and #0084ff and #ff2dd4
palette "Last light" link cue 11 layer lead
cue 11 layer 6 opening fan, zoom 6, travel 95%
cue 11 layer 4 signal kick, amount 80%
cue 6 layer 1 #00fff7 and #fadeff
cue 6 layer 2 #32bffe and #a82ad7
cue 6 layer 3 #05d6db and #f64ce9
cue 6 layer 5 #16fffd and #10a5ff
fx 7 color #84fffc
fx 11 color #ee8fff
fx 15 color #74eaff
cue 11 layer 6 #00efff and #dd5aff`,
  },
};
export function studyRecipes(s: Show) {
  if (
    s.name !== 'Nightfall · Color study' ||
    s.cues[5]?.name !== 'Burst' ||
    s.cues[10]?.name !== 'Full spectrum' ||
    s.effects?.[6]?.name !== 'Ceiling sweep' ||
    s.effects?.[14]?.name !== 'Sky bloom' ||
    !s.library?.some((e) => e.name === 'Electric horizon')
  )
    return [];
  return Object.values(nightfallStudies).map(({ title, steps }) => [title, steps]);
}
