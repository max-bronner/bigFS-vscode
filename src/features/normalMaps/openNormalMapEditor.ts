import path from 'path';
import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { decodeTexture } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { listW3dTextureNames } from '../../formats/w3d/listW3dTextureNames';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import { addFlatNormalMap } from '../../game/normalMaps/addFlatNormalMap';
import { resolveModelNormalMap } from '../../game/normalMaps/resolveModelNormalMap';
import { resolveNormalMapTarget } from '../../game/normalMaps/resolveNormalMapTarget';
import type { NormalMapSource, NormalMapTarget } from '../../game/normalMaps/resolveNormalMapTarget';
import { TERRAIN_NORMAL_MAP_SUFFIX } from '../../game/terrain/terrainTexture';
import { decodePng } from '../../node/png';
import { getPageBundleFolder } from '../../platform/webview/pageBundle';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { getLooseGamePath } from '../../services/archives/modCopies';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import type { Services } from '../../services/createServices';
import type { FromNormalMapPage, NormalMapOpenMessage, ToNormalMapPage } from '../../webview/normalMaps/protocol';
import { saveNormalMap } from './saveNormalMap';

export interface NormalMapRequest {
  uri: vscode.Uri;
  mode: 'create' | 'edit';
  material?: { normalMap?: string; diffuse?: string };
  model?: vscode.Uri;
}

const TEXTURE_FOLDER = 'art/textures/';
const MAX_PIXELS = 8192 * 8192;
const PROGRESS_INTERVAL = 250;

const getGamePath = async (services: Services, uri: vscode.Uri): Promise<string | undefined> => {
  if (uri.scheme === 'file') {
    return getLooseGamePath(services.archives.loadOrder, uri);
  }
  return (await services.archives.resolveNode(uri))?.entryPath;
};

const decodeImage = (name: string, bytes: Uint8Array): RgbaImage =>
  /\.png$/i.test(name) ? decodePng(bytes) : decodeTexture(name, bytes).levels[0];

const findTexture = async (services: Services, name: string, near: vscode.Uri): Promise<vscode.Uri | undefined> => {
  const stem = name.replace(/\.[^./\\]*$/, '');

  for (const extension of ['.dds', '.tga']) {
    const found = await services.locator.findUri(`${stem}${extension}`, near);

    if (found) {
      return found;
    }
  }
  return undefined;
};

const readTexture = async (services: Services, name: string, near: vscode.Uri) => {
  const uri = await findTexture(services, name, near);

  try {
    return uri && { name: path.posix.basename(uri.path), image: decodeImage(uri.path, await vscode.workspace.fs.readFile(uri)) };
  } catch {
    return undefined;
  }
};

const readSentImage = (sent: unknown): RgbaImage | undefined => {
  const image = sent as Partial<RgbaImage> | undefined;
  const pixels: unknown = image?.pixels;
  const { width = 0, height = 0 } = image ?? {};

  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    return undefined;
  }
  const bytes = pixels instanceof ArrayBuffer || ArrayBuffer.isView(pixels) ? new Uint8Array(pixels as Uint8Array) : undefined;

  return bytes?.length === width * height * 4 ? { width, height, pixels: bytes } : undefined;
};

