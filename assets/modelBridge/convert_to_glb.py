# bigFS's model converter: turns a model made in Blender, or one Blender
# imports, into the GLB bigFS converts to W3D. bigFS runs it as
#
#   blender --background --factory-startup [model.blend] --python convert_to_glb.py
#           -- --input <model> --output <file.glb> --marker <file.json>
#
# A .blend opens as Blender's file; an FBX, OBJ, glTF or Collada file is
# imported into an empty scene. The bigFS W3D add-on beside this script then
# gives every material and mesh without W3D settings settings taken from how
# it looks (base colour texture and colour, emission as glow, alpha as
# opacity and blend), keeps those made in the
# W3D panels, and exports the scene as a GLB with its images inside and the
# settings in its extras. The marker says what happened, for bigFS to report.

import argparse
import json
import os
import sys
import traceback

import bpy

ADDON_FOLDER = os.path.dirname(os.path.abspath(__file__))
IMPORTERS = {
    '.fbx': lambda path: bpy.ops.import_scene.fbx(filepath=path),
    '.obj': lambda path: bpy.ops.wm.obj_import(filepath=path),
    '.glb': lambda path: bpy.ops.import_scene.gltf(filepath=path),
    '.gltf': lambda path: bpy.ops.import_scene.gltf(filepath=path),
    '.dae': lambda path: bpy.ops.wm.collada_import(filepath=path),
}


def read_arguments():
    parser = argparse.ArgumentParser(prog='convert_to_glb.py')
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--marker', required=True)
    rest = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return parser.parse_args(rest)


def load_addon():
    if ADDON_FOLDER not in sys.path:
        sys.path.insert(0, ADDON_FOLDER)
    import bigfs_w3d
    bigfs_w3d.register()
    return bigfs_w3d


def give_settings(addon):
    """Gives every material a mesh draws, and every mesh, W3D settings unless it has them; gives what was done"""
    materials = 0
    meshes = 0
    used = {material for obj in bpy.data.objects if obj.type == 'MESH' for material in obj.data.materials if material}
    for material in used:
        if not material.w3d.is_w3d:
            addon.settings.settings_from_look(material)
            materials += 1
    for obj in bpy.data.objects:
        if obj.type == 'MESH' and not obj.w3d.is_w3d:
            addon.settings.give_mesh_settings(obj)
            meshes += 1
    return materials, meshes


def main():
    args = read_arguments()
    marker = {'ok': False}
    try:
        extension = os.path.splitext(args.input)[1].lower()
        if extension != '.blend':
            importer = IMPORTERS.get(extension)
            if importer is None:
                raise RuntimeError('Blender has no importer for ' + extension + ' files')
            bpy.ops.wm.read_factory_settings(use_empty=True)
            if 'FINISHED' not in importer(args.input):
                raise RuntimeError('Blender could not import ' + os.path.basename(args.input))
        addon = load_addon()
        materials, meshes = give_settings(addon)
        # Images the .blend names by a path relative to it are found from its folder
        for image in bpy.data.images:
            if image.source == 'FILE' and image.packed_file is None and image.filepath:
                path = bpy.path.abspath(image.filepath)
                if not os.path.isfile(path):
                    marker.setdefault('missingImages', []).append(image.name)
        result = addon.exchange.export_exchange(args.output, export_image_format='AUTO')
        if 'FINISHED' not in result:
            raise RuntimeError('Blender could not export the scene')
        marker = {
            'ok': True,
            'materialsFromLook': materials,
            'meshesGiven': meshes,
            'actions': len(bpy.data.actions),
            'frameRate': bpy.context.scene.render.fps / bpy.context.scene.render.fps_base,
            'missingImages': marker.get('missingImages', []),
        }
    except Exception:
        marker = {'ok': False, 'error': traceback.format_exc(limit=4)}
    with open(args.marker, 'w', encoding='utf-8') as file:
        json.dump(marker, file)


main()
