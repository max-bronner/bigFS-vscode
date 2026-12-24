# The preview of a W3D material: its node tree built from its W3D settings,
# again on every change, so what the panels say is what the viewport shows.
# It is an approximation of the game's fixed-function and effect shading:
# the textures, colours, emissive glow, lighting mode, second stage, blend,
# alpha test and later passes, with texture motion played by drivers on
# Mapping nodes. The node tree is the preview's own; bigFS reads the settings,
# never the nodes.

import os

import bpy

from .settings import ARGUMENTS_OF_MAPPER, MAPPER_ARGUMENTS, is_colour_name

# `building` is set while the add-on itself fills settings, so their update callbacks do not rebuild each time
STATE = {'building': False}
TEXTURE_PROPERTY = 'bigfs_texture'
DERIVED_PREFIX = '_bigfs_'
ALPHA_REFERENCE = 96 / 255
# The drivers' time: the scene's frame in seconds, with `fr` the scene's frames a second
SECONDS = 'frame / fr'
TWO_PI = '2 * pi'
# DetailColorFuncType by number: how the second stage's colour meets the first's, as a mix and its factor
DETAIL_COLOUR_MIXES = {1: ('MIX', 1.0), 2: ('MULTIPLY', 1.0), 4: ('ADD', 1.0), 5: ('SUBTRACT', 1.0),
                       9: ('LINEAR_LIGHT', 0.5), 10: ('LINEAR_LIGHT', 0.5), 11: ('MULTIPLY', 1.0), 12: ('ADD', 1.0)}
ADDITIVE_BLENDS = {'additive', 'addScaledByAlpha', 'addScaledByColor', 'addInverseScaledByColor'}
ENUM_NUMBER = {}


def number_of(settings, prop):
    """Gives an enum property's stored number"""
    return settings.bl_rna.properties[prop].enum_items[getattr(settings, prop)].value


def classify_blend(settings):
    """Names a shader's framebuffer operation from its factors, as bigFS's preview does"""
    src, dest = number_of(settings, 'src_blend'), number_of(settings, 'dest_blend')
    if dest == 0:
        return 'opaque'
    if dest == 1:
        return 'additive'
    if settings.alpha_test == 'ENABLE' and settings.depth_mask == 'ON':
        return 'opaque'
    if src == 0 and dest == 2:
        return 'multiply'
    if src == 1 and dest == 2:
        return 'addScaledByColor'
    if src == 1 and dest == 3:
        return 'addInverseScaledByColor'
    return 'addScaledByAlpha' if src == 1 and dest == 4 else 'alpha'


# Nodes

def find_input(node, name, kind=None):
    return next((socket for socket in node.inputs if socket.name == name and (kind is None or socket.type == kind)), None)


def find_output(node, kind):
    return next((socket for socket in node.outputs if socket.type == kind), None)


def connect(tree, value, socket):
    if isinstance(value, bpy.types.NodeSocket):
        tree.links.new(value, socket)
    elif value is not None:
        socket.default_value = value


def add_mix(tree, blend_type, colour_a, colour_b, factor=1.0):
    """Adds a colour mix of two sockets or values, giving its result socket"""
    mix = tree.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = blend_type
    mix.clamp_result = True
    connect(tree, colour_a, find_input(mix, 'A', 'RGBA'))
    connect(tree, colour_b, find_input(mix, 'B', 'RGBA'))
    connect(tree, factor, find_input(mix, 'Factor', 'VALUE'))
    return find_output(mix, 'RGBA')


def add_math(tree, operation, value_a, value_b=0.0):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = operation
    for socket, value in zip(node.inputs, (value_a, value_b)):
        connect(tree, value, socket)
    return node.outputs[0]


def feed(tree, node, name, value):
    socket = find_input(node, name)
    if socket is not None:
        connect(tree, value, socket)


def rgba(colour, alpha=1.0):
    return (colour[0], colour[1], colour[2], alpha)


def find_image(texture):
    """Finds the image showing a W3D texture: the one bigFS loaded for it, else one whose name or file has its stem"""
    if not texture:
        return None
    key = texture.lower()
    stem = os.path.splitext(os.path.basename(key))[0]
    for image in bpy.data.images:
        if image.get(TEXTURE_PROPERTY, '') == key:
            return image
    for image in bpy.data.images:
        names = (image.name, os.path.basename(bpy.path.abspath(image.filepath)) if image.filepath else '')
        if any(os.path.splitext(name.lower())[0] == stem for name in names if name):
            return image
    return None


