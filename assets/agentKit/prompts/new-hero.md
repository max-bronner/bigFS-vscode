---
name: new-hero
description: Add a new hero with its abilities, buttons and upgrades, checked before you test it
arguments:
  - name: hero
    description: Who the hero is, how they fight and which abilities they have
    required: true
  - name: faction
    description: The faction that recruits the hero
    required: false
---
Add this hero to the mod: {{hero}}
Faction, if given: {{faction}}

Follow the new-unit and upgrades-and-abilities skills if you have them, else read `bigfs_getGuide` topics new-unit-or-hero and upgrade-and-button.

1. `bigfs_describeWorkspace`: note the mod folder; write only there.
2. Read an existing hero of that faction with `bigfs_describeObject` view=all, and follow its `SpecialPower`, `CommandSet` and upgrade references with `bigfs_findDefinition`.
3. Plan with `bigfs_newObject` dryRun=true, show me the plan, then run it; add abilities and buttons with `bigfs_editObject`.
4. Look every field up with `bigfs_describeSchema`; never guess one.
5. Each bigFS write checks the files it touched; fix what it reports. At the end run `bigfs_checkMod` and fix every error. Then tell me what to test in the game.
