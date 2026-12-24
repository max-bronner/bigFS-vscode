# The W3D settings of a mesh object and of a material as typed properties:
# every value a mesh's header and material tables store that glTF has no
# place for, named and laid out as BFME II and the Rise of the Witch-king
# read them (EA's w3d_file.h, and mint2's research on what the game uses).
# Object.w3d holds a mesh's header; Material.w3d holds each pass of a
# material: its vertex material, shader, two texture stages and, for a
# shader-material mesh, its effect and parameters. bigFS records them in the
# sidecar it exports with the GLB; the add-on writes them back into the
# exported glTF's extras as JSON text, which bigFS checks and writes into the
# model.

import json

import bpy
from bpy.props import (BoolProperty, CollectionProperty, EnumProperty, FloatProperty, FloatVectorProperty, IntProperty,
                       PointerProperty, StringProperty)

MATERIAL_SETTINGS_PROPERTY = 'bigfs_w3d'
MESH_SETTINGS_PROPERTY = 'bigfs_w3d_mesh'


def make_items(*entries):
    """Enum items (identifier, label, description, number) from (identifier, label, description) in the stored order"""
    return [(identifier, label, description, number) for number, (identifier, label, description) in enumerate(entries)]


# Texture stage mappers, as W3DVERTMAT_STAGE*_MAPPING_* numbers them
MAPPERS = make_items(
    ('UV', 'Stored coordinates', 'The texture shows as the stored coordinates place it, still'),
    ('ENVIRONMENT', 'Environment', 'Reflection-direction environment map'),
    ('CHEAP_ENVIRONMENT', 'Cheap environment', 'A cheaper environment map approximation'),
    ('SCREEN', 'Screen', 'Coordinates from the position on screen, scaled'),
    ('LINEAR_OFFSET', 'Scroll', 'Scrolls the texture at a constant rate, and tiles it'),
    ('SILHOUETTE', 'Silhouette', 'Silhouette mapping'),
    ('SCALE', 'Scale', 'Tiles the texture'),
    ('GRID', 'Flipbook', 'Steps through the cells of a texture sheet'),
    ('ROTATE', 'Rotate', 'Turns the texture about a centre, and tiles it'),
    ('SINE_LINEAR_OFFSET', 'Sway', 'Moves the texture along a sine wave on each axis'),
    ('STEP_LINEAR_OFFSET', 'Step scroll', 'Scrolls the texture in jumps'),
    ('ZIGZAG_LINEAR_OFFSET', 'Zigzag scroll', 'Scrolls back and forth'),
    ('WS_CLASSIC_ENVIRONMENT', 'World classic environment', 'World-space classic environment map'),
    ('WS_ENVIRONMENT', 'World environment', 'World-space environment map'),
    ('GRID_CLASSIC_ENVIRONMENT', 'Grid classic environment', 'Grid-stepped classic environment map'),
    ('GRID_ENVIRONMENT', 'Grid environment', 'Grid-stepped environment map'),
    ('RANDOM', 'Random', 'Jumps to a random offset, at a rate'),
    ('EDGE', 'Edge', 'Edge mapping'),
    ('BUMP_ENVIRONMENT', 'Bump environment', 'Sets up and turns a bump-map matrix'),
    ('GRID_WS_CLASSIC_ENVIRONMENT', 'Grid world classic environment', 'Grid-stepped world-space classic environment map'),
    ('GRID_WS_ENVIRONMENT', 'Grid world environment', 'Grid-stepped world-space environment map'),
)
# The names bigFS reads a mapper by; the rest it reads as TYPE_n
BIGFS_MAPPER_NAMES = {'UV', 'ENVIRONMENT', 'CHEAP_ENVIRONMENT', 'SCREEN', 'LINEAR_OFFSET', 'SCALE', 'GRID', 'ROTATE',
                      'SINE_LINEAR_OFFSET', 'STEP_LINEAR_OFFSET', 'WS_CLASSIC_ENVIRONMENT', 'WS_ENVIRONMENT', 'RANDOM',
                      'BUMP_ENVIRONMENT'}
MAPPER_NUMBER = {identifier: number for identifier, _label, _description, number in MAPPERS}
MAPPER_IDENTIFIER = {number: identifier for identifier, number in MAPPER_NUMBER.items()}

