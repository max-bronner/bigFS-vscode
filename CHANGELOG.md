# Changelog

## 0.5.0

### New

- Scripts tool in the map editor: every script as a plain sentence, search, map highlights, who uses what and a list of problems
- Map scripts are edited as When and Then blocks, with recipes, pick on map and undo
- Test run for map scripts in the map editor: step through them, move and kill units, see why a script has not run, and force any condition true or false
- Script tests show messages, sounds, objectives, the camera and victory, with units as models in 3D
- Edit map scripts as text, with highlighting, completion, help, checks and rename
- FX editor for effects and particle systems, with a tree, a node view, a timeline and a live preview
- Drag emitter shapes and speeds in the FX editor's preview, and keep every shape visible
- New effects from templates or copies, built up in layers and written only on Save
- Over 50 effect templates by category, with a name search
- Particle texture picker and creator
- Light objects, created and edited in bigFS
- Layout sketch: draw a map's layout by hand and generate the map from it
- Generated maps can hold overgrown ruins, farmsteads, camps, herds and garrison towers
- Each generated map draws its own plants and rocks, and has ambient sound and bird flocks
- A Shire you choose has hobbit villages with fields
- Generated maps can hold fishing landings, lumber camps and the remains of battles
- Generated rivers differ in bed, depth and banks, and hills and vales lie between the bases
- Generated sea cliffs have ledges, gullies and boulders, and waves throw up spray, written to the map's `map.ini`
- Generated waterfalls fall in one sheet or as a cascade, with a gush as long as the fall
- Model to W3D converter for Blender, glTF, FBX, OBJ and Collada
- Blender add-on that shows all W3D settings when you use **Edit Model…**
- Material colours and texture motion can be edited in the W3D viewer
- APT editor: layers by name, Find (Ctrl+P), breadcrumb, and double-click into components
- APT editor shows who uses a component and picks imports from real movies
- APT editor adds pictures, and anything of another movie, by dragging on the stage
- APT editor draws fills, lines and textured areas on shapes
- APT editor edits a button's clickable area on the stage
- APT editor creates the missing text of a `$KEY`, and Check reports missing ones
- APT layers list hidden elements with the reason, and names show their origin
- APT editor: pick several items; delete, copy, paste, group, align, hide, lock, reorder
- APT items and scripts paste into other movies with their textures and scripts
- APT editor: Duplicate linked, or copy a symbol with or without its parts
- APT editor lists everything that uses a symbol, also in script tabs
- APT copy, cut, paste and the right-click menu work in VS Code
- W3D viewer plays particle emitters and shows mesh collision types
- Custom INI fields (`bigfs.ini.customFields`) and the pySAGE patch fields (`bigfs.ini.extensions`)

### Changed

- Generated maps are only symmetric if you ask for it
- Generated ground follows the original maps: no hard texture cuts, matching colours, varied patches, banded beaches, bare river banks
- Generated open ground uses textures that belong together, and mountains and slopes are rock
- Generated rivers wind through valleys and grow downstream; streams rise in springs and mountain waterfalls
- Generated maps get rivers, deltas, lakes, cliff coasts and wide bays by chance, or as you choose
- Generated coasts have bays, isles, the game's 3D waves and varied sand
- Generated flags stand at outposts, signal fires, inns and harbours, and lairs have room around them
- Generated harbours stand at the shore of large seas only, one for each side
- Generated cliffs wear into gullies and rockfalls
- Generated water reaches the lip of each waterfall, flows by width and height, and is less clear
- Generated rivers run into lakes and seas with no rim or gap, the sea's mouths in one look
- Generated maps dress lairs and capturables, grow meadows and leave cliffs and shores uneven
- Water settings show live as you type, and texture fields list the game's water art
- Generated free starts keep out of the middle, and sites are shared between players
- Generated ruins stand as unbroken walls and repeat rubble less
- Generated cliff rock needles are gone
- Generated waterfalls fall from a short ragged notch in the rim, no longer a long straight slot
- Generated cliffs bend and break up, and none stands out as a thin block
- Only the small leaning tree grows at a generated cliff's edge, its crown over the drop
- Generated cliffs use one matching rock without a band along the edge
- Edits and undo in the FX editor apply at once, and reset and remove buttons sit apart
- Switching between 2D and 3D waits until a new map is generated
- One zoom control and one colour picker everywhere
- Rarely used buttons moved into named menus
- Changes to effects are only written when you save, and undo works step by step
- Particle systems from the game are saved as a copy in your mod
- The FX editor shows random ranges as two number boxes, without the slider
- **Sync with Assets** can update the game's `asset.dat`, keeping the original as `asset.dat.org`
- INI checks know more fields
- Script references in the map editor open the Scripts tool instead of the script viewer
- APT preview takes clicks where the game does: inside a button's hit mesh

### Fixed

