# Changelog

## 0.4.2

### New

- **Cliffs ▾** in the map editor's Terrain tool, while sculpting or painting a texture: **Place cliffs automatically** and **Cliff slope** choose how steep ground has to be before sculpting makes it impassable and lays its cliff faces, or switch that off so sculpting lays no cliffs and leaves those there alone (the slope stays shown, disabled), and **Cliff texture** sets the map's cliff texture.
- **Cliff texture**, in that menu and in the Texture options, is a picker like Texture's, with thumbnails: **None**, the map's textures, and a search of every terrain type of terrain.ini, not only the map's own. One the map lacks is added to it within the texture budget, as one undo step with the change of cliff texture.

### Fixed

- Painting a texture over a cliff leaves the cliff face alone: its cells keep their texture and face, so nothing is covered while you drag or changes when you let go. A texture stroke no longer lays faces on the steep cells it paints; **Cliff face** paint or sculpting lays them.
- An APT movie copied without its shapes no longer previews with another movie's: a `.ru` file not beside it is read only from the movie's own `_geometry` folder in the game.
- BFME1 APT movies open and play: their `.const` files hold boolean, float, integer, lookup and other constants that bigFS refused as unknown. Each keeps its type in the text form (`5 boolean true`), the inspector and scripts (`$boolean(true)`), and the preview runs them as the game does.
- BFME1 movies whose `.dat` gives texture sizes (`101=218 39 (256 64)`) open, and editing their textures keeps that form.
- The movie check no longer calls a shape that samples an imported image an error.

## 0.4.1

### New

#### Map editor

