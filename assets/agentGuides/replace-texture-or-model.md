# Replace or add a texture or a model

1. Find the file: `bigfs_listGameFiles` with a glob of its name ("*name*.dds", "*name*.w3d"); for an object's model, `bigfs_readDefinition` effective=true shows the `Model` lines of its draw module.
2. To replace a file, put the new one at the same game path in the mod. Start from the game's copy with `bigfs_copyToMod` when the user wants to edit it, or let the user drop their own file at that path.
3. Textures and models are binary: the user edits them in their own tools. bigFS converts a PNG to a game texture (**bigFS: Convert to Game Texture…**) and replaces a texture inside a writable archive (**bigFS: Replace with PNG…**); ask the user to run these.
4. To add a model rather than replace one, give it a new file name and point the object's draw module at it: copy the object's file into the mod, then change the `Model` line of the right `ModelConditionState` (check the module's legal blocks with `bigfs_describeSchema` module= the draw module type). Animations are named the same way in `AnimationState` blocks.
5. Interface pictures (buttons, portraits) are `MappedImage` definitions: a `Texture` and the `Coords` of a region in it. Find one with `bigfs_findDefinition`, and its uses with `bigfs_findReferences`. The user can edit a region with **bigFS: Edit MappedImage Region in Texture**.
6. An install's asset.dat catalogue describes the files the game loads; after adding art the user runs **bigFS: Sync with Assets…**, which writes an updated catalogue into the mod folder.
7. `bigfs_checkIni` on the changed INI reports model and texture names nothing holds when the asset check is on.
