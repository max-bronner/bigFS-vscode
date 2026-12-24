# The W3D panels: a W3D section in the Material and Object properties that
# edits a material's passes and a mesh's header settings with the names and
# choices the game knows, and the operators they offer.

import bpy

from . import preview
from . import settings as settings_module
from .settings import ARGUMENTS_OF_MAPPER, MAPPER_ARGUMENTS, is_colour_name, settings_from_look


def get_active_pass(material):
    settings = material.w3d
    if not len(settings.passes):
        return None
    return settings.passes[min(settings.pass_index, len(settings.passes) - 1)]


class W3D_OT_add_material_settings(bpy.types.Operator):
    """Gives the material W3D settings taken from how it looks: its base colour texture, colour, glow and alpha"""
    bl_idname = 'w3d.add_material_settings'
    bl_label = 'Add W3D settings'
    bl_options = {'REGISTER', 'UNDO'}

    @classmethod
    def poll(cls, context):
        return context.material is not None

    def execute(self, context):
        settings_from_look(context.material)
        preview.build_preview(context.material)
        return {'FINISHED'}


class W3D_OT_add_mesh_settings(bpy.types.Operator):
    """Gives the mesh W3D header settings: drawn as modelled, or as a skin when an armature bends it, one-sided"""
    bl_idname = 'w3d.add_mesh_settings'
    bl_label = 'Add W3D settings'
    bl_options = {'REGISTER', 'UNDO'}

    @classmethod
    def poll(cls, context):
        return context.object is not None and context.object.type == 'MESH'

    def execute(self, context):
        settings_module.give_mesh_settings(context.object)
        return {'FINISHED'}


class W3D_OT_rebuild_preview(bpy.types.Operator):
    """Builds the material's nodes again from its W3D settings, undoing changes made to the nodes by hand"""
    bl_idname = 'w3d.rebuild_preview'
    bl_label = 'Rebuild preview'
    bl_options = {'REGISTER', 'UNDO'}

    @classmethod
    def poll(cls, context):
        return context.material is not None and context.material.w3d.is_w3d

    def execute(self, context):
        preview.build_preview(context.material)
        return {'FINISHED'}


class W3D_OT_fx_property_add(bpy.types.Operator):
    """Adds a parameter to the pass's effect"""
    bl_idname = 'w3d.fx_property_add'
    bl_label = 'Add parameter'
    bl_options = {'REGISTER', 'UNDO'}

    def execute(self, context):
        settings = get_active_pass(context.material)
        if settings is None:
            return {'CANCELLED'}
        item = settings.fx_properties.add()
        item.name = 'Parameter'
        settings.fx_index = len(settings.fx_properties) - 1
        return {'FINISHED'}


class W3D_OT_fx_property_remove(bpy.types.Operator):
    """Removes the selected parameter from the pass's effect"""
    bl_idname = 'w3d.fx_property_remove'
    bl_label = 'Remove parameter'
    bl_options = {'REGISTER', 'UNDO'}

    def execute(self, context):
        settings = get_active_pass(context.material)
        if settings is None or not 0 <= settings.fx_index < len(settings.fx_properties):
            return {'CANCELLED'}
        settings.fx_properties.remove(settings.fx_index)
        settings.fx_index = max(0, settings.fx_index - 1)
        preview.build_preview(context.material)
        return {'FINISHED'}


class W3D_UL_fx_properties(bpy.types.UIList):
    def draw_item(self, _context, layout, _data, item, _icon, _active_data, _active_property, _index=0, _flt_flag=0):
        row = layout.row(align=True)
        row.prop(item, 'name', text='', emboss=False)
        if item.type == 'texture':
            row.prop(item, 'text', text='')
        elif item.type == 'float':
            row.prop(item, 'number', text='')
        elif item.type in ('float2', 'float3', 'float4'):
            row.prop(item, 'colour' if is_colour_name(item.name) else 'vector', text='')
        elif item.type == 'int':
            row.prop(item, 'whole', text='')
        else:
            row.prop(item, 'flag', text='')


