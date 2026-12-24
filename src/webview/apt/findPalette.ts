import { findMatches } from './findMatches';
import { localise } from './gameText';
import { buildMovieIndex } from './movieIndex';
import type { FindItem, FindKind, MovieIndex } from './movieIndex';
import { jumpTo } from './navigation';
import { openPicker } from './picker';
import type { Picker } from './picker';
import { movie } from './state';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { FromPage, PageMovie } from './protocol';
import { showNotice } from '../shared/noticeBar';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromPage>();

const indexes = new WeakMap<PageMovie, MovieIndex>();
const scripts = new WeakMap<PageMovie, { block: number; text: string }[]>();
const asked = new WeakSet<PageMovie>();
let picker: Picker | undefined;
let onCharacter: (id: number) => void = () => {};

export const onFindCharacter = (show: (id: number) => void): void => {
  onCharacter = show;
};

const TAGS: Record<FindKind, string> = {
  instance: l10n.t('Name'),
  component: l10n.t('Component'),
  label: l10n.t('Label'),
  text: l10n.t('Text'),
  script: l10n.t('Script'),
};

const indexOf = (shown: PageMovie): MovieIndex => {
  let index = indexes.get(shown);

  if (!index) {
    index = buildMovieIndex(shown, localise);
    indexes.set(shown, index);
  }
  return index;
};

const scriptItems = (shown: PageMovie, query: string): FindItem[] => {
  const needle = query.toLowerCase();

  if (needle.length < 2) {
    return [];
  }
  return (scripts.get(shown) ?? []).flatMap(({ block, text }) => {
    const line = text.split('\n').find((each) => each.toLowerCase().includes(needle))?.trim();
    const site = indexOf(shown).blocks.get(block);

    return line === undefined
      ? []
      : [
          {
            kind: 'script' as const,
            title: line.slice(0, 120),
            detail: site?.label ?? `0x${block.toString(16)}`,
            search: `${line} ${needle}`.toLowerCase(),
            target: site?.target,
            block,
          },
        ];
  });
};

const openScript = (item: FindItem) =>
  vscode.postMessage({
    kind: 'openScript',
    block: item.block!,
    label: `${movie().name} ${item.detail}`,
  });

const jump = (item: FindItem, isShift: boolean) => {
  if (item.block !== undefined && (isShift || !item.target)) {
    openScript(item);
  }
  if (item.target && jumpTo(item.target)) {
    return;
  }
  if (item.character !== undefined) {
    onCharacter(item.character);
  } else if (item.target) {
    showNotice(l10n.t('{0} is not on the stage: a script keeps it off', item.title));
  }
};

export const openFind = (): void => {
  if (document.querySelector('.picker-backdrop.find')) {
    return;
  }

  const shown = movie();

  if (!asked.has(shown)) {
    asked.add(shown);
    vscode.postMessage({ kind: 'scriptTexts' });
  }
  picker = openPicker({
    placeholder: l10n.t('Find a name, component, label, text or script'),
    hint: l10n.t('Enter jumps there, Shift+Enter also opens the script, Esc closes'),
    empty: () => l10n.t('Nothing matches'),
    rows: (query) =>
      [...findMatches(indexOf(shown).items, query, 50), ...scriptItems(shown, query).slice(0, 20)].map((item) => ({
        tag: TAGS[item.kind],
        title: item.title,
        detail: item.detail,
        pick: (isShift) => jump(item, isShift),
      })),
  });
  document.querySelector('.picker-backdrop')?.classList.add('find');
};

export const scriptTextsArrived = (blocks: { block: number; text: string }[]): void => {
  scripts.set(movie(), blocks);
  picker?.update();
};
