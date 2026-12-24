# Importing and exporting bigFS's W3D exchange: the GLB bigFS makes of a
# model, its sidecar JSON (<model>.json beside it) and its textures as PNG
# files. The import fills each material's and mesh's W3D settings from the
# sidecar and builds the previews; the export writes the settings into the
# GLB's extras, where bigFS reads them back. File > Import and File > Export
# offer both, and the bridge bigFS starts Blender with uses them.

import json
import os
import re

import bpy
from bpy_extras.io_utils import ExportHelper, ImportHelper

from . import helpers, preview
from .settings import load_material, load_mesh, write_extras

IMPORT_OPTIONS = {
    'import_pack_images': False,
    'merge_vertices': False,
    'import_shading': 'NORMALS',
    'bone_heuristic': 'TEMPERANCE',
    'guess_original_bind_pose': False,
    'import_scene_extras': True,
    'import_merge_material_slots': False,
}


def call_with_known_options(operator, **options):
    """Runs an operator with the options this Blender's version has, telling of the ones it lacks: the glTF add-on
    gains and renames options between versions"""
    known = set(operator.get_rna_type().properties.keys())
    missing = sorted(name for name in options if name not in known)
    if missing:
        print('bigFS: this Blender has no ' + operator.idname_py() + ' option ' + ', '.join(missing) + '; going on without')
    return operator(**{name: value for name, value in options.items() if name in known})


def read_sidecar(glb_path):
    """Reads the sidecar beside a GLB: <stem>.json, or None when there is none or it is not bigFS's"""
    path = os.path.splitext(glb_path)[0] + '.json'
    if not os.path.isfile(path):
        return None
    with open(path, encoding='utf-8') as file:
        sidecar = json.load(file)
    return sidecar if sidecar.get('format') == 'bigfs-w3d-gltf' else None


def tag_images(sidecar, folder):
    """Marks each image with the W3D texture it shows, loading those the GLB does not hold from the folder"""
    for texture, png in sidecar.get('images', {}).items():
        image = next((each for each in bpy.data.images if each.filepath and
                      os.path.basename(bpy.path.abspath(each.filepath)).lower() == png.lower()), None)
        path = os.path.join(folder, png)
        if image is None and os.path.isfile(path):
            image = bpy.data.images.load(path, check_existing=True)
        if image is not None:
            image[preview.TEXTURE_PROPERTY] = texture.lower()


def find_owner(material):
    return next((obj for obj in bpy.data.objects if obj.type == 'MESH' and material.name in obj.data.materials), None)


def load_settings(sidecar):
    """Fills every material's and mesh's W3D settings from the sidecar and builds the previews"""
    recorded = sidecar.get('materials', {})
    for material in bpy.data.materials:
        found = recorded.get(material.name) or recorded.get(re.sub(r'\.\d{3}$', '', material.name))
        if found is None:
            continue
        owner = find_owner(material)
        layers = [layer.name for layer in owner.data.uv_layers] if owner else []
        uv_maps = {}
        for index, recorded_pass in enumerate(found.get('passes', [])):
            first = int(recorded_pass.get('uv', 0))
            detail = recorded_pass.get('detail') or {}
            second = int(detail.get('uv', first))
            uv_maps[(index, 0)] = layers[first] if first < len(layers) else (layers[0] if layers else '')
            uv_maps[(index, 1)] = layers[second] if second < len(layers) else uv_maps[(index, 0)]
        has_colours = owner is not None and len(owner.data.color_attributes) > 0
        try:
            load_material(material, found, uv_maps, has_colours)
            preview.build_preview(material)
        except Exception as error:  # A material that cannot be read keeps what the importer made
            print('bigFS: the W3D settings of ' + material.name + ' could not be read: ' + str(error))
    meshes = {each.get('node'): each for each in sidecar.get('meshes', [])}
    for obj in bpy.data.objects:
        found = meshes.get(obj.name) or meshes.get(re.sub(r'\.\d{3}$', '', obj.name))
        if obj.type == 'MESH' and found is not None and found.get('settings'):
            load_mesh(obj, found['settings'])
            preview.show_mesh_settings(obj)


