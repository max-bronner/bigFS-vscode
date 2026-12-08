import type { ExtensionContext } from 'vscode';
import type { Services } from '../../services/createServices';
import { registerLaunchCommands } from './launchCommands';
import { registerInstallDetectCommands } from './installDetectCommands';
import { registerFileAccessCommands } from './fileAccessCommands';

export const registerInstalls = (
  context: ExtensionContext,
  { archives }: Services,
): void => {
  registerLaunchCommands(context);
  registerInstallDetectCommands(context, archives.whenReady());
  registerFileAccessCommands(context, archives);
};
