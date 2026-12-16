"""Run the generated Text DAT locally against a simulated TouchDesigner API.

The input is always an internally generated Nightfall test table. No project
files, downloaded scripts, live devices or external network access are used.
"""
from contextlib import contextmanager
from pathlib import Path
import json
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace


ROOT = Path(__file__).resolve().parents[1]


def generate():
    js = r"""
import {createJiti} from 'jiti';
const jiti=createJiti(import.meta.url);
const {productionNightfall}=await jiti.import('./src/studio/nightfallRig.ts');
const {touchBridge}=await jiti.import('./src/studio/touchNative.ts');
const {exportTable,inspectTable}=await jiti.import('./src/studio/touchTable.ts');
const rig=productionNightfall(false,'redrocks');
const rows=new TextDecoder().decode(exportTable(rig)).slice(0,-1).split('\n');
const header=rows.shift();
const extra="'''); raise RuntimeError('not code') #";
const source=new TextEncoder().encode('\ufeff'+[header+'\tartist\tblank',...rows.reverse()
  .map(row=>row+'\t  雪 '+extra+'  \t')].join('\r\n'));
const tsv=inspectTable(rig,source).copy();
console.log(JSON.stringify({script:touchBridge(tsv),tsv:new TextDecoder('utf-8',{ignoreBOM:true}).decode(tsv)}));
"""
    result = subprocess.run(['node', '--input-type=module', '-e', js], cwd=ROOT,
                            capture_output=True, check=True, timeout=50)
    return json.loads(result.stdout)


class Dat:
    def __init__(self, owner, name):
        self.owner = owner
        self.name = name
        self.path = '/project1/' + name
        self.nodeX, self.nodeY = 10, 30
        self.storage = {}
        self.data = [['default']]

    def parent(self):
        return self.owner

    def clear(self):
        self.data.clear()

    def appendRows(self, rows):
        self.data.extend(row[:] for row in rows)
        if self.owner.corrupt:
            self.data[1][0] = 'unexpected'

    def rows(self):
        return [[SimpleNamespace(val=c) for c in row] for row in self.data]

    @property
    def numRows(self):
        return len(self.data)

    @property
    def numCols(self):
        return len(self.data[0])

    def fetch(self, key, default, search):
        assert not search
        return self.storage.get(key, default)

    def store(self, key, value):
        self.storage[key] = value

    def destroy(self):
        del self.owner.nodes[self.name]


class Comp:
    def __init__(self):
        self.nodes = {}
        self.corrupt = False

    def op(self, name):
        return self.nodes.get(name)

    def create(self, kind, name):
        assert kind == 'tableDAT'
        if name in self.nodes:
            name += '1'
        assert name not in self.nodes
        table = self.nodes[name] = Dat(self, name)
        return table


class UI:
    def __init__(self):
        self.path = None

    def chooseFile(self, load, fileTypes, title):
        assert not load and fileTypes == ['tsv'] and title
        return self.path


@contextmanager
def fails(error=ValueError):
    try:
        yield
    except error:
        return
    raise AssertionError('Expected ' + error.__name__)


def run(folder):
    fixture = generate()
    comp, ui = Comp(), UI()
    module = Dat(comp, 'oa_bridge')
    existing = comp.create('tableDAT', 'oa_cues')

    def load():
        # Only execute the fixed module produced from this script's own test case.
        namespace = {'me': module, 'ui': ui, 'project': SimpleNamespace(folder=folder)}
        exec(compile(fixture['script'], '<generated Text DAT>', 'exec'), namespace)
        return namespace['create_table'], namespace['export_table']

    create, export = load()
    assert list(comp.nodes) == ['oa_cues']
    with fails():
        export()
    comp.corrupt = True
    with fails():
        create()
    assert list(comp.nodes) == ['oa_cues'] and not module.storage
    comp.corrupt = False
    table = create()
    assert table.name == 'oa_cues1' and table.numRows == 33 and table.numCols == 11
    assert existing.data == [['default']]
    with fails():
        create()

    # Simulate reload by rebuilding both objects and the module namespace.
    saved = json.loads(json.dumps([module.storage, table.storage, table.data]))
    comp = Comp()
    module = Dat(comp, 'oa_bridge')
    table = comp.create('tableDAT', 'oa_cues1')
    module.storage, table.storage, table.data = saved
    create, export = load()
    assert export() is None
    ui.path = 'untouched.tsv'
    original = Path(export())
    assert original.read_bytes() == fixture['tsv'].encode()
    with fails(FileExistsError):
        export()
    ui.path = 'bad.py'
    with fails():
        export()
    ui.path = str(folder / 'edited.tsv')
    for col, bad in [(0, 'wrong id'), (1, '0'), (2, 'bad\ttab'), (4, 'line\nbreak')]:
        value = table.data[1][col]
        table.data[1][col] = bad
        with fails():
            export()
        table.data[1][col] = value
        assert not Path(ui.path).exists()
    name = table.data[1][2]
    table.data[1][2] = 'Écho 雪'
    edited = Path(export())
    assert edited.read_bytes() == fixture['tsv'].replace('\t' + name + '\t', '\tÉcho 雪\t', 1).encode()
    assert original.read_bytes() == fixture['tsv'].encode()
    print('Simulated TouchDesigner DAT passed. 32 cues, 11 columns, single-edit copy and exact unchanged bytes.')


if __name__ == '__main__':
    with TemporaryDirectory() as temp:
        run(Path(temp))