- **Bands** for map brushes: textures and objects laid in rings by distance from the brush's middle, each band with its own textures, objects and density, for roads with verges, river beds with reeds along the banks and paths. **Path** measures from the line the stroke draws, **Radial** from each dab. Borders are dragged or typed, can wander with **Ragged edges %** and show as rings on the cursor.
- **Soften edges** in the Terrain tool takes the hard texture edges out of the ground under the brush, keeping every cell's texture, cliff faces, heights and passability. **Merge** picks which way they fade (**Auto**, **Outwards**, **Inwards**, or **Hard** to take the blends away). **Soften all hard edges**, in its options and on the debug view's *Hard texture edges*, does the whole map in one undo step.
- **Merge** in the Texture options and in a map brush's texture says which way a soft or Noise edge fades: **Mixed**, **Outwards** or **Inwards**.
- **Cliff texture** in the Texture options picks the texture every cliff face of the map draws, or **None**. **Paint** adds **Cliff face** and **No cliff face** to lay cliff faces on steep cells or take them away.
- The Texture picker lists the **Map brushes** that paint textures: picking one paints its cover, rules and bands without its objects.
- **Import textures…** makes images (PNG, TGA, DDS, JPEG, BMP, picked or dropped) new terrain types in one go: each is fitted to a terrain texture, written into your mod with its normal map and its `Terrain` block in terrain.ini, and added to the map.
- **Edit texture…** (✎ beside each of the map's textures) opens it in the new terrain texture editor, and **New terrain texture…** starts one from a texture of the map or an image file. Nothing is written into the mod until you save.

#### Textures and models

- **Terrain texture editor** (also **Edit Terrain Texture…** in the Command Palette): see a texture tiled up to 8×8, make it seamless, even out its lighting, match its colours to other textures, adjust it and resize it, each step undoable, with the open 3D views and maps showing the edit live. A texture the game ships is saved into a mod; **Save As…** writes TGA, DDS or PNG.
- **Create Normal Map…** builds a normal map from a texture and **Edit Normal Map…** changes an existing one, with a lit view you can move the light in, a before and after wipe, and a view on a model that draws the texture. **Save to Mod…** writes it at the name the game looks it up by.
- **Upscale…** makes TGA, DDS and PNG textures two or four times larger (**Lanczos3**, or **xBRZ** for flat art), with optional sharpening, an option that keeps tiling textures seamless and a before and after view. It is in the Converters view, the texture preview and a texture's menu.
- The model preview's **Textures** section lists every texture the model draws, where each comes from and which are missing, and **Edit Texture…** opens one in an image editor, the normal map editor or Upscale. Textures that change on disk are redrawn at once.
- The texture preview's **Used by** panel lists the models that draw the texture.
- **Compare Assets** shows a mod's model or texture beside the original it replaces, with camera, animation, zoom and channels locked together until you unlock them. Open it with **Compare with Other Version…**, now offered on `.w3d`, `.tga` and `.dds` files too.

#### Archives and mods

- **Mod for This Game**, on a ROTWK or BFME II install in the explorer (or the `bigfs.moddingGame` setting), says which game you are modding: files opened from its installs load their assets through your mod, and the INI grammar follows that game.
- **Mod Changes**, a view in the bigFS sidebar, shows everything a mod changes against the retail game as source control does: files **Changed**, **Added**, **Not loaded** (another copy wins) and **Same as retail**, with the lines added and removed, diffs for text files, textures and models side by side, and changed INI definitions field by field.
- **Undo Delete Archive** (Windows): a deleted archive comes back from the Recycle Bin with **Undo** on the notification or Ctrl+Z in the BIG Archives view.

#### AI agents

- **Modding skills for agents**: GitHub Copilot in VS Code gets eleven modding skills and a **bigfs-modder** agent from bigFS in a workspace holding a mod or a game, with nothing written into the mod.
- **bigFS: Set Up AI Agents for This Mod…** writes the same into a mod folder for Claude Code, Codex, Grok Build and other agents reading `AGENTS.md`, with rules that keep Claude Code from editing the game installs. Running it again leaves the files you edited alone.
- Agents can edit INI definitions by name (`bigfs_editIni`), game text in every language (`bigfs_setStrings`), APT movies (`bigfs_editApt`) and WND layouts (`bigfs_editWnd`). Every write is checked and reports the problems it brought in, and `bigfs_revertChange` takes it back.
- `bigfs_checkMod` says whether a mod will load and what stops it.
- `bigfs_describeAsset` reads models, textures, effects, audio events, WND layouts and APT movies; nothing is played.
- `bigfs_package` reports what packaging a mod would do, compares it with the base game and packs it after you allow it; `bigfs_assetCatalogue` checks and syncs `asset.dat`.
- `bigfs_editObject` adds abilities and arranges command buttons, `bigfs_describeObject` compares two objects, and several tools take many names or changes in one call.
- `bigfs_renderPreview` shows an agent a small picture of a texture or a map, only with the new `bigfs.agent.previewImages` setting on (off by default, since the picture goes to the agent's model provider).
- The agent server also offers resources, workflow prompts such as `/bigfs:add-unit` and `/bigfs:review-mod`, the modding skills, progress and cancelling, and speaks MCP 2026-07-28 beside the 2025 versions.

### Changed

- **Compare with Base Game** fills the **Mod Changes** view instead of opening a report page.
- A write by an agent outside VS Code now waits for you to confirm it in VS Code, with its plan and **Review Changes**. Set `bigfs.agentServer.confirmWrites` to `client` to leave this to the agent's own approval.
- The agent server keeps its address and token across restarts, so an agent is set up once. The window's terminals get them as `BIGFS_MCP_URL` and `BIGFS_MCP_TOKEN`, and **bigFS: Rotate Agent Server Token** replaces the token.
- The agent tools show in Copilot's tool picker only once the workspace holds an archive.
- Map brushes export in a new format (version 3); bigFS 0.4.0 imports a banded brush without its bands.

### Fixed

- Saving into an archive that another program had changed since bigFS read it corrupted the archive. The save is now refused and the archive read again; save once more to write into the new version.
- Moving a file or folder onto one of the same name in an archive and choosing Replace kept the old one too, and a folder moved onto a file left an archive that no longer opened. Pasting a folder into its own subfolder no longer fails.
- **Package Mod…** could write over one of the game's own archives; it now refuses.
- New mod archives are suggested as `__name.big` instead of with a leading `!`, which does not put an archive first in the game.
- An agent tool whose planned change failed or was refused could still write, without asking. It now writes nothing and says why.
- A texture your ROTWK mod replaces did not show on a model only BFME II holds; with **Mod for This Game** set, it does.
- F2 rename in an INI file could write the new name several times over one reference, and changed the game's read-only files and other mod folders too. It now changes each place once, only in the files of that mod's load order.
- In the APT editor, **Revert File** followed by a save deleted or rolled back textures and other files an earlier save had written.
- **Rename APT Movie…** and **Delete APT Movie…** on a movie `foo` also renamed or deleted the textures of a movie `foo_bar` beside it.
- After a map was replaced by one of the same size (Generate, Regenerate, undo, redo or Revert File), the map editor kept showing the old terrain and the next brush stroke wrote it into the new map.
- Generate's confirmation now says that it replaces the whole map, scripts, players, teams and areas included.
- A map brush whose textures the map lacks now paints them all at the first stroke, as one undo step.
- Textures load first for the brush you pick, so a stroke shows the real texture instead of a flat colour.
- Texture and passability strokes follow the cursor instead of lagging behind it.
- Soft and Noise texture strokes no longer leave hard corners and cuts along their rim.

## 0.4.0

### New

#### Map editor

- **3D** shows the map in 3D: each cell's texture from terrain.ini in the map folder's own load order with its normal map, the blends between textures and the cliff faces, the ground folded and hidden cells left out as the game does, the map's lights at the time of day you pick (**T** or the menu; it opens on the map's own), its cloud and macro textures, standing water with its material, depth fade and reflection, rivers whose foam drifts down the channel, roads with mitred bends, tee and crossroads pieces from the map folder's `Road` definitions, and cascaded sun shadows over the ground, roads and objects. Placed objects are drawn as their models, turned and set on the ground as the game places them, lit by the map's object lights, trees cut out by their textures, blended parts such as foam and waterfall sheets drawn over the water; a template that cannot be drawn stays a marker, and the status line counts models and markers and says why. Waypoints stand as diamonds on poles with their links draped over the hills, start positions as discs in the player's colour, trigger areas by their edges, and the playable area outlined; what a hill hides shows faintly. The camera is the game's RTS camera: W A S D or a drag pans, gliding over mountains and stopping at the playable area, the wheel zooms toward the pointer, a middle drag or Q and E turn, R and F pitch, Home frames the map and a double click goes to a spot; **?** lists the controls. **V** switches the water look, **N**, **C** and **Shift+M** the relief, clouds and macro texture, **P** models and markers, **H** house colour by owner and **Shift+G** shadows; double-clicking an object in the list flies to it. It needs WebGL 2 and says so when it is missing; textures that cannot be found are drawn in a flat colour and listed. The **3D** button pressed while a large map is still arriving shows *Loading map…* and opens the view when it is there.
- Time passes in the **3D** view as in the game: trees sway and their shadows with them, waterfalls and other scrolling textures move, every placed object plays its idle animation, buildings on a snowy map wear their snowy textures, and placed particle systems play, such as the mist at Rivendell's falls, the nearest few at a time and silent. Shore wave lines roll in, slow at the shore, slide back and fade, and on coastal maps that use the game's PCA water (Harlindon, Umbar) the sea rises and falls in swells with foam in the shallows. **Pause** in the corner stops the clock; with the OS's reduced motion setting the view opens paused. **B** hides the shore waves and **X** switches the 3D waves off.
- **The living map.** Under **Play**, the map's critters move as the game moves them: they wander near where they were placed, walk to salt licks, run from playground units that come near and walk the moves the map's start-up scripts give them, at their locomotor's speed with their walk, run and idle clips, keeping off cliffs and deep water; bird emitters play their birds when something walks into them. Nothing is written to the map, and leaving Play puts them back.
- The **Playground** tries units, buildings and effects on the map: drag an object from its palette onto the 3D view, or pick one and click (Shift+click places more), with a ghost following the pointer; a placed object is drawn as the object preview composes it and animated. Select with a click or a box, right-click the ground to move the selection at its locomotor's speed with its walk or run clip, hordes in their ranks, or right-click another placed object to attack it with the weapon's range, timing, clips, projectile and effects, while nothing takes damage; **S** stops. Pick a state, turn, play abilities, weapons and level-ups, shoot at the **Target dummy**, or **Fire** an FX list on the ground. Playground objects are never written to the map unless **Add to map** adds the selected ones as one undo step, owned by the player whose colour they wear or a new team. Sound stays off.
- A **tool strip** at the left of the map: **Create** (0), **Select** (1), **Waypoints** (2), **Areas** (3), **Water** (4), **Roads** (5), **Terrain** (6), **Map brush** (7) and, in 3D, **Play** (8). Under Select, in 2D and 3D, a click selects (Shift adds, Ctrl toggles, Alt+click steps through what is stacked), a drag on empty ground box-selects, and the selection is shared by both views and the list. Drag the selection over the ground, along its red, green or blue move arrows, or turn it with its rotation ring; the top bar's **Axis**, **Snap** and **Follow ground** apply, and X, Y and Z switch the axis during a drag. `[` `]` turn 15° (1° with Shift), Ctrl+arrows nudge, PageUp and PageDown raise and lower, Insert duplicates, `.` frames the selection, Ctrl+A and Ctrl+Shift+A select all and none, and each change is one undo step named for it (*Move 3 objects*). **Place object** arms a ghost that Q and E turn; a placed object carries the properties every shipped object starts with and a fresh id. A screen reader hears what is selected.
- The **Waypoints** tool places waypoints and linked chains and links or unlinks them by dragging from one to another; **Start position** names a `Player_<n>_Start`. The **Areas** tool draws trigger areas on the ground and reshapes them by their handles, a refused edit put back with the reason.
- The **Water** tool draws and reshapes lakes, rivers and shore wave lines in 2D and 3D: a lake's outline at a typed height or just above the ground inside it, a river from its centre line with a width per cross-section, a wave line with its texture, size, speed and PCA switch. Drag points, banks or the whole body, add and delete points, and edit every field the map stores in the inspector, each change one undo step. Select picks water by its edge too.
- The **Roads** tool lays roads as the shipped maps write them: pick a road type from the load order, click to lay segments, snap to an end to join it, drag a joint, and choose curves, corners and end caps; a segment past `MaxRoadSegments` or a type past `MaxRoadTypes` is refused.
- The **Terrain** tool sculpts and paints the ground in 2D and 3D: **Raise**, **Lower**, **Flatten** (with **Clamp to buildable**), **Smooth**, **Noise**, **Ramp** and **Passability** (Impassable, Passable, Impassable to players, Narrow passage, Not taintable, Flammability), with size, strength and soft edge in the top bar. Objects move with the ground and cliff marks follow the height. **Texture** paints the ground's texture from a picker with thumbnails (**Add texture…** adds one from terrain.ini) with a **Soft**, **Hard** or **Noise** edge and **Auto-paint** rules by slope and height; the top bar counts texture tiles against the game's budget and refuses past it. **K** shows cliffs and unbuildable ground. Each stroke is one undo step; maps older than `BlendTileData` 9 refuse terrain edits.
- The **Map brush** tool paints trees, shrubs and props from a **map brush** in 2D and 3D: its templates by weight, turned and scaled within ranges, spaced from each other and from what stands there, off steep ground, water, roads and footprints; a brush can paint its forest floor with them, in irregular patches with a Hard, Soft or Noise edge. Shift erases. Each stroke is one undo step, up to 2,000 objects. The Map tab's **Map brushes** makes, edits, imports and exports brushes as JSON, kept in your user storage for every map; **Capture area** makes one from a trigger area, a selection or a dragged rectangle. Palettes kept by bigFS 0.3 load as map brushes.
- The **Palette** holds object templates, textures and map brushes in named, nested palettes kept in your user storage, with import and export as JSON: drag items in from the pickers, onto a brush to add them to it, and click an entry to place, paint or arm it. Pickers show thumbnails of each model and texture.
- Editing helpers: **copy, cut and paste** of objects, waypoints with their links and trigger areas, within a map or into another, placed with a ghost; **Replace template…**; **hide and lock** of anything; a **grid** (G), **Measure** (M) and a **minimap** in 3D; **Select similar** and **Select in area**.
- The **Map** tab lists everything on the map in an **outliner** (objects, waypoints, trigger areas, water and roads, grouped and filtered), sharing the selection with both views. Its inspector edits several objects at once (template, owner and team, angle, z offset, health and shared properties, *Mixed* where they differ), a trigger area's points as a table, and suggests the object properties the game reads that no shipped map sets.
- **Referenced by scripts** in the object, waypoint, area and team inspectors lists every script condition and action that names the thing and opens the script viewer at it. Renaming a referenced waypoint, area or team offers to rename it in the scripts too, in the same undo step, telling teams apart by owner as the game does.
- Map info edits more: all nine lights for each time of day, teams added and deleted, each player's **Faction**, colour and allies, and the map's shadow colour and no-cloud factor shown. **Add skirmish players** adds the players, teams, script and library lists and `MPPositionList` a shipped skirmish map holds; **Add Player_<n>** adds the next with its start, and **Remove** renumbers the players after it with everything that names them. **Map settings** writes the map's name and description into `map.str`, sets weather, time of day and camera limits, and saves a preview `<name>_art.tga`.
- The map is checked as you edit it: the top bar's **Objects** chip counts objects against `bigfs.map.objectLimits` (by default the engine's own limits) with a badge of the problems found, and Map info's **Map check** lists them, a click flying there: starts missing, misnumbered, too near the edge or unreachable, castles without room to build, too few farms, the map's size, broken waypoints and areas, too many texture tiles and missing textures. **Debug** draws a map's visible flaws over both views: unreachable ground (with **Mark unreachable as impassable**), hard texture edges, lake edges over lower ground, stretched cliff textures, objects off the map, floating or doubled, road ends that miss, overlapping castles and **Farm spots**.
- **Copy to workspace…** (**bigFS Map: Copy to Workspace…**) copies a read-only map from the game or an archive into a workspace folder at its game path and opens the copy to edit.
- **Pop out** moves the map into a window of its own, opening as it was in 3D, with the playground's objects where they stood.

