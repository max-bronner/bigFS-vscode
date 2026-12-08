import { readFile, stat, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { ProgressLocation, TabInputCustom, ViewColumn, commands, window, l10n } from 'vscode';
import type { ExtensionContext, Uri } from 'vscode';
import { PREVIEW_VIEW_TYPE } from '../../constants';
import { describeError } from '../../core/errors';
import { convertImageSave } from '../../game/imageExchange/convertImageSave';
import type { ImageSave } from '../../game/imageExchange/convertImageSave';
import { describeImageWarnings } from '../../game/imageExchange/describeImageWarnings';
import { planImageEdit } from '../../game/imageExchange/planImageEdit';
import type { DdsEditFormat, ImageEditPlan } from '../../game/imageExchange/planImageEdit';
import { launchProgram } from '../../node/launchProgram';
import type { ProgramCommand } from '../../node/launchProgram';
import { decodePng, encodePng } from '../../node/png';
import { watchSavedFiles } from '../../node/watchSavedFiles';
import { createWorkFolder, removeWorkFolder } from '../../node/workFolder';
import type { Services } from '../../services/createServices';
import { createSaveWatch } from '../../services/editorBridge/createSaveWatch';

export const IMAGE_WORK_PREFIX = 'bigfs-image-';
export const STOP_IMAGE_WATCH_COMMAND = 'bigfs.stopImageWatch';
const IDLE_STOP_MS = 4 * 60 * 60 * 1000;
const MAX_SAVE_BYTES = 320 * 1024 * 1024;
const LARGE_PIXELS = 1024 * 1024;

export interface ImageEditor {
  name: string;
  command: ProgramCommand;
}

export interface ImageSession {
  uri: Uri;
  plan: ImageEditPlan;
  editFile: string;
  work: string;
  editor: ImageEditor;
  relaunch(): Promise<void>;
  check(): Promise<void>;
  end(): void;
}

export interface ImageSessionOptions {
  uri: Uri;
  bytes: Uint8Array;
  editor: ImageEditor;
  ddsFormat: DdsEditFormat;
  onEnd(): void;
}

const isPreviewOpen = (uri: Uri) =>
  window.tabGroups.all.some((group) => group.tabs.some(({ input }) => input instanceof TabInputCustom && input.uri.toString() === uri.toString()));

const launchEditor = async (editor: ImageEditor, file: string): Promise<boolean> => {
  try {
    await launchProgram({ ...editor.command, args: [...editor.command.args, file] }, os.tmpdir());
    return true;
  } catch (error) {
    void window.showErrorMessage(l10n.t('{0} could not be started: {1}', editor.name, describeError(error)));
    return false;
  }
};

const announceSave = (name: string, editor: string, save: ImageSave) => {
  const warnings = describeImageWarnings(save.warnings);

  if (warnings.length) {
    void window.showWarningMessage(l10n.t('The save of {0} in {1} is taken as an unsaved edit; Ctrl+S writes it. {2}', name, editor, warnings.join(' ')));
    return;
  }
  window.setStatusBarMessage(l10n.t('$(check) {0} from {1} taken as {2}; Ctrl+S writes it', name, editor, save.format), 8000);
};

export const startImageSession = async (
  context: ExtensionContext,
  { modelEdits, log }: Services,
  options: ImageSessionOptions,
): Promise<ImageSession | undefined> => {
  const { uri, editor } = options;
  const name = path.posix.basename(uri.path);
  let plan: ImageEditPlan;

  try {
    plan = planImageEdit(name, options.bytes, options.ddsFormat, { encodePng, decodePng });
  } catch (error) {
    void window.showErrorMessage(l10n.t('{0} cannot be opened in {1}: {2}', name, editor.name, describeError(error)));
    return undefined;
  }
  const work = await createWorkFolder(IMAGE_WORK_PREFIX);
  const editFile = path.join(work, plan.editName);
  const stem = path.parse(plan.editName).name.toLowerCase();

  try {
    await writeFile(editFile, plan.editContent);
    await commands.executeCommand('vscode.openWith', uri, PREVIEW_VIEW_TYPE, { preview: false, preserveFocus: true, viewColumn: ViewColumn.Active });
  } catch (error) {
    await removeWorkFolder(work, IMAGE_WORK_PREFIX);
    void window.showErrorMessage(l10n.t('{0} cannot be opened in {1}: {2}', name, editor.name, describeError(error)));
    return undefined;
  }

  let latest: string | undefined;
  let converting: Promise<void> | undefined;
  const take = async (file: string) => {
    const { size } = await stat(file);

    if (size > MAX_SAVE_BYTES) {
      throw new Error(l10n.t('{0} is {1} MB, larger than any texture', path.basename(file), Math.round(size / 1024 / 1024)));
    }
    const saved = await readFile(file);
    const convert = () => convertImageSave(path.basename(file), saved, plan, decodePng);
    const isLarge = plan.isDds && (plan.shape?.width ?? 0) * (plan.shape?.height ?? 0) > LARGE_PIXELS;
    const save = isLarge
      ? await window.withProgress({ location: ProgressLocation.Notification, title: l10n.t('Converting {0} back into its DDS format', name) }, async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
          return convert();
        })
      : convert();

    await modelEdits.apply(uri, [{ uri, content: save.content }], l10n.t('Save in {0}', editor.name));
    log.info(`Image exchange: ${path.basename(file)} taken into ${uri.toString()} as ${save.format}${save.isNormalised ? ', normalised to the original DDS format' : ''}`);
    announceSave(name, editor.name, save);
  };
  const receive = (file: string): Promise<void> => {
    latest = file;
    converting ??= (async () => {
      while (latest) {
        const next = latest;

        latest = undefined;
        try {
          await take(next);
        } catch (error) {
          void window.showErrorMessage(l10n.t('The save of {0} in {1} could not be taken: {2}', name, editor.name, describeError(error)));
        }
      }
    })().finally(() => {
      converting = undefined;
    });
    return converting;
  };
  const watch = watchSavedFiles(
    work,
    { isWatched: (each) => path.parse(each).name.toLowerCase() === stem && /\.(png|tga|dds|bmp|jpe?g)$/i.test(each) },
    (file) => {
      status.noteSave();
      return receive(file);
    },
    1000,
    false,
  );

  await watch.check();
  let wasPreviewOpen = isPreviewOpen(uri);
  const tabs = window.tabGroups.onDidChangeTabs(() => {
    const isOpen = isPreviewOpen(uri);

    if (wasPreviewOpen && !isOpen) {
      status.dispose();
    }
    wasPreviewOpen ||= isOpen;
  });
  const status = createSaveWatch(context, {
    key: work,
    statusId: 'bigfs.imageWatch',
    name: l10n.t('bigFS image edit'),
    text: l10n.t('$(paintcan) {0}', name),
    tooltip: l10n.t('Taking each save of {0} in {1} into its preview. Click to stop.', plan.editName, editor.name),
    stopCommand: STOP_IMAGE_WATCH_COMMAND,
    stopTitle: l10n.t('Stop Watching'),
    idleMs: IDLE_STOP_MS,
    onIdle: () => void window.showInformationMessage(l10n.t('bigFS stopped taking saves of {0}: nothing was saved for four hours.', name)),
    onStop: () => {
      watch.dispose();
      tabs.dispose();
      void removeWorkFolder(work, IMAGE_WORK_PREFIX);
      log.info(`Image exchange: session of ${uri.toString()} ended`);
      options.onEnd();
    },
  });

  log.info(`Image exchange: ${name} handed to ${editor.name} as ${editFile}`);
  if (!(await launchEditor(editor, editFile))) {
    status.dispose();
    return undefined;
  }
  return {
    uri,
    plan,
    editFile,
    work,
    editor,
    relaunch: async () => void (await launchEditor(editor, editFile)),
    check: async () => {
      await watch.check();
      await watch.check();
      await converting;
    },
    end: () => status.dispose(),
  };
};

