import type { Uri } from 'vscode';
import type { AgentToolContext } from './agentTool';
import type { ToolFolder } from './resolveToolFolder';

export type PlaceLoadState = 'loaded' | 'replaced' | 'unloaded';

export type MarkedPlace<T> = T & { state: PlaceLoadState; note?: string };

export const formatFileName = (context: Pick<AgentToolContext, 'describeFile'>, uri: Uri): string => {
  const place = context.describeFile(uri);

  return `${place.gamePath ?? place.address} [${place.container}]`;
};

export const markLoadState = <T extends { uri: Uri }>(
  context: Pick<AgentToolContext, 'describeFile' | 'index'>,
  folder: ToolFolder,
  loaded: readonly T[],
  every: readonly T[],
  keyOf: (place: T) => string,
): MarkedPlace<T>[] => {
  const kept = new Set(loaded.map(keyOf));
  const layerOf = (place: T) => folder.stack.findIndex(({ id }) => id === context.describeFile(place.uri).sourceId);
  const replaced = every
    .filter((place) => !kept.has(keyOf(place)) && layerOf(place) >= 0)
    .sort((a, b) => layerOf(a) - layerOf(b));

  return [
    ...loaded.map((place): MarkedPlace<T> =>
      context.index.isNeverLoaded(place.uri, folder.from)
        ? { ...place, state: 'unloaded', note: 'in a file the game never loads' }
        : { ...place, state: 'loaded' },
    ),
    ...replaced.map((place): MarkedPlace<T> => {
      const by = context.index.findReplacement(place.uri, folder.from);

      return { ...place, state: 'replaced', note: by ? `file replaced by ${formatFileName(context, by)}` : 'in a file the game does not load' };
    }),
  ];
};
