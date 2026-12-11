import * as vscode from 'vscode';
import { planObjectBlockEdit } from '../../game/objects/objectBlockEdits';
import { readCommandSetButtons } from '../../game/objects/objectFacts';
import { getDefinitionNodeId, listAddableFields } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import { findModulePurpose } from '../../game/objects/modulePurposes';
import { deriveAbilityName, isObjectStructure, readObjectValue } from '../../game/objects/planAbilityRecipe';

import {
  UPGRADE_MODULES,
  UPGRADE_RECIPE_DEFAULTS,
  describeAddedUpgrade,
  describeNewUpgrade,
  nameUpgrade,
  pickUpgradeImage,
  planUpgradeRecipe,
} from '../../game/objects/planUpgradeRecipe';
import type { UpgradeRecipeAnswers, UpgradeType } from '../../game/objects/planUpgradeRecipe';
import { checkTargetName, describeTakenNames, pickWriteTarget, suggestFreeLabel } from './copyDefinitionIntoMod';
import { openModGame } from '../../services/archives/modGame';
import { writeModEdits } from '../../services/archives/writeModEdits';
import { getTargetPrefix } from './writeTarget';
import type { CopyOutcome, CopyServices } from './copyDefinitionIntoMod';
import { createDefinitionFinder } from '../../services/ini/definitionLookups';
import { createTargetReader, findDefinitionFile, listWholeCopies, readDocument, readLabelsTarget, readRecipeCommandSet } from './addAbilityRecipe';

const refuse = (reason: string): CopyOutcome => ({ kind: 'refused', reason });

const MAX_NAME = 200;

export const readUpgradeAnswers = (message: Record<string, unknown>): UpgradeRecipeAnswers | undefined => {
  const { name, type, cost, time, module, neededUpgrade } = message;
  const isText = (value: unknown) => value === undefined || (typeof value === 'string' && value.length <= MAX_NAME);
  const isAmount = (value: unknown) => value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);

  if (!isText(name) || !isText(module) || !isText(neededUpgrade) || !isAmount(cost) || !isAmount(time) || (type !== undefined && type !== 'OBJECT' && type !== 'PLAYER')) {
    return undefined;
  }
  return {
    name: name as string | undefined,
    type: type as UpgradeType | undefined,
    cost: cost as number | undefined,
    time: time as number | undefined,
    module: module as string | undefined,
    neededUpgrade: neededUpgrade as string | undefined,
  };
};

const readNumber = (typed: string): number | undefined => (/^\s*\d+(\.\d+)?\s*$/.test(typed) ? Number(typed) : undefined);

const askNumber = async (title: string, prompt: string, value: number): Promise<number | undefined> => {
  const typed = await vscode.window.showInputBox({
    title,
    prompt,
    value: String(value),
    validateInput: (each) => (readNumber(each) === undefined ? vscode.l10n.t('Write a number of zero or more') : undefined),
  });

  return typed === undefined ? undefined : readNumber(typed);
};