# Texture motion: drivers on Mapping nodes reading the stage's mapper arguments live

def add_driver(owner, path, index, expression, variables, material):
    """Drives owner's property at `path` by a simple expression (no Python runs) of the material's settings and the
    scene's frame rate; a variable's source None is the frame rate, any other a data path on the material"""
    curve = owner.driver_add(path, index) if index is not None else owner.driver_add(path)
    driver = curve.driver
    driver.type = 'SCRIPTED'
    driver.expression = expression
    for name, source in variables.items():
        variable = driver.variables.new()
        variable.name = name
        variable.type = 'SINGLE_PROP'
        target = variable.targets[0]
        if source is None:
            target.id_type = 'SCENE'
            target.id = bpy.context.scene
            target.data_path = 'render.fps'
        else:
            target.id_type = 'MATERIAL'
            target.id = material
            target.data_path = source
    driver.is_valid = True
    return curve


def add_mapping_node(tree, name):
    node = tree.nodes.new('ShaderNodeMapping')
    node.name = name
    node.label = name
    return node


def drive_vector(material, node, socket, expressions, variables):
    """Drives the x, y and z of a Mapping node's socket by expressions, None leaving a component alone"""
    path = 'nodes["%s"].inputs["%s"].default_value' % (node.name, socket)
    for index, expression in enumerate(expressions):
        if expression is not None:
            add_driver(material.node_tree, path, index, expression, variables, material)


def add_derived(material, name, expression, variables):
    """Adds a helper property a driver computes, for a driver too long for one expression"""
    key = DERIVED_PREFIX + name
    material[key] = 0.0
    add_driver(material, '["' + key + '"]', None, expression, variables, material)
    return '["' + key + '"]'


def add_motion_nodes(material, image_node, source, stage_path, mapper, tag):
    """Puts the Mapping nodes that play a mapper between the coordinates and the image node; false for a mapper with
    no faithful driver, which then shows the stored coordinates"""
    if mapper not in ('LINEAR_OFFSET', 'SCALE', 'ROTATE', 'SINE_LINEAR_OFFSET', 'STEP_LINEAR_OFFSET', 'GRID'):
        return False
    tree = material.node_tree
    variables = {key: stage_path + '.' + MAPPER_ARGUMENTS[key][0] for key in ARGUMENTS_OF_MAPPER[mapper]}
    variables['fr'] = None
    first = add_mapping_node(tree, 'w3d_motion_' + tag)
    last = first
    # The game moves coordinates with V running from the top, as the W3D viewer does; Blender's run from the bottom,
    # v = 1 - v_game, so every V term is mirrored: an offset changes sign and a scale pivots on v = 1, not 0
    if mapper in ('LINEAR_OFFSET', 'SCALE'):
        drive_vector(material, first, 'Scale', ['UScale', 'VScale', None], variables)
        scroll_u, scroll_v = ('-UPerSec * ' + SECONDS, ' + VPerSec * ' + SECONDS) if mapper == 'LINEAR_OFFSET' else ('0', '')
        drive_vector(material, first, 'Location', [scroll_u, '1 - VScale' + scroll_v, None], variables)
    elif mapper == 'ROTATE':
        # A Mapping node scales, turns, then moves, so the coordinates take three: to the centre, turn, scale back out.
        # Mirrored in V, the centre is at 1 - VCenter and the turn goes the other way
        drive_vector(material, first, 'Location', ['-UCenter', 'VCenter - 1', None], variables)
        turn = add_mapping_node(tree, 'w3d_motion_' + tag + '_turn')
        tree.links.new(first.outputs['Vector'], turn.inputs['Vector'])
        drive_vector(material, turn, 'Rotation', [None, None, TWO_PI + ' * Speed * ' + SECONDS], variables)
        last = add_mapping_node(tree, 'w3d_motion_' + tag + '_scale')
        tree.links.new(turn.outputs['Vector'], last.inputs['Vector'])
        drive_vector(material, last, 'Location', ['UCenter', '1 - VCenter', None], variables)
        drive_vector(material, last, 'Scale', ['UScale', 'VScale', None], variables)
    elif mapper == 'SINE_LINEAR_OFFSET':
        drive_vector(material, first, 'Location', [
            'UAmp * sin(' + TWO_PI + ' * UFreq * ' + SECONDS + ' + UPhase)',
            '-VAmp * sin(' + TWO_PI + ' * VFreq * ' + SECONDS + ' + VPhase)', None], variables)
    elif mapper == 'STEP_LINEAR_OFFSET':
        # The jumps counted in whole milliseconds as the game does, the sign that of the rate
        jumps = ('(1 if SPS > 0 else -1) * floor(floor(' + SECONDS + ' * 1000) / max(1, floor(1000 / max(abs(SPS), 0.000001))))')
        drive_vector(material, first, 'Location', ['-UStep * ' + jumps, 'VStep * ' + jumps, None], variables)
    elif mapper == 'GRID':
        # The cell showing, counted in whole milliseconds as the game does, through helper properties; the sheet's rows
        # count down from its top, so a later row is lower in Blender's coordinates
        count = add_derived(material, tag + '_cells', 'floor(Last) if Last >= 1 else pow(pow(2, min(max(floor(Log2Width), 0), 8)), 2)', variables)
        width = add_derived(material, tag + '_width', 'pow(2, min(max(floor(Log2Width), 0), 8))', variables)
        variables = dict(variables, cells=count, width=width)
        start = add_derived(material, tag + '_start', 'cells - 1 - fmod(max(0, floor(Offset)), cells) if FPS < 0 else fmod(max(0, floor(Offset)), cells)', variables)
        steps = add_derived(material, tag + '_steps', '(1 if FPS > 0 else -1) * floor(floor(' + SECONDS + ' * 1000) / max(1, floor(1000 / max(abs(FPS), 0.000001)))) if FPS != 0 else 0', variables)
        cell = add_derived(material, tag + '_cell', 'fmod(fmod(start + steps, cells) + cells, cells)', dict(variables, start=start, steps=steps))
        drive_vector(material, first, 'Location', ['fmod(cell, width) / width', '-fmod(floor(cell / width), width) / width', None],
                     dict(variables, cell=cell))
    tree.links.new(source, first.inputs['Vector'])
    tree.links.new(last.outputs['Vector'], image_node.inputs['Vector'])
    return True


