import { ExtensionMode } from 'vscode';
import type { ExtensionContext } from 'vscode';
import { findImageEditors } from '../../node/findImageEditors';
import type { FoundImageEditor } from '../../node/findImageEditors';
import { cleanOldWorkFolders } from '../../node/workFolder';
import { registerCommand } from '../../platform/commands';
import type { Services } from '../../services/createServices';
import { stopSaveWatch } from '../../services/editorBridge/createSaveWatch';
import { editImage } from './editImage';
import type { EditImageTestRun, ImageSessions } from './editImage';
import { IMAGE_WORK_PREFIX, STOP_IMAGE_WATCH_COMMAND } from './startImageSession';

const CLEAN_DELAY = 30_000;

export const registerImageBridge = (context: ExtensionContext, services: Services): void => {
  let found: Promise<FoundImageEditor[]> | undefined;
  const findEditors = () =>
    (found ??= findImageEditors().catch((error: unknown) => {
      services.log.warn(`Finding image editors failed: ${String(error)}`);
      return [];
    }));
  const sessions: ImageSessions = new Map();
  const isTest = context.extensionMode === ExtensionMode.Test;
  const clean = setTimeout(() => {
    void cleanOldWorkFolders(IMAGE_WORK_PREFIX).then((removed) => removed.forEach((work) => services.log.info(`Image exchange: removed the old work folder ${work}`)));
  }, CLEAN_DELAY);

  context.subscriptions.push(
    { dispose: () => clearTimeout(clean) },
    registerCommand('bigfs.editImage', (target?: unknown, testRun?: EditImageTestRun) =>
      editImage(context, services, target, findEditors, sessions, isTest ? testRun : undefined),
    ),
    registerCommand(STOP_IMAGE_WATCH_COMMAND, stopSaveWatch),
  );
};
