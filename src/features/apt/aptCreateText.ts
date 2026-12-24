import path from 'path';
import * as vscode from 'vscode';
import { findUnencodableCharacters } from '../../core/windows1252';
import { parseAptMovie } from '../../formats/apt/aptMovie';
import { collectTextKeys, getTextKey, getTextLabel, isTextKeyMissing } from '../../formats/apt/aptText';
import { formatStrLines, planBlocks } from '../../game/objects/planAbilityRecipe';
import { describePlacement } from '../../game/objects/planDefinitionCopy';
import { dropUnusedArchive } from '../../services/archives/askWriteTarget';
import { openModGame } from '../../services/archives/modGame';
import { writeModEdits } from '../../services/archives/writeModEdits';
import type { WriteTargetStore } from '../../services/archives/writeTargets';
import { pickWriteTarget } from '../../services/definitions/copyDefinitionIntoMod';
import { readLabelsTarget } from '../../services/definitions/readLabelsTarget';
import type { AptDocument } from './aptDocument';
import type { AptGameServices } from './aptMovieImports';

const LABEL = /^[^\s"/][^\s"]*$/;
const TEXT_MAX = 4000;

export type CreateTextServices = Pick<AptGameServices, 'archives' | 'gameView' | 'index' | 'gameLanguage'> & { targets: WriteTargetStore };

const findNeighbourLabel = ({ index }: CreateTextServices, document: AptDocument): string | undefined => {
  const keys = collectTextKeys([
    ...parseAptMovie(document.image.bytes, document.constFile.movieOffset).characters.map((character) => (character.type === 'editText' ? character.text : undefined)),
    ...document.constFile.items.map((item) => item.value),
  ]);
  const own = keys.flatMap((key) => [`APT:${key.slice(1)}`, key.slice(1)]).find((label) => index.findString(label, document.uri));

  if (own) {
    return own;
  }

  const strings = index.listStrings(document.uri);

  return (strings.find(({ label }) => /^APT:/i.test(label)) ?? strings[0])?.label;
};

export const createText = async (services: CreateTextServices, document: AptDocument, key: string, text: string): Promise<boolean> => {
  const { archives, gameView, index, gameLanguage, targets } = services;
  const from = document.uri;
  const label = getTextLabel(key);

  if (getTextKey(key) !== key || !LABEL.test(label) || label.toUpperCase() === 'END') {
    throw new Error(vscode.l10n.t('{0} is not a string table label: one word without spaces or quotes', label));
  }
  if (!text.trim() || text.length > TEXT_MAX) {
    throw new Error(vscode.l10n.t('The text must have 1 to {0} characters', TEXT_MAX));
  }

  const unencodable = findUnencodableCharacters(text);

  if (unencodable.length) {
    throw new Error(vscode.l10n.t('The game cannot show {0}', unencodable.slice(0, 10).join(' ')));
  }
  await Promise.all([index.whenReady(), gameLanguage.ensure()]);
  if (!isTextKeyMissing(key, (each) => index.findString(each, from)?.text)) {
    throw new Error(vscode.l10n.t('{0} already exists in a string table', label));
  }

  const neighbour = findNeighbourLabel(services, document);

  if (!neighbour) {
    throw new Error(vscode.l10n.t('No string table of the game is loaded, so there is none to write into'));
  }

  const picked = await pickWriteTarget({ archives, targets }, from, true);

  if (!('mod' in picked)) {
    if (picked.kind === 'refused') {
      throw new Error(picked.reason);
    }
    return false;
  }

  const { mod } = picked;
  let isWritten = false;

  try {
    const game = await openModGame({ archives, gameView }, mod);
    const table = await readLabelsTarget({ archives, index }, mod, game, from, neighbour);

    if (typeof table === 'string') {
      throw new Error(table);
    }
    if (!table) {
      throw new Error(vscode.l10n.t('No string table of the game is loaded, so there is none to write into'));
    }

    const name = path.posix.basename(table.placement);
    const uri = vscode.Uri.parse(table.target.uri);
    const edited = table.target.kind === 'append' ? await vscode.workspace.openTextDocument(uri) : undefined;

    if (edited?.isDirty) {
      throw new Error(vscode.l10n.t('{0} has unsaved changes: save it first', name));
    }

    if (table.holder.kind === 'game') {
      const copy = vscode.l10n.t('Copy');
      const answer = await vscode.window.showWarningMessage(
        vscode.l10n.t("Copy the game's whole {0} into the mod?", name),
        { modal: true, detail: vscode.l10n.t('Writing {0} into the mod {1}.', label, describePlacement(table.placement, table.holder)) },
        copy,
      );

      if (answer !== copy) {
        return false;
      }
    }

    const outcome = await writeModEdits(
      { archives, gameView, index },
      mod,
      [planBlocks(table.target, formatStrLines([[label, text]]))],
      vscode.l10n.t('Create {0}', label),
      true,
    );

    if (outcome !== 'applied') {
      if (outcome.kind === 'cancelled') {
        return false;
      }
      throw new Error(outcome.kind === 'refused' ? outcome.reason : vscode.l10n.t('The string table changed meanwhile; try again'));
    }
    isWritten = true;
    targets.takeCreated();
    if (edited && !(await edited.save())) {
      throw new Error(vscode.l10n.t('{0} could not be saved', name));
    }
    if (edited && uri.scheme === 'file') {
      await index.readFile(uri);
    }
    void vscode.window.setStatusBarMessage(vscode.l10n.t('Wrote {0} into {1} of {2}', label, name, mod.label), 6000);
    return true;
  } finally {
    if (!isWritten) {
      await dropUnusedArchive(archives, targets);
    }
  }
};