def clear_drivers(material):
    for owner in (material, material.node_tree):
        data = owner.animation_data if owner is not None else None
        for curve in list(data.drivers) if data else []:
            data.drivers.remove(curve)
    for key in [key for key in material.keys() if key.startswith(DERIVED_PREFIX)]:
        del material[key]


def refresh_drivers(material):
    """Makes Blender evaluate a material's drivers again: it judged some before the properties they read were set"""
    for owner in (material, material.node_tree):
        data = owner.animation_data if owner is not None else None
        for curve in (data.drivers if data else []):
            curve.driver.is_valid = True
    material.update_tag()
    if material.node_tree is not None:
        material.node_tree.update_tag()


# Stages and passes

def add_image(material, texture, uv_map, stage=None, stage_path=None, tag=''):
    """Adds the image node of a texture read through its UV map and the stage's motion, or None when no image shows
    the texture"""
    image = find_image(texture)
    if image is None:
        return None
    tree = material.node_tree
    node = tree.nodes.new('ShaderNodeTexImage')
    node.image = image
    if stage is not None and stage.clamp_u and stage.clamp_v:
        node.extension = 'EXTEND'
    coordinates = tree.nodes.new('ShaderNodeUVMap')
    coordinates.uv_map = uv_map or ''
    source = coordinates.outputs['UV']
    if stage is not None and stage.has_mapper and stage.mapper != 'UV':
        try:
            if add_motion_nodes(material, node, source, stage_path, stage.mapper, tag):
                return node
        except Exception as error:  # A mapper that cannot be played shows the stored coordinates
            print('bigFS: the texture motion of ' + material.name + ' shows still: ' + str(error))
    tree.links.new(source, node.inputs['Vector'])
    return node


def apply_detail(tree, base, node, function, base_alpha):
    """Combines the second stage's colour with the first's by DetailColorFuncType"""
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


def find_vertex_colours(material):
    owner = next((obj for obj in bpy.data.objects if obj.type == 'MESH' and material.name in obj.data.materials), None)
    colours = owner.data.color_attributes if owner is not None else []
    return colours[0].name if len(colours) else ''


