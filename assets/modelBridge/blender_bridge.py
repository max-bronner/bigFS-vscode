# bigFS bridge for editing a W3D model in Blender. bigFS converts the model,
# its skeleton and clips into glTF 2.0 (a GLB) with a JSON sidecar and the
# textures as PNG files beside it, and starts Blender with:
#
#   blender --python blender_bridge.py -- --work <dir> --glb <file.glb>
#           --sidecar <file.json> [--mod <path>] [--game-path <path>]
#           [--batch] [--edit <script.py>]
#
# The script uses only Blender's own glTF importer and exporter, no add-on.
# It imports the GLB, builds the parts of each material glTF has no place for
# from the sidecar (detail textures, vertex colours, additive and unlit
# passes), reads the textures from the work folder's PNGs (a .blend saved
# anywhere else gets them packed into it), makes each clip an action of
# its own with the idle clip playing, shows the textures in every 3D view,
# adds a bigFS tab to the 3D view's sidebar, and saves the scene as
# <work>/<model>.blend. On every save of that file, never of another .blend,
# it writes the textures painted in Blender back to their PNG files and
# exports the scene again as <work>/out/<model>-<sequence>.glb, carrying only
# the actions changed since they were last exported. After each export it
# writes <work>/out/done, a JSON list of the files written and of the actions
# left out with the export that last carried each, which bigFS reads and
# removes; errors go into the same marker. bigFS takes each export as an
# edit of the model open in VS Code and saves it there at once, writing it
# into the mod; undoing it there steps back. --batch imports, runs --edit
# if given, exports once and quits, which is how bigFS's own checks drive
# Blender without a window.

import argparse
import json
import math
import os
import re
import runpy
import sys
import traceback

import bpy
from bpy.app.handlers import persistent

CLIP_PROPERTY = 'bigfs_clip'
IMAGE_PROPERTY = 'bigfs_png'
HOUSE_COLOUR_PROPERTY = 'bigfs_house_colour'
MISSING_PROPERTY = 'bigfs_missing_textures'
HELP = 'Z: Material Preview shows the textures · Space plays · middle mouse orbits · wheel zooms'


def read_arguments():
    parser = argparse.ArgumentParser(prog='blender_bridge.py')
    parser.add_argument('--work', required=True)
    parser.add_argument('--glb', required=True)
    parser.add_argument('--sidecar', required=True)
    parser.add_argument('--mod', default='')
    parser.add_argument('--game-path', default='')
    parser.add_argument('--batch', action='store_true')
    parser.add_argument('--edit')
    rest = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return parser.parse_args(rest)


ARGS = read_arguments()
OUT = os.path.join(ARGS.work, 'out')
STEM = os.path.splitext(os.path.basename(ARGS.glb))[0]
BLEND = os.path.join(ARGS.work, STEM + '.blend')
DONE = os.path.join(OUT, 'done')
# bigFS asks for every action again when it lacks one an export left out
RESEND = os.path.join(OUT, 'resend')
STATE = {'sequence': 0, 'quiet': True, 'pending': False, 'exporting': False, 'time_base': 30, 'model': STEM + '.w3d'}


def write_marker(files, error=None, unchanged=None):
    payload = {'sequence': STATE['sequence'], 'files': files}
    if unchanged:
        payload['unchanged'] = unchanged
    if error:
        payload['error'] = error
    os.makedirs(OUT, exist_ok=True)
    temp = os.path.join(OUT, 'done.tmp')
    with open(temp, 'w', encoding='utf-8') as file:
        json.dump(payload, file)
    os.replace(temp, os.path.join(OUT, 'done'))


def quit_soon():
    if not bpy.app.background:
        bpy.app.timers.register(lambda: bpy.ops.wm.quit_blender() and None, first_interval=0.2)


def fail(code, message):
    write_marker([], {'code': code, 'message': message})
    if ARGS.batch:
        quit_soon()


def call_with_known_options(operator, **options):
    """Runs an operator with the options this Blender's version has, telling of
    the ones it lacks: the glTF add-on gains and renames options between versions"""
    known = set(operator.get_rna_type().properties.keys())
    missing = sorted(name for name in options if name not in known)
    if missing:
        print('bigFS: this Blender has no ' + operator.idname_py() + ' option ' + ', '.join(missing) + '; going on without')
    return operator(**{name: value for name, value in options.items() if name in known})


def read_sidecar():
    with open(ARGS.sidecar, encoding='utf-8') as file:
        return json.load(file)


# Actions

def find_clip_actions(names):
    """Pairs each clip with its action, each action taken once: by the clip's own
    name first, then by the names the importer gives on a collision, the clip's
    name with an object's name or a number after it, never a longer clip name"""
    found = {}
    taken = set()
    for name in names:
        action = bpy.data.actions.get(name)
        if action is not None and action.name not in taken:
            found[name] = action
            taken.add(action.name)
    object_names = {obj.name for obj in bpy.data.objects}
    for name in names:
        if name in found:
            continue
        for action in bpy.data.actions:
            rest = action.name[len(name):] if action.name.startswith(name) else None
            if action.name in taken or not rest or action.name in names:
                continue
            if re.fullmatch(r'\.\d{3}', rest) or (rest[0] == '_' and rest[1:] in object_names):
                found[name] = action
                taken.add(action.name)
                break
    return found


