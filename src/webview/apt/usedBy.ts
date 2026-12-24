import { getVsCodeApi } from '../shared/vscodeApi';
import type { FromPage, SymbolImporter } from './protocol';
import { toMovieKey } from './resolve';

const vscode = getVsCodeApi<FromPage>();

const answers = new Map<string, SymbolImporter[] | null>();
let onAnswer: () => void = () => {};

export const onUsedBy = (show: () => void): void => {
  onAnswer = show;
};

const keyOf = (movie: string, name: string) => `${toMovieKey(movie)}:${name.toLowerCase()}`;

export const getImporters = (movie: string, name: string): SymbolImporter[] | undefined => {
  const key = keyOf(movie, name);
  const answer = answers.get(key);

  if (answer === undefined) {
    answers.set(key, null);
    vscode.postMessage({ kind: 'usedBy', movie, name });
  }
  return answer ?? undefined;
};

export const usedByArrived = (movie: string, name: string, importers: SymbolImporter[]): void => {
  answers.set(keyOf(movie, name), importers);
  onAnswer();
};

export const forgetUsedBy = (): void => answers.clear();
