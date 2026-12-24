import * as vscode from 'vscode';
import { SAGE_INI_LANGUAGE } from '../../constants';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import type { EffectDefinitionKind } from '../../game/fx/composedEffect';
import { registerCommand } from '../../platform/commands';
import type { Services } from '../../services/createServices';
import { createFxEditorPanel } from './fxEditorPanel';

const EDITED_KEYWORDS: Record<string, EffectDefinitionKind> = {
  fxlist: 'fxList',
  fxparticlesystem: 'particleSystem',
};

const findEditedBlock = (text: string, line: number) =>
  findParticleDefinitions(text).find(
    (definition) => EDITED_KEYWORDS[definition.keyword.toLowerCase()] && definition.startLine <= line && line <= definition.endLine,
  );

export const registerFxEditor = (context: vscode.ExtensionContext, { iniDocuments, iniIndex, archives, gameView, locator }: Services): void => {
  const editor = createFxEditorPanel(context, iniDocuments, iniIndex, archives, gameView, locator);

  context.subscriptions.push(
    { dispose: editor.dispose },
    vscode.languages.registerCodeLensProvider(
      { language: SAGE_INI_LANGUAGE },
      {
        provideCodeLenses: (document) =>
          findParticleDefinitions(document.getText())
            .filter((definition) => EDITED_KEYWORDS[definition.keyword.toLowerCase()])
            .map(
              (definition) =>
                new vscode.CodeLens(new vscode.Range(definition.startLine, 0, definition.startLine, 0), {
                  title: vscode.l10n.t('Edit in FX Editor'),
                  command: 'bigfs.editFx',
                  arguments: [document.uri, definition.name, EDITED_KEYWORDS[definition.keyword.toLowerCase()]],
                }),
            ),
      },
    ),
    registerCommand('bigfs.editFx', async (uri?: vscode.Uri, name?: string, kind?: EffectDefinitionKind, message?: unknown) => {
      if (uri instanceof vscode.Uri && typeof name === 'string') {
        await editor.open({ kind: kind === 'particleSystem' ? 'particleSystem' : 'fxList', name, uri });
        if (message !== undefined) {
          await editor.receive(message, true);
        }
        return editor.shown && { revision: editor.shown.revision, effect: editor.shown.effect };
      }

      const active = vscode.window.activeTextEditor;
      const around = active && findEditedBlock(active.document.getText(), active.selection.active.line);
      if (around) {
        await editor.open({ kind: EDITED_KEYWORDS[around.keyword.toLowerCase()], name: around.name, uri: active!.document.uri });
      } else {
        await editor.openEmpty(false);
      }
      return editor.shown && { revision: editor.shown.revision, effect: editor.shown.effect };
    }),
    registerCommand('bigfs.newFx', async (from?: vscode.Uri, message?: unknown) => {
      await editor.openEmpty(message === undefined, from instanceof vscode.Uri ? from : undefined);
      if (message !== undefined) {
        await editor.receive(message, true);
      }
      return editor.shown && { revision: editor.shown.revision, effect: editor.shown.effect };
    }),
  );
};
