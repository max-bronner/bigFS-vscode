import { Uri, window } from 'vscode';
import type { ExtensionContext, LogOutputChannel } from 'vscode';
import { setCommandLog } from '../platform/commands';
import { ArchiveModel } from './archives/archiveModel';
import { GameViewModel } from './archives/gameViewModel';
import { EntryLocator } from './entryLocator';
import { createExplorerSelection } from './archives/explorerSelection';
import type { ExplorerSelection } from './archives/explorerSelection';
import { createToolRegistry } from '../core/toolRegistry';
import type { ToolBox } from '../core/toolRegistry';
import { decodeDdsTool, decodeTgaTool } from '../formats/texture/textureTools';
import { playableAudioTool } from '../formats/audio/audioTools';
import { parseW3dTool } from '../formats/w3d/w3dTools';
import { SageIniDocuments } from './ini/sageIniDocuments';
import { SageIniIndex } from './ini/sageIniIndex';
import { GameLanguage } from './ini/gameLanguage';
import { createModelEdits } from './createModelEdits';
import type { ModelEdits } from './createModelEdits';
import { createCatalogueStore } from '../node/catalogueStore';
import { createMapReaders, type MapReaders } from './map/mapReaders';
import { createTextureOverrides } from './textureOverrides';
import type { TextureOverrides } from './textureOverrides';
import { createLocatorModelSource, createTextureModels } from './textureModels';
import type { TextureModels } from './textureModels';

export interface Services {
  log: LogOutputChannel;
  archives: ArchiveModel;
  gameView: GameViewModel;
  explorerSelection: ExplorerSelection;
  locator: EntryLocator;
  tools: ToolBox;
  iniDocuments: SageIniDocuments;
  iniIndex: SageIniIndex;
  gameLanguage: GameLanguage;
  modelEdits: ModelEdits;
  mapReaders: MapReaders;
  textureOverrides: TextureOverrides;
  textureModels: TextureModels;
}

export const createServices = (context: ExtensionContext): Services => {
  const log = window.createOutputChannel('bigFS', { log: true });
  setCommandLog(log);
  const archives = new ArchiveModel(log);
  const tools = createToolRegistry();

  tools.register(decodeTgaTool, decodeDdsTool, playableAudioTool, parseW3dTool);

  const gameView = new GameViewModel(archives);
  const locator = new EntryLocator(archives, gameView);
  const iniDocuments = new SageIniDocuments(context.extensionUri);
  const iniIndex = new SageIniIndex(
    archives,
    () => iniDocuments.getSchema(),
    log,
  );
  const gameLanguage = new GameLanguage(
    archives,
    context.workspaceState,
    iniIndex,
  );

  context.subscriptions.push(
    log,
    archives,
    locator,
    iniDocuments,
    iniIndex,
    iniDocuments.onDidChangeSchema(() => iniIndex.reset()),
    gameLanguage,
    gameView,
  );

  archives
    .whenReady()
    .then(() => iniIndex.whenReady())
    .catch((error: unknown) => log.error('Failed to index INI entries', error));

  void archives
    .whenReady()
    .then(() => gameLanguage.ensure())
    .catch((error: unknown) => log.error('Failed to settle language', error));

  return {
    log,
    archives,
    gameView,
    explorerSelection: createExplorerSelection(),
    locator,
    tools,
    iniDocuments,
    iniIndex,
    gameLanguage,
    modelEdits: createModelEdits(),
    textureOverrides: createTextureOverrides(),
    textureModels: createTextureModels(createLocatorModelSource(locator)),
    mapReaders: createMapReaders({
      index: iniIndex,
      documents: iniDocuments,
      locator,
      state: context.globalState,
      catalogueStore: createCatalogueStore(Uri.joinPath(context.globalStorageUri, 'catalogues').fsPath),
      version: String(context.extension.packageJSON.version),
    }),
  };
};
