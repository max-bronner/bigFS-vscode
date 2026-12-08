import { l10n } from 'vscode';
import type { ExtensionContext } from 'vscode';
import type { FoundModelProgram } from '../../node/findModelPrograms';
import { settings } from '../../platform/settings';
import type { Services } from '../../services/createServices';
import { pickProgram, pickProgramFile } from '../../services/editorBridge/pickProgram';
import type { BlenderProgram } from '../../node/launchBlender';
import { editModelInBlender } from './editModelInBlender';
import type { ModelSessionOptions } from './startModelSession';
import { listModelProgramChoices } from './listModelProgramChoices';
import { openModelIn3dProgram } from './openModelIn3dProgram';

const PROGRAMS_KEY = 'bigfs.modelBridge.programs';
const LAST_KEY = 'bigfs.modelBridge.lastProgram';

export interface EditModelTestRun extends ModelSessionOptions {
  blender: BlenderProgram;
}

export const editModel = async (
  context: ExtensionContext,
  services: Services,
  given: unknown,
  findPrograms: () => Promise<FoundModelProgram[]>,
  testRun?: EditModelTestRun,
): Promise<unknown> => {
  if (testRun) {
    return editModelInBlender(context, services, given, testRun);
  }
  const choices = listModelProgramChoices({
    found: await findPrograms(),
    blenderPath: settings.blenderPath.get(),
    commandLine: settings.modelProgramCommand.get(),
    remembered: context.globalState.get<string[]>(PROGRAMS_KEY, []),
    last: context.globalState.get<string>(LAST_KEY),
  });
  const choice = await pickProgram(
    choices.map((each) => ({ ...each, remembered: each.kind === 'program' ? each.program : undefined })),
    {
      title: l10n.t('Edit Model in'),
      placeholder: l10n.t('The program to open the model in; each save there comes back as an unsaved edit of the model'),
      state: context.globalState,
      programsKey: PROGRAMS_KEY,
    },
  );

  if (!choice) {
    return undefined;
  }
  if (choice.kind === 'blender') {
    await context.globalState.update(LAST_KEY, choice.id);
    return editModelInBlender(context, services, given, choice.isFound ? { blender: { command: choice.program } } : {});
  }
  if (choice.kind === 'command') {
    await context.globalState.update(LAST_KEY, choice.id);
    return openModelIn3dProgram(context, services, given, { commandLine: choice.commandLine });
  }
  const program =
    choice.kind === 'program'
      ? choice.program
      : await pickProgramFile(context.globalState, PROGRAMS_KEY, {
          openLabel: l10n.t('Open the Model with This'),
          title: l10n.t('The program to open the model in, one that opens and saves GLB'),
        });

  if (!program) {
    return undefined;
  }
  await context.globalState.update(LAST_KEY, `program:${program}`);
  return openModelIn3dProgram(context, services, given, { commandLine: `"${program}" "{glb}"` });
};