# Each mapper argument: its stored key, the property holding it, its label, default and description
MAPPER_ARGUMENTS = {
    'UPerSec': ('u_per_sec', 'U per second', 0.0, 'Texture widths the texture scrolls a second along U'),
    'VPerSec': ('v_per_sec', 'V per second', 0.0, 'Texture heights the texture scrolls a second along V'),
    'UScale': ('u_scale', 'U scale', 1.0, 'How many times the texture repeats along U'),
    'VScale': ('v_scale', 'V scale', 1.0, 'How many times the texture repeats along V'),
    'Speed': ('speed', 'Turns per second', 0.1, 'Whole turns a second'),
    'UCenter': ('u_center', 'Centre U', 0.0, 'U of the point the texture turns about'),
    'VCenter': ('v_center', 'Centre V', 0.0, 'V of the point the texture turns about'),
    'UAmp': ('u_amp', 'U amplitude', 1.0, 'How far the texture sways along U'),
    'UFreq': ('u_freq', 'U frequency', 1.0, 'Sways a second along U'),
    'UPhase': ('u_phase', 'U phase', 0.0, 'Where along U the sway starts'),
    'VAmp': ('v_amp', 'V amplitude', 1.0, 'How far the texture sways along V'),
    'VFreq': ('v_freq', 'V frequency', 1.0, 'Sways a second along V'),
    'VPhase': ('v_phase', 'V phase', 0.0, 'Where along V the sway starts'),
    'FPS': ('fps', 'Frames per second', 1.0, 'Cells or jumps a second; negative plays backwards, zero holds'),
    'Log2Width': ('log2_width', 'Cells across (power of 2)', 1.0, 'The sheet is 2 to this power cells wide and high'),
    'Last': ('last', 'Cell count', 0.0, 'How many cells play; zero plays the whole sheet'),
    'Offset': ('offset', 'First cell', 0.0, 'The cell the flipbook starts on'),
    'BumpRotation': ('bump_rotation', 'Bump rotation', 0.0, 'Turns of the bump matrix a second'),
    'BumpScale': ('bump_scale', 'Bump scale', 1.0, 'Strength of the bump'),
    'UStep': ('u_step', 'U step', 0.0, 'Texture widths each jump moves along U'),
    'VStep': ('v_step', 'V step', 0.0, 'Texture heights each jump moves along V'),
    'SPS': ('sps', 'Jumps per second', 0.0, 'Jumps a second; zero holds the texture'),
}
# The arguments each mapper reads, in the order the shipped files write them
ARGUMENTS_OF_MAPPER = {
    'LINEAR_OFFSET': ('UPerSec', 'VPerSec', 'UScale', 'VScale'),
    'BUMP_ENVIRONMENT': ('BumpRotation', 'BumpScale', 'UPerSec', 'VPerSec', 'UScale', 'VScale'),
    'SCALE': ('UScale', 'VScale'),
    'SCREEN': ('UScale', 'VScale'),
    'ROTATE': ('Speed', 'UCenter', 'VCenter', 'UScale', 'VScale'),
    'SINE_LINEAR_OFFSET': ('UAmp', 'UFreq', 'UPhase', 'VAmp', 'VFreq', 'VPhase'),
    'GRID': ('FPS', 'Log2Width', 'Last', 'Offset'),
    'STEP_LINEAR_OFFSET': ('UStep', 'VStep', 'SPS'),
    'RANDOM': ('FPS', 'UPerSec', 'VPerSec'),
}

DEPTH_COMPARES = make_items(
    ('NEVER', 'Never', 'Never passes'), ('LESS', 'Less', ''), ('EQUAL', 'Equal', ''),
    ('LEQUAL', 'Less or equal', 'The usual depth test'), ('GREATER', 'Greater', ''), ('NOTEQUAL', 'Not equal', ''),
    ('GEQUAL', 'Greater or equal', ''), ('ALWAYS', 'Always', 'Draws over everything'))
DEPTH_MASKS = make_items(('OFF', 'Off', 'Writes no depth'), ('ON', 'On', 'Writes depth'))
COLOR_MASKS = make_items(('OFF', 'Off', 'Writes no colour'), ('ON', 'On', 'Writes colour'))
DEST_BLENDS = make_items(
    ('ZERO', 'Zero', ''), ('ONE', 'One', ''), ('SRC_COLOR', 'Source colour', ''),
    ('ONE_MINUS_SRC_COLOR', 'One minus source colour', ''), ('SRC_ALPHA', 'Source alpha', ''),
    ('ONE_MINUS_SRC_ALPHA', 'One minus source alpha', ''), ('SRC_COLOR_PREFOG', 'Source colour before fog', ''))
FOG_FUNCS = make_items(('DISABLE', 'Off', ''), ('ENABLE', 'On', ''), ('SCALE_FRAGMENT', 'Scale fragment', ''),
                       ('WHITE', 'White', ''))
PRIMARY_GRADIENTS = make_items(
    ('DISABLE', 'Unlit', 'Shows the texture as stored, without the lights'),
    ('MODULATE', 'Lit', 'The lights multiply the texture'),
    ('ADD', 'Lit, added', 'The lit colour is added to the texture'),
    ('BUMPENVMAP', 'Bump environment', ''),
    ('BUMPENVMAPLUMINANCE', 'Bump environment luminance', ''),
    ('MODULATE2X', 'Lit, doubled', 'The lit texture doubles and saturates'))
SECONDARY_GRADIENTS = make_items(('DISABLE', 'Off', ''), ('ENABLE', 'Specular', 'Adds the specular highlight'))
SRC_BLENDS = make_items(('ZERO', 'Zero', ''), ('ONE', 'One', ''), ('SRC_ALPHA', 'Source alpha', ''),
                        ('ONE_MINUS_SRC_ALPHA', 'One minus source alpha', ''))
