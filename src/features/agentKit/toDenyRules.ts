export const toDenyRules = (gameFolders: readonly string[], modFolder: string): { rules: string[]; skipped: string[] } => {
  const toPosix = (folder: string) =>
    folder
      .replace(/\\/g, '/')
      .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
      .replace(/\/+$/, '');
  const mod = `${toPosix(modFolder).toLowerCase()}/`;
  const skipped = gameFolders.filter((folder) => mod.startsWith(`${toPosix(folder).toLowerCase()}/`));
  const rules = gameFolders
    .filter((folder) => !skipped.includes(folder))
    .flatMap((folder) => {
      const posix = toPosix(folder);

      return [`Edit(/${posix}/**)`, `Write(/${posix}/**)`];
    });

  return { rules: [...new Set(rules)], skipped };
};
