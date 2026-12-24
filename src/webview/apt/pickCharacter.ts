import { l10n } from '../../core/l10n';
import { listCharacterRows, matchesFilter } from './characterGroups';
import { openPicker } from './picker';
import { resolve } from './resolve';
import { movie } from './state';

export const pickCharacter = (question: string, excluded: number, pick: (id: number) => void): void => {
  const source = movie();
  const rows = listCharacterRows(source, (id) => !!resolve(source, id)).filter(
    ({ id }) => id !== excluded && !['movie', 'image', 'font', 'unknown'].includes(source.characters[id].type),
  );

  openPicker({
    placeholder: question,
    empty: () => l10n.t('No character matches. Add image and Add from another movie make new ones.'),
    rows: (query) =>
      rows
        .filter((row) => matchesFilter(row, query))
        .map((row) => ({ title: row.name, detail: `#${row.id} ${row.detail}`.trim(), pick: () => pick(row.id) })),
  });
};
