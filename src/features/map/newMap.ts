import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { buildNewMap, checkMapName, type BaseTexture } from '../../formats/map/mapBuilder';
import type { MapFile } from '../../formats/map/mapFile';
import { checkBaseSetup, planSetupStarts, readBaseSetup, type BaseSetup } from '../../game/mapgen/baseSetup';
import { showErrorWithActions } from '../../platform/errorActions';
import { listSkirmishFactions, readFactionSides, type MapCheckFactSources } from '../../services/map/mapCheckFacts';
import type { ModTarget } from '../../services/archives/modTargets';
import type { MapCacheSources } from '../../services/map/newMapCache';
import { writeNewMap, type MapTargetArchives, type NewMapFiles, type OverwriteChecks, type SavedMap } from '../../services/map/writeNewMap';
import { LAST_MAP_TARGET_KEY, MAP_CACHE_CHOICE_KEY, askMapTarget, askReplace, readMapCacheChoice } from './mapTarget';
import { resolveClassWidth, type TerrainTextureSources } from '../../game/terrain/resolveClassWidth';

export const BASE_SETUP_KEY = 'bigfs.map.baseSetup';

export interface BlankMapSources {
  terrain: TerrainTextureSources;
  facts: MapCheckFactSources;
  listTerrainTypes(): string[];
}

const FALLBACK_CLASS_WIDTH = 4;

const MAX_GRASS_TRIES = 40;

const FALLBACK_TEXTURE = 'GrassLight';

export const UNINDEXED_SOURCES: BlankMapSources = {
  terrain: { readTerrainBlock: async () => undefined, readFile: async () => undefined },
  facts: {
    readObject: async () => undefined,
    readPlayerTemplate: async () => undefined,
    listPlayerTemplates: () => [],
    listObjectNames: () => [],
    readGameData: async () => undefined,
    findMacro: () => undefined,
  },
  listTerrainTypes: () => [],
};

export const readStoredSetup = (state: vscode.Memento): BaseSetup => readBaseSetup(state.get<unknown>(BASE_SETUP_KEY));

export const createUntitledMapUri = (isTaken: (uri: vscode.Uri) => boolean): vscode.Uri => {
  for (let n = 1; ; n++) {
    const uri = vscode.Uri.from({ scheme: 'untitled', path: `Untitled-${n}.map` });

    if (!isTaken(uri)) {
      return uri;
    }
  }
};

export const resolveBaseTexture = async (setup: BaseSetup, sources: BlankMapSources): Promise<BaseTexture> => {
  const names = sources.listTerrainTypes();
  const width = (name: string) => resolveClassWidth(name, sources.terrain).catch(() => undefined);

  if (setup.baseTexture) {
    const named = names.find((name) => name.toLowerCase() === setup.baseTexture.toLowerCase()) ?? setup.baseTexture;

    return { name: named, width: (await width(named)) ?? FALLBACK_CLASS_WIDTH };
  }
  for (const name of names.filter((candidate) => /grass/i.test(candidate)).slice(0, MAX_GRASS_TRIES)) {
    const found = await width(name);

    if (found) {
      return { name, width: found };
    }
  }
  const name = names.find((candidate) => /grass/i.test(candidate)) ?? names[0] ?? FALLBACK_TEXTURE;

  return { name, width: (await width(name)) ?? FALLBACK_CLASS_WIDTH };
};

export const buildBlankMap = async (setup: BaseSetup, sources: BlankMapSources, mapName = 'Map:Untitled'): Promise<Uint8Array> => {
  const { refusal } = checkBaseSetup(setup);

  if (refusal) {
    throw new Error(refusal);
  }
  const factions = setup.players >= 2 ? await listSkirmishFactions(sources.facts).catch(() => []) : [];
  const factionSides = await readFactionSides(sources.facts, [...factions.map((faction) => faction.faction), 'FactionCivilian', 'FactionNeutral']).catch(
    () => new Map<string, string>(),
  );

  return buildNewMap({
    width: setup.width,
    height: setup.length,
    border: setup.border,
    baseTexture: await resolveBaseTexture(setup, sources),
    baseHeight: setup.baseHeight,
    players: setup.players,
    weather: setup.weather,
    mapName,
    factions,
    factionSides,
    starts: planSetupStarts(setup),
  });
};

