import type { ExtensionContext } from 'vscode';
import type { ConverterValues } from '../../core/converterDialog';
import { registerCommand } from '../../platform/commands';
import { createWriteTargetStore } from '../../services/archives/writeTargets';
import type { Services } from '../../services/createServices';
import { upscaleTextures } from './upscaleTextures';

export const registerUpscale = (context: ExtensionContext, { archives, modelEdits }: Services): void => {
  const upscaleContext = {
    extensionUri: context.extensionUri,
    archives,
    modelEdits,
    targets: createWriteTargetStore(context.workspaceState),
  };

  context.subscriptions.push(
    registerCommand('bigfs.upscaleTextures', (target?: unknown, selection?: unknown, values?: ConverterValues) =>
      upscaleTextures(upscaleContext, target, selection, values),
    ),
  );
};
