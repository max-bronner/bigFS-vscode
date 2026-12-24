import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import type { ConversionRun } from './openConverterDialog';

export type FileConversion = void | 'skipped' | 'stop';

export interface ConvertEachOptions<T> {
  name(source: T): string;
  showsProgress?: boolean;
}

export const convertEachFile = async <T>(
  sources: readonly T[],
  outputs: readonly vscode.Uri[] | undefined,
  run: ConversionRun,
  options: ConvertEachOptions<T>,
  convertOne: (source: T, output: vscode.Uri, at: number) => Promise<FileConversion>,
): Promise<string> => {
  if (!outputs) {
    return vscode.l10n.t('Nothing written');
  }

  let written = 0;

  for (const [at, source] of sources.entries()) {
    if (run.isCancelled()) {
      break;
    }
    if (options.showsProgress !== false) {
      run.progress(vscode.l10n.t('Converting {0}', options.name(source)), at / sources.length);
    }
    try {
      const outcome = await convertOne(source, outputs[at], at);

      if (outcome === 'stop') {
        break;
      }
      if (outcome !== 'skipped') {
        written++;
      }
    } catch (error) {
      run.log(`${options.name(source)}: ${describeError(error)}`, true);
    }
  }
  return vscode.l10n.t('{0} of {1} converted', written, sources.length);
};
