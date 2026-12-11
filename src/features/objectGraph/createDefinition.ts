import * as vscode from 'vscode';
import { ROOT_CONTEXT } from '../../formats/ini/sageIniSchema';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { findLoadingFolder } from '../../game/install/legendLoads';
import { writeDefinitionTemplate } from '../../game/objects/definitionTemplates';
import { getDefinitionNodeId, getPinnedKey } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import { checkCopyName, planDefinitionCopy, suggestCopyName } from '../../game/objects/planDefinitionCopy';
import type { PlacementSource } from '../../game/objects/planDefinitionCopy';
import { choosePlacement, confirmPlacement, describeRewires, checkTargetName, findTakenName, pickWriteTarget, readPortRewires } from './copyDefinitionIntoMod';
import { findCommonGamePath, findGameNode, openModGame, readCopyTarget, readModLoads } from '../../services/archives/modGame';
import { writeModEdits } from '../../services/archives/writeModEdits';
import type { CopyOutcome, CopyServices } from './copyDefinitionIntoMod';
import { getTargetPrefix } from './writeTarget';

export interface CreateRequest {
  keyword: string;
  name?: string;
  port?: string;
}

export const findDefinitionKeyword = (schema: SageIniSchema, keyword: string): string | undefined =>
  schema.getContextKeywords(ROOT_CONTEXT).find((each) => each.name.toLowerCase() === keyword.toLowerCase())?.name;


export const createDefinition = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: CreateRequest,
): Promise<CopyOutcome> => {
  const { archives } = services;
  const { keyword } = request;
  const namespace = toCanonicalNamespace(keyword);
  const isAsking = request.name === undefined;
  const picked = await pickWriteTarget(services, from, isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const { mod } = picked;
  const commonPath = findCommonGamePath(services, namespace, from);

  if (!commonPath) {
    return {
      kind: 'refused',
      reason: vscode.l10n.t('No {0} is defined in the game the mod sees, so where the game loads one from is not known', keyword),
    };
  }

  const game = await openModGame(services, mod);
  const loadingFolder = findLoadingFolder(commonPath, await readModLoads(game));
  const isTaken = findTakenName(services, namespace);
  const checkName = (value: string) => checkCopyName(value, namespace, isTaken, loadingFolder !== undefined);
  const name =
    request.name ??
    (await vscode.window.showInputBox({
      title: vscode.l10n.t('New {0}', keyword),
      prompt: vscode.l10n.t('Name of the new {0} of the mod', keyword),
      value: suggestCopyName(`New${keyword}`, getTargetPrefix(mod), isTaken),
      validateInput: checkName,
    }));

  if (!name) {
    return { kind: 'cancelled' };
  }

  const problem = checkName(name);

  if (problem) {
    return { kind: 'refused', reason: problem };
  }

  const source: PlacementSource = loadingFolder ? { entryPath: `${loadingFolder}/${name}.ini`, loadingFolder } : { entryPath: commonPath };
  const placement = await choosePlacement(game, source, name, isAsking);

  if (!placement || (isAsking && !(await confirmPlacement(game, placement, name)))) {
    return { kind: 'cancelled' };
  }

  const target = await readCopyTarget(mod, game, placement);

  if (typeof target === 'string') {
    return { kind: 'refused', reason: target };
  }

  const held = checkTargetName(target, placement, namespace, name);

  if (held) {
    return { kind: 'refused', reason: held };
  }

  const rewired = await readPortRewires(archives, mod, game, built, { namespace, title: name }, request.port);

  if (!Array.isArray(rewired)) {
    return rewired;
  }

  const lines = writeDefinitionTemplate(keyword, name);
  const planned = planDefinitionCopy({
    mode: 'copy',
    name,
    definition: { lines, startLine: 0, endLine: lines.length - 1 },
    target,
    rewired,
    isPinned: true,
  });

  if (typeof planned === 'string') {
    return { kind: 'refused', reason: planned };
  }

  const written = await writeModEdits(services, mod, planned, vscode.l10n.t('New {0} {1}', keyword, name), isAsking);

  if (written !== 'applied') {
    return written;
  }

  const where =
    target.kind === 'append'
      ? vscode.l10n.t("{0} (the mod's copy)", placement)
      : findGameNode(game.root, placement)?.winner
        ? vscode.l10n.t("{0} (a new copy of the game's file)", placement)
        : vscode.l10n.t('{0} (a new file)', placement);
  const header = planned.find((each) => each.uri === target.uri);
  const headerLine =
    header?.kind === 'edit' ? header.edit.line + header.edit.insert.indexOf(lines[0]) : header?.kind === 'create' ? header.lines.lastIndexOf(lines[0]) : 0;

  return {
    kind: 'applied',
    text: rewired.length
      ? vscode.l10n.t('Wrote the new {0} {1} into {2}; {3} now name it', keyword, name, where, describeRewires(rewired))
      : vscode.l10n.t('Wrote the new {0} {1} into {2}', keyword, name, where),
    edits: planned,
    flash: { uri: target.uri, line: Math.max(0, headerLine) },
    node: getDefinitionNodeId(namespace, name),
    pin: getPinnedKey(namespace, name),
  };
};
