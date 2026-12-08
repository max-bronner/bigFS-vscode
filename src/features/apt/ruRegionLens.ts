import * as vscode from 'vscode';
import {
  findRuStyleLines,
  getRunTextureBox,
  parseRu,
} from '../../formats/apt/aptGeometry';

const SELECTOR: vscode.DocumentSelector = { pattern: '**/*.ru' };

const describeBox = ([left, top, right, bottom]: number[]) =>
  vscode.l10n.t('{0},{1} to {2},{3} ({4}×{5})', Math.round(left), Math.round(top), Math.round(right), Math.round(bottom), Math.round(right - left), Math.round(bottom - top));

export const registerRuRegionLens = (): vscode.Disposable =>
  vscode.languages.registerCodeLensProvider(SELECTOR, {
    provideCodeLenses(document) {
      const text = document.getText();
      let runs: ReturnType<typeof parseRu>;

      try {
        runs = parseRu(text);
      } catch {
        return [];
      }
      return findRuStyleLines(text).flatMap((line, index) => {
        const run = runs[index];
        const box = run && getRunTextureBox(run);

        return run?.style.kind === 'texture' && box
          ? [
              new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
                title: vscode.l10n.t('Samples image #{0}, {1}: show in texture', run.style.character, describeBox(box)),
                command: 'bigfs.showRuRegion',
                arguments: [document.uri, line],
              }),
            ]
          : [];
      });
    },
  });
