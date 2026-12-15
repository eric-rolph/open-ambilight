import type { Fixture, Show } from './model';
import { isPixelBank, physicalBank, pixelInput, pixelKind, pixelLooks, pixelOn, pixelTitle,
  type PixelBank, type PixelFeed, type PixelTarget } from './pixelLook';
import type { TourLink, TourRules } from './tourMap';

export type BankInfo = { bank: PixelBank; fixtures: number; leds: number };
export type FeedInfo = BankInfo & { looks: number; targets: PixelTarget[] };
export type BankRoute = BankInfo & { counts: Map<PixelFeed,number>; projected: number; pinned: boolean };
export type PixelReview = {
  inputs: FeedInfo[];
  banks: BankRoute[];
  total: number;
  lost: {target: PixelTarget; count: number}[];
  projected: number;
};
const allLooks = (s: Show) => [...s.cues,...(s.executors ?? []).flatMap(x => x.steps)];

function banks(fixtures: Fixture[], key: (f: Fixture) => PixelBank | undefined) {
  const seen = new Map<PixelBank,BankInfo>();
  for (const f of fixtures) {
    const bank = key(f);
    if (!bank) continue;
    const row = seen.get(bank) ?? { bank, fixtures:0, leds:0 };
    row.fixtures++;
    if (f.enabled) row.leds += f.ledCount;
    seen.set(bank,row);
  }
  return seen;
}

// Retain the score on a reduced rig. A later transfer can reconnect a
// previously unplayed track even if it has no fixture in the smaller plot.
export function sourceFeeds(s: Show): FeedInfo[] {
  const entries = banks(s.fixtures,pixelInput);
  const cues = allLooks(s);
  const programmed = new Set(cues.flatMap(c => pixelLooks(c).map(p => p.target)));
  const add = (bank: PixelBank) => {
    if (!entries.has(bank)) entries.set(bank,{bank,fixtures:0,leds:0});
  };
  for (const t of programmed) if (isPixelBank(t)) add(t);
  for (const kind of ['matrix','strip'] as const) {
    if (programmed.has(kind) && ![...entries.keys()].some(k => pixelKind(k) === kind)) add(`${kind}-center`);
  }
  return Array.from(entries.values(), row => {
    const tracks = cues.flatMap(c => {
      const look = pixelOn(c,row.bank) ?? pixelOn(c,pixelKind(row.bank));
      return look ? [look.target] : [];
    });
    return {...row,looks:tracks.length,targets:[...new Set(tracks)]};
  });
}

// Keep every existing source bank that carries a look. Claim unused or
// duplicate outputs only, preferring the original position and device type.
export function recoverPixels(report: PixelReview, rules: TourRules, protectedBank = (_: PixelBank) => false) {
  const users = new Map<PixelFeed,number>();
  const lost = new Map(report.lost.map(t => [t.target,t.count]));
  const active = new Set<PixelFeed>(report.inputs.filter(t => t.looks).map(t => t.bank));
  for (const row of report.banks)
    for (const name of row.counts.keys()) users.set(name,(users.get(name) ?? 0)+1);
  const spare = report.banks.filter(b => b.leds && !b.pinned && !rules.feeds?.[b.bank] && !protectedBank(b.bank));
  const steps: string[] = [];
  while (lost.size) {
    const options = spare.flatMap(b => {
      if ([...b.counts.keys()].some(k => active.has(k) && users.get(k) === 1)) return [];
      return report.inputs.flatMap(t => {
        const gain = t.targets.reduce((n,key) => n+(lost.get(key) ?? 0),0);
        if (!gain) return [];
        const score = Number(t.bank.split('-')[1] === b.bank.split('-')[1])*4 +
          Number(pixelKind(t.bank) === pixelKind(b.bank))*2 + Number(!b.counts.has(b.bank));
        return [{b,t,gain,score}];
      });
    });
    if (!options.length) break;
    const {b,t} = options.sort((a,b) => b.gain-a.gain || b.score-a.score || b.b.leds-a.b.leds)[0];
    steps.push('feed ' + b.bank + ' from ' + t.bank);
    spare.splice(spare.indexOf(b),1);
    for (const name of b.counts.keys()) users.set(name,users.get(name)!-1);
    for (const key of t.targets) lost.delete(key);
  }
  return steps;
}