export const askMapName = async (title: string, value: string): Promise<string | undefined> =>
  (
    await vscode.window.showInputBox({
      title,
      prompt: vscode.l10n.t('The map\'s name, which its folder and file take and the skirmish list shows'),
      value,
      placeHolder: vscode.l10n.t('My Map'),
      validateInput: (text) => checkMapName(text),
    })
  )?.trim();

export interface SaveMapSources {
  archives: MapTargetArchives;
  workspaceState: vscode.Memento;
  mapCache?: MapCacheSources;
  onMapCacheChoice?(addToMapCache: boolean): void;
  closeEditors?(uri: vscode.Uri): Promise<boolean>;
}

export interface GivenMapTarget {
  name: string;
  target: ModTarget;
  addToMapCache?: boolean;
}

export const readGivenMapTarget = (value: unknown): GivenMapTarget | undefined => {
  const given = (value && typeof value === 'object' ? value : {}) as { name?: unknown; target?: { kind?: unknown; fsPath?: unknown }; addToMapCache?: unknown };
  const name = typeof given.name === 'string' ? given.name.trim() : '';
  const { kind, fsPath } = given.target ?? {};

  return name && !checkMapName(name) && (kind === 'folder' || kind === 'archive') && typeof fsPath === 'string' && fsPath
    ? { name, target: { kind, fsPath }, addToMapCache: given.addToMapCache !== false }
    : undefined;
};

export type MapForName = (name: string) => { bytes: Uint8Array; map: MapFile };

export const saveMapToTarget = async (
  title: string,
  suggestedName: string,
  forName: MapForName,
  { hasPreview, mapIni }: Pick<NewMapFiles, 'hasPreview' | 'mapIni'>,
  sources: SaveMapSources,
  given?: GivenMapTarget,
): Promise<SavedMap | undefined> => {
  const name = given?.name ?? (await askMapName(title, suggestedName));

  if (!name) {
    return undefined;
  }
  let choice = given && { target: given.target, addToMapCache: given.addToMapCache ?? true };

  try {
    if (!choice) {
      const stored = readMapCacheChoice(sources.workspaceState);

      choice = await askMapTarget(title, sources.archives, sources.workspaceState.get<ModTarget>(LAST_MAP_TARGET_KEY), stored);
      if (choice && choice.addToMapCache !== stored) {
        await sources.workspaceState.update(MAP_CACHE_CHOICE_KEY, choice.addToMapCache);
        sources.onMapCacheChoice?.(choice.addToMapCache);
      }
    }
  } catch (error) {
    await showErrorWithActions(vscode.l10n.t('The map was not saved: {0}', describeError(error)), error);
    return undefined;
  }
  if (!choice) {
    return undefined;
  }
  const chosen = choice.target;
  const cache = choice.addToMapCache && sources.mapCache ? { sources: sources.mapCache, time: Date.now() } : undefined;
  const checks: OverwriteChecks = {
    confirmReplace: given ? async () => true : askReplace,
    closeEditors: sources.closeEditors,
  };
  const write = () => writeNewMap(chosen, { name, ...forName(name), hasPreview, mapIni, cache }, sources.archives, checks);

  try {
    const saved = await write();

    if (saved) {
      await sources.workspaceState.update(LAST_MAP_TARGET_KEY, chosen);
    }
    if (saved?.cacheWarning) {
      void vscode.window.showWarningMessage(saved.cacheWarning);
    }
    return saved;
  } catch (error) {
    await showErrorWithActions(vscode.l10n.t('The map was not saved: {0}', describeError(error)), error, write);
    return undefined;
  }
};

export const suggestMapName = (map: MapFile): string => {
  const value = map.worldInfo?.entries.find((entry) => entry.key === 'mapName')?.value;
  const key = value?.type === 'string' ? String(value.value).replace(/^Map:/i, '') : '';

  return key && key !== 'Untitled' && !checkMapName(key) ? key : vscode.l10n.t('My Map');
};