def import_exchange(glb_path, sidecar):
    """Imports a bigFS GLB with Blender's glTF importer and gives its materials and meshes their W3D settings"""
    result = call_with_known_options(bpy.ops.import_scene.gltf, filepath=glb_path, **IMPORT_OPTIONS)
    if 'FINISHED' not in result:
        raise RuntimeError('Blender could not import ' + os.path.basename(glb_path))
    for mesh in bpy.data.meshes:
        colours = getattr(mesh, 'color_attributes', None)
        if colours is not None and len(colours):
            # The exporter writes the active colour attribute as COLOR_0
            colours.active_color_index = 0
            colours.render_color_index = 0
    if sidecar is not None:
        tag_images(sidecar, os.path.dirname(glb_path))
        load_settings(sidecar)
    return result


EXPORT_OPTIONS = {
    'export_format': 'GLB',
    'export_yup': True,
    'export_apply': True,
    'export_extras': True,
    'export_texcoords': True,
    'export_normals': True,
    'export_tangents': False,
    'export_vertex_color': 'ACTIVE',
    'export_all_vertex_colors': True,
    'export_skins': True,
    'export_all_influences': False,
    'export_influence_nb': 4,
    'export_def_bones': False,
    'export_leaf_bone': False,
    'export_rest_position_armature': True,
    'export_animations': True,
    'export_animation_mode': 'ACTIONS',
    'export_force_sampling': True,
    'export_frame_step': 1,
    'export_optimize_animation_size': False,
    'export_anim_slide_to_zero': False,
    'export_reset_pose_bones': True,
    'export_morph': False,
    'export_cameras': False,
    'export_lights': False,
}


def export_exchange(path, **options):
    """Exports the scene as a GLB whose materials and mesh nodes carry their W3D settings in their extras"""
    remove = write_extras()
    restore_helpers = helpers.set_aside()
    try:
        return call_with_known_options(bpy.ops.export_scene.gltf, filepath=path, check_existing=False,
                                       **dict(EXPORT_OPTIONS, **options))
    finally:
        restore_helpers()
        remove()


class W3D_OT_import_exchange(bpy.types.Operator, ImportHelper):
    """Imports a model bigFS exported (a .glb with its .json sidecar beside it) with its W3D settings"""
    bl_idname = 'w3d.import_exchange'
    bl_label = 'Import bigFS W3D exchange'
    bl_options = {'REGISTER', 'UNDO'}
    filename_ext = '.glb'
    filter_glob: bpy.props.StringProperty(default='*.glb;*.gltf', options={'HIDDEN'})

    def execute(self, context):
        try:
            sidecar = read_sidecar(self.filepath)
            import_exchange(self.filepath, sidecar)
        except Exception as error:
            self.report({'ERROR'}, str(error))
            return {'CANCELLED'}
        if sidecar is None:
            self.report({'WARNING'}, 'No bigFS sidecar beside the file: imported without W3D settings')
        return {'FINISHED'}


class W3D_OT_export_exchange(bpy.types.Operator, ExportHelper):
    """Exports the scene as a .glb whose materials and meshes carry their W3D settings, for bigFS to convert to W3D"""
    bl_idname = 'w3d.export_exchange'
    bl_label = 'Export bigFS W3D exchange'
    filename_ext = '.glb'
    filter_glob: bpy.props.StringProperty(default='*.glb', options={'HIDDEN'})

    def execute(self, context):
        result = export_exchange(self.filepath, export_image_format='AUTO')
        return {'FINISHED'} if 'FINISHED' in result else {'CANCELLED'}


def draw_import(self, _context):
    self.layout.operator(W3D_OT_import_exchange.bl_idname, text='W3D model from bigFS (.glb)')


def draw_export(self, _context):
    self.layout.operator(W3D_OT_export_exchange.bl_idname, text='W3D model for bigFS (.glb)')


CLASSES = (W3D_OT_import_exchange, W3D_OT_export_exchange)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.TOPBAR_MT_file_import.append(draw_import)
    bpy.types.TOPBAR_MT_file_export.append(draw_export)


def unregister():
    bpy.types.TOPBAR_MT_file_export.remove(draw_export)
    bpy.types.TOPBAR_MT_file_import.remove(draw_import)
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
