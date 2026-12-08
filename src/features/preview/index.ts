import { Disposable, RelativePattern, Uri, workspace } from 'vscode';
import type { ExtensionContext } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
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

export const registerPreview = (
  context: ExtensionContext,
  { tools, locator, archives, iniIndex, iniDocuments, modelEdits }: Services,
): void => {
  const regions = createTextureRegions(
    [createMappedImageRegionKind(archives), createRuRegionKind(archives)],
    createRegionDiscovery(iniIndex, locator),
  );

  context.subscriptions.push(
    regions,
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
    ),
    registerEditMappedImageRegion(archives, locator, regions),
    registerShowRuRegion(locator, regions),
  );
};
