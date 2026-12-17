/** Studio's rectangular cabinet grid. A partial final row starts on the
 * same side as a complete row, leaving the unwired end of that row empty. */
export function matrixGrid(
  fixture: { ledCount: number; width: number; height: number },
  count = fixture.ledCount,
) {
  const columns = Math.max(
    2,
    Math.round(Math.sqrt(count * (fixture.width / Math.max(0.05, fixture.height)))),
  );
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

export function matrixColumn(i: number, columns: number) {
  return Math.floor(i / columns) % 2 ? columns - 1 - (i % columns) : i % columns;
}
