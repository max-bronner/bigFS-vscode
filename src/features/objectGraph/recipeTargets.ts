import * as vscode from 'vscode';
import { planObjectBlockEdit } from '../../game/objects/objectBlockEdits';
import { readCommandSetButtons } from '../../game/objects/objectFacts';
import type { BuiltObjectGraph, GraphNode } from '../../game/objects/objectGraph';
import { deriveAbilityName, findMainFile, readObjectValue } from '../../game/objects/planAbilityRecipe';
import type { CommandSetSlot } from '../../game/objects/planAbilityRecipe';
import { describePlacement, suggestCopyName } from '../../game/objects/planDefinitionCopy';
import type { CopyTarget, PlacementHolder } from '../../game/objects/planDefinitionCopy';
import type { WriteTarget } from '../../services/archives/writeTargets';
import { getGamePath } from '../../services/archives/findFileVersions';
import { describeTakenNames, readPlacementHolder, suggestFreeLabel } from '../../services/definitions/copyDefinitionIntoMod';
import { readCopyTarget } from '../../services/archives/modGame';
import type { ModGame } from '../../services/archives/modGame';
import { readLabelsTarget } from '../../services/definitions/readLabelsTarget';
import { writeModEdits } from '../../services/archives/writeModEdits';
import type { FileEdit } from '../../core/fileEdits';
import type { CopyOutcome, CopyServices } from '../../services/definitions/copyDefinitionIntoMod';
import type { ParsedFile } from '../../services/ini/workspaceText';
import { createDefinitionFinder } from '../../services/ini/definitionLookups';

export const refuse = (reason: string): CopyOutcome => ({ kind: 'refused', reason });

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


type PlacedNode = GraphNode & { place: NonNullable<GraphNode['place']> };

export const findRecipeObject = (built: BuiltObjectGraph, noCommandSet: (title: string) => string): { object: PlacedNode; commandSet: PlacedNode } | CopyOutcome => {
  const { graph } = built;
  const object = graph.nodes[0];

  if (!object?.place || object.place.isReadOnly) {
    return refuse(
      object?.title
        ? vscode.l10n.t('{0} is read-only: edit it in your mod first', object.title)
        : vscode.l10n.t('The object is read-only: edit it in your mod first'),
    );
  }
  const commandSetRow = object.rows.find((row) => row.keyword.toLowerCase() === 'commandset');
  const commandSet = graph.nodes.find((node) => node.id === commandSetRow?.ports[0]?.target);

  return commandSetRow && commandSet?.place ? { object: object as PlacedNode, commandSet: commandSet as PlacedNode } : refuse(noCommandSet(object.title));
};

export interface RecipeNamePrompt {
  title: string;
  prompt: string;
  placeHolder: string;
  suggested: string;
  names(base: string): { definitions: [namespace: string, name: string][]; textLabel: string; shown: [string, string] };
}

export const askRecipeName = async (
  services: CopyServices,
  from: vscode.Uri,
  objectTitle: string,
  prefix: string,
  prompt: RecipeNamePrompt,
  given: string | undefined,
): Promise<string | CopyOutcome> => {
  const check = (plain: string) => {
    const base = deriveAbilityName(prefix, objectTitle, plain);

    if (!base) {
      return vscode.l10n.t('Give it a name with a letter or a digit');
    }
    const { definitions, textLabel } = prompt.names(base);

    return (
      describeTakenNames(services, definitions) ??
      (services.index.findString(textLabel, from) !== undefined ? vscode.l10n.t('{0} already exists in a string table', textLabel) : undefined)
    );
  };
  const typed =
    given ??
    (await vscode.window.showInputBox({
      title: prompt.title,
      prompt: prompt.prompt,
      placeHolder: prompt.placeHolder,
      value: suggestFreeLabel(prompt.suggested, (label) => check(label) !== undefined),
      validateInput: (value) => {
        const problem = check(value);
        const [first, second] = prompt.names(deriveAbilityName(prefix, objectTitle, value)).shown;

        return problem ?? { message: vscode.l10n.t('Writes {0} and {1}', first, second), severity: vscode.InputBoxValidationSeverity.Info };
      },
    }));

  if (!typed?.trim()) {
    return { kind: 'cancelled' };
  }
  const problem = check(typed);

  return problem ? refuse(problem) : typed.trim();
};

export interface RecipeObject {
  labels: Exclude<Awaited<ReturnType<typeof readLabelsTarget>>, string>;
  objectFile: NonNullable<Awaited<ReturnType<typeof readDocument>>>;
  module?: Extract<ReturnType<typeof planObjectBlockEdit>, { kind: 'edit' }>['edit'];
  slot: CommandSetSlot;
  buttons: Awaited<ReturnType<typeof readCommandSetButtons>>;
  unit: string;
}

export const readRecipeObject = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  target: { mod: WriteTarget; game: ModGame; prefix: string; read: (placement: string, sourceUri?: vscode.Uri) => Promise<CopyTarget | string> },
  commandSet: GraphNode,
  moduleType: string | undefined,
): Promise<RecipeObject | CopyOutcome> => {
  const { index, parses } = services;
  const { graph, snapshots } = built;
  const object = graph.nodes[0];
  const displayName = readObjectValue(graph, 'DisplayName')?.split(/\s+/)[0];
  const labels = await readLabelsTarget(services, target.mod, target.game, from, displayName);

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
  const slot = await readRecipeCommandSet(services, built, from, objectFile, target.prefix, target.read);

  if (slot.kind !== 'edit' && slot.kind !== 'copy') {
    return slot;
  }
  const findText = (label: string) => index.findString(label, from)?.text;
  const buttons = await readCommandSetButtons(commandSet, createDefinitionFinder(index, parses, from), findText);

  return { labels, objectFile, module: module?.edit, slot, buttons, unit: (displayName && findText(displayName)) || object.title };
};

export const writeRecipe = async (
  services: CopyServices,
  mod: WriteTarget,
  game: ModGame,
  read: { targets: readonly { placement: string }[]; labels: RecipeObject['labels'] },
  edits: readonly FileEdit[],
  wording: { question: string; undoLabel: string },
  isAsking: boolean,
): Promise<'applied' | CopyOutcome> => {
  const wholeCopies = await listWholeCopies(game, read.targets, read.labels);

  if (isAsking && wholeCopies.length) {
    const answer = await vscode.window.showWarningMessage(
      wording.question,
      { modal: true, detail: vscode.l10n.t('Writing it into the mod {0}.', wholeCopies.join('; ')) },
      vscode.l10n.t('Add'),
    );

    if (!answer) {
      return { kind: 'cancelled' };
    }
  }
  return writeModEdits(services, mod, edits, wording.undoLabel, isAsking);
};
