---
name: add-upgrade
description: Add an upgrade or a hero ability to the mod, with its button and its effect.
arguments:
  - name: request
    description: The upgrade or ability, what it costs and what it changes
    required: true
  - name: objects
    description: The units, heroes or buildings that get it
    required: false
---

Add this upgrade or ability: {{request}}
For: {{objects}}

Follow the upgrades-and-abilities skill. Read the objects first, dry run and show me the plan,
then write. Finish with `bigfs_checkMod` and what I should test in game.