#### New Map and the map generator

- **bigFS Map: New Map…** opens a new untitled map at once with the **Create** panel: width and length (Small, Medium, Large), border, base texture and height, 0 to 8 players (the skirmish players, starts and Gollum's spawn points from 2), start layout, weather and game, rebuilt as you change them and remembered for the next map. A size past WorldBuilder's 600 a side or a border past 80 is warned of; past 1,500 a side it is refused. An empty `.map` file offers New Map too.
- **Save** (Ctrl+S on the untitled map, or **bigFS Map: Save Map to Folder or Archive…** on any map) asks the name and where it goes: a mod folder, a mod `.big` of the load order, one browsed for or a new one, writing `maps/<name>/<name>.map`, its `map.str` and the preview in one save. The game's own archives are refused, a refused write offers **Allow Changes…**, and an editor open on the map saved over is closed first. **Add to the map cache** (on by default) writes the map's record into a copy of `maps/MapCache.ini` in the target, so the game lists the map.
- **Generation** in the Create panel (also **bigFS Map: Generate Map…**) generates a map: pick a map type (River valley, Highland plateaus, Lake basin, Open steppe, Mountain pass, Coast and isles, Forest realm, or Random), then each option Auto, Random or a set value (symmetry, entrances, chokes, trails, layers, bases, rims, mountains, water crossings, biomes), presets of your own, and a seed to keep or reroll. A live preview over the map shows the region plan, then the terrain with every farm spot; **Generate** is one undo step and **Regenerate** tries again. It is ready within seconds of New Map. Maps larger than 600 a side are built too (800 in about half a minute).
- Twenty-two biomes: six general ones and sixteen of Middle-earth (Rohan grassland, Ithilien, Mordor ash, Lórien golden wood, Fangorn old forest, Mirkwood dark forest, the Shire, Misty Mountains, Rhûn steppe, Harad desert, Dead Marshes, Angmar frozen waste, Dale and Erebor, Dunland hills, Forochel ice coast and Belfalas coast), each painted and dressed as the shipped maps of its region are, with its water looks and time of day. Several can be laid by climate, cold ones on the heights and wet ones by the water.
- A generated map looks lived in: ground textures in natural drifts (meadow in hollows, rock under cliffs, worn ground round castles and along trails, forest floor under woods), cliff faces textured along the face, rivers and streams that end in water, waterfalls with the model their drop needs, lakes with bays and shelving shores, a few large woods with clearings, capturable buildings and creep lairs where the shipped maps put them, and object counts within `bigfs.map.objectLimits`. Every map is checked by the map check's rules (each start reaches the others, castles can be built, the walk to the nearest opponent is even, every player has farms), and the report names any rule it still breaks. **Symmetry** mirrors the ground, objects, lairs and rivers between players.
- The **Generation catalogue** (Map tab) classifies every terrain type and placeable template of the load order for the generator, mods included, from its INI, how the shipped maps use it, its colour and its name; browse it with swatches and thumbnails. **My list** adds entries or excludes them, kept in your user storage with import and export as JSON, and the generator follows it at once.

#### Object graph

- **Edit object** on an `Object`, `ChildObject` or `ObjectReskin` header opens the object as a node graph beside the text: its blocks wired to their slots and every definition its fields name wired from the field, on a plane you pan, zoom and arrange. Nodes are small cards coloured by family, each with where it is written and one line summing it up (`100 dmg · SLASH · melee · reach 20 · 1.2 s`). Every action is one undoable text edit in the file's own encoding, shown on the status line with **Undo**, and layouts are kept per object. **Pop out** moves the graph into its own window. It also opens on a `SpecialPower`, `CommandButton` or `Upgrade`, with the definitions that name it around it.
- The graph opens on an **Overview**: a card per concept (Combat, Defence, Movement, Abilities, Upgrades, Look, Sounds, Text, Produces, Recruiting) summing the unit up in plain words (`On foot · Sword: 100 damage, melee, reach 20`, `Cost 1500 · 40 s · 10 command points`), reading a `ChildObject` as the game builds it, hordes per member, macros as their numbers and upgrades by what they change. A click edits a value: **Set here only**, **Change in parent …** or **Change MACRO for all N users**. **Show in Detail** shows a card's nodes.
- **Detail** draws each ability's chain and weapon set in a frame, filters by concept with **Show only:**, and shows a breadcrumb with **Back** (Alt+←); **Search…** (Ctrl+F) finds nodes by name, field or value. Selecting a node opens the **inspector**: every field and block with what it takes, colour pickers, sliders, units, flag checklists and dropdowns, checked as you type; `＋` and `×` add and remove fields and blocks. A node can show its values in place (≡, Shift+E). A **Key** explains the colours and keys, and every node is reachable by keyboard.
- The graph is a visual INI editor: drag a wire onto another definition to rewrite the name, or into empty space for **Use an existing one…**, **Copy one and change it…** or **Create a new one**; delete a wire to remove it; drag a block onto another object to move or copy it. **Add…** (Shift+A) offers recipes, a new definition of every kind the game names (written from a template into the file the game loads its kind from), module types and fields. Its right-click menu holds Edit, Open in text, Copy, Paste, Duplicate, Rename… (F2, with every reference in the mod), Delete, **Edit in mod…**, **Make a copy and change it**, Replace with another…, Add a child block…, Fold and Show values; Ctrl+C and Ctrl+V copy and paste INI text.
- Recipes: **Add an ability** writes a special power, a button casting it with its text, the module reacting to it, an optional boost to nearby allies and the button in a free palantir slot; **Add an upgrade** writes an upgrade, a button buying it, the module reacting to it and its text. Each copies the game's command set and files into the mod when needed, as one undoable change. A new block is named first with a sensible default, and a name already defined is refused with where it is.
- Game definitions show a 🔒. **Edit in mod…** offers **Edit this block in a copy of its file** or **Make a copy of the whole file**: the game's whole file is copied to the same path in your mod, which then replaces it, and the graph goes on in the copy. **Make a copy and change it** writes a definition under a new name and points the port at it. The graph reads every name as your mod sees the game, even when opened on an object inside a game archive. Writing needs no mod folder: the first change asks where to write as **Copy to Mod…** does (a mod folder or a mod archive, the game folder's own such as `__modification.big` included, **Choose Archive…** or **New Archive…**), kept per workspace and changed under **View › Write to…**, with a warning when the archive would lose to the game's copy.

