import { getVsCodeApi } from '../shared/vscodeApi';
import { findSymbolSteps, listSymbolUses } from '../../formats/apt/listSymbolUses';
import type { SymbolUse } from '../../formats/apt/listSymbolUses';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { createButton } from './dom';
import { jumpTo, selectPath, showCharacterAlone } from './navigation';
import type { FromPage, PageMovie, SymbolPlace } from './protocol';
import { toMovieKey } from './resolve';
import { goToFrame, play } from './stage';
import { movie } from './state';
import { getImporters } from './usedBy';

const vscode = getVsCodeApi<FromPage>();

const SYMBOLS = ['sprite', 'button', 'shape', 'image', 'editText', 'text', 'morph'];

export const showSymbolPlace = ({ owner, kind, frame, depth }: SymbolPlace): void => {
  const steps = findSymbolSteps(movie(), owner);
  const key = kind === 'button' ? `b${depth}` : String(depth);

  if (steps && jumpTo({ chain: [...steps, { key, frame }] })) {
    return;
  }
  showCharacterAlone(owner);
  play(false);
  goToFrame(frame);
  selectPath(`/${key}`);
};

const describeUse = (use: SymbolUse, movieName: string): string => {
  const where = use.kind === 'button' ? l10n.t('{0} (button)', use.ownerName) : l10n.t('{0}, frame {1}', use.ownerName || movieName, use.frame);

  return `${use.name ?? l10n.t('depth {0}', use.depth)} · ${where}`;
};

const entry = (use: SymbolUse, movieName: string, run: () => void): HTMLElement => {
  const button = createButton(describeUse(use, movieName), run);

  button.className = 'symbol-use';
  button.title = l10n.t('Show it');
  return button;
};

const listUsesHere = (source: PageMovie, id: number): SymbolUse[] => {
  const shown = movie();

  if (source === shown) {
    return listSymbolUses(shown, id);
  }

  const names = new Set(source.exports.filter((each) => each.character === id).map((each) => each.name.toLowerCase()));

  return shown.imports
    .filter((each) => toMovieKey(each.movie) === toMovieKey(source.name) && names.has(each.name.toLowerCase()))
    .flatMap((each) => listSymbolUses(shown, each.character));
};

export const createSymbolUses = (source: PageMovie, id: number): HTMLElement | undefined => {
  if (!SYMBOLS.includes(source.characters[id]?.type ?? '')) {
    return undefined;
  }

  const shown = movie();
  const here = listUsesHere(source, id).map((use) => entry(use, shown.name, () => showSymbolPlace(use)));
  const elsewhere = source.exports
    .filter((each) => each.character === id)
    .flatMap((each) => getImporters(source.name, each.name) ?? [])
    .filter((importer) => toMovieKey(importer.movie) !== toMovieKey(shown.name))
    .flatMap((importer) =>
      importer.uses.map((use) =>
        entry(use, importer.movie, () =>
          vscode.postMessage({
            kind: 'openMovie',
            name: importer.movie,
            character: importer.character,
            place: { owner: use.owner, kind: use.kind, frame: use.frame, depth: use.depth },
          }),
        ),
      ),
    );
  const count = here.length + elsewhere.length;

  if (!count) {
    return undefined;
  }

  const list = document.createElement('details');
  const summary = document.createElement('summary');

  list.className = 'symbol-uses';
  list.open = true;
  summary.textContent = l10n.t('Used in {0}', formatCount(count, l10n.t('place'), l10n.t('places')));
  summary.title = l10n.t('A change inside the symbol, its scripts too, changes every one of these');
  list.append(summary, ...here, ...elsewhere);
  return list;
};
