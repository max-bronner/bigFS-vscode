import * as vscode from 'vscode';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import {
  PARTICLE_TEMPLATES,
  createTemplateSnippet,
} from '../../formats/particles/particleTemplates';
import { registerCommand } from '../../platform/commands';

const pickFreeName = (text: string, base: string): string => {
  const used = new Set(
    findParticleDefinitions(text).map((each) => each.name.toLowerCase()),
  );
  let name = base;

  for (let count = 2; used.has(name.toLowerCase()); count++) {
    name = `${base}${count}`;
  }
  return name;
};

export const registerParticleTemplates = (): vscode.Disposable =>
  registerCommand(
    'bigfs.newParticleSystem',
    async (label?: string) => {
      const editor = vscode.window.activeTextEditor;

      if (!editor) {
        return;
      }

      const named = PARTICLE_TEMPLATES.find(
        (template) => template.label === label,
      );
      const choice = named
        ? { template: named, label: named.label }
        : await vscode.window.showQuickPick(
            PARTICLE_TEMPLATES.map((template) => ({
              label: template.label,
              detail: template.detail,
              template,
            })),
            { placeHolder: vscode.l10n.t('Start a particle system from…') },
          );

      if (!choice) {
        return;
      }

      const document = editor.document;
      const text = document.getText();
      const line = editor.selection.active.line;
      const inside = findParticleDefinitions(text).find(
        (each) => each.startLine <= line && line <= each.endLine,
      );
      const at = inside ? inside.endLine + 1 : line;
      const position =
        at < document.lineCount
          ? new vscode.Position(at, 0)
          : document.lineAt(document.lineCount - 1).range.end;
      const above = at > 0 && document.lineAt(at - 1).text.trim() !== '';
      const atEnd = at >= document.lineCount;
      const snippet = createTemplateSnippet(
        choice.template,
        pickFreeName(text, `FX_${choice.label.replace(/\s+/g, '')}`),
      );

      await editor.insertSnippet(
        new vscode.SnippetString(
          (atEnd ? '\n' : '') + (above ? '\n' : '') + snippet,
        ),
        position,
      );
    },
  );
