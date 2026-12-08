# Add a sound

1. Find a similar sound: `bigfs_listDefinitions` kind=AudioEvent with a filter, then `bigfs_readDefinition` on it. Its `Sounds` field lists the sound files it picks from, by name; `bigfs_describeSchema` block="AudioEvent" lists the other fields (`Volume`, `Priority`, `Control` and more).
2. Find where it is used: `bigfs_findReferences` on the event (object fields such as `VoiceSelect`, `VoiceAttack`, the `UnitSpecificSounds` block, or FX).
3. Find where its files live: `bigfs_listGameFiles` with a glob of a file name from `Sounds` ("*name*"). The user puts the new sound files into the mod at a matching game path.
4. Copy the file holding the audio events into the mod with `bigfs_copyToMod`, then add a new `AudioEvent` with a new name and `Sounds` naming the new files.
5. Point the object at it: change the field found in step 2 in the mod's copy of the object's file.
6. `bigfs_checkIni` on both files. The user can listen with **bigFS: Play Audio Event**; bigFS plays nothing by itself.
