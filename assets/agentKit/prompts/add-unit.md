---
name: add-unit
description: Add a new unit, hero or building to the mod, from a description of what it should be.
arguments:
  - name: request
    description: What to add, for example a faction, a role and how it differs from an existing unit
    required: true
---

Add this to the mod: {{request}}

Follow the new-unit skill (load bigfs-modding first if you have not). Start from the nearest
existing object, dry run `bigfs_newObject` and show me the plan before writing. Finish with
`bigfs_checkMod` and a list of what I should test in game.
