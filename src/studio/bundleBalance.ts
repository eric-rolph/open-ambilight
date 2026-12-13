import { balanceZones, inZone, neutralGrade, type BalanceZone } from './balance';
import type { Cue, Fixture, Show } from './model';

type Programming = Partial<Pick<Show, 'cues' | 'executors'>>;

function* grades(cue: Cue, number: number, slot?: number) {
  if (!cue.balance) return;
  for (const zone of Object.keys(cue.balance) as BalanceZone[]) {
    const grade = cue.balance[zone]!;
    yield { cue, number, slot, zone, grade };
  }
}

/** Iterate authored grades, including playback steps that diverged from the original cue. */
export function* balanceRows(show: Programming) {
  for (const [i, cue] of (show.cues ?? []).entries()) yield* grades(cue, i + 1);
  for (const x of show.executors ?? [])
    for (const [i, cue] of x.steps.entries()) yield* grades(cue, i + 1, x.slot);
}

/** A balance is a dynamic query on the destination, even for frozen layer masks.
 * Only complete rigs can be compared. Standalone cue and playback modules
 * contain explicit references, not every fixture that might belong to a zone. */
export function reviewBalance(
  show: Programming,
  fixtures: Fixture[],
  warnings: string[],
  source?: {
    fixtures: Fixture[];
    targets: (id: string) => readonly string[];
    redirected?: ReadonlySet<BalanceZone>;
  },
) {
  const used = new Set<BalanceZone>();
  for (const { zone, grade } of balanceRows(show))
    if (
      grade.gain !== neutralGrade.gain ||
      grade.saturation !== neutralGrade.saturation ||
      grade.hue !== neutralGrade.hue
    )
      used.add(zone);

  const absent: string[] = [],
    changed: string[] = [];
  for (const zone of used) {
    const members = new Set(fixtures.filter((f) => f.enabled && inZone(f, zone)).map((f) => f.id));
    if (!members.size) {
      absent.push(balanceZones[zone]);
      continue;
    }
    if (!source) continue;
    const before = source.fixtures.filter((f) => f.enabled && inZone(f, zone));
    // Corrections made on the guest plot can name zones absent from the
    // original rig. There is then no earlier assignment to compare against.
    if (!before.length && !source.fixtures.some((f) => inZone(f, zone))) continue;
    // Each destination can only be assigned once. Compare every route, not
    // just zone counts, since pins may swap groups or fixture families.
    if (
      source.redirected?.has(zone) ||
      before.length !== members.size ||
      before.some((f) => {
        const ids = source.targets(f.id);
        return ids.length !== 1 || !members.has(ids[0]);
      })
    )
      changed.push(balanceZones[zone]);
  }
  if (absent.length)
    warnings.push(
      'Cue balance has no enabled destination fixtures in ' +
        absent.join(', ') +
        '. The adjustments are retained.',
    );
  if (changed.length)
    warnings.push(
      'Cue balance follows destination zones independently of layer masks. Review changed fixture or layer assignments in ' +
        changed.join(', ') +
        '.',
    );
}
