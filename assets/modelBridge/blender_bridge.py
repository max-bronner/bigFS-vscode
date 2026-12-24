# bigFS bridge for editing a W3D model in Blender. bigFS converts the model,
# its skeleton and clips into glTF 2.0 (a GLB) with a JSON sidecar and the
# textures as PNG files beside it, and starts Blender with:
#
#   blender --python blender_bridge.py -- --work <dir> --glb <file.glb>
#           --sidecar <file.json> [--mod <path>] [--game-path <path>]
#           [--batch] [--edit <script.py>]
#
# It loads the bigFS W3D add-on from the folder beside it (an installed copy
# is set aside for the session), which imports the GLB with Blender's own
# glTF importer and gives every material and mesh its W3D settings from the
# sidecar: typed properties under Properties > Material and Object > W3D,
# each previewed in the material's nodes, texture motion played by drivers.
# The script reads the textures from the work folder's PNGs (a .blend saved
# anywhere else gets them packed into it), makes each clip an action of its
# own with the idle clip playing, shows the textures in every 3D view,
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
ADDON_FOLDER = os.path.dirname(os.path.abspath(__file__))
ADDON = 'bigfs_w3d'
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
STATE = {'sequence': 0, 'quiet': True, 'pending': False, 'exporting': False, 'time_base': 30, 'model': STEM + '.w3d',
         'missing': []}


def load_addon():
    """Registers the add-on beside this script for the session, setting aside a copy installed in Blender, so the
    session always runs the add-on of the bigFS that started it"""
    import addon_utils
    for module in addon_utils.modules(refresh=False):
        if module.__name__.split('.')[-1] == ADDON and addon_utils.check(module.__name__)[1]:
            addon_utils.disable(module.__name__, default_set=False)
    if ADDON_FOLDER not in sys.path:
        sys.path.insert(0, ADDON_FOLDER)
    import bigfs_w3d
    bigfs_w3d.register()
    return bigfs_w3d


W3D = load_addon()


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

def list_missing_textures(sidecar):
    """Names the textures the model draws that no image beside the GLB shows"""
    return sorted({name for material in sidecar.get('materials', {}).values()
                   for each in material.get('passes', []) for name in each.get('missing', [])})


def import_glb(sidecar):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    scene = bpy.context.scene
    # The importer turns seconds into frames at the scene's rate; the GLB counts its frames at timeBase
    STATE['time_base'] = int(sidecar.get('timeBase', 30))
    # The work files are named by a safe stem; the panel names the model as the game does
    STATE['model'] = str(sidecar.get('model') or STATE['model'])
    STATE['missing'] = list_missing_textures(sidecar)
    scene.render.fps = STATE['time_base']
    scene.render.fps_base = 1
    W3D.exchange.import_exchange(ARGS.glb, sidecar)
    keep_clips_as_actions(sidecar)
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

        layout.label(text='W3D settings: Properties > Material and Object > W3D', icon='PROPERTIES')
        if not is_addon_installed():
            layout.operator('bigfs.install_addon', icon='PLUGIN')
        if STATE['missing']:
            layout.label(text='Textures not found: ' + ', '.join(STATE['missing']), icon='ERROR')


def get_extensions_folder():
    return bpy.utils.user_resource('EXTENSIONS', path='user_default', create=True)


def is_addon_installed():
    return os.path.isfile(os.path.join(get_extensions_folder(), ADDON, 'blender_manifest.toml'))


class BIGFS_OT_install_addon(bpy.types.Operator):
    """Installs the bigFS W3D add-on into this Blender, so a saved .blend shows its W3D settings and File > Import
    and Export offer bigFS's exchange files without bigFS starting Blender"""
    bl_idname = 'bigfs.install_addon'
    bl_label = 'Install the W3D add-on in Blender'

    def execute(self, context):
        import addon_utils
        import shutil
        global W3D
        target = os.path.join(get_extensions_folder(), ADDON)
        try:
            shutil.copytree(os.path.join(ADDON_FOLDER, ADDON), target, dirs_exist_ok=True,
                            ignore=shutil.ignore_patterns('__pycache__'))
        except OSError as error:
            self.report({'ERROR'}, 'The add-on could not be copied into Blender: ' + str(error))
            return {'CANCELLED'}
        # The installed copy takes over from bigFS's own, enabled for later sessions too; the settings stay on the data
        W3D.unregister()
        installed = addon_utils.enable('bl_ext.user_default.' + ADDON, default_set=True, persistent=True)
        if installed is None:
            W3D.register()
            self.report({'ERROR'}, 'Blender could not enable the installed add-on; its console says why')
            return {'CANCELLED'}
        W3D = installed
        bpy.ops.wm.save_userpref()
        self.report({'INFO'}, 'Installed: every .blend shows its W3D settings, and File > Import and Export offer bigFS models')
        return {'FINISHED'}


CLASSES = (BigfsClip, BIGFS_UL_clips, BIGFS_PT_model, BIGFS_OT_install_addon)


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
        # The motion helpers show the textures' motion and are never exported
        if obj.get('bigfs_helper') is not None:
            continue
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
        return W3D.exchange.export_exchange(path, export_image_format='NONE')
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
