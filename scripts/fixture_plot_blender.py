"""Native Blender exercise, only for the generated 400-mount Nightfall fixture plot.
Run with an isolated bpy interpreter. This starts with an empty process-local scene.
"""
import argparse
from pathlib import Path
import json
import sys

def run(folder):
    import bpy
    if not bpy.app.background:
        raise RuntimeError("Use a separate background Blender process with no open project.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    source = folder / 'main.glb'
    assert bpy.ops.import_scene.gltf(filepath=str(source)) == {'FINISHED'}
    def mounts():
        result = [o for o in bpy.context.scene.objects if o.get('oaMount')]
        assert len({o['oaMount'] for o in result}) == len(result) == 400
        assert all(o.type == 'MESH' and len(o.data.polygons) for o in result)
        assert len({o['oaRig'] for o in result}) == 1
        assert len([o for o in bpy.context.scene.objects if o.get('oaFrame')]) == 1
        return sorted(result, key=lambda o: o.name)
    def write(name, tagged=True):
        output = folder / (name + '.glb')
        assert bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB', export_extras=tagged,
                                         export_yup=True, export_animations=False) == {'FINISHED'}
    def positions():
        bpy.context.view_layer.update()
        return {o['oaMount']: list(o.matrix_world.translation) for o in mounts()}

    baseline = positions()
    native = folder / 'Nightfall.blend'
    assert bpy.ops.wm.save_as_mainfile(filepath=str(native), check_existing=False) == {'FINISHED'}
    assert bpy.ops.wm.open_mainfile(filepath=str(native), load_ui=False, use_scripts=False) == {'FINISHED'}
    assert positions() == baseline
    write('identity')
    write('stripped', False)
    first = mounts()[0]
    first.name = 'Design check'
    first.location.x += .25
    first.location.y += .12
    first.location.z += .15
    write('one')
    first.location = baseline[first['oaMount']]
    # Move each mount 10, 20 and 30 mm toward the center of this 34 × 20 × 14 m venue.
    for obj in mounts():
        for axis, center in enumerate((17, 10, 7)):
            obj.location[axis] += (.01, .02, .03)[axis] * (1 if obj.location[axis] < center else -1)
    write('all')
    report = dict(blender=bpy.app.version_string, before=baseline, after=positions())
    (folder / 'positions.json').write_text(json.dumps(report, indent=2), encoding='utf8')
    print('Blender', report['blender'], len(baseline), 'mounts, native save and reopen, four GLBs')

if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Assertions required.')
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else None)
    run(args.folder.resolve())
