import type { ColorChange } from './screenColor';

type Sample = { time:number; delta:{ color:ColorChange; lumaPoints:number } };

// Never let one repeated peak, a dark passage or an average across opposite
// changes manufacture a preference. Each timestamp has to support the choice.
export function compareLooks(samples:readonly Sample[]) {
  const values = samples.map(s=>s.delta.color);
  const unanimous = (field:'direction'|'colorfulnessDirection', a:string, b:string):'left'|'right'|null => {
    const trust = field==='direction'?'confidence':'colorfulnessConfidence';
    const first = values[0]?.[field];
    if (!values.length || !values.every(v=>v[field]===first && ['medium','high'].includes(v[trust]))) return null;
    return first===a?'right':first===b?'left':null;
  };
  return {
    distinctTimes:new Set(samples.map(s=>s.time)).size,
    warmer:unanimous('direction','warmer','cooler'),
    cooler:unanimous('direction','cooler','warmer'),
    richer:unanimous('colorfulnessDirection','richer','softer'),
    softer:unanimous('colorfulnessDirection','softer','richer'),
    keepOriginal:'neither' as const,
    maxLumaShift:Math.max(0,...samples.map(s=>Math.abs(s.delta.lumaPoints))),
    scope:'Screen samples only. Each choice requires agreement at every requested time. Null means no supported choice. Keep original means do not submit either version.',
  };
}

export function selectLook(
  guide:ReturnType<typeof compareLooks>, pair:{ left:string; right:string },
  intent:'warmer'|'cooler'|'richer'|'softer'|'keepOriginal', maxLumaShift=100, operatorBrief?:string,
) {
  const side=guide[intent];
  const reason=operatorBrief && !agreesWithBrief(operatorBrief,intent)
    ? 'The brief withholds a change or does not clearly support this intent. Keep the show unchanged.'
    : side==='neither' ? 'Keep the original. Neither version requested.'
    : !side ? 'The sampled images did not support a consistent choice.'
    : guide.maxLumaShift>maxLumaShift ? 'The change exceeds the requested brightness limit.' : undefined;
  return {intent, version: !side || reason || side==='neither' ? null : pair[side],
    reason:reason ?? 'Every sampled moment supports this choice. Review the full cue before applying.'};
}

// Conservative second check for direct English comparisons. Text is never
// executed, stored in a show or echoed to the assistant. Withhold ambiguous
// requests instead of using the model's guess as evidence of approval.
function agreesWithBrief(text:string, intent:string) {
  const plain=text.normalize('NFKC').toLowerCase().replaceAll('’',"'");
  if (/\b(no|not|neither|never|keep|retain|original|unchanged|leave|avoid|without|except|cancel|stop|skip|don't|dont|do not|isn't|isnt|either|instead|unless|reject|hold)\b/.test(plain)) return false;
  const axes = [
    ['warmer',/\b(warm|warmer|fiery|amber|orange)\b/],
    ['cooler',/\b(cool|cooler|cold|colder|icy|blue)\b/],
    ['richer',/\b(richer|more colou?rful|more saturated)\b/],
    ['softer',/\b(softer|less colou?rful|less saturated|muted)\b/],
  ] as const;
  const matches=axes.filter(([,words])=>words.test(plain));
  return matches.length===1 && matches[0][0]===intent;
}
