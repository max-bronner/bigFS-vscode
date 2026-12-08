import { l10n } from '../../core/l10n';
import type { GraphNode } from '../../game/objects/objectGraph';
import { describeOwnVersion } from './copyLabels';
import type { FromObjectGraphPage } from './protocol';

export interface EditInModChoice {
  label: string;
  title: string;
  message: FromObjectGraphPage;
  progress: string;
}

export const listEditInModChoices = (node: GraphNode, revision: number, mod: string | undefined): EditInModChoice[] => {
  const where = node.place?.path ?? '';
  const file = where.split(/[\\/]/).pop() ?? where;
  const progress = l10n.t('Copying {0} into the mod…', file);

  return [
    {
      label: l10n.t('Edit this block in a copy of its file'),
      title: mod
        ? l10n.t("Copies the game's whole {0} into {1}, with {2} ready to change there; the copy replaces the game's file from then on", file, mod, node.title)
        : l10n.t("Copies the game's whole {0} into the mod, with {1} ready to change there; the copy replaces the game's file from then on", file, node.title),
      message: { kind: 'own', revision, node: node.id },
      progress,
    },
    {
      label: l10n.t('Make a copy of the whole file'),
      title: describeOwnVersion(file, mod),
      message: { kind: 'own', revision, node: node.id, whole: true },
      progress,
    },
  ];
};
