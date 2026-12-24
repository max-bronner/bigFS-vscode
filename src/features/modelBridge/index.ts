import { ExtensionMode } from 'vscode';
import type { ExtensionContext } from 'vscode';
import { cleanOldModelWorkFolders } from '../../node/modelWorkFolder';
import { findModelPrograms } from '../../node/findModelPrograms';
import type { FoundModelProgram } from '../../node/findModelPrograms';
import { registerCommand } from '../../platform/commands';
import { onDidChangeSetting, settings } from '../../platform/settings';
import type { Services } from '../../services/createServices';
import type { ConverterValues } from '../../core/converterDialog';
import { convertModels } from './convertModels';
import { editModel } from './editModel';
import type { EditModelTestRun } from './editModel';
import { STOP_MODEL_WATCH_COMMAND, stopModelWatch } from './openModelIn3dProgram';

const CLEAN_DELAY = 30_000;

export const registerModelBridge = (context: ExtensionContext, services: Services): void => {
  let found: Promise<FoundModelProgram[]> | undefined;
  const findPrograms = () =>
    (found ??= findModelPrograms(settings.blenderPath.get()).catch((error: unknown) => {
      services.log.warn(`Finding 3D programs failed: ${String(error)}`);
      return [];
    }));
  const isTest = context.extensionMode === ExtensionMode.Test;
  const clean = setTimeout(() => {
    void cleanOldModelWorkFolders().then((removed) => removed.forEach((work) => services.log.info(`Model exchange: removed the old work folder ${work}`)));
  }, CLEAN_DELAY);

  context.subscriptions.push(
    { dispose: () => clearTimeout(clean) },
    onDidChangeSetting([settings.blenderPath], () => {
      found = undefined;
    }),
    registerCommand('bigfs.editModel', (target?: unknown, testRun?: EditModelTestRun) =>
      editModel(context, services, target, findPrograms, isTest ? testRun : undefined),
    ),
    registerCommand(STOP_MODEL_WATCH_COMMAND, stopModelWatch),
    registerCommand('bigfs.convertModel', (target?: unknown, selection?: unknown, values?: ConverterValues) =>
      convertModels(context.extensionUri, services.archives, target, selection, values),
    ),
  );
};
