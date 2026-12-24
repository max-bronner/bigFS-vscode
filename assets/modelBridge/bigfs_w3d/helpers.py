# Motion helpers: empties that show on the model where and which way its
# textures move, for seeing a mapper rather than reading its numbers. A
# scroll or step scroll gets an arrow the way the image flows, a rotation a
# ring at its centre on the surface, a sway a double arrow along its axis.
# They live in the W3D helpers collection, follow every change of the
# settings, and are left out of every export; nothing of them is saved back.

import math

import bpy
from mathutils import Matrix, Vector

HELPER_PROPERTY = 'bigfs_helper'
COLLECTION = 'W3D helpers'
SHOWN_MAPPERS = ('LINEAR_OFFSET', 'STEP_LINEAR_OFFSET', 'ROTATE', 'SINE_LINEAR_OFFSET')


def get_collection(create):
    collection = bpy.data.collections.get(COLLECTION)
    if collection is None and create:
        collection = bpy.data.collections.new(COLLECTION)
        bpy.context.scene.collection.children.link(collection)
    return collection


def remove_helpers(material_name=None):
    for obj in [each for each in bpy.data.objects if each.get(HELPER_PROPERTY) is not None]:
        if material_name is None or obj[HELPER_PROPERTY] == material_name:
            bpy.data.objects.remove(obj)


def list_triangles(obj, material, uv_name):
    """Gives each triangle of the faces drawing `material` as its three points and UVs, in the object's space"""
    mesh = obj.data
    slots = {index for index, each in enumerate(mesh.materials) if each == material}
    layer = mesh.uv_layers.get(uv_name) if uv_name else mesh.uv_layers.active
    if layer is None or not slots:
        return []
    mesh.calc_loop_triangles()
    triangles = []
    for triangle in mesh.loop_triangles:
        if triangle.material_index not in slots:
            continue
        points = [mesh.vertices[index].co.copy() for index in triangle.vertices]
        uvs = [layer.data[loop].uv.copy() for loop in triangle.loops]
        triangles.append((points, uvs))
    return triangles


def locate(triangles, uv):
    """Finds the point of the surface at `uv`: inside the triangle holding it, else at the nearest triangle's middle.
    Gives the point, the triangle's normal and the directions U and V grow in, all in the object's space"""
    best = None
    for points, uvs in triangles:
        (a, b, c) = uvs
        d = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
        if abs(d) < 1e-12:
            continue
        s = ((uv[0] - a.x) * (c.y - a.y) - (c.x - a.x) * (uv[1] - a.y)) / d
        t = ((b.x - a.x) * (uv[1] - a.y) - (uv[0] - a.x) * (b.y - a.y)) / d
        inside = s >= -1e-6 and t >= -1e-6 and s + t <= 1 + 1e-6
        middle = (a + b + c) / 3
        distance = 0.0 if inside else (Vector(uv) - middle).length
        if best is None or distance < best[0]:
            point = points[0] + (points[1] - points[0]) * s + (points[2] - points[0]) * t if inside else sum(points, Vector()) / 3
            best = (distance, point, points, uvs, d)
        if inside:
            break
    if best is None:
        return None
    _distance, point, points, uvs, d = best
    edge1, edge2 = points[1] - points[0], points[2] - points[0]
    du1, dv1 = uvs[1].x - uvs[0].x, uvs[1].y - uvs[0].y
    du2, dv2 = uvs[2].x - uvs[0].x, uvs[2].y - uvs[0].y
    along_u = (edge1 * dv2 - edge2 * dv1) / d
    along_v = (edge2 * du1 - edge1 * du2) / d
    return point, edge1.cross(edge2).normalized(), along_u, along_v


def middle_of(triangles):
    uvs = [uv for _points, each in triangles for uv in each]
    return (sum(uv.x for uv in uvs) / len(uvs), sum(uv.y for uv in uvs) / len(uvs))


