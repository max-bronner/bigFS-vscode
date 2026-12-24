import * as vscode from 'vscode';
import { ROOT_CONTEXT } from '../../formats/ini/sageIniSchema';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { findLoadingFolder } from '../../game/install/legendLoads';
import { writeDefinitionTemplate, writeLightObjectTemplate } from '../../game/objects/definitionTemplates';
import { getDefinitionNodeId, getPinnedKey } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import { checkCopyName, planDefinitionCopy, suggestCopyName } from '../../game/objects/planDefinitionCopy';
import type { CopyTarget, PlacementSource } from '../../game/objects/planDefinitionCopy';
import { choosePlacement, confirmPlacement, describeRewires, checkTargetName, findTakenName, pickWriteTarget, readPortRewires } from './copyDefinitionIntoMod';
import { findCommonGamePath, findGameNode, openModGame, readCopyTarget, readModLoads } from '../archives/modGame';
import type { ModGame } from '../archives/modGame';
import { writeModEdits } from '../archives/writeModEdits';
import type { WriteTarget } from '../archives/writeTargets';
import type { CopyOutcome, CopyServices, UnwrittenOutcome } from './copyDefinitionIntoMod';
import { getTargetPrefix } from './writeTarget';

export interface CreateRequest {
  keyword: string;
  name?: string;
  port?: string;
  template?: 'light';
}

export const findDefinitionKeyword = (schema: SageIniSchema, keyword: string): string | undefined =>
  schema.getContextKeywords(ROOT_CONTEXT).find((each) => each.name.toLowerCase() === keyword.toLowerCase())?.name;


export interface NewDefinitionPlace {
  mod: WriteTarget;
  game: ModGame;
  name: string;
  placement: string;
  target: CopyTarget;
  isAsking: boolean;
}

export interface NewDefinitionRequest {
  namespace: string;
  keyword: string;
  name?: string;
  isPicking: boolean;
  title: string;
  suggestion: string;
  sourceUri?: vscode.Uri;
}

export const placeNewDefinition = async (
  services: CopyServices,
  from: vscode.Uri,
  request: NewDefinitionRequest,
): Promise<NewDefinitionPlace | UnwrittenOutcome> => {
  const { namespace, keyword } = request;
  const isAsking = request.isPicking && request.name === undefined;
  const picked = await pickWriteTarget(services, from, request.isPicking);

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
    (isAsking
      ? await vscode.window.showInputBox({
          title: request.title,
          prompt: vscode.l10n.t('Name of the new {0} of the mod', keyword),
          value: suggestCopyName(request.suggestion, getTargetPrefix(mod), isTaken),
          validateInput: checkName,
        })
      : undefined);

  if (!name) {
    return request.name === undefined && !request.isPicking ? { kind: 'refused', reason: vscode.l10n.t('The new definition needs a name') } : { kind: 'cancelled' };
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

  const target = await readCopyTarget(mod, game, placement, request.sourceUri);

  if (typeof target === 'string') {
    return { kind: 'refused', reason: target };
  }

  const held = checkTargetName(target, placement, namespace, name);

  return held ? { kind: 'refused', reason: held } : { mod, game, name, placement, target, isAsking };
};

export const createDefinition = async (
  services: CopyServices,
  built: BuiltObjectGraph | undefined,
  from: vscode.Uri,
  request: CreateRequest,
): Promise<CopyOutcome> => {
  const { keyword } = request;
  const namespace = toCanonicalNamespace(keyword);
  const place = await placeNewDefinition(services, from, {
    namespace,
    keyword,
    name: request.name,
    isPicking: request.name === undefined,
    title: vscode.l10n.t('New {0}', keyword),
    suggestion: `New${keyword}`,
  });

  if ('kind' in place) {
    return place;
  }

  const { mod, game, name, placement, target, isAsking } = place;
  const rewired = await readPortRewires(services.archives, mod, game, built, { namespace, name }, request.port);

  if (!Array.isArray(rewired)) {
    return rewired;
  }

  const lines = request.template === 'light' ? writeLightObjectTemplate(name) : writeDefinitionTemplate(keyword, name);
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
