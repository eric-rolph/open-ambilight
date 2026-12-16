/**
 * Explicitly invoked Text DAT module. Only the fixed Python program runs.
 * Treat every cell, header and extension column as opaque UTF-8 TSV data.
 */
export function touchBridge(tsv: Uint8Array): string {
  if (!tsv.length || tsv.length > 4 * 1024 * 1024) throw Error('Choose a cue table up to 4 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(tsv);
  const separator = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = (text.endsWith(separator) ? text.slice(0, -separator.length) : text).split(separator, 514);
  const header = rows[0].split('\t', 129);
  if (
    rows.length < 2 ||
    rows.length > 513 ||
    header.length > 128 ||
    header.some((c) => !c.trim()) ||
    new Set(header).size !== header.length ||
    ['cue_id', 'cue', 'cue_name', 'start_s'].some((c) => !header.includes(c))
  )
    throw Error('Choose a reviewed Studio cue TSV with unique columns and 1–512 cues.');
  const seen = new Set<string>(),
    ordinals = new Set<string>();
  const id = header.indexOf('cue_id'),
    number = header.indexOf('cue');
  for (const [i, row] of rows.entries()) {
    const cells = row.split('\t', header.length + 1);
    if (
      cells.length !== header.length ||
      /[\u0000-\u0008\u000a-\u001f\u007f\u0085\u2028\u2029\ufeff\ud800-\udfff]/u.test(row)
    )
      throw Error('Check column count and control characters in row ' + (i + 1) + '.');
    if (!i) continue;
    const key = cells[id],
      n = cells[number];
    if (!key || !/^[1-9]\d{0,2}$/.test(n) || Number(n) >= rows.length || seen.has(key) || ordinals.has(n))
      throw Error('Choose a table with unique cue IDs and numbers from this show.');
    seen.add(key);
    ordinals.add(n);
  }

  // Aligned chunks bound the spread and keep the generated module legible.
  const lines: string[] = [];
  for (let i = 0; i < tsv.length; i += 900)
    lines.push("    b'" + btoa(String.fromCharCode(...tsv.subarray(i, i + 900))) + "'");
  return String.raw`# Open Ambilight | TouchDesigner Python Text DAT | offline cue table v1
# Place this module in a Text DAT named oa_bridge in /project1.
# Python Textport: op('/project1/oa_bridge').module.create_table()
# Save As a new .toe. Close and reopen that project, then run:
# op('/project1/oa_bridge').module.export_table()
# Read the commands below before use. The encoded block is TSV data only.
import base64
import hashlib
from pathlib import Path

_LINK = 'open_ambilight_cue_table_v1'
_SOURCE = 'open_ambilight_source_v1'


def _original():
    raw = base64.b64decode(_PAYLOAD, validate=True)
    text = raw.decode('utf-8-sig')
    sep = '\r\n' if '\r\n' in text else '\n'
    end = text.endswith(sep)
    rows = [line.split('\t') for line in (text[:-len(sep)] if end else text).split(sep)]
    return rows, sep, end, raw.startswith(b'\xef\xbb\xbf'), hashlib.sha256(raw).hexdigest()


def _rows(table):
    return [[cell.val for cell in row] for row in table.rows()]


def create_table():
    """Make one disconnected, editable Table DAT next to this module."""
    rows, _, _, _, fingerprint = _original()
    if me.fetch(_LINK, None, search=False) is not None:
        raise ValueError('Already linked. Use export_table() or place the module in a fresh Text DAT.')
    table = me.parent().create('tableDAT', 'oa_cues')
    try:
        table.nodeX, table.nodeY = me.nodeX + 220, me.nodeY
        table.clear()
        table.appendRows(rows)
        if _rows(table) != rows:
            raise ValueError('TouchDesigner changed one or more cells during creation.')
        table.store(_SOURCE, fingerprint)
        me.store(_LINK, table.name)
    except Exception:
        table.destroy()
        raise
    print('Created', table.path, 'with', len(rows) - 1, 'cues. Save a project copy and reload it.')
    return table


def export_table():
    """Read the live Table DAT, preserving the original file conventions."""
    original, sep, end, bom, fingerprint = _original()
    name = me.fetch(_LINK, None, search=False)
    if not isinstance(name, str) or not name.startswith('oa_cues') or not name.isidentifier():
        raise ValueError('Create the table before exporting.')
    table = me.parent().op(name)
    if table is None or table.fetch(_SOURCE, None, search=False) != fingerprint:
        raise ValueError('Missing or mismatched table. Restore its saved name and parent.')
    if table.numRows != len(original) or table.numCols != len(original[0]):
        raise ValueError('Restore the original number of cues and columns.')
    rows = _rows(table)
    if rows[0] != original[0]:
        raise ValueError('Restore the original column names and order.')
    for row in rows:
        for value in row:
            if any(ord(c) < 32 or c in '\x7f\x85\u2028\u2029\ufeff' for c in value):
                raise ValueError('Table cells must be single-line text without tabs or control characters.')
    key, number = rows[0].index('cue_id'), rows[0].index('cue')
    def bindings(data):
        return sorted((row[key], row[number]) for row in data[1:])
    if bindings(rows) != bindings(original):
        raise ValueError('Restore the original cue IDs and numbers.')
    text = sep.join('\t'.join(row) for row in rows) + (sep if end else '')
    data = text.encode('utf-8-sig' if bom else 'utf-8')
    if len(data) > 4 * 1024 * 1024:
        raise ValueError('The edited table exceeds 4 MiB.')
    path = ui.chooseFile(load=False, fileTypes=['tsv'], title='Save a NEW Open Ambilight cue table')
    if not path:
        return
    dest = Path(path)
    if not dest.is_absolute():
        dest = Path(project.folder) / dest
    if dest.suffix.lower() != '.tsv':
        raise ValueError('Choose a new file ending in .tsv.')
    with dest.open('xb') as out:
        out.write(data)
    print('Saved', dest, 'from', table.path, '-', 'unchanged' if rows == original else 'edited')
    return str(dest)


_PAYLOAD = (
${lines.join('\n')}
)
`;
}