export function checkFeeds(s: Show, rules: TourRules) {
  if (!rules.feeds) return;
  const valid = new Set(sourceFeeds(s).map(f => f.bank));
  for (const feed of Object.values(rules.feeds)) {
    if (feed !== 'layers' && (!feed || !valid.has(feed))) throw Error('Unknown source pixel feed. Check the original rig and cue tracks.');
  }
}

/** Operates on the cloned destination only. Never rewrite cue or executor
 * values. Auto uses the same fixture links or group policy as cue layers. */
export function routeTourPixels(source: Show, result: Show, links: TourLink[], rules: TourRules,
  selection: 'fixtures' | 'roles', warnings: string[]): PixelReview | undefined {
  // Discard old show-specific cabling on the supplied destination template.
  for (const f of result.fixtures) delete f.pixelFeed;
  const cues = allLooks(source);
  if (!cues.some(c => c.pixels) && !Object.keys(rules.feeds ?? {}).length) return;
  checkFeeds(source,rules);
  const inputs = sourceFeeds(source);
  const outputs = new Map<PixelBank,BankRoute>();
  for (const [k,b] of banks(result.fixtures,physicalBank))
    outputs.set(k,{...b,counts:new Map(),projected:0,pinned:false});
  const pinned = new Set(Object.values(rules.pins).flat());
  const direct = new Map<string,PixelFeed>();
  links.forEach((link,i) => {
    const donor = pixelInput(source.fixtures[i]) ?? 'layers';
    for (const id of link.targets) direct.set(id,donor);
  });
  const byRole = new Map<PixelBank,Set<PixelFeed>>();
  for (const f of source.fixtures) {
    const from = physicalBank(f);
    if (!from) continue;
    const role = Object.hasOwn(rules.roles,f.group) ? rules.roles[f.group] : f.group;
    if (!role) continue;
    const dest: PixelBank = `${pixelKind(from)}-${role}`;
    const possible = byRole.get(dest) ?? new Set<PixelFeed>();
    possible.add(pixelInput(f) ?? 'layers');
    byRole.set(dest,possible);
  }
  const visible = new Set<PixelBank>();
  let projected = 0, extra = 0;
  for (const f of result.fixtures) {
    const physical = physicalBank(f);
    if (!physical) continue;
    const row = outputs.get(physical)!;
    if (pinned.has(f.id)) row.pinned = true;
    const options = byRole.get(physical);
    const roleFeed = options?.size === 1 ? options.values().next().value : undefined;
    const override = rules.feeds?.[physical];
    const input = override ?? (selection === 'fixtures' ? direct.get(f.id) : roleFeed) ?? 'layers';
    if (input !== physical) f.pixelFeed = input;
    if (!f.enabled) continue;
    row.counts.set(input,(row.counts.get(input) ?? 0) + f.ledCount);
    if (input === 'layers') continue;
    visible.add(input);
    if (override && !direct.has(f.id)) extra++;
    if (pixelKind(input) !== f.kind) {
      projected += f.ledCount;
      row.projected += f.ledCount;
    }
  }
  for (const {bank} of outputs.values()) {
    if (selection === 'roles' && !rules.feeds?.[bank] && (byRole.get(bank)?.size ?? 0) > 1)
      warnings.push('Multiple feeds converge on ' + pixelTitle(bank) + '. Using layers until you choose a feed.');
  }
  const lost = new Map<PixelTarget,number>();
  let total = 0;
  for (const c of cues) {
    const heard = new Set<PixelTarget>();
    for (const bank of visible) {
      const p = pixelOn(c,bank) ?? pixelOn(c,pixelKind(bank));
      if (p) heard.add(p.target);
    }
    for (const p of pixelLooks(c)) {
      total++;
      if (!heard.has(p.target)) lost.set(p.target,(lost.get(p.target) ?? 0)+1);
    }
  }
  if (lost.size) warnings.push('Pixel tracks with no active destination · ' +
    [...lost].map(([target,n]) => pixelTitle(target) + ' (' + n + ')').join(', ') +
    '. Programming retained. Review Pixels.');
  if (projected) warnings.push('Changed pixel layout on ' + projected.toLocaleString() +
    ' LEDs. Check the direction and detail of the projected patterns.');
  if (extra) warnings.push('Explicit pixel feeds include ' + extra + ' fixtures outside the fixture map.');
  if (Object.keys(rules.feeds ?? {}).length) warnings.push('Pixel feed overrides take priority over fixture and group assignments.');
  return { inputs, banks:[...outputs.values()], total, projected,
    lost:[...lost].map(([target,count]) => ({target,count})) };
}
