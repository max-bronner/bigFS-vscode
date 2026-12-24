import * as vscode from 'vscode';
import type { CopyTarget, PlacementHolder } from '../../game/objects/planDefinitionCopy';
import { getGamePath } from '../archives/findFileVersions';
import { readCopyTarget } from '../archives/modGame';
import type { ModGame, ModServices } from '../archives/modGame';
import { getTargetUri } from '../archives/writeTargets';
import type { WriteTarget } from '../archives/writeTargets';
import { readEntryText } from '../ini/archiveText';
import { readPlacementHolder } from './copyDefinitionIntoMod';

export const readLabelsTarget = async (
  { archives, index }: Pick<ModServices, 'archives' | 'index'>,
  mod: WriteTarget,
  game: ModGame,
  from: vscode.Uri,
  label: string | undefined,
): Promise<{ placement: string; target: CopyTarget; holder: PlacementHolder } | string | undefined> => {
  const table = label ? index.findString(label, from) : undefined;
  const placement = table && getGamePath(archives, table.uri);

  if (!table || !placement) {
    return undefined;
  }

  const holder = await readPlacementHolder(game.root, placement, game.isModFile);
  const isModTable = archives.loadOrder.findSource(table.uri)?.id === mod.source.id && !archives.isReadOnlyUri(table.uri);

  if (holder.kind === 'mod' || isModTable) {
    const target = await readCopyTarget(mod, game, placement);

    return typeof target === 'string' ? target : { placement, target, holder: { kind: 'mod' } };
  }
  if (!mod.archive && mod.source.baseUri.scheme !== 'file') {
    return vscode.l10n.t('{0} is not a folder on disk', mod.label);
  }

  const lines = (await readEntryText(table.uri)).split(/\r?\n/);

  return {
    placement,
    target: { kind: 'create', uri: getTargetUri(mod, placement).toString(), lines, holdsDefinition: false },
    holder: { kind: 'game', lineCount: lines.length },
  };
};
