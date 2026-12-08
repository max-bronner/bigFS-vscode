# Add a new unit, hero or building

1. `bigfs_describeWorkspace`: note the mod folder and its load order. Work in the mod folder only.
2. Pick the nearest existing object to start from: `bigfs_listDefinitions` kind=Object with a filter (a faction or a role), then `bigfs_readDefinition` with effective=true on the candidates. A unit of the same faction and role carries the right modules, sounds and buttons.
3. Find what builds it: `bigfs_findReferences` on the object. A `CommandButton` naming it is its build button; `bigfs_findReferences` on that button gives the `CommandSet` that holds it.
4. Create the object with `bigfs_newObject`: source, the new name (one word), mode "inherit" (a `ChildObject` that writes only what differs, best for a variant) or "copy" (a full independent `Object`), the name players see, and the command set from step 3. The user confirms the list of files first. The tool writes the object, a copy of the build button in the set, and the new text; it returns what is left to do by hand, because game files are never changed.
5. Do what is left. When a file to change comes from the game, copy it into the mod with `bigfs_copyToMod` first, then edit the copy.
6. Make it different: edit the new definition. Look up legal fields with `bigfs_describeSchema` (block="Object", or module= the module type) and copy the way existing objects write them. Typical changes: `DisplayName`, `BuildCost`, `BuildTime`, the `Body` module's `MaxHealth`, `WeaponSet` lines naming other `Weapon` definitions, `SelectPortrait` and the button's `ButtonImage`.
7. A hero usually also has abilities through `SpecialPower` definitions, their buttons in its own `CommandSet`, and upgrade modules. Read an existing hero with effective=true and follow each reference with `bigfs_findDefinition`.
8. Check every file you changed with `bigfs_checkIni`, then `bigfs_readDefinition` effective=true on the new object.
9. To try it, follow the package-and-launch guide. The user can also open the object with **bigFS: Show Effective Definition** and preview it in the editor.