class MaterialPanel:
    bl_space_type = 'PROPERTIES'
    bl_region_type = 'WINDOW'
    bl_context = 'material'

    @classmethod
    def poll(cls, context):
        return context.material is not None


class W3D_PT_material(MaterialPanel, bpy.types.Panel):
    bl_label = 'W3D'
    bl_idname = 'W3D_PT_material'

    def draw(self, context):
        layout = self.layout
        material = context.material
        settings = material.w3d
        if not settings.is_w3d:
            layout.label(text='This material has no W3D settings')
            layout.operator('w3d.add_material_settings', icon='ADD')
            return
        if len(settings.passes) > 1:
            row = layout.row()
            row.prop(settings, 'pass_index', text='Pass (drawn in order)')
            row.label(text='of %d' % len(settings.passes))
        if settings.is_house_colourable:
            layout.label(text='Takes the house colour in the game', icon='COLOR')
        row = layout.row()
        row.prop(context.scene, 'w3d_motion_helpers')
        row.operator('w3d.rebuild_preview', icon='FILE_REFRESH')


class PassPanel(MaterialPanel):
    bl_parent_id = 'W3D_PT_material'

    @classmethod
    def poll(cls, context):
        material = context.material
        return material is not None and material.w3d.is_w3d and get_active_pass(material) is not None and cls.shows(get_active_pass(material))

    @classmethod
    def shows(cls, _settings):
        return True


class W3D_PT_surface(PassPanel, bpy.types.Panel):
    bl_label = 'Surface'

    @classmethod
    def shows(cls, settings):
        return settings.has_shader

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        settings = get_active_pass(context.material)
        layout.prop(settings, 'blend')
        layout.prop(settings, 'primary_gradient')
        layout.prop(settings, 'secondary_gradient')
        layout.prop(settings, 'alpha_test')
        layout.prop(settings, 'texturing')
        layout.prop(settings, 'detail_color')
        layout.prop(settings, 'detail_alpha')


class W3D_PT_colours(PassPanel, bpy.types.Panel):
    bl_label = 'Colours and glow'

    @classmethod
    def shows(cls, settings):
        return settings.has_vertex_material

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        settings = get_active_pass(context.material)
        layout.prop(settings, 'diffuse')
        layout.prop(settings, 'emissive', text='Emissive (glow)')
        layout.prop(settings, 'ambient')
        layout.prop(settings, 'specular')
        layout.prop(settings, 'shininess')
        layout.prop(settings, 'opacity')
        layout.prop(settings, 'translucency')
        column = layout.column(heading='Flags')
        column.prop(settings, 'argb_emissive_only')
        column.prop(settings, 'copy_specular_to_diffuse')
        column.prop(settings, 'use_depth_cue')
        column.prop(settings, 'depth_cue_to_alpha')


def draw_stage(layout, stage):
    layout.use_property_split = True
    if stage.has_texture:
        layout.prop(stage, 'texture')
    if stage.has_mapper:
        layout.prop(stage, 'mapper')
        for key in ARGUMENTS_OF_MAPPER.get(stage.mapper, ()):
            layout.prop(stage, MAPPER_ARGUMENTS[key][0])
        if stage.mapper not in ('UV', 'LINEAR_OFFSET', 'SCALE', 'ROTATE', 'SINE_LINEAR_OFFSET', 'STEP_LINEAR_OFFSET', 'GRID'):
            layout.label(text='The game plays this motion; Blender shows the texture still', icon='INFO')
    if stage.has_texture:
        column = layout.column(heading='Texture')
        column.prop(stage, 'clamp_u')
        column.prop(stage, 'clamp_v')
        column.prop(stage, 'no_lod')
        column.prop(stage, 'alpha_bitmap')
        column.prop(stage, 'publish')
        layout.prop(stage, 'frame_count')
        if stage.frame_count > 1:
            layout.prop(stage, 'animation')
            layout.prop(stage, 'frame_rate')


