import * as vscode from 'vscode';
import { planObjectBlockEdit } from '../../game/objects/objectBlockEdits';
import { readCommandSetButtons } from '../../game/objects/objectFacts';
import { getDefinitionNodeId, listAddableFields } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import {
  deriveAbilityName,
  describeAddedAbility,
  describeEffect,
  describeNewAbility,
  findMainFile,
  isObjectStructure,
  nameAbility,
  pickButtonImage,
  planAbilityRecipe,
  readObjectValue,
} from '../../game/objects/planAbilityRecipe';
import type { AbilityRecipeEffect, CommandSetSlot } from '../../game/objects/planAbilityRecipe';
import { describePlacement, suggestCopyName } from '../../game/objects/planDefinitionCopy';
import type { CopyTarget, PlacementHolder } from '../../game/objects/planDefinitionCopy';
import { getTargetPrefix } from './writeTarget';
import { getTargetUri } from '../../services/archives/writeTargets';
import type { WriteTarget } from '../../services/archives/writeTargets';
import { getGamePath } from '../../services/archives/findFileVersions';
import { checkTargetName, describeTakenNames, pickWriteTarget, readPlacementHolder, suggestFreeLabel } from './copyDefinitionIntoMod';
import { openModGame, readCopyTarget } from '../../services/archives/modGame';
import { writeModEdits } from '../../services/archives/writeModEdits';
import type { CopyOutcome, CopyServices } from './copyDefinitionIntoMod';
import { readEntryText } from '../../services/ini/archiveText';
import type { ParsedFile } from '../../services/ini/workspaceText';
import { createDefinitionFinder } from '../../services/ini/definitionLookups';

const NEW_POWER_ENUM = 'SPECIAL_WOUND_ARROW';

const refuse = (reason: string): CopyOutcome => ({ kind: 'refused', reason });

export type ModGame = Awaited<ReturnType<typeof openModGame>>;

export const readDocument = async (parses: CopyServices['parses'], uri: vscode.Uri) => {
  const document = await vscode.workspace.openTextDocument(uri);
  const version = document.version;
  const lines = document.getText().split(/\r?\n/);
  const isCurrent = (file: ParsedFile | undefined): file is ParsedFile =>
    file?.lines.length === lines.length && file.lines.every((line, at) => line === lines[at]);
  let file = await parses.getFile(uri);

  if (!isCurrent(file)) {
    parses.delete(uri);
    file = await parses.getFile(uri);
  }
  return isCurrent(file) && document.version === version ? { ...file, version } : undefined;
};

