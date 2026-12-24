import * as vscode from 'vscode';
import { getDefinitionNodeId, listAddableFields } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import {
  deriveAbilityName,
  describeAddedAbility,
  describeEffect,
  describeNewAbility,
  isObjectStructure,
  nameAbility,
  pickButtonImage,
  planAbilityRecipe,
  readObjectValue,
} from '../../game/objects/planAbilityRecipe';
import type { AbilityRecipeEffect } from '../../game/objects/planAbilityRecipe';
import { getTargetPrefix } from '../../services/definitions/writeTarget';
import { checkTargetName, pickWriteTarget } from '../../services/definitions/copyDefinitionIntoMod';
import { openModGame } from '../../services/archives/modGame';
import type { CopyOutcome, CopyServices } from '../../services/definitions/copyDefinitionIntoMod';
import { askRecipeName, createTargetReader, findDefinitionFile, findRecipeObject, readRecipeObject, refuse, writeRecipe } from './recipeTargets';

const NEW_POWER_ENUM = 'SPECIAL_WOUND_ARROW';

export const addAbilityRecipe = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  asked: { name?: string; effect?: AbilityRecipeEffect['kind'] } = {},
): Promise<CopyOutcome> => {
  const { name } = asked;
  const isAsking = name === undefined;
  const found = findRecipeObject(built, (title) => vscode.l10n.t("{0} names no command set the graph could load, which the ability's button goes into", title));

  if (!('object' in found)) {
    return found;
  }
  const { object, commandSet } = found;
  const picked = await pickWriteTarget(services, from, isAsking);

  if (!('mod' in picked)) {
    return picked;
  }
  const { mod } = picked;
  const prefix = getTargetPrefix(mod);
  const plain = await askRecipeName(
    services,
    from,
    object.title,
    prefix,
    {
      title: vscode.l10n.t('Add an ability to {0}', object.title),
      prompt: vscode.l10n.t('What the ability is called, as players read it on its button'),
      placeHolder: vscode.l10n.t('War Cry'),
      suggested: vscode.l10n.t('New Ability'),
      names: (base) => {
        const { power, button, textLabel, modifier } = nameAbility(base);

        return {
          definitions: [
            ['SpecialPower', power],
            ['CommandButton', button],
            ['ModifierList', modifier],
          ],
          textLabel,
          shown: [power, button],
        };
      },
    },
    name,
  );

  if (typeof plain !== 'string') {
    return plain;
  }
  const effect = isAsking
    ? (
        await vscode.window.showQuickPick(
          [
            {
              label: vscode.l10n.t('No effect yet'),
              detail: vscode.l10n.t('You give it one in its frame: a weapon it fires, a modifier it applies…'),
              effect: undefined,
            },
            { label: vscode.l10n.t('A boost to nearby allies'), detail: describeEffect('boost'), effect: 'boost' as const },
          ],
          { title: vscode.l10n.t('What {0} does', plain) },
        )
      )?.effect ?? null
    : asked.effect;

  if (effect === null) {
    return { kind: 'cancelled' };
  }
  const base = deriveAbilityName(prefix, object.title, plain);
  const game = await openModGame(services, mod);
  const findPlacement = (namespace: string) => findDefinitionFile(services, namespace);
  const { read: readTarget, targets } = createTargetReader(mod, game);
  const powerPlacement = findPlacement('SpecialPower');
  const buttonPlacement = findPlacement('CommandButton');

  if (!powerPlacement || !buttonPlacement) {
    return refuse(vscode.l10n.t('The game has no special power or command button file to add the ability to'));
  }

  const modifierPlacement = effect === 'boost' ? findPlacement('ModifierList') : undefined;

  if (effect === 'boost' && !modifierPlacement) {
    return refuse(vscode.l10n.t('The game has no attribute modifier file to add the boost to'));
  }

  const powerTarget = await readTarget(powerPlacement);
  const modifierTarget = modifierPlacement && (await readTarget(modifierPlacement));

  if (typeof modifierTarget === 'string') {
    return refuse(modifierTarget);
  }
  const buttonTarget = await readTarget(buttonPlacement);

  if (typeof powerTarget === 'string' || typeof buttonTarget === 'string') {
    return refuse([powerTarget, buttonTarget].find((each) => typeof each === 'string') as string);
  }

  const names = nameAbility(base);
  const held = [
    checkTargetName(powerTarget, powerPlacement, 'SpecialPower', names.power),
    checkTargetName(buttonTarget, buttonPlacement, 'CommandButton', names.button),
    modifierTarget && modifierPlacement ? checkTargetName(modifierTarget, modifierPlacement, 'ModifierList', names.modifier) : undefined,
  ].find(Boolean);

  if (held) {
    return refuse(held);
  }

  const read = await readRecipeObject(services, built, from, { mod, game, prefix, read: readTarget }, commandSet, 'SpecialPowerModule');

  if (!('slot' in read)) {
    return read;
  }
  const { labels, objectFile, module, slot, buttons, unit } = read;

  if (!module) {
    return { kind: 'stale' };
  }
  const planned = planAbilityRecipe({
    name: base,
    module: { uri: from.toString(), version: objectFile.version, edit: module },
    powerTarget,
    buttonTarget,
    commandSet: slot,
    slots: listAddableFields(built.graph, commandSet).filter((field) => /^\d+$/.test(field)),
    isStructure: isObjectStructure(built.graph),
    powerEnum: NEW_POWER_ENUM,
    buttonImage: pickButtonImage(buttons, readObjectValue(built.graph, 'ButtonImage')),
    labels: labels && { target: labels.target, text: plain, description: describeNewAbility(plain, unit) },
    effect: modifierTarget && { kind: 'boost', target: modifierTarget },
  });

  if (typeof planned === 'string') {
    return refuse(planned);
  }

  const written = await writeRecipe(
    services,
    mod,
    game,
    { targets, labels },
    planned.edits,
    { question: vscode.l10n.t('Add the ability {0} to {1}?', plain, object.title), undoLabel: vscode.l10n.t('Add the ability {0}', plain) },
    isAsking,
  );

  if (written !== 'applied') {
    return written;
  }

  const files = new Set(planned.edits.map((each) => vscode.workspace.asRelativePath(vscode.Uri.parse(each.uri))));

  return {
    kind: 'applied',
    ...describeAddedAbility(
      plain,
      object.title,
      planned.slot,
      [...files],
      labels !== undefined,
      effect && { kind: effect, modifier: nameAbility(base).modifier },
    ),
    edits: planned.edits,
    flash: { uri: from.toString(), line: module.line },
    node: getDefinitionNodeId('SpecialPower', nameAbility(base).power),
  };
};