class W3D_PT_stage0(PassPanel, bpy.types.Panel):
    bl_label = 'Texture stage 1'

    @classmethod
    def shows(cls, settings):
        return len(settings.stages) > 0 and (settings.stages[0].has_texture or settings.stages[0].has_mapper)

    def draw(self, context):
        draw_stage(self.layout, get_active_pass(context.material).stages[0])


class W3D_PT_stage1(PassPanel, bpy.types.Panel):
    bl_label = 'Texture stage 2'
    bl_options = {'DEFAULT_CLOSED'}

    @classmethod
    def shows(cls, settings):
        return len(settings.stages) > 1 and (settings.stages[1].has_texture or settings.stages[1].has_mapper)

    def draw(self, context):
        draw_stage(self.layout, get_active_pass(context.material).stages[1])


class W3D_PT_render_state(PassPanel, bpy.types.Panel):
    bl_label = 'Render state'
    bl_options = {'DEFAULT_CLOSED'}

    @classmethod
    def shows(cls, settings):
        return settings.has_shader

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        settings = get_active_pass(context.material)
        for prop in ('src_blend', 'dest_blend', 'depth_compare', 'depth_mask', 'color_mask', 'fog_func',
                     'post_detail_color', 'post_detail_alpha'):
            layout.prop(settings, prop)


class W3D_PT_effect(PassPanel, bpy.types.Panel):
    bl_label = 'Effect'

    @classmethod
    def shows(cls, settings):
        return settings.has_fx

    def draw(self, context):
        layout = self.layout
        settings = get_active_pass(context.material)
        split = layout.column()
        split.use_property_split = True
        split.prop(settings, 'fx_shader')
        split.prop(settings, 'fx_technique')
        row = layout.row()
        row.template_list('W3D_UL_fx_properties', '', settings, 'fx_properties', settings, 'fx_index', rows=6)
        column = row.column(align=True)
        column.operator('w3d.fx_property_add', text='', icon='ADD')
        column.operator('w3d.fx_property_remove', text='', icon='REMOVE')
        if 0 <= settings.fx_index < len(settings.fx_properties):
            item = settings.fx_properties[settings.fx_index]
            box = layout.column()
            box.use_property_split = True
            box.prop(item, 'type')


class W3D_PT_mesh(bpy.types.Panel):
    bl_label = 'W3D'
    bl_idname = 'W3D_PT_mesh'
    bl_space_type = 'PROPERTIES'
    bl_region_type = 'WINDOW'
    bl_context = 'object'

    @classmethod
    def poll(cls, context):
        return context.object is not None and context.object.type == 'MESH'

    def draw(self, context):
        layout = self.layout
        settings = context.object.w3d
        if not settings.is_w3d:
            layout.label(text='This mesh has no W3D settings')
            layout.operator('w3d.add_mesh_settings', icon='ADD')
            return
        layout.use_property_split = True
        layout.prop(settings, 'geometry')
        column = layout.column(heading='Flags')
        column.prop(settings, 'hidden')
        column.prop(settings, 'two_sided')
        column.prop(settings, 'cast_shadow')
        column.prop(settings, 'shatterable')
        column.prop(settings, 'npatchable')
        layout.prop(settings, 'collision')
        layout.prop(settings, 'sort_level')
        layout.prop(settings, 'user_text')


CLASSES = (W3D_OT_add_material_settings, W3D_OT_add_mesh_settings, W3D_OT_rebuild_preview, W3D_OT_fx_property_add,
           W3D_OT_fx_property_remove, W3D_UL_fx_properties, W3D_PT_material, W3D_PT_surface, W3D_PT_colours,
           W3D_PT_stage0, W3D_PT_stage1, W3D_PT_render_state, W3D_PT_effect, W3D_PT_mesh)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)


def unregister():
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