def keep_clips_as_actions(sidecar):
    """Names every clip's action after it, keeps it with a fake user and fixes its frame range to the clip's frames"""
    clips = sidecar.get('clips', [])
    actions = find_clip_actions([clip['animation'] for clip in clips])
    for clip in clips:
        name = clip['animation']
        action = actions.get(name)
        if action is None:
            continue
        action.name = name
        action.use_fake_user = True
        action[CLIP_PROPERTY] = name
        # Keys land on whole frames, and the range is the clip's own, so the exporter samples the same frames back
        for curve in list_fcurves(action):
            for point in curve.keyframe_points:
                frame = round(point.co[0])
                shift = frame - point.co[0]
                point.co[0] = frame
                point.handle_left[0] += shift
                point.handle_right[0] += shift
        action.use_frame_range = True
        action.frame_start = 0
        action.frame_end = max(0, int(clip.get('frameCount', 1)) - 1)


def list_fcurves(action):
    fcurves = getattr(action, 'fcurves', None)
    if fcurves is not None:
        return list(fcurves)
    # Blender 4.4 and later keep a layered action's curves in channel bags
    curves = []
    for layer in getattr(action, 'layers', []):
        for strip in layer.strips:
            for bag in getattr(strip, 'channelbags', []):
                curves.extend(bag.fcurves)
    return curves


def list_clip_users(action):
    """Lists the objects a clip moves: those the importer gave it as their action or in an NLA strip"""
    users = []
    for obj in bpy.data.objects:
        data = obj.animation_data
        if data is None:
            continue
        stashed = any(strip.action == action for track in data.nla_tracks for strip in track.strips)
        if data.action == action or stashed:
            users.append(obj)
    return users


def assign_action(obj, action):
    """Makes an action the one an object plays, with the slot made for that object when the action has slots"""
    data = obj.animation_data or obj.animation_data_create()
    data.action = action
    if hasattr(data, 'action_slot') and data.action_slot is None:
        slots = list(getattr(data, 'action_suitable_slots', [])) or list(getattr(action, 'slots', []))
        if slots:
            data.action_slot = slots[0]


def play_clip(scene, name):
    """Makes a clip the one playing: its action on every object it moves, and the scene's frame range its frames"""
    action = bpy.data.actions.get(name)
    if action is None:
        return
    for obj in list_clip_users(action):
        assign_action(obj, action)
    scene.frame_start = 0
    scene.frame_end = max(0, int(action.frame_end))
    scene.frame_set(0)


def pick_first_clip(clips):
    """Picks the clip that plays first: the first idle clip, named with IDL after an underscore, else the first clip"""
    for index, clip in enumerate(clips):
        if re.search(r'(^|_)IDL', clip['animation'], re.IGNORECASE):
            return index
    return 0


# Materials

def find_input(node, name, kind=None):
    return next((socket for socket in node.inputs if socket.name == name and (kind is None or socket.type == kind)), None)


def find_output(node, kind):
    return next((socket for socket in node.outputs if socket.type == kind), None)


def add_mix(tree, blend_type, colour_a, colour_b, factor=1.0):
    """Adds a colour mix of two sockets or values, giving its result socket"""
    mix = tree.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = blend_type
    mix.clamp_result = True
    for socket, value in ((find_input(mix, 'A', 'RGBA'), colour_a), (find_input(mix, 'B', 'RGBA'), colour_b)):
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, socket)
        else:
            socket.default_value = value
    factor_socket = find_input(mix, 'Factor', 'VALUE')
    if isinstance(factor, bpy.types.NodeSocket):
        tree.links.new(factor, factor_socket)
    else:
        factor_socket.default_value = factor
    return find_output(mix, 'RGBA')


def add_math(tree, operation, value_a, value_b):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = operation
    for socket, value in zip(node.inputs, (value_a, value_b)):
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, socket)
        else:
            socket.default_value = value
    return node.outputs[0]


def load_image(name):
    """Loads one of the PNG files beside the GLB, the same image each time it is named"""
    path = os.path.join(ARGS.work, name)
    if not os.path.isfile(path):
        return None
    image = bpy.data.images.load(path, check_existing=True)
    image[IMAGE_PROPERTY] = path
    return image


def add_image(tree, name, uv_name):
    """Adds an image texture node reading the given UV map, giving the node"""
    image = load_image(name)
    if image is None:
        return None
    node = tree.nodes.new('ShaderNodeTexImage')
    node.image = image
    if uv_name:
        uv = tree.nodes.new('ShaderNodeUVMap')
        uv.uv_map = uv_name
        tree.links.new(uv.outputs['UV'], node.inputs['Vector'])
    return node


def colour_of(socket_owner, name):
    """Gives what feeds a colour input: the linked socket, or its value"""
    socket = find_input(socket_owner, name)
    return socket.links[0].from_socket if socket.is_linked else tuple(socket.default_value)


def feed(tree, node, name, value):
    socket = find_input(node, name)
    if isinstance(value, bpy.types.NodeSocket):
        tree.links.new(value, socket)
    else:
        socket.default_value = value