export const addUpgradeRecipe = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  asked: UpgradeRecipeAnswers = {},
): Promise<CopyOutcome> => {
  const { index, parses } = services;
  const { graph, snapshots } = built;
  const object = graph.nodes[0];
  const isAsking = asked.name === undefined;

  if (!object?.place || object.place.isReadOnly) {
    return refuse(
      object?.title
        ? vscode.l10n.t('{0} is read-only: edit it in your mod first', object.title)
        : vscode.l10n.t('The object is read-only: edit it in your mod first'),
    );
  }

  const commandSetRow = object.rows.find((row) => row.keyword.toLowerCase() === 'commandset');
  const commandSet = graph.nodes.find((node) => node.id === commandSetRow?.ports[0]?.target);

  if (!commandSetRow || !commandSet?.place) {
    return refuse(vscode.l10n.t("{0} names no command set the graph could load, which the upgrade's button goes into", object.title));
  }

  const modules = (graph.moduleTypes.Behavior ?? []).filter((type) => Object.hasOwn(UPGRADE_MODULES, type));

  if (asked.module !== undefined && !modules.includes(asked.module)) {
    return refuse(vscode.l10n.t('{0} is not a module that reacts to an upgrade', asked.module));
  }

  const picked = await pickWriteTarget(services, from, isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const { mod } = picked;
  const prefix = getTargetPrefix(mod);
  const describeTaken = (base: string) => {
    const { upgrade, button, displayLabel } = nameUpgrade(base);

    return (
      describeTakenNames(services, [
        ['Upgrade', upgrade],
        ['CommandButton', button],
      ]) ?? (index.findString(displayLabel, from) !== undefined ? vscode.l10n.t('{0} already exists in a string table', displayLabel) : undefined)
    );
  };
  const check = (plain: string) => {
    const base = deriveAbilityName(prefix, object.title, plain);

    return !base ? vscode.l10n.t('Give it a name with a letter or a digit') : describeTaken(base);
  };
  const title = vscode.l10n.t('Add an upgrade to {0}', object.title);
  const typed =
    asked.name ??
    (await vscode.window.showInputBox({
      title,
      prompt: vscode.l10n.t('What the upgrade is called, as players read it on its button'),
      placeHolder: vscode.l10n.t('Sharpened Blades'),
      value: suggestFreeLabel(vscode.l10n.t('New Upgrade'), (label) => check(label) !== undefined),
      validateInput: (value) => {
        const problem = check(value);
        const { upgrade, button } = nameUpgrade(deriveAbilityName(prefix, object.title, value));

        return problem ?? { message: vscode.l10n.t('Writes {0} and {1}', upgrade, button), severity: vscode.InputBoxValidationSeverity.Info };
      },
    }));

  if (!typed?.trim()) {
    return { kind: 'cancelled' };
  }
  if (check(typed)) {
    return refuse(check(typed)!);
  }

  const plain = typed.trim();
  const type: UpgradeType | undefined = isAsking
    ? (
        await vscode.window.showQuickPick(
          [
            {
              label: vscode.l10n.t('For {0} alone', object.title),
              detail: vscode.l10n.t('Each {0} buys it for itself with its own button (OBJECT_UPGRADE)', object.title),
              type: 'OBJECT' as const,
            },
            {
              label: vscode.l10n.t('For the player'),
              detail: vscode.l10n.t('Bought once, every object of the player reacting to it changes (PLAYER_UPGRADE)'),
              type: 'PLAYER' as const,
            },
          ],
          { title: vscode.l10n.t('Who {0} is for', plain) },
        )
      )?.type
    : (asked.type ?? UPGRADE_RECIPE_DEFAULTS.type);

  if (!type) {
    return { kind: 'cancelled' };
  }

  const cost = isAsking
    ? await askNumber(title, vscode.l10n.t('What {0} costs', plain), asked.cost ?? UPGRADE_RECIPE_DEFAULTS.cost)
    : (asked.cost ?? UPGRADE_RECIPE_DEFAULTS.cost);
  const time =
    cost === undefined
      ? undefined
      : isAsking
        ? await askNumber(title, vscode.l10n.t('How many seconds buying {0} takes', plain), asked.time ?? UPGRADE_RECIPE_DEFAULTS.time)
        : (asked.time ?? UPGRADE_RECIPE_DEFAULTS.time);

  if (cost === undefined || time === undefined) {
    return { kind: 'cancelled' };
  }

  const nothing = vscode.l10n.t('Nothing yet');
  const moduleType = isAsking
    ? (
        await vscode.window.showQuickPick(
          [
            ...modules.map((each) => ({ label: findModulePurpose(each) ?? each, detail: each, module: each as string | undefined })),
            { label: nothing, detail: vscode.l10n.t('You add a module reacting to it in Detail'), module: undefined },
          ],
          { title: vscode.l10n.t('What {0} does to {1}', plain, object.title), matchOnDetail: true },
        )
      )?.module ?? null
    : asked.module;

  if (moduleType === null) {
    return { kind: 'cancelled' };
  }

  const none = vscode.l10n.t('No upgrade needed first');
  const needed = isAsking
    ? await vscode.window.showQuickPick([none, ...index.getNames('Upgrade').sort((a, b) => a.localeCompare(b))], {
        title: vscode.l10n.t('What must be bought before {0}', plain),
        placeHolder: vscode.l10n.t('An upgrade, such as a building level; Escape leaves it out'),
      })
    : asked.neededUpgrade;
  const neededUpgrade = needed === none ? undefined : needed;

  const base = deriveAbilityName(prefix, object.title, plain);
  const game = await openModGame(services, mod);
  const { read: readTarget, targets } = createTargetReader(mod, game);
  const upgradePlacement = findDefinitionFile(services, 'Upgrade');
  const buttonPlacement = findDefinitionFile(services, 'CommandButton');

  if (!upgradePlacement || !buttonPlacement) {
    return refuse(vscode.l10n.t('The game has no upgrade or command button file to add the upgrade to'));
  }

  const upgradeTarget = await readTarget(upgradePlacement);
  const buttonTarget = await readTarget(buttonPlacement);

  if (typeof upgradeTarget === 'string' || typeof buttonTarget === 'string') {
    return refuse([upgradeTarget, buttonTarget].find((each) => typeof each === 'string') as string);
  }

  const names = nameUpgrade(base);
  const held =
    checkTargetName(upgradeTarget, upgradePlacement, 'Upgrade', names.upgrade) ?? checkTargetName(buttonTarget, buttonPlacement, 'CommandButton', names.button);

  if (held) {
    return refuse(held);
  }

  const displayName = readObjectValue(graph, 'DisplayName')?.split(/\s+/)[0];
  const labels = await readLabelsTarget(services, mod, game, from, displayName);

  if (typeof labels === 'string') {
    return refuse(labels);
  }

  const objectFile = await readDocument(parses, from);

  if (!objectFile) {
    return { kind: 'stale' };
  }

  const module = moduleType
    ? planObjectBlockEdit(objectFile.lines, objectFile.parsed, snapshots[object.id], { kind: 'addModule', slot: 'Behavior', moduleType })
    : undefined;

  if (module && module.kind !== 'edit') {
    return module.kind === 'stale' ? { kind: 'stale' } : refuse(module.reason);
  }

  const slot = await readRecipeCommandSet(services, built, from, objectFile, prefix, readTarget);

  if (slot.kind !== 'edit' && slot.kind !== 'copy') {
    return slot;
  }

  const findText = (label: string) => index.findString(label, from)?.text;
  const buttons = await readCommandSetButtons(commandSet, createDefinitionFinder(index, parses, from), findText);
  const unit = (displayName && findText(displayName)) || object.title;
  const planned = planUpgradeRecipe({
    name: base,
    type,
    cost,
    time,
    module: module && moduleType ? { uri: from.toString(), version: objectFile.version, edit: module.edit, type: moduleType } : undefined,
    upgradeTarget,
    buttonTarget,
    commandSet: slot,
    slots: listAddableFields(graph, commandSet).filter((field) => /^\d+$/.test(field)),
    isStructure: isObjectStructure(graph),
    buttonImage: pickUpgradeImage(buttons, readObjectValue(graph, 'ButtonImage')),
    labels: labels && { target: labels.target, text: plain, description: describeNewUpgrade(plain, unit) },
    neededUpgrade,
  });

  if (typeof planned === 'string') {
    return refuse(planned);
  }

  const wholeCopies = await listWholeCopies(game, targets, labels);

  if (isAsking && wholeCopies.length) {
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t('Add the upgrade {0} to {1}?', plain, object.title),
      { modal: true, detail: vscode.l10n.t('Writing it into the mod {0}.', wholeCopies.join('; ')) },
      vscode.l10n.t('Add'),
    );

    if (!answer) {
      return { kind: 'cancelled' };
    }
  }

  const written = await writeModEdits(services, mod, planned.edits, vscode.l10n.t('Add the upgrade {0}', plain), isAsking);

  if (written !== 'applied') {
    return written;
  }

  const files = new Set(planned.edits.map((each) => vscode.workspace.asRelativePath(vscode.Uri.parse(each.uri))));
  const flash = planned.edits.find((each) => each.uri === from.toString() && each.kind === 'edit');

  return {
    kind: 'applied',
    ...describeAddedUpgrade(plain, planned.slot, [...files], labels !== undefined, moduleType),
    edits: planned.edits,
    flash: { uri: from.toString(), line: flash?.kind === 'edit' ? flash.edit.line : object.place.line },
    node: getDefinitionNodeId('Upgrade', nameUpgrade(base).upgrade),
  };
};
