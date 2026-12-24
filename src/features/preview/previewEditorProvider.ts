import * as vscode from 'vscode';
import { createRequestSequence } from './createRequestSequence';
import { createRevisionCache } from './createRevisionCache';
import { PREVIEW_VIEW_TYPE } from '../../constants';
import type { ToolBox } from '../../core/toolRegistry';
import {
  decodeDdsTool,
  decodeTgaTool,
} from '../../formats/texture/textureTools';
import { playableAudioTool } from '../../formats/audio/audioTools';
import { buildW3dScene, loadSkeleton } from '../../formats/w3d/w3dScene';
import { createDecodeCache } from '../../node/decodeCache';
import type { DecodeCache } from '../../node/decodeCache';
import { decodePng } from '../../node/png';
import { decodeBmp } from '../../formats/texture/decodeBmp';
import { readJpegSize } from '../../formats/texture/jpegSize';
import { usesAlpha } from '../../game/imageExchange/readImageShape';
import { parseW3dAnimations } from '../../formats/w3d/w3dAnimation';
import {
  findAnimationCarrier,
  sortClipsBySkeleton,
} from '../../formats/w3d/w3dModelFinder';
import type { SkeletonClips } from '../../formats/w3d/w3dModelFinder';
import type { SceneSkeleton } from '../../formats/w3d/w3dScene';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { parseCursorFile } from '../../formats/cursor/parseCursorFile';
import { Vp6Movie } from '../../formats/vp6/container';
import type { EntryLocator } from '../../services/entryLocator';
import type { TextureRegions } from './createTextureRegions';
import type { FindRelatedModels } from './createRelatedModelSearch';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { createUvMapper } from '../../formats/w3d/w3dUvMapper';
import { setW3dUvMapper } from '../../formats/w3d/writeUvMapper';
import { setW3dMaterialValue } from '../../formats/w3d/writeMaterialValue';
import type { VertexMaterialValue } from '../../formats/w3d/writeMaterialValue';
import { readW3dHeader } from '../../formats/w3d/readW3dHeader';
import { findDetailFiles } from '../../game/objects/detailModels';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { createPreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import type { PreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import type {
  FileUse,
  FromPreviewPage,
  ToPreviewPage,
} from '../../webview/preview/protocol';
import { describeError } from '../../core/errors';
import { getFileName as getPathFileName } from '../../core/paths';
import { getTextureCandidates } from '../../formats/ini/sageIniAssets';
import { encodeFileEditBackup, readFileEditBackup } from '../../core/fileEditBackup';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ModelEditFile, ModelEditor, ModelEdits } from '../../services/createModelEdits';
import { findHeldElsewhere, PreviewDocument } from './previewDocument';
import { writeEditedFiles } from './writeEditedFiles';
import type { EditedFilesWrite } from './writeEditedFiles';
import type { EditedFile } from '../../core/createFileEditHistory';
import type { TextureOverrides } from '../../services/textureOverrides';
import type { TextureModels } from '../../services/textureModels';
import { loadSceneTexture } from '../../formats/w3d/w3dSceneDraws';
import { describeFileLocation } from '../../services/archives/describeFileLocation';
import type { TextureChangeListener } from './createTextureChangeFeed';
import { createTextureReloads } from './createTextureReloads';
import { findTextureSources, findTextureUri } from './findTextureSources';
import { runTextureAction } from './runTextureAction';

const getFileName = (uri: vscode.Uri) =>
  getPathFileName(uri.path).toLowerCase();

const findSettingsStore = (
  uri: vscode.Uri,
  stores: { model: PreviewSettingsStore; texture: PreviewSettingsStore },
): PreviewSettingsStore | undefined => {
  const extension = uri.path.slice(uri.path.lastIndexOf('.')).toLowerCase();

  return extension === '.w3d'
    ? stores.model
    : ['.tga', '.dds', '.png', '.bmp'].includes(extension)
      ? stores.texture
      : undefined;
};

export type WatchFile = (uri: vscode.Uri, onChange: (changed?: readonly string[]) => void) => vscode.Disposable;

export type WatchTextures = (listener: TextureChangeListener) => vscode.Disposable;

const RELOAD_DELAY = 300;
const PROGRESS_INTERVAL = 250;

const MAPPED_IMAGE_DEFINITION = /^MappedImage\s/i;

const findFileUses = (fileName: string): Thenable<FileUse[]> =>
  vscode.commands
    .executeCommand<FileUse[] | undefined>('bigfs.findFileUses', fileName)
    .then(
      (uses) => uses ?? [],
      () => [],
    );

type PreviewMessage = Extract<
  ToPreviewPage,
  {
    kind: 'texture' | 'audio' | 'video' | 'cursor' | 'model' | 'error';
  }
>;

interface DocumentFiles {
  readOwn(): Promise<Uint8Array>;
  read(fileName: string): Promise<Uint8Array | undefined>;
}

const buildMessage = async (
  uri: vscode.Uri,
  tools: ToolBox,
  decoding: DecodeCache,
  locator: EntryLocator,
  files: DocumentFiles,
  openMovie: (movie: Vp6Movie) => void,
): Promise<PreviewMessage> => {
  const extension = uri.path.slice(uri.path.lastIndexOf('.')).toLowerCase();

  try {
    const read = await files.readOwn();
    const bytes = isEarWrapped(read) ? decompressEar(read) : read;

    switch (extension) {
      case '.tga':
        return { kind: 'texture', ...(await tools.use(decodeTgaTool)(bytes)) };
      case '.dds':
        return { kind: 'texture', ...(await tools.use(decodeDdsTool)(bytes)) };
      case '.png': {
        const image = decodePng(bytes);

        return { kind: 'texture', format: 'PNG', hasAlpha: usesAlpha(image), levels: [image] };
      }
      case '.bmp': {
        const image = decodeBmp(bytes);

        return { kind: 'texture', format: 'BMP', hasAlpha: usesAlpha(image), levels: [image] };
      }
      case '.jpg':
      case '.jpeg': {
        const size = readJpegSize(bytes);

        return {
          kind: 'error',
          message: size
            ? vscode.l10n.t('A JPEG of {0}×{1}; bigFS shows no picture of JPEG files, but holds the edits made in another program here until saved.', size[0], size[1])
            : vscode.l10n.t('Not a JPEG file'),
        };
      }
      case '.wav':
        return {
          kind: 'audio',
          ...(await tools.use(playableAudioTool)(bytes)),
        };
      case '.cur':
      case '.ani':
        return {
          kind: 'cursor',
          ...parseCursorFile(bytes, { decodePng }),
        };
      case '.vp6': {
        const movie = new Vp6Movie(bytes);

        openMovie(movie);

        return {
          kind: 'video',
          width: movie.header.width,
          height: movie.header.height,
          frameCount: movie.frameCount,
          framesPerSecond: movie.framesPerSecond,
          hasAlpha: movie.hasAlpha,
        };
      }
      case '.w3d': {
        const loadFile = (fileName: string) => files.read(fileName);
        const scene = await buildW3dScene(bytes, loadFile, decoding.tools, decoding.decodePng);

        if (!scene.meshes.length && scene.animation && scene.skeleton) {
          const fromIni = await vscode.commands
            .executeCommand<
              string | undefined
            >('bigfs.findModelForAnimation', getFileName(uri))
            .then(
              (found) => found,
              () => undefined,
            );
          const carrier = await findAnimationCarrier(
            scene.skeleton.name,
            fromIni && `${fromIni.replace(/\.w3d$/i, '')}.w3d`,
            () =>
              locator.findNames(
                (name) => name.endsWith('.w3d'),
                '**/*.{w3d,W3D}',
                uri,
              ),
            loadFile,
            tools,
          );

          return {
            kind: 'model',
            ...(carrier.scene ?? scene),
            animation: scene.animation,
            animationSkeleton: scene.skeleton,
            shownOn: carrier.scene && carrier.name,
          };
        }
        return { kind: 'model', ...scene };
      }
      default:
        return { kind: 'error', message: vscode.l10n.t('No preview for {0} files', extension) };
    }
  } catch (error) {
    return {
      kind: 'error',
      message: describeError(error),
    };
  }
};

export const renderHtml = (
  webview: vscode.Webview,
  modelScript: vscode.Uri,
  settingsBlock = '',
): string =>
  renderWebviewPage({
    allow: {
      img: 'blob: data:',
      media: 'blob:',
      script: webview.cspSource,
    },
    styleSources: `${webview.cspSource} 'unsafe-inline'`,
    scriptFiles: [webview.asWebviewUri(modelScript).toString()],
    style: `
  body { margin: 0; padding: 0; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  header { position: sticky; top: 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 12px; background: var(--vscode-editor-background); border-bottom: 1px solid var(--vscode-panel-border); z-index: 1; }
  header[hidden] { display: none; }
  button, select { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: none; padding: 3px 8px; border-radius: 2px; font: inherit; cursor: pointer; }
  button[aria-pressed="true"] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .status { margin-left: auto; opacity: 0.8; }
  .content { display: flex; align-items: flex-start; }
  main { flex: 1; min-width: 0; padding: 12px; }
  aside { flex: none; width: 260px; box-sizing: border-box; padding: 12px; max-height: calc(100vh - 44px); overflow-y: auto; position: sticky; top: 44px; border-left: 1px solid var(--vscode-panel-border); }
  aside[hidden], .splitter[hidden] { display: none; }
  body.model-page { height: 100vh; overflow: hidden; }
  body.model-page .content { height: 100%; }
  body.model-page main { height: 100%; padding: 0; }
  body.texture-page { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  body.texture-page header { flex: none; position: static; }
  body.texture-page .content { flex: 1; min-height: 0; align-items: stretch; }
  body.texture-page main { overflow: auto; }
  body.texture-page aside { max-height: none; position: static; border-left: none; }
  .splitter { flex: none; width: 4px; cursor: col-resize; background: var(--vscode-panel-border); touch-action: none; }
  .splitter:hover { background-color: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder)); }
  aside h3, aside h4 { margin: 0 0 6px; }
  aside h4 { margin-top: 10px; opacity: 0.8; }
  aside .detail { margin-bottom: 8px; }
  aside .detail p { margin: 6px 0; opacity: 0.8; }
  aside .edges { display: grid; grid-template-columns: max-content 1fr; gap: 4px 8px; margin-top: 6px; }
  aside input { width: 100%; box-sizing: border-box; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 2px 4px; }
  .where { display: inline-block; margin-left: 6px; color: var(--vscode-descriptionForeground); text-decoration: none; }
  aside .item { display: flex; width: 100%; text-align: left; margin-bottom: 2px; white-space: nowrap; }
  aside .item > span:first-child { flex: 0 0 auto; max-width: 65%; overflow: hidden; text-overflow: ellipsis; }
  aside .item > .where { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; text-align: right; }
  .side-group { margin: 8px 0 2px; font-size: 11px; color: var(--vscode-descriptionForeground); }
  .side-row { display: flex; gap: 8px; width: 100%; box-sizing: border-box; padding: 2px 6px; text-align: left; white-space: nowrap; color: inherit; background: none; }
  .side-row:hover { background: var(--vscode-list-hoverBackground); }
  .side-row[aria-pressed="true"] { color: var(--vscode-list-activeSelectionForeground, #fff); background: var(--vscode-list-activeSelectionBackground, #0e639c); }
  .side-row > span:first-child { flex: 0 0 auto; max-width: 65%; overflow: hidden; text-overflow: ellipsis; }
  .side-row > .where { flex: 1 1 0; min-width: 0; margin-left: 0; overflow: hidden; text-overflow: ellipsis; text-align: right; color: inherit; opacity: 0.7; }
  .side-more { margin: 2px 0 0 6px; }
  .mapper-stage { margin: 4px 0 8px 12px; }
  .mapper-stage select { width: 100%; box-sizing: border-box; margin: 2px 0; }
  .mapper-stage .edges { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 8px; align-items: center; }
  .texture-row { display: flex; align-items: stretch; }
  .texture-open { display: flex; flex: 1 1 auto; min-width: 0; gap: 6px; align-items: center; padding: 2px 4px; text-align: left; color: inherit; background: none; }
  .texture-open:hover:not(:disabled), .texture-more:hover { background: var(--vscode-list-hoverBackground); }
  .texture-open:disabled { cursor: default; }
  .texture-text { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
  .texture-name, .texture-detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .texture-detail, .menu-detail { font-size: 11px; color: var(--vscode-descriptionForeground); }
  .texture-open > .where { flex: 0 1 auto; max-width: 40%; margin-left: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .where.missing { color: var(--vscode-errorForeground); }
  .texture-more { flex: none; padding: 0 6px; color: inherit; background: none; }
  .texture-thumbnail { flex: none; width: 28px; height: 28px; background: repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0 / 8px 8px; }
  .texture-thumbnail.missing { background: none; outline: 1px dashed var(--vscode-errorForeground); outline-offset: -1px; }
  .menu { position: fixed; z-index: 20; min-width: 190px; max-width: 360px; max-height: calc(100vh - 8px); overflow: auto; padding: 4px 0; color: var(--vscode-menu-foreground, var(--vscode-foreground)); background: var(--vscode-menu-background, var(--vscode-editorWidget-background, Canvas)); border: 1px solid var(--vscode-menu-border, var(--vscode-widget-border, var(--vscode-panel-border))); border-radius: 5px; box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.35)); outline: none; }
  .menu .menu-item { display: grid; grid-template-columns: 16px 1fr auto; gap: 6px; align-items: center; width: 100%; padding: 3px 12px 3px 6px; color: inherit; background: transparent; border-radius: 0; text-align: left; white-space: nowrap; }
  .menu .menu-item.has-icon { grid-template-columns: 28px 1fr auto; }
  .menu .menu-label { display: flex; flex-direction: column; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .menu .menu-item:hover:not(:disabled), .menu .menu-item:focus { color: var(--vscode-menu-selectionForeground, inherit); background: var(--vscode-menu-selectionBackground, var(--vscode-list-activeSelectionBackground)); outline: none; }
  .menu .menu-item:disabled { opacity: 0.45; cursor: default; }
  .menu .menu-heading { padding: 4px 12px 2px; font-size: 11px; color: var(--vscode-descriptionForeground); }
  .uses > div { display: flex; align-items: flex-start; gap: 6px; padding: 2px 0; }
  .uses > div > a { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  .uses > div > button { flex: none; }
  .stage { display: inline-block; line-height: 0; position: relative; }
  .stage.checker { background: repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0 / 16px 16px; }
  .stage.black { background: #000; }
  .stage.white { background: #fff; }
  canvas.pixelated { image-rendering: pixelated; }
  .error { color: var(--vscode-errorForeground); }
  audio { width: min(600px, 100%); margin-top: 8px; }
  .sound-uses { margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  .sound-uses h3 { margin: 0 0 6px; }
  canvas.wave { display: block; width: min(600px, 100%); height: 64px; margin-top: 12px; color: var(--vscode-foreground); cursor: pointer; touch-action: none; }
  canvas.video { display: block; max-width: 100%; image-rendering: auto; }
  canvas.video.checker { background: repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0 / 16px 16px; }
  .controls { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; flex-wrap: wrap; }
  .controls input[type=range] { flex: 1; min-width: 120px; }
  dl { display: grid; grid-template-columns: max-content auto; gap: 4px 16px; margin: 0; }
  dt { opacity: 0.8; }
`,
    body: `${settingsBlock}
<header id="toolbar" hidden>
  <span id="zoom"></span>
  <select id="channels" title="${vscode.l10n.t('Channels')}">
    <option value="rgba">RGBA</option>
    <option value="rgb">RGB</option>
    <option value="alpha">${vscode.l10n.t('Alpha')}</option>
  </select>
  <select id="background" title="${vscode.l10n.t('Background')}">
    <option value="checker">${vscode.l10n.t('Checker')}</option>
    <option value="black">${vscode.l10n.t('Black')}</option>
    <option value="white">${vscode.l10n.t('White')}</option>
  </select>
  <select id="level" title="${vscode.l10n.t('Mip level')}"></select>
  <span id="edit"></span>
  <button id="popout" title="${vscode.l10n.t('Open this editor in its own window, with more room for the texture and what uses it')}">${vscode.l10n.t('Pop out')}</button>
  <span class="status" id="status"></span>
</header>
<div class="content">
  <main id="main"></main>
  <aside id="regions" hidden></aside>
</div>`,
  });

export class PreviewEditorProvider
  implements vscode.CustomEditorProvider<PreviewDocument>, ModelEditor
{
  private readonly changeEmitter = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<PreviewDocument>>();
  public readonly onDidChangeCustomDocument = this.changeEmitter.event;
  private readonly documents = new Map<string, PreviewDocument>();
  private readonly settings: { model: PreviewSettingsStore; texture: PreviewSettingsStore };
  private readonly decoding: DecodeCache;

  public constructor(
    private readonly tools: ToolBox,
    private readonly locator: EntryLocator,
    private readonly extensionUri: vscode.Uri,
    private readonly regions: TextureRegions,
    private readonly findRelated: FindRelatedModels,
    state: vscode.Memento,
    private readonly watchFile: WatchFile,
    private readonly archives: ArchiveModel,
    private readonly overrides?: TextureOverrides,
    private readonly textureModels?: TextureModels,
    private readonly watchTextures?: WatchTextures,
  ) {
    this.decoding = createDecodeCache(tools, decodePng);
    this.settings = {
      model: createPreviewSettingsStore(state, 'model'),
      texture: createPreviewSettingsStore(state, 'texture'),
    };
  }

  public static register(
    tools: ToolBox,
    locator: EntryLocator,
    extensionUri: vscode.Uri,
    regions: TextureRegions,
    findRelated: FindRelatedModels,
    state: vscode.Memento,
    watchFile: WatchFile,
    archives: ArchiveModel,
    modelEdits: ModelEdits,
    overrides?: TextureOverrides,
    textureModels?: TextureModels,
    watchTextures?: WatchTextures,
  ): vscode.Disposable {
    const provider = new PreviewEditorProvider(
      tools,
      locator,
      extensionUri,
      regions,
      findRelated,
      state,
      watchFile,
      archives,
      overrides,
      textureModels,
      watchTextures,
    );

    return vscode.Disposable.from(
      provider.changeEmitter,
      modelEdits.provide(provider),
      vscode.window.registerCustomEditorProvider(PREVIEW_VIEW_TYPE, provider, {
        supportsMultipleEditorsPerDocument: true,
      }),
    );
  }

  private async readFile(document: PreviewDocument, fileName: string): Promise<Uint8Array | undefined> {
    return document.findByName(fileName)?.content ?? (await this.locator.read(fileName, document.uri));
  }

  private async readOwn(document: PreviewDocument): Promise<Uint8Array> {
    const edited = document.findOwn();

    if (edited?.content) {
      return edited.content;
    }
    const found = edited && (await this.locator.read(getFileName(document.uri), document.uri));

    return found ?? vscode.workspace.fs.readFile(document.uri);
  }

  public async apply(model: vscode.Uri, files: readonly ModelEditFile[], label: string): Promise<void> {
    if (!this.documents.has(model.toString())) {
      await vscode.commands.executeCommand('vscode.openWith', model, PREVIEW_VIEW_TYPE, {
        viewColumn: vscode.ViewColumn.Beside,
        preserveFocus: true,
      });
    }
    const document = this.documents.get(model.toString());

    if (!document) {
      throw new Error(vscode.l10n.t('{0} could not be opened to take the edit', getFileName(model)));
    }
    const keys = files.map((file) => file.uri.toString());
    const saved = new Map<string, Uint8Array | undefined>();

    for (const file of files.filter((each) => !document.history.find(each.uri.toString()))) {
      saved.set(file.uri.toString(), await Promise.resolve(vscode.workspace.fs.readFile(file.uri)).catch(() => undefined));
    }
    await document.whenSaved();
    const held = findHeldElsewhere(document, this.documents.values(), keys);

    if (held) {
      throw new Error(
        vscode.l10n.t('{0} is edited, unsaved, in the editor of {1}; save or revert it there first, so the two edits do not write over each other', getFileName(vscode.Uri.parse(held.key)), getFileName(held.document.uri)),
      );
    }
    const step = document.record(
      files.map((file) => ({ key: file.uri.toString(), content: file.content })),
      (key) => saved.get(key),
    );

    this.changeEmitter.fire({
      document,
      label,
      undo: () => document.undo(step),
      redo: () => document.redo(step),
    });
  }

  private async editMapper(
    document: PreviewDocument,
    received: Extract<FromPreviewPage, { kind: 'editMapper' }>,
  ): Promise<void> {
    const read = await this.readOwn(document);
    const tree = readW3dChunkTree(isEarWrapped(read) ? decompressEar(read) : read);
    const changed =
      !('error' in tree) &&
      setW3dUvMapper(
        tree.chunks,
        { container: received.container, mesh: received.mesh, material: received.material, stage: received.stage === 1 ? 1 : 0 },
        createUvMapper(received.type, received.values),
      );

    if (!changed) {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('{0} has no material {1} on mesh {2} to change', getFileName(document.uri), received.material, received.mesh),
      );
      return;
    }
    await this.apply(
      document.uri,
      [{ uri: document.uri, content: writeW3dChunkTree(changed) }],
      vscode.l10n.t('Change texture mapper'),
    );
  }

  private async editMaterialValue(
    document: PreviewDocument,
    received: Extract<FromPreviewPage, { kind: 'editMaterialValue' }>,
  ): Promise<void> {
    const read = await this.readOwn(document);
    const tree = readW3dChunkTree(isEarWrapped(read) ? decompressEar(read) : read);
    const target = { container: received.container, mesh: received.mesh, material: received.material };
    const changed =
      !('error' in tree) &&
      setW3dMaterialValue(
        tree.chunks,
        received.table === 'vertex'
          ? { ...target, table: 'vertex', name: received.name as VertexMaterialValue }
          : { ...target, table: 'fx', name: received.name },
        received.values,
      );

    if (!changed) {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('{0} has no value {1} on material {2} of mesh {3} to change', getFileName(document.uri), received.name, received.material, received.mesh),
      );
      return;
    }
    await this.apply(
      document.uri,
      [{ uri: document.uri, content: writeW3dChunkTree(changed) }],
      vscode.l10n.t('Change material value'),
    );
  }

  public async save(model: vscode.Uri): Promise<boolean> {
    await Promise.resolve(vscode.workspace.save(model)).catch(() => undefined);
    const document = this.documents.get(model.toString());

    return !!document && !document.history.listUnsaved().length;
  }

  public find(model: vscode.Uri, name: string): { content: Uint8Array | undefined } | undefined {
    return this.documents.get(model.toString())?.findByName(name);
  }

  public async saveCustomDocument(document: PreviewDocument): Promise<void> {
    let failed: EditedFilesWrite['failed'] = [];

    try {
      await document.save(async (files) => {
        const result = await writeEditedFiles(
          this.archives,
          files.map((file) => ({ uri: vscode.Uri.parse(file.key), content: file.content })),
        );

        failed = result.failed;
        return result.written.map((file) => ({ key: file.uri.toString(), content: file.content }));
      });
    } catch (error) {
      if (error instanceof WriteRefusedError) {
        void showErrorWithActions(error.message, error, () => vscode.workspace.save(document.uri));
        throw new vscode.CancellationError();
      }
      throw error;
    }
    if (failed.length) {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('Saving {0} could not remove {1}; the rest is written, and saving again tries the removal again.', getFileName(document.uri), failed.map(({ file, reason }) => `${getFileName(file.uri)} (${reason})`).join(', ')),
      );
      throw new vscode.CancellationError();
    }
  }

  public async saveCustomDocumentAs(document: PreviewDocument, destination: vscode.Uri): Promise<void> {
    const others = document.listOtherUnsaved();

    if (others.length) {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('Save As writes {0} alone, but the unsaved edit also changed {1}. Save (Ctrl+S) writes them all where they belong.', getFileName(document.uri), others.map((file) => getFileName(vscode.Uri.parse(file.key))).join(', ')),
      );
      throw new vscode.CancellationError();
    }
    await vscode.workspace.fs.writeFile(destination, await this.readOwn(document));
  }

  public revertCustomDocument(document: PreviewDocument): Promise<void> {
    document.revert();
    return Promise.resolve();
  }

  public async backupCustomDocument(
    document: PreviewDocument,
    context: vscode.CustomDocumentBackupContext,
  ): Promise<vscode.CustomDocumentBackup> {
    await vscode.workspace.fs.writeFile(context.destination, encodeFileEditBackup(document.history.listUnsaved()));
    return {
      id: context.destination.toString(),
      delete: () => void Promise.resolve(vscode.workspace.fs.delete(context.destination)).catch(() => undefined),
    };
  }

  private async findAnimations(
    skeleton: SceneSkeleton,
    document: PreviewDocument,
  ): Promise<SkeletonClips> {
    const name = skeleton.name.toLowerCase();
    const prefix = `${name.replace(/_skl$/, '')}_`;
    const names = await this.locator.findNames(
      (each) =>
        each.startsWith(prefix) &&
        each.endsWith('.w3d') &&
        each !== `${name}.w3d`,
      '**/*.{w3d,W3D}',
      document.uri,
    );

    return sortClipsBySkeleton(
      skeleton,
      names,
      (fileName) => this.readFile(document, fileName),
      this.tools,
    );
  }

  private async addDetail(shown: ToPreviewPage, document: PreviewDocument): Promise<ToPreviewPage> {
    if (shown.kind !== 'model' || !shown.meshes.length) {
      return shown;
    }

    const detail = await findDetailFiles(
      shown.relatedFile ?? shown.shownOn ?? getFileName(document.uri),
      async (file) => {
        try {
          const read = await this.readFile(document, file);

          return read && readW3dHeader(isEarWrapped(read) ? decompressEar(read) : read).hierarchy;
        } catch {
          return undefined;
        }
      },
    ).catch(() => undefined);

    return detail ? { ...shown, detail } : shown;
  }

  private async buildRetexturedModel(
    file: string | undefined,
    shown: ToPreviewPage,
    document: PreviewDocument,
    textures: TextureLayers,
  ): Promise<ToPreviewPage> {
    const uri = document.uri;
    const carrier = shown.kind === 'model' ? shown.shownOn : undefined;
    const name = file ?? carrier;

    try {
      const read = name
        ? await this.readFile(document, name)
        : await this.readOwn(document);

      if (!read) {
        return {
          kind: 'modelError',
          file: name ?? getFileName(uri),
          message: vscode.l10n.t('{0} is not in any archive or folder', String(name)),
        };
      }

      const scene = await buildW3dScene(
        isEarWrapped(read) ? decompressEar(read) : read,
        (fileName: string) => this.readFile(document, fileName),
        this.decoding.tools,
        this.decoding.decodePng,
        textures,
        async (fileName) => !!(await this.locator.findUri(fileName, uri)),
      );

      return { kind: 'model', ...scene, relatedFile: file, isRetextured: true };
    } catch (error) {
      return { kind: 'modelError', file: name ?? getFileName(uri), message: describeError(error) };
    }
  }

  private async buildRelatedModel(
    file: string,
    document: PreviewDocument,
  ): Promise<ToPreviewPage> {
    try {
      const read = await this.readFile(document, file);

      if (!read) {
        return {
          kind: 'modelError',
          file,
          message: vscode.l10n.t('{0} is not in any archive or folder', file),
        };
      }

      const scene = await buildW3dScene(
        isEarWrapped(read) ? decompressEar(read) : read,
        (fileName: string) => this.readFile(document, fileName),
        this.decoding.tools,
        this.decoding.decodePng,
      );

      return { kind: 'model', ...scene, relatedFile: file };
    } catch (error) {
      return { kind: 'modelError', file, message: describeError(error) };
    }
  }

  private async listTextureModels(uri: vscode.Uri, post: (message: ToPreviewPage) => Promise<void>): Promise<void> {
    if (!this.textureModels) {
      return;
    }
    let lastSent = 0;
    const models = await this.textureModels.find(getFileName(uri), uri, (progress) => {
      const now = Date.now();

      if (now - lastSent >= PROGRESS_INTERVAL) {
        lastSent = now;
        void post({ kind: 'textureModels', models: [], progress });
      }
    });

    await post({ kind: 'textureModels', models });
  }

  private findTextureSources(document: PreviewDocument, textures: readonly { stem: string; name: string }[]) {
    return findTextureSources(textures, {
      findUri: (fileName) => this.locator.findUri(fileName, document.uri),
      isGameFile: (uri) => this.archives.isReadOnlyUri(uri),
      describe: (uri) => describeFileLocation(this.archives, uri),
    });
  }

  private async readBackup(uri: vscode.Uri, backupId: string): Promise<EditedFile[]> {
    const decoded = await readFileEditBackup(() => vscode.workspace.fs.readFile(vscode.Uri.parse(backupId)));

    if ('error' in decoded) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('The unsaved edits of {0} kept over the restart could not be restored ({1}); it opens as saved.', getFileName(uri), decoded.error),
      );
      return [];
    }
    return decoded;
  }

  public async openCustomDocument(
    uri: vscode.Uri,
    { backupId }: vscode.CustomDocumentOpenContext,
  ): Promise<PreviewDocument> {
    const document = new PreviewDocument(uri, backupId ? await this.readBackup(uri, backupId) : []);
    const key = uri.toString();

    this.documents.set(key, document);
    document.onDidDispose(() => {
      if (this.documents.get(key) === document) {
        this.documents.delete(key);
      }
    });
    return document;
  }

  public async resolveCustomEditor(
    document: PreviewDocument,
    panel: vscode.WebviewPanel,
  ): Promise<void> {
    const scripts = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [scripts],
    };
    const settings = findSettingsStore(document.uri, this.settings);

    panel.webview.html = renderHtml(
      panel.webview,
      vscode.Uri.joinPath(scripts, 'model.js'),
      settings?.renderBlock(),
    );

    let movie: Vp6Movie | undefined;
    let attached: vscode.Disposable | undefined;
    let isDisposed = false;
    const modelRequests = createRequestSequence();
    const textureRequests = createRequestSequence();
    const clipLists = createRevisionCache<Promise<SkeletonClips>>(
      () => this.locator.revision,
    );
    const textureReloads = createTextureReloads({
      readTexture: (name) =>
        loadSceneTexture(name, (fileName) => this.readFile(document, fileName), this.decoding.tools, this.decoding.decodePng),
      findSources: (textures) => this.findTextureSources(document, textures),
      getDigest: (image) => this.decoding.getDigest(image),
      sendImage: async (stem, image) => {
        const built = await message;

        if (built.kind === 'model') {
          built.textures = built.textures.map((texture, at) => (built.textureStems?.[at] === stem ? image : texture));
        }
        await post({ kind: 'textureReload', stem, image } satisfies ToPreviewPage);
      },
      sendSources: (sources) => post({ kind: 'textureSources', sources } satisfies ToPreviewPage),
      rebuildModel: () => reload(undefined, 0),
    });
    const overrideWatch = this.overrides?.watch({
      draws: (stem) => textureReloads.draws(stem),
      show: (stem, image) => void post({ kind: 'textureOverride', stem, image } satisfies ToPreviewPage),
      reload: (stem) => void textureReloads.reload(stem),
    });
    const post = async (reply: unknown): Promise<void> => {
      if (isDisposed) {
        return;
      }
      await panel.webview.postMessage(reply);
      const sent = reply as ToPreviewPage;

      if (sent.kind === 'model') {
        textureReloads.note(sent);
        if (sent.textureStems?.length) {
          overrideWatch?.showHeld();
        }
      }
    };
    const ownName = getFileName(document.uri);
    let readNames = new Set<string>();
    const build = () => {
      const names = new Set([ownName]);

      readNames = names;
      return buildMessage(
        document.uri,
        this.tools,
        this.decoding,
        this.locator,
        {
          readOwn: () => this.readOwn(document),
          read: (fileName) => {
            names.add(fileName.toLowerCase());
            return this.readFile(document, fileName);
          },
        },
        (opened) => {
          movie = opened;
        },
      ).then((built) => this.addDetail(built, document));
    };
    let message = build();
    let reloadTimer: NodeJS.Timeout | undefined;
    let isReady = false;
    const reload = (changed?: readonly string[], delay = RELOAD_DELAY) => {
      if (changed && !changed.some((name) => readNames.has(name))) {
        return;
      }
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(async () => {
        if (isDisposed) {
          return;
        }
        message = build();
        const isCurrent = modelRequests.begin();
        const built = await message;

        if (isReady && built.kind === 'model') {
          if (isCurrent()) {
            await post(built);
          }
        } else if (!isDisposed) {
          panel.webview.html = renderHtml(panel.webview, vscode.Uri.joinPath(scripts, 'model.js'), settings?.renderBlock());
        }
      }, delay);
    };
    const watch = vscode.Disposable.from(
      this.watchFile(document.uri, reload),
      document.onDidChange(() => reload(undefined, 0)),
      this.watchTextures?.((stems) => void textureReloads.reloadChanged(stems)) ?? { dispose: () => undefined },
    );
    const subscription = panel.webview.onDidReceiveMessage(
      async (received: FromPreviewPage) => {
        if (received.kind === 'ready') {
          isReady = true;
          const isCurrent = modelRequests.begin();
          const built = await message;

          await post(built);

          if (isDisposed) {
            return;
          }
          if (built.kind === 'model') {
            void this.findRelated(document.uri).then((found) =>
              post({ kind: 'related', file: getFileName(document.uri), ...found }),
            );
          }

          attached?.dispose();
          if (built.kind === 'texture' && built.levels[0]) {
            attached = this.regions.attach(
              document.uri,
              [built.levels[0].width, built.levels[0].height],
              (regionsMessage) => void post(regionsMessage),
            );
            void this.listTextureModels(document.uri, post);
          }
          if (built.kind === 'model' && built.skeleton) {
            const clips = await clipLists.get(
              built.skeleton.name.toLowerCase(),
              () => this.findAnimations(built.skeleton!, document),
            );

            if (isCurrent()) {
              await post({ kind: 'animations', ...clips });
            }
          }
          if (built.kind === 'model' || built.kind === 'audio') {
            await post({ kind: 'uses', uses: await findFileUses(getFileName(document.uri)) });
          } else if (built.kind === 'texture') {
            const uses = await findFileUses(getTextureCandidates(getFileName(document.uri))[0]);

            await post({
              kind: 'uses',
              uses: uses.filter((use) => !MAPPED_IMAGE_DEFINITION.test(use.owner ?? '')),
            });
          }
        } else if (received.kind === 'showModel') {
          const isCurrentTexture = textureRequests.begin();

          if (received.textures) {
            const retextured = await this.buildRetexturedModel(
              received.file,
              await message,
              document,
              received.textures,
            );

            if (isCurrentTexture()) {
              await post(retextured);
            }
            return;
          }

          const isCurrent = modelRequests.begin();
          const shown = received.file
            ? await this.addDetail(
                await this.buildRelatedModel(received.file, document),
                document,
              )
            : await message;

          if (!isCurrent()) {
            return;
          }
          await post(shown);
          if (shown.kind === 'model') {
            const skeleton = shown.skeleton;
            const clips = skeleton
              ? await clipLists.get(skeleton.name.toLowerCase(), () =>
                  this.findAnimations(skeleton, document),
                )
              : { own: [], foreign: [] };

            if (isCurrent()) {
              await post({ kind: 'animations', ...clips });
            }
          }
        } else if (received.kind === 'keepSettings') {
          await settings?.keep(received.settings);
        } else if (received.kind === 'popOut') {
          if (!panel.active) {
            panel.reveal();
          }
          await vscode.commands.executeCommand(
            'workbench.action.moveEditorToNewWindow',
          );
        } else if (received.kind === 'editRegion') {
          await this.regions.edit(document.uri, received.id, received.rect);
        } else if (received.kind === 'previewObject') {
          await vscode.commands.executeCommand(
            'bigfs.previewObject',
            vscode.Uri.parse(received.uri),
            received.line,
          );
        } else if (received.kind === 'reveal') {
          const position = new vscode.Position(received.line || 0, 0);

          await vscode.window.showTextDocument(vscode.Uri.parse(received.uri), {
            selection: new vscode.Range(position, position),
          });
        } else if (received.kind === 'openModel') {
          const found = await this.locator.findUri(received.file, document.uri);

          if (found) {
            await vscode.commands.executeCommand('vscode.openWith', found, PREVIEW_VIEW_TYPE, vscode.ViewColumn.Active);
          } else {
            void vscode.window.showErrorMessage(vscode.l10n.t('{0} is not in any archive or folder', received.file));
          }
        } else if (received.kind === 'editImage') {
          await vscode.commands.executeCommand('bigfs.editImage', document.uri);
        } else if (received.kind === 'normalMap') {
          await vscode.commands.executeCommand('bigfs.textureNormalMap', document.uri);
        } else if (received.kind === 'openTexture') {
          const found = await findTextureUri(received.texture, (fileName) => this.locator.findUri(fileName, document.uri));

          if (found) {
            await vscode.commands.executeCommand('vscode.openWith', found, PREVIEW_VIEW_TYPE, vscode.ViewColumn.Beside);
          } else {
            void vscode.window.showErrorMessage(vscode.l10n.t('{0} is not in any archive or folder', received.texture));
          }
        } else if (received.kind === 'textureAction') {
          const model = received.file ? await this.locator.findUri(received.file, document.uri) : undefined;

          await runTextureAction(received.action, received.texture, model ?? document.uri, {
            findTextureUri: (name) => findTextureUri(name, (fileName) => this.locator.findUri(fileName, document.uri)),
            executeCommand: (command, ...args) => vscode.commands.executeCommand(command, ...args),
            showError: (text) => void vscode.window.showErrorMessage(text),
          });
        } else if (received.kind === 'upscale') {
          await vscode.commands.executeCommand('bigfs.upscaleTextures', document.uri);
        } else if (received.kind === 'editMapper') {
          await this.editMapper(document, received);
        } else if (received.kind === 'editMaterialValue') {
          await this.editMaterialValue(document, received);
        } else if (received.kind === 'editModel') {
          await vscode.commands.executeCommand('bigfs.editModel', document.uri);
        } else if (received.kind === 'saveCursorFrame' && Number.isInteger(received.index)) {
          await vscode.commands.executeCommand('bigfs.exportCursorPng', document.uri, received.index);
        } else if (received.kind === 'videoFrame' && movie) {
          const index = received.index;

          try {
            const pixels = movie.decodeFrame(index);

            await post({
              kind: 'videoFrame',
              index,
              pixels: new Uint8Array(pixels.buffer),
            });
          } catch (error) {
            await post({
              kind: 'videoError',
              message: describeError(error),
            });
          }
        } else if (received.kind === 'animation') {
          const name = received.file;
          let reply: ToPreviewPage;

          try {
            const bytes = await this.readFile(document, name);
            const [animation] = bytes ? parseW3dAnimations(bytes) : [];

            reply = animation
              ? {
                  kind: 'animation',
                  file: name,
                  animation,
                  skeleton: await loadSkeleton(
                    animation.hierarchyName,
                    (fileName) => this.readFile(document, fileName),
                    this.tools,
                  ),
                }
              : {
                  kind: 'animationError',
                  message: vscode.l10n.t('{0} holds no animation', name),
                };
          } catch (error) {
            reply = {
              kind: 'animationError',
              message: describeError(error),
            };
          }

          await post(reply);
        }
      },
    );

    panel.onDidDispose(() => {
      isDisposed = true;
      clearTimeout(reloadTimer);
      watch.dispose();
      subscription.dispose();
      attached?.dispose();
      overrideWatch?.dispose();
    });
  }
}
