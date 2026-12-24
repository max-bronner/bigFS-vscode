import { answerSoundRequest } from '../../platform/webview/answerSoundRequest';
import { setContextKey } from '../../platform/contextKeys';
import { onDidChangeSetting, settings } from '../../platform/settings';
import * as vscode from 'vscode';
import { MapFile, parseMap, parseMapBody, writeMap } from '../../formats/map/mapFile';
import { getMapKey, readMapIni, addMapString, readMapSettingsFiles, readMapStringRecords, writeMapIni, writeMapPreview, writeMapSettingsStrings } from '../../services/map/mapSettingsFiles';
import type { MapEdit } from '../../formats/map/mapEdit';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { READ_ONLY_MESSAGE, recordMapEdit } from './recordMapEdit';
import { isInInstall } from './copyMapToWorkspace';
import { diffTerrain, diffTextureClasses, toTerrainPatchMessage } from './terrainSync';
import { diffWater, isWaterLookChanged, isWaterOnlyChange, listWaterLook, toWaterThingViews, toWaterViews } from './waterSync';
import { isWaterAssetName, listWaterChoices } from '../../game/terrain/waterAssetChoices';
import { toTerrainPatchEdit } from '../../formats/map/terrainPatchEdit';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type { EntryLocator } from '../../services/entryLocator';
import { sendNamedTextures, sendTerrainAssets, sendWaterAssets } from './terrainAssets';
import { readTerrainTypeTexture, sendTerrainTextures, sendTerrainThumbnails, shareTextureReads } from './terrainTextures';
import { listDrawnStems } from './listDrawnStems';
import type { TextureOverrides } from '../../services/textureOverrides';
import { resolveClassWidth, type TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import { isSnowyMap, sendObjectModels, type ObjectModelSources } from './objectModels';
import { listRoadTypes, readRoadStyles, type RoadStyleSources } from './roadStyles';
import { offerTemplatesWhenReady } from './templateOffer';
import {
  createPlaygroundHost,
  createPlaygroundRequests,
  createReaderSources,
  isPlaygroundPageRequest,
} from './playground';
import { createObjectSceneReader } from '../../services/ini/objectSceneReader';
import { EffectLibrary } from '../../services/effectLibrary';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import { createPriorityQueue } from '../../core/createPriorityQueue';
import { createToolRegistry } from '../../core/toolRegistry';
import { createDecodeCache } from '../../node/decodeCache';
import { decodePng } from '../../node/png';
import { createSceneSender, type SceneSender } from '../../formats/w3d/w3dSceneTransfer';
import { createPreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import type { PreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import { getPageBundleFolder } from '../../platform/webview/pageBundle';
import type {
  FromMapPage,
  LayoutTarget,
  MapCheckFactsMessage,
  MapToPage,
  PlaygroundRequest,
  TerrainPatchMessage,
  TextureClassWidthMessage,
} from '../../webview/map/protocol';
import { readCritterTemplates } from './critterFacts';
import { MAP_CACHE_CHOICE_KEY, readMapCacheChoice } from './mapTarget';
import { createMapCheckFactReader, readObjectLimits, type MapCheckFactSources } from '../../services/map/mapCheckFacts';
import { MAX_TEMPLATES, TEMPLATE_KEYWORDS, createMapReaders, readStoredUserCatalogue, type MapReaders } from '../../services/map/mapReaders';
import type { MapGeneratorSources } from '../../services/map/generateMap';
import { exportBrushes, importBrushes, readStoredBrushList, storeBrushes } from './mapBrushes';
import { exportUserCatalogue, importUserCatalogue, storeUserCatalogue, toCatalogueView } from './generationCatalogue';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import { MAX_MAP_BRUSHES, type MapBrush } from '../../game/mapbrush/mapBrush';
import {
  SnapshotDocument,
  SnapshotFormat,
  addSnapshotView,
  backupSnapshot,
  createSnapshotDocument,
  isReadOnlyFile,
  readSnapshotSource,
  redrawSnapshotViews,
  revertSnapshot,
  saveSnapshot,
} from '../../platform/webview/snapshotEditor';
import type { ScriptTextHost } from './scriptTextView';
import { describeError } from '../../core/errors';
import { MAX_PALETTE_ITEMS, type MapPalette } from '../../game/mapbrush/mapPalette';
import { exportPalettes, importPalettes, readStoredPalettes, storePalettes } from './mapPalettes';
import { readTemplateSortings } from './templateSortings';
import { createMapCreation, type MapCreation } from './mapCreation';
import { getChildUri } from '../../services/archives/nodeAddress';
import { UNINDEXED_SOURCES, buildBlankMap, createUntitledMapUri, readStoredSetup, saveMapToTarget, suggestMapName, type GivenMapTarget, type SaveMapSources } from './newMap';
import { readScriptInfo } from '../../game/mapScripts/readScriptInfo';
import type { ScriptInfoMessage } from '../../webview/map/protocol';
import type { ScriptChoices } from '../../game/mapScripts/listScriptChoices';
import { getMapStringKey } from '../../formats/map/mapStrings';
import { applyMapEdit, applyMapEditSplices } from '../../formats/map/mapEdit';
import { readImportedTextures } from '../../game/terrain/terrainTypeImport';
import { importTerrainTypes, listImportTargets, pickTerrainImages, type TerrainImportMap, type TerrainImportServices } from './importTerrainTextures';
import { findTextureEditTarget, type TerrainTextureFiles } from './findTextureEditTarget';
import { startNewTerrainTexture } from './newTerrainTexture';
import type { SetupGame } from '../../game/mapgen/baseSetup';
import { getSprayPart, mergeSprayIni } from '../../game/mapgen/world/sprayIni';
import { renderMapPage } from './renderMapPage';
import { toMapMessage } from './toMapMessage';

const getBackupIniUri = (backup: vscode.Uri): vscode.Uri => vscode.Uri.joinPath(backup, '..', `${backup.path.split('/').pop()}.mapini`);

const growTerrainRect = (rect: TerrainPatch['rect'] | undefined, map: MapFile): TerrainPatch['rect'] | undefined => {
  const width = map.heights?.width ?? 0;
  const height = map.heights?.height ?? 0;

  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isInteger)) {
    return undefined;
  }

  const x = Math.max(rect.x - 1, 0);
  const y = Math.max(rect.y - 1, 0);

  return { x, y, width: Math.min(rect.x + rect.width + 1, width) - x, height: Math.min(rect.y + rect.height + 1, height) - y };
};

export const MAP_VIEW_TYPE = 'bigfs.mapEditor';

const MAX_CLIPBOARD_TEXT = 16 * 1024 * 1024;

const MAX_SCRIPT_CHOICES = 20000;

const MAX_MAP_TEXT = 4000;

const MAX_ASSET_NAMES = 256;

const TERRAIN_LOADS_AT_ONCE = 4;

const TERRAIN_LOADS_RESERVED = 2;

const TERRAIN_LOADS_BURST = 3;

const MAX_TEMPLATE_NAMES = 64;

type MapDocument = SnapshotDocument<MapFile>;

const INDEX_WAIT_MS = 1500;

const REVEAL_WAIT_MS = 2000;

const revealPage = async (panel: vscode.WebviewPanel): Promise<boolean> => {
  if (!panel.active) {
    const isActive = new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        listener.dispose();
        resolve();
      };
      const listener = panel.onDidChangeViewState(() => panel.active && done());
      const timer = setTimeout(done, REVEAL_WAIT_MS);
    });

    panel.reveal();
    await isActive;
  }
  return panel.active;
};

const popOut = async (panel: vscode.WebviewPanel): Promise<boolean> => {
  if (!(await revealPage(panel))) {
    return false;
  }
  await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
  return true;
};

