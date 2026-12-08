# Check, package and launch a mod

1. Check every INI file the mod changed with `bigfs_checkIni`, and fix every error; warnings name keywords the grammar does not know.
2. See what the mod overrides: `bigfs_listGameFiles` with folder set to the mod shows each file's winning copy. The user can run **bigFS: Compare with Base Game** for a file-by-file diff against the unmodded game.
3. Packaging is done by the user: **bigFS: Package Mod…** reports what the archive will override, add and be shadowed by, then packs the mod folder into one `.big`; **bigFS: Pack into BIG Archive…** packs a folder as it is. Archive names that sort early win over the game's archives; the report says whether each file wins.
4. If the mod adds art, the user runs **bigFS: Sync with Assets…**, which writes an updated asset.dat catalogue into the mod folder.
5. Launching is done by the user: **bigFS: Launch Game with Mod** starts the game with -mod on the mod folder (the bigfs.game.executable and bigfs.game.arguments settings choose what starts).
6. Never write into the game install yourself; every tool that writes refuses one.
