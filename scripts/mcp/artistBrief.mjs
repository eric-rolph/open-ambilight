// Advisory English check for paired clients. It never selects a profile,
// edits the order or grants permission. Exact command replay is independent.
const lighting = ['palette', 'shape', 'level', 'motion', 'width'];
const pixels = ['pattern', 'backing', 'pixelLevel'];
const groups = [
  ['lighting', lighting, /\b(?:lights?|lighting|song arc|wash(?:es)?)\b/],
  ['palette', ['palette'], /\b(?:palettes?|colou?rs?|hues?|tints?)\b/],
  ['shape', ['shape'], /\b(?:shape|envelope)\b/],
  ['level', ['level'], /\b(?:intensity|brightness|level|dimmer)\b/],
  ['motion', ['motion'], /\b(?:pan|tilt|movement|motion|sweep)\b/],
  ['width', ['width'], /\b(?:width|zoom|wider|narrower)\b/],
  ['pixels', pixels, /\b(?:pixels?|leds?|screens?|walls?|matri(?:x|ces)|strips?|tape|patterns?|backing)\b/],
  ['optics', ['optic'], /\b(?:optics?|optical|gobos?|prisms?|wheels?|inserts?)\b/],
];
const prohibited =
  /\b(?:no|never|without|avoid|preserve|protect|skip|leave|unchanged|alone|intact|untouched|locked|off limits|do not|don't)\b/;
const replace = /\b(?:overwrite|overwriting|replac(?:e|ing|ement)|override|write over)\b/;
const briefLimit = 48;

function cuesIn(text) {
  const found = new Set();
  const matches = text.matchAll(/\b(?:cues?|q)\s*#?(\d+(?:(?:\s*(?:,|&|through|thru|to|-|and)\s*#?)\d+)*)/g);
  for (const [, series] of matches) {
    let prev;
    for (const [part, digits] of series.matchAll(/(?:[^\d]*)(\d+)/g)) {
      const cue = Number(digits);
      if (!Number.isSafeInteger(cue) || cue < 1) return [];
      if (/thru|through|to|-/.test(part)) {
        if (cue < prev || cue - prev >= briefLimit) return [];
        for (let n = prev; n < cue; n++) found.add(n);
      }
      found.add(cue);
      prev = cue;
    }
  }
  return [...found].sort((a, b) => a - b);
}

export function compareArtistBrief(order, brief, changes) {
  const text = brief.normalize('NFKC').toLowerCase().replace(/[’]/g, "'").replace(/[–—]/g, '-');
  const cues = cuesIn(text);
  const issues = new Set();
  const uncertain = new Set();
  const has = (fields) => fields.some((field) => order.fields.includes(field));
  if (/\b(?:all (?:the )?cues|every cue|whole (?:song|show)|entire (?:song|show))\b/.test(text))
    uncertain.add('Confirm a show-wide request against the fixed cue list.');
  if (!cues.length) uncertain.add('Confirm the exact cue numbers.');
  else if (cues.join() !== order.cues.join()) issues.add('Cue numbers differ from the selection.');
  if (
    /\b(?:master|blackout|timing|timecode|patch|repatch|fog|haze|laser|pyro|midi|strobe|executor|trigger|unlocks?|cameras?|rigging)\b/.test(
      text,
    )
  )
    uncertain.add('Check for instructions outside the artist controls.');
  if (/\b(?:warm(?:er)?|cool(?:er)?|softer|richer)\b/.test(text))
    uncertain.add('Review the palette visually against the requested mood.');
  const requested = new Set();
  // Split where intent can flip. Keep lists such as "leave lights and
  // optics alone" together. Never infer permission from incidental words.
  const parts = text.split(
    /[.!?;,\n]+|\b(?:but|while|except)\b|(?=\bwithout\s)|\band\s+(?=keep|preserve|never|leave|replace|change|add|apply|do not|don't)/,
  );
  for (let part of parts) {
    part = part.trim();
    const keeping = prohibited.test(part) || /^keep\b/.test(part);
    const replacing = replace.test(part);
    if (replacing && !keeping && !order.replacePixels)
      issues.add('Replacing programmed pixels is outside the selection.');
    if (replacing && keeping && order.replacePixels) issues.add('The brief asks to keep programmed pixels.');
    if (replacing && keeping) continue;
    const isPixel = groups.find(([name]) => name === 'pixels')[2].test(part);
    const specificLight = groups.some(
      ([name, , pattern]) => !['pixels', 'optics', 'lighting'].includes(name) && pattern.test(part),
    );
    const patternOnly =
      /\bpatterns?\b/.test(part) && !/\b(?:backing|brightness|level|color|colour)\b/.test(part);
    if (keeping && isPixel && /\b(?:programmed|existing|current)\b/.test(part) && !order.replacePixels)
      continue;
    if (!keeping && /\bunprogrammed\b/.test(part) && order.replacePixels)
      issues.add('Replacement is enabled on a request for unprogrammed pixels only.');
    if (!keeping) {
      for (const [field, positive, negative] of [
        ['width', /\b(?:wider|widen|broader)\b/, /\b(?:narrower|narrow|tighter)\b/],
        [isPixel ? 'pixelLevel' : 'level', /\b(?:brighter|brighten)\b/, /\b(?:darker|dimmer|dim)\b/],
      ]) {
        const direction = positive.test(part) ? 1 : negative.test(part) ? -1 : 0;
        if (
          direction &&
          order.cues.some(
            (cue) =>
              !changes.some(
                (c) => c.field === field && c.cue === cue && Math.sign(c.after - c.before) === direction,
              ),
          )
        )
          issues.add('The planned ' + field + ' does not move in the requested direction.');
      }
    }
    const matrix = /\b(?:wall|matrix|screen|matrices)\b/.test(part);
    const strip = /\b(?:strip|strips|tape)\b/.test(part);
    if (
      (matrix && (order.surface === 'matrix') === keeping) ||
      (strip && (order.surface === 'strip') === keeping)
    )
      issues.add('Pixel surface differs from the selection.');
    for (const [name, fields, pattern] of groups) {
      if (!pattern.test(part)) continue;
      if (name === 'lighting' && specificLight) continue;
      if (isPixel && ['palette', 'level'].includes(name) && !/\b(?:light|lighting|wash)\b/.test(part)) {
        const key = name === 'palette' ? 'backing' : 'pixelLevel';
        if (keeping === has([key])) issues.add('Check the requested pixel color or intensity.');
        continue;
      }
      if (!keeping) requested.add(name);
      if (has(name === 'pixels' && patternOnly ? ['pattern'] : fields) === keeping)
        issues.add(
          keeping
            ? 'The request preserves selected ' + name + '.'
            : 'The request includes unselected ' + name + '.',
        );
    }
  }
  if (/\bonly\b/.test(text) && requested.size) {
    const allowed = groups.filter(([k]) => requested.has(k)).flatMap(([, fields]) => fields);
    if (order.fields.some((k) => !allowed.includes(k)))
      uncertain.add('The fixed selection may include more controls than requested.');
  }
  if (!requested.size && !/\b(?:profile|example|preferences|all lanes|selection)\b/.test(text))
    uncertain.add('Confirm which artist controls the request means.');
  const reasons = [...issues, ...uncertain];
  return {
    status: issues.size ? 'conflict' : uncertain.size ? 'clarify' : 'review',
    cues,
    reasons,
    next: reasons.length
      ? 'Ask the operator to reconcile the request and Studio selection.'
      : 'Check the selected controls with the operator. This English check can miss conflicts.',
  };
}
