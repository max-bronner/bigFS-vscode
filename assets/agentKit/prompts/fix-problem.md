---
name: fix-problem
description: Find and fix the cause of a problem seen in game or in bigFS, one check at a time.
arguments:
  - name: problem
    description: What goes wrong, where, and since which change
    required: true
---

Find the cause of this problem in the mod: {{problem}}

Follow the debug-mod skill: one bigfs call per step, saying what each answer rules out. When the
cause is found, show me the fix as a dry run, apply it, run `bigfs_checkMod`, and tell me what to
test in game to confirm it is gone.
