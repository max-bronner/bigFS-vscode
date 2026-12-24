import * as vscode from 'vscode';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { APT_VIEW_TYPE } from './viewTypes';
import { toUri } from '../../services/archives/commandTarget';
import type { CommandTarget } from '../../services/archives/commandTarget';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { registerCommand } from '../../platform/commands';
import { describeError } from '../../core/errors';
import type { AptDocument } from './aptDocument';
import type { ScriptSite } from './aptDocumentEdits';
import type { AptEditorProvider } from './aptEditorProvider';
import { deleteMovie, renameMovie } from './aptMovieFiles';
import type { MovieHost } from './aptMovieFiles';
import type { AptGameServices } from './aptMovieImports';
import { checkAptWorkspace } from './aptWorkspaceCheck';

type Target = CommandTarget;

const resolveTargetFolder = async (target: Target): Promise<vscode.Uri | undefined> => {
  const uri = toUri(target);

  if (!uri) {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      openLabel: vscode.l10n.t('Create Movie Here'),
    });

    return picked?.[0];
  }

  const stat = await vscode.workspace.fs.stat(uri);

  return stat.type & vscode.FileType.Directory
    ? uri
    : vscode.Uri.joinPath(uri, '..');
};

const exists = async (uri: vscode.Uri) =>
  vscode.workspace.fs.stat(uri).then(
    () => true,
    () => false,
  );

export interface NewMovieOptions {
  name: string;
  width?: number;
  height?: number;
  exports?: string[];
}

const NAME_PATTERN = /^[A-Za-z0-9_]+$/;

const askOptions = async (): Promise<NewMovieOptions | undefined> => {
  const name = await vscode.window.showInputBox({
    prompt: vscode.l10n.t('Movie name; root movies import its exports by this name'),
    placeHolder: vscode.l10n.t('MyExports'),
    validateInput: (value) =>
      NAME_PATTERN.test(value)
        ? undefined
        : vscode.l10n.t('Letters, digits and underscores only'),
  });

  if (!name) {
    return undefined;
  }

  const size = await vscode.window.showInputBox({
    prompt: vscode.l10n.t('Screen size'),
    value: '1024x768',
    validateInput: (value) =>
      /^\d+x\d+$/.test(value) ? undefined : vscode.l10n.t('Width x height, e.g. 1024x768'),
  });

  if (!size) {
    return undefined;
  }

  const exportList = await vscode.window.showInputBox({
    prompt:
      vscode.l10n.t('Exports to create, comma separated; each starts as an empty sprite'),
    placeHolder: vscode.l10n.t('MyButton, MyPanel'),
    value: '',
  });

  if (exportList === undefined) {
    return undefined;
  }

  const [width, height] = size.split('x').map(Number);

  return {
    name,
    width,
    height,
    exports: exportList
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  };
};

const createMovie = async (
  target: Target,
  given?: NewMovieOptions,
): Promise<vscode.Uri | undefined> => {
  const folder = await resolveTargetFolder(target);

  if (!folder) {
    return undefined;
  }

  const options = given ?? (await askOptions());

  if (!options) {
    return undefined;
  }
  if (!NAME_PATTERN.test(options.name)) {
    throw new Error(vscode.l10n.t('"{0}" is not a usable movie name', options.name));
  }

  const files = createAptMovie({
    width: options.width ?? 1024,
    height: options.height ?? 768,
    exports: options.exports ?? [],
  });
  const aptUri = vscode.Uri.joinPath(folder, `${options.name}.apt`);

  if (await exists(aptUri)) {
    throw new Error(vscode.l10n.t('{0}.apt already exists there', options.name));
  }

  await vscode.workspace.fs.writeFile(aptUri, files.apt);
  await vscode.workspace.fs.writeFile(
    vscode.Uri.joinPath(folder, `${options.name}.const`),
    files.constFile,
  );
  await vscode.workspace.fs.writeFile(
    vscode.Uri.joinPath(folder, `${options.name}.dat`),
    files.dat,
  );
  await vscode.commands.executeCommand(
    'vscode.openWith',
    aptUri,
    APT_VIEW_TYPE,
  );
  return aptUri;
};

const getOpenDocument = (
  editor: AptEditorProvider,
  uri: vscode.Uri,
): AptDocument => {
  const document = editor.findDocument(uri.toString());

  if (!document) {
    throw new Error(vscode.l10n.t('{0} is not open in the APT editor', uri.toString()));
  }
  return document;
};

export const registerAptCommands = (
  context: vscode.ExtensionContext,
  editor: AptEditorProvider,
  archiveModel: ArchiveModel,
  game: Pick<AptGameServices, 'index' | 'gameLanguage'>,
): void => {
  const movieHost: MovieHost = {
    archiveModel,
    async editOpen(uri, edit) {
      const document = editor.findDocument(uri.toString());

      if (!document) {
        return false;
      }
      await editor.edit(document, edit);
      return true;
    },
  };

  context.subscriptions.push(
    registerCommand('bigfs.aptFind', () => editor.openFind()),
    registerCommand(
      'bigfs.newAptMovie',
      async (target: Target, options?: NewMovieOptions) => {
        try {
          return await createMovie(target, options);
        } catch (error) {
          void vscode.window.showErrorMessage(
            describeError(error),
          );
          return undefined;
        }
      },
    ),
    registerCommand('bigfs.checkAptMovies', () =>
      checkAptWorkspace(archiveModel, editor.problems, (key) =>
        editor.findDocument(key),
        game,
      ),
    ),
    registerCommand(
      'bigfs.renameAptMovie',
      async (target?: unknown, name?: string) => {
        try {
          const renamed = await renameMovie(movieHost, target, name);

          if (renamed && !name) {
            await vscode.commands.executeCommand(
              'vscode.openWith',
              renamed,
              APT_VIEW_TYPE,
            );
          }
          return renamed;
        } catch (error) {
          void vscode.window.showErrorMessage(
            describeError(error),
          );
          return undefined;
        }
      },
    ),
    registerCommand(
      'bigfs.deleteAptMovie',
      (target?: unknown, confirmed?: boolean) =>
        deleteMovie(movieHost, target, confirmed === true),
    ),
    registerCommand(
      'bigfs.aptOpenScript',
      async (uri: vscode.Uri, block: number, label = vscode.l10n.t('block {0}', block)) =>
        editor.openScript(getOpenDocument(editor, uri), block, label),
    ),
    registerCommand(
      'bigfs.aptAddScript',
      async (uri: vscode.Uri, site: ScriptSite, label = vscode.l10n.t('new script')) => {
        const document = getOpenDocument(editor, uri);

        return editor.openScript(
          document,
          await editor.addScript(document, site),
          label,
        );
      },
    ),
    registerCommand(
      'bigfs.aptApplyEdit',
      async (uri: vscode.Uri, edit?: AptEdit) => {
        const document = getOpenDocument(editor, uri);

        if (!edit) {
          return {
            pageReady: editor.isPageReady(document),
            ...editor.getShownImports(document),
          };
        }

        const result = await editor.edit(document, edit);

        await editor.redraw(document);
        return {
          ...result,
          pageReady: editor.isPageReady(document),
        };
      },
    ),
  );
};
