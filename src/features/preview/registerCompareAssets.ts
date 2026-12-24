import * as vscode from 'vscode';
import { canCompareAssets } from '../../core/assetFiles';
import { describeError } from '../../core/errors';
import type { ToolBox } from '../../core/toolRegistry';
import { getFileName } from '../../core/paths';
import { chooseOriginalStack } from '../../game/install/chooseOriginalStack';
import { getSideTitle } from '../../game/install/describeFileVersion';
import { createDecodeCache } from '../../node/decodeCache';
import { decodePng } from '../../node/png';
import { registerCommand } from '../../platform/commands';
import { createPreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import { getPageBundleFolder, getPageBundleOptions } from '../../platform/webview/pageBundle';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { toUri } from '../../services/archives/commandTarget';
import { createRetailTest } from '../../services/archives/createRetailTest';
import { findVersionSide } from '../../services/archives/findFileVersions';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { EntryLocator } from '../../services/entryLocator';
import type {
  ComparedSide,
  CompareSideLabel,
  FromComparePage,
  ToComparePage,
} from '../../webview/preview/protocol';
import {
  buildCompareSide,
  listCompareAnimations,
  readCompareAnimation,
} from './buildCompareSide';
import type { CompareSideFiles } from './buildCompareSide';

const COMPARE_VIEW_TYPE = 'bigfs.assetCompare';

const COMPARE_PAGE = 'assetCompare';

interface HostSide {
  uri: vscode.Uri;
  label: CompareSideLabel;
  files: CompareSideFiles;
}

export const renderCompareHtml = (
  scripts: { allow: { script: string }; scriptFiles: string[] },
  settingsBlock = '',
): string =>
  renderWebviewPage({
    allow: { img: 'blob: data:', ...scripts.allow },
    styleSources: `${scripts.allow.script} 'unsafe-inline'`,
    scriptFiles: scripts.scriptFiles,
    style: `
  body { margin: 0; padding: 0; height: 100vh; overflow: hidden; display: flex; flex-direction: column; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  button, select { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: none; padding: 3px 8px; border-radius: 2px; font: inherit; cursor: pointer; }
  button[aria-pressed="true"] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .error { color: var(--vscode-errorForeground); padding: 12px; }
  #compare { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .compare-bar { flex: none; display: flex; gap: 8px; align-items: center; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  .compare-bar button[hidden] { display: none; }
  .compare-hint { opacity: 0.8; }
  .compare-sides { flex: 1; min-height: 0; display: flex; }
  .compare-side { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; }
  .compare-divider { flex: none; width: 2px; background: var(--vscode-panel-border); }
  .compare-label { flex: none; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  .compare-heading, .compare-reads { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .compare-heading strong { margin-right: 6px; }
  .compare-reads { min-height: 1.4em; font-size: 11px; color: var(--vscode-descriptionForeground); }
  .compare-view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .compare-view.viewer { flex-direction: row; height: auto; }
  #compare:not(.shows-details) .viewer-side { display: none; }
  .compare-view .viewer-side { width: 240px; }
  .compare-tools { flex: none; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  .compare-tools select[hidden] { display: none; }
  .compare-tools.is-following > :not(.compare-status) { visibility: hidden; }
  .compare-status { margin-left: auto; opacity: 0.8; }
  .compare-area { flex: 1; min-height: 0; overflow: auto; padding: 12px; cursor: grab; }
  .stage { display: inline-block; line-height: 0; position: relative; }
  .stage.checker { background: repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0 / 16px 16px; }
  .stage.black { background: #000; }
  .stage.white { background: #fff; }
  canvas.pixelated { image-rendering: pixelated; }
`,
    body: `${settingsBlock}<div id="compare"></div>`,
  });

const listLayerLabels = (stack: readonly ArchiveSource[]): string[] => stack.map(({ label }) => label);

export const registerCompareAssets = (
  tools: ToolBox,
  locator: EntryLocator,
  archives: ArchiveModel,
  gameView: GameViewModel,
  extensionUri: vscode.Uri,
  state: vscode.Memento,
): vscode.Disposable[] => {
  const decoding = createDecodeCache(tools, decodePng);
  const settings = {
    model: createPreviewSettingsStore(state, 'model'),
    texture: createPreviewSettingsStore(state, 'texture'),
  };

  const findModelForAnimation = async (file: string): Promise<string | undefined> =>
    vscode.commands.executeCommand<string | undefined>('bigfs.findModelForAnimation', file).then(
      (found) => found,
      () => undefined,
    );

  const getTitle = (uri: vscode.Uri): string => {
    const side = findVersionSide(archives, uri);
    const fileName = getFileName(uri.path);

    return side ? getSideTitle(fileName, side) : `${fileName} (${getFileName(uri.path.slice(0, uri.path.lastIndexOf('/')))})`;
  };

  const createSides = async (originalUri: vscode.Uri, changedUri: vscode.Uri): Promise<Record<ComparedSide, HostSide>> => {
    await archives.whenReady();

    const { loadOrder } = archives;
    const changedStack = loadOrder.getStack(changedUri);
    const originalStack = chooseOriginalStack(
      loadOrder.findSource(originalUri),
      loadOrder.getStack(originalUri),
      changedStack,
    );
    const isRetailOnly = (await createRetailTest(archives, originalStack)).isRetailUri(originalUri);

    return {
      original: {
        uri: originalUri,
        label: { title: getTitle(originalUri), loadOrder: listLayerLabels(originalStack) },
        files: {
          read: (fileName) => locator.readStackFile(fileName, originalStack, isRetailOnly),
          findModelNames: async (matches) =>
            [...(await gameView.getStackNames(originalStack, isRetailOnly)).keys()]
              .filter((name) => name.endsWith('.w3d') && matches(name))
              .sort(),
          findModelForAnimation,
        },
      },
      changed: {
        uri: changedUri,
        label: { title: getTitle(changedUri), loadOrder: listLayerLabels(changedStack) },
        files: {
          read: (fileName) => locator.read(fileName, changedUri),
          findModelNames: (matches) =>
            locator.findNames((name) => name.endsWith('.w3d') && matches(name), '**/*.{w3d,W3D}', changedUri),
          findModelForAnimation,
        },
      },
    };
  };

  const open = async (originalUri: vscode.Uri, changedUri: vscode.Uri) => {
    const isModel = getFileName(originalUri.path).toLowerCase().endsWith('.w3d');
    const store = isModel ? settings.model : settings.texture;
    const scripts = getPageBundleFolder(extensionUri);
    const panel = vscode.window.createWebviewPanel(
      COMPARE_VIEW_TYPE,
      `${getFileName(originalUri.path)} ↔ ${getFileName(changedUri.path)}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [scripts] },
    );
    const render = () =>
      renderCompareHtml(getPageBundleOptions(extensionUri, panel.webview, COMPARE_PAGE), store.renderBlock());
    const sides = createSides(originalUri, changedUri);
    let isDisposed = false;

    const post = async (message: ToComparePage) => {
      if (!isDisposed) {
        await panel.webview.postMessage(message);
      }
    };

    const sendSide = async (name: ComparedSide) => {
      let label: CompareSideLabel = { title: getFileName((name === 'original' ? originalUri : changedUri).path), loadOrder: [] };

      try {
        const side = (await sides)[name];

        label = side.label;

        const content = await buildCompareSide(
          getFileName(side.uri.path),
          await vscode.workspace.fs.readFile(side.uri),
          side.files,
          decoding,
        );

        await post({ kind: 'side', side: name, label, content });
        if (content.kind === 'model' && content.skeleton) {
          await post({ kind: 'animations', side: name, ...(await listCompareAnimations(content.skeleton, side.files, tools)) });
        }
      } catch (error) {
        await post({ kind: 'side', side: name, label, content: { kind: 'error', message: describeError(error) } });
      }
    };

    panel.webview.html = render();
    const subscription = panel.webview.onDidReceiveMessage(async (received: FromComparePage) => {
      if (received.kind === 'ready') {
        await Promise.all([sendSide('original'), sendSide('changed')]);
      } else if (received.kind === 'keepSettings') {
        await store.keep(received.settings);
      } else if (received.kind === 'animation' && (received.side === 'original' || received.side === 'changed')) {
        const side = (await sides)[received.side];

        await post(await readCompareAnimation(received.side, String(received.file), side.files, tools));
      }
    });

    panel.onDidDispose(() => {
      isDisposed = true;
      subscription.dispose();
    });
  };

  return [
    registerCommand('bigfs.compareAssets', async (original?: unknown, changed?: unknown) => {
      const originalUri = toUri(original);
      const changedUri = toUri(changed);

      if (!originalUri || !changedUri) {
        void vscode.window.showWarningMessage(
          vscode.l10n.t('Compare Assets needs the original file and the changed one.'),
        );
        return;
      }
      if (!canCompareAssets(originalUri.path, changedUri.path)) {
        void vscode.window.showWarningMessage(
          vscode.l10n.t('Compare Assets shows two W3D models or two textures (.tga, .dds) side by side; {0} and {1} are not.', getFileName(originalUri.path), getFileName(changedUri.path)),
        );
        return;
      }
      await open(originalUri, changedUri);
    }),
  ];
};