export const renderNormalMapPage = (webview: vscode.Webview, script: vscode.Uri): string =>
  renderWebviewPage({
    allow: { script: webview.cspSource },
    styleSources: `${webview.cspSource} 'unsafe-inline'`,
    scriptFiles: [webview.asWebviewUri(script).toString()],
    style: `
html, body { height: 100%; }
body { margin: 0; display: flex; flex-direction: column; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); overflow: hidden; }
#header { flex: none; padding: 6px 12px 0; }
#header .title { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; }
h3 { margin: 2px 0; }
h4 { margin: 10px 0 4px; opacity: 0.85; }
.target { margin: 2px 0; opacity: 0.8; }
.warning { margin: 2px 0; color: var(--vscode-editorWarning-foreground, #cca700); }
.note { opacity: 0.8; }
.actions { display: flex; gap: 8px; align-items: center; margin-left: auto; }
button, select { color: var(--vscode-button-secondaryForeground, var(--vscode-foreground)); background: var(--vscode-button-secondaryBackground, rgba(128, 128, 128, 0.2)); border: none; padding: 3px 8px; border-radius: 2px; font: inherit; cursor: pointer; }
button[aria-pressed="true"], button.save { color: var(--vscode-button-foreground, #fff); background: var(--vscode-button-background, #0e639c); }
button:disabled { opacity: 0.45; cursor: default; }
select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); }
#toolbar { flex: none; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; padding: 6px 12px; border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35)); }
#toolbar .group { display: inline-flex; gap: 2px; align-items: center; }
#toolbar .group[hidden], #toolbar button[hidden] { display: none; }
#toolbar > button:last-child { margin-left: auto; }
.zoom { min-width: 3.5em; text-align: right; opacity: 0.8; font-variant-numeric: tabular-nums; }
.model-choice { max-width: 22em; }
.model-state { opacity: 0.8; margin-left: 6px; }
.workspace { flex: 1; min-height: 0; display: flex; }
#stage { flex: 1; min-width: 0; min-height: 0; position: relative; background: #1e1e1e; }
.texture-view, .model-view { position: absolute; inset: 0; }
.texture-view[hidden], .model-view[hidden], .light-dial[hidden], .wipe[hidden], .wipe-label[hidden] { display: none; }
.texture-view canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.wipe { position: absolute; top: 0; bottom: 0; width: 12px; margin-left: -6px; cursor: ew-resize; touch-action: none; }
.wipe::after { content: ""; position: absolute; top: 0; bottom: 0; left: 5px; width: 2px; background: rgba(255, 255, 255, 0.85); box-shadow: 0 0 3px #000; }
.wipe-label { position: absolute; top: 8px; padding: 1px 6px; font-size: 11px; color: #fff; background: rgba(0, 0, 0, 0.55); border-radius: 2px; pointer-events: none; }
.wipe-label.before { left: 8px; }
.wipe-label.after { right: 8px; }
.model-holder { position: absolute; inset: 0; }
.model-holder .viewer-side { display: none; }
.model-notice { position: absolute; left: 8px; right: 84px; bottom: 26px; margin: 0; padding: 4px 8px; color: #fff; background: rgba(0, 0, 0, 0.6); border-radius: 2px; pointer-events: none; }
.model-notice[hidden] { display: none; }
.light-dial { position: absolute; right: 10px; bottom: 34px; cursor: crosshair; }
#controls { flex: none; width: 300px; box-sizing: border-box; padding: 4px 12px 12px; overflow-y: auto; border-left: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35)); }
#controls[hidden] { display: none; }
.row { display: grid; grid-template-columns: 8.5em 1fr 3em; gap: 6px; align-items: center; margin: 3px 0; }
.row output { text-align: right; opacity: 0.8; }
.row input[type=checkbox] { justify-self: start; }
.row input[type=range] { min-width: 0; }
#status { flex: none; padding: 3px 12px; opacity: 0.8; border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35)); }
#status.error { color: var(--vscode-errorForeground); opacity: 1; }
@media (max-width: 720px) {
  .workspace { flex-direction: column; }
  #controls { width: auto; max-height: 38%; border-left: none; border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35)); }
}
`,
    body: `<header id="header"></header>
<div id="toolbar"></div>
<div class="workspace"><div id="stage"></div><div id="controls"></div></div>
<div id="status"></div>`,
  });

