import type { EquipmentBody } from './equipment';
import { readEquipmentFiles } from './mvrArchive';
import { children, type readMvrDocument } from './mvr';
import { readEquipment } from './equipmentRead';

export type BodyLink = { studio?: boolean; source: string; rows: number[]; body: EquipmentBody };
export type BodyList = { profiles: BodyLink[]; warnings: string[] };

/** Decode a linked mode only once. Geometry failures are isolated from patch
 * review, and no split personality inherits one physical body per break. */
export function equipmentCatalog(bytes: Uint8Array, document: ReturnType<typeof readMvrDocument>): BodyList {
  const result: BodyList = { profiles: [], warnings: [] };
  const selections = new Map<string, { source: string; mode: string; rows: number[] }>();
  let split = false;
  for (const [row, { node, breakCount }] of document.objects.entries()) {
    if (breakCount !== 1) {
      split = true;
      continue;
    }
    const spec = children(node, 'GDTFSpec')[0]?.textContent?.trim();
    const mode = children(node, 'GDTFMode')[0]?.textContent?.trim();
    if (!spec || !mode) continue;
    const source = /\.gdtf$/i.test(spec) ? spec : spec + '.gdtf';
    const key = JSON.stringify([source, mode]);
    let sel = selections.get(key);
    if (!sel) selections.set(key, (sel = { source, mode, rows: [] }));
    sel.rows.push(row);
  }
  if (split) result.warnings.push('Split DMX breaks use standard Studio bodies.');
  if (!selections.size) return result;
  const wanted = [...selections.values()].sort((a, b) => b.rows.length - a.rows.length);
  const files = readEquipmentFiles(bytes, new Set(wanted.map((x) => x.source)));
  let triangles = 0,
    parts = 0,
    declarations = 0;
  for (const [index, { source, mode, rows }] of wanted.entries()) {
    try {
      if (index >= 64 || (declarations += files[source]?.length ?? 0) > 96 * 1024 * 1024) {
        result.warnings.push(
          'Remaining equipment uses standard shapes. Export fewer profiles for detailed review.',
        );
        break;
      }
      if (!Object.hasOwn(files, source)) throw Error('Missing embedded fixture file.');
      const body = readEquipment(files[source], mode);
      triangles += body.parts.reduce((n, p) => n + p.indices.length / 3, 0);
      parts += body.parts.length + body.beams.length;
      if (triangles > 180000 || parts > 8192) {
        result.warnings.push('The fixture model budget is full. Remaining equipment uses standard shapes.');
        break;
      }
      result.profiles.push({ source, rows, body, studio: document.studio });
    } catch (e) {
      result.warnings.push(
        source + ' · ' + (e instanceof Error ? e.message.slice(0, 256) : 'Unreadable fixture body.'),
      );
    }
  }
  return result;
}
