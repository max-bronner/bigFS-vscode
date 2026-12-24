import { join } from 'node:path';
import { provideMapBuildWorker } from '../../services/map/generateMap';
import { Uri, window, type ExtensionContext, l10n } from 'vscode';
import { registerCommand } from '../../platform/commands';
import type { Services } from '../../services/createServices';
import { copyMapToWorkspace } from './copyMapToWorkspace';
import { MAP_VIEW_TYPE, MapEditorProvider } from './mapEditorProvider';
import { readGivenMapTarget } from './newMap';
import { createMapCacheSources } from '../../services/map/newMapCache';
import { registerOpenOnMap } from './openOnMap';
import { walkScripts } from '../../game/mapScripts/scriptNodes';
import { registerScriptTextLanguage } from './scriptTextLanguage';
import { ScriptTextView, describeContainer, readSideName } from './scriptTextView';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';
import { provideRetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';

const chooseScriptText = async (map: Uri | undefined, view: ScriptTextView): Promise<void> => {
  const found = map && view.host.find(map);

  if (!map || !found) {
    void window.showErrorMessage(l10n.t('Open a map in the map editor to see its scripts as text.'));
    return;
  }

  const items: { label: string; path: number[] }[] = [];

  found.snapshot.scripts.forEach((list, slot) => items.push({ label: describeContainer(readSideName(found.snapshot, slot), []), path: [slot] }));
  walkScripts(found.snapshot.scripts, ({ node, path, groups }) => {
    if (node.kind === 'group') {
      items.push({ label: describeContainer(readSideName(found.snapshot, path[0]), [...groups.map((group) => group.name), node.name]), path });
    }
  });
  items.sort((a, b) => a.path[0] - b.path[0]);

  const chosen = await window.showQuickPick(items, { placeHolder: l10n.t('The player or group whose scripts to open as text') });

  if (chosen) {
    await view.open(map, chosen.path);
  }
};

export const registerMap = (
  context: ExtensionContext,
  { iniIndex, iniDocuments, locator, archives, gameView, mapReaders, textureOverrides }: Services,
): void => {
  provideRetailUsageTable(() => readRetailUsageFile(context.extensionPath));
  provideMapBuildWorker(join(context.extensionPath, 'dist', 'mapBuildWorker.mjs'));
  let scriptText: ScriptTextView | undefined;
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
    openScriptText: async (map, path) => scriptText?.open(map, path),
  });
  const saving = { archives, workspaceState: context.workspaceState, mapCache: createMapCacheSources(archives, gameView) };

  void provider.openPendingMap(archives).catch(() => undefined);

  scriptText = new ScriptTextView(provider.getScriptTextHost());

  context.subscriptions.push(
    scriptText,
    registerScriptTextLanguage(scriptText),
    registerCommand('bigfs.map.openScriptText', () => chooseScriptText(provider.getActiveMapUri(), scriptText!)),
    MapEditorProvider.register(provider),
    registerOpenOnMap(provider, locator, iniIndex),
    registerCommand('bigfs.map.toggleInfoPanel', () => provider.toggleLayout('info')),
    registerCommand('bigfs.map.toggleObjectsPanel', () => provider.toggleLayout('objects')),
    registerCommand('bigfs.map.toggleOverlays', () => provider.toggleLayout('overlays')),
    registerCommand('bigfs.map.toggleImmersive', () => provider.toggleLayout('immersive')),
    registerCommand('bigfs.map.openScripts', () => provider.openScripts(false)),
    registerCommand('bigfs.map.findScript', () => provider.openScripts(true)),
    registerCommand('bigfs.map.testScripts', () => provider.openScripts(false, true)),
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