#### Archives and mods

- **Allow Changes…** (Windows) lets bigFS save a mod file kept in a game installed under Program Files, such as `__modification.big`: when Windows refuses a save, drop, paste or new file there, the message offers it, and after a confirmation naming the file and one administrator prompt your Windows user may change that file and add files to its folder. The game's own archives, programs and libraries are never offered. **bigFS: Allow Changes to a Game Folder File…** asks for a file, and **bigFS: Remove Permissions bigFS Gave…** takes back what bigFS gave.

#### Models and textures

- **Edit Model…** (W3D viewer button, **Model** menu of a `.w3d`, Command Palette) edits a model with its skeleton, clips and textures in another 3D program: one found on this machine that opens and saves glTF 2.0 (Blender, found through `bigfs.modelBridge.blenderPath`, the PATH, its install folders, Steam or the registry), the command in `bigfs.modelBridge.programCommand`, or **Open with…**. Every save there is turned back into W3D, copying what did not change byte for byte and keeping the original materials, written at once into the mod you picked at its game paths with the textures it needs (never into the game's own archives), and shown in the model's view as an edit of the model: Ctrl+Z and Ctrl+Y step through the saves, and a notification says what was written, with **Show Report** listing what changed and what W3D cannot keep. In Blender the model opens in Material Preview with its textures, the idle animation playing and a **bigFS** sidebar tab to pick animations and send a save; saves come back in about a second, even for a hero with dozens of clips. Any other program's saves are read from the work folder's `out`. README's "Using Blender with bigFS" explains it for newcomers; only Blender is tested.
- **Edit Image…** (texture preview button, **Texture** menu of a `.dds`, `.tga`, `.png`, `.jpg` or `.bmp`, inside archives too, Command Palette) opens an image in Photoshop, GIMP, Paint.NET, Krita, Affinity Photo, a program picked before or **Open with…**, or straight in `bigfs.imageBridge.defaultEditor`, and takes each save back as an unsaved, undoable edit of its preview. A DDS is handed over as a lossless PNG (or TGA, `bigfs.imageBridge.ddsEditFormat`) and saved back with its compression, alpha and mip levels; editors in `bigfs.imageBridge.openDdsDirectly` get the DDS itself. A size change, a size that is not a power of two or changed transparency is warned of. An image the game ships is first copied into a mod you pick (**Edit in Mod…**).
- **Open on Map** in the object and FX previews opens the playground map (Fords of Isen II unless `bigfs.playground.map` names another) with the object placed or the effect fired.

#### INI

- An INI file the game does not load gets a note on its first line saying why: another copy at its path replaces it (named), or nothing loads it (an `.inc` no loaded file includes, or one of the few `.ini` files BFME II and ROTWK never read, such as `default\weapon.ini`).
- The hover on a reference says when only a file the game never loads defines the name.

#### Agent tools

- **Tools for AI agents.** Copilot's agent mode and other agents in VS Code can ask bigFS where a definition is written and which copy wins, read a definition or an object as it inherits, find its uses, look up the legal INI fields and their types, check a file, read and list game files, look up game text, read short modding guides, inspect a map and run the map check, and list the generator's options. Tools that write work as bigFS's own commands do and go only into a mod folder or mod archive: **Copy to Mod…**, a new unit, hero or building, the object graph's actions and a generated map. Each takes a dry run that writes nothing; a real run asks you first with the list of files. `bigfs_writeTargets` lists the places to write, shared with the object graph's **Write to**.
- **Agent server** (`bigfs.agentServer.enabled`, off by default) serves the tools that read to agents outside VS Code such as Claude Code over MCP, on this computer only and with a token, and the tools that write too with `bigfs.agentServer.allowWrites`; **bigFS: Copy Agent Server Command for Claude Code** copies the command that connects it.

#### Localization

- **German.** bigFS speaks German when VS Code's display language is German: commands, menus, settings, views, messages, INI hovers, problems and code lenses, parser errors and every page. Game and format terms modders use (INI field names, templates, file names, W3D, APT, WND) stay English.

### Changed

- bigFS has its own icon in the activity bar. **BIG Archives**, **Search in Archives** and **Converters** are in its container instead of the Explorer, and can still be dragged back.
- **Override in Folder…** is now **Copy to Mod…** and works everywhere: on every file and folder of the BIG Archives view, the archive itself and the game's read-only archives included, and on loose files and folders in VS Code's Explorer, each copied to its game path. Several selected items copy together, and the target can be a mod folder or one of your mod's archives, the last one offered first; the game's own archives are never offered.
- The **Drop Files** view is gone: files and folders drop straight on a card of the **Converters** view. From Windows Explorer each is copied to a temporary folder, with its progress and **Stop** on the card, and its result goes to a folder you choose (a file over 16 GB or one the temporary folder has no room for is refused, pointing to **Add files…**); from VS Code's Explorer or the archive tree, with Shift held, files are listed where they are.
- The map editor is laid out like VS Code: a top bar with the **2D | 3D** switch, a **Layers** menu, and buttons for the **Map info** and **Objects** panels (tabs **Map** and **Playground**), the 3D **Overlays**, the **Immersive** view (**Z**) and **Pop out**, kept per map; narrow pages show the panels as drawers. **bigFS Map: Toggle Map Info Panel**, **Toggle Objects Panel**, **Toggle 3D Overlays** and **Toggle Immersive View** are in the Command Palette. Trigger areas move from Map info into the **Map** tab, waypoints are linked by dragging instead of Alt+click, and undo steps are named for the action (*Rename area to Gate*).
- Faster loading of a game install: a rescan or a changed `bigfs.protectGameArchives` no longer reads every archive and the INI index again when the files did not change, an archive changed on disk no longer freezes the editor, the game view opens without reading its archives one after another, an entry opened while the INI index is being built opens at once, and the index holds about a fifth less memory.
- The W3D preview shows a model again when its file is written, in a mod folder or an archive.
- In a game install only the archives that came with the game are read-only, each by its retail name: the root archives with the official patches, the interface movies in `apt` and the language archives in `lang`, only those the install's game ships. You can create, pack, rename, delete and edit your own archives (`lang/MyLang.big` included) and write converter output in any install, including one named as a base game folder, which used to be read-only as a whole.
- `bigfs.protectGameArchives` can only be switched off in user settings; a workspace's own settings no longer lift the protection.
- After **Sync with Assets…** has written, **Apply** stays off; open the panel again to sync once more.
- **Save As** on an APT movie is refused with a message instead of writing an incomplete copy.
- APT scripts with `x = pop();`, `break;`, an unknown string escape or a whole number that cannot be stored exactly are refused instead of compiling to something else.
- Converting files that would get the same output name (`a.png` and `a.tga` to DDS, or same-named files into one folder) is refused with both names, instead of one silently overwriting the other.

### Fixed

- Saving a map you did not change writes back the file as it was read; before, every compressed map was compressed again and came out as a different file.
- INI lookups resolve the way the game loads files: a file a higher layer holds at the same path replaces the original whole, so a definition deleted from a mod's copy of `weapon.ini` no longer resolves to the retail one, and the reference says that only a replaced copy defines it. Definitions in a file the game never loads rank last and a reference only they satisfy is reported.
- Go to definition, hovers and checks no longer miss what the game's own archives define (`ini.big`, `data1.big`, …) when the search for installs on this machine finishes after the INI index has read them, and **Duplicate Definition** no longer leaves out the copy's text while the index is still reading.
- A loose INI or string file changed on disk is read again in place instead of dropping out of the index until the next rebuild, and one deleted from the workspace stays out of the index even while VS Code keeps its document open.
- A patch's language archive (`lang\EnglishPatch201.big`) is read as its language instead of being offered as a language of its own, and its string table replaces the original's, the newest patch first, so game text shows the patched strings.
- A mod's own `lang` archive (`lang/MyLang.big`) is no longer offered as a game language, so an English install with one no longer asks which language to use; name it in `bigfs.language` to read a fan translation.
- The archives that came with the game are read-only wherever a game is installed: in the folders `bigfs.baseGameFolder` and `bigfs.underlyingGameFolder` name and in any install found on this machine, whether the folder is opened itself or sits below the opened folder. The official patches (`_patch101.big`, `_patch103.big`, `_patch201.big`) used to be writable.
- **Pack into BIG Archive…** refuses to replace one of the game's own archives, and an archive can no longer be renamed to the name of one.
- An archive of a game folder just removed from the settings or workspace can no longer be written while the rescan runs.
- A folder whose name starts with another folder's name (`mod` and `mod2`) no longer has its archives counted to the other.
- On Linux, archives in a folder copied into the workspace all show in the explorer; some used to be missing until a rescan.
- A folder of the game view can be copied and pasted into an archive of your own, taking the files the game loads from whichever archives hold them; dragging a game view row says to copy and paste instead.
- A large archive reached through a symbolic or hard link is rewritten instead of changed in place, so the linked file stays as it was.
- When Windows refuses a write (an archive in Program Files, for one), a drop, paste, transfer, save, **New File**, pack or asset.dat sync says so in plain words, that nothing was changed and what to do, instead of a raw `EPERM` error; an archive another program holds open is named as such. An edited entry that could not be saved stays unsaved.
- `asset.dat.org` is never left half-written, **Restore Original asset.dat** refuses an empty or damaged one and only acts on an `asset.dat`, and a second sync panel no longer undoes what the first wrote.
- A small crafted `.apt` could exhaust memory through aliased strings, overlapping scripts, self-placing sprites or script array and string calls; these are bounded and fail with a message. A `.big` whose header claims an oversized index table is refused.
- The APT text view shows edits made in the visual editor; saving the text no longer silently reverts them. Script tabs and pages importing the movie follow the edit too.
- A texture added to an APT movie again after an undo is drawn from its new file, one added, saved and undone is deleted by the next save, and a button under an empty mask is clickable in the preview.
- **Apply to INI** in the FX preview writes each changed value to its own field after lines were added or removed in the block, keeps a `%`, rewrites only the colour or alpha key that changed, and keeps your values with a notice when the file could not be written. A slider moved back to its written value no longer counts as changed.
- The object and FX previews no longer draw heat haze systems (those whose texture name starts with `SMUD`) as dark blotches; the game distorts the view behind them, which the previews leave out. A particle texture that is missing or still loading shows as a white dot under alpha and multiply blending instead of a dark one.
- With two previews of a kind open, a setting changed in one no longer undoes settings changed in the other, and a model, texture or map tab hidden and shown again keeps the view settings changed in it.
- The object preview no longer doubles an object's experience levels when a mod or expansion writes the levels again, reads an expansion's build variation from its own pads only, and reloads when a PNG or JPEG texture changes.
- With BFME II and ROTWK folders both open, the object preview and a model's **Related files** and **Texture sets** no longer mix in the other game's definitions, and **Compare with Other Version…** no longer marks another game's copy as the retail original.
- Quick redraws of the object preview no longer arrive out of order, a slow animation no longer plays over one picked after it in the model preview, and an animation that failed to load can be asked for again.
- The 3D view keeps drawing after a frame fails, and says when its graphics context is lost.
- **Convert String Table (.str ⇄ .csf)** and **Convert to Cursor…** from the Command Palette ask for files when the active editor holds another kind of file.
- A video FFmpeg fails on partway is reported as an error instead of saved as a shorter movie, and a harmless FFmpeg warning no longer fails the conversion at the last frame.
- Without FFmpeg, a sound-only file or a video without a known length is skipped with a clear reason, and a frame that never arrives fails after 20 seconds instead of hanging.
- Very long VP6 movies no longer fail at the end of encoding, and closing a converter dialog while it converts no longer removes the temporary copy of an archive video in use.
- Resizing the sound preview no longer rescans the whole sound.

## 0.3.1

Everything the 0.3.0 pre-release brought, now on the stable channel for everyone, and the changes since.

### New

- Every converter (game texture, cursor, VP6 movie, string table) opens a dialog in the editor: the files, all options with defaults, warnings, **Convert** and **Cancel**, then the progress and each file's result. Each takes several files at once, from a multi-selection in the Explorer or the archive tree, or chosen when run from the Command Palette.
- Each card of the **Converters** view lists its files, by **Add files…** or a drop on the **Drop Files** line below the cards (from Windows Explorer, VS Code's Explorer or the archive tree, no Shift needed), each removable, and **Convert…** opens that converter's dialog on them. A drop puts each file on the card of the one converter that takes it and a folder adds the files inside it; files several or no converters take are skipped, noted briefly in the status bar with the list in its tooltip.
- **Convert to VP6 Movie…** offers sizes grouped by aspect ratio (16:9, 4:3, 16:10), the source size and a custom size, starting at the source fitted to 1024 pixels wide, and shows each source's size and aspect ratio.
- **Sync with Assets…** can keep the catalogue as it was in `asset.dat.org` before Apply writes it (**Keep the original as asset.dat.org**, ticked while there is none). A kept original is never replaced, and **Restore Original asset.dat**, in the file's menu and the asset.dat viewer, copies it back.
- **Compare with Other Version…** on an INI or INC file (archive explorer, VS Code's Explorer, the editor's tab and bigFS menus) offers every other copy of its game path: each archive and folder of its load order, mods and the other game included, marked with its game, its place and which copy wins, and the retail original. It opens VS Code's diff editor with each side named after its archive and game, the other copy on the left and your file on the right.
- INI colour values get a swatch that opens VS Code's colour picker and writes the chosen colour back in the line's own notation, and the hover of a colour field shows the colour.
- **Appearance** in the object preview: snow, levels, upgrades, faction, random skins, damage, construction, build variations and other forms, each switched as the game does, with model, textures, parts, house colour, effects and animation following. Composed parts and the upgrades or levels that add them tick each other, and **Reset look** goes back to the object as created.
- **Abilities and effects** in the object preview lists everything an object can play: its abilities by button label, the improvements it sells, its weapons, level-ups and what it plays when damaged or dying. **▶** plays an entry once on the model with the unit's own animation, each effect at the time the INI gives it.
- The object preview's composition groups parts of one kind into a row that unfolds to a checkbox per part and per sub-object. A group whose parts have states of their own gets a **State** list, a siege crew follows its engine's state, and what `GrantUpgradeCreate`, `OCLUpdate` and `SpawnBehavior` place is drawn, so trebuchet towers carry their trebuchet and Mallorn trees their archer.
- **Shadows** in the object and FX previews draws a ground with the game's cast shadows and shadow textures, in a ground colour you choose.
- The wheels of porters, siege engines and Grond turn in their moving states.
- **Detail** switches a model to the game's medium and low models, and **Parts** shows and hides each mesh, with Show all and Hide all.
- **Textures** draws a model in one plain colour, and **House colour** picks a player colour, none or a custom one.
- A `.w3d` preview opens on **Used in**, the INI lines that name the model, each with **▶ Preview object**; **Related files** and **Texture sets** list the models, animations and skins that go with it.
- A sound's preview lists the audio events, music tracks and streams that play it, and shows a waveform you click to move the playhead.
- A cursor's preview saves any of its images as PNG.
- The **Converters** view brings the image, cursor, VP6 and string table converters together.
- **Search in Archives** searches file names too, from the archives' index tables, with the same filters.
- The archive tree follows the active editor, as VS Code's Explorer does (`explorer.autoReveal`).
- In a BFME II or ROTWK install opened in the workspace, the archives that came with the game are read-only (`bigfs.protectGameArchives`).
- Lists of INI uses (a texture's **Used by**, a model's or sound's **Used in**) show the archive each line comes from.

### Changed

- A VP6 movie wider than 1024 pixels is a warning, no longer refused: the retail game engine does not support it natively (the retail games crash on it), a patched game or another engine may. VP6's own limit of 4080 pixels still applies, and an odd width is rounded up to even.
- Movie files with chunks bigFS does not know are read, the unknown chunks skipped as the game skips them.
- Preview settings carry over to the next file of the same kind and are kept after VS Code restarts: the 3D viewer's bar and **⚙** row (Bones, Shadows, Move, speed, Loop, background, Detail, Textures, House colour, ground colour and the rest) in model, object and FX previews, a texture's zoom, channels, background and panel width, the map editor's layers, and the APT stage toolbar, which is now kept for every workspace rather than per workspace. What belongs to one file (its Appearance, state, animation, parts, edits and time) is not carried.
- The FX preview's emitter shapes are off at first; turned on, they stay on for the next effect.
- The 3D viewer has one bar: playback, the animation list, the time slider, speed, **Bones**, **Shadows** and **Move**. **⚙** opens a second row with the settings used less often, and controls a page cannot use are hidden instead of greyed.
- The object preview's panel starts with the object's name, kind, file, **Go to definition** and chips for what differs from the object as created, then folds Appearance, states, effects, abilities, composition, voices and parts into sections. States are grouped by purpose and searchable, the same effect on several bones is one row, voices are grouped by when they play, and labels are shorter.
- **Move** (or Shift+drag) moves the model or emitter over the ground in place of the Emitter motion list; the Readings switches are gone.
- The object preview loads the looks one press away ahead of time, composes large objects several times faster and shows changed model and texture files by itself.
- The FX preview keeps **Apply to INI** and **Reset** at the top of its panel with the number of values changed.
- A texture's **Used by** panel also lists the INI lines that name the texture outside `MappedImage` blocks, such as particle systems.
- The asset sync panel groups its rows by archive and keeps Apply in view.
- Rows that group others open by their arrow, as in a VS Code tree; their checkbox or name switches every member.
- The archive tree's menu has one submenu per file kind (Texture, Cursor, Movie, String Table, APT Movie, Model), also in VS Code's Explorer; the mod-wide tasks moved into the tree's **…** menu, and the INI editor's items into one **bigFS** submenu.
- Every command is listed under **bigFS:** in the Command Palette, and the settings show in four groups. Command ids, keybindings and setting keys are unchanged.
- **Search in Archives** answers a file name search within milliseconds, runs contents searches up to three times faster, and folds its filters under a **…** toggle.
- The APT editor is laid out like VS Code: an **Inspect | Interact** switch, an **Overlays** menu, **Frames**, **Motion** and **Placement** menus on the timeline, and Character, Inspector and Engine tabs. A movie plays from frame 0 as it opens, and the toolbar's choices carry over to the next movie.
- **Convert to Game Texture…** and the image converter offer only what the games use: TGA 24 and 32-bit, DDS DXT1 and DXT5.

### Fixed

- **Convert to VP6 Movie…** no longer writes movies the game crashes on: a movie is at most 1024 pixels wide by default and its width even, a larger source is scaled down to fit by default, and chunks are padded as the game's own movies are.
- Converting a movie again under the same name showed the old movie in its preview, so a smaller size looked as if it had not been applied; the preview now reads the new file.
- Converting a video through VS Code's browser engine (no FFmpeg) could wait forever when the video loaded before the reading page was ready.
- A state picked in the object preview and Appearance work together: the state's look shows in Appearance, a look switched afterwards keeps the state's animation, and a mounted hero's states on foot play without the horse.
- Textures stored as a JPEG with a PNG alpha are drawn, so Shadowfax wears his coat and house colour keeps the cloth's shading.
- Composed parts hide and show their sub-objects as the game does (Grond's trolls without trunks, the mumak's howdah), parts added by upgrades wait for their upgrade, and troops whose levels name a macro show their levels.
- An object preview opens on the object's idle, an expansion in the build variation its plots give it, and keeps what you picked through an INI edit.
- Nothing in the 3D previews switches back on by itself, and the viewer's keys keep working after a checkbox is clicked.
- Flames and glows built to face the camera do so in every 3D preview.
- The object preview's voice buttons play, and a sound played from an INI lens or hover opens the Sound panel ready to play with Enter.
- The archive tree's menu shows file actions by the row's own kind instead of the file open in the editor, and no longer offers writing actions on read-only rows.

## 0.3.0 (pre-release)

The changes listed under 0.3.1, published only on the pre-release channel.

## 0.2.3

- Fix: after the game language changes, hotkey clash warnings on CommandSets are checked again in the new language, and the `$KEY` text of APT movies a script loaded follows the new language too instead of keeping the old one.

- Fix: the published .vsix no longer contains the repository's release workflow file.

- Fix: every workspace folder resolves files and INI data against its own load order, so a BFME II folder never sees ROTWK's copies when ROTWK is open beside it or named as the base game. The BFME II main menu now draws BFME II's buttons instead of ROTWK's, and hovers, go to definition, diagnostics, APT text, sounds and previews take the definition, string or macro the folder's own game loads.

- Fix: when several places define one INI name, the winner follows the game's load order (loose files before archives, `___a.big` before `b.big`, a mod before its game) instead of the order the files were read in, so a saved file no longer drops behind the copies it overrides.

- New: the `bigfs.folderGame` setting states per workspace folder whether a mod folder is for BFME II or ROTWK (`auto` picks ROTWK when a ROTWK install is known). A ROTWK folder with no BFME II open finds BFME II from the registry, as the game does.

## 0.2.2

- Fix: the WND preview, the Create-a-Hero editor, the CommandSet editor and the INI missing-text problems follow a change of game language without reopening, and a WND preview opened right after start waits for the index so it shows text.

- New: the object preview draws what the game draws with the object: its other draw modules, the crew and passengers its contain module seats on passenger bones (a battering ram's crew, a mumak's archers), and a horde's members in their ranks, each with a checkbox naming the module it comes from.

## 0.2.1

- Fix: APT movies show the game's text in the chosen language even when opened before the INI index finished reading, follow a change of game language without reopening, and resolve `$KEY` strings their scripts push themselves instead of showing `MISSING`.

- Fix: hovering a string label or a `#define` name in INI right after start waits for the index instead of showing nothing, and go to definition on a string label such as `DisplayName = OBJECT:GondorFighter` opens its record in the chosen language's string table.

- New: the W3D preview lists the files related to the opened model, found through its objects' draw modules and the skeleton each file names: state and damage models, skins, the skeleton and the animations its objects' states play. Picking one switches the model or plays the animation on it.

- New: the 3D viewer's skeleton view marks attachment pivots apart from the other joints, names a joint on hover or every bone with **Names**, and follows the playing animation; it is offered only for models with a hierarchy.

- New: a **Custom…** background colour in the 3D viewer, remembered when the page is rebuilt.

## 0.2.0

First stable release: the same extension as 0.1.3, now on the Marketplace's release channel, so it installs without choosing the pre-release version.

## 0.1.3 (pre-release)

- Fix: loose files of a base game install that is not a workspace folder are read-only in the game view. Import image, Export as PNG, Edit W3D Animation, Convert String Table and Convert to VP6 no longer appear on them, and when run from the palette they ask where to save instead of writing into the install.

- Fix: saving into an archive of 64 MB or more no longer overwrites an entry that shares its offset with an empty one.

- Fix: crafted or broken APT, W3D, INI, STR, PNG, VP6, TGA and RefPack files are refused with a message instead of exhausting memory, hanging or crashing the editor; large valid .ru files, long CSF and CAH strings and large shapes and maps no longer fail to open.

- Fix: saving an APT movie after an undo writes what the editor shows, JPEG-backed mapped images draw, bulk edits and the new object wizard no longer misplace changes in archive files with unsaved edits, and a movie rename skips importers it cannot write up front.

- Fix: closing the video reader no longer hangs a conversion, and converting a .vp6 onto itself asks first; CSF tables from a game install open read-only; Validate INI no longer reports success after a cancel.

- Fix: Reset in the APT script editor discards the draft instead of applying it; armor table edits keep focus and the typed text; the string table no longer swallows the click after leaving a cell; video playback stops cleanly at a frame it cannot decode; notices stay up their full time.

- Fix: bulk edit no longer overflows the stack on ChildObjects that inherit from each other; deleted loose INI folders and removed #define overrides leave the index correctly; mapped image hovers stop showing stale pictures.

- Faster: texture, PNG, VP6 and WAV decoding, archive imports and transfers, and the APT, particle, timeline, map and catalogue pages redo far less work; INI, STR, WND and APT text checks wait for a pause in typing.

## 0.1.2 (pre-release)

- asset.dat in the explorer: each install's catalogue opens in a viewer, and a sync panel lists the files no record stands for, the records no file answers and the out-of-date model records, and writes the catalogue back.

- Fix: opening a game install under Program Files and choosing the game view no longer fails on the read-only folder; the choice falls back to the user settings, so loose folders such as data/cursors show.

## 0.1.1 (pre-release)

- Fix: the Open button beside an imported character's source movie selects that character in the movie it opens, also when the movie is already open.

- Fix: WAV previews play every PCM file, not only IMA ADPCM ones. 8, 16, 24 and 32-bit PCM, IEEE float and the extensible header are decoded and rewritten as 16-bit PCM like ADPCM already was; before, PCM went to the page as the Buffer it was read into, which arrives there as a plain object and does not play.

## 0.1.0 (pre-release)

First Marketplace release, published as a pre-release.

- Fix: INI reference checking is keyed by block and field. `Object`, `ChildObject` and `ObjectReskin` are one namespace and a `ChildObject` header's parent is a reference; `#define` bodies are indexed so rename and find references follow a name through macros; macro chains of any depth evaluate and only a real cycle is reported; flags, `Filename`, cursor images and the auto-resolve tables are not references; `ParticleSysBone` checks its particle system only; nested `Region` and `RadiusCursorTemplate` blocks are definitions; a SCREAMING_SNAKE value is skipped case-sensitively; rename edits unsaved documents; a UTF-8 byte order mark no longer starts the first INI or STR line (reference rules ported from mint's `ini` crate). Particle fields that listed `FXParticleSystem` alone (`ParticleSysBone`, `WadingParticleSys`, `PerParticleAttachedSystem`) also resolve old-format `ParticleSystem` blocks.

- Fix: every lookup resolves a file the way the game does (after mint's `big` crate): loose files beat archives, archives in the engine's order with the first winning, installs layered as a mod, then ROTWK, then BFME II, so `___a.big` beats `b.big` and the right `aptcomponents_001.tga` is found. Installs are named by their marker files; `bigfs.baseGameFolder` (and the new `bigfs.underlyingGameFolder`) is the lowest layer and feeds the game view; workspace folder order is the fallback between folders of one kind. Loose files are found under the game's top folders, so a mod of INI files alone shows. Compare and Package Mod read the base's loose files and its BFME II layer, never count a packed archive as base, and no longer offer the base game folder as the output; Package Mod counts INI errors by checking the folder. The game view rebuilds once per burst of changes, Refresh and workspace folder changes are handled, Compare can be cancelled, a refused cut-paste keeps the clipboard, and writing into an unread archive reads it first.
- WND layout preview draws what the game draws: each window type's own image slots (check box, sliders, list box, combo box), `MappedImage` pictures from the game's textures with rotation, text through the string tables, an Enabled / Hilite / Disabled (+ Checked) switch, and engine-placed children kept inside their parent (ported from mint2's apt-viewer gadgets). A key stated twice reads as its last statement.
- Fix: INI grammar. `AddEmotion` opens a block only as `AddEmotion = OVERRIDE`, `End` with trailing tokens closes its block, mint's hand-written block tables are in the schema (`StanceTemplate`, `FormationTemplate`, `LODPreset`, `BenchProfile`, `WebpageURL`, `OptionGroup`, `StrategicHUD`, horde `MeleeBehavior`, ...), `.inc` fragments read a keyword several contexts open as their union, and Generals' flat `ParticleSystem` blocks are one hint each.

- Fix: APT scripts that goto each other overflowed the stack and broke the editor; frames entered by a goto now queue their scripts, a failing script is reported instead of thrown, and only clips scripts touched are checked each frame. The Engine panel overrides any variable the movie reads instead of only supplying unset ones.

- APT preview runs ActionScript in full (ported from mint2's AVM), and an Engine panel lists what the movie asks of the game: functions only the engine calls, with a Call button; values it reads but never sets, and extern keys, each settable; calls into the engine with their arguments and a settable return.

- BIG archive explorer with editing, extraction and import; saves keep the
  archive as shipped (names, duplicates, header, trailer).
- Safety: entry names that would escape an extraction folder are refused.
- SAGE INI language support on the games' own grammar, with diagnostics,
  whole-workspace validation, game text on hover and rename.
- Previews for TGA, DDS, WAV and W3D files.
- Mod workflow: pack a folder, override archive files, search archives.
- APT movie editing: text fields, colours, bounds, exports and imports,
  placements, frame labels, frames and duplicated characters, with undo;
  untouched bytes are kept as shipped.
- APT ActionScript as an editable JavaScript-like language, checked to
  compile back to the same code before it is shown; hot-exit backups keep
  movie edits.
- APT timeline panel: tweens with easings, per-property formulas, fading,
  removing and showing for a range, and inserting, deleting, duplicating,
  reversing and retiming frames; onion skin.
- Particle preview: colour, alpha and size curves over a particle's life,
  with draggable, addable and removable keys.
- Particle preview: handles on the emission volume to size it in the view.
- Particle system templates: fire, smoke, sparks, dust cloud, magic glow, flash.
- FX list timeline in the particle preview: nugget bars, mute and solo, drag to delay.
- Particle preview load stats: peaks, averages, per system, fill, detail-level budgets.
- Bulk Edit INI Values: formula changes across matching blocks, reviewed as a diff.
- Effective definition view for ChildObject and ObjectReskin lineages.
- Package Mod: pack with a load-order override report against the base game.
- New Unit, Hero or Building wizard: object, build button, command set slot and text in one go.
- Check Translations: labels each language lacks, filled with stand-in text on request.
- APT timeline recognises baked tweens and edits them as one.
- APT motion scripts: a timeline as a few CSS-like lines, baked into frames.
- APT copy and paste motion, mirrored on request.
- Particle preview: scale a whole effect in size and time.
- Particle preview: A/B against the written values, random variations, save as a variant.
- Particle preview on a model, started at one of its bones.
- Edit W3D Animation: retime, reverse, ease, trim and rate, written as a new animation.
- Armor Table: every armor against every damage type, edited in place.
- CommandSet editor: drag buttons between slots, clear and add.
- Balance sheet: damage-a-second column.
- Compare with Base Game lists INI changes definition by definition and value by value.
- Links between formats: model, animation and texture names in INI open the file in its viewer; the W3D viewer lists the INI lines using the file, and an animation plays on the model its object's INI names.
- Object preview: "Preview object" and "Preview state" lenses, and "Preview on the object" on animation, FX and ParticleSysBone lines. Shows the composed object's model, plays its animations, and runs its FX and bone particle systems on it, each with a toggle.
- One model renderer for the W3D viewer and the particle preview: the particle preview now shows the model textured and lit. Bones toggle with B.
- W3D viewer: an animation file plays on the model drawn on its skeleton, found by name; bones stay a toggle.
- Fix: W3D models are textured as the game draws them: V measured from the bottom, the texture and coordinates of the first material pass (also for shader-material meshes), cutouts only where the material alpha-tests, additive and alpha-blended meshes blended.
- APT playback respects action scripts by default: stop() stops, gotoAndPlay jumps, and "Play from…" starts at frame 0 or any label. "Ignore action scripts" (S) plays every frame in order instead.
- APT clip masks are applied as the game draws them, and the canvas is sized to what they let show. "Show masks" (M) draws everything instead: what a mask hides faintly, the masks outlined, and the canvas sized to the whole animation.
- APT timeline: a row of frame labels, each listing who jumps to it, and a row showing what each frame script does (stop, play, jumps); hovering a jump lights its target, clicking goes there. A frame's script in the details lists its jumps, each a button to the frame it lands on.
- Fix: an FX list's ParticleSystem and Sound nuggets' Name goes to its definition, finds references and is checked.
- APT playback speed from 0.05× to 8× of the game's 30 frames a second, `[` and `]` to change it.
- String tables: `.str` language support and table editor, `.csf` editor,
  and conversion between the two.
- Map editor for `.map` and `.bse`: terrain relief with objects and start
  positions, world info, time of day, players and object properties, with
  RefPack compression both ways.
- W3D animation playback on models and skeletons.
- `.wnd` window layouts: language support and a live layout preview.
- MP3 and VP6 video previews.
- Texture round trips: export TGA/DDS as PNG, replace a texture from a PNG,
  convert PNGs to TGA or DDS.
- Compare a mod with the base game: added, changed and unchanged files with
  diffs.
- Fixed: flaky extraction tests that read an archive a watcher had just reset.
- INI quick fixes, a formatter, and MappedImage hovers that show the image.
- Maps: teams, scripts (switch on/off), trigger areas and lighting edits.
- APT: create new text, sprite, shape and image characters.
- APT: create new movies with exported sprites, and add or remove imports so
  root movies can use them.
- Lua syntax checking inside INI script regions.
- Missing models, animations, textures and sounds reported in INI files,
  with quick fixes.
- Particle preview for particle systems and FX lists, with a slider for
  every value and Apply to INI.
- Launch Game with Mod, with a Run mod status bar button.
- Convert videos and image frames to VP6 movies.
- VP6 conversion codes inter frames with motion search and tuned
  probabilities, about 3 times smaller.
- Find Unused Definitions.
- Hotkey clashes inside CommandSets reported.
- Call and type hierarchy for INI definitions.
- Balance sheet of every unit's numbers, editable in place.
- Duplicate Definition, with its game text copied.
- Missing game-text labels reported, with a fix that adds them.
- CommandSet hover with the button icons, labels and commands.
- Play audio events and sounds from INI files.

- INI: sound and announcer fields resolve into the engine's one audio namespace (AudioEvent, DialogEvent, MusicTrack, AmbientStream, StreamedSound, Multisound) or the announcer one, and navigation, references, rename and the missing-name check see the name inside `EVA:`, `+SOUND:`, `Sound:` and `name:weight` forms. A block's own `Filename` is no longer read as a reference.