# DetailColorFuncType: how the second stage's colour meets the first's, as a mix and its factor
DETAIL_COLOUR_MIXES = {1: ('MIX', 1.0), 2: ('MULTIPLY', 1.0), 4: ('ADD', 1.0), 5: ('SUBTRACT', 1.0),
                       9: ('LINEAR_LIGHT', 0.5), 10: ('LINEAR_LIGHT', 0.5), 11: ('MULTIPLY', 1.0), 12: ('ADD', 1.0)}
ADDITIVE_BLENDS = {'additive', 'addScaledByAlpha', 'addScaledByColor', 'addInverseScaledByColor'}


def apply_detail(tree, base, detail, uv_names, base_alpha):
    node = add_image(tree, detail['image'], uv_names.get(detail['uv']))
    if node is None:
        return base
    function = detail['colour']
    colour = node.outputs['Color']
    if function == 3:
        return add_mix(tree, 'MULTIPLY', base, add_mix(tree, 'SUBTRACT', (1, 1, 1, 1), colour))
    if function == 6:
        return add_mix(tree, 'SUBTRACT', colour, base)
    if function == 7:
        return add_mix(tree, 'MIX', colour, base, base_alpha if base_alpha is not None else 1.0)
    if function == 8:
        return add_mix(tree, 'MIX', base, colour, node.outputs['Alpha'])
    blend, factor = DETAIL_COLOUR_MIXES.get(function, ('MULTIPLY', 1.0))
    result = add_mix(tree, blend, base, colour, factor)
    if function in (10, 11):
        result = add_mix(tree, 'MULTIPLY', result, (2, 2, 2, 1))
    return result


def build_material(material, recorded, uv_names, colour_name):
    """Builds what the game draws a material with on top of what the importer made from glTF:
    the first pass's detail texture, vertex colours, doubling, highlight and unlit or additive
    surface, then the passes after it"""
    tree = material.node_tree
    principled = next((node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED'), None)
    output = next((node for node in tree.nodes if node.type == 'OUTPUT_MATERIAL' and node.is_active_output), None)
    passes = recorded.get('passes', [])
    if principled is None or output is None or not passes:
        return
    first = passes[0]
    base = colour_of(principled, 'Base Color')
    alpha_socket = find_input(principled, 'Alpha')
    base_alpha = alpha_socket.links[0].from_socket if alpha_socket.is_linked else None

    if first.get('detail'):
        base = apply_detail(tree, base, first['detail'], uv_names, base_alpha)
    if first.get('hasVertexColours') and colour_name:
        colours = tree.nodes.new('ShaderNodeVertexColor')
        colours.layer_name = colour_name
        base = add_mix(tree, 'MULTIPLY', base, colours.outputs['Color'])
        if first['blend'] == 'alpha' or first['alphaTest']:
            alpha = base_alpha if base_alpha is not None else alpha_socket.default_value
            base_alpha = add_math(tree, 'MULTIPLY', alpha, colours.outputs['Alpha'])
            tree.links.new(base_alpha, alpha_socket)
    if first.get('modulate2x'):
        base = add_mix(tree, 'MULTIPLY', base, (2, 2, 2, 1))
    for later in passes[1:]:
        if later['blend'] == 'multiply' and later.get('image'):
            node = add_image(tree, later['image'], uv_names.get(later.get('uv', 0)))
            if node is not None:
                base = add_mix(tree, 'MULTIPLY', base, node.outputs['Color'])
    feed(tree, principled, 'Base Color', base)

    specular = first.get('specular', [0, 0, 0])
    if any(specular):
        feed(tree, principled, 'Specular Tint', (*specular, 1))
        feed(tree, principled, 'Specular IOR Level', 1.0)
        feed(tree, principled, 'Roughness', min(1.0, max(0.05, math.sqrt(2.0 / (float(first.get('shininess', 1)) + 2.0)))))
    else:
        # The game's fixed-function lighting has no highlight
        feed(tree, principled, 'Specular IOR Level', 0.0)

    surface = output.inputs['Surface'].links[0].from_socket if output.inputs['Surface'].is_linked else None
    if first.get('unlit') or first['blend'] in ADDITIVE_BLENDS or first['blend'] == 'multiply':
        emission = tree.nodes.new('ShaderNodeEmission')
        feed(tree, emission, 'Color', base)
        transparent = tree.nodes.new('ShaderNodeBsdfTransparent')
        if first['blend'] in ADDITIVE_BLENDS:
            if first['blend'] == 'addScaledByAlpha' and base_alpha is not None:
                feed(tree, emission, 'Strength', base_alpha)
            add = tree.nodes.new('ShaderNodeAddShader')
            tree.links.new(transparent.outputs[0], add.inputs[0])
            tree.links.new(emission.outputs[0], add.inputs[1])
            surface = add.outputs[0]
        elif first['blend'] == 'multiply':
            feed(tree, transparent, 'Color', base)
            surface = transparent.outputs[0]
        else:
            mix = tree.nodes.new('ShaderNodeMixShader')
            if base_alpha is not None and first['blend'] == 'alpha':
                tree.links.new(base_alpha, mix.inputs[0])
            else:
                mix.inputs[0].default_value = 1.0
            tree.links.new(transparent.outputs[0], mix.inputs[1])
            tree.links.new(emission.outputs[0], mix.inputs[2])
            surface = mix.outputs[0]
        material.surface_render_method = 'BLENDED'
    for later in passes[1:]:
        if later['blend'] == 'multiply' or not later.get('image') or surface is None:
            continue
        node = add_image(tree, later['image'], uv_names.get(later.get('uv', 0)))
        if node is None:
            continue
        if later['blend'] in ADDITIVE_BLENDS:
            glow = tree.nodes.new('ShaderNodeEmission')
            tree.links.new(node.outputs['Color'], glow.inputs['Color'])
            add = tree.nodes.new('ShaderNodeAddShader')
            tree.links.new(surface, add.inputs[0])
            tree.links.new(glow.outputs[0], add.inputs[1])
            surface = add.outputs[0]
        elif later['blend'] == 'alpha':
            over = tree.nodes.new('ShaderNodeBsdfDiffuse')
            tree.links.new(node.outputs['Color'], over.inputs['Color'])
            mix = tree.nodes.new('ShaderNodeMixShader')
            tree.links.new(node.outputs['Alpha'], mix.inputs[0])
            tree.links.new(surface, mix.inputs[1])
            tree.links.new(over.outputs[0], mix.inputs[2])
            surface = mix.outputs[0]
    if surface is not None:
        tree.links.new(surface, output.inputs['Surface'])
    material[HOUSE_COLOUR_PROPERTY] = any(each.get('isHouseColourable') for each in passes)
    missing = sorted({name for each in passes for name in each.get('missing', [])})
    if missing:
        material[MISSING_PROPERTY] = ', '.join(missing)


def find_material_owner(material):
    return next((obj for obj in bpy.data.objects if obj.type == 'MESH' and material.name in obj.data.materials), None)


def build_materials(sidecar):
    recorded = sidecar.get('materials', {})
    for material in bpy.data.materials:
        found = recorded.get(material.name) or recorded.get(re.sub(r'\.\d{3}$', '', material.name))
        if found is None or material.node_tree is None:
            continue
        owner = find_material_owner(material)
        uv_names = dict(enumerate(layer.name for layer in owner.data.uv_layers)) if owner else {}
        colours = owner.data.color_attributes if owner else []
        try:
            build_material(material, found, uv_names, colours[0].name if len(colours) else '')
        except Exception:  # A material that cannot be built shows as the importer made it
            print('bigFS: the material ' + material.name + ' is shown as glTF has it: ' + traceback.format_exc(limit=2))


def is_same_path(a, b):
    return os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))