- Duplicates in the APT editor keep everything and no longer change the original
- Shapes and images added or removed in APT text are saved with their files
- The **Free** start layout of the map generator was ignored
- Generated coast maps had rivers cutting through the land
- The map view draws 3D shore waves where the game does
- Changing a water setting no longer stalls the map editor
- Effect previews now use the game's timing for delays and one-shot systems
- Maps with many different models no longer show buildings only as orange markers
- Models with texturing turned off are drawn without their texture
- APT colour tints no longer swap red and blue
- APT previews draw tinted art as dark as the game, ignoring the add colour

## 0.4.2

### New

- Choose how steep ground must be to become a cliff, or turn automatic cliffs off
- Cliff texture picker with thumbnails

### Fixed

- Painting a texture no longer covers cliff faces
- BFME1 APT movies open and play
- A copied APT movie no longer shows another movie's shapes

## 0.4.1

### New

- Terrain texture editor for seamless textures
- Normal map editor
- Texture upscaling
- Import images as terrain textures
- Map brushes with bands, for roads and river beds
- **Soften edges** for hard texture borders on maps
- **Compare Assets** shows two versions of a model or texture side by side
- **Mod Changes** view lists everything your mod changes
- **Mod for This Game** sets which game you are modding
- Undo deleting an archive (Windows)
- Modding skills and more tools for AI agents, and **Set Up AI Agents for This Mod…**

### Changed

- Changes by agents outside VS Code need your confirmation in VS Code
- Map brushes export in a new format

### Fixed

- Saving could corrupt an archive that another program had changed
- Replacing files by moving them inside an archive could break it
- **Package Mod…** could overwrite one of the game's archives
- Renaming in INI files could change text twice or touch files outside your mod
- Reverting, renaming or deleting an APT movie could damage other files
- Brush strokes after regenerating a map could bring back the old terrain
- Textures from your ROTWK mod were missing on BFME II models

## 0.4.0

### New

- 3D map view with lighting, water, shadows and animated objects
- Map tools for waypoints, areas, water, roads and terrain
- Map brushes and palettes
- Play mode to try units on a map, with moving wildlife
- Map generator with seven map types and 22 biomes
- **New Map…**, and saving maps into folders or archives
- Map check for object limits and other problems
- Object graph to edit units and buildings visually
- **Edit Model…** in Blender and **Edit Image…** in your image editor
- Tools for AI agents
- German translation

### Changed

- bigFS has its own icon in the activity bar
- **Override in Folder…** is now **Copy to Mod…** and works everywhere
- Files can be dropped straight onto a converter
- Only the archives that came with the game are read-only
- Game installs load faster

### Fixed

- Unchanged maps are saved exactly as they were
- INI lookups follow the game's rules when a mod replaces a whole file
- Language archives of patches and mods are recognised correctly
- Clear messages when Windows refuses to write a file, and **Allow Changes…** to fix it
- Broken APT files could use up all memory
- APT text view and visual editor stay in sync
- Previews no longer mix up settings or data of other files and games
- Long or damaged videos no longer break the VP6 conversion

## 0.3.1

### New

- Object preview with appearance, abilities, effects, shadows and voices
- Converters view, with a dialog for each converter
- **Compare with Other Version…** for INI files
- Colour picker for INI colours
- File name search in archives
- Lists of where a model, texture or sound is used
- Waveform in the sound preview
- `asset.dat.org` backup when syncing assets

### Changed

- New layout for the APT editor, the 3D viewer and the archive menus
- Preview settings are remembered
- Faster search in archives
- VP6 movies wider than 1024 pixels give a warning instead of an error

### Fixed

- Converted movies no longer crash the game
- Many small differences between the object preview and the game

## 0.3.0 (pre-release)

Same changes as 0.3.1.

## 0.2.3

- `bigfs.folderGame` sets which game a mod folder is for
- Each workspace folder uses its own game and load order
- Hotkey warnings and menu text follow the chosen language

## 0.2.2

- Object preview shows crews, passengers and hordes
- Previews follow a language change without reopening

## 0.2.1

- W3D viewer lists related files and names bones
- Custom background colour in the 3D viewer
- Menu text shows in the chosen language from the start

## 0.2.0

First stable release.

## 0.1.3 (pre-release)

- Files of a game install are read-only in the game view
- Damaged files show a message instead of freezing the editor
- Saving very large archives no longer overwrites other entries
- Many fixes for APT, tables and video, and faster previews

## 0.1.2 (pre-release)

- Viewer and sync for `asset.dat`
- The game view works for installs under Program Files

## 0.1.1 (pre-release)

- WAV preview plays all common formats
- **Open** beside an imported APT character selects it in its movie

## 0.1.0 (pre-release)

First release, with the BIG archive explorer, INI language support, previews for
models, textures, sounds and videos, the APT, map and string table editors, the
particle preview, converters, the balance sheet and mod packaging.
