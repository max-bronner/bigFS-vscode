import path from 'path';
import { TabInputCustom, TabInputText, ViewColumn, commands, window, workspace, l10n } from 'vscode';
import type { ExtensionContext, Uri } from 'vscode';
import { PREVIEW_VIEW_TYPE } from '../../constants';
import { describeError } from '../../core/errors';
import type { DdsEditFormat } from '../../game/imageExchange/planImageEdit';
import type { FoundImageEditor } from '../../node/findImageEditors';
import { getProgramName } from '../../node/programHost';
import { settings } from '../../platform/settings';
import { toUri } from '../../services/archives/commandTarget';
import type { ModTarget } from '../../services/archives/modTargets';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import type { Services } from '../../services/createServices';
import { pickProgram, pickProgramFile } from '../../services/editorBridge/pickProgram';
import { copyImageIntoMod } from '../../services/editorBridge/copyImageIntoMod';
import { findDefaultEditorChoice, listImageEditorChoices } from './listImageEditorChoices';
import type { ImageEditorChoice } from './listImageEditorChoices';
import { startImageSession } from './startImageSession';
import type { ImageEditor, ImageSession } from './startImageSession';

const PROGRAMS_KEY = 'bigfs.imageBridge.programs';
const LAST_KEY = 'bigfs.imageBridge.lastEditor';
const IMAGE_FILE = /\.(dds|tga|png|jpe?g|bmp)$/i;

export interface EditImageTestRun {
  editor: ImageEditor;
  target?: ModTarget;
  ddsFormat?: DdsEditFormat;
}

export type ImageSessions = Map<string, ImageSession>;

const findActiveUri = (): Uri | undefined => {
  const input = window.tabGroups.activeTabGroup.activeTab?.input;

  return input instanceof TabInputCustom || input instanceof TabInputText ? input.uri : undefined;
};

const chooseEditor = async (context: ExtensionContext, found: readonly FoundImageEditor[]): Promise<ImageEditorChoice | undefined> => {
  const preset = findDefaultEditorChoice(settings.imageDefaultEditor.get(), found);

  if (preset) {
    return preset;
  }
  const choice = await pickProgram(
    listImageEditorChoices({
      found,
      remembered: context.globalState.get<string[]>(PROGRAMS_KEY, []),
      last: context.globalState.get<string>(LAST_KEY),
    }),
    {
      title: l10n.t('Edit Image in'),
      placeholder: l10n.t('The program to open the image in; each save there comes back as an unsaved edit of the image'),
      state: context.globalState,
      programsKey: PROGRAMS_KEY,
    },
  );

  if (choice?.kind !== 'openWith') {
    await context.globalState.update(LAST_KEY, choice?.id ?? context.globalState.get<string>(LAST_KEY));
    return choice;
  }
  const program = await pickProgramFile(context.globalState, PROGRAMS_KEY, {
    openLabel: l10n.t('Open the Image with This'),
    title: l10n.t('The program to open the image in'),
  });

  if (!program) {
    return undefined;
  }
  await context.globalState.update(LAST_KEY, `program:${program}`);
  return { id: `program:${program}`, kind: 'program', label: getProgramName(program), program };
};

const resolveEditable = async (context: ExtensionContext, services: Services, uri: Uri, target?: ModTarget): Promise<Uri | undefined> => {
  if (!services.archives.isReadOnlyUri(uri)) {
    return uri;
  }
  const name = path.posix.basename(uri.path);

  if (!target) {
    const answer = await window.showWarningMessage(
      l10n.t('{0} ships with the game, which bigFS keeps unchanged. Edit a copy of it in a mod instead.', name),
      l10n.t('Edit in Mod…'),
    );

    if (answer !== l10n.t('Edit in Mod…')) {
      return undefined;
    }
  }
  return copyImageIntoMod(services.archives, createWriteTargetStore(context.workspaceState), uri, target);
};

export const editImage = async (
  context: ExtensionContext,
  services: Services,
  given: unknown,
  findEditors: () => Promise<FoundImageEditor[]>,
  sessions: ImageSessions,
  testRun?: EditImageTestRun,
): Promise<ImageSession | undefined> => {
  const picked = toUri(given) ?? findActiveUri();

  if (!picked || !IMAGE_FILE.test(picked.path)) {
    void window.showInformationMessage(l10n.t('Edit Image… works on a DDS, TGA, PNG, JPEG or BMP file: open one or pick it in an explorer.'));
    return undefined;
  }
  const uri = await resolveEditable(context, services, picked, testRun?.target);

  if (!uri) {
    return undefined;
  }
  const running = sessions.get(uri.toString());

  if (running) {
    await commands.executeCommand('vscode.openWith', uri, PREVIEW_VIEW_TYPE, { preview: false, viewColumn: ViewColumn.Active });
    await running.relaunch();
    return running;
  }
  let editor: ImageEditor;
  let ddsFormat: DdsEditFormat;

  if (testRun) {
    editor = testRun.editor;
    ddsFormat = testRun.ddsFormat ?? settings.imageDdsEditFormat.get();
  } else {
    const choice = await chooseEditor(context, await findEditors());

    if (!choice || choice.kind === 'openWith') {
      return undefined;
    }
    editor = { name: choice.label, command: { command: choice.program, args: [] } };
    ddsFormat = choice.kind === 'editor' && settings.imageDdsDirectEditors.get().includes(choice.editor) ? 'dds' : settings.imageDdsEditFormat.get();
  }
  let bytes: Uint8Array;

  try {
    bytes = services.modelEdits.find(uri, path.posix.basename(uri.path))?.content ?? (await workspace.fs.readFile(uri));
  } catch (error) {
    void window.showErrorMessage(l10n.t('{0} cannot be read: {1}', path.posix.basename(uri.path), describeError(error)));
    return undefined;
  }
  const session = await startImageSession(context, services, {
    uri,
    bytes,
    editor,
    ddsFormat,
    onEnd: () => {
      if (sessions.get(uri.toString()) === session) {
        sessions.delete(uri.toString());
      }
    },
  });

  if (session) {
    sessions.set(uri.toString(), session);
  }
  return session;
};