def mark_work_images():
    """Marks each texture read from the work folder with its PNG file, where bigFS looks for edited textures; the
    textures stay there rather than packed into the .blend, which lives only as long as the work folder"""
    for image in bpy.data.images:
        if image.source != 'FILE' or image.packed_file is not None or not image.filepath:
            continue
        path = bpy.path.abspath(image.filepath)
        if is_same_path(os.path.dirname(path), ARGS.work):
            image[IMAGE_PROPERTY] = path


@persistent
def pack_images_elsewhere(filepath, *_rest):
    """Packs the work folder's textures into a .blend saved anywhere else, so it opens with them once the work folder
    is gone"""
    if STATE['quiet'] or not isinstance(filepath, str) or not filepath or is_work_file(filepath):
        return
    for image in bpy.data.images:
        if image.get(IMAGE_PROPERTY) and image.packed_file is None:
            try:
                image.pack()
            except RuntimeError:
                print('bigFS: ' + image.name + ' could not be packed')


@persistent
def write_painted_images(filepath, *_rest):
    """Writes each texture painted in Blender back to its PNG file before the save, where bigFS looks for edited
    textures; an image that is that file is saved in place, so it is written again only when painted again"""
    if STATE['quiet'] or not is_work_file(filepath):
        return
    for image in bpy.data.images:
        path = image.get(IMAGE_PROPERTY)
        if not path or not image.is_dirty:
            continue
        try:
            if image.packed_file is None and image.filepath and is_same_path(bpy.path.abspath(image.filepath), path):
                image.save()
            else:
                image.save(filepath=path, save_copy=True)
                if image.packed_file is not None:
                    image.pack()
        except RuntimeError:
            print('bigFS: ' + image.name + ' could not be written to ' + path)


# Import

def make_colors_active():
    """Makes each mesh's first colour attribute the active one, which the exporter writes as COLOR_0"""
    for mesh in bpy.data.meshes:
        colors = getattr(mesh, 'color_attributes', None)
        if colors is not None and len(colors):
            colors.active_color_index = 0
            colors.render_color_index = 0


