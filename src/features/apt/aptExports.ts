import * as vscode from 'vscode';
import path from 'path';
import { parseAptMovie } from '../../formats/apt/aptMovie';
import type { AptMovie } from '../../formats/apt/aptMovie';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import { askWriteTarget } from '../../services/archives/askWriteTarget';
import { checkTargetWins, getTargetUri } from '../../services/archives/writeTargets';
import type { WriteTargetStore } from '../../services/archives/writeTargets';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { isArchiveUri, isEditable } from '../../services/ini/archiveText';
import type { PlaceAt } from '../../webview/apt/protocol';
import { checkPlaceAt, placeCharacter } from './aptAdd';
import type { AptDocument } from './aptDocument';
import type { RecordChange } from './aptDocumentEdits';
import { toMovieKey } from './aptLibrary';
import type { AptLibrary } from './aptLibrary';
import { listMovieFiles } from './aptMovieFiles';
import type { PendingExport } from './aptSnapshot';

export interface AptExportsHost {
  archiveModel: ArchiveModel;
  library: AptLibrary;
  targets: WriteTargetStore;
  findDocument(key: string): AptDocument | undefined;
  load(uri: vscode.Uri): Promise<AptDocument>;
  record: RecordChange;
  isDirty(uri: vscode.Uri): boolean;
}

export interface AddFromMovie {
  movie: string;
  character: number;
  name: string;
  at?: PlaceAt;
}

export interface AptExports {
  addFromMovie(document: AptDocument, request: AddFromMovie): Promise<void>;
  writePending(document: AptDocument): Promise<void>;
}

const readMovie = (document: AptDocument): AptMovie => parseAptMovie(document.image.bytes, document.constFile.movieOffset);

const getFileName = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf('/') + 1);

const exists = (uri: vscode.Uri) =>
  Promise.resolve(vscode.workspace.fs.stat(uri)).then(
    () => true,
    () => false,
  );

const isSameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const createAptExports = (host: AptExportsHost): AptExports => {
  const { archiveModel, library } = host;

  const chooseTarget = async (document: AptDocument, source: vscode.Uri): Promise<vscode.Uri | undefined> => {
    const planned = document.pendingExports.find((each) => each.source === source.toString());

    if (planned) {
      return vscode.Uri.parse(planned.target);
    }
    if (isEditable(archiveModel, source) && !archiveModel.isReadOnlyUri(source)) {
      return source;
    }

    const fileName = getFileName(source);
    const target = await askWriteTarget(archiveModel, host.targets, document.uri, {
      placeholder: vscode.l10n.t('{0} is one of the game\'s files; where should the changed copy go?', fileName),
      chooseTitle: vscode.l10n.t('Choose the archive the copy goes into'),
      newTitle: vscode.l10n.t('New archive for the copy'),
      describeGone: (name) => vscode.l10n.t('{0} is gone or came with the game, so nothing was written', name),
    });

    if (target === undefined) {
      return undefined;
    }
    if (typeof target === 'string') {
      throw new Error(target);
    }

    const uri = getTargetUri(target, fileName);

    if (!archiveModel.loadOrder.getStack(document.uri).some((each) => each.id === target.source.id)) {
      throw new Error(vscode.l10n.t('{0} is not in the load order of this movie, which would not see the export', target.label));
    }
    if (!checkTargetWins(archiveModel, target, fileName, source).wins) {
      throw new Error(vscode.l10n.t('The game would still load {0} from elsewhere, not from {1}', fileName, target.label));
    }
    return uri;
  };

  const addFromMovie = async (document: AptDocument, { movie, character, name, at }: AddFromMovie): Promise<void> => {
    if (at) {
      checkPlaceAt(at);
    }
    if (toMovieKey(movie) === toMovieKey(document.name)) {
      throw new Error(vscode.l10n.t('A movie cannot import from itself'));
    }

    const location = await library.locate(movie, document.uri);

    if (!location) {
      throw new Error(vscode.l10n.t('No install holds {0}.apt', movie));
    }

    const other = readMovie(host.findDocument(location.uri.toString()) ?? (await host.load(location.uri)));
    const found = other.characters[character];

    if (!found || ['movie', 'placeholder', 'unknown'].includes(found.type)) {
      throw new Error(vscode.l10n.t('{0} has no character #{1} to export', movie, character));
    }

    const planned = document.pendingExports.filter((each) => toMovieKey(each.movie) === toMovieKey(movie));
    const existing = other.exports.find((each) => each.character === character) ?? planned.find((each) => each.character === character);
    let exportName = existing?.name;
    let pending: PendingExport | undefined;

    if (!exportName) {
      exportName = name.trim();
      if (!/^[^\s":]+$/.test(exportName)) {
        throw new Error(vscode.l10n.t('An export name is one word, without quotes or colons'));
      }
      if ([...other.exports, ...planned].some((each) => isSameName(each.name, exportName!))) {
        throw new Error(vscode.l10n.t('{0} already exports something else as {1}', movie, exportName));
      }

      const target = await chooseTarget(document, location.uri);

      if (!target) {
        return;
      }
      pending = { movie, source: location.uri.toString(), target: target.toString(), name: exportName, character };
    }

    await host.record(document, vscode.l10n.t('add from {0}', movie), async () => {
      const offset = document.constFile.movieOffset;
      const imported = readMovie(document).imports.find(
        (each) => toMovieKey(each.movie) === toMovieKey(movie) && isSameName(each.name, exportName!),
      );
      const slot = imported?.character ?? applyAptEdit(document.image, offset, { kind: 'addImport', movie, name: exportName! }).character!;

      if (at) {
        placeCharacter(document, at, slot);
      }
      if (pending) {
        document.pendingExports = [...document.pendingExports, pending];
      }
    });

    if (pending) {
      const copied = pending.target === pending.source ? '' : ` ${vscode.l10n.t('A copy goes into your mod.')}`;

      void vscode.window.showInformationMessage(
        vscode.l10n.t('Saving {0} also adds the export {1} to {2}.apt.', document.name, pending.name, movie) + copied,
      );
    }
  };

  const copyMovie = async (source: vscode.Uri, target: vscode.Uri): Promise<void> => {
    const name = getFileName(target).replace(/\.apt$/i, '');
    const folder = vscode.Uri.joinPath(target, '..');
    const [apt, ...rest] = await listMovieFiles(source);
    const written: { uri: vscode.Uri; content: Uint8Array }[] = [];

    for (const file of rest) {
      const uri = vscode.Uri.joinPath(folder, file.relative(name));

      if (!(await exists(uri))) {
        written.push({ uri, content: await vscode.workspace.fs.readFile(file.uri) });
      }
    }
    written.push({ uri: target, content: await vscode.workspace.fs.readFile(apt.uri) });

    if (isArchiveUri(target)) {
      await archiveModel.writeFiles(written);
      return;
    }
    for (const { uri, content } of written) {
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
      await vscode.workspace.fs.writeFile(uri, content);
    }
  };

  const addExports = async (target: vscode.Uri, wanted: PendingExport[]): Promise<void> => {
    const open = host.findDocument(target.toString());
    const document = open ?? (await host.load(target));
    const movie = readMovie(document);
    const missing = wanted.filter((each) => {
      const there = movie.exports.find((other) => isSameName(other.name, each.name));

      if (there && there.character !== each.character) {
        throw new Error(vscode.l10n.t('{0} already exports something else as {1}', each.movie, each.name));
      }
      if (!movie.characters[each.character]) {
        throw new Error(vscode.l10n.t('{0} has no character #{1} to export', each.movie, each.character));
      }
      return !there;
    });

    if (!missing.length) {
      return;
    }

    const apply = async () => {
      for (const { name, character } of missing) {
        applyAptEdit(document.image, document.constFile.movieOffset, { kind: 'addExport', name, character });
      }
    };

    if (!open) {
      await apply();
      await document.save();
      return;
    }

    const wasDirty = host.isDirty(target);

    await host.record(document, vscode.l10n.t('add export'), apply);
    if (!wasDirty && (await vscode.workspace.save(target))) {
      return;
    }
    void vscode.window.showWarningMessage(
      vscode.l10n.t('{0} has the new export but unsaved changes of yours; save it too.', path.posix.basename(target.path)),
    );
  };

  const writePending = async (document: AptDocument): Promise<void> => {
    if (!document.pendingExports.length) {
      return;
    }

    const { pendingExports } = document;
    const { imports } = readMovie(document);
    const wanted = pendingExports.filter((each) =>
      imports.some((entry) => toMovieKey(entry.movie) === toMovieKey(each.movie) && isSameName(entry.name, each.name)),
    );

    for (const key of new Set(wanted.map((each) => each.target))) {
      const group = wanted.filter((each) => each.target === key);
      const target = vscode.Uri.parse(key);

      if (archiveModel.isReadOnlyUri(target)) {
        throw new Error(vscode.l10n.t('{0} is read-only', getFileName(target)));
      }
      if (group[0].source !== key && !(await exists(target))) {
        await copyMovie(vscode.Uri.parse(group[0].source), target);
      }
      await addExports(target, group);
    }
    document.pendingExports = document.pendingExports.filter((each) => !pendingExports.includes(each));
    if (wanted.length) {
      library.forget();
    }
  };

  return { addFromMovie, writePending };
};
