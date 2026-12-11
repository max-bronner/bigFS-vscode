# bigFS

bigFS turns VS Code into a modding workbench for the SAGE-engine *Battle for
Middle-earth* games: *The Battle for Middle-earth*, *The Battle for
Middle-earth II* and *The Rise of the Witch-king*. It opens the games' BIG
archives as folders you can edit in place, understands their INI dialect the
way a language server understands code, and previews or edits the formats a
mod is made of: W3D models, APT interface movies, maps, textures, sounds,
cursors and VP6 videos.

bigFS is available in English and German: it follows VS Code's display
language.

bigFS ships no game content. It works on your own installation and your own
mod files, and it never writes into a game install.

## Getting started

1. Open your mod folder as the workspace. It can hold loose files, archives
   or both.
2. Point bigFS at your game: run **bigFS: Find Game Installs…**, which looks
   in the registry, the usual EA app, Origin and Program Files folders and
   Wine, Proton or CrossOver prefixes, or set `bigfs.baseGameFolder` (ROTWK)
   and `bigfs.underlyingGameFolder` (BFME II) yourself.
3. Open the **bigFS** icon in the activity bar, then the **BIG Archives** view. Every archive of the
   workspace and the game is there as a folder; open any file in it as you
   would open a file on disk.

From then on, INI files get completion, hovers, go to definition and
problems across your mod and the game, and model, texture, sound and movie
files open in bigFS's previews.

## Archives and load order

The **BIG Archives** view lists the archives of each workspace folder and of
the game installs. Inside a writable archive you can create, rename, delete,
cut, copy, paste, duplicate and drag files and folders, including between
archives and in from the Explorer or your file manager. A save rewrites the
archive through a temporary file and keeps names, duplicates and header
layout exactly as the game shipped them. **Extract…** copies files out, and
**Pack into BIG Archive…** turns a folder into an archive. **Copy to Mod…**
copies anything into your mod at its game path, keeping the folders above
it: a file, a folder or a whole archive in the BIG Archives view (the game's
own read-only archives and the game view included), or a loose file or folder
in VS Code's Explorer, whose game path is its path below its workspace or game
folder. Select several to copy them all; it asks for the mod folder or a mod
archive, the last one first, never one of the game's own archives, and asks
before replacing a file. The tree follows
the active editor as VS Code's Explorer does (`explorer.autoReveal` turns it
off), and **Refresh Archives** reads the archives from disk again.

**Delete** on an archive moves it to the trash. On Windows you can take that
back without opening the Recycle Bin: **Undo** on the notification, or Ctrl+Z
with the BIG Archives view focused, one delete at a time until you close the
window. It never replaces a file that has appeared under the name since. On
macOS and Linux restore it from the trash yourself. Deleting files or folders
inside an archive is permanent.

**Show What the Game Loads** switches the view to one merged tree holding
only the copy of each file the game would load. bigFS resolves every lookup
(hovers, links, previews, the APT library) the same way. **Copy** a file or
folder there and **Paste** it into an archive of your own in the archive view
to take the copies the game loads, whichever archives hold them:

- a loose file beats every archive of its install;
- archives are read in path order and the first one holding a file wins, so
  `___mymod.big` beats `INI.big`;
- a mod folder sits above its game, ROTWK above BFME II. Each workspace
  folder resolves against its own game only, so a BFME II folder never sees
  ROTWK's files. `bigfs.folderGame` says which game a mod folder is for.
- **the game you are modding** is the exception: right-click an install in the
  explorer and choose **Mod for This Game** (or set `bigfs.moddingGame`), and
  files opened from that game's installs load their assets through your mod
  too. A model only BFME II holds is then drawn with the texture your ROTWK
  mod replaces.
- a file at a path a higher layer also holds is replaced whole, so a weapon
  deleted from your mod's copy of `weapon.ini` is missing, as in the game.

INI files BFME II and ROTWK never load (an `.inc` no loaded file includes,
and the few `.ini` files the engine never reads, such as
`data\ini\default\weapon.ini`, unless the `LoadSubsystem` legend names them)
stay searchable, but their definitions rank last, references that only they
satisfy are reported, and the file gets a note.

**Your game's own archives stay untouched.** Wherever a game is installed,
the archives that came with it are read-only: those BFME II and ROTWK ship
at the install's root (`INI.big`, `W3D.big`, `_patch201.big`, ...), the
interface movies in `apt` (`MainMenu.big`, ...) and the language archives in
`lang` (`English.big`, `EnglishAudio.big`, `EnglishPatch201.big` and their
German, French and other counterparts), each matched by its retail name;
where the install's game is known, only the names that game ships count. An
archive of your own is writable wherever it sits, also in `apt` or `lang`; one
you name like a retail archive is taken for the game's. That holds in the folders `bigfs.baseGameFolder` and
`bigfs.underlyingGameFolder` name, in an install found on this machine and in
any folder holding the game's executable, whether you open that folder itself,
one above it, or not at all. Everything else in an install is yours as in any
mod folder: you can create an archive there, pack a folder into one, rename or
delete your own archives and change what is in them, and a converter writes
its output beside a file there. No new archive can take the name of one the
game ships. Turning `bigfs.protectGameArchives` off in your user settings
lifts the protection; a workspace's settings cannot. Commands that would write
into one of the game's own archives ask where to save instead.

### Saving into the game folder