const getTabUri = (tab: vscode.Tab | undefined): vscode.Uri | undefined =>
  tab?.input instanceof vscode.TabInputCustom || tab?.input instanceof vscode.TabInputText ? tab.input.uri : undefined;

const findEditorTabs = (uri: vscode.Uri): vscode.Tab[] => {
  const key = uri.toString().toLowerCase();

  return vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => getTabUri(tab)?.toString().toLowerCase() === key);
};

const closeOtherEditors = async (target: vscode.Uri, source: vscode.Uri): Promise<boolean> => {
  const tabs = target.toString().toLowerCase() === source.toString().toLowerCase() ? [] : findEditorTabs(target);

  return !tabs.length || vscode.window.tabGroups.close(tabs);
};

const closeUntitledEditors = async (uri: vscode.Uri, panels: vscode.WebviewPanel[]): Promise<void> => {
  const [panel] = panels;
  const isActive = panel && (await revealPage(panel)) && getTabUri(vscode.window.tabGroups.activeTabGroup.activeTab)?.toString() === uri.toString();

  if (!isActive) {
    return;
  }
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');

  const rest = findEditorTabs(uri);

  if (rest.length) {
    await vscode.window.tabGroups.close(rest);
  }
};

const MAP_FORMAT: SnapshotFormat<MapFile> = {
  read: parseMap,
  write: writeMap,
};

export interface MapEditorHost {
  findGameFolder?(game: SetupGame): vscode.Uri | undefined;
  readers?: MapReaders;
  workspaceState?: vscode.Memento;
  terrainImport?: TerrainImportServices;
  textureOverrides?: TextureOverrides;
  openScriptText?: (map: vscode.Uri, path: number[]) => Promise<unknown>;
}

const PENDING_MAP_KEY = 'bigfs.map.pendingOpen';

const PENDING_MAP_MS = 2 * 60 * 1000;

interface PendingMap {
  archivePath: string;
  entryPath: string;
  time: number;
}

export class MapEditorProvider implements vscode.CustomEditorProvider<MapDocument> {
  private readonly changes = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<MapDocument>
  >();
  public readonly onDidChangeCustomDocument = this.changes.event;

  private readonly settings: PreviewSettingsStore;

  private readonly playgroundRequests = createPlaygroundRequests<vscode.WebviewPanel>();

  private readonly panels = new Map<string, Set<vscode.WebviewPanel>>();

  private readonly popped = new WeakSet<vscode.WebviewPanel>();
  private copied: { text: string; systemAfter: string } | undefined;

  private readonly openDocuments = new Map<string, MapDocument>();

  private readonly pendingNewMaps = new Map<string, { isGenerationOn: boolean }>();

  private readonly creation: MapCreation;

  private readonly readers: MapReaders;

  private readonly mapChanged = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChangeMap = this.mapChanged.event;

  public constructor(
    private readonly index: SageIniIndex,
    private readonly documents: SageIniDocuments,
    private readonly locator: EntryLocator,
    private readonly extensionUri: vscode.Uri,
    private readonly state: vscode.Memento,
    private readonly host: MapEditorHost = {},
  ) {
    this.settings = createPreviewSettingsStore(state, 'map');
    this.readers = host.readers ?? createMapReaders({ index, documents, locator, state });
    this.creation = createMapCreation({
      readMapIni: async (document) => (document.uri.scheme === 'untitled' ? undefined : readMapIni(vscode.workspace.fs, document.uri)),
      state,
      events: this.changes,
      getSources: (document) => this.getNewMapSources(document.uri),
      getGeneratorKey: (document) => `${this.getLoadOrderKey(this.resolveNear(document.uri))}|${this.userCatalogueVersion}`,
      whenReady: () => index.whenReady(),
      post: (document, message) => this.panels.get(document.uri.toString())?.forEach((panel) => void panel.webview.postMessage(message)),
      readMapCacheChoice: () => (host.workspaceState ? readMapCacheChoice(host.workspaceState) : true),
    });
    this.changes.event(({ document }) => this.mapChanged.fire(document.uri));
  }

  private resolveNear(uri: vscode.Uri): vscode.Uri {
    if (uri.scheme !== 'untitled') {
      return uri;
    }
    const document = this.openDocuments.get(uri.toString());
    const game = document ? this.creation.get(document).setup.game : readStoredSetup(this.state).game;

    return this.host.findGameFolder?.(game) ?? vscode.workspace.workspaceFolders?.[0]?.uri ?? this.extensionUri;
  }

  public async openNewMap(isGenerationOn: boolean, settings?: object): Promise<vscode.Uri> {
    const uri = createUntitledMapUri((taken) => this.openDocuments.has(taken.toString()) || this.pendingNewMaps.has(taken.toString()));

    this.pendingNewMaps.set(uri.toString(), { isGenerationOn });
    await vscode.commands.executeCommand('vscode.openWith', uri, MAP_VIEW_TYPE);

    const document = this.openDocuments.get(uri.toString());

    if (settings && document) {
      const done = await this.creation.generate(document, settings);

      if (!done.isGenerated) {
        throw new Error(done.report);
      }
    }
    return uri;
  }

  public async saveMapTo(uri: vscode.Uri | undefined, saving: SaveMapSources, given?: GivenMapTarget): Promise<vscode.Uri | undefined> {
    const document = uri ? this.openDocuments.get(uri.toString()) : undefined;

    if (!document) {
      void vscode.window.showErrorMessage(vscode.l10n.t('Open a map in the map editor to save it.'));
      return undefined;
    }
    const isUntitled = document.uri.scheme === 'untitled';
    const forName = (name: string) => {
      const map = applyMapEdit(document.snapshot, { kind: 'property', owner: 'world', key: 'mapName', value: { type: 'string', value: getMapStringKey(undefined, name) } });
      const bytes = writeMap(map);

      return { bytes, map: parseMap(bytes) };
    };
    const saved = await saveMapToTarget(
      isUntitled ? vscode.l10n.t('Save New Map') : vscode.l10n.t('Save Map To'),
      suggestMapName(document.snapshot),
      forName,
      { hasPreview: this.creation.get(document).setup.hasPreview, mapIni: getSprayPart(await this.readMapIniOf(document)) },
      { ...saving, closeEditors: (target) => closeOtherEditors(target, document.uri), onMapCacheChoice: (isOn) => this.postMapCacheChoice(isOn) },
      given,
    );

    if (!saved) {
      return undefined;
    }
    if (isUntitled) {
      await closeUntitledEditors(document.uri, [...(this.panels.get(document.uri.toString()) ?? [])]);
    }
    const opened = 'uri' in saved ? saved.uri : await this.showArchiveOutside(saved, saving);

    if (opened) {
      await vscode.commands.executeCommand('vscode.openWith', opened, MAP_VIEW_TYPE);
    }
    return 'uri' in saved ? saved.uri : vscode.Uri.file(saved.archivePath);
  }

  private async storeMapCacheChoice(addToMapCache: boolean): Promise<void> {
    await this.host.workspaceState?.update(MAP_CACHE_CHOICE_KEY, addToMapCache);
    this.postMapCacheChoice(addToMapCache);
  }

  private postMapCacheChoice(addToMapCache: boolean): void {
    for (const pages of this.panels.values()) {
      pages.forEach((panel) => void panel.webview.postMessage({ kind: 'createMapCache', addToMapCache } satisfies MapToPage));
    }
  }

