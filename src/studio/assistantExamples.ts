import { studyRecipes } from './nightfallStudies';
import { wallExamples } from './wallCommands';
import { isVl } from './vlOptics';
import { balanceZones, inZone, type BalanceZone } from './balance';
import { type PlanPosition } from './showPlan';
import { type Show } from './model';
import { assessMarks, markable } from './marks';
import { cellAttribute, trackingOrigin, trackingIssue, type Attribute } from './tracking';
import { trackingCommand } from './trackingCommands';

export function assistantExamples(show: Show, pos: PlanPosition) {
  const first = show.fixtures[pos.fixture] ? pos.fixture + 1 : 1;
  const beam = show.fixtures.findIndex((f) => f.kind === 'moving_head' || f.kind === 'spot') + 1;
  const last = Math.min(show.fixtures.length, first + 7);
  const selection = 'fixtures ' + first + (last > first ? '-' + last : '');
  const layer = 'cue current layer current ';
  const wall = wallExamples(show, pos.cue);
  const next = show.cues[pos.cue + 1]?.time ?? show.duration;
  const part = show.cues[pos.cue].transition?.parts?.[0];
  const marks: string[][] = [];
  const tracking: string[][] = [];
  const unit = show.fixtures[first - 1];
  if (unit) {
    const release: string[] = [];
    function example(label: string, attr: Attribute, value: number | string, text: string, carry = false) {
      const active = trackingOrigin(show.cues, pos.cue, unit.id, attr);
      if (trackingIssue(unit, attr, value) || active.protected) return;
      const prefix = 'cue current fixture ' + first + ' ' + attr.replaceAll(':', ' ') + ' ';
      tracking.push([label, prefix + text + (carry ? ' track' : ' only')]);
      if (active.source?.value != null) release.push(prefix + 'release');
    }
    example('Level for one cue', 'level', 0.7, '70%');
    example('Carry a warm color', 'color', '#ff9960', '#ff9960', true);
    example('Pan left', 'pan', -15, '-15');
    example('Tilt up', 'tilt', 12, '12');
    example('Narrow the beam', 'zoom', 10, '10');
    example('Preview dots', 'gobo', 'dots', 'dots');
    const mode = unit.personality?.catalog;
    if (mode) {
      example('Turn the circular prism', 'prism1', mode + ':1@forward20', '1@forward20');
      example('Index the linear prism', 'prism2', mode + ':1@index40', '1@index40');
      if (isVl(mode)) {
        example('Rotate gobo wheel 2', 'indexedGobo', mode + ':1@reverse15', '1@reverse15');
        example('Step the VLFX animation', 'secondGobo', mode + ':2@stepforward25', '2@stepforward25');
      } else example('Rotate gobo wheel 2', 'secondGobo', mode + ':1@reverse15', '1@reverse15');
    }
    example('Accent cell 1', cellAttribute(1, 'color'), '#47f5cc', '#47f5cc');
    example('Dim cell 2', cellAttribute(2, 'level'), 0.25, '25%');
    const cells = Math.min(unit.ledCount, 8);
    if (cells > 1 && Array.from({ length: cells }, (_, i) => cellAttribute(i + 1, 'level')).every((k) =>
      !trackingIssue(unit, k) && !trackingOrigin(show.cues, pos.cue, unit.id, k).protected))
      tracking.push(['Fan cell levels', 'cue current fixture ' + first + ' cells 1-' + cells + ' level 20% to 80% only']);
    let fan = first - 1;
    while (fan < last) {
      const f = show.fixtures[fan];
      if (!f.enabled || trackingIssue(f, 'pan', -18) || trackingIssue(f, 'pan', 18) ||
          trackingOrigin(show.cues, pos.cue, f.id, 'pan').protected) break;
      fan++;
    }
    if (fan > first) tracking.push(['Fan moving heads', 'cue current fixtures ' + first + '-' + fan + ' pan -18 to 18 only']);
    if (release.length) tracking.push(['Release tracked values', release.join('\n')]);
    for (const x of show.executors ?? []) {
      if (x.trackingPriority === undefined) continue;
      const line = 'executor ' + x.slot + ' step 1 fixture ' + first + ' level 65% only';
      // Later protected blocks may inherit a claim even when step 1 is unlocked.
      try {
        if (!trackingCommand({ ...show }, line, pos.cue)) continue;
        tracking.push(['Playback ' + x.slot + ' level', line]);
        break;
      } catch {
        // This slot cannot take the edit. Try the next independent playback.
      }
    }
  }
  const moving = show.fixtures.flatMap((f, i) => (f.enabled && markable(f) ? [i] : []));
  if (moving.length && show.cues.length > 1) {
    const target = Math.max(1, pos.cue);
    const marked = moving.find((i) => show.cues[target].marks?.[show.fixtures[i].id]?.duration);
    const prep = 'cue ' + (target + 1) + ' mark ';
    if (marked !== undefined) marks.push(['Quicker mark', prep + (marked + 1) + ' stretch 75']);
    else {
      // On a fully lit rig, label the preceding blackout explicitly. Never
      // advertise an auto recipe for a destination that cannot use it.
      const source = show.cues[target - 1];
      const id = moving[0];
      const group = show.fixtures[id].group;
      const check = (s: Show) =>
        assessMarks(s, target, [id], {
          mode: 'early',
          delay: 0,
          duration: 1.5,
          settle: 0.25,
          lanes: ['pan', 'tilt'],
        })[0].status === 'ready';
      const muted = {
        ...source,
        balance: { ...source.balance, [group]: { gain: 0, saturation: 1, hue: 0 } },
      };
      const blackout = 'balance cue ' + target + ' ' + group + ' gain 0\n';
      if (check(show)) marks.push(['Prepare pan + tilt', prep + (id + 1) + ' early 0 1.5 0.25 pan,tilt']);
      else if (check({ ...show, cues: show.cues.map((c, i) => (i === target - 1 ? muted : c)) }))
        marks.push(['Dark ' + group + ' + auto mark', blackout + prep + group + ' auto']);
    }
  }
  const mid = (show.cues[pos.cue].time + next) / 2;
  const newAt = parseFloat(mid.toFixed(4));
  const key = show.fixtures.length ? show.fixtures[first - 1]?.group : 'all';
  const { width: w, height: h, depth: d } = show.venue;
  const m = (x: number) => +x.toFixed(3);
  const slot =
    Array.from({ length: 64 }, (_, i) => i + 1).find((i) => !show.executors?.some((e) => e.slot === i)) ?? 1;
  const bank = 'executor ' + slot + ' ';
  const balance: string[][] = [];
  if (show.fixtures.length) {
    balance.push(['Soften this cue', 'balance cue current all gain 85 saturation 90']);
    balance.push([balanceZones[key] + ' tint', 'balance cue current ' + key + ' hue -12 saturation 115']);
    const has = (zone: BalanceZone) => show.fixtures.some((f) => inZone(f, zone));
    if (has('heads')) balance.push(['Ease the heads', 'balance cue all heads gain 75']);
    if (has('pixels')) balance.push(['Richer pixels', 'balance cue current pixels saturation 125']);
    if (has('heads') && has('pixels'))
      balance.push([
        'Bring out beams',
        'balance cue current pixels gain 65\nbalance cue current heads gain 115',
      ]);
    const x = show.executors?.[0];
    if (x) balance.push(['Playback ' + x.slot, 'balance playback ' + x.slot + ' step all all gain 80']);
  }
  function shared(kind: string, name: string, edit: string, scope = 'cue current layer current') {
    const names = new Set(show.library?.filter((e) => e.kind === kind).map((e) => e.name.toLowerCase()));
    let title = name;
    for (let i = 2; names.has(title.toLowerCase()); i++) title = name + ' ' + i;
    return (
      'palette ' +
      kind +
      ' store ' +
      title +
      '\npalette last ' +
      kind +
      ' ' +
      edit +
      '\npalette last link ' +
      scope
    );
  }
  return {
    Looks: [
      ['Ice fan', layer + 'ice, blue, violet, opening fan, zoom 5, travel 85%'],
      ['Amber on kick', layer + 'amber, gold, effect pulse, signal kick, level 85%'],
      ['Iris reveal', layer + 'iris 100%, frost 0%\ncue current fade 1.2'],
      ['Diffuse wash', layer + 'frost 70%, zoom 30'],
      ['Portrait special', layer + 'frame portrait, blade top 18%, frame rotate -8'],
      ['Angled window', layer + 'frame cuts 14 23 14 23, frame angles 0 -10 0 10'],
      ['Slow build', layer + '20% dimmer, half speed, teal, indigo'],
      [
        'Add a chase',
        'cue current add layer ' +
          key +
          ' Twin tracers\ncue current layer 1 effect tracer, cyan, pink, signal kick, blend add',
      ],
      ['Glacier strike', 'cue current arc glacier strike level 96 motion 85 width 72'],
      show.cues[pos.cue].layers[pos.layer]?.keepColor
        ? ['Follow Song arc', layer + 'follow arc']
        : ['Keep layer colors', layer + 'keep color'],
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
    ...(wall.length ? { 'Video wall': wall } : {}),
    ...(balance.length ? { Balance: balance } : {}),
    Palettes: [
      ...studyRecipes(show),
      ['Shared lead colors', shared('color', 'Glacier', 'ice and teal and navy', 'cue all layer lead')],
      ['Shared fan', shared('move', 'Skyline', 'opening fan, half speed')],
      ['Shared intensity', shared('level', 'Heartbeat', '85%, signal kick, amount 60%')],
      ['Shared letterbox', shared('beam', 'Letterbox', 'frame letterbox, frost 10%')],
      ['Shared beam', shared('beam', 'Sharp', 'zoom 6, gobo open')],
      ['Center focus', shared('point', 'Downstage', [m(w / 2), 0, m(d * 0.15)].join(' '))],
      ...(show.fixtures.length ? [['Fixture group', shared('group', 'Accent', selection)]] : []),
    ],
    ...(tracking.length ? { Tracking: tracking } : {}),
    Timing: [
      ...marks,
      ...(show.fixtures.length
        ? [
            ['Score cue parts', 'cue current timing part score'],
            part
              ? part.duration
                ? ['Quicker part ' + part.number, 'cue current timing part ' + part.number + ' stretch 75']
                : [
                    'Retime part ' + part.number,
                    'cue current timing part ' + part.number + ' time 1b 4b smooth',
                  ]
              : ['Delayed color', 'cue current timing part 1 all color 1b 2b smooth name Color arrival'],
          ]
        : []),
      ...(show.fixtures.length
        ? [
            [
              'Score color arrivals',
              'cue all timing fixture ' + first + (last > first ? '-' + last : '') + ' color score',
            ],
          ]
        : []),
      ...(beam
        ? [
            [
              'Pan before tilt',
              'cue current timing fixture ' +
                beam +
                ' pan 0 50 out\ncue current timing fixture ' +
                beam +
                ' tilt 50 100 smooth',
            ],
          ]
        : []),
      ...(show.fixtures.length
        ? [['Late color', 'cue current timing fixture ' + first + ' color 65 100 smooth']]
        : []),
      ['Insert cue', 'insert cue at ' + newAt + ' Accent'],
      ['Duplicate cue', 'cue current duplicate ' + newAt],
      ['New name', 'cue current rename First light'],
      ['Quick fades', 'cue all fade 0.35'],
      ['Every 8 bars', 'insert cues every 8 bars'],
      ['Scale to 3 min', 'retime 180'],
      ...(show.cues.length > 1 && show.cues[1].time > 0.1 ? [['Earlier hit with FX', 'conform 2 shift -80ms with fx']] : []),
      ['Tempo', 'bpm 135'],
    ],
    Rig: [
      ['Overhead line', 'add 8 moving_head truss'],
      ['120 LEDs', 'add 1 strip center 120'],
      ['Rivale row', 'add 8 rivale-42 wings'],
      ['Stage size', 'venue 24 10 14 stage'],
      ...(beam ? [['Frame a spot', 'fixtures ' + beam + ' frame box, blade left angle 12']] : []),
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
            ['Factory reset and repatch', selection + ' patch auto\n' + selection + ' swap vl3600-54'],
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
      ['Spectral tunnel', 'fx add laser current 6\nfx last pattern tunnel\nfx last rays 16\nfx last spectrum 60%\nfx last phrasing chase'],
      ['Liquid sky', 'fx add laser current 6\nfx last pattern liquid\nfx last count 2\nfx last color #16ff93\nfx last opening 66%'],
      ['Gold spark', 'fx add spark current 1\nfx last intensity 65%'],
    ],
    Desk: [
      ['Festival page', 'desk festival'],
      ['Club page', 'desk club'],
      ['Theatre page', 'desk theatre'],
      ['Winter page', 'desk winter'],
      ['Capture this cue', bank + 'cue current\n' + bank + 'name Accent\n' + bank + 'level 75%'],
      [
        'Two-beat loop',
        bank +
          'stack 1-' +
          Math.min(4, show.cues.length) +
          '\n' +
          bank +
          'mode loop\n' +
          bank +
          'beat 2\n' +
          bank +
          'blend htp',
      ],
      [
        'Kick accent',
        bank +
          'cue current\n' +
          bank +
          'mode once\n' +
          bank +
          'step 1 layer lead amber, effect pulse, signal kick',
      ],
    ],
    Set: [
      [
        'Overhead truss',
        `set add truss Front
set last size ${m(w * 0.72)} 0.36 0.36
set last position ${m(w * 0.5)} ${m(h * 0.76)} ${m(d * 0.22)}`,
      ],
      ['House', 'scenic off\nset add house Main house\nset last fit'],
      [
        'Riser and steps',
        `set add box Riser
set last size ${m(w * 0.38)} ${m(h * 0.09)} ${m(d * 0.35)}
set last position ${m(w * 0.5)} ${m(h * 0.045)} ${m(d * 0.62)}
set add stairs Access
set last size ${m(w * 0.13)} ${m(h * 0.09)} ${m(d * 0.18)}
set last position ${m(w * 0.5)} ${m(h * 0.045)} ${m(d * 0.355)}`,
      ],
      [
        'Twin towers',
        `set add truss Tower
set last size ${m(h * 0.75)} 0.32 0.32
set last rotation 0 0 90
set last position ${m(w * 0.14)} ${m(h * 0.375)} ${m(d * 0.8)}
set last duplicate
set last position ${m(w * 0.86)} ${m(h * 0.375)} ${m(d * 0.8)}`,
      ],
      [
        'Backdrop',
        `set add panel Upstage wall
set last size ${m(w * 0.72)} ${m(h * 0.64)} 0.1
set last position ${m(w * 0.5)} ${m(h * 0.32)} ${m(d * 0.95)}
set last color #50426f`,
      ],
      ...(show.fixtures.length
        ? [
            [
              'Fixture housing',
              `set add cylinder Housing
set last size 0.28 0.33 0.28
set last anchor fixture ${first}
set last position 0 0.25 0
set last color #393d48`,
            ],
          ]
        : []),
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
