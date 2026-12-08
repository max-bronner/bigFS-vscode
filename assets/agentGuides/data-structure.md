# How BFME game data is put together

A short map of the data a BFME, BFME II or ROTWK mod changes, and which bigfs tool answers each question. Where this guide is vague about a detail of the game, ask a tool rather than guess.

## Files, archives and load order

- The game reads its files through a virtual file system. A file has a game path such as `data/ini/weapon.ini`; the same game path can exist in many places.
- Places are loose files in a folder and entries of `.big` archives. A workspace folder is either a game install or a mod.
- Each folder has a load order: the mod first, then the game it is for; ROTWK sits above BFME II. The first copy of a file in that order is the one the game loads, and the rest are shadowed. A BFME II folder never sees ROTWK's files.
- Inside one folder, loose files beat archives, and archives are read in a fixed order by path. Never reason about which copy wins: `bigfs_findDefinition`, `bigfs_readGameFile` and `bigfs_listGameFiles` say it.
- Change a game file by copying it into the mod with `bigfs_copyToMod` and editing the copy. Never edit the game's own archives; bigFS keeps them read-only.
- `bigfs_describeWorkspace` lists the folders, their games and their load orders.

## INI: definitions and fields

- Most game data is INI under `data/ini`. A file holds definitions: a block keyword, a name, lines of `Field = value`, and End. Blocks nest (a module inside an `Object`, a `ModelConditionState` inside a draw module) and each nested block also closes with End.
- The block keyword is the kind: `Object`, `Weapon`, `Armor`, `Locomotor`, `CommandButton`, `CommandSet`, `Upgrade`, `Science`, `SpecialPower`, `FXList`, `AudioEvent`, `MappedImage` and many more. A name is unique within its kind; across the whole load order the first definition wins.
- Fields that name another definition (a weapon slot naming a `Weapon`, a button naming an `Object`) are references. `bigfs_findReferences` finds them; `bigfs_checkIni` reports names nothing defines.
- `#define NAME value` macros and `#include` lines exist; macro names are usually written in capitals.
- `bigfs_describeSchema` lists which blocks and fields are legal where and what type of value each takes. It never says what a field means: read existing definitions with `bigfs_readDefinition` to see how the game's own data uses a field.

## How an object is composed

- An `Object` is a unit, hero, building or prop. Its lines include its look, cost and stats, and modules: `Body` (health, e.g. `ActiveBody` with `MaxHealth`), `Behavior` (abilities, upgrades, production, death), `Draw` (models and animations, e.g. `W3DScriptedModelDraw`). Module lines read "Slot = ModuleType ModuleTag_name".
- A `ChildObject` names a parent and inherits everything the parent has, adding or replacing what it writes. `ObjectReskin` is similar. `bigfs_readDefinition` with effective=true shows the object as the game composes it.
- Weapons: the object has `WeaponSet` blocks whose lines name `Weapon` definitions per slot, chosen by `Conditions`. Armour works the same through `ArmorSet` and `Armor`.
- Buttons: the object's `CommandSet` field names a `CommandSet`, whose numbered lines each name a `CommandButton`. A button has a `Command` (what it does), names what it acts on (an `Object` to build, an `Upgrade` to buy, a `SpecialPower`), and has its picture in `ButtonImage` and its text in `TextLabel`.
- Upgrades: an `Upgrade` definition is bought through a button. Objects react to it through upgrade modules in `Behavior` slots whose `TriggeredBy` field names the upgrade (for example `MaxHealthUpgrade`, `WeaponSetUpgrade`, `CommandSetUpgrade`, `AttributeModifierUpgrade`).
- Building and production: the object that trains units has a production module (`ProductionUpdate`), and its `CommandSet` holds the buttons that build.

## Objects as the editor reads them

- `bigfs_describeObject` shows an object as bigFS's object graph does: what it is (health, armor, weapons, build cost …), each value's field, the parent it is inherited from, the macro it is written as and the upgrades that change it. field=<Field> says where one value comes from and which copy the game uses.
- Change a definition several objects share by copying it under a new name and pointing this object at the copy (`bigfs_editObject` action=copyDefinition with rewire=true), not by editing the shared one. Rename with action=renameDefinition, which renames every reference bigFS can write.
- Every writing tool takes dryRun=true to list the files first, and writes into the place `bigfs_writeTargets` names as kept.

## Text

- Fields such as `DisplayName` and `TextLabel` hold labels like OBJECT:SomeName or CONTROLBAR:SomeName. The text players see is the record of that label in a string table (`.str`), in the chosen game language.
- `bigfs_lookupString` finds a label's text and the file it is written in, or labels by words of their text.

## Art and audio

- A draw module's `ModelConditionState` blocks name a W3D model with `Model` (the file name without its extension) and `AnimationState` blocks name animations. Models refer to their textures by file name. Pictures for the interface are `MappedImage` definitions that cut a region (`Coords`) out of a `Texture`.
- Sounds are `AudioEvent` definitions whose `Sounds` field lists sound files by name; objects name audio events in fields such as `VoiceSelect` and in `UnitSpecificSounds`.
- Find a file by name with `bigfs_listGameFiles` (a glob such as "*name*"). Models, textures and sounds are binary: bigFS previews them in the editor, the tools only list and copy them.

## Maps

- A map's players are its sides, each with a name and a faction, and its start positions are waypoints named Player_1_Start and on. `bigfs_inspectMap` reads both, counts its objects and runs the map check, which needs the INI index for the object and draw limits.
- `bigfs_describeMapGenerator` lists the map types, biomes, presets and settings `bigfs_generateMap` takes, and with topic=catalogue which terrain types and templates suit what. Generate with dryRun=true first: the answer has the map check of the generated map.

## Where to go next

`bigfs_getGuide` topics: new-unit-or-hero, upgrade-and-button, add-string, replace-texture-or-model, add-sound, package-and-launch.