def import_glb(sidecar):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    scene = bpy.context.scene
    # The importer turns seconds into frames at the scene's rate; the GLB counts its frames at timeBase
    STATE['time_base'] = int(sidecar.get('timeBase', 30))
    # The work files are named by a safe stem; the panel names the model as the game does
    STATE['model'] = str(sidecar.get('model') or STATE['model'])
    scene.render.fps = STATE['time_base']
    scene.render.fps_base = 1
    result = call_with_known_options(
        bpy.ops.import_scene.gltf,
        filepath=ARGS.glb,
        import_pack_images=False,
        merge_vertices=False,
        import_shading='NORMALS',
        bone_heuristic='TEMPERANCE',
        guess_original_bind_pose=False,
        import_scene_extras=True,
        import_merge_material_slots=False)
    if 'FINISHED' not in result:
        raise RuntimeError('Blender could not import ' + os.path.basename(ARGS.glb))
    keep_clips_as_actions(sidecar)
    make_colors_active()
    build_materials(sidecar)
    mark_work_images()
    register_panel(sidecar)


# The bigFS tab

def on_clip_picked(scene, _context):
    clips = scene.bigfs_clips
    if 0 <= scene.bigfs_clip_index < len(clips):
        play_clip(scene, clips[scene.bigfs_clip_index].name)


class BigfsClip(bpy.types.PropertyGroup):
    frames: bpy.props.IntProperty()


class BIGFS_UL_clips(bpy.types.UIList):
    def draw_item(self, _context, layout, _data, item, _icon, _active_data, _active_property, _index=0, _flt_flag=0):
        row = layout.row()
        row.label(text=item.name, icon='ACTION')
        row.label(text=str(item.frames) + ' frames')


class BIGFS_PT_model(bpy.types.Panel):
    bl_label = 'bigFS'
    bl_idname = 'BIGFS_PT_model'
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = 'bigFS'

    def draw(self, context):
        layout = self.layout
        scene = context.scene
        layout.label(text=STATE['model'], icon='OUTLINER_OB_ARMATURE')

        if len(scene.bigfs_clips):
            layout.label(text='Animations: click one to play it')
            layout.template_list('BIGFS_UL_clips', '', scene, 'bigfs_clips', scene, 'bigfs_clip_index', rows=6)
            row = layout.row(align=True)
            row.operator('screen.animation_play', text='Play', icon='PLAY')
            row.operator('screen.animation_cancel', text='Stop', icon='PAUSE').restore_frame = False
        else:
            layout.label(text='This model has no animations')

        box = layout.box()
        box.label(text='A save here is written into ' + (os.path.basename(ARGS.mod.rstrip('\\/')) or 'the mod picked in bigFS'), icon='FILE_FOLDER')
        if ARGS.game_path:
            box.label(text='at ' + ARGS.game_path)
        box.label(text="Ctrl+Z in the model's editor in VS Code undoes it;")
        box.label(text='Ctrl+S there then writes the earlier version')
        layout.operator('wm.save_mainfile', text='Send to bigFS (Ctrl+S)', icon='EXPORT')

        help_box = layout.box()
        for line in HELP.split(' · '):
            help_box.label(text=line)

        missing = sorted({material[MISSING_PROPERTY] for material in bpy.data.materials if material.get(MISSING_PROPERTY)})
        if missing:
            layout.label(text='Textures not found: ' + ', '.join(missing), icon='ERROR')


CLASSES = (BigfsClip, BIGFS_UL_clips, BIGFS_PT_model)


def register_panel(sidecar):
    for cls in CLASSES:
        if not hasattr(bpy.types, cls.__name__):
            bpy.utils.register_class(cls)
    bpy.types.Scene.bigfs_clips = bpy.props.CollectionProperty(type=BigfsClip)
    bpy.types.Scene.bigfs_clip_index = bpy.props.IntProperty(update=on_clip_picked)
    scene = bpy.context.scene
    scene.bigfs_clips.clear()
    clips = [clip for clip in sidecar.get('clips', []) if bpy.data.actions.get(clip['animation']) is not None]
    for clip in clips:
        item = scene.bigfs_clips.add()
        item.name = clip['animation']
        item.frames = int(clip.get('frameCount', 1))
    if clips:
        # Setting the index plays the clip
        scene.bigfs_clip_index = pick_first_clip(clips)


def show_textures():
    """Shows the textures in every 3D view and opens its sidebar on the bigFS tab; Solid shading hides them"""
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != 'VIEW_3D':
                continue
            for space in area.spaces:
                if space.type == 'VIEW_3D':
                    space.shading.type = 'MATERIAL'
                    space.show_region_ui = True
            for region in area.regions:
                if region.type == 'UI':
                    try:
                        region.active_panel_category = 'bigFS'
                    except (AttributeError, TypeError, ValueError):
                        pass


def frame_model():
    """Fits the model into each 3D view of the open window"""
    window = bpy.context.window
    if window is None:
        return
    for area in window.screen.areas:
        if area.type != 'VIEW_3D':
            continue
        region = next((each for each in area.regions if each.type == 'WINDOW'), None)
        if region is None:
            continue
        try:
            with bpy.context.temp_override(window=window, area=area, region=region):
                bpy.ops.view3d.view_all(center=False)
        except RuntimeError:
            pass


# Changed actions
#
# Exporting every action is almost all of a save's time, so each export
# carries only the actions changed since the export that last carried them,
# and the marker names the others with that export's sequence; bigFS takes
# them from what it made of that export. An action counts as changed when
# the depsgraph saw it or the object playing it change, when its curves or
# frame range differ from those last exported, when it is new or renamed,
# and every action counts as changed after an undo or redo, a change to the
# skeleton, its constraints, drivers or NLA, an export bigFS has not taken,
# or when bigFS asks. Without a window the keys themselves are compared too.