def build_surface(material, tree, colour, alpha, emission, blend, alpha_test, unlit, specular=None, roughness=1.0, normal=None):
    """Builds the shader of a first pass from its colour, alpha and glow, giving the surface socket"""
    if alpha_test and alpha is not None:
        alpha = add_math(tree, 'GREATER_THAN', alpha, ALPHA_REFERENCE)
    if unlit or blend in ADDITIVE_BLENDS or blend == 'multiply':
        glow = tree.nodes.new('ShaderNodeEmission')
        connect(tree, colour, glow.inputs['Color'])
        transparent = tree.nodes.new('ShaderNodeBsdfTransparent')
        if blend in ADDITIVE_BLENDS:
            if blend == 'addScaledByAlpha' and alpha is not None:
                connect(tree, alpha, glow.inputs['Strength'])
            add = tree.nodes.new('ShaderNodeAddShader')
            tree.links.new(transparent.outputs[0], add.inputs[0])
            tree.links.new(glow.outputs[0], add.inputs[1])
            material.surface_render_method = 'BLENDED'
            return add.outputs[0]
        if blend == 'multiply':
            connect(tree, colour, transparent.inputs['Color'])
            material.surface_render_method = 'BLENDED'
            return transparent.outputs[0]
        mix = tree.nodes.new('ShaderNodeMixShader')
        connect(tree, alpha if (blend == 'alpha' or alpha_test) and alpha is not None else 1.0, mix.inputs[0])
        tree.links.new(transparent.outputs[0], mix.inputs[1])
        tree.links.new(glow.outputs[0], mix.inputs[2])
        material.surface_render_method = 'BLENDED' if blend == 'alpha' else 'DITHERED'
        return mix.outputs[0]
    principled = tree.nodes.new('ShaderNodeBsdfPrincipled')
    feed(tree, principled, 'Base Color', colour)
    feed(tree, principled, 'Metallic', 0.0)
    feed(tree, principled, 'Roughness', roughness)
    if specular is not None and any(specular):
        feed(tree, principled, 'Specular Tint', rgba(specular))
        feed(tree, principled, 'Specular IOR Level', 1.0)
    else:
        # The game's fixed-function lighting has no highlight unless asked
        feed(tree, principled, 'Specular IOR Level', 0.0)
    if emission is not None:
        feed(tree, principled, 'Emission Color', emission)
        feed(tree, principled, 'Emission Strength', 1.0)
    if normal is not None:
        feed(tree, principled, 'Normal', normal)
    if alpha is not None and (blend == 'alpha' or alpha_test):
        feed(tree, principled, 'Alpha', alpha)
    material.surface_render_method = 'BLENDED' if blend == 'alpha' else 'DITHERED'
    return principled.outputs[0]


def build_fixed_pass(material, settings, index, colour_name):
    """Builds a fixed-function pass, giving its colour and alpha sockets and what else the surface needs"""
    tree = material.node_tree
    path = 'w3d.passes[%d]' % index
    stages = settings.stages
    texturing = settings.texturing == 'ENABLE' or not settings.has_shader
    image = None
    if texturing and len(stages) and stages[0].texture:
        image = add_image(material, stages[0].texture, stages[0].uv_map, stages[0], path + '.stages[0]', '%d_0' % index)
    colour = image.outputs['Color'] if image is not None else (1, 1, 1, 1)
    alpha = image.outputs['Alpha'] if image is not None else None
    if settings.has_vertex_material:
        alpha = add_math(tree, 'MULTIPLY', alpha, settings.opacity) if alpha is not None else settings.opacity
    detail = number_of(settings, 'detail_color') if settings.has_shader else 0
    if detail and len(stages) > 1 and stages[1].texture and texturing:
        node = add_image(material, stages[1].texture, stages[1].uv_map or stages[0].uv_map, stages[1], path + '.stages[1]', '%d_1' % index)
        if node is not None:
            colour = apply_detail(tree, colour, node, detail, alpha if isinstance(alpha, bpy.types.NodeSocket) else None)
    if settings.has_vertex_colours and colour_name:
        colours = tree.nodes.new('ShaderNodeVertexColor')
        colours.layer_name = colour_name
        colour = add_mix(tree, 'MULTIPLY', colour, colours.outputs['Color'])
        alpha = add_math(tree, 'MULTIPLY', alpha if alpha is not None else 1.0, colours.outputs['Alpha'])
    gradient = settings.primary_gradient if settings.has_shader else 'MODULATE'
    unlit = gradient == 'DISABLE'
    base = colour
    emission = None
    if settings.has_vertex_material and not unlit:
        base = add_mix(tree, 'MULTIPLY', colour, rgba(settings.diffuse))
        if any(settings.emissive):
            emission = add_mix(tree, 'MULTIPLY', colour, rgba(settings.emissive))
    if gradient == 'ADD':
        emission = colour if emission is None else add_mix(tree, 'ADD', emission, colour)
    if gradient == 'MODULATE2X':
        base = add_mix(tree, 'MULTIPLY', base, (2, 2, 2, 1))
        if emission is not None:
            emission = add_mix(tree, 'MULTIPLY', emission, (2, 2, 2, 1))
    specular = tuple(settings.specular) if settings.has_vertex_material and settings.secondary_gradient == 'ENABLE' else None
    roughness = min(1.0, max(0.05, (2.0 / (settings.shininess + 2.0)) ** 0.5)) if specular else 1.0
    blend = classify_blend(settings) if settings.has_shader else 'opaque'
    alpha_test = settings.has_shader and settings.alpha_test == 'ENABLE'
    return build_surface(material, tree, base, alpha, emission, blend, alpha_test, unlit, specular, roughness), image


