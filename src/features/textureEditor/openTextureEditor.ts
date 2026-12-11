import path from 'path';
import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { hasPowerOfTwoSides } from '../../formats/texture/textureTargets';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { decodeEditableTexture } from '../../game/textureEditing/decodeEditableTexture';
import { encodeEditedTexture } from '../../game/textureEditing/encodeEditedTexture';
import { decodePng, encodePng } from '../../node/png';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import { getPageBundleFolder } from '../../platform/webview/pageBundle';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import type { Services } from '../../services/createServices';
import { copyImageIntoMod } from '../../services/editorBridge/copyImageIntoMod';
import type { FromTextureEditorPage, ReferenceTexture, ToTextureEditorPage } from '../../webview/textureEditor/protocol';
import { pickReferenceTextures } from './pickReferenceTextures';
import { renderTextureEditorPage } from './renderTextureEditorPage';

export type TextureEditors = Map<string, vscode.WebviewPanel>;

export interface TextureEditorOptions {
  references?: readonly vscode.Uri[];
  writeFirstSave?(image: RgbaImage): Promise<vscode.Uri | undefined>;
}

const toPlainImage = ({ width, height, pixels }: RgbaImage): RgbaImage => ({ width, height, pixels: new Uint8Array(pixels) });

const readPageImage = (image: RgbaImage | undefined): RgbaImage | undefined => {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height)) {
    return undefined;
  }
  const pixels = new Uint8Array(image.pixels);

  return image.width > 0 && image.height > 0 && pixels.length === image.width * image.height * 4 ? { width: image.width, height: image.height, pixels } : undefined;
};

const readTextureBytes = async (services: Services, uri: vscode.Uri): Promise<Uint8Array> =>
  services.modelEdits.find(uri, path.posix.basename(uri.path))?.content ?? (await vscode.workspace.fs.readFile(uri));

export const readReferenceTexture = async (services: Services, uri: vscode.Uri): Promise<ReferenceTexture | undefined> => {
  const name = path.posix.basename(uri.path);

  try {
    const { image } = decodeEditableTexture(name, await readTextureBytes(services, uri), decodePng);

    return { name, image: toPlainImage(image) };
  } catch (error) {
    void vscode.window.showWarningMessage(vscode.l10n.t('{0} cannot be read as a reference texture: {1}', name, describeError(error)));
    return undefined;
  }
};

const writeTexture = async (services: Services, uri: vscode.Uri, content: Uint8Array): Promise<void> => {
  if (services.modelEdits.find(uri, path.posix.basename(uri.path))) {
    await services.modelEdits.apply(uri, [{ uri, content }], vscode.l10n.t('Texture editor'));
    if (!(await services.modelEdits.save(uri))) {
      throw new Error(vscode.l10n.t('the preview of {0} did not save', path.posix.basename(uri.path)));
    }
    return;
  }
  await vscode.workspace.fs.writeFile(uri, content);
};

