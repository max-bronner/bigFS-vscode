export interface LegendLoads {
  initFiles: Set<string>;
  initPaths: string[];
  excludePaths: string[];
}

export const LEGEND_GAME_PATHS: readonly string[] = [
  'data/ini/default/subsystemlegendexpansion1.ini',
  'data/ini/default/subsystemlegend.ini',
];

const toGamePath = (written: string): string =>
  written.trim().toLowerCase().split(/[\\/]+/).filter(Boolean).join('/');

export const readLegendLoads = (text: string): LegendLoads => {
  const loads: LegendLoads = { initFiles: new Set(), initPaths: [], excludePaths: [] };
  let isInBlock = false;

  for (const line of text.split(/\r?\n/)) {
    const code = line.replace(/(;|\/\/).*$/, '');
    const [keyword = '', ...rest] = code.trim().split(/[\s=]+/);
    const value = toGamePath(code.includes('=') ? code.slice(code.indexOf('=') + 1) : rest.join(' '));

    if (!isInBlock) {
      isInBlock = keyword === 'LoadSubsystem';
    } else if (keyword === 'End') {
      isInBlock = false;
    } else if (keyword === 'InitFile') {
      loads.initFiles.add(value);
    } else if (keyword === 'InitPath') {
      loads.initPaths.push(value);
    } else if (keyword === 'ExcludePath') {
      loads.excludePaths.push(value);
    }
  }
  return loads;
};

const isAtOrBelow = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

export const findLoadingFolder = (gamePath: string, loads: LegendLoads): string | undefined => {
  const path = gamePath.toLowerCase();

  if (!path.endsWith('.ini') || loads.excludePaths.some((excluded) => isAtOrBelow(path, excluded))) {
    return undefined;
  }
  return loads.initPaths.find((folder) => path.startsWith(`${folder}/`));
};