def read_fx(settings):
    """Gives a shader material's parameters by lower-case name"""
    values = {}
    for item in settings.fx_properties:
        if item.type == 'texture':
            values[item.name.lower()] = item.text
        elif item.type == 'float':
            values[item.name.lower()] = item.number
        elif item.type in ('float2', 'float3', 'float4'):
            width = {'float2': 2, 'float3': 3, 'float4': 4}[item.type]
            values[item.name.lower()] = tuple(item.colour if is_colour_name(item.name) else item.vector)[:width]
        elif item.type == 'int':
            values[item.name.lower()] = item.whole
        else:
            values[item.name.lower()] = item.flag
    return values


def build_fx_pass(material, settings, index):
    """Builds a shader-material pass from its effect's named parameters, giving its surface and its image node"""
    tree = material.node_tree
    values = read_fx(settings)
    stages = settings.stages
    uv_map = stages[0].uv_map if len(stages) else ''
    texture = values.get('diffusetexture') or values.get('texture_0')
    image = add_image(material, texture, uv_map) if isinstance(texture, str) else None
    colour = image.outputs['Color'] if image is not None else (1, 1, 1, 1)
    alpha = image.outputs['Alpha'] if image is not None else None
    diffuse = values.get('diffusecolor') or values.get('colordiffuse')
    base = add_mix(tree, 'MULTIPLY', colour, rgba(diffuse[:3])) if isinstance(diffuse, tuple) and len(diffuse) >= 3 else colour
    glow = values.get('coloremissive')
    emission = add_mix(tree, 'MULTIPLY', colour, rgba(glow[:3])) if isinstance(glow, tuple) and len(glow) >= 3 and any(glow[:3]) else None
    unlit = settings.fx_shader.lower() == 'simple.fx'
    normal = None
    normal_texture = values.get('normalmap')
    if isinstance(normal_texture, str) and not unlit:
        node = add_image(material, normal_texture, uv_map)
        if node is not None:
            node.image.colorspace_settings.name = 'Non-Color'
            mapped = tree.nodes.new('ShaderNodeNormalMap')
            mapped.uv_map = uv_map or ''
            scale = values.get('bumpscale')
            mapped.inputs['Strength'].default_value = float(scale) if isinstance(scale, (int, float)) else 1.0
            tree.links.new(node.outputs['Color'], mapped.inputs['Color'])
            normal = mapped.outputs['Normal']
    specular = values.get('specularcolor') or values.get('colorspecular')
    specular = tuple(specular[:3]) if isinstance(specular, tuple) and len(specular) >= 3 else None
    exponent = values.get('specularexponent') or values.get('shininess') or 1.0
    roughness = min(1.0, max(0.05, (2.0 / (float(exponent) + 2.0)) ** 0.5)) if specular else 1.0
    mode = values.get('blendmode', 0)
    blend = {1: 'alpha', 2: 'additive'}.get(int(mode) if isinstance(mode, (int, float)) else 0, 'opaque')
    if values.get('alphablendingenable') is True and blend == 'opaque':
        blend = 'alpha'
    alpha_test = values.get('alphatestenable') is True
    surface = build_surface(material, tree, emission if unlit and emission is not None else base, alpha, None if unlit else emission,
                            blend, alpha_test, unlit, specular, roughness, normal)
    return surface, image


