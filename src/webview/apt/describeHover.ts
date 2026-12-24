import { l10n } from '../../core/l10n';
import { getComponentName, getLinkName } from './componentNames';
import type { PageMovie } from './protocol';
import { resolve } from './resolve';
import { TYPE_NAMES } from './typeNames';

export const describeHover = (shown: PageMovie, source: PageMovie, id: number, name?: string): string => {
  const found = resolve(source, id);
  const slot = source.characters[id];
  const exportName = found && found.id > 0 ? getLinkName(found.movie, found.id) : undefined;
  const own = name ?? (found ? getComponentName(found.movie, found.id) : `#${id}`);
  const full = exportName && exportName !== own ? `${own} (${exportName})` : own;
  const kind = TYPE_NAMES[(found?.character ?? slot)?.type ?? 'unknown'];
  const lines = [full];

  if (!found) {
    const entry = source.imports.find((each) => each.character === id);

    lines.push(`#${id} · ${kind}`, entry ? l10n.t('Imported from {0} as {1}: not found', entry.movie, entry.name) : l10n.t('Not found'));
  } else {
    lines.push(`#${found.id} · ${kind}`);
    if (found.movie === shown) {
      lines.push(l10n.t('From this movie'));
    } else {
      const exported = getLinkName(found.movie, found.id);
      const held = source === shown && found.movie !== source ? l10n.t(' (slot #{0} here)', id) : '';

      lines.push(
        (exported
          ? l10n.t('Imported from {0}: #{1} there, exported as {2}', found.movie.name, found.id, exported)
          : l10n.t('Imported from {0}: #{1} there', found.movie.name, found.id)) + held,
      );
    }
  }
  return lines.join('\n');
};
