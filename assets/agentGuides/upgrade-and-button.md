# Add an upgrade and the button that buys it

Shortest way: `bigfs_editObject` action=addUpgrade with the object, the upgrade's name, the reacting module, cost, time and upgradeType. It writes the `Upgrade`, a `CommandButton` in a free slot of the object's `CommandSet`, the button's text and the module, as the object graph editor does. An object in the game's files needs action=ownFile first. Run it with dryRun=true, show the user the files, then run it, and read the result back with `bigfs_describeObject`. To do it by hand:

1. Find a similar upgrade to copy: `bigfs_listDefinitions` kind=Upgrade with a filter, then `bigfs_readDefinition` on it. `bigfs_describeSchema` block="Upgrade" lists the fields an `Upgrade` takes; check with `bigfs_readDefinition` how existing ones say whether it belongs to the player or to one object.
2. Find its button: `bigfs_findReferences` on that upgrade lists the `CommandButton` that buys it and the modules that react to it (their `TriggeredBy` lines).
3. Copy the files you will change into the mod with `bigfs_copyToMod` (the file holding upgrades, the one holding buttons, the one holding command sets, and the object's file), unless they are already loose in the mod.
4. Write the new `Upgrade` beside the others with a new name, and a new `CommandButton` copied from the found one, its `Upgrade` field naming the new upgrade and its `TextLabel` a new label.
5. Put the button in the `CommandSet` that should show it: a free numbered line in that set. Read the set with `bigfs_readDefinition` to see which numbers are taken.
6. Make objects react: in each object that should change, add a `Behavior` module of an upgrade type (`bigfs_describeSchema` slot="Behavior" lists them; for example `MaxHealthUpgrade`, `WeaponSetUpgrade`, `AttributeModifierUpgrade`, `CommandSetUpgrade`) with `TriggeredBy` naming the new upgrade. `bigfs_describeSchema` module= the type lists its fields. Copy the shape of an existing module of that type.
7. Add the button's text (add-string guide).
8. `bigfs_checkIni` on every changed file; fix what it reports.