def add_later_pass(material, tree, surface, settings, index):
    """Adds a pass drawn over the first: multiplied into, added onto or blended over the surface"""
    path = 'w3d.passes[%d]' % index
    stages = settings.stages
    if not len(stages) or not stages[0].texture:
        return surface
    node = add_image(material, stages[0].texture, stages[0].uv_map, stages[0], path + '.stages[0]', '%d_0' % index)
    if node is None:
        return surface
    blend = classify_blend(settings) if settings.has_shader else 'opaque'
    if blend in ADDITIVE_BLENDS:
        glow = tree.nodes.new('ShaderNodeEmission')
        tree.links.new(node.outputs['Color'], glow.inputs['Color'])
        add = tree.nodes.new('ShaderNodeAddShader')
        tree.links.new(surface, add.inputs[0])
        tree.links.new(glow.outputs[0], add.inputs[1])
        return add.outputs[0]
    if blend == 'multiply':
        shade = tree.nodes.new('ShaderNodeBsdfTransparent')
        tree.links.new(node.outputs['Color'], shade.inputs['Color'])
        mix = tree.nodes.new('ShaderNodeMixShader')
        mix.inputs[0].default_value = 0.5
        tree.links.new(surface, mix.inputs[1])
        tree.links.new(shade.outputs[0], mix.inputs[2])
        return mix.outputs[0]
    over = tree.nodes.new('ShaderNodeBsdfDiffuse')
    tree.links.new(node.outputs['Color'], over.inputs['Color'])
    mix = tree.nodes.new('ShaderNodeMixShader')
    tree.links.new(node.outputs['Alpha'] if blend == 'alpha' else node.outputs['Alpha'], mix.inputs[0])
    tree.links.new(surface, mix.inputs[1])
    tree.links.new(over.outputs[0], mix.inputs[2])
    return mix.outputs[0]


def lay_out(tree):
    """Spreads the nodes into columns by their distance from the output, so the tree can be read"""
    output = next((node for node in tree.nodes if node.type == 'OUTPUT_MATERIAL'), None)
    depth = {}

    def visit(node, level):
        if depth.get(node, -1) >= level or level > 64:
            return
        depth[node] = level
        for socket in node.inputs:
            for link in socket.links:
                visit(link.from_node, level + 1)
    if output is not None:
        visit(output, 0)
    rows = {}
    for node in tree.nodes:
        level = depth.get(node, 0)
        row = rows.get(level, 0)
        rows[level] = row + 1
        node.location = (-level * 260, -row * 220)


def build_preview(material):
    """Rebuilds a W3D material's nodes from its settings"""
    settings = material.w3d
    if not settings.is_w3d or not len(settings.passes):
        return
    STATE['building'] = True
    try:
        material.use_nodes = True
        tree = material.node_tree
        clear_drivers(material)
        tree.nodes.clear()
        output = tree.nodes.new('ShaderNodeOutputMaterial')
        colour_name = find_vertex_colours(material)
        first = settings.passes[0]
        if first.has_fx and not first.has_vertex_material:
            surface, image = build_fx_pass(material, first, 0)
        else:
            surface, image = build_fixed_pass(material, first, 0, colour_name)
        for index, later in enumerate(list(settings.passes)[1:], 1):
            surface = add_later_pass(material, tree, surface, later, index)
        tree.links.new(surface, output.inputs['Surface'])
        if image is not None:
            # Texture paint and the image editor work on the image the first stage shows
            tree.nodes.active = image
        lay_out(tree)
        refresh_drivers(material)
        if getattr(bpy.context.scene, 'w3d_motion_helpers', False):
            from . import helpers
            helpers.show_material(material)
    except Exception as error:  # A preview that cannot be built leaves the settings as they are
        print('bigFS: the preview of ' + material.name + ' could not be built: ' + str(error))
    finally:
        STATE['building'] = False


def show_mesh_settings(obj):
    """Shows what of a mesh's settings the viewport can: a hidden mesh as a wireframe, a two-sided one without
    back-face culling"""
    settings = obj.w3d
    if not settings.is_w3d or obj.type != 'MESH':
        return
    obj.display_type = 'WIRE' if settings.hidden else 'TEXTURED'
    for material in obj.data.materials:
        if material is not None:
            material.use_backface_culling = not settings.two_sided