export const openTextureEditor = async (
  context: vscode.ExtensionContext,
  services: Services,
  uri: vscode.Uri,
  editors: TextureEditors,
  options: TextureEditorOptions = {},
): Promise<vscode.WebviewPanel | undefined> => {
  const open = editors.get(uri.toString());

  if (open) {
    open.reveal();
    return open;
  }
  let original: Uint8Array;
  let format: string;
  let image: RgbaImage;
  let name = path.posix.basename(uri.path);

  try {
    original = await readTextureBytes(services, uri);
    ({ format, image } = decodeEditableTexture(name, original, decodePng));
  } catch (error) {
    void vscode.window.showErrorMessage(vscode.l10n.t('{0} cannot be opened in the texture editor: {1}', name, describeError(error)));
    return undefined;
  }
  const panel = vscode.window.createWebviewPanel('bigfs.textureEditor', vscode.l10n.t('Edit {0}', name), vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [getPageBundleFolder(context.extensionUri)],
  });
  const session = { uri, latest: image, isDirty: false, isClosed: false, writeFirstSave: options.writeFirstSave };
  const post = (message: ToTextureEditorPage) => panel.webview.postMessage(message);
  const showTitle = () => {
    panel.title = session.isDirty ? vscode.l10n.t('● Edit {0}', name) : vscode.l10n.t('Edit {0}', name);
  };
  const retarget = (target: vscode.Uri, written: Uint8Array) => {
    session.writeFirstSave = undefined;
    if (target.toString() !== session.uri.toString()) {
      services.textureOverrides.clear(session.uri.path);
      services.gameView.invalidate();
    }
    editors.delete(session.uri.toString());
    session.uri = target;
    name = path.posix.basename(target.path);
    original = written;
    if (!session.isClosed) {
      editors.set(target.toString(), panel);
    }
  };
  const showSaved = (savedFormat: string) => {
    session.isDirty = false;
    services.textureOverrides.noteWritten(session.uri.path);
    if (!session.isClosed) {
      showTitle();
      void post({ kind: 'saved', name, format: savedFormat });
    }
  };
  const writeFirst = async (writeFirstSave: NonNullable<TextureEditorOptions['writeFirstSave']>): Promise<boolean> => {
    const target = await writeFirstSave(session.latest);

    if (!target) {
      return false;
    }
    const written = await vscode.workspace.fs.readFile(target);

    retarget(target, written);
    showSaved(decodeEditableTexture(name, written, decodePng).format);
    services.log.info(`Texture editor: wrote ${target.toString()} as its first save`);
    return true;
  };
  const writeTo = async (target: vscode.Uri, over: { name: string; bytes: Uint8Array } | undefined): Promise<boolean> => {
    const targetName = path.posix.basename(target.path);

    try {
      const encoded = encodeEditedTexture(targetName, session.latest, over, encodePng);

      if (/\.dds$/i.test(targetName) && !hasPowerOfTwoSides(session.latest)) {
        void vscode.window.showWarningMessage(
          vscode.l10n.t('{0} is {1}×{2}; the game loads a DDS only with power-of-two sides. The Size tab resizes it.', targetName, session.latest.width, session.latest.height),
        );
      }
      await writeTexture(services, target, encoded.content);
      retarget(target, encoded.content);
      showSaved(encoded.format);
      services.log.info(`Texture editor: wrote ${target.toString()} as ${encoded.format}`);
      return true;
    } catch (error) {
      if (error instanceof WriteRefusedError) {
        void showErrorWithActions(error.message, error);
      } else {
        void vscode.window.showErrorMessage(vscode.l10n.t('{0} could not be written: {1}', targetName, describeError(error)));
      }
      return false;
    }
  };
  const save = async (): Promise<boolean> => {
    if (session.writeFirstSave) {
      return writeFirst(session.writeFirstSave);
    }
    let target = session.uri;

    if (services.archives.isReadOnlyUri(target)) {
      const confirmReplacing = async (copy: vscode.Uri): Promise<boolean> => {
        const where = services.archives.loadOrder.describeOrigin(copy) ?? copy.fsPath;
        const replace = vscode.l10n.t('Replace');
        const answer = await vscode.window.showWarningMessage(
          vscode.l10n.t('The mod holds its own {0} already ({1}). Replace it with this image?', name, where),
          { modal: true, detail: vscode.l10n.t('This image is the game\'s texture with your edits, not the mod\'s copy. Save As… writes it somewhere else.') },
          replace,
        );

        return answer === replace;
      };
      const copy = await copyImageIntoMod(services.archives, createWriteTargetStore(context.workspaceState), target, undefined, confirmReplacing);

      if (!copy) {
        return false;
      }
      target = copy;
    }
    return writeTo(target, { name, bytes: original });
  };
  const saveAs = async (): Promise<boolean> => {
    const folder = session.uri.scheme === 'file' ? vscode.Uri.joinPath(session.uri, '..') : vscode.workspace.workspaceFolders?.[0]?.uri;
    const target = await vscode.window.showSaveDialog({
      defaultUri: folder && vscode.Uri.joinPath(folder, name),
      filters: { [vscode.l10n.t('Textures')]: ['tga', 'dds', 'png'] },
      title: vscode.l10n.t('Save {0} As', name),
    });

    if (!target) {
      return false;
    }
    if (services.archives.isReadOnlyUri(target)) {
      void vscode.window.showErrorMessage(vscode.l10n.t('{0} ships with the game, which bigFS keeps unchanged. Save into a mod instead.', path.posix.basename(target.path)));
      return false;
    }
    return writeTo(target, { name, bytes: original });
  };
  const addReferences = async () => {
    for (const reference of await pickReferenceTextures(session.uri)) {
      const read = await readReferenceTexture(services, reference);

      if (read) {
        await post({ kind: 'reference', reference: read });
      }
    }
  };

  editors.set(uri.toString(), panel);
  panel.webview.html = renderTextureEditorPage(panel.webview, context.extensionUri);
  panel.webview.onDidReceiveMessage(async (message: FromTextureEditorPage) => {
    try {
      if (message.kind === 'ready') {
        const references = (await Promise.all((options.references ?? []).map((each) => readReferenceTexture(services, each)))).filter((each) => each !== undefined);

        await post({ kind: 'open', name, format, image: toPlainImage(session.latest), references });
      } else if (message.kind === 'edited') {
        const edited = readPageImage(message.image);

        if (edited) {
          session.latest = edited;
          session.isDirty = message.isDirty === true;
          showTitle();
          services.textureOverrides.set(session.uri.path, edited);
        }
      } else if (message.kind === 'save') {
        await save();
      } else if (message.kind === 'saveAs') {
        await saveAs();
      } else if (message.kind === 'addReference') {
        await addReferences();
      }
    } catch (error) {
      await post({ kind: 'error', message: describeError(error) });
    }
  });
  panel.onDidDispose(() => {
    session.isClosed = true;
    editors.delete(session.uri.toString());
    services.textureOverrides.clear(session.uri.path);
    if (!session.isDirty) {
      return;
    }
    const closedName = name;

    void vscode.window
      .showWarningMessage(vscode.l10n.t('The edits of {0} in the texture editor were not saved.', closedName), vscode.l10n.t('Save'), vscode.l10n.t('Save As…'))
      .then((answer) => (answer === vscode.l10n.t('Save') ? save() : answer === vscode.l10n.t('Save As…') ? saveAs() : undefined));
  });
  return panel;
};