# In Blender's window every edit is evaluated, so the depsgraph sees it, and a person can edit only an action an
# object plays; without a window a script edits, maybe an action no object plays, which the depsgraph never sees
TRUST_DEPSGRAPH = not bpy.app.background

ACTIONS = {
    # By action: its name, fingerprint and the sequence of the export that last carried it
    'exported': {},
    # Actions the depsgraph saw change since they were last exported
    'touched': set(),
    # Actions the last export carried, sent again when bigFS never took that export
    'carried': set(),
    'rig': None,
    'everything': True,
}


def get_action_key(action):
    return getattr(action, 'session_uid', None) or action.as_pointer()


def fingerprint_action(action, with_keys):
    """Digests what an action plays: its frame range, slots and curves, and with `with_keys` every key, handle and
    interpolation, which reads every key and so takes a while on a model with dozens of clips"""
    import hashlib
    import numpy
    digest = hashlib.blake2b(digest_size=16)
    digest.update(repr((action.use_frame_range, action.frame_start, action.frame_end,
                        [slot.identifier for slot in getattr(action, 'slots', [])])).encode())
    for curve in list_fcurves(action):
        points = curve.keyframe_points
        count = len(points)
        digest.update(repr((curve.data_path, curve.array_index, curve.mute, curve.extrapolation, count, len(curve.modifiers))).encode())
        if not with_keys:
            continue
        for modifier in curve.modifiers:
            digest.update(repr(describe_struct(modifier)).encode())
        values = numpy.empty(count * 2, dtype=numpy.float32)
        for name in ('co', 'handle_left', 'handle_right'):
            points.foreach_get(name, values)
            digest.update(values.tobytes())
        # Read as bytes, as Blender keeps them; wider integers take its slow path
        kinds = numpy.empty(count, dtype=numpy.uint8)
        for name in ('interpolation', 'easing'):
            points.foreach_get(name, kinds)
            digest.update(kinds.tobytes())
    return digest.hexdigest()


def describe_value(value):
    """Gives a property's value as plain data, an ID or struct by its name"""
    if isinstance(value, (bool, int, float, str)) or value is None:
        return value
    if hasattr(value, 'name') and isinstance(getattr(value, 'name'), str):
        return value.name
    try:
        return tuple(value)
    except TypeError:
        return type(value).__name__


# Properties of how a struct shows in the interface, which play no part in an action
UI_PROPERTY = re.compile(r'rna_type$|select|active|show_|lock|hide|is_override')


def describe_struct(struct):
    return [(name, describe_value(getattr(struct, name, None))) for name in struct.bl_rna.properties.keys() if not UI_PROPERTY.match(name)]


def fingerprint_rig():
    """Digests what every action is played through: each object's parent and NLA, each armature's place, rest bones,
    constraints and drivers, so a change to any of them sends every action again"""
    import hashlib
    import numpy
    digest = hashlib.blake2b(digest_size=16)
    for obj in sorted(bpy.data.objects, key=lambda each: each.name):
        digest.update(repr((obj.name, obj.type, obj.parent.name if obj.parent else None, obj.parent_type, obj.parent_bone)).encode())
        data = obj.animation_data
        if data is not None:
            digest.update(repr((data.action_blend_type, data.action_influence, data.action_extrapolation,
                                [(track.name, track.mute, track.is_solo, [describe_struct(strip) for strip in track.strips])
                                 for track in data.nla_tracks],
                                [(driver.data_path, driver.array_index, driver.driver.expression,
                                  [(variable.name, variable.type, [describe_struct(target) for target in variable.targets])
                                   for variable in driver.driver.variables])
                                 for driver in data.drivers])).encode())
        if obj.type not in ('ARMATURE', 'EMPTY'):
            continue
        digest.update(numpy.array(obj.matrix_world, dtype=numpy.float64).tobytes())
        if obj.type != 'ARMATURE':
            continue
        bones = obj.data.bones
        matrices = numpy.empty(len(bones) * 16, dtype=numpy.float32)
        bones.foreach_get('matrix_local', matrices)
        digest.update(matrices.tobytes())
        digest.update(repr([(bone.name, bone.parent.name if bone.parent else None, bone.use_connect, bone.use_inherit_rotation,
                             bone.inherit_scale, bone.use_local_location, bone.use_relative_parent) for bone in bones]).encode())
        digest.update(repr([(bone.name, bone.rotation_mode, [describe_struct(constraint) for constraint in bone.constraints])
                            for bone in obj.pose.bones]).encode())
    return digest.hexdigest()


def keep_baseline():
    """Takes every clip's action as the import made it, which bigFS holds as the export it wrote"""
    # What the import changed is evaluated now, so it is not taken as an edit
    bpy.context.evaluated_depsgraph_get()
    ACTIONS['exported'] = {
        get_action_key(action): {'name': action.name, 'print': fingerprint_action(action, not TRUST_DEPSGRAPH), 'since': 0}
        for action in bpy.data.actions if action.get(CLIP_PROPERTY)
    }
    ACTIONS['touched'].clear()
    ACTIONS['carried'] = set()
    ACTIONS['rig'] = fingerprint_rig()
    ACTIONS['everything'] = False