export const readLabelsTarget = async (
  { archives, index }: CopyServices,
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

export const findDefinitionFile = ({ archives, index }: CopyServices, namespace: string): string | undefined =>
  findMainFile(index.getNames(namespace).flatMap((each) => index.findDefinitions(namespace, each).map((definition) => getGamePath(archives, definition.uri))));

export const createTargetReader = (mod: WriteTarget, game: ModGame) => {
  const targets: { placement: string; target: CopyTarget }[] = [];
  const read = async (placement: string, sourceUri?: vscode.Uri) => {
    const known = targets.find((each) => each.placement === placement);

    if (known) {
      return known.target;
    }

    const target = await readCopyTarget(mod, game, placement, sourceUri);

    if (typeof target !== 'string') {
      targets.push({ placement, target });
    }
    return target;
  };

  return { read, targets };
};

export const readRecipeCommandSet = async (
  { archives, index, parses }: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  objectFile: { lines: readonly string[]; version: number },
  prefix: string,
  readTarget: (placement: string, sourceUri?: vscode.Uri) => Promise<CopyTarget | string>,
): Promise<CommandSetSlot | CopyOutcome> => {
  const { graph, snapshots } = built;
  const commandSetRow = graph.nodes[0]?.rows.find((row) => row.keyword.toLowerCase() === 'commandset');
  const commandSet = graph.nodes.find((node) => node.id === commandSetRow?.ports[0]?.target);

  if (!commandSetRow || !commandSet?.place) {
    return refuse(vscode.l10n.t('{0} names no command set the graph could load', graph.name));
  }

  const setUri = vscode.Uri.parse(commandSet.place.uri);

  if (!commandSet.place.isReadOnly) {
    const file = await readDocument(parses, setUri);
    const block = file?.parsed.blocks.find((each) => each.startLine === commandSet.place!.line);

    if (!file || !block) {
      return { kind: 'stale' };
    }
    return { kind: 'edit', uri: setUri.toString(), version: file.version, lines: file.lines, startLine: block.startLine, endLine: block.endLine };
  }

  const placement = getGamePath(archives, setUri);
  const seen = snapshots[commandSet.id];

  if (!placement || !seen) {
    return refuse(vscode.l10n.t('{0} is not at a path the game loads', commandSet.place.path));
  }

  const target = await readTarget(placement, setUri);

  if (typeof target === 'string') {
    return refuse(target);
  }
  return {
    kind: 'copy',
    name: suggestCopyName(commandSet.title, prefix, (each) => index.findDefinitions('CommandSet', each).length > 0),
    definition: { lines: seen.lines, startLine: 0, endLine: seen.lines.length - 1 },
    target,
    rewired: [{ uri: from.toString(), version: objectFile.version, lines: objectFile.lines, ports: commandSetRow.ports.slice(0, 1) }],
  };
};

export const listWholeCopies = async (
  game: ModGame,
  targets: readonly { placement: string }[],
  labels: { placement: string; holder: PlacementHolder } | undefined,
): Promise<string[]> => {
  const copies: string[] = [];

  for (const { placement } of targets) {
    const holder = await readPlacementHolder(game.root, placement, game.isModFile);

    if (holder.kind === 'game') {
      copies.push(describePlacement(placement, holder));
    }
  }
  if (labels?.holder.kind === 'game') {
    copies.push(describePlacement(labels.placement, labels.holder));
  }
  return copies;
};

export const addAbilityRecipe = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  asked: { name?: string; effect?: AbilityRecipeEffect['kind'] } = {},
): Promise<CopyOutcome> => {
  const { index, parses } = services;
  const { graph, snapshots } = built;
  const object = graph.nodes[0];
  const { name } = asked;
  const isAsking = name === undefined;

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
    return refuse(vscode.l10n.t("{0} names no command set the graph could load, which the ability's button goes into", object.title));
  }

  const picked = await pickWriteTarget(services, from, isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const { mod } = picked;
  const prefix = getTargetPrefix(mod);
  const describeTaken = (base: string) => {
    const { power, button, textLabel, modifier } = nameAbility(base);

    return (
      describeTakenNames(services, [
        ['SpecialPower', power],
        ['CommandButton', button],
        ['ModifierList', modifier],
      ]) ?? (index.findString(textLabel, from) !== undefined ? vscode.l10n.t('{0} already exists in a string table', textLabel) : undefined)
    );
  };
  const check = (plain: string) => {
    const base = deriveAbilityName(prefix, object.title, plain);

    return !base ? vscode.l10n.t('Give it a name with a letter or a digit') : describeTaken(base);
  };
  const typed =
    name ??
    (await vscode.window.showInputBox({
      title: vscode.l10n.t('Add an ability to {0}', object.title),
      prompt: vscode.l10n.t('What the ability is called, as players read it on its button'),
      placeHolder: vscode.l10n.t('War Cry'),
      value: suggestFreeLabel(vscode.l10n.t('New Ability'), (label) => check(label) !== undefined),
      validateInput: (value) => {
        const problem = check(value);
        const { power, button } = nameAbility(deriveAbilityName(prefix, object.title, value));

        return problem ?? { message: vscode.l10n.t('Writes {0} and {1}', power, button), severity: vscode.InputBoxValidationSeverity.Info };
      },
    }));

  if (!typed?.trim()) {
    return { kind: 'cancelled' };
  }
  if (check(typed)) {
    return refuse(check(typed)!);
  }

  const plain = typed.trim();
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

  const displayName = readObjectValue(graph, 'DisplayName')?.split(/\s+/)[0];
  const labels = await readLabelsTarget(services, mod, game, from, displayName);

  if (typeof labels === 'string') {
    return refuse(labels);
  }

  const objectFile = await readDocument(parses, from);

  if (!objectFile) {
    return { kind: 'stale' };
  }

  const module = planObjectBlockEdit(objectFile.lines, objectFile.parsed, snapshots[object.id], {
    kind: 'addModule',
    slot: 'Behavior',
    moduleType: 'SpecialPowerModule',
  });

  if (module.kind !== 'edit') {
    return module.kind === 'stale' ? { kind: 'stale' } : refuse(module.reason);
  }

  const slot = await readRecipeCommandSet(services, built, from, objectFile, prefix, readTarget);

  if (slot.kind !== 'edit' && slot.kind !== 'copy') {
    return slot;
  }

  const findText = (label: string) => index.findString(label, from)?.text;
  const buttons = await readCommandSetButtons(commandSet, createDefinitionFinder(index, parses, from), findText);
  const unit = (displayName && findText(displayName)) || object.title;
  const planned = planAbilityRecipe({
    name: base,
    module: { uri: from.toString(), version: objectFile.version, edit: module.edit },
    powerTarget,
    buttonTarget,
    commandSet: slot,
    slots: listAddableFields(graph, commandSet).filter((field) => /^\d+$/.test(field)),
    isStructure: isObjectStructure(graph),
    powerEnum: NEW_POWER_ENUM,
    buttonImage: pickButtonImage(buttons, readObjectValue(graph, 'ButtonImage')),
    labels: labels && { target: labels.target, text: plain, description: describeNewAbility(plain, unit) },
    effect: modifierTarget && { kind: 'boost', target: modifierTarget },
  });

  if (typeof planned === 'string') {
    return refuse(planned);
  }

  const wholeCopies = await listWholeCopies(game, targets, labels);

  if (isAsking && wholeCopies.length) {
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t('Add the ability {0} to {1}?', plain, object.title),
      { modal: true, detail: vscode.l10n.t('Writing it into the mod {0}.', wholeCopies.join('; ')) },
      vscode.l10n.t('Add'),
    );

    if (!answer) {
      return { kind: 'cancelled' };
    }
  }

  const written = await writeModEdits(services, mod, planned.edits, vscode.l10n.t('Add the ability {0}', plain), isAsking);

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
    flash: { uri: from.toString(), line: module.edit.line },
    node: getDefinitionNodeId('SpecialPower', nameAbility(base).power),
  };
};
