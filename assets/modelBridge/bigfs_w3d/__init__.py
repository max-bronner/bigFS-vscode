# bigFS W3D: an add-on for editing BFME II and Rise of the Witch-king W3D
# models in Blender with their game settings. bigFS's Edit Model… starts
# Blender with it; installed in Blender (Preferences > Get Extensions >
# Install from Disk, or the button in the bigFS tab), it also shows the
# settings of a saved .blend and imports and exports bigFS's exchange files.

bl_info = {
    'name': 'bigFS W3D',
    'description': 'Edit BFME II and Rise of the Witch-king W3D models with their game settings',
    'author': 'bigFS',
    'version': (1, 0, 0),
    'blender': (4, 2, 0),
    'location': 'Properties > Material and Object > W3D; File > Import and Export',
    'category': 'Import-Export',
}

from . import exchange, helpers, panels, settings  # noqa: E402

MODULES = (settings, helpers, panels, exchange)


def register():
    for module in MODULES:
        module.register()


def unregister():
    for module in reversed(MODULES):
        module.unregister()