@persistent
def note_changed_actions(_scene, depsgraph):
    """Notes each action the depsgraph saw change, and the action of each object it saw move, as an edit in the Graph
    Editor tags the object alone; the exporter's own playing of every action is not a change"""
    if STATE['exporting']:
        return
    for update in depsgraph.updates:
        found = getattr(update.id, 'original', update.id)
        if isinstance(found, bpy.types.Object) and (update.is_updated_geometry or update.is_updated_transform):
            data = found.animation_data
            found = data.action if data is not None else None
        if isinstance(found, bpy.types.Action):
            ACTIONS['touched'].add(get_action_key(found))


@persistent
def note_everything_changed(*_args):
    ACTIONS['everything'] = True


def can_filter_actions():
    if hasattr(bpy.data.scenes[0], 'gltf_action_filter'):
        return True
    try:
        from io_scene_gltf2 import GLTF2_filter_action  # noqa: F401
    except ImportError:
        return False
    return True


def plan_actions(full):
    """Picks the actions an export carries, by key, and names the others with the export that last carried them:
    every action when `full`, else those changed since"""
    # Edits not yet evaluated reach note_changed_actions now
    bpy.context.evaluated_depsgraph_get()
    rig = fingerprint_rig()
    if os.path.exists(RESEND):
        os.remove(RESEND)
        full = True
    # An exporter without the action filter carries every action
    full = full or not can_filter_actions()
    everything = full or ACTIONS['everything'] or rig != ACTIONS['rig']
    touched = set(ACTIONS['touched'])
    if os.path.exists(DONE):
        # bigFS has not taken the last export, and this one replaces its marker
        touched |= ACTIONS['carried']
    carried = {}
    unchanged = {}
    for action in bpy.data.actions:
        key = get_action_key(action)
        known = ACTIONS['exported'].get(key)
        fingerprint = fingerprint_action(action, not TRUST_DEPSGRAPH)
        if everything or known is None or key in touched or known['name'] != action.name or known['print'] != fingerprint:
            carried[key] = {'name': action.name, 'print': fingerprint}
        else:
            unchanged[action.name] = known['since']
    return carried, unchanged, rig


def keep_exported(carried, rig):
    """Records what an export carried, once it is written"""
    present = {get_action_key(action) for action in bpy.data.actions}
    exported = {key: value for key, value in ACTIONS['exported'].items() if key in present}
    for key, value in carried.items():
        exported[key] = dict(value, since=STATE['sequence'])
    ACTIONS['exported'] = exported
    ACTIONS['touched'] -= set(carried)
    ACTIONS['carried'] = set(carried)
    ACTIONS['rig'] = rig
    ACTIONS['everything'] = False


def filter_actions(kept):
    """Fills the glTF exporter's action filter so it leaves out every action but those kept, by key, giving what
    puts the filter back: a person's own filter, from the export dialog, is restored; None keeps every action"""
    scene = bpy.data.scenes[0]
    had_filter = hasattr(scene, 'gltf_action_filter')
    saved = [(item.action, item.keep) for item in scene.gltf_action_filter] if had_filter else []
    if kept is not None and not had_filter:
        from io_scene_gltf2 import GLTF2_filter_action
        bpy.types.Scene.gltf_action_filter = bpy.props.CollectionProperty(type=GLTF2_filter_action)
    if had_filter or kept is not None:
        scene.gltf_action_filter.clear()
    if kept is not None:
        for action in bpy.data.actions:
            if get_action_key(action) not in kept:
                item = scene.gltf_action_filter.add()
                item.action = action
                item.keep = False

    def restore():
        if not had_filter:
            if hasattr(bpy.types.Scene, 'gltf_action_filter'):
                del bpy.types.Scene.gltf_action_filter
            return
        scene.gltf_action_filter.clear()
        for action, keep in saved:
            item = scene.gltf_action_filter.add()
            item.action = action
            item.keep = keep
    return restore


# Export

REST_POSE = {'location': (0, 0, 0), 'rotation_quaternion': (1, 0, 0, 0), 'rotation_euler': (0, 0, 0),
             'rotation_axis_angle': (0, 0, 1, 0), 'scale': (1, 1, 1)}


def rest_poses():
    """Puts every armature in its rest pose, giving what puts each pose back: the exporter samples an action over the
    pose it finds, so a channel the first action exported does not key would keep the pose of the clip playing, and
    an action exported alone would come back other than in a full export"""
    kept = []
    for obj in bpy.data.objects:
        if obj.type != 'ARMATURE' or obj.pose is None:
            continue
        for bone in obj.pose.bones:
            kept.append((bone, {name: tuple(getattr(bone, name)) for name in REST_POSE}))
            for name, value in REST_POSE.items():
                setattr(bone, name, value)

    def restore():
        for bone, pose in kept:
            for name, value in pose.items():
                setattr(bone, name, value)
    return restore


