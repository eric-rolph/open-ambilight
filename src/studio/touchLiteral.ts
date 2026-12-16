// The editor writes a data file only. The local helper independently checks
// the original, its parameter record and the supported operator before writing.
const supported = new Map([
  ['TOP:constant', ['colorr', 'colorg', 'colorb', 'alpha']],
  ['TOP:text', ['fontcolorr', 'fontcolorg', 'fontcolorb', 'bgcolorr', 'bgcolorg', 'bgcolorb', 'bgalpha']],
  ['TOP:displace', ['displaceweight1', 'displaceweight2']],
  ['MAT:phong', ['diffr', 'diffg', 'diffb', 'specr', 'specg', 'specb']],
]);
export type VisualControl = {
  operator: string;
  parameter: string;
  type: string;
  recordSHA256: string;
  min: number;
};
const sha = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
export async function visualInventory(source: string, file: File) {
  if (!/\.json$/i.test(file.name) || !file.size || file.size > 10 * 1024 * 1024)
    throw Error('Use an inventory JSON up to 10 MiB.');
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
  if (
    data?.schema !== 'open-ambilight/touch-graph/1' ||
    !sha(source) ||
    data.inputSHA256 !== source ||
    data.runtimeVerified !== false ||
    data.applicationOpened !== false ||
    !Array.isArray(data.operators) ||
    !Number.isSafeInteger(data.summary?.operators) ||
    data.operators.length > data.summary.operators
  )
    throw Error('Use an inventory made from the selected TOE.');
  const fields: VisualControl[] = [];
  const paths = new Set<string>();
  for (const op of data.operators) {
    if (typeof op?.path !== 'string' || paths.has(op.path)) throw Error('Ambiguous operator path.');
    paths.add(op.path);
    if (op.editableLiterals === undefined) continue;
    const keys = supported.get(op.type);
    if (
      !keys ||
      !Array.isArray(op.exports) ||
      op.exports.length ||
      !Array.isArray(op.editableLiterals) ||
      op.editableLiterals.length > keys.length ||
      op.path.length > 513 ||
      !op.path.startsWith('/') ||
      op.path
        .slice(1)
        .split('/')
        .some(
          (name: string) =>
            !/^[\p{L}\p{N}_. ()-]{1,180}$/u.test(name) ||
            /[. ]$/.test(name) ||
            /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])$/i.test(name.split('.')[0].trimEnd()),
        ) ||
      !Array.isArray(op.parameters) ||
      new Set(op.editableLiterals).size !== op.editableLiterals.length
    )
      throw Error('Review unsupported operator metadata in the local helper.');
    for (const parameter of op.editableLiterals) {
      const targets = op.parameters.filter((p: { name?: string }) => p?.name === parameter);
      if (
        !keys.includes(parameter) ||
        targets.length !== 1 ||
        targets[0].flags !== 0 ||
        !sha(targets[0].sha256)
      )
        throw Error('Regenerate this inventory with the current local helper.');
      if (fields.length >= 8192) throw Error('Choose a smaller network to review its fields.');
      fields.push({
        operator: op.path,
        type: op.type,
        parameter,
        recordSHA256: targets[0].sha256,
        min: op.type === 'TOP:displace' ? -1 : 0,
      });
    }
  }
  if (!fields.length)
    throw Error(
      'No eligible static visual parameters in this inventory. Check the operator and its connections in TouchDesigner.',
    );
  return { fields, displayed: data.operators.length, total: data.summary.operators as number };
}
export function visualPlan(inputSHA256: string, field: VisualControl, value: string) {
  if (!/^-?(?:0|1)(?:\.\d{1,12})?$/.test(value) || Number(value) < field.min || Number(value) > 1)
    throw Error('Enter a decimal from ' + field.min + ' to 1 with up to 12 decimal places.');
  const { operator, parameter, recordSHA256 } = field;
  return (
    JSON.stringify(
      { schema: 'open-ambilight/touch-literal/1', inputSHA256, operator, parameter, value, recordSHA256 },
      null,
      2,
    ) + '\n'
  );
}
export async function planFingerprint(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
