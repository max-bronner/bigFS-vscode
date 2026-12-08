# Add or change game text

1. Find how the game writes a similar label: `bigfs_lookupString` with an existing label (from a `DisplayName` or `TextLabel` value you read with `bigfs_readDefinition`). The answer names the string table file and line.
2. `bigfs_describeWorkspace` shows the game language the text is read in. Text exists per language; a mod that changes text for one language leaves the others as they were.
3. Copy that string table into the mod with `bigfs_copyToMod` (its game path from step 1), unless the mod already has it loose.
4. Add a record for each new label in the same notation as the records around it: the label on its own line, the text in double quotes on the next, and END. Keep the label's prefix the same as similar labels.
5. Point the definition at the label (`DisplayName`, `TextLabel`, `Description` and similar fields).
6. Confirm with `bigfs_lookupString` on the new label, and run `bigfs_checkIni` on the INI files that use it.
7. The user can open a string table as a table with **bigFS: Open as Table**, and convert between .str and .csf with **bigFS: Convert String Table (.str ⇄ .csf)** when they need the other format. **bigFS: Check Translations** lists the labels each language lacks.
