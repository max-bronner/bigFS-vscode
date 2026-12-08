export interface LegendEntry {
  name: string;
  initFiles: string[];
  initPaths: string[];
  excludePaths: string[];
}

export const LEGEND_PATHS: readonly string[] = [
  'data/ini/default/subsystemlegendexpansion1.ini',
  'data/ini/default/subsystemlegend.ini',
];

export const normalizeGamePath = (written: string): string =>
  written.trim().toLowerCase().split(/[\\/]+/).filter(Boolean).join('/');

export const readSubsystemLegend = (text: string): LegendEntry[] => {
  const entries: LegendEntry[] = [];
  let entry: LegendEntry | undefined;

  for (const line of text.split(/\r?\n/)) {
    const code = line.replace(/(;|\/\/).*$/, '');
    const [keyword = '', ...rest] = code.trim().split(/[\s=]+/);
    const value = code.includes('=') ? code.slice(code.indexOf('=') + 1) : rest.join(' ');

    if (!entry) {
      if (keyword === 'LoadSubsystem') {
        entry = { name: rest[0] ?? '', initFiles: [], initPaths: [], excludePaths: [] };
      }
    } else if (keyword === 'End') {
      entries.push(entry);
      entry = undefined;
    } else if (keyword === 'InitFile') {
      entry.initFiles.push(normalizeGamePath(value));
    } else if (keyword === 'InitPath') {
      entry.initPaths.push(normalizeGamePath(value));
    } else if (keyword === 'ExcludePath') {
      entry.excludePaths.push(normalizeGamePath(value));
    }
  }
  return entries;
};

const isAtOrBelow = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

export const isLoadedByLegend = (gamePath: string, legend: readonly LegendEntry[]): boolean =>
  legend.some(
    ({ initFiles, initPaths, excludePaths }) =>
      initFiles.includes(gamePath) ||
      (gamePath.endsWith('.ini') &&
        initPaths.some((initPath) => gamePath.startsWith(`${initPath}/`)) &&
        !excludePaths.some((excluded) => isAtOrBelow(gamePath, excluded))),
  );