  private async showArchiveOutside({ archivePath, entryPath }: { archivePath: string; entryPath: string }, saving: SaveMapSources): Promise<vscode.Uri | undefined> {
    const name = archivePath.split(/[\\/]/).pop();
    const add = vscode.l10n.t('Add Folder to Workspace');
    const picked = await vscode.window.showInformationMessage(
      vscode.l10n.t('Saved {0} into {1}. bigFS shows the archives of the workspace\'s folders: add its folder to open the map.', entryPath, String(name)),
      add,
    );

    if (picked !== add) {
      return undefined;
    }
    const folder = vscode.Uri.joinPath(vscode.Uri.file(archivePath), '..');
    const added = new Promise<void>((resolve) => {
      const listener = vscode.workspace.onDidChangeWorkspaceFolders(() => {
        listener.dispose();
        resolve();
      });
    });

    await this.state.update(PENDING_MAP_KEY, { archivePath, entryPath, time: Date.now() } satisfies PendingMap);
    if (!vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, 0, { uri: folder })) {
      await this.state.update(PENDING_MAP_KEY, undefined);
      return undefined;
    }
    await added;
    await this.state.update(PENDING_MAP_KEY, undefined);
    return this.findArchivedMap(archivePath, entryPath, saving.archives);
  }

  private async findArchivedMap(archivePath: string, entryPath: string, archives: SaveMapSources['archives']): Promise<vscode.Uri | undefined> {
    await archives.scanWorkspace();

    const archive = archives.getArchiveByPath(archivePath);

    return archive && getChildUri(archive.root, entryPath);
  }

  public async openPendingMap(archives: SaveMapSources['archives']): Promise<void> {
    const pending = this.state.get<Partial<PendingMap>>(PENDING_MAP_KEY);

    if (!pending) {
      return;
    }
    await this.state.update(PENDING_MAP_KEY, undefined);
    if (typeof pending.archivePath !== 'string' || typeof pending.entryPath !== 'string' || !(Date.now() - Number(pending.time) < PENDING_MAP_MS)) {
      return;
    }
    const uri = await this.findArchivedMap(pending.archivePath, pending.entryPath, archives);

    if (uri) {
      await vscode.commands.executeCommand('vscode.openWith', uri, MAP_VIEW_TYPE);
    }
  }

  public static register(provider: MapEditorProvider): vscode.Disposable {
    const options = { supportsMultipleEditorsPerDocument: true };

    return vscode.Disposable.from(
      vscode.window.registerCustomEditorProvider(MAP_VIEW_TYPE, provider, options),
      vscode.window.registerCustomEditorProvider(`${MAP_VIEW_TYPE}Any`, provider, options),
    );
  }

  public async openCustomDocument(
    uri: vscode.Uri,
    context: vscode.CustomDocumentOpenContext,
  ): Promise<MapDocument> {
    if (uri.scheme === 'untitled') {
      return this.openUntitledDocument(uri, context);
    }
    const bytes = await readSnapshotSource(uri, context.backupId);
    const map = bytes.length ? parseMap(bytes) : { ...parseMapBody(Uint8Array.of(0x43, 0x6b, 0x4d, 0x70, 0, 0, 0, 0), 'none'), source: bytes };

    const document = createSnapshotDocument(uri, map, await isReadOnlyFile(uri));

    if (context.backupId) {
      await this.restoreMapIni(document, context.backupId);
    }
    return this.watchDocument(document);
  }

  private watchDocument(document: MapDocument): MapDocument {
    document.views.add(() => this.mapChanged.fire(document.uri));
    return document;
  }

  private async openUntitledDocument(uri: vscode.Uri, context: vscode.CustomDocumentOpenContext): Promise<MapDocument> {
    const asked = this.pendingNewMaps.get(uri.toString());
    const setup = readStoredSetup(this.state);
    const kept = context.backupId ? await readSnapshotSource(uri, context.backupId) : context.untitledDocumentData;

    this.pendingNewMaps.delete(uri.toString());
    const isIndexed = await Promise.race([this.index.whenReady().then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), INDEX_WAIT_MS))]);
    const sources = isIndexed ? this.getNewMapSources(this.host.findGameFolder?.(setup.game) ?? uri) : UNINDEXED_SOURCES;
    const bytes = kept?.length ? kept : await buildBlankMap(setup, sources);
    const document = createSnapshotDocument(uri, parseMap(bytes), false);

    this.creation.open(document, setup, asked?.isGenerationOn ?? false);
    if (context.backupId) {
      await this.restoreMapIni(document, context.backupId);
    }
    if (!isIndexed && !kept?.length) {
      void this.creation.rebuildWhenReady(document);
    }
    return this.watchDocument(document);
  }

  private listTemplates(): string[] {
    return this.readers.listTemplates();
  }

  private listFxLists(): string[] {
    return [...new Set(this.index.getNames('FXList'))].sort().slice(0, MAX_TEMPLATES);
  }

  public async openPlayground(uri: vscode.Uri, request: PlaygroundRequest): Promise<void> {
    const pages = this.panels.get(uri.toString()) ?? new Set();
    const page = this.playgroundRequests.route(uri.toString(), request, pages);

    if (page) {
      page.reveal();
      await page.webview.postMessage({ kind: 'openPlayground', request });
      return;
    }

    const [loading] = pages;

    if (loading) {
      loading.reveal();
      return;
    }
    await vscode.commands.executeCommand('vscode.openWith', uri, MAP_VIEW_TYPE);
  }

  public openScripts(search: boolean, test = false): void {
    for (const pages of this.panels.values()) {
      for (const page of pages) {
        if (page.active) {
          void page.webview.postMessage({ kind: 'openScripts', search, test });
          return;
        }
      }
    }
  }

  public toggleLayout(target: LayoutTarget): void {
    for (const pages of this.panels.values()) {
      for (const page of pages) {
        if (page.active) {
          void page.webview.postMessage({ kind: 'toggleLayout', target });
          return;
        }
      }
    }
  }

  private shownBrushes: string[] = [];

  private sendPalettes(palettes: MapPalette[]): void {
    for (const pages of this.panels.values()) {
      for (const page of pages) {
        void page.webview.postMessage({ kind: 'palettes', palettes });
      }
    }
  }

  private async handlePaletteMessage(
    message: Extract<FromMapPage, { kind: 'savePalettes' | 'importPalettes' | 'exportPalettes' }>,
    panel: vscode.WebviewPanel,
  ): Promise<void> {
    try {
      if (message.kind === 'savePalettes') {
        this.sendPalettes(await storePalettes(this.state, message.palettes));
      } else if (message.kind === 'importPalettes') {
        const palettes = await importPalettes(this.state);

        if (palettes) {
          this.sendPalettes(palettes);
        }
      } else {
        await exportPalettes(this.state, Array.isArray(message.names) ? message.names.slice(0, MAX_PALETTE_ITEMS).map(String) : []);
      }
    } catch (error) {
      void panel.webview.postMessage({ kind: 'notice', message: describeError(error) });
    }
  }

  private sendBrushes(brushes: MapBrush[]): void {
    this.shownBrushes = brushes.map((brush) => brush.name);
    for (const pages of this.panels.values()) {
      for (const page of pages) {
        void page.webview.postMessage({ kind: 'brushes', brushes });
      }
    }
  }

  private readonly cataloguePages = new Set<vscode.WebviewPanel>();

  private userCatalogueVersion = 0;

  private getLoadOrderKey(near: vscode.Uri): string {
    return this.readers.getLoadOrderKey(near);
  }

  private readCatalogue(uri: vscode.Uri): Promise<Catalogue> {
    return this.readers.readCatalogue(this.resolveNear(uri));
  }

  private async sendCatalogue(panel: vscode.WebviewPanel, uri: vscode.Uri): Promise<void> {
    const { catalogue: user, skipped } = readStoredUserCatalogue(this.state);

    try {
      const catalogue = await this.readCatalogue(uri);
      const note = skipped ? vscode.l10n.t('{0} entries of your list could not be read and are left out', skipped) : undefined;

      await panel.webview.postMessage({ kind: 'catalogue', catalogue: toCatalogueView(catalogue, user), user, note });
    } catch (error) {
      await panel.webview.postMessage({ kind: 'catalogue', user, note: vscode.l10n.t('The catalogue could not be read: {0}', describeError(error)) });
    }
  }

  private async handleUserCatalogueMessage(
    message: Extract<FromMapPage, { kind: 'saveUserCatalogue' | 'importUserCatalogue' | 'exportUserCatalogue' }>,
    panel: vscode.WebviewPanel,
  ): Promise<void> {
    try {
      if (message.kind === 'exportUserCatalogue') {
        await exportUserCatalogue(this.state);
        return;
      }
      const stored = message.kind === 'saveUserCatalogue' ? await storeUserCatalogue(this.state, message.catalogue) : await importUserCatalogue(this.state, (text) => void panel.webview.postMessage({ kind: 'notice', message: text }));

      if (!stored) {
        return;
      }
      this.userCatalogueVersion++;
      for (const [uri, pages] of this.panels) {
        const document = this.openDocuments.get(uri);

        for (const page of document ? pages : []) {
          void this.creation.readGenerator(document!).then((reply) => page.webview.postMessage(reply)).catch(() => undefined);
        }
      }
      for (const page of [...this.cataloguePages]) {
        const uri = [...this.panels].find(([, pages]) => pages.has(page))?.[0];

        if (uri) {
          void this.sendCatalogue(page, vscode.Uri.parse(uri));
        } else {
          this.cataloguePages.delete(page);
        }
      }
    } catch (error) {
      void panel.webview.postMessage({ kind: 'notice', message: describeError(error) });
    }
  }

  private getTerrainTextureSources(given: vscode.Uri): TerrainTextureSources {
    return this.readers.getTerrainTextureSources(this.resolveNear(given));
  }

  private createDefinitionReader(given: vscode.Uri) {
    return this.readers.createDefinitionReader(this.resolveNear(given));
  }

  private getObjectModelSources(
    given: vscode.Uri,
    isSnowy: () => boolean,
    readOwnIni?: () => Promise<string | undefined>,
  ): { sources: ObjectModelSources; sender: SceneSender } {
    const uri = this.resolveNear(given);
    const decoding = createDecodeCache(createToolRegistry(), decodePng);
    const sources: ObjectModelSources = {
      isSnowy,
      readObject: this.readers.createTemplateReader(uri, readOwnIni),
      findOtherKind: (name) =>
        this.index.findDefinitions('Road', name, uri).length
          ? 'road'
          : this.index.findDefinitions('Terrain', name, uri).length
            ? 'terrain'
            : undefined,
      readFile: (path) => this.locator.read(path, uri),
      getSchema: () => this.documents.getSchema(),
      tools: decoding.tools,
      decodePng: decoding.decodePng,
    };

    return { sources, sender: createSceneSender(decoding.getDigest) };
  }

  private async readMapIniOf(document: MapDocument): Promise<string | undefined> {
    const held = document.uri.scheme === 'untitled' ? undefined : await readMapIni(vscode.workspace.fs, document.uri);
    const { hasMapIni, mapIni } = this.creation.get(document);

    return hasMapIni ? mergeSprayIni(held, mapIni) : held;
  }

  private async restoreMapIni(document: MapDocument, backupId: string): Promise<void> {
    try {
      const bytes = await vscode.workspace.fs.readFile(getBackupIniUri(vscode.Uri.parse(backupId)));
      const { mapIni } = JSON.parse(new TextDecoder().decode(bytes)) as { mapIni?: unknown };

      this.creation.restoreMapIni(document, typeof mapIni === 'string' ? mapIni : undefined);
    } catch {
    }
  }

  private getCheckFactSources(given: vscode.Uri): MapCheckFactSources {
    return this.readers.getCheckFactSources(this.resolveNear(given));
  }

  public getNewMapSources(near: vscode.Uri): MapGeneratorSources {
    return this.readers.getGeneratorSources(this.resolveNear(near));
  }

  private getRoadStyleSources(given: vscode.Uri): RoadStyleSources {
    const uri = this.resolveNear(given);
    const readDefinition = this.createDefinitionReader(uri);

    return {
      readRoadBlock: (name) => readDefinition(['Road'], name),
      getSchema: () => this.documents.getSchema(),
    };
  }

  private async readScriptChoices(uri: vscode.Uri): Promise<ScriptChoices> {
    await this.index.whenReady();

    const near = this.resolveNear(uri);
    const names = (...namespaces: string[]) => [...new Set(namespaces.flatMap((namespace) => this.index.getNames(namespace)))].sort().slice(0, MAX_SCRIPT_CHOICES);
    const own = await readMapStringRecords(vscode.workspace.fs, uri).catch(() => []);
    const labels = new Map(
      [...own, ...this.index.listStrings(near).filter((record) => /^(script|lwa|campaign):/i.test(record.label))].reverse().map((record) => [record.label.toLowerCase(), { label: record.label, text: record.text.slice(0, 200) }]),
    );

    return {
      templates: this.listTemplates(),
      sounds: names('AudioEvent'),
      speech: names('DialogEvent'),
      music: names('MusicTrack'),
      movies: names('Video'),
      sciences: names('Science'),
      upgrades: names('Upgrade'),
      specialPowers: names('SpecialPower'),
      commandButtons: names('CommandButton'),
      labels: [...labels.values()].reverse().slice(0, MAX_SCRIPT_CHOICES),
    };
  }

  public getScriptTextHost(): ScriptTextHost {
    const find = (uri: vscode.Uri) => this.openDocuments.get(uri.toString());
    const open = async (uri: vscode.Uri): Promise<MapDocument> => {
      await vscode.commands.executeCommand('vscode.openWith', uri, MAP_VIEW_TYPE, { preserveFocus: true, preview: false });

      const document = find(uri);

      if (!document) {
        throw new Error(vscode.l10n.t('The map could not be opened'));
      }
      return document;
    };

    return {
      find,
      open,
      load: async (uri) => ({ uri, snapshot: parseMap(await vscode.workspace.fs.readFile(uri)), isReadOnly: await isReadOnlyFile(uri) }),
      commit: (uri, edit) => {
        const document = find(uri);

        if (document) {
          this.edit(document, edit);
          redrawSnapshotViews(document);
        }
      },
      readChoices: (uri) => this.readScriptChoices(uri),
      readInfo: (uri, snapshot) => {
        const near = this.resolveNear(uri);

        return readScriptInfo(snapshot, uri.path, (path) => this.locator.read(path, near));
      },
      reveal: (uri, path) => {
        for (const page of this.panels.get(uri.toString()) ?? []) {
          void page.webview.postMessage({ kind: 'showScript', path });
        }
      },
      onDidChangeMap: this.onDidChangeMap,
    };
  }

  private edit(document: MapDocument, edit: MapEdit): void {
    recordMapEdit(this.changes, document, edit);
  }

  private postTerrainTypes(panel: vscode.WebviewPanel): Promise<unknown> {
    return this.index.whenReady().then(() =>
      panel.webview.postMessage({
        kind: 'terrainTypes',
        names: [...new Set(this.index.getNames('Terrain'))].sort().slice(0, MAX_TEMPLATES),
      }),
    );
  }

  private getImportMap(document: MapDocument): TerrainImportMap {
    return {
      near: this.resolveNear(document.uri),
      classes: document.snapshot.blendTiles?.textureClasses ?? [],
      tryEdit: (edit) => void applyMapEditSplices(document.snapshot, edit),
      applyEdit: (edit) => {
        this.edit(document, edit);
        redrawSnapshotViews(document);
      },
    };
  }

  private getTerrainTextureFiles(given: vscode.Uri): TerrainTextureFiles {
    const near = this.resolveNear(given);

    return {
      readTerrainBlock: this.readers.getTerrainTextureSources(near).readTerrainBlock,
      findUri: (path) => this.locator.findUri(path, near),
    };
  }

  private async editTerrainTexture(document: MapDocument, panel: vscode.WebviewPanel, name: string): Promise<void> {
    const target = await findTextureEditTarget(document.snapshot.blendTiles?.textureClasses ?? [], name, this.getTerrainTextureFiles(document.uri));

    if (typeof target === 'string') {
      await panel.webview.postMessage({ kind: 'notice', message: target });
      return;
    }
    await vscode.commands.executeCommand('bigfs.editTexture', target.texture, undefined, { references: target.references });
  }

  private async startNewTerrainTexture(document: MapDocument): Promise<void> {
    const services = this.host.terrainImport;
    const key = document.uri.toString();

    if (!services) {
      void vscode.window.showErrorMessage(vscode.l10n.t('This editor cannot write into a mod, so nothing was imported'));
      return;
    }
    await startNewTerrainTexture({
      services,
      files: this.getTerrainTextureFiles(document.uri),
      getMap: () =>
        this.openDocuments.get(key) !== document
          ? vscode.l10n.t('its map was closed; open it again and import the texture with Import textures…')
          : document.isReadOnly
            ? READ_ONLY_MESSAGE
            : this.getImportMap(document),
      onAdded: (result) => {
        for (const page of this.panels.get(key) ?? []) {
          void this.postTerrainTypes(page);
          void page.webview.postMessage({ kind: 'terrainImport', names: result.names, message: result.message });
        }
      },
    });
  }

  private async importTerrainTextures(document: MapDocument, panel: vscode.WebviewPanel, given: unknown, target: unknown): Promise<void> {
    const post = (names: string[], message: string, isError = false) =>
      panel.webview.postMessage({ kind: 'terrainImport', names, message, ...(isError && { isError }) });
    const services = this.host.terrainImport;

    if (!services) {
      await post([], vscode.l10n.t('This editor cannot write into a mod, so nothing was imported'), true);
      return;
    }
    if (document.isReadOnly) {
      await post([], READ_ONLY_MESSAGE, true);
      return;
    }

    const textures = readImportedTextures(given);

    if (typeof textures === 'string') {
      await post([], textures, true);
      return;
    }

    const choice = target && typeof target === 'object' && 'fsPath' in target
      ? { kind: (target as { kind?: unknown }).kind === 'archive' ? ('archive' as const) : ('folder' as const), fsPath: String(target.fsPath) }
      : 'ask';
    const result = await importTerrainTypes(services, this.getImportMap(document), textures, choice);

    if (result.kind === 'failed') {
      await post([], result.message, result.isError);
      return;
    }
    await this.postTerrainTypes(panel);
    await post(result.names, result.message);
  }

  public getActiveMapUri(): vscode.Uri | undefined {
    for (const [uri, pages] of this.panels) {
      if ([...pages].some((page) => page.active)) {
        return vscode.Uri.parse(uri);
      }
    }
    return undefined;
  }

  public resolveCustomEditor(
    document: MapDocument,
    panel: vscode.WebviewPanel,
  ): void {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [getPageBundleFolder(this.extensionUri)],
    };
    panel.webview.html = renderMapPage(panel.webview, this.extensionUri, this.settings.renderBlock());

    let heightsSent = false;
    let sentBody: Uint8Array | undefined;
    let sentReadOnly: boolean | undefined;
    let shownMap = document.snapshot;
    let terrainSequence = 0;
    const postTerrain = (message: TerrainPatchMessage) => panel.webview.postMessage({ ...message, sequence: ++terrainSequence });
    const drawnStems = new Set<string>();
    const terrainLoads = createPriorityQueue({ concurrency: TERRAIN_LOADS_AT_ONCE, reserved: TERRAIN_LOADS_RESERVED, burst: TERRAIN_LOADS_BURST });
    const overrideWatch = this.host.textureOverrides?.watch({
      draws: (stem) => drawnStems.has(stem),
      show: (stem, image) => void panel.webview.postMessage({ kind: 'textureOverride', stem, image } satisfies MapToPage),
      reload: (stem) =>
        void sendTerrainTextures(document.snapshot.blendTiles?.textureClasses ?? [], this.getTerrainTextureSources(document.uri), postTextures, {
          written: stem,
          queue: terrainLoads,
        }),
    });
    const sentAhead = new Set<string>();
    const postTypeTexture = async (name: string, sources: TerrainTextureSources) => {
      const texture = await readTerrainTypeTexture(name, sources);

      if (texture) {
        sentAhead.add(name.toLowerCase());
        await postTextures({ kind: 'terrainTypeTexture', name, ...texture });
      }
    };
    const isSentAhead = (name: string) => sentAhead.has(name.toLowerCase());
    const postTextures = async (message: MapToPage) => {
      const posted = await panel.webview.postMessage(message);
      const stems = listDrawnStems(message).filter((stem) => !drawnStems.has(stem));

      if (stems.length) {
        stems.forEach((stem) => drawnStems.add(stem));
        overrideWatch?.showHeld();
      }
      return posted;
    };
    let objects: ReturnType<MapEditorProvider['getObjectModelSources']> | undefined;
    let thumbnailObjects: ReturnType<MapEditorProvider['getObjectModelSources']> | undefined;
    let playground: ReturnType<typeof createPlaygroundHost> | undefined;
    const key = document.uri.toString();
    const open = this.panels.get(key) ?? new Set();

    open.add(panel);
    this.panels.set(key, open);
    this.openDocuments.set(key, document);
    const showUntitled = () => panel.active && void setContextKey('untitledMap', document.uri.scheme === 'untitled');

    showUntitled();
    panel.onDidChangeViewState(showUntitled);
    panel.onDidDispose(() => {
      overrideWatch?.dispose();
      open.delete(panel);
      this.cataloguePages.delete(panel);
      if (!open.size) {
        this.creation.cancel(document);
        this.panels.delete(key);
        this.openDocuments.delete(key);
      }
    });
    let isOpening = document.uri.scheme === 'untitled' && open.size === 1;
    const postCreate = () => {
      void panel.webview.postMessage(this.creation.toStateMessage(document, isOpening));
      isOpening = false;
      void panel.webview.postMessage(this.creation.getShippedGenerator());
      void this.creation
        .readGenerator(document)
        .then((message) => panel.webview.postMessage(message))
        .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: vscode.l10n.t('The generator\'s lists could not be read: {0}', describeError(error)) }));
    };

    const send = () => {
      if (!document.snapshot.chunks.length) {
        void panel.webview.postMessage({ kind: 'emptyMap' });
        return;
      }

      const [shown, current] = [shownMap.heights, document.snapshot.heights];

      if (heightsSent && (shown?.width !== current?.width || shown?.height !== current?.height || shown?.border !== current?.border)) {
        heightsSent = false;
        sentBody = undefined;
      }
      const classes = heightsSent ? diffTextureClasses(shownMap, document.snapshot) : undefined;
      const terrainPatch = heightsSent ? diffTerrain(shownMap, document.snapshot) : undefined;

      if (classes) {
        void panel.webview.postMessage(classes);
        void sendTerrainTextures(classes.textureClasses, this.getTerrainTextureSources(document.uri), postTextures, {
          first: shownMap.blendTiles?.textureClasses.length ?? 0,
          queue: terrainLoads,
          isSentAhead,
        });
      }

      if (terrainPatch) {
        void postTerrain(terrainPatch);
      }

      const water = heightsSent ? diffWater(shownMap, document.snapshot) : undefined;

      const isOnlyWater = !!water && sentReadOnly === document.isReadOnly && isWaterOnlyChange(shownMap, document.snapshot);

      if (water) {
        void panel.webview.postMessage(isOnlyWater ? { ...water, views: toWaterThingViews(document.snapshot) } : water);
        if (isWaterLookChanged(shownMap, document.snapshot)) {
          void sendWaterAssets(
            document.snapshot,
            this.getTerrainTextureSources(document.uri),
            (reply) => panel.webview.postMessage(reply),
            new Set(listWaterLook(shownMap)),
          );
        }
      }
      shownMap = document.snapshot;
      if (isOnlyWater) {
        sentBody = document.snapshot.body;
        return;
      }
      if (heightsSent && sentBody === document.snapshot.body && sentReadOnly === document.isReadOnly) {
        return;
      }
      sentBody = document.snapshot.body;
      sentReadOnly = document.isReadOnly;

      const requests = heightsSent ? undefined : this.playgroundRequests.take(key, panel);
      const templates = heightsSent ? undefined : this.listTemplates();

      const message = toMapMessage(
        document.snapshot,
        !heightsSent,
        document.isReadOnly,
        templates,
        heightsSent ? undefined : this.listFxLists(),
        requests,
      );

      void panel.webview.postMessage(message.heights ? { ...message, terrainSequence: ++terrainSequence } : message);
      if (templates) {
        void offerTemplatesWhenReady(
          () => this.index.whenReady(),
          () => this.listTemplates(),
          templates,
          (later) =>
            panel.webview.postMessage(
              toMapMessage(document.snapshot, false, document.isReadOnly, later, this.listFxLists()),
            ),
        ).catch(() => undefined);
      }
      heightsSent = true;
      postCheckFacts();
    };
    const readCheckFacts = createMapCheckFactReader(this.getCheckFactSources(document.uri));
    let brushTemplates: string[] = [];
    const postCheckFacts = () =>
      void this.index
        .whenReady()
        .then(() => readCheckFacts([...document.snapshot.objects.map((object) => object.template), ...brushTemplates]))
        .then((facts) => {
          const message: MapCheckFactsMessage = {
            kind: 'mapCheckFacts',
            facts,
            limits: readObjectLimits(settings.mapObjectLimits.get()),
          };

          return panel.webview.postMessage(message);
        })
        .catch(() => undefined);
    const limitsListener = onDidChangeSetting([settings.mapObjectLimits], postCheckFacts);

    panel.onDidDispose(() => limitsListener.dispose());

    const postMapStrings = () =>
      readMapSettingsFiles(vscode.workspace.fs, document.uri, document.snapshot).then((reply) => panel.webview.postMessage({ kind: 'mapStrings', ...reply }));
    const postScriptChoices = async () => {
      await panel.webview.postMessage({ kind: 'scriptChoices', choices: await this.readScriptChoices(document.uri) });
    };
    const postNotice = (error: unknown) => void panel.webview.postMessage({ kind: 'notice', message: describeError(error) });
    const addScriptText = async (label: string, text: string) => {
      if (document.isReadOnly || (await isInInstall(vscode.Uri.joinPath(document.uri, '..')))) {
        throw new Error(READ_ONLY_MESSAGE);
      }
      await addMapString(vscode.workspace.fs, document.uri, String(label).slice(0, MAX_MAP_TEXT), String(text).slice(0, MAX_MAP_TEXT));
      await postScriptChoices();
    };
    const postScriptInfo = () => {
      const near = this.resolveNear(document.uri);

      return readScriptInfo(document.snapshot, document.uri.path, (path) => this.locator.read(path, near))
        .then((info) => panel.webview.postMessage({ kind: 'scriptInfo', ...info } satisfies ScriptInfoMessage))
        .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: vscode.l10n.t('The script help could not be read: {0}', describeError(error)) }));
    };
    const saveSettingsFile = async (message: Extract<FromMapPage, { kind: 'saveMapStrings' | 'savePreview' }>) => {
      try {
        if (document.isReadOnly || (await isInInstall(vscode.Uri.joinPath(document.uri, '..')))) {
          throw new Error(READ_ONLY_MESSAGE);
        }
        if (message.kind === 'savePreview') {
          const uri = await writeMapPreview(vscode.workspace.fs, document.uri, document.snapshot);

          void panel.webview.postMessage({ kind: 'notice', message: vscode.l10n.t('Wrote the preview {0}', String(uri.path.split('/').pop())) });
          return;
        }

        const strings = { name: String(message.name).slice(0, MAX_MAP_TEXT), description: String(message.description).slice(0, MAX_MAP_TEXT) };
        const key = getMapKey(document.snapshot, document.uri);

        await writeMapSettingsStrings(vscode.workspace.fs, document.uri, document.snapshot, strings);
        const mapName = document.snapshot.worldInfo?.entries.find((entry) => entry.key === 'mapName')?.value;

        if (mapName?.type !== 'string' || mapName.value !== key) {
          this.edit(document, { kind: 'property', owner: 'world', key: 'mapName', value: { type: 'string', value: key }, label: vscode.l10n.t('Name the map {0}', key) });
          redrawSnapshotViews(document);
        }
        await postMapStrings();
        void panel.webview.postMessage({ kind: 'notice', message: vscode.l10n.t('Wrote map.str') });
      } catch (error) {
        void panel.webview.postMessage({ kind: 'notice', message: describeError(error) });
      }
    };

    panel.webview.onDidReceiveMessage((message: FromMapPage) => {
      let redraw = true;
      const editId = message?.kind === 'edit' && typeof message.id === 'number' ? message.id : undefined;
      let editError: string | undefined;

      try {
        if (message?.kind === 'ready') {
          heightsSent = false;
          playground = undefined;
          if (this.popped.has(panel)) {
            void panel.webview.postMessage({ kind: 'popped' });
          }
          const stored = readStoredBrushList(this.state);

          this.shownBrushes = stored.brushes.map((brush) => brush.name);
          void panel.webview.postMessage({ kind: 'brushes', brushes: stored.brushes });
          if (stored.skipped) {
            void panel.webview.postMessage({
              kind: 'notice',
              message: vscode.l10n.t('{0} stored map brushes could not be read, perhaps from a newer bigFS; they are kept as they are', stored.skipped),
            });
          }
          const storedPalettes = readStoredPalettes(this.state);

          void panel.webview.postMessage({ kind: 'palettes', palettes: storedPalettes.palettes });
          if (storedPalettes.error) {
            void panel.webview.postMessage({ kind: 'notice', message: vscode.l10n.t('The stored palettes could not be read, perhaps from a newer bigFS: {0}', storedPalettes.error) });
          }
          void postMapStrings();
          void postScriptInfo();
          postCreate();
        } else if (message?.kind === 'loadScriptChoices') {
          redraw = false;
          void postScriptChoices().catch(postNotice);
        } else if (message?.kind === 'openScriptText') {
          redraw = false;
          if (Array.isArray(message.path) && message.path.every(Number.isInteger)) {
            void this.host.openScriptText?.(document.uri, message.path).then(undefined, postNotice);
          }
        } else if (message?.kind === 'addMapString') {
          redraw = false;
          void addScriptText(message.label, message.text).catch(postNotice);
        } else if (message?.kind === 'writeClipboard') {
          redraw = false;
          if (typeof message.text === 'string' && message.text.length <= MAX_CLIPBOARD_TEXT) {
            const text = message.text;

            void Promise.resolve(vscode.env.clipboard.writeText(text))
              .catch(() => undefined)
              .then(() => vscode.env.clipboard.readText())
              .then((systemAfter) => (this.copied = { text, systemAfter }));
          }
        } else if (message?.kind === 'readClipboard') {
          redraw = false;
          void Promise.resolve(vscode.env.clipboard.readText()).then((system) => {
            const copied = this.copied;
            const text = copied && (system === copied.text || system === copied.systemAfter) ? copied.text : system;

            return panel.webview.postMessage({ kind: 'clipboardText', text: text.length <= MAX_CLIPBOARD_TEXT ? text : '' });
          });
        } else if (message?.kind === 'keepSettings') {
          redraw = false;
          void this.settings.keep(message.settings);
        } else if (message?.kind === 'popOut') {
          redraw = false;
          void popOut(panel).then((isMoved) => {
            if (isMoved) {
              this.popped.add(panel);
              void panel.webview.postMessage({ kind: 'popped' });
            }
          });
        } else if (message?.kind === 'loadTerrainTextures') {
          redraw = false;
          sentAhead.clear();
          objects = this.getObjectModelSources(document.uri, () => isSnowyMap(document.snapshot), () => this.readMapIniOf(document));
          void sendTerrainAssets(
            document.snapshot,
            this.getTerrainTextureSources(document.uri),
            (reply) => postTextures(reply as MapToPage),
            terrainLoads,
          );
        } else if (message?.kind === 'listTerrainTypes') {
          redraw = false;
          void this.postTerrainTypes(panel);
        } else if (message?.kind === 'listRoadTypes') {
          redraw = false;
          void this.index.whenReady().then(() =>
            panel.webview.postMessage({
              kind: 'roadTypes',
              names: listRoadTypes(this.index.getNames('Road'), (name) => this.index.findDefinitions('Road', name, this.resolveNear(document.uri)).length > 0),
            }),
          );
        } else if (message?.kind === 'addTextureClass') {
          redraw = false;

          const name = String(message.name);
          const sources = shareTextureReads(this.getTerrainTextureSources(document.uri));

          terrainLoads.prioritise([name.toLowerCase()]);
          void terrainLoads
            .run(name.toLowerCase(), async () => {
              const [width] = await Promise.all([resolveClassWidth(name, sources), postTypeTexture(name, sources)]);

              return width;
            })
            .then((width) => {
              this.edit(document, { kind: 'textureClassAdd', name, width, label: vscode.l10n.t('Add texture {0}', name) });
              redrawSnapshotViews(document);
            })
            .catch((error: unknown) => {
              void panel.webview.postMessage({ kind: 'notice', message: describeError(error) });
              void panel.webview.postMessage({ kind: 'textureClassWidth', name, refusal: describeError(error) } satisfies MapToPage);
            });
        } else if (message?.kind === 'prepareTerrainTypes') {
          redraw = false;

          const widths = new Set(message.widths.slice(0, MAX_ASSET_NAMES).map(String));
          const textures = new Set(message.textures.slice(0, MAX_ASSET_NAMES).map(String));
          const names = [...new Set([...textures, ...widths])];
          const sources = shareTextureReads(this.getTerrainTextureSources(document.uri));

          terrainLoads.prioritise(names.map((name) => name.toLowerCase()));
          for (const name of names) {
            void terrainLoads
              .run(name.toLowerCase(), () =>
                Promise.all([
                  textures.has(name) && postTypeTexture(name, sources),
                  widths.has(name) &&
                    resolveClassWidth(name, sources).then(
                      (width) => panel.webview.postMessage({ kind: 'textureClassWidth', name, width } satisfies TextureClassWidthMessage),
                      (error: unknown) => panel.webview.postMessage({ kind: 'textureClassWidth', name, refusal: describeError(error) } satisfies TextureClassWidthMessage),
                    ),
                ]),
              )
              .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
          }
        } else if (message?.kind === 'pickTerrainImages') {
          redraw = false;
          void pickTerrainImages()
            .then((files) => files && panel.webview.postMessage({ kind: 'terrainImages', files }))
            .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
        } else if (message?.kind === 'listImportTargets') {
          redraw = false;

          const services = this.host.terrainImport;

          void (services ? listImportTargets(services, this.resolveNear(document.uri)) : Promise.resolve({ targets: [], takenTextures: [] }))
            .then((reply) => panel.webview.postMessage({ kind: 'importTargets', ...reply }))
            .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
        } else if (message?.kind === 'editTerrainTexture') {
          redraw = false;
          void this.editTerrainTexture(document, panel, String(message.name)).catch((error: unknown) =>
            panel.webview.postMessage({ kind: 'notice', message: describeError(error) }),
          );
        } else if (message?.kind === 'newTerrainTexture') {
          redraw = false;
          void this.startNewTerrainTexture(document).catch((error: unknown) =>
            panel.webview.postMessage({ kind: 'notice', message: describeError(error) }),
          );
        } else if (message?.kind === 'importTerrainTextures') {
          redraw = false;
          void this.importTerrainTextures(document, panel, message.textures, message.target).catch((error: unknown) =>
            panel.webview.postMessage({ kind: 'terrainImport', names: [], message: describeError(error), isError: true }),
          );
        } else if (message?.kind === 'loadTerrainAssets') {
          redraw = false;
          void sendNamedTextures(
            message.names.slice(0, MAX_ASSET_NAMES).map(String),
            this.getTerrainTextureSources(document.uri),
            (reply) => panel.webview.postMessage(reply),
          );
        } else if (message?.kind === 'loadTextureThumbnails') {
          redraw = false;
          void sendTerrainThumbnails(
            message.names.slice(0, MAX_ASSET_NAMES).map(String),
            this.getTerrainTextureSources(document.uri),
            (reply) => panel.webview.postMessage(reply),
            terrainLoads,
          );
        } else if (message?.kind === 'loadObjectModels' && message.forThumbnail) {
          redraw = false;
          thumbnailObjects ??= this.getObjectModelSources(document.uri, () => isSnowyMap(document.snapshot), () => this.readMapIniOf(document));
          void sendObjectModels(
            message.templates.slice(0, MAX_TEMPLATE_NAMES).map(String),
            thumbnailObjects.sources,
            thumbnailObjects.sender,
            (reply) => panel.webview.postMessage({ ...reply, forThumbnail: true }),
          );
        } else if (message?.kind === 'loadObjectModels') {
          redraw = false;
          objects ??= this.getObjectModelSources(document.uri, () => isSnowyMap(document.snapshot), () => this.readMapIniOf(document));
          void sendObjectModels(
            message.templates.slice(0, MAX_TEMPLATE_NAMES).map(String),
            objects.sources,
            objects.sender,
            postTextures,
          );
        } else if (message?.kind === 'loadRoads') {
          redraw = false;
          void readRoadStyles(
            message.names.slice(0, MAX_ASSET_NAMES).map(String),
            this.getRoadStyleSources(document.uri),
          )
            .then((reply) => panel.webview.postMessage(reply))
            .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
        } else if (message?.kind === 'loadCritters') {
          redraw = false;
          void this.index
            .whenReady()
            .then(() => readCritterTemplates(message.templates.slice(0, MAX_TEMPLATES).map(String), this.getCheckFactSources(document.uri)))
            .then((critters) => panel.webview.postMessage({ kind: 'critters', critters }))
            .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
        } else if (isPlaygroundPageRequest(message)) {
          redraw = false;
          playground ??= createPlaygroundHost(
            createReaderSources(
              createObjectSceneReader({
                documents: this.documents,
                index: this.index,
                locator: this.locator,
                uri: document.uri,
              }),
              new EffectLibrary(this.index, this.locator, document.uri),
              (path) => this.locator.read(path, document.uri),
              () => this.locator.revision,
              () => this.readMapIniOf(document),
            ),
            (reply) => panel.webview.postMessage(reply),
          );
          void playground.receive(message).catch((error: unknown) =>
            panel.webview.postMessage({ kind: 'notice', message: describeError(error) }),
          );
        } else if (message?.kind === 'edit') {
          this.edit(document, message.edit);
        } else if (message?.kind === 'terrainPatch') {
          const id = Number(message.id);
          const isStale = typeof message.sequence === 'number' && message.sequence !== terrainSequence;
          const classCount = document.snapshot.blendTiles?.textureClasses.length ?? 0;

          try {
            this.edit(document, toTerrainPatchEdit(message.patch, message.edits, message.label));
            shownMap = document.snapshot;
            void panel.webview.postMessage({ kind: 'terrainApplied', id });

            const classes = document.snapshot.blendTiles?.textureClasses ?? [];

            if (classes.length > classCount) {
              void sendTerrainTextures(classes, this.getTerrainTextureSources(document.uri), postTextures, { first: classCount, queue: terrainLoads, isSentAhead });
            }

            const grown = isStale ? growTerrainRect(message.patch.rect, document.snapshot) : undefined;
            const reply = grown && toTerrainPatchMessage(document.snapshot, grown);

            if (reply) {
              void postTerrain(reply);
            }
          } catch (error) {
            const restore = toTerrainPatchMessage(document.snapshot, message.patch?.rect, !!message.patch?.cliffRecords);

            if (Array.isArray(message.edits) && message.edits.some((edit) => edit?.kind === 'textureClassAdd')) {
              void panel.webview.postMessage({ kind: 'terrainClasses', textureClasses: document.snapshot.blendTiles?.textureClasses ?? [] } satisfies MapToPage);
            }
            void panel.webview.postMessage({ kind: 'terrainApplied', id, error: describeError(error) });
            if (restore) {
              void postTerrain(restore);
            }
            throw error;
          }
        } else if (message?.kind === 'loadCatalogue') {
          redraw = false;
          this.cataloguePages.add(panel);
          void this.sendCatalogue(panel, document.uri);
        } else if (message?.kind === 'saveUserCatalogue' || message?.kind === 'importUserCatalogue' || message?.kind === 'exportUserCatalogue') {
          redraw = false;
          void this.handleUserCatalogueMessage(message, panel);
        } else if (message?.kind === 'saveBrushes') {
          redraw = false;
          void storeBrushes(this.state, message.brushes, this.shownBrushes)
            .then((brushes) => this.sendBrushes(brushes))
            .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
        } else if (message?.kind === 'importBrushes') {
          redraw = false;
          void importBrushes(this.state)
            .then((brushes) => brushes && this.sendBrushes(brushes))
            .catch((error: unknown) => panel.webview.postMessage({ kind: 'notice', message: describeError(error) }));
        } else if (message?.kind === 'exportBrushes') {
          redraw = false;
          void exportBrushes(this.state, Array.isArray(message.names) ? message.names.slice(0, MAX_MAP_BRUSHES) : []).catch((error: unknown) =>
            panel.webview.postMessage({ kind: 'notice', message: describeError(error) }),
          );
        } else if (message?.kind === 'savePalettes' || message?.kind === 'importPalettes' || message?.kind === 'exportPalettes') {
          redraw = false;
          void this.handlePaletteMessage(message, panel);
        } else if (message?.kind === 'loadTemplateSortings') {
          redraw = false;
          const readTemplateDefinition = this.createDefinitionReader(document.uri);

          void this.index
            .whenReady()
            .then(() => readTemplateSortings(this.listTemplates(), (name) => readTemplateDefinition(TEMPLATE_KEYWORDS, name)))
            .then((sortings) => panel.webview.postMessage({ kind: 'templateSortings', sortings }));
        } else if (message?.kind === 'loadWaterChoices') {
          redraw = false;
          void this.locator
            .findNames(isWaterAssetName, '**/*.{w3d,W3D,dds,DDS,tga,TGA}', this.resolveNear(document.uri))
            .then((names) => panel.webview.postMessage({ kind: 'waterChoices', choices: listWaterChoices(names) } satisfies MapToPage));
        } else if (message?.kind === 'loadCheckFacts') {
          redraw = false;
          brushTemplates = Array.isArray(message.templates) ? message.templates.slice(0, MAX_TEMPLATE_NAMES).map(String) : [];
          postCheckFacts();
        } else if (message?.kind === 'saveMapStrings' || message?.kind === 'savePreview') {
          redraw = false;
          void saveSettingsFile(message);
        } else if (message?.kind === 'newMap') {
          redraw = false;
          void vscode.commands.executeCommand('bigfs.map.newMap');
        } else if (message?.kind === 'saveMapTo') {
          redraw = false;
          void vscode.commands.executeCommand('bigfs.map.saveMapTo', document.uri);
        } else if (message?.kind === 'createMapCache') {
          redraw = false;
          void this.storeMapCacheChoice(message.addToMapCache !== false);
        } else if (message && this.creation.handle(document, message, (reply) => void panel.webview.postMessage(reply))) {
          redraw = false;
        } else if (message?.kind === 'copyToWorkspace') {
          redraw = false;
          void vscode.commands.executeCommand('bigfs.map.copyToWorkspace', document.uri);
        } else if (message?.kind === 'playSound') {
          redraw = false;
          void answerSoundRequest(message, document.uri, (reply) =>
            panel.webview.postMessage(reply),
          );
        }
      } catch (error) {
        redraw = true;
        sentBody = undefined;
        editError = describeError(error);
        void panel.webview.postMessage({
          kind: 'notice',
          message: describeError(error),
        });
        if (message?.kind === 'edit' && heightsSent) {
          void panel.webview.postMessage({ kind: 'water', ...toWaterViews(document.snapshot) });
        }
      }

      if (redraw) {
        redrawSnapshotViews(document);
      }
      if (editId !== undefined) {
        void panel.webview.postMessage({ kind: 'editApplied', id: editId, ...(editError !== undefined && { error: editError }) });
      }
    });

    addSnapshotView(document, panel, send);
  }

  public async saveCustomDocument(document: MapDocument): Promise<void> {
    await saveSnapshot(document, MAP_FORMAT);

    const state = this.creation.get(document);

    if (state.hasMapIni) {
      await writeMapIni(vscode.workspace.fs, document.uri, state.mapIni);
    }
  }

  public async saveCustomDocumentAs(
    document: MapDocument,
    destination: vscode.Uri,
  ): Promise<void> {
    await saveSnapshot(document, MAP_FORMAT, destination);
    if (document.uri.scheme === 'untitled') {
      const name = destination.path.split('/').pop()?.replace(/\.[^.]*$/, '') ?? vscode.l10n.t('Map');

      await writeMapSettingsStrings(vscode.workspace.fs, destination, document.snapshot, { name, description: '' });
      await writeMapIni(vscode.workspace.fs, destination, this.creation.get(document).mapIni);
      if (this.creation.get(document).setup.hasPreview) {
        await writeMapPreview(vscode.workspace.fs, destination, document.snapshot).catch(() => undefined);
      }
      return;
    }
    const part = getSprayPart(await this.readMapIniOf(document));

    if (part || vscode.Uri.joinPath(destination, '..').toString() !== vscode.Uri.joinPath(document.uri, '..').toString()) {
      await writeMapIni(vscode.workspace.fs, destination, part);
    }
  }

  public async revertCustomDocument(document: MapDocument): Promise<void> {
    if (document.uri.scheme === 'untitled') {
      document.snapshot = this.creation.get(document).built ?? document.snapshot;
      redrawSnapshotViews(document);
      return;
    }
    await revertSnapshot(document, MAP_FORMAT);
    this.creation.revert(document);
  }

  public async backupCustomDocument(
    document: MapDocument,
    context: vscode.CustomDocumentBackupContext,
  ): Promise<vscode.CustomDocumentBackup> {
    const backup = await backupSnapshot(document, MAP_FORMAT, context);
    const { hasMapIni, mapIni } = this.creation.get(document);

    if (!hasMapIni) {
      return backup;
    }
    const part = getBackupIniUri(context.destination);

    await vscode.workspace.fs.writeFile(part, new TextEncoder().encode(JSON.stringify({ mapIni })));
    return {
      id: backup.id,
      delete: () => {
        backup.delete();
        void vscode.workspace.fs.delete(part);
      },
    };
  }
}
