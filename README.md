# bigFS

A VS Code extension for modding *The Battle for Middle-earth*, *The Battle for
Middle-earth II* and *The Rise of the Witch-king*.

It opens BIG archives like folders, understands the games' INI files, and
previews or edits models, maps, effects, textures, menus, sounds and videos.
Available in English and German. No game files are included: you need your own
copy of the game.

## Getting started

1. Open your mod folder in VS Code. Loose files, archives or both are fine.
2. Run **bigFS: Find Game Installs…** from the Command Palette (`Ctrl+Shift+P`).
   If it misses your game, set `bigfs.baseGameFolder` (ROTWK) and
   `bigfs.underlyingGameFolder` (BFME II) in the settings.
3. Click the **bigFS** icon in the activity bar. Your archives and the game's
   are listed under **BIG Archives**. Open any file in them as usual.

The archives that came with the game are read-only. To change a game file,
right-click it and choose **Copy to Mod…**.

## Main features

### BIG archives

Create, rename, move, delete and edit files inside a `.big` without unpacking
it. **Search in Archives** searches names and contents across all of them.
**Show What the Game Loads** merges everything into one tree with only the
copies the game would use, so you can see which file wins.

### INI editing

Completion, hovers, go to definition, find references, rename and error
checking, across your mod and the game. Links above a definition open the tool
for it, such as the object preview, the FX editor or the command set editor.

**Edit Object** shows a unit or building as a graph: its weapons, armor,
upgrades and abilities, and how they connect. Change values and connections
there, or add an ability or upgrade from a recipe. It all ends up as normal INI.

### Object and model preview

**▶ Preview object** shows a unit the way the game draws it, with its crew or
horde, upgrades, damage states, animations and abilities. The model viewer opens
any `.w3d` and edits its materials and texture motion. **Edit Model…** opens a
model in Blender, and saving there writes it back into your mod.

### Map editor

View and edit maps in 2D and 3D: terrain, textures, roads, water, waypoints,
areas and objects. Map brushes paint whole forests or road edges in one stroke.
In **Play** mode you place units and command them on the map.

The map generator builds a complete map from a map type and a seed. If you know
what you want, draw it first with **Sketch layout**: bases, paths, water, high
ground, mountains, places and biomes. The generator fills in the rest, from
capturable buildings to ruins and wildlife.

### Effects

The FX editor shows an effect with all its lists and particle systems, a live
preview and a timeline. **+ New effect** starts from one of over 50 templates
(fire, combat, magic, weather and more) or from a copy, and nothing is written
until you save.
Make new particle textures without leaving the editor.

### Textures

Make terrain textures seamless, create normal maps, upscale textures, or open
them in Photoshop, GIMP, Paint.NET or Krita. Open previews and maps update when
you save.

### Menus and HUD

The APT editor plays the game's interface movies including their scripts, and
lets you edit text, placement, animation, images and code.

### Testing and release

**Compare with Base Game** lists everything your mod changes. **Launch Game with
Mod** starts the game with it. **Package Mod…** packs it into one archive and
tells you what it overrides.

### AI agents (optional)

GitHub Copilot, Claude Code and other agents can use bigFS to look things up and
edit your mod. In VS Code, enable the bigFS tools in the chat's tool picker. For
Claude Code, turn on `bigfs.agentServer.enabled` and run **bigFS: Copy Agent
Server Command for Claude Code**.

The server is off by default and only reachable from your computer. Whatever an
agent reads goes to its model provider. Agents outside VS
Code can only edit your mod with `bigfs.agentServer.allowWrites` on, and by
default you confirm each change. They can't change the game's files.

## All features

**Archives and mods**

- Edit, create, extract and pack BIG archives
- Drag, copy and paste files between archives and folders
- Search file names and contents inside archives
- Go to a file in any archive with `Ctrl+Alt+P`
- See the files the game actually loads
- Copy game files into your mod at the right path
- Compare a file with every other version of it
- Compare models and textures side by side
- See everything your mod changes against the base game
- Package a mod with a report of what it overrides
- Launch the game with your mod
- Save mod archives inside a Program Files install (Windows)
- Sync `asset.dat` with your models and textures

**INI**

- Completion, hovers, outline, folding and formatting
- Go to definition, references, rename, call and type hierarchy
- Checks for unknown fields, missing definitions, assets and text, with quick fixes
- Warnings for hotkey clashes
- Colour picker for colour values
- Custom fields, and the fields of the pySAGE patches
- Object graph with ability and upgrade recipes
- New unit, hero or building wizard
- Command set editor with drag and drop
- Balance sheet and armor table
- Bulk edit of values across many definitions
- Effective definition of child objects
- Finder for unused definitions

**Models and objects**

- W3D viewer with animations, bones, parts and detail levels
- Material colours, texture motion and UV scrolling, editable
- Object preview with states, upgrades, crews, hordes and abilities
- Round trip to Blender, with the W3D settings in Blender's own panels
- Convert Blender, glTF, FBX, OBJ and Collada models to W3D
- Edit animations: retime, trim, reverse and ease

**Maps**

- 2D and 3D map editor
- Terrain sculpting, texture painting and cliffs
- Roads, rivers, lakes and shore waves
- Objects, waypoints, trigger areas, players and teams
- Map brushes and palettes
- Lighting for each time of day
- Scripts tool that explains a map's scripts and finds their problems
- Script editor with When/Then blocks, ready-made recipes and pick on map
- Test run that tries a map's scripts in the editor, roughly
- Map scripts as text, with completion, help, checks and rename
- Script viewer for maps and `.scb` files
- Checks for object limits, unreachable ground and other flaws
- Play mode with units, buildings and wildlife
- Map generator with seven map types and 22 biomes
- Layout sketch as the starting point for a generated map

**Effects**

- FX editor with tree, node view, timeline and live preview
- New effects from templates or copies, with layers you can mute, solo and duplicate
- Particle preview with sliders and curves
- Particle texture picker and creator
- Light objects

**Textures**

- Preview and channel view for TGA and DDS
- Terrain texture editor for seamless tiling
- Normal map editor
- Upscaling to two or four times the size
- Round trip to image editors
- List of the models and INI lines that use a texture

**Interface and text**

- APT editor with timeline, motion tools and scripts
- APT editor: layers by name, Find, and going into a component on the stage
- APT editor: add pictures or parts of other movies straight onto the stage
- APT editor: copy, delete, group, align and reorder items, also from one movie into another
- APT editor: draw shapes, edit a button's clickable area and create missing texts
- APT editor: copy symbols to change them on their own, and see what uses each
- WND layout preview and language support
- String table editor for `.str` and `.csf`
- Translation check
- Create-a-Hero editor

**Sound, video and converters**

- Sound player with waveform, and audio events playable from INI
- VP6 video preview
- Images to TGA, DDS and cursors
- Videos and frames to VP6
- `.str` to `.csf` and back

## Settings

Search for `bigfs` in the VS Code settings. Every command is in the Command
Palette under **bigFS:**.

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). Parts are ported from
[mint](https://github.com/max-bronner/mint). Third-party code is listed in
`THIRD-PARTY-NOTICES.md`.