export const openNormalMapEditor = async (
  context: vscode.ExtensionContext,
  services: Services,
  { uri, mode, material, model }: NormalMapRequest,
): Promise<void> => {
  const name = path.posix.basename(uri.path);
  let source: RgbaImage;

  try {
    source = decodeImage(name, await vscode.workspace.fs.readFile(uri));
  } catch (error) {
    void vscode.window.showErrorMessage(vscode.l10n.t('{0} cannot be read as a texture: {1}', name, describeError(error)));
    return;
  }

  const texturePath = (await getGamePath(services, uri)) ?? `${TEXTURE_FOLDER}${name}`;
  const normalMapUri = material?.normalMap ? await findTexture(services, material.normalMap, uri) : undefined;
  const normalMapPath = normalMapUri && (await getGamePath(services, normalMapUri));
  const targetSource: NormalMapSource = {
    texturePath,
    isNormalMap: mode === 'edit',
    material: material && { normalMap: material.normalMap, normalMapPath },
  };
  const openedTarget = resolveNormalMapTarget(targetSource);
  let target = openedTarget;
  const stem = name.replace(/\.[^.]*$/, '');
  const diffuseName =
    mode === 'edit'
      ? (material?.diffuse ??
        (target.kind === 'terrain' ? `${stem.slice(0, stem.length - TERRAIN_NORMAL_MAP_SUFFIX.length)}.tga` : undefined))
      : undefined;
  const diffuse = diffuseName ? await readTexture(services, diffuseName, uri) : undefined;
  const store = createWriteTargetStore(context.workspaceState);
  const panel = vscode.window.createWebviewPanel(
    'bigfs.normalMapEditor',
    mode === 'create' ? vscode.l10n.t('Normal map from {0}', name) : vscode.l10n.t('Normal map {0}', name),
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [getPageBundleFolder(context.extensionUri)] },
  );
  let isDisposed = false;
  const post = async (message: ToNormalMapPage) => {
    if (!isDisposed) {
      await panel.webview.postMessage(message);
    }
  };
  const modelName = model && path.posix.basename(model.path).toLowerCase();
  const opened: NormalMapOpenMessage = {
    kind: 'open',
    mode,
    name,
    source,
    diffuse: diffuse?.image,
    diffuseName: diffuse?.name,
    target,
    model: modelName,
  };
  let modelRequests = 0;

  const retarget = (next: NormalMapTarget) => {
    if (next.gamePath !== target.gamePath) {
      services.textureOverrides.clear(target.gamePath);
      target = next;
    }
  };

  const listModels = async () => {
    let lastSent = 0;
    const models = await services.textureModels.find(name, uri, (progress) => {
      const now = Date.now();

      if (now - lastSent >= PROGRESS_INTERVAL) {
        lastSent = now;
        void post({ kind: 'models', models: [], progress });
      }
    });

    await post({ kind: 'models', models });
  };

  const showModel = async (file: string): Promise<ToNormalMapPage> => {
    const request = ++modelRequests;
    const isOwn = !!model && file === modelName;
    const near = isOwn ? model : uri;
    const read = isOwn ? await vscode.workspace.fs.readFile(model) : await services.locator.read(file, uri);

    if (!read) {
      return { kind: 'modelError', file, message: vscode.l10n.t('{0} is not in any archive or folder', file) };
    }
    const bytes = isEarWrapped(read) ? decompressEar(read) : read;
    const reach = resolveModelNormalMap(listW3dTextureNames(bytes), name, mode === 'edit', openedTarget.gamePath, !openedTarget.unused);
    let moved: NormalMapTarget | undefined;

    if (reach.normalMap && openedTarget.unused && request === modelRequests) {
      const found = await findTexture(services, reach.normalMap, near);

      moved = resolveNormalMapTarget({
        texturePath,
        isNormalMap: false,
        material: { normalMap: reach.normalMap, normalMapPath: found && (await getGamePath(services, found)) },
      });
      retarget(moved);
    }
    const scene = await buildW3dScene(
      bytes,
      addFlatNormalMap((fileName) => services.locator.read(fileName, near), reach.stem),
      services.tools,
      decodePng,
    );

    return { kind: 'model', file, scene, stem: reach.stem, isDrawn: reach.isDrawn, target: moved };
  };

  panel.webview.html = renderNormalMapPage(panel.webview, vscode.Uri.joinPath(getPageBundleFolder(context.extensionUri), 'normalMap.js'));
  const subscription = panel.webview.onDidReceiveMessage(async (message: FromNormalMapPage) => {
    if (message.kind === 'ready') {
      await post(opened);
      void listModels();
    } else if (message.kind === 'showModel') {
      const file = String(message.file).toLowerCase();
      const shown = await showModel(file).catch(
        (error: unknown): ToNormalMapPage => ({ kind: 'modelError', file, message: describeError(error) }),
      );

      await post(shown);
    } else if (message.kind === 'preview') {
      const image = readSentImage(message.image);

      if (image) {
        services.textureOverrides.set(target.gamePath, image);
      } else {
        services.textureOverrides.clear(target.gamePath);
      }
    } else if (message.kind === 'save') {
      const image = readSentImage(message.image);
      const saved = image
        ? await saveNormalMap(services.archives, services.locator, store, uri, target, image)
        : { message: vscode.l10n.t('The page sent no image to save.'), isWritten: false };

      await post({ kind: 'saved', ...saved });
    }
  });
  panel.onDidDispose(() => {
    isDisposed = true;
    subscription.dispose();
    services.textureOverrides.clear(target.gamePath);
  });
};
