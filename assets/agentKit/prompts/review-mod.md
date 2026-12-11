---
name: review-mod
description: Check the whole mod and review its changes against the game, without changing anything.
arguments: []
---

Review the mod without changing any file. Run `bigfs_checkMod`, then check that each definition
the mod adds or changes is the copy the game uses (`bigfs_findDefinition`) and is reachable in
game (a button, a command set or a field naming it). Answer with a verdict and each finding as
file:line, the problem and the fix.