TEXTURINGS = make_items(('DISABLE', 'Off', 'Draws the colour alone'), ('ENABLE', 'On', 'Draws the texture'))
DETAIL_COLORS = make_items(
    ('DISABLE', 'Off', 'The second stage is not drawn'), ('DETAIL', 'Detail', 'The second stage replaces the first'),
    ('SCALE', 'Multiply', ''), ('INVSCALE', 'Multiply inverse', ''), ('ADD', 'Add', ''), ('SUB', 'Subtract', ''),
    ('SUBR', 'Subtract reversed', ''), ('BLEND', 'Blend by first alpha', ''), ('DETAILBLEND', 'Blend by second alpha', ''),
    ('ADDSIGNED', 'Add signed', ''), ('ADDSIGNED2X', 'Add signed doubled', ''), ('SCALE2X', 'Multiply doubled', ''),
    ('MODALPHAADDCLR', 'Multiply alpha, add colour', ''))
DETAIL_ALPHAS = make_items(('DISABLE', 'Off', ''), ('DETAIL', 'Detail', ''), ('SCALE', 'Multiply', ''),
                           ('INVSCALE', 'Multiply inverse', ''))
ALPHA_TESTS = make_items(('DISABLE', 'Off', ''), ('ENABLE', 'On', 'Pixels below 96/255 alpha are cut out'))
TEXTURE_ANIMATIONS = make_items(('LOOP', 'Loop', ''), ('PINGPONG', 'Ping-pong', ''), ('ONCE', 'Once', ''),
                                ('MANUAL', 'Manual', ''))
GEOMETRY_TYPES = make_items(
    ('normal', 'Normal', 'Drawn as modelled'),
    ('cameraAligned', 'Camera aligned', 'Turns to face the camera on every axis'),
    ('skin', 'Skin', 'Bent by its skeleton (set by the geometry, not here)'),
    ('shadow', 'Shadow', 'An old shadow mesh'),
    ('aabox', 'Axis-aligned box', 'A collision box'),
    ('obbox', 'Oriented box', 'A collision box'),
    ('cameraOriented', 'Camera oriented', 'Turns about its own Z axis to face the camera'),
    ('cameraZOriented', 'Camera Z oriented', 'Turns about the world Z axis to face the camera'))
COLLISION_TYPES = [
    ('physical', 'Physical', 'Units and objects collide with it', 1),
    ('projectile', 'Projectile', 'Projectiles hit it', 2),
    ('vis', 'Vis', 'Blocks sight', 4),
    ('camera', 'Camera', 'The camera collides with it', 8),
    ('vehicle', 'Vehicle', 'Vehicles collide with it', 16),
]
FX_TYPES = make_items(
    ('_', '', ''), ('texture', 'Texture', 'A texture file name'), ('float', 'Number', ''), ('float2', 'Vector 2', ''),
    ('float3', 'Vector 3', ''), ('float4', 'Vector 4 or colour', ''), ('int', 'Whole number', ''),
    ('bool', 'True or false', ''))[1:]
SHADER_FIELDS = (
    ('depth_compare', 'depthCompare', DEPTH_COMPARES, 'Depth test', 3),
    ('depth_mask', 'depthMask', DEPTH_MASKS, 'Depth write', 1),
    ('color_mask', 'colorMask', COLOR_MASKS, 'Colour write', 0),
    ('dest_blend', 'destBlend', DEST_BLENDS, 'Destination blend', 0),
    ('fog_func', 'fogFunc', FOG_FUNCS, 'Fog', 0),
    ('primary_gradient', 'primaryGradient', PRIMARY_GRADIENTS, 'Lighting', 1),
    ('secondary_gradient', 'secondaryGradient', SECONDARY_GRADIENTS, 'Specular', 0),
    ('src_blend', 'srcBlend', SRC_BLENDS, 'Source blend', 1),
    ('texturing', 'texturing', TEXTURINGS, 'Texturing', 1),
    ('detail_color', 'detailColor', DETAIL_COLORS, 'Second stage colour', 0),
    ('detail_alpha', 'detailAlpha', DETAIL_ALPHAS, 'Second stage alpha', 0),
    ('alpha_test', 'alphaTest', ALPHA_TESTS, 'Alpha test', 0),
    ('post_detail_color', 'postDetailColor', DETAIL_COLORS, 'Post detail colour', 0),
    ('post_detail_alpha', 'postDetailAlpha', DETAIL_ALPHAS, 'Post detail alpha', 0),
)
VERTEX_COLOURS = (('ambient', 'Ambient', (1, 1, 1)), ('diffuse', 'Diffuse', (1, 1, 1)), ('specular', 'Specular', (0, 0, 0)),
                  ('emissive', 'Emissive', (0, 0, 0)))
