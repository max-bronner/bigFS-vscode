import { ProgressLocation, TabInputCustom, TabInputText, Uri, ViewColumn, window, workspace, l10n } from 'vscode';
import type { ExtensionContext } from 'vscode';
import { describeError } from '../../core/errors';
import { getFileName } from '../../core/paths';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { describeModelWriteTarget, planModelWrites } from '../../game/modelExchange/planModelWrites';
import type { ModelWriteTarget, PlannedModelWrite } from '../../game/modelExchange/planModelWrites';
import { removeModelWorkFolder } from '../../node/modelWorkFolder';
import { toUri } from '../../services/archives/commandTarget';
import { getNodeUri } from '../../services/archives/nodeAddress';
import type { Services } from '../../services/createServices';
import { findModelContextNames } from './findModelContextNames';
import { pickModelWriteTarget } from './pickModelWriteTarget';
import { getModelGamePath, prepareModelWork } from './prepareModelWork';
import type { ModelWork } from './prepareModelWork';
import { describeModelSave } from './describeModelSave';
import { copyModelSet, createWrittenFiles, prepareModelReturn, writeModelReturn } from './writeModelReturn';
import type { ModelReturnResult, ModelReturnSession, PartialExport } from './writeModelReturn';

export interface ModelSessionOptions {
  target?: ModelWriteTarget;
  openReport?: boolean;
}

export interface ModelSession {
  work: ModelWork;
  target: ModelWriteTarget;
  receive(file: string, partial?: PartialExport): Promise<ModelReturnResult | undefined>;
  end(): Promise<void>;
}

const findActiveUri = (): Uri | undefined => {
  const input = window.tabGroups.activeTabGroup.activeTab?.input;

  return input instanceof TabInputCustom || input instanceof TabInputText ? input.uri : undefined;
};

const COPY_ANYWAY = l10n.t('Copy into Mod Anyway');

