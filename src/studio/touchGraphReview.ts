// The local helper owns expansion. Studio checks that a comparison names both
// files the operator selected. A matching digest cannot authenticate the helper.
const keys = [
  'operators', 'connections', 'parameters', 'customParameters',
  'exportReferences', 'unresolvedInputs', 'opaqueMembers', 'members',
] as const;
const categories = new Set([
  'operators', 'types', 'layouts', 'inputs', 'parameters', 'customParameters',
  'metadata', 'opaque', 'order',
]);

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
}

function totals(value: unknown, allowed: (key: string) => boolean) {
  if (!record(value)) throw Error('Missing graph counts.');
  let sum = 0;
  for (const [key, n] of Object.entries(value)) {
    if (!allowed(key) || !count(n) || !n) throw Error('Invalid graph counts.');
    sum += n;
  }
  return sum;
}

function summary(value: unknown) {
  if (!record(value)) throw Error('Missing graph counts.');
  const fields = keys.map(k => value[k]);
  if (!fields.every(count)) throw Error('Missing graph counts.');
  const [operators, connections, parameters, custom, exports, unresolved, opaque, members] = fields;
  if (!operators || members > 100_000 || operators + opaque > members ||
      connections + parameters + custom + exports > 500_000 || unresolved > connections ||
      totals(value.families, k => /^(?:[A-Z]{2,12}|unknown)$/.test(k)) !== operators)
    throw Error('Inconsistent graph counts.');
  return fields;
}

function dependencies(summary: Record<string, unknown>) {
  const files = summary.localDependencies;
  if (files === undefined) return;
  if (!record(files) || !count(files.present) || !count(files.missing) ||
      !count(files.unverified) || !count(summary.parameters) ||
      files.present + files.missing + files.unverified > summary.parameters)
    throw Error('Inconsistent local dependency counts.');
  return [files.present, files.missing, files.unverified];
}

function lines(value: unknown, limit: number): string[] {
  if (!Array.isArray(value) || value.length > limit ||
      value.some(line => typeof line !== 'string' || !line.trim() ||
        /[\x00-\x1f\x7f]/.test(line) || Array.from(line).length > 240))
    throw Error('Invalid graph report details.');
  return value;
}

export async function graphReview(source: string, files: File[]) {
  const json = files.find(f => /\.json$/i.test(f.name));
  const toe = files.find(f => /\.toe$/i.test(f.name));
  if (!json || !toe || files.length !== 2 || !json.size || json.size > 512 * 1024 ||
      !toe.size || toe.size > 128 * 1024 * 1024)
    throw Error('Choose the returned TOE up to 128 MiB and its comparison JSON together.');

  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await json.arrayBuffer()));
  } catch {
    throw Error('Choose a readable UTF-8 graph comparison JSON file.');
  }
  if (data?.schema !== 'open-ambilight/touch-graph-comparison/1' ||
      !/^[0-9a-f]{64}$/.test(source) || data.inputSHA256 !== source ||
      data.applicationOpened !== false || data.runtimeVerified !== false)
    throw Error('Use a local graph comparison for the selected original project.');

  const before = summary(data.summary), after = summary(data.returnedSummary);
  // The same TOE can be returned without its media. Keep the byte comparison
  // independent from local file availability in the two delivery directories.
  const originalFiles = dependencies(data.summary), returnedFiles = dependencies(data.returnedSummary);
  if (!!originalFiles !== !!returnedFiles)
    throw Error('Both projects need the same local dependency check.');
  const issues = lines(data.issues, 100), warnings = lines(data.warnings, 50);
  const differences = data.differences;
  if (!count(differences) || (data.identical && differences) ||
      totals(data.counts, k => categories.has(k)) !== differences ||
      issues.length !== Math.min(differences, 100) ||
      (!differences && (before.some((v, i) => v !== after[i]) ||
        Object.keys(data.summary.families).some(k => data.summary.families[k] !== data.returnedSummary.families[k]))))
    throw Error('Inconsistent graph comparison. Regenerate the report locally.');

  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await toe.arrayBuffer()));
  const actual = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  if (actual !== data.returnedSHA256 || data.identical !== (actual === source))
    throw Error('The returned TOE does not match the comparison fingerprint.');
  return { before, after, issues, warnings, count: differences, name: toe.name,
    ...(originalFiles && returnedFiles ? { files: { original: originalFiles, returned: returnedFiles } } : {}),
    hash: actual, identical: actual === source,
    planSHA256: data.operation === 'set-literal' && data.otherMembersPreserved === true &&
      data.orderVerified === true && differences === 1 && data.counts.parameters === 1 &&
      typeof data.planSHA256 === 'string' && /^[0-9a-f]{64}$/.test(data.planSHA256)
        ? data.planSHA256 as string : undefined };
}
