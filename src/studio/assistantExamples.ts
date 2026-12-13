import { type PlanPosition } from './showPlan';
import { type Show } from './model';

export function assistantExamples(show: Show, pos: PlanPosition) {
  const first = show.fixtures[pos.fixture] ? pos.fixture + 1 : 1;
  const last = Math.min(show.fixtures.length, first + 7);
  const selection = 'fixtures ' + first + (last > first ? '-' + last : '');
  const layer = 'cue current layer current ';
  const next = show.cues[pos.cue + 1]?.time ?? show.duration;
  const mid = (show.cues[pos.cue].time + next) / 2;
  const newAt = parseFloat(mid.toFixed(4));
  const key = show.fixtures.length ? show.fixtures[first - 1]?.group : 'all';
  return {
    Looks: [
      ['Ice fan', layer + 'ice, blue, violet, opening fan, zoom 5, travel 85%'],
      ['Amber on kick', layer + 'amber, gold, effect pulse, signal kick, level 85%'],
      ['Slow build', layer + '20% dimmer, half speed, teal, indigo'],
      [
        'Add a chase',
        'cue current add layer ' +
          key +
          ' Twin tracers\ncue current layer 1 effect tracer, cyan, pink, signal kick, blend add',
      ],
      ['Hold the lead', 'cue current layer lead movement hold, zoom 18, level 90%'],
      [
        'Final release',
        'cue ' +
          show.cues.length +
          ' layer lead rainbow, opening fan, travel 95%\ncue ' +
          show.cues.length +
          ' fade 0.2',
      ],
    ],
    Timing: [
      ['Insert cue', 'insert cue at ' + newAt + ' Accent'],
      ['Duplicate cue', 'cue current duplicate ' + newAt],
      ['New name', 'cue current rename First light'],
      ['Quick fades', 'cue all fade 0.35'],
      ['Every 8 bars', 'insert cues every 8 bars'],
      ['Scale to 3 min', 'retime 180'],
      ['Tempo', 'bpm 135'],
    ],
    Rig: [
      ['Overhead line', 'add 8 moving_head truss'],
      ['120 LEDs', 'add 1 strip center 120'],
      ['Rivale row', 'add 8 rivale-42 wings'],
      ['Stage size', 'venue 24 10 14 stage'],
      ...(show.fixtures.length
        ? [
            ['Move', selection + ' position 35 25 70'],
            ...(last > first
              ? [
                  ['Spread', selection + ' spread 12 88'],
                  ['Grid', selection + ' grid ' + Math.min(4, last - first + 1) + ' 10 15 90 65'],
                ]
              : []),
            ['Reassign', selection + ' group wings'],
            ['Swap mode', selection + ' patch auto\n' + selection + ' swap vl3600-54'],
            ['Label', selection + ' name Downstage'],
          ]
        : []),
    ],
    FX: [
      ['Festival score', 'fx score festival'],
      ['Laser club', 'fx score club'],
      ['Winter scene', 'fx score winter'],
      ['Cinematic air', 'fx score cinema'],
      ['Teal fan', 'fx add laser current 1\nfx last color #52ffdf\nfx last pattern fan'],
      ['Gold spark', 'fx add spark current 1\nfx last intensity 65%'],
    ],
    Show: [
      ['Cinematic', 'rescore nocturne'],
      ['Festival EDM', 'rescore prism'],
      ['Change levels', 'master 75%\ngroup truss 90%'],
      ['Strip show', 'start strip120\nrescore candy'],
      ['School stage', 'start theatre\nrescore velvet'],
      ['GLP waves', 'start waves x4-bar-20-89+jdc1-easy-11'],
      ['Sandstone', 'start sandstone rivale-42'],
      ['Texture', 'start breakup vl3600-54'],
      ['Holiday house', 'start winter'],
    ],
  };
}