def add_empty(obj, material, name, kind, point, direction, size):
    """Adds an empty on `obj` at `point`, its Z along `direction`, in the helpers collection"""
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = kind
    empty.empty_display_size = size
    empty[HELPER_PROPERTY] = material.name
    empty.hide_select = True
    get_collection(True).objects.link(empty)
    empty.parent = obj
    rotation = direction.to_track_quat('Z', 'Y') if direction.length > 1e-9 else Matrix.Identity(3).to_quaternion()
    empty.matrix_parent_inverse = Matrix.Identity(4)
    empty.matrix_basis = Matrix.Translation(point) @ rotation.to_matrix().to_4x4()
    return empty


def show_stage(obj, material, label, stage, size):
    triangles = list_triangles(obj, material, stage.uv_map)
    if not triangles:
        return
    # The game's V runs from the top and Blender's from the bottom: a motion of +V in the game goes -V here
    if stage.mapper == 'ROTATE':
        found = locate(triangles, (stage.u_center, 1 - stage.v_center))
        if found:
            point, normal, _u, _v = found
            add_empty(obj, material, label + ' rotate centre', 'CIRCLE', point, normal, size * 0.5)
            add_empty(obj, material, label + ' rotate centre point', 'SPHERE', point, normal, size * 0.05)
        return
    found = locate(triangles, middle_of(triangles))
    if not found:
        return
    point, _normal, along_u, along_v = found
    if stage.mapper == 'LINEAR_OFFSET':
        flow = along_u * stage.u_per_sec - along_v * stage.v_per_sec
        add_empty(obj, material, label + ' scroll', 'SINGLE_ARROW', point, flow, size)
    elif stage.mapper == 'STEP_LINEAR_OFFSET':
        sign = 1 if stage.sps >= 0 else -1
        flow = (along_u * stage.u_step - along_v * stage.v_step) * sign
        add_empty(obj, material, label + ' step scroll', 'SINGLE_ARROW', point, flow, size)
    elif stage.mapper == 'SINE_LINEAR_OFFSET':
        axis = along_u * stage.u_amp - along_v * stage.v_amp
        add_empty(obj, material, label + ' sway', 'SINGLE_ARROW', point, axis, size * 0.6)
        add_empty(obj, material, label + ' sway back', 'SINGLE_ARROW', point, -axis, size * 0.6)


def show_material(material):
    """Puts the helpers of one material's moving stages on every object drawing it, again"""
    remove_helpers(material.name)
    if not bpy.context.scene.w3d_motion_helpers or not material.w3d.is_w3d:
        return
    for obj in bpy.data.objects:
        if obj.type != 'MESH' or material.name not in obj.data.materials:
            continue
        size = max(max(obj.dimensions) / max(max(obj.scale), 1e-6), 1e-3) * 0.25
        for pass_index, settings_pass in enumerate(material.w3d.passes):
            for stage_index, stage in enumerate(settings_pass.stages):
                if stage.has_mapper and stage.mapper in SHOWN_MAPPERS:
                    label = '%s pass %d stage %d' % (material.name, pass_index + 1, stage_index + 1)
                    show_stage(obj, material, label, stage, size)


def show_all(scene=None, _context=None):
    remove_helpers()
    if bpy.context.scene.w3d_motion_helpers:
        for material in bpy.data.materials:
            if material.w3d.is_w3d:
                show_material(material)


def set_aside():
    """Removes the helpers for an export, which would carry them as an object's children whatever their collection,
    giving what puts them back"""
    if not any(obj.get(HELPER_PROPERTY) is not None for obj in bpy.data.objects):
        return lambda: None
    remove_helpers()
    return show_all


def register():
    bpy.types.Scene.w3d_motion_helpers = bpy.props.BoolProperty(
        name='Show motion helpers', update=show_all,
        description='Shows on the model where and which way its textures move: an arrow for a scroll, a ring at a '
                    'rotation\'s centre, a double arrow for a sway; never exported')


def unregister():
    del bpy.types.Scene.w3d_motion_helpers
