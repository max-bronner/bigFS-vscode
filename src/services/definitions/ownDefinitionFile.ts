import * as vscode from 'vscode';
import path from 'path';
import { formatCount } from '../../core/messages';
import { trimTrailingEmptyLines } from '../../core/lineEdit';
import { findSeenBlock } from '../../game/objects/objectBlockEdits';
import { getDefinitionNodeId } from '../../game/objects/objectGraph';
import { getGamePath } from '../archives/findFileVersions';
import { countDefinitionUses, pickWriteTarget, readOwnedFile } from './copyDefinitionIntoMod';
import { findGameNode, getFileUri, openModGame } from '../archives/modGame';
import { writeModEdits } from '../archives/writeModEdits';
import type { CopyOutcome, CopyServices } from './copyDefinitionIntoMod';
import type { SeenDefinition } from './readSeenDefinition';

export interface OwnFileRequest {
  isAsking: boolean;
  isWhole?: boolean;
  line?: number;
  isGraphObject?: boolean;
}

export const ownDefinitionFile = async (
  services: CopyServices,
  seen: SeenDefinition,
  from: vscode.Uri,
  request: OwnFileRequest,
): Promise<CopyOutcome> => {
  const { archives, parses } = services;
  const { uri, snapshot } = seen;

  if (!archives.isReadOnlyUri(uri)) {
    return { kind: 'refused', reason: vscode.l10n.t('{0} is in {1}, which can be written already', seen.name, seen.path) };
  }

  const file = await parses.getFile(uri);

  if (!file || !findSeenBlock(file.lines, file.parsed, snapshot)) {
    return { kind: 'stale' };
  }

  const picked = await pickWriteTarget(services, from, request.isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const { mod } = picked;
  const entryPath = getGamePath(archives, uri);
  const game = await openModGame(services, mod);
  const winner = entryPath ? findGameNode(game.root, entryPath)?.winner : undefined;

  if (!entryPath || !winner) {
    return { kind: 'refused', reason: vscode.l10n.t('{0} is not at a path the game loads', seen.path) };
  }
  if (game.isModFile(winner)) {
    return {
      kind: 'refused',
      reason: vscode.l10n.t("The mod's own {0} is what the game loads already", vscode.workspace.asRelativePath(getFileUri(winner))),
    };
  }

  const owned = await readOwnedFile(archives, mod, game, uri);

  if (owned === 'stale') {
    return {
      kind: 'refused',
      reason: vscode.l10n.t('The game loads another file than {0} at {1}; edit that one instead', seen.path, entryPath),
    };
  }
  if (typeof owned === 'string') {
    return { kind: 'refused', reason: owned };
  }
  if (request.isAsking) {
    const fileName = path.posix.basename(entryPath);
    const lines = formatCount(owned.lines.length, vscode.l10n.t('line'), vscode.l10n.t('lines'));
    const count = request.isGraphObject ? 0 : await countDefinitionUses(services, seen.namespace, seen.name, from);
    const detail = request.isGraphObject
      ? vscode.l10n.t("Copies the game's whole {0} ({1}) into {2} at the same path, which replaces it from then on. The graph then opens on the mod's copy.", entryPath, lines, mod.label)
      : count === 1
        ? vscode.l10n.t("Copies the game's whole {0} ({1}) into {2} at the same path, which replaces it from then on. 1 definition names {3}: the mod's version changes it for it too.", entryPath, lines, mod.label, seen.name)
        : vscode.l10n.t("Copies the game's whole {0} ({1}) into {2} at the same path, which replaces it from then on. {3} definitions name {4}: the mod's version changes it for all of them.", entryPath, lines, mod.label, count, seen.name);
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t('Make your own version of {0} in {1}?', fileName, mod.label),
      { modal: true, detail },
      vscode.l10n.t('Own Version'),
    );

    if (!answer) {
      return { kind: 'cancelled' };
    }
  }

  const planned = [{ kind: 'create' as const, uri: owned.uri, lines: trimTrailingEmptyLines(owned.lines) }];
  const written = await writeModEdits(services, mod, planned, vscode.l10n.t('Own version of {0}', entryPath), request.isAsking);

  if (written !== 'applied') {
    return written;
  }
  if (request.isWhole) {
    return {
      kind: 'applied',
      text: vscode.l10n.t('Made a copy of {0} in {1}: everything in it can be changed now', entryPath, mod.label),
      where: vscode.l10n.t("{0} (a new copy of the game's file)", entryPath),
      edits: planned,
      flash: { uri: owned.uri, line: 0 },
    };
  }
  return {
    kind: 'applied',
    text: vscode.l10n.t("Made {0} the mod's own: {1} can be changed now", entryPath, seen.name),
    where: vscode.l10n.t("{0} (a new copy of the game's file)", entryPath),
    edits: planned,
    flash: { uri: owned.uri, line: request.line ?? snapshot.startLine },
    node: getDefinitionNodeId(seen.namespace, seen.name),
  };
};