export const startModelSession = async <T>(
  context: ExtensionContext,
  { archives, gameView, locator, iniIndex, iniDocuments, log, modelEdits }: Services,
  given: unknown,
  program: string,
  ready: () => Promise<T | undefined>,
  options: ModelSessionOptions = {},
): Promise<{ session: ModelSession; prepared: T } | undefined> => {
  const uri = toUri(given) ?? findActiveUri();

  if (!uri || !/\.w3d$/i.test(uri.path)) {
    void window.showInformationMessage(l10n.t('Opening a model in {0} works on a .w3d file: open one or pick it in an explorer.', program));
    return undefined;
  }
  const file = getFileName(uri.path).toLowerCase();
  let opened: Uint8Array;

  try {
    const bytes = modelEdits.find(uri, file)?.content ?? (await workspace.fs.readFile(uri));

    opened = isEarWrapped(bytes) ? decompressEar(bytes) : bytes;
  } catch (error) {
    void window.showErrorMessage(l10n.t('{0} cannot be read: {1}', file, describeError(error)));
    return undefined;
  }
  const tree = readW3dChunkTree(opened);

  if ('error' in tree) {
    void window.showErrorMessage(l10n.t('{0} cannot be opened in {1}: {2}', file, program, tree.error));
    return undefined;
  }
  const prepared = await ready();

  if (prepared === undefined) {
    return undefined;
  }
  const picked = options.target ?? (await pickModelWriteTarget(archives, context.workspaceState));

  if (!picked) {
    return undefined;
  }
  const archive = picked.kind === 'archive' ? archives.getArchiveByPath(picked.archive) : undefined;
  const target: ModelWriteTarget = picked.kind === 'archive' ? { ...picked, isReadOnly: !archive || archives.isReadOnly(archive) } : picked;
  const early = planModelWrites(target, []);

  if ('refusal' in early) {
    void window.showErrorMessage(early.refusal);
    return undefined;
  }
  const archiveUri = archive && getNodeUri(archive.root);
  const toTargetPath = (gamePath: string) => (target.kind === 'folder' ? `${target.folder.replace(/[\\/]+$/, '')}/${gamePath}` : gamePath);
  const toTargetUri = (write: PlannedModelWrite) =>
    target.kind === 'folder' ? Uri.file(write.path) : Uri.joinPath(archiveUri!, ...write.path.split('/'));
  const toGamePathUri = (gamePath: string) => toTargetUri({ gamePath, path: toTargetPath(gamePath) });
  const describeWrite = (write: PlannedModelWrite) => (target.kind === 'folder' ? write.path : `${target.archive} > ${write.path}`);
  let work: ModelWork;

  try {
    work = await window.withProgress({ location: ProgressLocation.Notification, title: l10n.t('Converting {0} for {1}', file, program) }, () =>
      prepareModelWork(uri, file, opened, gameView, locator, (modelGamePath, name) => modelEdits.find(toGamePathUri(modelGamePath), name)),
    );
  } catch (error) {
    void window.showErrorMessage(l10n.t('{0} cannot be converted to glTF: {1}', file, describeError(error)));
    return undefined;
  }
  const contextNames = findModelContextNames(work.set.model, iniIndex, iniDocuments).catch(() => []);
  const modelGamePath = work.files.find((each) => each.role === 'model')?.gamePath ?? getModelGamePath(work.set.model);
  const modelUri = toGamePathUri(modelGamePath);
  const written = createWrittenFiles(
    (name) => modelEdits.find(modelUri, name),
    (gamePath) => Promise.resolve(workspace.fs.readFile(toGamePathUri(gamePath))).then(
      (bytes) => bytes,
      () => undefined,
    ),
  );
  const returnSession: ModelReturnSession = {
    work,
    target,
    contextNames,
    readCurrent: written.readCurrent,
    write: async (files) => {
      await modelEdits.apply(
        modelUri,
        files.map(({ write, content }) => ({ uri: toTargetUri(write), content })),
        l10n.t('Save in {0}', program),
      );
      files.forEach(({ write }) => {
        written.markWritten(getFileName(write.gamePath).toLowerCase());
        log.info(`Model exchange: ${describeWrite(write)} taken into the model's editor`);
      });
    },
    hasFile: (gamePath) =>
      Promise.resolve(workspace.fs.stat(toGamePathUri(gamePath))).then(
        () => true,
        () => false,
      ),
  };
  let sequence = 0;

  setImmediate(() => prepareModelReturn(returnSession));
  log.info(`Model exchange: ${file} converted into ${work.work}`);
  work.notes.forEach((note) => log.info(`Model exchange: ${note}`));

  const targetName = describeModelWriteTarget(target);
  const openReport = async (report: string) => {
    await window.showTextDocument(await workspace.openTextDocument({ content: report, language: 'markdown' }), {
      preview: false,
      viewColumn: ViewColumn.Beside,
    });
  };
  const save = async (result: ModelReturnResult): Promise<boolean> => {
    if (!result.written.length) {
      return false;
    }
    const isSaved = await modelEdits.save(modelUri);

    log.info(`Model exchange: ${work.set.model} ${isSaved ? l10n.t('written into {0}', targetName) : l10n.t('not written, unsaved in its editor')}`);
    return !isSaved;
  };
  const announce = async (result: ModelReturnResult, isUnsaved: boolean) => {
    const notice = describeModelSave({ ...result, isUnsaved }, targetName, work.set.model, program);

    if (notice.kind === 'refused') {
      log.warn(`Model exchange: ${notice.message}`);
    }
    if (options.openReport) {
      await openReport(result.report);
    }
    const answer = await (notice.kind === 'refused'
      ? window.showErrorMessage(notice.message, l10n.t('Show Report'))
      : notice.kind === 'unchanged'
        ? window.showInformationMessage(notice.message, COPY_ANYWAY, l10n.t('Show Report'))
        : notice.kind === 'unsaved'
          ? window.showWarningMessage(notice.message, l10n.t('Show Report'))
          : window.showInformationMessage(notice.message, l10n.t('Show Report')));

    if (answer === l10n.t('Show Report')) {
      await openReport(result.report);
    } else if (answer === COPY_ANYWAY) {
      await copyAnyway();
    }
  };
  const copyAnyway = async () => {
    try {
      const result = await copyModelSet(returnSession);

      await announce(result, await save(result));
    } catch (error) {
      void window.showErrorMessage(l10n.t('{0} could not be copied into its editor: {1}', work.set.model, describeError(error)));
    }
  };
  const receive = async (returned: string, partial?: PartialExport) => {
    let result: ModelReturnResult;

    try {
      result = await writeModelReturn(returned, ++sequence, returnSession, partial);
    } catch (error) {
      void window.showErrorMessage(l10n.t('The model from {0} could not be taken into its editor: {1}', program, describeError(error)));
      return undefined;
    }
    const isUnsaved = await save(result);

    void announce(result, isUnsaved);
    return result;
  };

  return { session: { work, target, receive, end: () => removeModelWorkFolder(work.work) }, prepared };
};