On Windows a game installed under Program Files gives your user read-only
access, so bigFS cannot save a mod archive kept there (`__quickgame.big`
beside the game's own archives) and says so. You have three ways out:

- The **Allow Changes…** button on the refusal (also on a refused save of an
  entry, and **bigFS: Allow Changes to a Game Folder File…** from the palette)
  asks Windows, after you confirm and approve one administrator prompt, to let
  your Windows user change that one file and add files to its folder. bigFS
  saves through a new file beside the old one that replaces it, which needs
  both; it asks only for what is missing. Every other file already in the
  folder stays as it was: the game's own archives, programs and libraries
  stay read-only, and bigFS never offers them. New files you create there,
  such as a new archive or `asset.dat.org`, need no further prompt and are
  yours. Adding files also lets any program running as your user add new
  files to that folder, such as a DLL the game loads, which matters if you
  run the game as administrator. **bigFS: Remove Permissions bigFS Gave…**
  lists what bigFS gave and
  takes back what you pick, after one more prompt.
- Run VS Code as administrator.
- Keep the mod outside Program Files and start the game with `-mod`.

**Search in Archives** (a view under the archive tree) searches the text
inside every archive, or the names of every entry, with case, whole word,
regular expression and include and exclude filters, much like VS Code's own
search, which cannot see inside archives. **Go to File in Archives…**
(`Ctrl+Alt+P`) is Ctrl+P for archive files.

**Compare with Other Version…** on an `.ini` or `.inc` file (right-click in
either explorer, or the editor's tab) lists every other copy of the same game
path, such as `data\ini\commandset.ini`: each archive and folder of the
load order, a mod's and the other game's, each with its game and its place,
the copy that wins and the retail original marked. The pick opens VS Code's
diff editor with each side named after its archive and game, the other copy
on the left and your file on the right; a game archive's side stays
read-only. **Choose a File…** compares with any file on disk or in an archive.
On a `.w3d`, `.tga` or `.dds` file the pick opens **Compare Assets** instead:
the original and your copy side by side, each drawn with the textures and
skeleton of its own load order, the original without any mod. Locked, both
sides orbit, zoom, pan, play the same animation at the same time and switch
the same view toggles together; **🔒 Locked** in the bar lets them move apart,
and locking again puts your copy back on the original's view.

The tree's **…** menu holds the mod-wide tasks:

- **Compare with Base Game** fills the **Mod Changes** view with everything
  your mod changes against the retail game, as a commit: every file outside
  the game's own archives (your mod folder and its archives, and archives or
  loose files a mod put into the game folder) as **Changed**, **Added**,
  **Not loaded** (another copy of the path wins) or **Same as retail**, with
  the lines each text file adds and removes. A text file opens its diff
  against retail, a replaced texture or model both versions side by side, a
  changed INI file the definitions and values it changes, and **Open All
  Changes** every text change in one multi-file diff.
- **Package Mod…** reports what the mod overrides before packing it into one
  archive.
- **Launch Game with Mod** starts the game with `-mod` on your folder; a
  **Run mod** button stays in the status bar.
- **Check Translations** lists the string labels each language lacks and can
  fill them with stand-in text.
- **Sync with Assets…** compares an install's `asset.dat` catalogue with the
  files the game loads and writes the updated catalogue into your mod folder.
  **Keep the original as asset.dat.org** (ticked) copies the catalogue there
  first, once: a second sync never replaces it. **Restore Original
  asset.dat**, in the file's menu and the viewer, copies it back.
- **Validate INI Files**, **Find Unused Definitions**, **Check APT Movies**,
  **Open Balance Sheet** and **Armor Table**.

## INI language support

`.ini`, `.inc` and `.bhav` files get a language built from the games' own
field tables (from [mint](https://github.com/max-bronner/mint)), for ROTWK,
BFME II or BFME (`bigfs.ini.game`). A `.ini` switches to it when its content
looks like game INI. bigFS indexes every INI file of your mod and the game,
loose or in archives, so everything below works across both:

- highlighting, outline, folding, completion and formatting;
- hover with the engine's field types, the game text of a string label in
  your chosen language, the picture of a `MappedImage` and the buttons of a
  `CommandSet`;
- a colour swatch before every colour value (`R:40 G:60 B:200 A:255`) that
  opens VS Code's colour picker and writes the choice back in the line's own
  notation, and the colour in the hover;
- go to definition, find references, rename, call and type hierarchy, through
  `#include` and `#define`. Rename (F2) changes the files of the load order
  the file belongs to, leaves the game's read-only files as they are and says
  which kept the old name, and refuses a name only the game defines;
- problems for unknown fields, unclosed blocks, undefined references,
  missing game text, missing models, textures and sounds, and hotkey clashes,
  with quick fixes.

Model, animation, texture and sound names are links to the file. Lenses above
the definitions open the tools that go with them: **▶ Preview object**,
**Preview** for particle systems and FX lists, **▶ Play** for audio events,
**Effective definition** (an object as the game composes it from its
`ChildObject` or `ObjectReskin` parents), **Edit slots** for a `CommandSet`,
**Edit region in texture** for a `MappedImage`, and **Edit object** for an
object, which shows it as a node graph: the object in the middle-left, a node
per block wired to its slot, and a node for every definition a field names
(weapons, armor, command sets and buttons, upgrades, locomotors, FX and
creation lists, other objects…), wired from the field that names it, with
where each lives and red stubs for names nothing defines. Each node is a
small card: its title, wrapped rather than cut, its family's icon, where it
is written (`weapon.ini:5737`), one line summing it up (`100 dmg · SLASH ·
melee · reach 20 · 1.2 s` on a weapon, `2400 health · HeroArmor` on a body,
`Speed 50` on a locomotor, what a module does) and a row for each name it
writes, marked with the icon of what it names (a command set's rows show the
text of each button). Selecting a node opens the **inspector** docked on the
right: every field and block of the node, each field with what it takes,
values read and changed as on the Overview, `＋` to add a field or block, `×`
to remove one, and a block of the object moved earlier or later or removed;
an object's fields inherited from its parent are listed after its own, and a
`ChildObject` links to its effective definition. Drag its edge to widen it;
Esc or `×` closes it, a click on the node opens it again. Each action is one
undoable edit that leaves every other line, comment and indent as written;
nested blocks too deep to draw and `#include` lines open in the text. Pan,
zoom, box-select and move nodes; drag a wire's port onto another definition
of the same kind, or into empty space to pick a name, and the field's name is
rewritten in the text; select a wire and press Delete to remove the name.
`+` on a port loads that neighbour and brings it into view; add, remove and
reorder blocks from the inspector, and add fields from a searchable list that
says what each takes. Each node is one stop of Tab: Enter goes into it, the
arrows move between its ports and Esc leaves it; a double click zooms to
100% on it. Nodes are coloured by family (combat, abilities,
visuals, movement, upgrades, audio, text, spawns), each with its icon; sounds
are hidden until you ask for them. Each edit is confirmed with where it was
written and an **Undo**; Ctrl+Z undoes in the text (the file edited last),
and only the graph's own change: when that file changed since, or the change
spans several files, the status line says where to undo it instead.
**Pop out** moves the graph into its own window. Positions are kept per object in the
workspace, never in the INI. A definition in the game's archives is locked;
the 🔒 on its header, its right-click menu, the inspector, or touching one of
its fields or ports offers **Edit in mod…**, with two choices: **Edit this
block in a copy of its file** copies the whole file the game loads into your
mod and opens the block there to change, and **Make a copy of the whole file**
copies it without singling out the block. Wiring a port to a copy (**Copy one
and change it…**) writes the definition under a name you confirm
(`<Mod>_<Name>`) and points the port at it. The copy goes where
the game loads it: a file the game loads by name (`weapon.ini`,
`commandset.ini`) goes into the mod's copy of that file, created as the game's
whole file plus the new block when the mod has none, since a mod file at a game
path replaces the original; something a folder is read for in full
(`data\ini\object`) may also go into a file of its own. Every file is written
as one change, undone together, and never into a protected archive.

**Where the graph writes.** Your mod need not be a folder: the first change
that needs a place asks for one, as **Copy to Mod…** does, among your mod
folders and every mod archive of the load order, the game folder's own (such
as `__quickgame.big` in the ROTWK folder) among them, or **Choose Archive…**
and **New Archive…**. The choice is kept for the workspace; **View ›
Write to: <archive>…** changes it. A file goes into the archive at its game
path (`data\ini\weapon.ini`). An archive that would lose a path to the
game's own (archives load in name order, the first copy wins, `_`
sorting before letters; `!` does not work) is warned about with a name that would win; a refused save
offers **Allow Changes…**. Every new block is named first, a name already
defined being refused with where it is (`GondorSword already exists in
weapon.ini (game)`). Blocks written inside a block (a weapon's damage nuggets, a draw
module's model and animation states, the animations inside them) are
sections of the inspector that open and close, three levels deep, each with
its own fields; the names they write are rows of the card, a node of many
names giving each section one row its wires leave from. A model a field names is
wired to a read-only leaf saying where the game loads it from, with a
**Preview** that opens it in the W3D viewer. A module inside `AddModule` or
`ReplaceModule` is drawn as the module, the inspector naming the wrapper.
Which sections are open is kept with the layout. A graph opens on its
**Overview**: one card per concept (Combat, Defence, Movement, Abilities,
Upgrades, Look, Sounds, Text, Produces) and one for **Recruiting**, summing
the unit up in values and plain words (`On foot · Sword: 100 damage, melee,
reach 20`, `Health: 2400`, `Name: Gandalf`, `Trains: Gondor Soldiers…`,
`Cost 1500 · 40 s · 10 command points`). A `ChildObject` or `ObjectReskin`
is summed up as the game builds it, its parent filling what it does not
write, under a line `ChildObject of <parent> · overrides N fields` whose
**open parent** shows the parent's definition; a horde gets a **Members**
card (`10 × Rohirrim, 1 × Banner Carrier (banner)`) and its Combat and
Defence are a member's, tagged `per member`. Damage sums every damage
nugget (a bow's comes from its warhead), with the time between shots;
macros and `#MULTIPLY`-style calls read as their numbers. An upgrade line
says what it changes (`Forged Blades → Sword 40 → 80 damage`, `armor
Soldier Armor → Soldier Heavy Armor`), and a value's tooltip lists the
upgrades and levels that change it. Every line's label, or its first words,
opens Detail on the node it sums up. A value written as a macro reads
`200` with `GONDOR_SOLDIER_HEALTH` greyed after it, the name shortened before
the number ever is, and a line wraps only between whole parts (`reach 20`,
`every 1.8 s`); a click offers **Set here only** or
**Change GONDOR_SOLDIER_HEALTH for all N users**, a macro of the game's
files saying why it cannot be changed. A value inherited from a parent is
set in the object itself by default, **Change in parent X** being the
second choice. A value of the game's files offers **Edit in mod…**.
The graph reads again when a file it reads but does not draw changes, in an
editor or saved by another program: a macro's `#define`, a definition only
the Overview reads, a file defining a name drawn as missing; a macro is not
changed when its `#define` changed since the graph drew it. A value's editor
stays open through a drawing, with what you typed and the caret where it
was, and Esc closes it unwritten.
**Show in Detail** shows a card's nodes. In Detail each ability's chain (its
command button, the modules reacting to its special power, the power and
what they fire, left to right so its wires run forwards) and each weapon set
with its weapons sit in a labelled frame that drags as one and closes to a
bar; selecting nodes brings out their wires and fades the rest; **Reset
layout…** (in **View ▾**, with **Snap**, **Hide sounds** and **Minimap**)
puts every node back where it started once you confirm; and chips under the
toolbar show only the concepts you pick, laid out on their own so no node
covers another (your moves apply to the unfiltered view). Detail opens
focused: the object, its blocks and the definitions they name; press `+` on
a definition's port, or open a folded one, to show what it names. A breadcrumb under the toolbar says where you are
(`GondorGandalf › Combat › Weapons · normal › GandalfSword`); click a step to
focus it, and **Back** (Alt+←) returns to the focus before, and from the
first step of Detail to the Overview. **Search…** (Ctrl+F) finds a node by
its name, a field or a value: Enter or F3 centres and selects the next hit
(`2 of 7`), Shift for the one before, Esc closes it. The toolbar is one row
on both levels, the controls that act on the plane disabled on the
Overview; the wheel zooms about 18% a notch, and the minimap is off until
you turn it on, keeping fitting and centring clear of its corner.
Detail opens readable, at full size, when fitting the whole graph would be
too small to read. **Key** explains the colours, tags and
marks and lists the keys; Esc, **Close** or a click outside closes it, as
it does every popover of the page. **Add…** (Shift+A), which opens over the Overview
too, lists recipes, block types grouped by
concept and fields, each by what it does; it offers no second body to an
object that writes one, which the game would take in place of the first. An
empty card has **＋ Add…**, which opens it on that card's blocks alone and
the object's own fields of that concept (a `DisplayName` for Text), a field
opening Detail with the Add field list on the object. The **Add an ability** recipe asks
what the ability is called, then writes a special power, a command button
casting it with the image of the unit's other abilities and its text in the
mod's copy of the string table, a `SpecialPowerModule` naming it, optionally
a boost to nearby allies, and the button in a free palantir slot (1-6, with
`InPalantir = Yes`, and `Radial = Yes` on a building), copying the game's
command set into the mod first, as one undoable change. **Edit object** also
sits on `SpecialPower`, `CommandButton` and `Upgrade` headers: the graph opens
in Detail on that definition, with the definitions the game uses that name it
around it (the buttons casting a power, the objects whose modules react to it,
the command sets holding a button), the block that names it open and what that
block names loaded (a spell's creation list, its FX); past twelve the status
line says how many more name it.

The graph is a visual INI editor: what the text allows, the graph does.
It reads every name as your mod sees the game, even when you open it on an
object inside a game archive, so a definition your mod overrides is drawn from your mod's file,
and it opens on your mod's copy of the object's file when there is one. An
object, block or definition in the game's files shows a 🔒 and the banner
above the plane says where it is; **Edit in mod…** (the banner, the 🔒, the
inspector, the right-click menu, or touching a value) offers **Edit this block
in a copy of its file** or **Make a copy of the whole file**; both copy the game's
whole file, as the game loads it, to the same path in your mod, which then
replaces the game's (a mod file at a game path replaces the whole
original), and the graph goes on in your copy with the same layout. **Make
a copy and change it** writes a definition under a new name and points the port at
it, owning the file of a port in the game's files in the same change.
**Add…** also offers a new definition of every kind the game names,
grouped by family with a line on what each is for; it is written from a
template of sensible fields into the file the game loads its kind from (a
new file only under a folder the game reads in full, such as
data\ini\object; else your mod's copy of the one file, such as
weapon.ini) and stays on the plane until **Remove from graph**. Drag a
port onto a node to rewire it: the nodes it can name light up, and over any
other the cursor says why; drop it on empty space for **Use an existing
one…** (with a preview of the marked definition), **Copy one and change
it…** or **Create a new one**. Drag a block onto another object for **Move
here** or **Copy here**. Right-click a node, one of its sections or the
empty plane for the graph's menu: Edit, Open in text (or beside the graph),
Copy, Paste, Duplicate, Rename…, Delete, Edit in mod…, Make a copy and
change it, Replace with another…, Add a child block…, Fold, Show values and
Remove from graph; entries that cannot act say why, and Shift+F10 opens it
on the selected node. Ctrl+C puts a node's INI block on the clipboard, so
it pastes into any text editor; Ctrl+V pastes INI text: a block into an
object with a fresh tag, a state or nugget into its block, a whole
definition into your mod (a new name asked when the name is taken). Ctrl+D
duplicates; F2 renames a definition and every name of it in your mod's
files, listing those in the game's files first; Delete on a definition
lists what names it. On a ChildObject, a block of its parent offers
**Replace in** and **Remove from** the ChildObject (ReplaceModule,
RemoveModule). Selecting a node selects its header in an editor of its
file already open. The inspector edits each field with the control its
type needs: a colour picker (with opacity where the line writes A:), a
slider and a number for angles, 0 to 1 scalars and percentages (a number
past the slider is still written), a number with its unit (ms, s, °,
units) for times and distances, three numbers for a position, a searchable
checklist for flags, a dropdown for an enumeration and a box for Yes and
No; a value that does not fit shows why and is not written. ≡ on a node
lists its simple values, which toggles, enumerations and numbers change in
place; Shift+E extends every node and Shift+C makes them compact again. The
**Add an upgrade** recipe writes an upgrade for the object or the player, a
button buying it in a free palantir slot (copying the game's command set
into your mod first when needed), a module reacting to it (TriggeredBy),
an optional upgrade needed first and its text. Every action is one change;
the graph's Undo takes back one that wrote several files too.

The editor's **bigFS**
context menu adds **New Unit, Hero or Building…**, **Duplicate
Definition…**, **New Particle System from Template…** and **Bulk Edit INI
Values…**, which applies one formula to a field across many blocks and shows
every change as a diff to review first.

## Object preview

**▶ Preview object** shows an object as the game draws it, not just its
model. bigFS reads the object's draw modules, states, upgrades and scripts
and composes what belongs with it:

- **Appearance** sets what a map, a level or an upgrade changes: weather,
  level, faction, upgrades, random skin, damage, construction and build
  variation. Model, textures, hidden parts, house colour and effects follow
  the game's rules for choosing a model state.
- **State and animation** lists the object's states by purpose; picking one
  plays it with its effects, which fire on the frames the INI gives them.
- **Composition** draws what comes with the object: other draw modules,
  crews and riders on their bones, a horde's members in their ranks, and
  what upgrades and creation lists add. Each part has its own checkbox and
  follows the state you pick.
- **Abilities and effects** lists what the object can play (abilities,
  weapons, level-ups, what it plays when damaged or dying), and **▶** plays
  one on the model with the unit's own animation.
- **Voices** lists every sound field with its own play button.

The preview stays muted: sounds play only from their own buttons. It keeps
your choices while you edit the INI and redraws as you type.

**Open on Map** (in the object and FX previews) opens a map's 3D view with
the object placed, or the effect fired, near its centre: Fords of Isen II
from the game by default, or the map `bigfs.playground.map` names.

### Map editor layout

The map editor's top bar holds the **2D | 3D** switch, a **Layers** menu of
what the view draws, in groups: *Objects · Object markers* (the poles of
objects drawn without a model, 3D only), *Waypoints · Waypoint links · Start
positions*, *Trigger areas · Playable area* and, in 3D, *Playground*, then
**Area names: Selected | Hovered | All**. The active tool keeps its own layers
shown, marked *(shown by tool)*, and says so once when one was off. Then, on the right, buttons that show and hide the **Map info**
panel, the **Objects** panel (its **Map** and **Playground** tabs, which
follow the tool: Play shows the playground, every other tool the map), the 3D view's **Overlays** (time of day, the
**View** menu of the T, V, N, C, M, P, H and G switches, and help; Pause stays)
and the **Immersive** view, plus **Pop out**. Nothing in the bar moves when a
panel comes or goes.

**Z** (or the Immersive button) hides the bar, both panels and the overlays,
leaving the map, Pause and an *Exit immersive · Z* chip. **Escape** closes
the help, then stops placing or a drag, then clears the selection, then goes
back to the Select tool, then leaves the immersive view. The Command Palette has **bigFS Map: Toggle Map Info Panel**,
**Toggle Objects Panel**, **Toggle 3D Overlays** and **Toggle Immersive
View**, unbound, for your own keybindings; VS Code's Zen mode (Ctrl+K Z)
hides VS Code's own bars too.

Each map remembers its panels for 2D and 3D, docked and popped out apart, and
new maps open the way you last left them. On a page narrower than 1100 pixels
one side panel shows at a time; under 700 they open as drawers over the view,
closed by Escape or a click outside. Drag a panel's inner edge to resize it.

### Map tools

A strip of tools stands at the left edge of the map, in 2D and 3D: **Select**
(1), **Waypoints** (2), **Areas** (3), **Water** (4), **Roads** (5),
**Terrain** (6), **Map brush** (7), and in 3D **Play** (8); **Create** (0) is first
behind a separator. A digit picks a tool whenever no text field has the
focus, and the tool is remembered with the panels. The tool decides what a
click reaches: under Play the playground's objects, under Select the map's
own. Select is the tool a map opens with; Open on Map opens with Play.

Under **Select** in 2D, click an object or a trigger area's edge to select
it, Shift+click adds, Ctrl+click toggles, and a drag on empty ground draws a
box that selects the objects and the whole areas in it; the Map tab's outliner
takes Shift and Ctrl clicks too. Drag a selected object to move the whole
selection, **[** and **]** turn it 15°, **Delete** removes it, each as one
undo step named for the action (*Move 3 objects*). **Ctrl+A**
selects every object and area shown, **Ctrl+Shift+A** none; under Play they
act on the playground. The selection is one for both views and the list, and
stays when you switch views. The **?** help in 3D lists the tools. Play's
**Player** picker sits in the top bar while Play is the tool.

Under **Select** in 3D a click picks the model under the cursor by its box,
a marker by its pole, or a trigger area by its edge (within 6 pixels, never
its inside, so an area over the whole map does not take every click); Shift adds, Ctrl toggles, Alt+click steps through
what is stacked there, a drag on empty ground draws a box, and the right
button pans. The selection wears a ring on the ground and brackets at its
model's corners in your theme's focus colour. Drag a selected object to move
the selection over the ground, or the **rotation ring** around it to turn it
about its centre (both views; the 2D ring lies flat). The top bar's **Snap**
rounds moves to the grid (1, 5, 10, 20 or 50) and turns to 15°, Ctrl flips
it while you drag; **Follow ground** (3D) keeps an object's height over the
ground. **Axis** keeps every move to one axis: **X** or **Y** only, or
**Height**, where dragging up and down the page raises and lowers the
selection's z offset. While dragging, **X**, **Y** and **Z** switch the axis
for that drag (the same key again frees it) and **Shift** keeps a free move
to whichever of x and y it has gone further along; the top bar names the axis
and the Axis control shows it highlighted, and a dashed line labelled *X*,
*Y* or *Height* runs through the pressed object (in 2D for X and Y). The
selection also carries **move arrows**, the same size on screen at any
zoom: red *X*, green *Y* and, in 3D, blue *Z*. Hover one and it lights;
drag it and the selection moves along that axis only (Z raises its z
offset), snapped to the grid with Snap, put back by Escape, and sent as one
undo step however many objects are selected. A map stores an object's x, y,
z offset and one turn about the vertical, so the ring is the only rotation:
there is no tilt to keep. An arrow pointing straight at the camera, as Z
does on the 2D map, is left out. The
inspector takes typed **X**, **Y**, **Angle** and **Z offset** for one object
or several, where a typed X or Y lines them all up on it. Keys: `[` `]` turn the group 15° about its centre (Shift: 1°; AltGr+8
and AltGr+9 on a German keyboard), Ctrl+arrows nudge by 1 (Shift:
10), PageUp/PageDown raise or lower by 1 (Shift: 10), **Insert** duplicates
10, 10 away and selects the copies, `.` frames the selection. Road points
stay where they are: their ends join by position, and the Roads tool moves
them. **Place object** (or Enter
in the template box) arms a ghost in 3D: Q and E turn it, click places,
Shift keeps placing, Enter places at the camera's focus.

In 3D the map's own things are drawn over the ground: each waypoint a
diamond on a thin pole, named when hovered, selected or with the camera
close; waypoint links draped over the ground with arrowheads every 80 units
and at the target (two ways, two heads); start positions a disc in the
player's house colour with a white rim and *P1*…; trigger areas by their
edges, filled only while hovered or selected; a selected area has a white
edge over a dark halo and a diagonally hatched fill, stronger just inside
its edge, so it reads on snow, grass and water and while the view is all
inside it; the playable area's outline.
Lines a hill hides still show faintly through it.

The **Waypoints** tool (2), in both views: click the ground to place a
waypoint (*Add waypoint*), Shift+click to place one linked from the waypoint
selected last, so clicks lay a chain; drag from one waypoint onto another to
link them (*Link A → B*), or onto one already linked to remove the link;
Delete removes the selected waypoints with their links, and nothing else
that is selected. Its options: **Name**
(what new names start with), **Link to previous** (every click chains) and
**Start position** (*Player 1*…*Player 8*: the next waypoint is named
`Player_<n>_Start`; a name another waypoint has is refused).

The **Areas** tool (3), in both views: click to add points, click the first
point or press Enter to finish, Backspace removes the last, Escape gives up.
Click an area's edge to select it: its points get square handles to drag,
each edge's middle a hollow one to click (or drag) for a new point, and the
centre a **Move area** handle that moves it whole; Delete removes the point
clicked last, refused below three, and the next point is then the one Delete
removes. With no point clicked Delete removes nothing and says *Click a point
first*: the area itself goes with the inspector's **Delete**, or Shift+Delete
while it is all that is selected. Its options: **Name** and **Snap** (to 10,
Ctrl flips it). A refused edit (a point off the map, too few points, a taken
name) puts the area back with a short red flash and says why.

The **Terrain** tool (6), in both views, sculpts the ground and paints its
passability with a brush drawn on the ground as a ring, a fainter inner ring
where its soft edge starts. Pick what a stroke does in the top bar:
**Raise** and **Lower** (holding still keeps going), **Flatten** (to the height
where the stroke starts, or the one **I** picks under the pointer; **Clamp to
buildable** keeps the ground under the brush within the height a building
allows), **Smooth**, **Noise** (its **Scale** in cells and a **Seed**: the same
seed lays the same hills), **Ramp** (drag from the foot to the top; the line
turns red, and a note says so, when it climbs more than the cliff slope a
cell) and **Passability**, which paints **Impassable**, **Passable**
(clears impassable and sets extra passable, which the game reads as
overriding a cliff), **Impassable to players**, **Narrow passage**, **Not
taintable** or **Flammability** (Grass, Highly flammable, Undefined), each
only on map versions that store it. Shift held inverts a stroke (raise
lowers, paint clears). **Size** runs 1 to 64 cells (8), **Strength** 1 to 100%
(30) and **Soft edge** 0 to 100% (50). Keys: `[` `]` size, Shift+`[` `]`
strength, Alt+wheel size, **I** picks, Escape gives the stroke up. Each stroke
is one undo step (*Raise terrain*, *Paint impassable*, *Clear narrow
passage*), objects on the ground move with it, and a height stroke updates
the impassable plane where the cliff rule's answer changes, keeping
cells painted by hand. The rule is the game's, a cell whose corners differ by
more than 9.8. The **Cliffs ▾** menu in the top bar, shown while you sculpt
or paint a texture, holds **Place cliffs automatically** (on by default: a sculpt
or ramp stroke makes the cells it steepens past the slope impassable and lays
their cliff faces, and levels them back; off, it lays no cliffs at all, and
the impassable cells and cliff faces already there stay as they are until
you paint them passable or take the faces away), **Cliff slope**, the number
that rule uses (shown but disabled while the box is off), and **Cliff
texture**. The box and the slope apply to your strokes until the map editor
is closed. A stroke that raises the ground above a lake's surface
inside it says so. Heights stay within what the map stores (0 to 65535). Maps
whose `BlendTileData` is older than version 9, which the game works its
cliffs out for again, refuse with *Map version too old to edit terrain*.

**Texture**, the Terrain tool's last choice, paints the ground's texture. The
button beside it opens the map's texture classes with a
thumbnail of each (once the 3D view has loaded them; a flat colour before),
and **Add texture…** at its top searches the `Terrain` blocks of terrain.ini
and adds the one you pick as a class of the map, sized from its texture (64
pixels a tile), as its own undo step (*Add texture GrassRhun01*).
**Import textures…** below it (also in the palette's **Add texture…**) brings
in images as new terrain types: pick PNG, TGA, DDS, JPEG or BMP files, or drop
them on the menu. A dialog lists each with its thumbnail, the terrain type's
name (from the file name, editable, refused while terrain.ini or
`art\terrain\` holds it), its `Type`, the size it becomes (whole 64-pixel
tiles, 64 to 1024 pixels, with the tiles it costs) and how it gets there:
**Scale** resamples it, stretching a non-square image; **Pad or cut** keeps
its pixels, repeating a smaller image and cutting the middle out of a larger
one. The changes are listed under it, alpha dropped among them, since the game
draws terrain opaque. An image's `_nrm` sibling (same name with `_nrm`) is
its normal map. **Import** writes each into the place picked under **Write
into** (a mod folder or archive of the map's load order, never the game's own
archives) as a 24-bit TGA under `art\terrain\` named after the type, and a
`Terrain` block into terrain.ini where the game's legend loads it: for a file
it loads by name a mod without its own copy gets the whole winning file with
the new blocks after it (a mod file there replaces the original); for a folder
it reads in full, a file of its own. The new classes then join the map
as one undo step (*Import 2 textures*), refused past the tile budget like
**Add texture…**; Undo takes them off the map, the written files stay.
**Edit texture…**, the ✎ beside each of the map's textures in the menu (and in
the palette's **Add texture…**), opens that texture, the file the map's load
order gives, in the terrain texture editor with the map's other textures as
references to match and blend against; a texture the game ships is saved
into a mod you pick, and after each save the 3D view draws the new file.
**New terrain texture…** below **Import textures…** starts a terrain type in
the editor: pick a texture of the map, copied under a new name, or an image
file (TGA, DDS, PNG), then the new type's name (refused while terrain.ini or
`art\terrain\` holds it). It opens fitted to a terrain texture (square, whole
64-pixel tiles, opaque), the map's textures as references. Nothing is written
until its first save, which goes through Import textures…: the TGA under
`art\terrain\`, the `Terrain` block in terrain.ini, the class added to the
map within the tile budget and picked for painting. The editor then edits
the mod's file. The top bar
counts the tiles the classes cut against the game's budget, **Texture tiles
1,216 / 3,095**, and a texture that would pass 3,095 tiles or 199 classes is
refused with the reason. A stroke lays the texture as the game's editor does,
aligned to the map's grid, as one undo step (*Paint GrassRhun01*). **Edge**
says how it meets the ground around it: **Soft**, the default, writes the
blends WorldBuilder writes, so the painted texture fades into its neighbours
in the game as in the 3D view; **Hard** clears the blends of the painted
cells and the cells around them, so no fade shows; **Noise** breaks up the
brush's soft rim with seeded noise (Soft sets the rim's width, Scale and Seed
the noise) and then blends as Soft does. **Merge**, for a Soft or Noise
edge, says which way it fades: **Outwards**, the default, lays the painted
texture over the ground around it; **Inwards** lays the ground over it;
**Mixed** sinks a seeded share of the rim's cells under the ground, a new
share each stroke, so the rim breaks up. Where the cells round a stroke
would each fade the other's texture in, which shows a cut, the stroke closes
those corners as it paints. **Auto-paint ▾** holds rules such as
*Slope above 30° → RockB*, *Height below 40 → SandC*, *Height above 300 →
SnowD*, tried top to bottom, the first a cell passes giving its texture:
**Brush paints by the rules** makes the brush paint by them, and **Apply to
map** paints the whole map by them as one undo step (*Auto-paint map*).
Blends a save no longer needs are left out of the file. **I** picks the
texture under the pointer. Classes no
cell uses any more are kept when the map is saved, as the shipped maps keep
them. The painted texture shows in the 3D view; the 2D map draws heights
only. When the tool's options do not fit the top bar, they wrap onto a
second row.

A map has one cliff texture, which every cliff face draws whatever texture
its cell is painted with. A texture stroke leaves the cells that show a
face alone, so painting never covers a cliff, and lays no faces of its own:
**Cliff face** below or sculpting lays them. **Cliff texture**, in the
**Cliffs ▾** menu and in Texture's options alike, shows it with its
thumbnail and opens a list like Texture's own: **None**, the map's classes
with their thumbnails, and a search of terrain.ini for any other terrain
type, which it adds to
the map within the texture budget (or says why it cannot, as **Add
texture…** does), or **None**, which takes every cliff
record away as a map WorldBuilder saved with no cliff texture has none, as
one undo step (*Set cliff texture*). After None, strokes lay no cliff records
until a texture is picked again. **Paint** says what a stroke paints:
**Texture**, **Cliff face**, which lays cliff faces on the steep cells under
the brush that have none, or **No cliff face**, which takes them away so those
cells draw their own texture stretched, as many steep slopes in the shipped
maps do; Shift turns the two round. A cell without a face stays so until
**Cliff face** lays it again or a height stroke moves its corners.

**Soften edges**, the last entry of the Terrain list, takes the hard texture
edges out of the ground under the brush without changing which texture any
cell has, keeping the cliff faces, the heights and the passability; one undo
step per stroke (*Soften texture edges*). An edge is hard where the game draws
a cut: two textures meeting with no fade, two cells each fading the other's
texture in so the textures trade places at the edge, or a corner where the
side that fades switches along a border. At each point where textures meet,
every cell there takes the blends that show one texture, keeping a blend
that already does; a cell holds two blend layers, and an edge no choice fits
stays hard and the stroke says how many. **Merge** in its options picks the
texture: **Auto** keeps the way the edges next along the border fade, then
the way the map already blends the pair, else the texture with fewer cells
lies over, as a painted patch lies over the ground around it; **Outwards**
fades the inner texture out over its surroundings, so a patch seems to grow;
**Inwards** fades the surroundings in over it, so it seems to shrink; **Hard**
takes the blends under the brush away (*Make texture edges hard*), for crisp
roads or before softening again. The inner texture is the one the stroke
starts on; where it does not meet, and for Soften all, the texture of the
smaller connected patch. **Soften all hard edges** in its options, and on
the debug view's *Hard texture edges*, does the whole map by the same merge
as one undo step and says how many edges it softened; a map whose version
indexes no more blend records refuses it and keeps its blends.

**K**, or **Overlay** in the Terrain tool's options, lays an overlay over both
views: cliff cells (the impassable plane, extra passable left out) hatched
red, and in orange the ground where a 40 by 40 building could not stand by
the game's rule: sampled every 10 units, no cliff (with the ring the game
grows round it), no water, within the height range `AllowedHeightVariationForBuilding`
allows and `MinDistFromEdgeOfMapForBuild` from the playable edge, both read
from the map's mod. Under Terrain the border outside the playable area is
tinted, and while Passability paints, the plane painted shows in its own
colour.

The **Map brush** tool (7), in both views, paints a map brush's trees, shrubs
and props with a brush: a stroke lays the brush's templates at its density
under the ring, spaced from each other and from what stands there, and
Shift erases them (with **Erase all**, every object under the brush). While
you drag, a marker for each object to be laid (red for each to be erased)
shows the stroke and the hint counts it against the map: *+143 → 2,310*. On
release the stroke is one undo step (*Scatter 143 objects*). A stroke stops
at a hard limit of `bigfs.map.objectLimits` (all objects, trees, shrubs,
props, and their distinct models) and says which; one stroke lays up to
2,000 objects. Objects keep off steep ground, water, roads and other
objects' footprints, as the map brush sets. `[` `]` and Alt+wheel size the
brush; Escape gives the stroke up.

The **Generation catalogue** section of the Map tab shows what the map
generator lays and why: every terrain type and placeable template of the
map's load order, mods included, classified by what it is (grass, dirt,
cliff, snow, forest floor, river bed; a conifer or broadleaf tree, harvestable
or not, a shrub, reed, rock, ruin, lair, capturable, critter or sound), the
biomes and situations it suits (by water, under trees, at a cliff's foot, on a
path) and how sure that is. Each entry says what its classification rests
on: its INI (`Class` of a `Terrain` block; draw module, `KindOf`,
`EditorSorting`, `IsHarvestable` and behaviours of a template), how the
shipped maps use it, its texture's colour, its name, or a small built-in
correction. Browse by kind, type and biome with a swatch or model thumbnail;
an entry too unsure stays out of generation. **My list** adds entries for
generation only, picked through the texture or object picker with your type,
biomes, situations and weight, and excludes others; it is kept in your VS Code
user storage, with Import… and Export… as JSON.

The **Water** tool (4), in both views, draws and reshapes the map's standing
water, rivers and shore wave lines; **4** again, or **Water** in the top bar,
switches between **Lake**, **River** and **Shore waves**. *Lake*: click the
outline's points, then the first point or Enter; the water stands at the
**Height** in the top bar, or with it empty at the ground's height under the
first point, and **I** (or **Pick**) takes the next click's ground height.
*River*: click along its centre line from source to mouth, Enter finishes;
each point becomes a cross-section square to the line, **Width** wide.
*Shore waves*: click along the beach, Enter finishes; the top bar sets the
new line's texture, size, speed, fade, distance from shore and **PCA wave**
(`enablePcaWave`). A new body takes the rest of its look from the map's first
of its kind, or from the shipped maps' most common values. Click a body's
edge to select it: drag a point (a river's cross-section middle) to move it,
a river's bank dot to widen or turn its cross-section, an edge's middle to
add a point and the middle handle to move the whole; the water follows the
drag in 3D. Delete removes the point clicked last, Shift+Delete the body. The
inspector edits every field the map stores: name, height, shader model and
textures, colour, alpha, scroll speed, additive blend, and each wave
setting. Each change is one undo step (*Add lake Lake 5*, *Set water height
of Lake 5 to 34*, *Move point of River 1*). A lake needs 3 points and a river
or wave line 2; a lake whose outline crosses itself is kept with a warning.
The 2D map draws the water too, and the map check and the Terrain tool's
lake warning follow the edits. An unedited map still saves byte for byte.

The **Select** tool selects water too, in both views. Hovering a lake's,
river's or wave line's edge outlines it; a click on the edge (even where a
tree's box covers it), or inside a lake where no object is, selects it
(Shift adds, Ctrl toggles), and a box takes the bodies whose whole outline it
holds. The selection is the outliner's and the inspector's. The selected
water is outlined in white over a dark halo, never filled, so the water shows
through. Drag a selected body to move it whole: it keeps its height, or with
**Follow ground** on it rises or falls with the ground under its shore (Shift
flips that while dragging, Ctrl flips snapping). The one body selected shows
the Water tool's handles: drag a point or a river's bank to reshape it,
click or drag an edge's middle to add a point. **Insert** adds a point after
the one clicked last, **Delete** removes that point (with no point clicked,
Delete removes the selected water), and **Ctrl+arrows** nudge the selection
by 1 (10 with Shift). Each is one undo step (*Move lake Lake 1*, *Move 2
water things*), and a refused edit, such as one off the map, puts the water
back. **Layers > Water borders** outlines every body in 3D all the time.

The **Roads** tool (5), in both views, lays roads as the game stores them:
each segment is a pair of road points, and segments join where their ends
sit at exactly the same spot. Pick the **Road** type in the top bar (the
`Road` declarations of the map's load order, searchable), then click to
start a road and click again for each point: every click lays one segment
(*Add road segment*). A click within a few pixels of a road's end snaps to
it exactly and joins it; reaching an end finishes the road, as do Enter, a
double click and Esc. **Join** sets how the road turns where segments meet
(**Broad curve**, **Tight curve** or **Angled**), **End cap** fades a new
road's free ends out. Drag an end to move it with every end that meets
there (*Move road joint*); click a road to select its segment, Shift adds;
Delete removes the selected segments, Shift+Delete their whole roads. The
inspector changes a segment's type, its join and the end cap at either end,
and deletes the segment or the road. Each action is one undo step, and the
3D road and the 2D map's road bands follow as you go. A segment past the
mod's `MaxRoadSegments` (gamedata.ini, 4,000 in both games) or a road type
past `MaxRoadTypes` (65) is refused, since the game drops them; the map
check reports both. Roads do not change where the game lets you build.

A **map brush** names its objects, each with a **weight** (1 to 100), a turn
(**Random**, **Snap** to a step, or **Fixed**) and a **scale** range written
as `objectPrototypeScale` (none at 1), and the brush's options: **Size** (5
to 200 units, 60), **Density** per 100 by 100 units (6), **Spacing** (12;
wider for a model loaded in 3D), **Slope max** (30°), a height range, avoid
water, roads and footprints, **Clustering** (0 to 100) and **Edge falloff**
(0 to 100). The **Map brushes** section of the Map tab lists them: **New**
(filled with the selected objects' templates), **Capture area**,
**Duplicate**, **Edit**, **Delete** (press twice), **Import…** and
**Export…** as JSON. Picking a map brush arms the Map brush tool. Map brushes
are kept in your VS Code user storage, shared by every map and window; those
kept as scatter palettes before 0.4.0 load as they were.

The form adds objects through **Add object…**: a search field over a list
that scrolls, the templates grouped by their `EditorSorting` (Shrubbery,
Misc natural, Structure and so on, folded until opened or searched).
Hovering a template shows a thumbnail of its model beside the list, and
hovering a texture in the texture picker shows a large swatch of it. A new
object starts with settings that suit its sorting: shrubbery and natural
things turn at random and scale 0.85 to 1.15, structures snap to quarter
turns at their own size, anything else turns at random at its own size.

**Capture area** makes a map brush from a piece of the map: the selected
trigger area, else the box round the selected objects, else a rectangle you
drag with the Map brush tool (Escape gives it up). Every template standing
there becomes an object weighed by its count against the most common, turned
as its instances are (all alike is Fixed, all on quarter turns Snap, else
Random) and scaled within the range they take; every texture covering at
least 3% of the area becomes a texture weighed by its share; the density and
spacing are read from the instances. The form opens on the new brush to
check and save.

A map brush can paint the ground too, so one stroke lays a forest: forest
floor and trees together. Its **Texture** section lists terrain types, added
through Texture's picker (a texture of the map, or any `Terrain` of
terrain.ini), each with its **Cover %**, the share of the brushed cells it
paints, or with a rule (**Slope above**, **Height below**, **Height above**)
that comes first; the **Edge** (Hard, Soft or Noise), its **Merge** (Mixed,
the default, Outwards or Inwards, as in Texture's options) and the **Texture size**
against the scatter size (120% paints a rim a fifth wider than the trees
reach). A texture at 50% paints about half the cells in irregular patches and
leaves the rest as they were; textures over 100% together share every cell.
The first texture added covers 100%, each after 50%. The patches stay the
same stroke after stroke, so brushing a place twice does not cover more of
it. With a Soft or Noise edge and Merge Mixed each stroke breaks its edge up afresh: some
edge cells sink under the old ground, which fades in over them, and the rest
lie over it and fade out into it, so no two strokes meet the ground alike;
where two of the brush's textures meet, which fades over the other changes
from patch to patch. A stroke paints the texture first and lays the objects
only on the ground it reached, painted or left by its cover, so a rule that
keeps rock off the flat keeps trees off the rock; on release texture and
objects are one undo step (*Paint Forest*). A texture the map lacks is added
by the first stroke, in that same undo step, within the tile budget. Picking
a map brush or a texture, or resting the pointer on a map brush in Texture's
picker, loads the size and the image of its textures first, before the rest
of the 3D view's: the first stroke draws the real texture, a stroke made
before the sizes are read waits and is painted once they arrive, and an
image still on its way replaces the flat colour on the painted cells the
moment it comes, during the stroke.
Shift erases objects only and leaves the ground: Undo takes a stroke's
texture back. A map brush with a texture and no objects is a texture brush.

**Bands** lay a map brush's textures and objects by distance from its middle
instead of over the whole brush: a gravel road with grass verges, a river bed
with reeds along its banks. Tick the section's box and split the bar into up
to six rings, dragging their borders or typing each band's outer edge as a
percent of the radius; each band shows its width in cells and world units at
the brush's size, and its **Objects %** scales how densely its objects are
laid. Each texture and object row picks its **Band** (*All* lays it in every
band); within a band the cover works as above. **Path** (the default)
measures from the line the stroke draws, so the middle band runs along it and
the outer bands along both sides; **Radial** measures from each dab's middle.
**Ragged edges %** lets the band borders wander. The cursor shows the band
rings. Map brushes export as version 3; a bigFS before 0.4.1 imports a
banded brush without its bands, laying everything everywhere.

The Terrain tool's **Texture** picker lists, under **Map brushes**, every
map brush that paints a texture, with a swatch of its textures. Picking one
paints its texture mix (its cover, rules and bands) with Texture's own size
and edge, its bands measured at that size; its objects are not laid, and
Auto-paint and the single texture are set aside until a texture is picked
again. A texture the map lacks is added by the first stroke, as the Map
brush tool adds it. While Texture paints, clicking a map brush in a palette
picks it there instead of arming the Map brush tool.

The **Palette** section of the Map tab holds what you reach for again and
again: object templates, textures and map brushes, in palettes you name
(*Trees*) and nest as folders. **New palette** makes one at the top, or
inside the picked palette; drag templates in from **Add object…**, textures
from the texture picker and brushes from the Map brushes list, or **Add
selected** adds the selected objects' templates. A click on an entry arms
it: Place object for a template, the Terrain tool's Texture paint for a
texture (added to the map first when it lacks it, a stroke meanwhile
waiting for it), the Map brush tool for a
brush. Drag any item to another place or palette; **Rename** (or a double
click) names a palette, **Delete** removes an item or, pressed twice, a
palette and all it holds; **Import…** and **Export…** read and write JSON.
Palettes are kept in your VS Code user storage, shared by every map and
window. The palette's own **Add object…** and **Add texture…** add any
template or terrain type of the load order to the picked palette (the first
one when none is picked), with the same search and preview as the brush
form. Entries, the object and texture pickers and the brush form show small
thumbnails of each object's model and each texture, drawn as they scroll
into view.

Drag an object or texture from the Palette onto a map brush to add it to that
brush (a dragged palette adds everything it holds), or onto the empty space
under the Map brushes list to make a new brush of it; the targets are
outlined while you drag. **Add selection** under Map brushes adds the
selected objects' templates to the picked brush, each weighed by how often
it is selected; sounds and system objects are left out.

The **Map** tab lists everything on the map in an **outliner**: *Objects*,
*Waypoints* (start positions marked ⦿), *Trigger areas*, *Water · Rivers ·
Waves* and *Roads* (segments), each group with its count. The filter matches
name, template or team, and **Kinds ▾** hides whole groups. It shares the
selection with both views: Up and Down select the next row, Shift+Up/Down
extend, Ctrl+Up/Down move without selecting and Ctrl+Space toggles; Enter
flies the 3D camera to the thing (the 2D map shows the whole map already),
F2 renames it, Delete removes it and Insert duplicates objects. A water or
road row opens its inspector.

A trigger area's inspector has its name, its points as a table under
*Points (n)* (type a coordinate, × removes a point, **Add point**), **Go to**
and **Delete**, each one undo step (*Move point of Ford*). **New area** and
**Place waypoint** pick the Areas and Waypoints tools. Object, waypoint, area and team inspectors (teams in
the Map info panel) list **Referenced by scripts (n)**: every condition and
action of every player's scripts that names it, as *script · call*; a click
opens the script viewer beside the map at that script, as the map is now,
saved or not. A team is told apart by its owner as the game does: a script
naming it `Owner/team` counts, and a bare name is the team of the player
whose scripts hold it, so two players' teams of one name keep their own
references. A waypoint also lists the teams whose home or reinforcement
origin it is. Renaming a waypoint, area or team that scripts or teams name
asks first, after Enter: **Rename in 4 scripts too** renames them in the
same undo step (*Rename area to Gate in 4 scripts*), keeping an `Owner/`
written before a team, **Only here** leaves them alone, Escape keeps the old
name. A name another area, waypoint or team of the same owner already has
is refused, and a player's default team (`team<Player>`) keeps its name,
since the game finds it by that name. Map info has read-only **Environment**
and **Lighting** sections: the macro and cloud textures, the water's alpha
limits, all nine lights of each time of day side by side, and the map's
shadow colour and no-cloud factor (what the ground's sun is scaled by with
the clouds off, as the 3D view does under **C**). **Edit lights**
picks one of the nine (terrain, object and infantry sun and accents) and
edits its ambient, colour and direction for each time of day, one undo step a
number. Map info's **Teams** section adds a team for a player under a name
(the next free `team<Player>_<n>` offered; a name any team has is refused)
and each team has **Delete team**: the objects it starts with go to its
player's default team (the neutral player's when it has none), and a notice
says when scripts named it. A player's default team cannot be deleted.

The **Map** tab's inspector edits every selected object at once: Template
(a search that keeps position, angle, owner and properties), Owner then Team
(**New team…** adds `team<Player>_<n>`), Angle, Z offset, Health % and the
properties they all hold, showing *Mixed* where they differ; the add
property box suggests the properties the game reads, those no shipped map
sets too (`objectVisualRange`, `objectShroudClearingDistance`,
`objectStoppingDistance`, `objectGrantUpgrade`, the placed light's
`lightHeightAboveTerrain` and colours and radii), and picks each one's type
as the game reads it; **Go to**,
**Duplicate** and **Delete** act on the selection. On the Playground,
selected objects on a writable map get **Add to map**: *Add 3 objects as
[Owner] [team]*, the owner preset to the player whose colour they wear, adds
them to the map as one undo step and moves them off the playground.

**Copy, cut and paste** (Ctrl+C, Ctrl+X, Ctrl+V under Select, or the
**Edit** menu in Select's options) carry objects, waypoints with the links
between them and trigger areas, with their owner, team, angle, height and
properties, to the same map or another: the paste follows the pointer as a
ghost (Q and E turn it, Snap puts it on the grid) until a click places it as
one undo step, and a waypoint or area name the map has already gets a
number after it. The Edit menu also has **Select similar** (every object of
the selected ones' templates), **Select in area** (the objects inside the
selected trigger areas) and **Replace template…**, also by the outliner's
filter, which swaps one template for another on the selected objects or
every object of it. **Hide and lock** in the top bar hides or locks
objects, waypoints, trigger areas, water and roads, or the selected things
one by one, for as long as the map is open; a locked thing is drawn but
cannot be picked, and nothing of it is saved. **G** lays a grid at the snap
size over both views, **M** measures a drag's distance, height difference
and slope, and the 3D view has a minimap that moves the camera where you
click (the 3D view's shadows and macro texture are now Shift+G and
Shift+M).

A map from a game install opens read-only: the top bar says so and offers
**Copy to workspace…** (also **bigFS Map: Copy to Workspace…** in the Command
Palette), which copies the map into a workspace folder of yours at its game
path (`maps/<map>/<map>.map`) and opens the copy to edit. It never writes
into a game install, and refuses a workspace folder that is one. Saving a
map you did not change writes back exactly the bytes it was read from.

### Map check

The top bar's **Objects** chip counts the map's objects (waypoints and road
points aside), turns amber past a soft limit and red past a hard one, and
carries a badge with the number of errors and warnings. Its tooltip breaks
the count down: trees, shrubs and props, the distinct tree, shrub and prop
models, road segments, waypoints and script lists, each against its limits.
A click opens **Map info** at the **Map check** section, which lists the
counts and one line per finding, errors first; a line with a place flies the
3D view's camera there (the 2D map says where it is). It checks:

- the counts against `bigfs.map.objectLimits`, whose defaults are the
  engine's own: the tree, shrub and prop draw buffers hold 1,200, 2,000 and
  4,000 instances of 64, 64 and 96 models and silently skip the rest,
  WorldBuilder warns past 5,000 objects, the game drops road segments past
  `MaxRoadSegments` (read from `gamedata.ini`), and more than 20 script
  lists fail to load;
- the starts: numbered without a gap, inside the playable area and 30 units
  from its edge; a map without `Player_1_Start` and `Player_2_Start` is noted
  as not skirmish-playable yet, not as an error;
- Gollum: a skirmish map without `SpawnPoint_SkirmishGollum_<n>` waypoints is
  noted, as Gollum never appears on it;
- the castle's room: the share of each start's castle disc (the largest
  `MaxCastleRadius` of the factions' starting buildings) and of each castle
  or camp flag's disc where a building may stand: no cliff, water or border,
  and flat enough;
- each start's farm room: how many of the factions' farms fit on its own
  side of the map with more than 90% of their ground claim usable, warned
  under three;
- that every start can reach every other over passable ground;
- the players: no more than the 20 the game reads, a `Player_<n>` for each
  start and a start for each `Player_<n>`, a `PlyrCreeps` on a skirmish map,
  and the 8 records every shipped map's `MPPositionList` holds;
- the map's size (a warning past WorldBuilder's 600 cells a side or a border
  of 80, which the game may have trouble with, an error past 1,500), waypoint
  names used twice, links to missing waypoints, areas of fewer than three points, more than 3,095 texture tiles
  and texture files not found.

The ground is read from the impassable plane the map stores, painted cells
included (from the heights on a map without one), and its lakes: a river or a
building does not count yet, which the section says.

### Map debug

The top bar's **Debug ▾** menu, and the **Map debug** section of Map info
under the Map check, show a map's visible flaws so a map can be made free of
the obvious ones. Each check ticked draws what it finds over the 2D map and
the 3D view in its own colour; the section lists the findings, warnings
marked, and a click on one flies the 3D camera there and rings it. The
checks run only while one is drawn or the section is open, each again only
when what it reads changed:

- **Unreachable ground**: walkable ground no ground unit reaches from any
  start (from the map's middle on a map without starts), such as a plateau
  with no way up or an island, which is not marked impassable and so leads
  the pathfinder astray. **Mark unreachable as impassable** sets the
  impassable plane on all of it as one undo step;
- **Hard texture edges**: cell edges inside the playable area where the
  ground shows a cut, read from what the game draws at each end of the edge:
  two textures meeting with no blend, each cell fading the other's texture
  in so they trade places, or a fade that stops short at a corner.
  **Soften all hard edges** lays the blends that soften them, as Terrain's
  Soften edges does, as one undo step;
- **Visible water edges**: lake edges standing over lower ground, so the
  water's border shows in the air, and lakes that show next to no water;
- **Stretched cliffs**: cells steeper than 60 units with no cliff mapping,
  their texture stretched down the face;
- **Misplaced objects**: objects or waypoints off the height map, objects
  floating more than 20 units above the ground (not on a lake or in a river),
  and objects of one template placed twice on one spot;
- **Roads that miss**: two road ends of one type less than a cell apart that
  do not join, as the game joins only ends on exactly the same point;
- **Crowded starts**: starts whose castles overlap.

### Players and map settings

Map info's **Players** section lists the map's players. **Add skirmish
players**, with a count of 1 to 8, gives the map the players a shipped
skirmish map holds: `PlyrCivilian`, `PlyrCreeps`, a `Skirmish<Side>` for each
side of the mod's `PlayerTemplate`s with a starting building, and `Player_1`
to `Player_N`, each with its default team (`teamPlayer_1`, singleton), an
empty script list, and the 8 records of `MPPositionList`; players the map has
keep their settings, and a map holds up to 20. Each player shows its
**colour** as a picker, how it stands to every other player (**Neutral**,
**Ally**, **Enemy**, written to `playerAllies` and `playerEnemies`), its raw
properties, and for `Player_<n>` its start: **Go to** when
`Player_<n>_Start` stands on the map, else *No start* and **Place**, which
arms the Waypoints tool to place it.

Each named player also has a **Faction** picker over its own faction, the
factions Add skirmish players knows and `FactionCivilian`.

**Add Player_<n>** adds the next skirmish player with its default team and its
start, placed as far from the other starts as the playable area allows, as one
undo step (the game reads up to `Player_8`). Each named player has **Remove**:
the player goes with its script list and its teams, a `Player_<n>` with its
start, and the objects it owned go to the neutral player. The `Player_<m>`
after it move down one (`Player_4` becomes `Player_3`) with their starts,
default teams, the objects those own, the allies and enemies naming them, the
teams' home waypoints and the script parameters naming them (as a player,
such as `TEAM_TRANSFER_TO_PLAYER`), their starts or their teams, so the starts
stay numbered from 1 without a gap. A script parameter that named the removed
player, its start or one of its teams is renamed with ` (removed)` after it
(`Player_2 (removed)`), which nothing holds, so it never comes to name the
player moved into its place, and the scripts holding one are turned off. Once
the editor has taken the edit a notice says when the removed player's scripts
went with it and how many others were turned off. Objects owned by a bare team
name (`teamPlayer_3`, no slash) or with the owner written in another case
follow too. Ctrl+Z brings it all back.

The **Map settings** section sets the map's **Name** and **Description**,
written at once into the `map.str` beside the map as `Map:<Key>` and
`Map:<Key>/Desc` (the label WorldInfo's `mapName` is given; other records of
the file are kept), the **weather** (normal or snowy), the **time of day**,
the camera's limits WorldInfo holds (zoom in and out heights, max height,
pitch, yaw, scroll speed), and **Save preview**, which draws the map's water
and cliffs into `<name>_art.tga` beside it: 128 by 128, 32-bit, as the
shipped previews are stored, though they are drawn by hand.

### New map

**bigFS Map: New Map…** (Command Palette, or the **New Map…** button an empty
`.map` file shows in the map editor) opens a new **untitled map** in the map
editor at once, built from the base setup you used last (or the defaults),
with the **Create** tool (**0**, first in the tool strip) and its panel in the
left column. Picking another tool brings Map info back; **0** returns.

The panel's **Base setup** rebuilds the blank map as you change it, each
change one undo step: the **width** and **length** in cells (border
included; the **Small 300**, **Medium 450** and **Large 600** chips, and a
link that keeps the map square), the **border** (30 by default) with the
playable size read out (`390 × 390 cells · 3,900 × 3,900 units`), the **base
texture** (the texture picker, searching terrain.ini's types with a large
swatch; the first grass whose texture reads by default), the **base height**
(160), the **players** (a list of 0 to 8: 0 a natural world without starts,
1 a campaign or fun map), the **start layout** (Corners, Ring, Two lines,
Free), the **weather**, the **game** (ROTWK or BFME II, whose INI gives the
factions and textures) and **Write preview**. Teams are not part of the map:
the game's skirmish lobby picks them, and the map holds only the starts. A
change that would replace a map you edited since it was last built asks
first, as Generate does.
A size over 600 cells a side or a border over 80 (what WorldBuilder makes) is
warned of, as the game may have trouble with it, and the generator previews
and builds it all the same (800 a side takes about half a minute each, 1,000
about a minute); only over 1,500 a side, a limit that keeps generation within
memory, is refused and leaves the map as it was. With 2 or
more players the map gets the skirmish players **Add skirmish players** gives,
`Player_1_Start` to `Player_N_Start`, and Gollum's spawn points
(`SpawnPoint_SkirmishGollum_1` to up to `_8`) with `PlyrCreeps` linking
`Lib_GollumSpawn`; with 1 a single start in the middle; with 0 no start, a
world to carve. The map holds the 20 chunks every shipped map holds, at their
versions. While the INI is still being indexed the map opens laid with the
shipped first grass, and is built again once the index is ready.

**Save** (Ctrl+S on the untitled map, Ctrl+Shift+S or **bigFS Map: Save Map
to Folder or Archive…** on any map, or **Save to folder or archive…** at the
foot of the panel) asks the map's **name** and where it goes: a mod folder of
the workspace or a mod `.big` of the load order (the last one first), **Choose
Folder…**, **Choose Archive…** or **New Archive…**. It writes
`maps/<name>/<name>.map` (or `<name>/<name>.map` in a folder named `maps`),
its `map.str` with the name and, when Write preview is on, `<name>_art.tga`;
into an archive the three entries go in one save. An archive may lie
anywhere on disk: one outside the workspace is written straight into, and
**New Archive…** makes the archive only with the map in it, so a refused save
leaves no empty file. The game's own archives and files are never offered,
refused when browsed for and never written over; mod files in an install
folder are written as anywhere else, and a write Windows refuses offers
**Allow Changes…** where it can help. The map is read back before the save
counts: a write that did not land says the map was not saved and leaves the
untitled map open. Saving over a map open in another editor closes that
editor first (asking, as closing does, when it has unsaved changes). The
editor then shows the map from where it was saved, the archive entry or the
file, and the untitled map closes; for an archive outside the workspace's folders bigFS offers **Add
Folder to Workspace** to show the archive and open the map from it. VS Code's own **File > Save
As…** on an untitled map writes the map with its `map.str` and preview beside
the file you pick.

**Add to the map cache** (on by default: the check box under **Save to folder
or archive…** in the panel, and the last row of the save list, which turns it
on or off; the two are one choice, kept per workspace, which every save uses,
Ctrl+S included) makes the game list the map. BFME II and ROTWK list the maps of
the archives and the game folder from one `maps/MapCache.ini`, the copy that
wins the load order, so bigFS writes into the target archive, in the same
save, a copy of that winning file with the map's record added (or, when the
archive holds one already, its own with the record rewritten, never twice).
The record is computed from the saved map as the game's own are: size,
checksum, starts, extent and the name from `map.str`. If the archive's copy
would lose to another archive, a warning names the winning archive and a name
that would win (`__Mod.big`). A folder gets the same `maps/MapCache.ini`
beside its map folders, except the game's user data folder (`My The Lord of
the Rings, The Rise of the Witch-king Files` or `My Battle for
Middle-earth(tm) II Files`), whose maps the game caches itself. Saved into the
game folder itself, the loose `maps/MapCache.ini` wins over every archive's
cache from then on, a mod's too, and the save says so. With no `MapCache.ini` in the load order to
copy, the map is saved without a record and a warning says why: a cache of the
new map alone would hide every other map. A cache that cannot be read is left
as it is and the map is saved without its record, with a warning.
**bigfs_generateMap** adds the map too, unless given `addToMapCache: false`.

### Generate a map

The Create panel's **Generation** section makes a whole map from a **seed**
with the map generator, which plans the map as regions before it
shapes any ground: each region gets a role (bases, expansions, contested
ground, flanks, wild mountains, water, highland, open ground), a player and a
walkable layer, then rims between the layers (cliffs, steep banks, slope
bands, stepped terraces), routes with their ramps and chokes, rivers with
their fords and bridges, lakes and ponds; mountains rise on the wild ground
and are eroded, streams follow where it drains, and the ground is painted and
dressed from the generation catalogue, your list included, in the preview as
in Generate. **bigFS Map:
Generate Map…** opens New Map with Generation on. The preview works at once
with the shipped lists while the load order's rules, objects and catalogue
are read, a note at the top of the section saying so; they come within
seconds, and in a later session from bigFS's storage while the game's and
mods' files stay the same. **Generation catalogue…** at the top of the
section opens the catalogue and your list in the objects panel. Tick
**Generate terrain**;
the size, players, start layout and weather come from Base setup (on a saved
map the map's own size, with a warning that Generate replaces the whole map:
terrain, water, objects, scripts, players, teams and areas).

Pick a **map type** from the cards: **River valley** (two banks a step above
a river crossed at fords, 2 to 4 players), **Highland plateaus** (bases on
high plateaus stepping down to a contested lowland), **Lake basin** (a ring of
bases round a central lake inside a mountain ring, 3 to 8 players), **Open
steppe** (wide open ground with mesas for cover and few chokes), **Mountain
pass** (bases in basins walled by high ranges, one narrow way into each up to
a pass a step above them, 2 to 6 players), **Coast and isles** (a sea along
the edges a level below the land with beaches and shore waves, each player's
land an isle the channels part, joined by fords and bridges, 2 to 6
players), **Forest realm** (bases in clearings among dense woods, glades for
expansions, wooded banks between low layers; every base's wood still even) or
**Random**, a type fitting the player count drawn from the seed (the card
names the one this seed picks). Each option is **Auto** (the map type's value
for this seed, shown beside it), **Random** (drawn from the seed, the value
shown) or a value you set; a group with a changed option shows a dot.
**Layout**: symmetry (None, Rotate, Mirror), entrances per base, chokes,
trails. **Land**: layers 1 to 4, the layer step, where the bases stand (one
layer, spanning two, rows high and low), rims (mixed, cliffs, steep banks,
slope bands, stepped), mountains (low, medium, high). **Water**: crossings
per river arm (1 to 4) and how they are made (fords, fords and bridges,
bridges). **Climate**: the **Biomes** dropdown lists the biomes as
checkboxes with a search (*rhun* finds Rhûn): the six general ones and
sixteen of Middle-earth's regions, each the look of the shipped maps of that
region (Rohan grassland, Ithilien, Mordor ash, Lórien golden wood, Fangorn old
forest, Mirkwood dark forest, the Shire, Misty Mountains, Rhûn steppe, Harad
desert, Dead Marshes, Angmar frozen waste, Dale and Erebor, Dunland hills,
Forochel ice coast, Belfalas coast), with their ground, trees, rocks, water
and the time of day their maps open in. Tick up to three; the chosen ones are
listed under it. They are laid by climate: the cold ones on the heights, the
wet ones by the water, the first that is not snowy round every base, and a
biome between two that pair poorly (a desert and snow take a grassland
between them). With none ticked, **Auto**, the map type picks one or two of
its own from the seed. The
**seed** is a plain number you can type or roll with the dice; **Lock** keeps
it when **Regenerate** rolls a new one. **Generate** writes the full map into
the editor as one undo step (*Generate map*), replacing everything the map
held, its scripts, players, teams and areas included, and asks before
replacing edits made since the last Generate; **Regenerate** rolls a new seed and generates
again. The same settings and seed make the same map again, and nothing about
them is stored in the map. The report lists the map type and every option as
resolved, the fairness, layers, crossings, wood per start, the objects
against their limits and each player's farm room.

A **preset** sets the map type, its options and the biomes, never the seed,
size or players: the built-in ones (*1v1 Fords*, *2v2 Highlands*, *4 player
Lake basin*, *4 player Steppe*, *Natural world*, *1v1 Redhorn Pass*, *4
player Mountain passes*, *1v1 Belfalas coast*, *4 player Isles*, *2v2
Fangorn*, *4 player Lórien*) and your own, kept with
**Save…** under a name you give (in bigFS's own storage, for every window)
and removed with **Delete**. Changing an option afterwards leaves the preset.

Each biome dresses its ground with trees, shrubs, rocks and a few props, and
offers creep lairs and capturable buildings (an outpost, signal fire or inn
with its capture flag), all templates the shipped skirmish maps of both games
place; those the load order lacks are dropped. Their numbers and spacing
follow the shipped maps': the trees grow in a few large woods, packed about
as closely as the shipped woods (25 to 35 units apart), each mostly of one or
two species, with ragged edges, clearings and shrubs under and round them;
only a few trees stand alone in the meadows, and a dead or fallen tree only
inside a wood. The shrubs, rocks and props are few and spread evenly, each
keeping its distance from its own kind: shrubs in clumps of one to four,
mostly at the woods, rocks one by one, more on slopes, so the open fields,
paths and bases stay clear. Nothing stands in the water, on a path, in a
farm zone or within 30 units of a start zone. The water takes a look a
shipped map uses, picked per biome and per map: clear blue lakes in
temperate land, dark forest water in woodland, cold water in the north,
murky marsh water in the wasteland; a river's water is drawn as the shipped
rivers' is, a standing body just under the river. Streams and the water they
join lie under one of the effects the shipped streams use (Rhûn's, Fangorn's,
Forlindon's), which shows the bed through shallow water instead of a
drifting surface. Each standing body is outlined along its waterline from the carved ground, so none spills over a bank or down a fall and no two overlap. Every river and stream ends in water: a river runs in from off the map, past its border, and out the same way or into a lake, and a stream runs on into the lake, pond or river it was led to. A waterfall's water runs right to its rim and its pool starts under it, and the fall takes the shipped model its width calls for, as the shipped maps pick them: `WaterfallC04` (43 across) on a narrow stream, `WaterfallC02` (72) on a broad one, `WideWaterfall01` (191) across a river, several narrow ones mixed with a wider one over a broken or stepped rim, and a second sheet under the first for a drop taller than one; each turned with the flow, with the steam the shipped falls use at its foot (`WtrflSteam`). Fish swim 9 units above the bed. The ground is the biome's grass with small patches of a second grass,
dirt round the castles, along the paths, on steep slopes and under the
woods, and a band of shore round the water, whose banks shelve gently into
it along smooth outlines. Cliff faces steep enough that the game would
stretch their ground texture carry cliff records, as WorldBuilder writes
them, so their rock runs along the face at ground scale instead of in
streaks down it; the game draws every such face in the cliff type most of
them take. Each object gets a natural scale
(`objectPrototypeScale`). The objects keep under the soft limits of
`bigfs.map.objectLimits` (by default 1,000 trees, 1,800 shrubs, 3,500 props,
4,000 objects, and 56, 56 and 84 distinct models), and the report shows the
counts against them. On a skirmish map each player gets a capturable
building at the same walk from its start, each pair of neighbours a creep
lair as far by ground from both (owned by `PlyrCreeps`), and three or more
players a capturable in the middle (capturables and their flags owned by
`PlyrNeutral`, which the map gets as every shipped skirmish map has it). On
a symmetric map the objects, lairs and river are copied with the ground, so
every player gets the same.

The preview, drawn over the map view (**Show map** and **Show preview**
switch between them), is made again in the background each time a setting
changes, quicker than Generate (its mountains are not eroded, so Generate's
differ a little). The region plan shows first, within a second, then the
terrain: the ground's heights, impassable ground in red, the water and river,
the trees, shrubs and rocks as dots, the lairs (red) and capturables
(yellow), each start's zone and its farm zones. **Show plan** lays the plan
over it in the colours of the survey's plan render: each region in its
role's colour, tinted by its player and darker the lower its layer, the rims
by style, the routes dashed in white and the ramps outlined in orange. **Show farm
spots** draws every spot a farm may take by the game's claim rule (20-unit
claim cells within the farm's `Radius`, usable when not cliff, water or
border, a spot counting at over 90%), on every layer, in the colour of the
player whose regions hold it, and the panel counts each player's farm room,
the spots in its own regions its units reach, and the total; Map debug's
**Farm spots** check shows the spots on any map. Under it a line reports the run, such as `River valley · seed 1234 · …
2 players · fairness 1.00 · 3 farms min · 0 retries`. Every map is checked
with the map check's own rules before it is offered: each start reaches every
other by ground, each has as much buildable castle ground as the best start
within 10%, at least three farm sites over 90% on its own side (and, up to
the farms the resources ask for, no player more than one fewer than
another), and the walk to its nearest opponent differs between players by at
most 10%. When a plan
fails, another candidate plan of the same seed is tried, up to five more, the one failing fewest rules kept, and the line names the rule that
still fails. The map is saved as any new map is, into a folder or a mod
archive. The
start zones are sized from the largest castle radius of the mod's starting
fortresses and the farms from their claim radius, read from the INI; the
textures are terrain.ini types the shipped maps use, each biome falling back
to another of its own when the load order lacks one. A path's cells the
cliff rule would close are marked extra passable.

### Map playground

The **Playground** section of the map editor tries units, buildings and
effects on a real map, played much as the game is. Search the palette, pick a
player colour and drag an object onto the 3D view: its ghost follows the
pointer on the ground, red where it cannot stand (off the playable area), and
the wheel or Q and E turn it; let go to place it, Escape to cancel. Or pick
an entry with the arrows and Enter (or a click) and click the view to place
it, Shift+click to place more, Enter to place it where the camera looks.

Then command what you placed: left-click or drag a box to select (Shift
adds), and the selection shows a circle in its owner's colour. Right-click the
ground to move there, straight over the terrain at the speed its locomotor
gives (a horde keeps its ranks, its members walking or running as the game
picks their clip). Right-click another placed object to attack it: the unit
closes to its weapon's range, turns to face it and fires on the weapon's own
timing (wind-up, shot, reload), its projectile flying the weapon's arc and
its fire and impact effects playing; nothing takes damage or dies, and the
target flashes when hit. **S** stops, **Delete** removes. The palette's
**Target dummy**, a post with a ring drawn by bigFS rather than taken from
the game, gives you something neutral to shoot at. Right-drag pans the
camera, the wheel zooms; with nothing on the playground a left drag still
pans.

Select an object to choose its state, turn or remove it, and play its
abilities, weapons and level-ups with their animations and effects on every
selected object of its kind, as the object preview composes them: a horde's
members in their ranks, crews on their bones. A weapon plays one shot, its
wind-up and then its firing; ⟲ and ⟳ turn the selection a quarter turn at its
locomotor's turn rate, showing the turn on a model that has one. Walking and
running clips play at the rate the clip's `Distance` fits to the unit's speed,
as mint2 does, so feet keep to the ground. Trees and props stand on the
playground too, and what is placed is reflected in the water and casts a
shadow. Search an FX list and press
**Fire**, then click where it goes. There is no game logic beyond that: no
pathfinding, no economy. What you place is never written to the map, so it
works on the game's read-only maps too, and nothing is heard.

**The living map.** Under Play the map's critters come alive as the game
moves them: deer, elk, sheep, rabbits, ducks, fish and the rest with an
`AnimalAIUpdate` take a step now and then and wander within their radius of
where they were placed, walk to a salt lick in smelling range, and run from a
playground unit that comes too near on the frames the game scans for one (the
shipped critters scan almost never). They walk at their locomotor's speed on
the ground, playing their walk, run and idle clips by their model conditions
at the rate their speed fits, and keep off cliffs and deep water, and fish to
water; there is no pathfinding, so a walk ends where its ground does. A bird
emitter plays its birds when something walks into it. Map scripts that run
at the start (`CONDITION_TRUE`) and move a critter are walked: `MOVE_NAMED_UNIT_TO`,
`MOVE_TEAM_TO`, the attack-move forms (as moves), `NAMED_` and `TEAM_FOLLOW_WAYPOINTS`
(and `_EXACT`, attack forms), `NAMED_STOP`, `TEAM_STOP` and the teleports; the Play
hint counts what a script asks of a critter that is not run. The nearest two
dozen critters to the camera animate in full, the rest glide in their idle.
Nothing is written to the map: leaving Play puts every critter back.

## Previews and editors

All 3D views (W3D files, object and particle previews) share one viewer with
the same camera and controls: playback, animations from any skeleton, bones,
parts, detail levels, house colour, shadows and a plain-colour mode. In the
object preview **Shadows** draws a ground with the game's cast
shadows, in a ground colour you choose.

### A model's textures

The W3D viewer's **Textures** section lists every texture the model draws,
grouped as **Colour textures**, **Normal maps** (a `NormalMapped.fx`
material's `NormalMap`) and **Other textures** (second stages, environment
and moving maps, bump maps and house colour masks). Each row has a
thumbnail, the meshes drawing it and where the load order finds it: in an
archive the game ships, in a mod, or **missing**. Clicking a row opens the
texture's preview; its **⋯** menu, like the viewer's **Edit Texture…**
button (a pick of the same textures), offers what the texture preview's
toolbar does: **Edit Image…**, **Normal Map…** (the normal map editor starts
in its Model view on this model) and **Upscale…**; Normal Map… on a missing
normal map builds it from its material's diffuse.

When a texture the model draws changes, the open model draws the new image
in place without reloading: a save from Edit Image…, the texture editor, the
normal map editor or Upscale…, a file saved by another program into a mod
folder, an archive changed, or a new copy that now wins the texture's name,
such as one copied into the mod. A texture the model was drawn without that
appears builds the model again.

### Edit in Blender and other 3D programs

**Edit Model…** (the W3D viewer's **Edit Model…** button, the **Model** menu
of a `.w3d` in either explorer, or the Command Palette) asks which program to
open the model in:

- **The 3D programs found on this machine** that open and save glTF 2.0 with
  their own, bundled importer and exporter, with their version, such as
  "Blender 5.3". Blender is the only one today: it is found from
  `bigfs.modelBridge.blenderPath`, the PATH, its install folders, Steam or the
  registry, once after VS Code starts and again when the setting changes.
- **Configured command**, the command line in
  `bigfs.modelBridge.programCommand`, when it is set.
- **Programs picked before** with Open with…; the trash button beside one
  takes it off the list.
- **Open with…**, always last, which picks any program's executable and runs
  it with the GLB. When nothing is found it is the only entry, with a hint.

The program used last comes first. Only the Blender round trip is tested;
3ds Max, Maya, Cinema 4D, Houdini and Modo are not offered on their own,
because bigFS could not confirm from their makers' documentation that a
current version both opens and saves GLB without a plug-in and opens a GLB
from the command line. Any of them can still be used through **Open with…**
or the configured command, untested.

In Blender the model opens with nothing installed into Blender (4.2 or later): bigFS
converts the model, its skeleton, every clip made for that skeleton and its
textures into glTF 2.0 (a GLB, with the textures as PNG and a small JSON
sidecar for what glTF has no place for), asks which mod the results go to, and
starts Blender with a startup script of its own that imports the GLB with
Blender's built-in importer, each clip as an action. Each time you save in
Blender the scene is exported back to glTF, and bigFS turns it into W3D: a
mesh, skeleton or clip you did not change is copied from the original byte for
byte, and only what changed is rebuilt, its materials, shaders, flags and
everything else glTF does not carry taken from the original by name. Blender
exports again only the animations changed since they were last sent, so a
hero with dozens of clips comes back in about a second rather than half a
minute; after an undo in Blender, or a change to the skeleton, every
animation is sent again.

A save in Blender (or in any other program) is written into the mod you
picked at once: it becomes an edit of the model in bigFS's 3D view, which
opens on the model's place in the mod if it is not open yet and shows the
change, and VS Code saves that edit straight away, so the tab stays clean.
It goes into an archive through bigFS's normal archive write, or into a
folder. When the system refuses the write, the edit stays in the 3D view with
its tab unsaved, nothing lost, and the message offers **Allow Changes…**,
which saves again. **Ctrl+Z** and **Ctrl+Y** in the model's editor step back
and forth through the saves, one save being one step, its model, skeleton,
clips and textures together. After an undo the tab is unsaved, holding the
earlier version: **Ctrl+S** writes it into the mod, so going back to before a
save in Blender is Ctrl+Z, then Ctrl+S; a file an undo took back out of the
mod is removed again. **Revert File** or closing the tab without saving drops
the undo. An unsaved edit survives a restart of VS Code with hot exit. Undo
goes back through every save, though past the last 32 (or 256 MB of files)
the oldest saves are undone together, in the step after them. **Save As**
writes the model alone, so it is refused while the edit also changed a
skeleton, clip or texture. A save in Blender that would change a file
another open model holds unsaved is refused with a message instead.
Only files that changed are written into the mod, at their own game paths, with
the textures the model draws that the mod has no copy of beside them. The mod
can be a folder or an archive, a mod archive inside the game install
included; the game's own archives are never offered. Only saves of the work
`.blend` export, never another file open in the same Blender. Edited textures (painted in Blender and saved with
the scene, or a PNG, TGA or DDS saved beside it) are encoded back into the original's format and mip
levels. Vertex colours painted on a mesh without them go into its first
material pass. A mesh's modifiers and scale are applied to its vertices;
the scale of a bone is not kept, as W3D bones never scale, and neither is
motion of the whole model (its first bone), which the game never plays: the
report says so for both. A report says what
changed and what the round trip regenerated, kept or left out: a rebuilt
mesh's box tree built again, a changed clip written uncompressed, normals that
came back slightly turned but kept, a material made in Blender drawn with the
mesh's first one, bone weights past the two W3D holds, a UV map no stage
draws. A new clip never takes the file name of another file of the set or the
game, and two clips sharing a name stay apart. After every save in Blender a
notification says what was written and where, such as "The save in Blender
wrote guarcher_skn.w3d and 1 texture into MyMod.big at art/w3d/gu/ and
art/compiledtextures/gu/. Ctrl+Z in the model's editor undoes it.", with
**Show Report**; the bigFS output channel lists every file written. A save
that changed nothing says "No changes found in the save in Blender; nothing
was taken" and offers **Copy into Mod Anyway**, which writes the model, its
skeleton, clips and textures as the game has them into the mod as one more
step.

#### Using Blender with bigFS

You do not need to know Blender well. When Blender opens:

- **Seeing the textures.** bigFS switches the 3D view to *Material Preview*,
  which shows the textures; if you ever see a plain grey model, press **Z**
  over the 3D view and pick **Material Preview**.
- **Moving around.** Hold the middle mouse button and drag to orbit, turn the
  wheel to zoom, Shift and middle mouse to pan. **Home** fits the whole model
  into the view.
- **The bigFS tab.** The sidebar on the right of the 3D view (toggle it with
  **N**) has a **bigFS** tab: the model's name, its animations, **Play** and
  **Stop**, the mod and game path a save writes to, a **Send to
  bigFS (Ctrl+S)** button and these hints.
- **Animations.** The model's idle animation plays first, with the timeline
  set to its frames. Click another animation in the bigFS tab to switch; the
  timeline follows. **Space** plays and stops. Which one is picked does not
  matter for saving: every animation is saved back.
- **Saving.** **Ctrl+S** (or the button) saves the `.blend` and sends the
  model back to bigFS, which writes it into your mod at once and shows it in
  the model's 3D view in VS Code. Painted textures come back with it. To go
  back, **Ctrl+Z** in that view, then **Ctrl+S** there writes the earlier
  version.
- **Where files go.** Into the mod you picked when the edit started, at the
  same paths the game uses: models at `art/w3d/<first two letters>/`,
  textures at their own paths (such as `art/compiledtextures/<two
  letters>/`), in the original format. The `.blend` and the glTF files stay
  in a temporary work folder.
- **What Blender shows, and what it does not.** Shown: each material's
  texture, transparency (blended and cut out), normal maps, the highlight of
  normal-mapped materials, emissive colour, additive glows, second-stage
  detail textures, vertex colours, unlit and doubled textures, two-sided
  faces and extra passes. Not shown: house colours (they depend on the
  player), animated or scrolling textures, visibility and fade channels,
  hidden meshes such as pick boxes (they show), draw order, depth settings,
  and particle effects. All of these are kept from the original files when
  you save.

Any other program, picked with **Open with…** or run from the configured
command, gets the same round trip without bigFS's Blender panel: bigFS
converts the set into a folder, runs the program with the GLB (the configured
command line with `{glb}` standing for the file, `{folder}` for the work
folder and `{out}` for where saves are read), and takes every GLB or glTF you
save into the folder's `out` back as W3D, a `.gltf` with its `.bin` beside it
too, each one written into the mod and undoable as above. The command line runs
without a shell, so a `.cmd` or `.bat` script is started as
`cmd /c "script.cmd" "{glb}"`. The watch shows in the status bar until you
click it to stop, or stops itself after two hours without a save. A command
line run through `cmd /c` is refused when a path it would be handed holds a
character cmd reads as a command, such as `&`; work files are always named
with letters, digits, `_`, `.` and `-` alone. The work folder is removed when
Blender closes or the watch stops, and folders an edit left behind are
cleaned a day later.

View settings carry over: the next model, object, effect, texture, map or
APT movie you open starts with the toolbar choices you left in the last one
of its kind, also after a restart. What belongs to one file, such as an
object's Appearance, the state or animation picked, or an edit, does not.

| File | What bigFS does |
| --- | --- |
| `.w3d` | 3D preview with the game's materials and animations, the INI lines that use the model, and its related files and texture sets |
| `.tga`, `.dds` | preview with zoom, channels and mip levels; the `MappedImage`s and APT shapes cut from the texture, drawn as boxes you can drag to edit their regions; the models that draw it, each opening its preview |
| `.wav`, `.mp3` | player with the audio events that use the sound and a waveform you click to move the playhead (MP3 in VS Code's own player) |
| `.vp6` | video player with seeking and alpha |
| `.cur`, `.ani` | every image with its hotspot, the animation played, and Save as PNG |
| `.apt` | the APT movie editor (below) |
| `.str`, `.csf` | string table language and table editor; conversion between the two |
| `.wnd` | window layout language with a live layout preview |
| `.map`, `.bse`, `.scb` | map editor (terrain, objects, waypoints, trigger areas, players, teams, lighting and scripts) with a view-only **3D** view drawn as mint2 draws a map: textures, blends, cliffs and normal-map relief from the map's own layout, its lights at any of the four times of day, the cloud and macro layers, standing water and rivers with their reflections, the shore waves rolling onto the beaches (**B**), the sea's 3D waves on coastal maps whose water is the game's PCA look: the surface rising and falling as swells travel toward the shore, foaming on their crests in the shallows (**X**), the placed objects as their models (instanced, loaded nearest the camera first; what cannot be drawn stays a marker and the map info panel's **Render statistics** say why) with the game's idle motion as mint2 plays it: trees swaying in the breeze, scrolling waterfalls, each object's idle animation, the particle systems an object plays while it stands (the nearest in view, silent), and snowy textures on snowy maps, under a **Pause** button that starts paused when the OS asks for reduced motion, the roads with their joins, tees and crossroads, the sun's cascaded shadows (**Shift+G**), house colour by owner (**H**), waypoints, their links, start positions, trigger areas and the playable area draped over the ground and edited there with the Waypoints and Areas tools, under an RTS camera (keys and drag pan along the ground, the wheel zooms toward the pointer, press `?` for the rest); **Pop out** moves the map into a window of its own, its 3D camera and playground as they were (see [Map editor layout](#map-editor-layout)); script files read-only |
| `.cah` | Create-a-Hero editor that recomputes the checksum the game checks |
| `asset.dat` | the catalogue's records as a table, and the sync panel |

The particle preview for `FXParticleSystem`, `ParticleSystem` and `FXList`
blocks puts a slider on every value and writes the result back with **Apply
to INI**. It can scale an effect in size and time, show it on any model's
bone, edit its colour and size curves, and lays an FX list out on a
timeline.

### Make textures tile and fit together

The terrain texture editor works on what terrain textures need to repeat
well on a map and sit well beside each other. The map editor opens it:
**Edit texture…** (✎ beside each of the map's textures in the Texture picker)
on a texture of the map, **New terrain texture…** on a new one (see the map
editor's **Texture**). **Edit Terrain Texture…** in the Command Palette opens
it on the active editor's `.tga`, `.dds` or `.png`, or asks for one.

- **The view:**

- **The view:** the texture once, 2×2, 3×3, or 8×8 **From Afar**, small, as a
  field of it looks from the camera, where a repeat shows that a single tile
  hides. **Half Offset** wraps it by half its size so its seams lie in the
  middle; **Seams** lights up in red where neighbouring pixels differ far more
  than usual. The status line gives each seam's step as a multiple of the usual
  step between pixels, about 1× for a seamless texture.
- **Seamless:** **Make seamless** first spreads the brightness and colour
  steps across the seams gently over the whole texture (a Poisson solution,
  Moisan's periodic plus smooth decomposition), then covers what is still cut
  with strips of the texture itself, each joined along the path where it
  matches best (image quilting's minimum cut). Neither shows the texture
  doubled the way a cross-fade does. **Even out seam colour** and **Patch
  seams** run either half alone; **Cross-fade edges** and **Mirror edges** blend
  a band of a chosen width.
- **Lighting:** takes out light and dark patches larger than a size, and any
  gradient across the texture, keeping its detail and mean brightness, so a
  repeat does not show a pattern of patches.
- **Match:** reference textures, picked among the textures beside the edited
  one or from files, and their brightness, contrast and colour matched in
  Oklab, a space where equal steps look equal, with a strength. **Blend**
  shows the texture meeting a reference with a soft edge one cell wide, at the
  game's scale of 64 texture pixels a cell, along a straight and a diagonal
  edge.
- **Adjust:** brightness, contrast, saturation, hue and levels. **Size:**
  power-of-two sides, resampled round the edges so a seamless texture stays
  seamless.

Each tab previews its settings live (**Original** shows the texture without
the preview) and **Apply** makes them an undo step; Ctrl+Z and Ctrl+Y step
through them. Alpha is kept through every step. While the editor is open, the
model and object previews and the map's 3D view that show the texture draw
the edited image, as the normal map editor's do, and after a save the map's
3D view and its thumbnails read the file again. Ctrl+S or **Save** writes the
texture in its own format: a DDS in its DXT kind with its mip count, a TGA
with or without alpha as it was. A texture the game ships is never written:
Save copies it into a mod folder or mod archive you pick, as **Edit Image…**
does, and writes the copy; when the mod holds its own copy already, Save asks
before replacing it. **Save As…** writes a TGA, DDS or PNG anywhere
else. Closing the editor with unsaved edits offers to save them.

### Edit textures in image editors

**Edit Image…** (the texture preview's **Edit Image…** button, the
**Texture** menu of a `.dds`, `.tga`, `.png`, `.jpg` or `.bmp` in either
explorer, inside an archive too, or the Command Palette) opens the image in an
image editor and takes every save there back, the way **Edit Model…** does for
models. It asks which program to open the image in:

- **The image editors found on this machine:** Photoshop, GIMP, Paint.NET,
  Krita and Affinity Photo, found in the folders their installers use or in
  the Windows registry.
- **Programs picked before** with Open with…; the trash button beside one
  takes it off the list.
- **Open with…**, always last, which picks any program's executable.

The program used last comes first; `bigfs.imageBridge.defaultEditor` (an
editor's id such as `gimp`, or any program's path) opens images in it without
asking.

A DDS opens as a lossless PNG every editor reads (a TGA with
`bigfs.imageBridge.ddsEditFormat`), and each save is turned back into the
original DDS: the same compression (DXT1, DXT3, DXT5 or uncompressed), its
alpha, and its mip levels made again to the original count. Editors that edit
DDS well can get the DDS itself (`bigfs.imageBridge.openDdsDirectly`: GIMP,
Paint.NET, Photoshop with its DDS plug-in); bigFS still checks each save and
writes it back in the original compression when the editor changed it. A TGA,
PNG, JPEG or BMP is edited in its own format.

Each save shows in the image's preview as an unsaved edit: Ctrl+Z steps back
over it, Ctrl+S writes it into the archive or the file. A save that changed the
size, has a side that is not a power of two, or gained or lost see-through
pixels gets a warning, and the edit is taken all the same. A large DDS shows
its conversion as it runs, and saves in quick succession are converted once.
An image the game ships is not changed: **Edit in Mod…** copies it into a mod
folder or mod archive you pick with the object graph's **Write to** list (the
mod folders, the mod archives, **Choose Archive…** and **New Archive…**), at
its game path, warns when an archive picked would lose to the copy the game
loads now, and edits the copy. Several images can be edited at once;
**Edit Image…** on one being edited starts its editor again on the same file.
The session ends, its work folder in the system's temporary folder removed,
when the preview closes, when its status bar item is clicked or when VS Code
closes. Only a stand-in editor is tested; the editors themselves are untested.

### Normal maps

**Create Normal Map…** (the **Texture** menu of a `.tga` or `.dds` in either
explorer, the texture preview's **Normal Map…** button, or **Normal Map…**
on a texture of the model preview's **Edit Texture…** and **Textures**
section, which lists the materials drawing it) builds a
tangent-space normal map from a texture: its height read from the brightness,
or one channel or the alpha, optionally inverted, mixed from a fine and a
broad blur of it, and its slopes tilting the normals as far as **Strength**
says. **Wrap at the edges** reads each edge's neighbours across the opposite
edge, so a tiling texture gives a seamless map. **Edit Normal Map…** opens an
existing normal map instead: change its strength (renormalised), flip green,
or lay detail built from its diffuse over it.

The page is one large view with the controls in a panel beside it (below it
in a narrow editor; **Controls** hides it). The switch above it picks what the
view shows: **Texture** (the diffuse), **Normal map** (the result's channels),
**Lit** (the diffuse lit by the result as the game reads it; drag to move the
light) and **Model**. **Compare** lays a wipe over the 2D views, the before on
its left (the diffuse, or the normal map as it was when editing; Lit without
the normal map) and the result on its right. Scroll to zoom at the pointer,
drag to pan (right-drag on Lit), **Fit**, **100%** and **200%**; the zoom and
place stay as the view changes, so the same spot is compared. **Tile 2×2**
shows the seams. The dial in the corner shows where the light comes from and
moves it when dragged; keys 1 to 4 switch the views and C the wipe.

**Model** draws one of the models that draw the texture, picked in the list
beside the switch (it starts on one whose material is `NormalMapped.fx`), in the
3D viewer with its own materials and lighting: orbit, pan and zoom as in the
model preview, Shift+drag or the dial to move the light. The result is drawn
in place of the normal map the model's material names, live as the sliders
move, a flat map standing in until that file exists; the editor builds the
model itself, so no other preview has to be open. With no material known
(opened from a texture), picking a model whose material names a normal map
makes that the file **Save to Mod…** writes. A model whose material is not
normal-mapped is still shown, with a line saying a normal map alone changes
nothing on it in the game. Opened from a model preview's textures, the
editor starts in Model on that model. The channels follow
what draws with the map, after mint2's shader research: a model's
`NormalMapped.fx` reads red, green and blue as the normal with green pointing
down the image (the Direct3D way) and ignores alpha; the terrain reads red and
green with green pointing up the image, rebuilds z, and takes blue as the mask
of the sun's highlight (the shipped maps carry about 0.98), alpha unused.
**Flip green** writes the other way, for a map made for another convention.

While the sliders move, every open model preview, object preview and map 3D
view that draws the texture shows the unsaved result in place of its own
(**Show in open previews** turns this off); closing the editor gives them
their textures back. **Save to Mod…** writes the map into a mod folder or mod
archive you pick from the **Write to** list, never into the game's own
archives, at the name the game looks it up by: `<texture>_nrm.tga` beside a
terrain texture, the file a material's `NormalMap` names for a model, or the
normal map edited. It is encoded like the file there now (a DDS keeps its DXT
kind and mip count), else as a 24-bit TGA. A material that is not
`NormalMapped.fx` takes nothing from a normal map alone, and the editor says
so.

## APT interface movies

The APT editor plays a menu or HUD movie the way the game does, running its
ActionScript, and lets you edit every record of it with undo: text,
placements, frames, characters, imports and exports, and scripts, which are
shown as a small JavaScript-like language and compiled back. A movie you do
not change saves byte for byte, and an edit touches only its own fields.
**Open APT as Text** shows the whole movie as one editable text instead.

A movie expects the game around it. The **Engine** panel lists what the
movie asks of the game as it runs: functions only the engine calls (such as
the palantir's `SetPlayerFaction`), with a **Call** button; values and
externs it reads, which you can set; and its calls into the game, to which
you can give a return value. Where the game would feed a value from its INI,
the field suggests it. Your answers are kept per movie, so the menu comes up
the same way next time. Text such as `$KEY` shows in the chosen game
language, and movies a script loads are found in the load order.

The timeline sets ranges of frames at once (tweens with easings, formulas,
fades, retiming) and recognises tweens already baked into a movie.

## Converters

The **Converters** view (in the bigFS activity bar container, opened by **Open Converters**)
brings the converters together, and each one is also on the right-click menu of the files it takes and in the
Command Palette. Each opens a dialog in the editor listing the files, its
options with defaults and any warnings, then **Convert** shows the progress
and each file's result. Several files convert at once: select them in the
Explorer or the archive tree, or collect them on a converter's card in the
view: each card lists its files, added with **Add files…** (Ctrl+A in the
picker takes a whole folder) or by dropping files or folders on the card.
**×** removes a file, **Remove all** empties a card, and **Convert…** opens
the converter's dialog on its files.

Files and folders dragged from Windows Explorer (or another file manager)
drop straight onto a card, without Shift. A drag from VS Code's own Explorer
or the archive tree reaches a card only with **Shift** held, which is VS
Code's rule for every web view; an empty card says so. A card takes the files
its converter takes and skips the rest with a note; a folder adds the files
below it; a drop beside the cards sends each file to the one converter that
takes it (a `.png` fits the texture, upscale and cursor cards, so it is
skipped there).

A drop from VS Code is listed where the file is, so its result can be written
beside it. A drop from outside VS Code gives a web view a file's contents but
not where it is, so bigFS copies each file into a temporary folder (the card
shows the progress and **Stop**) and lists it as a "dropped copy". The
original file is never touched or moved. A dropped copy has no folder to
write beside, so its converted file always goes to a folder you choose, and
the copy is deleted when its row is removed or the window closes. A drop
copies files of up to 16 GB, only as many as fit in the temporary folder
with 256 MB to spare, and holds at most 5000 copies at once; past that a
file is refused with a note on its card. For very large videos, or to write
beside the source, use **Add files…**, which reads the file where it is.

- images (PNG, JPEG, BMP, GIF, WebP, TGA, DDS) to TGA 24 or 32-bit or DDS
  DXT1 or DXT5, with or without mipmaps;
- PNG to cursor, cursors to PNG, and images to an animated cursor;
- videos, images and numbered frames to VP6 (any video with FFmpeg,
  otherwise WebM, Ogg, MP4, M4V and MOV), at a size picked from presets by aspect ratio
  (16:9, 4:3, 16:10), the source size or a custom one, starting at the source
  fitted to 1024 pixels wide. A wider movie is allowed with a warning: the
  retail games crash on movies wider than 1024 pixels;
- TGA, DDS and PNG textures upscaled to two or four times their size
  (below);
- `.str` to `.csf` and back.

A texture's own menu also exports it as PNG and replaces it from a PNG,
written back in its own format.

### Upscaling textures

**Upscale…** (the **Upscale textures** card, the texture preview's
**Upscale…** button, the **Texture** menu of a `.tga`, `.dds` or `.png`, or the
Command Palette) makes low-resolution textures two or four times larger. The
dialog picks the upscaler:

- **Lanczos3**, sharp resampling that keeps the detail there is and invents
  none: right for painted and photographic textures;
- **xBRZ**, which keeps flat, few-colour art crisp and rounds its diagonals.

**Sharpen** (Off by default, Light, Medium, Strong) runs AMD FidelityFX
RCAS, the sharpening pass of FSR 1, over the result of either upscaler: each
pixel is pushed away from its four neighbours only as far as it can go
without clipping, so edges gain contrast and flat areas stay as they are.
Light is RCAS's weakest setting, Strong its strongest. RCAS looks only at a
pixel's direct neighbours, so after 4× it is subtler than after 2×, where
the edges the upscale drew are narrower. It reads past the edges the way
**Texture tiles** says, so a tiling texture stays seamless, and it leaves
alpha alone. It is off by default because it also brings out the blocks of
a compressed DDS and the grain of a noisy texture.

**Texture tiles** treats the texture as repeating, as terrain does, so its
left edge still continues its right one after the upscale. The alpha
channel is upscaled apart with Lanczos3, so a cut-out keeps its edge where it
was. **Round each side to a power of two** (on by default) brings a side
that comes out otherwise to the nearest power of two, which a DDS needs.
Each texture is written in its own format: a DDS in the same DXT compression,
with a full mip chain when it had mips; a TGA with alpha when it had it.
**Write to** puts the results into a mod at each texture's game path (the
mod folder or archive picked as **Copy to Mod…** does), into a folder, or,
for one texture you can edit, into the texture itself as an unsaved edit of
its preview (Ctrl+Z steps back, Ctrl+S writes). After Convert the dialog
shows the first texture before and after, with a slider that wipes between
the two and zoom to fit, 100% and 200%. The dialog warns that each 2× step
makes a texture four times the memory, in the game and in a map's texture
budget.

## AI agents

An AI agent helping with your mod, such as GitHub Copilot's agent mode in VS
Code or Claude Code beside it, otherwise sees only raw INI text and archives
it cannot open. bigFS gives it **tools** that ask bigFS what it already
knows, answered in the load order of a workspace folder the way the game
resolves it, and short **guides** to common modding tasks that tell the agent
which tool to use at each step.

**In VS Code**, open the Chat view in agent mode and enable the bigFS tools in
the tool picker; the agent calls them when a question needs them, or you name
one with `#`, such as `#bigfsFindDefinition`. **Outside VS Code**, turn on
`bigfs.agentServer.enabled` and run **bigFS: Copy Agent Server Command for
Claude Code**: it copies a `claude mcp add …` command to run once in a
terminal, after which Claude Code reaches the tools that read while this VS
Code window is open, and also the tools that write once you turn on
`bigfs.agentServer.allowWrites`. The server keeps its port per workspace and
its token in VS Code's secret storage, so the command keeps working after a
restart. Codex, Cursor's agent and other MCP clients connect to the same
address (`http://127.0.0.1:<port>/mcp`, header `Authorization: Bearer
<token>`).

The terminals of the window also get the address and token as
`BIGFS_MCP_URL` and `BIGFS_MCP_TOKEN`. The message after the copy offers
**Copy .mcp.json Entry**, an entry for a project's `.mcp.json` that names
only these variables, so it holds no token and no path and can be committed;
an agent started from such a terminal reaches this window. Open a new
terminal after the server starts or its token changes. **bigFS: Rotate Agent
Server Token** replaces the token; clients set up with the old one must be
set up again.

Over the agent server bigFS offers more than the tools, all read once
without a tool call:

- **Resources**, which Claude Code attaches with `@`: `bigfs://workspace`
  (folders, load orders, write targets), `bigfs://definition/<kind>/<name>`
  (the winning block), `bigfs://object/<name>` (the object's overview),
  `bigfs://schema/<block>` (the fields a block takes) and
  `bigfs://file/<game path>` (a text file as the game sees it). Each answers
  what the tool of the same question answers.
- **Prompts**, the workflow entry points, which Claude Code offers as
  commands: `/bigfs:add-unit`, `/bigfs:new-hero`, `/bigfs:add-upgrade`,
  `/bigfs:fix-problem`, `/bigfs:review-mod` and `/bigfs:package-mod`.
- **Skills**, the modding guides of bigFS's agent kit, served through MCP's
  Skills extension, which Claude Code loads when a task needs them. Nothing
  is written into your mod for this, and they always match the bigFS
  version.

| Tool | What it answers |
| --- | --- |
| `bigfs_describeWorkspace` | The folders, their games and load orders, the language, whether the INI index is ready |
| `bigfs_findDefinition` | Where a definition is written, which copy wins, which it shadows and which sit in files the game replaces; `names` looks up several at once |
| `bigfs_listDefinitions` | The names of one kind of definition, filtered |
| `bigfs_readDefinition` | The block the game loads, or an object composed with every parent; `names` reads several at once, `fields` keeps only the fields and blocks asked for |
| `bigfs_findReferences` | Every line that names a definition or uses a macro; `names` looks up several at once |
| `bigfs_describeSchema` | Which blocks, fields and module types are legal, with value types and enum values |
| `bigfs_checkIni` | A file's grammar problems and the names it uses that nothing defines; `paths` checks several at once |
| `bigfs_checkMod` | Whether a mod will load: a verdict, then what stops it first: INI grammar problems, names nothing defines, definitions written twice, string labels the string table lacks, models, textures and sounds nothing holds (with the asset check on), the map check of its maps and its files another layer shadows; paged |
| `bigfs_readGameFile` | A text file as the game sees it, from the copy that wins |
| `bigfs_listGameFiles` | The files in a folder or matching a pattern, or an archive's entries |
| `bigfs_lookupString` | The game text of a label, or labels by their text |
| `bigfs_setStrings` | **Writes:** adds or changes game text labels in the `.str` table the game reads (`data/lotr.str` unless another is named), in every language the mod has a table for or the one asked; a mod without its own table gets the whole table the game loads copied in first, where it replaces the game's. Each label is read back as the game reads it |
| `bigfs_describeAsset` | One asset, compactly: a model's meshes, sub-objects, attach and fire bones, textures (missing ones marked), animations and size; a texture's size, format, alpha, mip levels and the models drawing it; an effect's FX list, particle systems and their textures; an audio event's files, found or missing (nothing is played); a WND layout's window tree with names, rectangles, text labels, callbacks and images; an APT movie's screen, root placements by depth, edit texts with the string each `$KEY` shows, buttons, frame labels, exports, imports and textures. For both, `view=connections` adds where everything resolves (text keys, images and MappedImages, imports, fonts, engine calls, externs and surfaces, loaded layouts, gotos, callbacks and their roles, the movies loading a layout); `view=text` prints a movie's text form. `detail` and paging |
| `bigfs_renderPreview` | A small picture of a texture, or of a map from above, for the agent to look at. Only with `bigfs.agent.previewImages` on (off by default): the picture is game or mod art sent to the agent's model provider. Models are not drawn |
| `bigfs_getGuide` | One of bigFS's modding skills (below), for an agent that does not load skills itself |
| `bigfs_describeObject` | An object as the object graph reads it: its Overview values, each with its field, the parent it is inherited from, its macro and the upgrades that change it; its lineage; its graph. `field=` says where one value comes from and which copy the game uses; `view=compare` lists every field two objects, composed with their parents, write differently |
| `bigfs_editObject` | **Writes:** the object graph's own actions: add an upgrade, add an ability (power, button, module, text, optionally a boost to nearby allies), copy a definition into the mod under a new name (optionally rewiring the object to it), make the own version of a game file, rename a definition with its references, create a new definition; and a command set's slots: place, move or remove a button |
| `bigfs_inspectMap` | A map's summary (size, players and starts, objects, waypoints, areas, water, roads, scripts) and the **Map check**, the debug view's checks on request |
| `bigfs_describeMapGenerator` | The generator's map types, biomes, presets (yours too) and settings with their ranges, or the generation catalogue: how each terrain type and template is classified, with confidence and evidence |
| `bigfs_generateMap` | **Writes:** generates a map from settings or a preset, seeded, into your mod folder or mod archive at New Map's paths (the map, `map.str` and its preview), never over a map |
| `bigfs_writeTargets` | The mod folders and mod archives the tools may write into, and which one is kept; can keep another |
| `bigfs_copyToMod` | **Writes:** copies the files the game loads (or a folder of them) into your mod folder or mod archive, as **Copy to Mod…** does, never over a file |
| `bigfs_newObject` | **Writes:** runs **New Unit, Hero or Building…** with the agent's answers, then `changes` edits the new object in the same call (fields, blocks; in a ChildObject a module it inherits is copied in first) |
| `bigfs_editIni` | **Writes:** edits INI definitions by name and block path (`Body`, `Behavior ModuleTag_Heal`, `WeaponSet[2]`): set or remove fields, add, replace or remove blocks, add or remove definitions, up to 50 edits in one call. A definition the mod does not hold is copied in first: its whole file, at the same path, where it replaces the game's copy. One editor change, so Ctrl+Z undoes it, inside a mod `.big` too |
| `bigfs_editApt` | **Writes:** edits an APT movie through the APT editor's own edits, addressed by character id, timeline, frame, depth and label (text and `$KEY`s, placements, button pictures, frame labels, motion, `.const` items), or by exact replacements in its text form (scripts and anything else). Read back and integrity-checked; refused with nothing written when it would break the movie. A movie the game ships is copied into the mod first with its `.const`, `.dat`, geometry and textures |
| `bigfs_editWnd` | **Writes:** edits a WND layout by window name: set or remove fields (checked against the keys, window types and flags the engine reads), move a window with its children, replace, add or remove windows. Parsed again; refused when the layout would not read. A layout the game ships is copied into the mod first |
| `bigfs_package` | What **Package Mod…** would pack (files, size, what overrides the game and which base archives it beats, what is new, what the game keeps because a base archive sorts first, what is left out), the mod compared with the base game file by file, and **writes** the archive beside the mod folder (never into a game install, never over a file) |
| `bigfs_assetCatalogue` | Whether `asset.dat` lists the mod's models and textures as they are (missing, stale, listed in vain), and **writes** the mod folder's synced `asset.dat` as **Sync with Assets…** does |
| `bigfs_revertChange` | **Writes:** takes back a change a writing tool made this session, by the change id its answer named: files it created are deleted, files it changed get their text back; refused when a file changed since, unless forced |

The tools that write take `dryRun`, which lists every file they would create
or change, with the diff of each INI change, and writes nothing, so an agent
can show you the plan first. A real run asks you, listing the files and the
diff, and writes only into a mod folder or a mod archive: never into a game
install or an archive the game ships, and never over a file. Each answer ends
with the check of the INI files it wrote, listing only the problems the write
brought in, and the id of the change, which `bigfs_revertChange` takes back:
the agent needs no second call to check its work, and a copy or a generated
map, which editor undo cannot take back, can still be reverted. They write
into the place kept for the workspace, the one the object graph writes into,
unless the agent names another. Over the agent
server they are offered only with `bigfs.agentServer.allowWrites` on;
`bigfs_package` and `bigfs_assetCatalogue` answer their reading actions (plan,
compare, check) and dry runs without it. Each
real write an agent outside VS Code makes then waits for you in VS Code: a
dialog shows the plan with every file it creates or changes, **Allow** runs
it, and **Review Changes**, where the plan carries the new text, opens each
file beside what it holds now before you decide. Closing the dialog writes
nothing and tells the agent so. With `bigfs.agentServer.confirmWrites` set
to `client` only the agent's own approval is asked, which an agent in an
automatic mode may skip.

While a call waits, for the INI index of a large install or a map being
generated, a client that asks for progress hears what it is waiting for, and
stopping the call in the agent stops it in bigFS.

The tools appear in the tool picker once bigFS has found an archive in the
workspace (a game install, or a mod with its game), so a workspace with no mod
or game open pays nothing for their descriptions. While the INI index is still
loading, a tool's progress line says so.

**Privacy.** Tool results are text from your mod and from the game's files
(definitions, file contents, string text, folder paths). The agent sends them
to whichever model provider it uses, as it does with any file it reads.
Pictures go only with `bigfs.agent.previewImages` on. The
agent server is off until you turn it on, listens on this computer only
(`127.0.0.1`) and answers only requests carrying its token.

### Skills and agents for modding

bigFS ships an agent kit: short **skills** that tell an agent how a BFME mod
is put together and which bigFS tool to call at each step, a few
**subagents** and **prompts**. The skills are `bigfs-modding` (start here),
`sage-ini`, `new-unit`, `upgrades-and-abilities`, `strings`, `art-hookup`,
`fx-and-audio`, `maps`, `ui-wnd-apt`, `package-and-test` and `debug-mod`.
Each carries the same rules: never write the game install, never copy game
files out for others, plan before writing, check the mod before calling a
change done, and leave launching the game and playing sound to you.

**GitHub Copilot in VS Code** gets the skills, a **bigfs-modder** agent and
short instructions straight from bigFS, without any file in your mod, in a
workspace that holds a mod or a game install. They update with bigFS.

### Set up AI agents for a mod

**bigFS: Set Up AI Agents for This Mod…** writes the kit's files into a mod
folder, for agents that read them from the folder or for a team sharing the
mod in version control. Nothing is written until you run it. Pick what to
set up:

- **Claude Code**: its project instructions file (a marked section that
  imports `AGENTS.md`), `AGENTS.md`, the skills and the `mod-reviewer` and
  `asset-scout` subagents in its project folder, and a `bigfs` entry in
  `.mcp.json`. The entry reads the server's address and token from
  `BIGFS_MCP_URL` and `BIGFS_MCP_TOKEN`, so no secret lands in the file.
- **Codex, Grok Build and other agents**: `AGENTS.md` and the skills in
  `.agents/skills`.
- **Keep Claude Code out of the game folders**: deny rules on editing the
  game installs bigFS knows, in Claude Code's personal local settings file,
  which is added to `.gitignore` in a git repository. A game folder that
  holds the mod folder gets no rule, since it would lock the mod as well.

Running the command again, or after a bigFS update, replaces only the files
bigFS wrote and nobody changed since (`.bigfs/agent-kit.json` records them).
A file you edited stays as it is and the new version is written beside it as
`<file>.bigfs-new`; **Compare** in the summary opens the two side by side.
In `AGENTS.md` and Claude Code's instructions file only the section between the `bigfs:begin`
and `bigfs:end` markers belongs to bigFS, and in `.mcp.json` and the
settings file only bigFS's own entries are touched.

## Game language

bigFS shows game text from the string table of one language, picked from the
`lang` archives of the install. With one language installed it uses that;
with several it asks once per workspace. Only the languages the games ship
count, so a mod's own `lang` archive is not offered unless `bigfs.language`
names it, as for a fan translation. **bigFS: Choose Game Language…** or
`bigfs.language` changes it, and hovers, APT movies and layout previews
follow at once.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `bigfs.baseGameFolder`, `bigfs.underlyingGameFolder` | empty | The game installs your mod builds on |
| `bigfs.moddingGame` | `auto` | The game you are modding: `rotwk` or `bfme2` files from its installs show your mod's assets |
| `bigfs.folderGame` | `auto` | Per folder: whether a mod is for `bfme2` or `rotwk` |
| `bigfs.language` | `auto` | Language of the game text |
| `bigfs.game.executable`, `bigfs.game.arguments` | empty | What Launch Game with Mod starts |
| `bigfs.explorer.view` | `archives` | One tree per archive, or the merged `game` view |
| `bigfs.protectGameArchives` | `true` | Keep a game's own archives read-only wherever a game is installed (user settings only) |
| `bigfs.ini.game` | `rotwk` | INI grammar: `rotwk`, `bfme2` or `bfme1` |
| `bigfs.ini.checkReferences`, `bigfs.ini.checkAssets`, `bigfs.ini.checkStrings` | `auto` | Report undefined references, missing files and missing game text |
| `bigfs.ffmpegPath`, `bigfs.vp6.keyFrameSeconds` | empty, `2` | VP6 conversion |
| `bigfs.agentServer.enabled` | `false` | Serve the agent tools that read to agents outside VS Code, on this computer only |
| `bigfs.agentServer.allowWrites` | `false` | Also serve the agent tools that write, into mod folders and mod archives only |
| `bigfs.agentServer.confirmWrites` | `editor` | Who confirms a write over the agent server: VS Code (`editor`) or only the agent (`client`) |
| `bigfs.agent.previewImages` | `false` | Let `bigfs_renderPreview` send the agent pictures of textures and maps; the pictures go to the agent's model provider |
| `bigfs.playground.map` | Fords of Isen II | The map **Open on Map** opens: a game path or a `.map` file |
| `bigfs.map.objectLimits` | the engine's limits | The soft and hard limits the **Map check** holds a map's objects, trees, shrubs, props, their models, road segments, waypoints and script lists to |
| `bigfs.modelBridge.blenderPath` | empty | The Blender **Edit Model…** offers and starts; empty looks on the PATH, in Blender's install folders and in the registry |
| `bigfs.modelBridge.programCommand` | empty | A command line **Edit Model…** offers as **Configured command**, `{glb}` standing for the converted model |
| `bigfs.imageBridge.defaultEditor` | empty | The image editor **Edit Image…** opens images in without asking: `photoshop`, `gimp`, `paintdotnet`, `krita`, `affinityPhoto` or a program's path |
| `bigfs.imageBridge.ddsEditFormat` | `png` | The format a DDS is handed to the editor in: `png` or `tga`, both lossless |
| `bigfs.imageBridge.openDdsDirectly` | empty | The editors that get a DDS as it is: `photoshop`, `gimp`, `paintdotnet` |

Every command is in the Command Palette under **bigFS:**, or on the context
menu of the row, file or editor it acts on.

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE). Parts are ported from
[mint](https://github.com/max-bronner/mint); see `THIRD-PARTY-NOTICES.md`
for third-party code.
