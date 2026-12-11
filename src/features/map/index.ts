import { Uri, window, type ExtensionContext, l10n } from 'vscode';
import { registerCommand } from '../../platform/commands';
import type { Services } from '../../services/createServices';
import { copyMapToWorkspace } from './copyMapToWorkspace';
import { MAP_VIEW_TYPE, MapEditorProvider } from './mapEditorProvider';
import { readGivenMapTarget } from './newMap';
import { createMapCacheSources } from '../../services/map/newMapCache';
import { registerOpenOnMap } from './openOnMap';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';
import { provideRetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';

export const registerMap = (
  context: ExtensionContext,
  { iniIndex, iniDocuments, locator, archives, gameView, mapReaders, textureOverrides }: Services,
): void => {
  provideRetailUsageTable(() => readRetailUsageFile(context.extensionPath));
  const provider = new MapEditorProvider(iniIndex, iniDocuments, locator, context.extensionUri, context.globalState, {
    findGameFolder: (game) => {
      const sources = archives.getSources();
      const found =
        sources.find((source) => source.kind === 'mod' && !source.external && source.game === game) ??
        sources.find((source) => source.kind === game);

      return found?.baseUri;
    },
    readers: mapReaders,
    workspaceState: context.workspaceState,
    terrainImport: { archives, gameView, index: iniIndex, targets: createWriteTargetStore(context.workspaceState) },
    textureOverrides,
  });
  const saving = { archives, workspaceState: context.workspaceState, mapCache: createMapCacheSources(archives, gameView) };

  void provider.openPendingMap(archives).catch(() => undefined);

  context.subscriptions.push(
    MapEditorProvider.register(provider),
    registerOpenOnMap(provider, locator, iniIndex),
    registerCommand('bigfs.map.toggleInfoPanel', () => provider.toggleLayout('info')),
    registerCommand('bigfs.map.toggleObjectsPanel', () => provider.toggleLayout('objects')),
    registerCommand('bigfs.map.toggleOverlays', () => provider.toggleLayout('overlays')),
    registerCommand('bigfs.map.toggleImmersive', () => provider.toggleLayout('immersive')),
    registerCommand('bigfs.map.copyToWorkspace', async (given?: unknown) => {
      const source = given instanceof Uri ? given : provider.getActiveMapUri();

      if (!source) {
        void window.showErrorMessage(l10n.t('Open a map in the map editor to copy it into the workspace.'));
        return;
      }
      await copyMapToWorkspace(source, MAP_VIEW_TYPE, (uri) => archives.isReadOnlyUri(uri));
    }),
    registerCommand('bigfs.map.newMap', () => provider.openNewMap(false)),
    registerCommand('bigfs.map.generateMap', (given?: { settings?: unknown }) =>
      provider.openNewMap(true, given?.settings && typeof given.settings === 'object' ? given.settings : undefined),
    ),
    registerCommand('bigfs.map.saveMapTo', (given?: unknown, target?: unknown) =>
      provider.saveMapTo(given instanceof Uri ? given : provider.getActiveMapUri(), saving, readGivenMapTarget(target)),
    ),
  );
};
