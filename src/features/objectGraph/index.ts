import type { ExtensionContext } from 'vscode';
import { SAGE_INI_LANGUAGE } from '../../constants';
import type { Services } from '../../services/createServices';
import { registerObjectEditCommand } from './objectEditCommand';
import { registerObjectGraphEditor } from './objectGraphEditor';

export const registerObjectGraph = (
  context: ExtensionContext,
  { iniDocuments, iniIndex, archives, gameView, locator, gameLanguage }: Services,
): void => {
  context.subscriptions.push(
    ...registerObjectGraphEditor(
      context,
      { language: SAGE_INI_LANGUAGE },
      iniDocuments,
      iniIndex,
      archives,
      gameView,
      locator,
      gameLanguage,
    ),
    registerObjectEditCommand(iniDocuments, iniIndex, archives, gameView, locator),
  );
};
