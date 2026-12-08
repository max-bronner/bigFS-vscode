import path from 'path';
import { Uri, commands, env, window, l10n } from 'vscode';
import type { Disposable, ExtensionContext } from 'vscode';
import { describeError } from '../../core/errors';
import { launchModelProgram } from '../../node/launchModelProgram';
import { watchSavedModels } from '../../node/watchSavedModels';
import type { Services } from '../../services/createServices';
import { createSaveWatch, stopSaveWatch } from '../../services/editorBridge/createSaveWatch';
import { startModelSession } from './startModelSession';
import type { ModelSessionOptions } from './startModelSession';

export interface OpenIn3dProgramOptions extends ModelSessionOptions {
  commandLine: string;
}

export interface ModelProgramSession extends Disposable {
  work: string;
  out: string;
}

export const STOP_MODEL_WATCH_COMMAND = 'bigfs.stopModelWatch';
const IDLE_STOP_MS = 2 * 60 * 60 * 1000;

export const stopModelWatch = (out: unknown): void => stopSaveWatch(out);

export const openModelIn3dProgram = async (
  context: ExtensionContext,
  services: Services,
  given: unknown,
  options: OpenIn3dProgramOptions,
): Promise<ModelProgramSession | undefined> => {
  const started = await startModelSession(context, services, given, l10n.t('the 3D program'), async () => options.commandLine, options);

  if (!started) {
    return undefined;
  }
  const { session, prepared: commandLine } = started;
  const { work } = session;
  const watch = watchSavedModels(work.out, (file) => {
    stop.noteSave();
    return session.receive(file).then(() => undefined);
  });
  const stop = createSaveWatch(context, {
    key: work.out,
    statusId: 'bigfs.modelWatch',
    name: l10n.t('bigFS model watch'),
    text: l10n.t('$(eye) {0}', path.basename(work.glb)),
    tooltip: l10n.t('Watching {0} for GLB and glTF files saved there. Click to stop.', work.out),
    stopCommand: STOP_MODEL_WATCH_COMMAND,
    stopTitle: l10n.t('Stop Watching'),
    idleMs: IDLE_STOP_MS,
    onIdle: () => void window.showInformationMessage(l10n.t('bigFS stopped watching {0}: nothing was saved there for two hours.', work.out)),
    onStop: () => {
      watch.dispose();
      void session.end();
    },
  });

  if (commandLine) {
    try {
      await launchModelProgram(commandLine, { glb: work.glb, folder: work.work, out: work.out });
    } catch (error) {
      void window.showErrorMessage(l10n.t('The 3D program could not be started from {0}: {1}', commandLine, describeError(error)));
    }
  } else {
    await env.openExternal(Uri.file(work.work));
  }
  void window
    .showInformationMessage(
      l10n.t('Save the model as GLB or glTF into {0}; each save shows as an unsaved change of the model in VS Code, written into the mod with Ctrl+S there, until you stop watching in the status bar.', work.out),
      l10n.t('Open Folder'),
      l10n.t('Stop Watching'),
    )
    .then(async (answer) => {
      if (answer === l10n.t('Open Folder')) {
        await commands.executeCommand('revealFileInOS', Uri.file(work.glb));
      } else if (answer === l10n.t('Stop Watching')) {
        stop.dispose();
      }
    });

  return { work: work.work, out: work.out, dispose: () => stop.dispose() };
};
