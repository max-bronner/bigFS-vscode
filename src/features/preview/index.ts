import { Disposable, RelativePattern, Uri, workspace } from 'vscode';
import type { ExtensionContext } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import { createTextureChangeFeed } from './createTextureChangeFeed';
import type { TextureChangeFeed } from './createTextureChangeFeed';
import type { Services } from '../../services/createServices';
import { createMappedImageRegionKind } from './mappedImageRegionKind';
import { createRuRegionKind } from './ruRegionKind';
import { createRegionDiscovery } from './createRegionDiscovery';
import { createRelatedModelSearch } from './createRelatedModelSearch';
import { createTextureRegions } from './createTextureRegions';
import { PreviewEditorProvider } from './previewEditorProvider';
import type { WatchFile } from './previewEditorProvider';
import { registerEditMappedImageRegion } from './registerEditMappedImageRegion';
import { registerShowRuRegion } from './registerShowRuRegion';
import { registerCompareAssets } from './registerCompareAssets';

const createFileWatch =
  (archives: ArchiveModel): WatchFile =>
  (uri, onChange): Disposable => {
    if (uri.scheme === 'file') {
      const watcher = workspace.createFileSystemWatcher(
        new RelativePattern(Uri.joinPath(uri, '..'), uri.path.slice(uri.path.lastIndexOf('/') + 1)),
        false,
        false,
        true,
      );

      return Disposable.from(watcher, watcher.onDidChange(() => onChange()), watcher.onDidCreate(() => onChange()));
    }
    const path = uri.path.toLowerCase();

    return archives.onDidChangeArchive(({ rootPath, entries }) => {
      if (path.startsWith(`${rootPath.toLowerCase()}/`)) {
        onChange(entries?.map((entry) => entry.slice(entry.lastIndexOf('/') + 1).toLowerCase()));
      }
    });
  };

const TEXTURE_FILES = '**/*.{dds,DDS,tga,TGA,png,PNG,jpg,JPG}';

const createTextureWatch = (archives: ArchiveModel, gameView: GameViewModel): TextureChangeFeed & Disposable => {
  const watcher = workspace.createFileSystemWatcher(TEXTURE_FILES);
  const feed = createTextureChangeFeed({
    onDidChangeLooseFile: (listener) =>
      Disposable.from(
        watcher.onDidChange((uri) => listener({ path: uri.path, isAddedOrRemoved: false })),
        watcher.onDidCreate((uri) => listener({ path: uri.path, isAddedOrRemoved: true })),
        watcher.onDidDelete((uri) => listener({ path: uri.path, isAddedOrRemoved: true })),
      ),
    onDidChangeArchive: (listener) => archives.onDidChangeArchive((change) => !change.loaded && listener(change)),
    onDidChangeLoadOrder: archives.onDidScan,
    invalidateGameView: () => gameView.invalidate(),
  });

  return {
    watch: (listener) => feed.watch(listener),
    dispose: () => {
      feed.dispose();
      watcher.dispose();
    },
  };
};

export const registerPreview = (
  context: ExtensionContext,
  { tools, locator, archives, gameView, iniIndex, iniDocuments, modelEdits, textureOverrides, textureModels }: Services,
): void => {
  const textureWatch = createTextureWatch(archives, gameView);

  const regions = createTextureRegions(
    [createMappedImageRegionKind(archives), createRuRegionKind(archives)],
    createRegionDiscovery(iniIndex, locator),
  );

  context.subscriptions.push(
    regions,
    textureWatch,
    PreviewEditorProvider.register(
      tools,
      locator,
      context.extensionUri,
      regions,
      createRelatedModelSearch(locator, iniIndex, iniDocuments),
      context.globalState,
      createFileWatch(archives),
      archives,
      modelEdits,
      textureOverrides,
      textureModels,
      (listener) => textureWatch.watch(listener),
    ),
    registerEditMappedImageRegion(archives, locator, regions),
    registerShowRuRegion(locator, regions),
    ...registerCompareAssets(tools, locator, archives, gameView, context.extensionUri, context.globalState),
  );
};