def write_glb(path, kept=None):
    """Exports the scene as a GLB, carrying only the actions kept, by key, or every action for None"""
    scene = bpy.context.scene
    # The exporter turns frames into seconds at the scene's rate, which the return reads at timeBase
    rate = (scene.render.fps, scene.render.fps_base)
    scene.render.fps = STATE['time_base']
    scene.render.fps_base = 1
    STATE['exporting'] = True
    restore_filter = filter_actions(kept)
    restore_poses = rest_poses()
    try:
        return call_with_known_options(
            bpy.ops.export_scene.gltf,
            filepath=path,
            check_existing=False,
            export_format='GLB',
            export_image_format='NONE',
            export_yup=True,
            export_apply=True,
            export_extras=True,
            export_texcoords=True,
            export_normals=True,
            export_tangents=False,
            export_vertex_color='ACTIVE',
            export_all_vertex_colors=True,
            export_skins=True,
            export_all_influences=False,
            export_influence_nb=4,
            export_def_bones=False,
            export_leaf_bone=False,
            export_rest_position_armature=True,
            export_animations=True,
            export_animation_mode='ACTIONS',
            export_force_sampling=True,
            export_frame_step=1,
            export_optimize_animation_size=False,
            export_anim_slide_to_zero=False,
            export_reset_pose_bones=True,
            export_morph=False,
            export_cameras=False,
            export_lights=False)
    finally:
        restore_poses()
        restore_filter()
        # What the exporter changed while playing each action is evaluated now, so it is not taken as an edit
        bpy.context.evaluated_depsgraph_get()
        STATE['exporting'] = False
        scene.render.fps, scene.render.fps_base = rate


def warm_exporter():
    """Exports once with every action left out and throws the file away, so the first save does not wait for the
    exporter to load and set itself up"""
    if not can_filter_actions():
        return
    temp = os.path.join(OUT, STEM + '.warm.glb')
    try:
        os.makedirs(OUT, exist_ok=True)
        write_glb(temp, set())
    except Exception:  # The first save then pays for it, as it did
        print('bigFS: the exporter could not be readied: ' + traceback.format_exc(limit=2))
    finally:
        if os.path.exists(temp):
            os.remove(temp)


def export_glb(full=False):
    """Exports the scene into out/ under the export's own sequence, so a marker never names a later export's file,
    carrying every action when `full`, else those changed since they were last exported"""
    STATE['pending'] = False
    STATE['sequence'] += 1
    path = os.path.join(OUT, STEM + '-' + str(STATE['sequence']) + '.glb')
    try:
        os.makedirs(OUT, exist_ok=True)
        carried, unchanged, rig = plan_actions(full)
        temp = os.path.join(OUT, STEM + '.tmp.glb')
        result = write_glb(temp, set(carried) if unchanged else None)
        if 'FINISHED' not in result:
            raise RuntimeError('Blender could not export the scene; its Info log says why')
        os.replace(temp, path)
        keep_exported(carried, rig)
        write_marker([os.path.basename(path)], unchanged=unchanged)
    except Exception:  # Whatever went wrong is reported to bigFS rather than lost in Blender's console
        write_marker([], {'code': 'export-failed', 'message': traceback.format_exc(limit=4)})


def is_work_file(filepath):
    """Whether a saved file is the work folder's .blend, not another file opened in the same Blender"""
    path = filepath if isinstance(filepath, str) and filepath else bpy.data.filepath
    same = lambda each: os.path.normcase(os.path.realpath(each))
    return bool(path) and same(path) == same(BLEND)


@persistent
def on_save(filepath, *_rest):
    if STATE['quiet'] or STATE['pending'] or not is_work_file(filepath):
        return
    STATE['pending'] = True
    if bpy.app.background:
        export_glb()
        return
    # Exporting changes the scene, which is left to the next turn of the event loop, after the save has finished
    bpy.app.timers.register(lambda: export_glb() and None, first_interval=0)


def start():
    try:
        sidecar = read_sidecar()
        import_glb(sidecar)
    except Exception:
        fail('import-failed', traceback.format_exc(limit=4))
        return None
    if ARGS.batch:
        try:
            if ARGS.edit:
                runpy.run_path(ARGS.edit, run_name='bigfs_edit')
        except Exception:
            fail('export-failed', traceback.format_exc(limit=4))
            return None
        export_glb(full=True)
        quit_soon()
        return None
    show_textures()
    frame_model()
    try:
        bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    except Exception:
        fail('import-failed', traceback.format_exc(limit=4))
        return None
    keep_baseline()
    warm_exporter()
    STATE['quiet'] = False
    return None


bpy.app.handlers.save_pre.append(write_painted_images)
bpy.app.handlers.save_pre.append(pack_images_elsewhere)
bpy.app.handlers.save_post.append(on_save)
bpy.app.handlers.depsgraph_update_post.append(note_changed_actions)
for handlers in (bpy.app.handlers.undo_post, bpy.app.handlers.redo_post, bpy.app.handlers.load_post):
    handlers.append(note_everything_changed)
if bpy.app.background:
    # Without a window no timer runs: work at once, and Blender ends with the script
    start()
else:
    bpy.app.timers.register(start, first_interval=0.2)
