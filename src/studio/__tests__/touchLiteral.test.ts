import { expect, it } from 'vitest';
import { visualInventory, visualPlan, planFingerprint } from '../touchLiteral';
const source = 'a'.repeat(64);
const record = { name: 'displaceweight1', sha256: 'b'.repeat(64), flags: 0 };
const node = {
  type: 'TOP:displace',
  path: '/project1/warp',
  exports: [],
  editableLiterals: [record.name],
  parameters: [record],
};
function file(operators: unknown[]) {
  return new File(
    [
      JSON.stringify({
        schema: 'open-ambilight/touch-graph/1',
        applicationOpened: false,
        runtimeVerified: false,
        inputSHA256: source,
        summary: { operators: operators.length },
        operators,
      }),
    ],
    'visual.json',
  );
}
it('binds a single visual edit to its project, operator and record without copying other fields', async () => {
  const { fields } = await visualInventory(source, file([node]));
  expect(
    (await visualInventory(source, file([{ ...node, path: '/project1/Façade (1)' }]))).fields[0].operator,
  ).toBe('/project1/Façade (1)');
  const text = visualPlan(source, fields[0], '-0.875');
  expect(JSON.parse(text)).toEqual({
    schema: 'open-ambilight/touch-literal/1',
    operator: node.path,
    parameter: record.name,
    value: '-0.875',
    inputSHA256: source,
    recordSHA256: record.sha256,
  });
  expect(await planFingerprint(text)).not.toEqual(await planFingerprint(text.trim()));
  for (const bad of ['2', '1.1', '0e1', '0.1234567890123', '-1.2', ''])
    expect(() => visualPlan(source, fields[0], bad)).toThrow();
});
it('rejects mismatched projects, duplicate records, active flags and unknown inputs', async () => {
  await expect(visualInventory('c'.repeat(64), file([node]))).rejects.toThrow();
  for (const nodes of [
    [node, node],
    [{ ...node, type: 'DAT:text' }],
    [{ ...node, path: '/../bad' }],
    [{ ...node, parameters: [record, record] }],
    [{ ...node, parameters: [{ ...record, flags: 49 }] }],
    [{ ...node, exports: ['/project1/external'] }],
    [{ ...node, editableLiterals: ['code'] }],
    [],
  ])
    await expect(visualInventory(source, file(nodes))).rejects.toThrow();
});