VERTEX_FLAGS = (('use_depth_cue', 'useDepthCue', 'Depth cue'), ('argb_emissive_only', 'argbEmissiveOnly', 'Emissive only'),
                ('copy_specular_to_diffuse', 'copySpecularToDiffuse', 'Specular to diffuse'),
                ('depth_cue_to_alpha', 'depthCueToAlpha', 'Depth cue to alpha'))
TEXTURE_FLAGS = (('publish', 'publish'), ('no_lod', 'noLod'), ('clamp_u', 'clampU'), ('clamp_v', 'clampV'),
                 ('alpha_bitmap', 'alphaBitmap'))
MESH_FLAGS = (('hidden', 'hidden'), ('two_sided', 'twoSided'), ('cast_shadow', 'castShadow'),
              ('shatterable', 'shatterable'), ('npatchable', 'nPatchable'))
# Blend presets: the source and destination factors and depth write each sets
BLEND_PRESETS = {
    'OPAQUE': ('ONE', 'ZERO', 'ON'),
    'ALPHA': ('SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'OFF'),
    'ADDITIVE': ('ONE', 'ONE', 'OFF'),
    'ADD_BY_ALPHA': ('SRC_ALPHA', 'ONE', 'OFF'),
    'MULTIPLY': ('ZERO', 'SRC_COLOR', 'OFF'),
    'SCREEN': ('ONE', 'ONE_MINUS_SRC_COLOR', 'OFF'),
}
BLENDS = [
    ('OPAQUE', 'Opaque', 'Covers what is behind it', 0),
    ('ALPHA', 'Alpha blend', 'See-through by its alpha', 1),
    ('ADDITIVE', 'Additive', 'Adds its colour: glows, fire, light', 2),
    ('ADD_BY_ALPHA', 'Additive by alpha', 'Adds its colour scaled by its alpha', 3),
    ('MULTIPLY', 'Multiply', 'Darkens what is behind it: shadows, decals', 4),
    ('SCREEN', 'Screen', 'Brightens what is behind it', 5),
    ('CUSTOM', 'Custom', 'Another pair of factors, set under Render state', 6),
]


# Keeping the preview in step: a change rebuilds the material's nodes, a change to a mapper argument alone does not,
# its drivers read it

def rebuild_owner(owner, _context=None):
    from . import preview
    material = owner.id_data
    if isinstance(material, bpy.types.Material) and not preview.STATE['building']:
        preview.build_preview(material)


def note_changed(field):
    """Gives an update callback that marks `field` as set by hand, so a value the add-on could not read is written
    once it is changed, and rebuilds the preview"""
    def update(self, context):
        kept = [each for each in self.kept.split(',') if each and each != field]
        if len(kept) != len([each for each in self.kept.split(',') if each]):
            self.kept = ','.join(kept)
        rebuild_owner(self, context)
    return update


def mesh_changed(obj, _context):
    from . import preview
    target = obj.id_data
    if isinstance(target, bpy.types.Object) and not preview.STATE['building']:
        preview.show_mesh_settings(target)


def refresh_helpers(stage, _context):
    """Moves the motion helpers with a changed argument; the drivers already read it"""
    material = stage.id_data
    scene = bpy.context.scene
    if isinstance(material, bpy.types.Material) and getattr(scene, 'w3d_motion_helpers', False):
        from . import helpers
        helpers.show_material(material)


def make_mapper_properties():
    annotations = {
        'mapper': EnumProperty(name='Motion', items=MAPPERS, default='UV', update=note_changed('mapper'),
                               description='How the texture moves or how its coordinates are made: the W3D UV mapper'),
    }
    for key, (prop, label, default, description) in MAPPER_ARGUMENTS.items():
        annotations[prop] = FloatProperty(name=label, default=default, description=description + ' (' + key + ')',
                                          precision=4, step=1, update=refresh_helpers)
    return annotations


class W3DStage(bpy.types.PropertyGroup):
    __annotations__ = dict(
        make_mapper_properties(),
        has_texture=BoolProperty(options={'HIDDEN'}),
        has_mapper=BoolProperty(options={'HIDDEN'}, description='Whether the pass has a vertex material holding a mapper'),
        texture=StringProperty(name='Texture', description='The texture file the stage draws, as the game names it: '
                               'shared with every pass drawing the same texture of this mesh', update=note_changed('texture')),
        uv_map=StringProperty(name='UV map', options={'HIDDEN'}, update=rebuild_owner),
        publish=BoolProperty(name='Publish', update=note_changed('publish')),
        no_lod=BoolProperty(name='No LOD', description='Always full size, never a smaller mip level', update=note_changed('no_lod')),
        clamp_u=BoolProperty(name='Clamp U', description='Stretches the edge instead of repeating along U', update=note_changed('clamp_u')),
        clamp_v=BoolProperty(name='Clamp V', description='Stretches the edge instead of repeating along V', update=note_changed('clamp_v')),
        alpha_bitmap=BoolProperty(name='Alpha bitmap', update=note_changed('alpha_bitmap')),
        animation=EnumProperty(name='Frame animation', items=TEXTURE_ANIMATIONS, default='LOOP', update=note_changed('animation')),
        frame_count=IntProperty(name='Frames', min=0, max=65535, description='Frames of a frame-numbered texture '
                                'sequence; 0 or 1 for a still texture', update=note_changed('frame_count')),
        frame_rate=FloatProperty(name='Frame rate', min=0, update=note_changed('frame_rate')),
        kept=StringProperty(options={'HIDDEN'}),
    )


def make_pass_properties():
    annotations = {
        'has_vertex_material': BoolProperty(options={'HIDDEN'}),
        'has_shader': BoolProperty(options={'HIDDEN'}),
        'has_fx': BoolProperty(options={'HIDDEN'}),
        'shininess': FloatProperty(name='Shininess', min=0, soft_max=128, update=note_changed('shininess')),
        'opacity': FloatProperty(name='Opacity', min=0, max=1, default=1, subtype='FACTOR', update=note_changed('opacity')),
        'translucency': FloatProperty(name='Translucency', min=0, max=1, subtype='FACTOR', update=note_changed('translucency')),
        'blend': EnumProperty(name='Blend', items=BLENDS, get=lambda self: get_blend(self), set=lambda self, value: set_blend(self, value),
                              description='How the pass meets what is behind it; sets the source and destination blend and '
                                          'depth write'),
        'stages': CollectionProperty(type=W3DStage),
        'fx_shader': StringProperty(name='Effect', description='The compiled effect the game draws the pass with, such as '
                                    'NormalMapped.fx or Simple.fx', update=note_changed('fx_shader')),
        'fx_technique': IntProperty(name='Technique', min=0, update=note_changed('fx_technique')),
        'fx_properties': CollectionProperty(type=W3DFxProperty),
        'fx_index': IntProperty(),
        'has_vertex_colours': BoolProperty(options={'HIDDEN'}),
        'kept': StringProperty(options={'HIDDEN'}),
    }
    for prop, label, default in VERTEX_COLOURS:
        annotations[prop] = FloatVectorProperty(name=label, subtype='COLOR_GAMMA', size=3, min=0, max=1, default=default,
                                                update=note_changed(prop))
    for prop, _key, label in VERTEX_FLAGS:
        annotations[prop] = BoolProperty(name=label, update=note_changed(prop))
    for prop, _key, items, label, default in SHADER_FIELDS:
        annotations[prop] = EnumProperty(name=label, items=items, default=items[default][0], update=note_changed(prop))
    return annotations


def rebuild_fx(prop, context):
    rebuild_owner(prop, context)


class W3DFxProperty(bpy.types.PropertyGroup):
    __annotations__ = {
        'type': EnumProperty(name='Type', items=FX_TYPES, default='float', update=rebuild_fx),
        'text': StringProperty(name='Value', update=rebuild_fx),
        'number': FloatProperty(name='Value', update=rebuild_fx),
        'vector': FloatVectorProperty(name='Value', size=4, update=rebuild_fx),
        'colour': FloatVectorProperty(name='Value', size=4, subtype='COLOR_GAMMA', min=0, soft_max=1, update=rebuild_fx),
        'whole': IntProperty(name='Value', min=0, update=rebuild_fx),
        'flag': BoolProperty(name='Value', update=rebuild_fx),
    }


class W3DPass(bpy.types.PropertyGroup):
    __annotations__ = make_pass_properties()


class W3DMaterial(bpy.types.PropertyGroup):
    __annotations__ = {
        'is_w3d': BoolProperty(name='W3D material', description='Whether the material carries W3D settings bigFS writes'),
        'passes': CollectionProperty(type=W3DPass),
        'pass_index': IntProperty(name='Pass', min=0),
        'is_house_colourable': BoolProperty(options={'HIDDEN'}),
    }


class W3DMesh(bpy.types.PropertyGroup):
    __annotations__ = {
        'is_w3d': BoolProperty(name='W3D mesh', description='Whether the object carries W3D mesh settings bigFS writes'),
        'geometry': EnumProperty(name='Geometry', items=GEOMETRY_TYPES, default='normal', update=mesh_changed),
        'hidden': BoolProperty(name='Hidden', description='Starts hidden in the game, shown by an animation or the INI',
                               update=mesh_changed),
        'two_sided': BoolProperty(name='Two-sided', description='Drawn from both sides', update=mesh_changed),
        'cast_shadow': BoolProperty(name='Cast shadow', update=mesh_changed),
        'shatterable': BoolProperty(name='Shatterable', update=mesh_changed),
        'npatchable': BoolProperty(name='N-patchable', update=mesh_changed),
        'collision': EnumProperty(name='Collision', items=COLLISION_TYPES, options={'ENUM_FLAG'}, update=mesh_changed,
                                  description='What collides with or is blocked by the mesh'),
        'sort_level': IntProperty(name='Sort level', description='Draw-order bin: higher draws later', update=mesh_changed),
        'user_text': StringProperty(name='User text', description='Key=Value lines the exporter kept (MESH_USER_TEXT); '
                                    'a line break is written as \\n', update=mesh_changed),
    }


# Blend presets, read from and written to the shader's factors

def get_blend(settings):
    src, dest = settings.src_blend, settings.dest_blend
    for index, (name, (preset_src, preset_dest, _mask)) in enumerate(BLEND_PRESETS.items()):
        if (src, dest) == (preset_src, preset_dest):
            return index
    if dest == 'ZERO':
        return 0
    return len(BLEND_PRESETS)


def set_blend(settings, value):
    name = BLENDS[value][0]
    if name not in BLEND_PRESETS:
        return
    src, dest, mask = BLEND_PRESETS[name]
    from . import preview
    preview.STATE['building'] = True
    try:
        settings.src_blend, settings.dest_blend, settings.depth_mask = src, dest, mask
        for field in ('src_blend', 'dest_blend', 'depth_mask'):
            settings.kept = ','.join(each for each in settings.kept.split(',') if each and each != field)
    finally:
        preview.STATE['building'] = False
    rebuild_owner(settings)


# Reading the sidecar's record into the properties

def set_enum(settings, prop, items, number, kept, key):
    """Sets an enum property by its stored number; one the add-on has no item for keeps its stored value and is noted
    in `kept`, so the add-on never writes it"""
    for identifier, _label, _description, item_number in items:
        if item_number == number:
            setattr(settings, prop, identifier)
            return
    kept.append(key)


def parse_mapper_number(name):
    text = str(name).strip().upper().replace('-', '_').replace(' ', '_')
    if text in MAPPER_NUMBER:
        return MAPPER_NUMBER[text]
    if text.startswith('TYPE_'):
        text = text[5:]
    return int(text) if text.isdigit() else None


def load_stage(stage, recorded, uv_map):
    kept = []
    stage.uv_map = uv_map or ''
    texture = recorded.get('texture')
    stage.has_texture = texture is not None
    if texture:
        stage.texture = texture.get('name', '')
        for prop, key in TEXTURE_FLAGS:
            setattr(stage, prop, bool(texture.get(key)))
        set_enum(stage, 'animation', TEXTURE_ANIMATIONS, int(texture.get('animation', 0)), kept, 'animation')
        stage.frame_count = int(texture.get('frameCount', 0))
        stage.frame_rate = float(texture.get('frameRate', 0))
    mapper = recorded.get('mapper')
    stage.has_mapper = mapper is not None
    if mapper:
        number = parse_mapper_number(mapper.get('type', 'UV'))
        if number in MAPPER_IDENTIFIER:
            stage.mapper = MAPPER_IDENTIFIER[number]
        else:
            kept.append('mapper')
        for key, value in mapper.get('args', {}).items():
            if key in MAPPER_ARGUMENTS:
                setattr(stage, MAPPER_ARGUMENTS[key][0], float(value))
    stage.kept = ','.join(kept)


def load_fx_property(item, recorded):
    item.name = recorded['name']
    item.type = recorded['type']
    value = recorded['value']
    if item.type == 'texture':
        item.text = str(value)
    elif item.type == 'float':
        item.number = float(value)
    elif item.type in ('float2', 'float3', 'float4'):
        values = list(value) + [0.0] * (4 - len(value))
        item.vector = values[:4]
        item.colour = [min(max(each, 0.0), 1.0) for each in values[:4]]
    elif item.type == 'int':
        item.whole = int(value)
    elif item.type == 'bool':
        item.flag = bool(value)


def load_material(material, recorded, uv_maps, has_vertex_colours):
    """Fills a material's W3D settings from the sidecar's record of it; `uv_maps` gives each pass and stage's UV map"""
    from . import preview
    preview.STATE['building'] = True
    try:
        settings = material.w3d
        settings.passes.clear()
        settings.is_w3d = True
        settings.is_house_colourable = any(each.get('isHouseColourable') for each in recorded.get('passes', []))
        for index, recorded_pass in enumerate(recorded.get('passes', [])):
            values = recorded_pass.get('settings', {})
            settings_pass = settings.passes.add()
            settings_pass.has_vertex_colours = bool(recorded_pass.get('hasVertexColours')) and has_vertex_colours
            kept = []
            vertex = values.get('vertexMaterial')
            settings_pass.has_vertex_material = vertex is not None
            if vertex:
                for prop, _label, _default in VERTEX_COLOURS:
                    setattr(settings_pass, prop, [min(max(float(each), 0.0), 1.0) for each in vertex[prop]])
                for prop in ('shininess', 'opacity', 'translucency'):
                    setattr(settings_pass, prop, float(vertex[prop]))
                for prop, key, _label in VERTEX_FLAGS:
                    setattr(settings_pass, prop, bool(vertex.get(key)))
            shader = values.get('shader')
            settings_pass.has_shader = shader is not None
            if shader:
                for prop, key, items, _label, _default in SHADER_FIELDS:
                    set_enum(settings_pass, prop, items, int(shader.get(key, 0)), kept, prop)
            for stage_index, recorded_stage in enumerate(values.get('stages', [])):
                load_stage(settings_pass.stages.add(), recorded_stage, uv_maps.get((index, stage_index)))
            fx = values.get('fx')
            settings_pass.has_fx = fx is not None
            if fx:
                settings_pass.fx_shader = fx.get('shader', '')
                settings_pass.fx_technique = int(fx.get('technique', 0))
                for recorded_property in fx.get('properties', []):
                    load_fx_property(settings_pass.fx_properties.add(), recorded_property)
            settings_pass.kept = ','.join(kept)
    finally:
        preview.STATE['building'] = False


def load_mesh(obj, recorded):
    from . import preview
    preview.STATE['building'] = True
    try:
        settings = obj.w3d
        settings.is_w3d = True
        settings.geometry = recorded.get('geometry', 'normal')
        for prop, key in MESH_FLAGS:
            setattr(settings, prop, bool(recorded.get(key)))
        settings.collision = set(recorded.get('collision', []))
        settings.sort_level = int(recorded.get('sortLevel', 0))
        settings.user_text = str(recorded.get('userText', '')).replace('\r\n', '\n').replace('\n', '\\n')
    finally:
        preview.STATE['building'] = False


# Writing the properties as bigFS reads them back

def get_item_number(items, identifier):
    return next(number for each, _label, _description, number in items if each == identifier)


def get_mapper_name(identifier):
    return identifier if identifier in BIGFS_MAPPER_NAMES else 'TYPE_%d' % MAPPER_NUMBER[identifier]


def describe_stage(stage, has_vertex_material):
    kept = set(each for each in stage.kept.split(',') if each)
    out = {}
    if stage.has_texture:
        texture = {'name': stage.texture}
        for prop, key in TEXTURE_FLAGS:
            texture[key] = getattr(stage, prop)
        if 'animation' not in kept:
            texture['animation'] = get_item_number(TEXTURE_ANIMATIONS, stage.animation)
        texture['frameCount'] = stage.frame_count
        texture['frameRate'] = stage.frame_rate
        out['texture'] = texture
    if stage.has_mapper and has_vertex_material and 'mapper' not in kept:
        out['mapper'] = {
            'type': get_mapper_name(stage.mapper),
            'args': {key: getattr(stage, MAPPER_ARGUMENTS[key][0]) for key in ARGUMENTS_OF_MAPPER.get(stage.mapper, ())},
        }
    return out


def describe_fx_property(item):
    if item.type == 'texture':
        value = item.text
    elif item.type == 'float':
        value = item.number
    elif item.type in ('float2', 'float3', 'float4'):
        width = {'float2': 2, 'float3': 3, 'float4': 4}[item.type]
        source = item.colour if is_colour_name(item.name) else item.vector
        value = list(source)[:width]
    elif item.type == 'int':
        value = item.whole
    else:
        value = item.flag
    return {'name': item.name, 'type': item.type, 'value': value}


def is_colour_name(name):
    return 'color' in name.lower() or 'colour' in name.lower()


def describe_material(material):
    passes = []
    for settings_pass in material.w3d.passes:
        kept = set(each for each in settings_pass.kept.split(',') if each)
        out = {'stages': [describe_stage(stage, settings_pass.has_vertex_material) for stage in settings_pass.stages]}
        if settings_pass.has_vertex_material:
            vertex = {prop: list(getattr(settings_pass, prop)) for prop, _label, _default in VERTEX_COLOURS}
            vertex.update({prop: getattr(settings_pass, prop) for prop in ('shininess', 'opacity', 'translucency')})
            vertex.update({key: getattr(settings_pass, prop) for prop, key, _label in VERTEX_FLAGS})
            out['vertexMaterial'] = vertex
        if settings_pass.has_shader:
            shader = {}
            for prop, key, items, _label, _default in SHADER_FIELDS:
                if prop not in kept:
                    shader[key] = get_item_number(items, getattr(settings_pass, prop))
            out['shader'] = shader
        if settings_pass.has_fx:
            out['fx'] = {
                'shader': settings_pass.fx_shader,
                'technique': settings_pass.fx_technique,
                'properties': [describe_fx_property(item) for item in settings_pass.fx_properties if item.name],
            }
        passes.append(out)
    return {'passes': passes}


def describe_mesh(obj):
    settings = obj.w3d
    out = {key: getattr(settings, prop) for prop, key in MESH_FLAGS}
    out.update({
        'geometry': settings.geometry,
        'collision': [identifier for identifier, _l, _d, _n in COLLISION_TYPES if identifier in settings.collision],
        'sortLevel': settings.sort_level,
        'userText': settings.user_text.replace('\\n', '\r\n'),
    })
    return out


def write_extras():
    """Writes every W3D material's and mesh object's settings as JSON text custom properties, which the glTF exporter
    writes into the extras bigFS reads; gives what takes them away again"""
    written = []
    for material in bpy.data.materials:
        if material.w3d.is_w3d:
            material[MATERIAL_SETTINGS_PROPERTY] = json.dumps(describe_material(material))
            written.append(material)
    for obj in bpy.data.objects:
        if obj.type == 'MESH' and obj.w3d.is_w3d:
            obj[MESH_SETTINGS_PROPERTY] = json.dumps(describe_mesh(obj))
            written.append(obj)

    def remove():
        for owner in written:
            for key in (MATERIAL_SETTINGS_PROPERTY, MESH_SETTINGS_PROPERTY):
                if key in owner:
                    del owner[key]
    return remove


# Settings for a material made in Blender, taken from how it looks

def find_linked_image(socket):
    """Finds the image a socket shows, through any mixes and colour nodes on the way"""
    seen = 0
    while socket is not None and socket.is_linked and seen < 16:
        node = socket.links[0].from_node
        if node.type == 'TEX_IMAGE':
            return node.image
        socket = next((each for each in node.inputs if each.is_linked and each.type in ('RGBA', 'VECTOR')), None)
        seen += 1
    return None


def get_texture_name(image):
    """Names the texture the game loads for an image: its stem with .tga, which the game reads as the .dds beside it"""
    import os
    stem = os.path.splitext(os.path.basename(bpy.path.abspath(image.filepath)) if image.filepath else image.name)[0]
    return image.get('bigfs_texture') or (stem + '.tga')


def to_gamma(value):
    """Converts a linear channel, as a node socket holds it, into the stored value the game draws"""
    value = min(max(value, 0.0), 1.0)
    return value * 12.92 if value <= 0.0031308 else 1.055 * value ** (1 / 2.4) - 0.055


def give_mesh_settings(obj):
    """Gives a mesh object W3D header settings: drawn as modelled, or as a skin when an armature bends it"""
    from . import preview
    preview.STATE['building'] = True
    try:
        settings = obj.w3d
        settings.is_w3d = True
        is_skin = any(modifier.type == 'ARMATURE' and modifier.object is not None for modifier in obj.modifiers)
        settings.geometry = 'skin' if is_skin else 'normal'
        settings.collision = set()
    finally:
        preview.STATE['building'] = False


def settings_from_look(material):
    """Gives a material one W3D pass taken from its Principled BSDF: the base colour's texture and colour, the
    emission as its glow, and its alpha as opacity and blend"""
    from . import preview
    preview.STATE['building'] = True
    try:
        tree = material.node_tree if material.use_nodes else None
        principled = next((node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED'), None) if tree else None
        settings = material.w3d
        settings.passes.clear()
        settings.is_w3d = True
        settings_pass = settings.passes.add()
        settings_pass.has_vertex_material = True
        settings_pass.has_shader = True
        base = principled.inputs['Base Color'] if principled else None
        image = find_linked_image(base) if base is not None else None
        colour = tuple(base.default_value)[:3] if base is not None and not base.is_linked else tuple(material.diffuse_color)[:3]
        settings_pass.diffuse = (1, 1, 1) if image is not None else [to_gamma(each) for each in colour]
        settings_pass.shininess = 1.0
        settings_pass.ambient = settings_pass.diffuse
        emission = principled.inputs.get('Emission Color') if principled else None
        strength = principled.inputs.get('Emission Strength') if principled else None
        if emission is not None and strength is not None:
            glow = (1.0, 1.0, 1.0) if emission.is_linked else tuple(emission.default_value)[:3]
            settings_pass.emissive = [to_gamma(each * strength.default_value) for each in glow]
        alpha = principled.inputs.get('Alpha') if principled else None
        is_cutout = getattr(material, 'blend_method', '') == 'CLIP'
        is_blended = (alpha is not None and (alpha.is_linked or alpha.default_value < 1)) and not is_cutout
        settings_pass.opacity = alpha.default_value if alpha is not None and not alpha.is_linked else 1.0
        settings_pass.src_blend, settings_pass.dest_blend, settings_pass.depth_mask = BLEND_PRESETS['ALPHA' if is_blended else 'OPAQUE']
        settings_pass.alpha_test = 'ENABLE' if is_cutout else 'DISABLE'
        settings_pass.texturing = 'ENABLE' if image is not None else 'DISABLE'
        settings_pass.primary_gradient = 'MODULATE'
        for _stage in range(2):
            settings_pass.stages.add()
        stage = settings_pass.stages[0]
        stage.has_mapper = True
        if image is not None:
            stage.has_texture = True
            stage.texture = get_texture_name(image)
            stage.uv_map = ''
    finally:
        preview.STATE['building'] = False


CLASSES = (W3DStage, W3DFxProperty, W3DPass, W3DMaterial, W3DMesh)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Material.w3d = PointerProperty(type=W3DMaterial)
    bpy.types.Object.w3d = PointerProperty(type=W3DMesh)


def unregister():
    del bpy.types.Object.w3d
    del bpy.types.Material.w3d
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
