import * as vscode from 'vscode';
import path from 'path';
import { describeError } from '../../core/errors';
import { findNamedGraphRootBlock } from '../../game/objects/graphRoots';
import { getDefinitionNodeId, getPinnedKey } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import { registerCommand } from '../../platform/commands';
import { OBJECT_EDIT_COMMAND } from '../../services/agentTools/objectToolServices';
import type { ObjectEditAnswer, ObjectEditCall } from '../../services/agentTools/objectToolServices';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import { resolveWriteTarget } from '../../services/archives/writeTargets';
import type { WriteTargetStore } from '../../services/archives/writeTargets';
import type { EntryLocator } from '../../services/entryLocator';
import { describeGraphPlace } from '../../services/ini/describeGraphPlace';
import { readObjectGraph } from '../../services/ini/readObjectGraph';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { createParseCache } from '../../services/ini/workspaceText';
import { addAbilityRecipe } from './addAbilityRecipe';
import { addUpgradeRecipe } from './addUpgradeRecipe';
import { copyDefinitionIntoMod } from '../../services/definitions/copyDefinitionIntoMod';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import { createDefinition, findDefinitionKeyword } from '../../services/definitions/createDefinition';
import { renameNode } from './graphNodeEdits';
import type { DefinitionEditServices } from '../../services/definitions/definitionEdits';
import { readModView } from './modView';
import { ownNodeFile } from './graphNodeEdits';

export interface ObjectEditRequest extends ObjectEditCall {
  quiet?: boolean;
}

const NO_GRAPH: BuiltObjectGraph = {
  graph: { name: '', keyword: '', nodes: [], wires: [], cut: { nodes: false, depth: false }, moduleTypes: {}, inputValues: {}, addableFields: {} },
  snapshots: {},
};

const createCallTargetStore = (call: ObjectEditCall): WriteTargetStore => ({
  get: () => call.target,
  set: async () => undefined,
  clear: async () => undefined,
  noteCreated: () => undefined,
  takeCreated: () => undefined,
});

const toAnswer = (outcome: CopyOutcome): ObjectEditAnswer => {
  switch (outcome.kind) {
    case 'applied': {
      const files = new Map<string, 'create' | 'change'>();

      for (const each of outcome.edits) {
        files.set(each.uri, files.get(each.uri) === 'create' || each.kind === 'create' ? 'create' : 'change');
      }
      return { text: outcome.text, files: [...files].map(([uri, change]) => ({ uri: vscode.Uri.parse(uri), change })) };
    }
    case 'refused':
      return { error: outcome.reason };
    case 'stale':
      return { error: vscode.l10n.t('A file changed while the change was planned; nothing was written. Try again.') };
    case 'cancelled':
      return { error: vscode.l10n.t('Nothing was written') };
  }
};

export const registerObjectEditCommand = (
  documents: SageIniDocuments,
  index: SageIniIndex,
  archives: ArchiveModel,
  gameView: GameViewModel,
  locator: EntryLocator,
): vscode.Disposable => {
  const run = async (call: ObjectEditCall): Promise<ObjectEditAnswer> => {
    const target = resolveWriteTarget(archives, call.target);

    if (!target) {
      return { error: vscode.l10n.t('{0} is not a mod folder or archive the graph can write into', path.basename(call.target.fsPath)) };
    }

    const parses = createParseCache(documents);
    const services: DefinitionEditServices = {
      archives,
      gameView,
      index,
      parses,
      documents,
      targets: createCallTargetStore(call),
      isDryRun: call.dryRun,
    };
    const definitionId = call.definition && call.kind ? getDefinitionNodeId(call.kind, call.definition) : undefined;
    let built = NO_GRAPH;
    let from = target.source.baseUri;

    if (call.object) {
      let uri = vscode.Uri.parse(call.object.uri);
      let { line } = call.object;
      const view = await readModView(services, uri);
      const copy = view.modFile && (await parses.getFile(view.modFile));
      const copied = copy && findNamedGraphRootBlock(copy.parsed, call.object.name, line);

      if (view.modFile && copied) {
        uri = view.modFile;
        line = copied.startLine;
      }
      from = copied ? (await readModView(services, uri)).viewUri : view.viewUri;

      const reading = await readObjectGraph(
        { index, parses, locator, describePlace: (place, at) => describeGraphPlace(archives, place, at, uri) },
        {
          schema: await documents.getSchema(),
          uri,
          name: call.object.name,
          line,
          from,
          pinned: call.definition && call.kind ? [getPinnedKey(call.kind, call.definition)] : undefined,
        },
      );

      if (!reading) {
        return { error: vscode.l10n.t('{0} is no longer at {1}', call.object.name, vscode.workspace.asRelativePath(uri)) };
      }
      built = reading.built;
    }

    const drawn = call.object ? built : undefined;
    const node = definitionId ?? built.graph.nodes[0]?.id;
    const isDrawn = (id: string | undefined) => built.graph.nodes.some((each) => each.id === id);
    const notOnGraph = () =>
      toAnswer({ kind: 'refused', reason: vscode.l10n.t('{0} {1} is not on the graph of {2}', call.kind ?? '', call.definition ?? '', call.object?.name ?? '') });

    switch (call.action) {
      case 'addUpgrade':
        return toAnswer(await addUpgradeRecipe(services, built, from, { ...call.upgrade, name: call.upgrade?.name ?? call.name ?? '' }));
      case 'addAbility':
        return toAnswer(await addAbilityRecipe(services, built, from, { name: call.ability?.name ?? call.name ?? '', effect: call.ability?.effect }));
      case 'copyDefinition':
        if (call.rewire && !isDrawn(definitionId)) {
          return notOnGraph();
        }
        return toAnswer(
          await copyDefinitionIntoMod(
            services,
            drawn,
            from,
            call.rewire ? { node: definitionId, name: call.name } : { source: { namespace: call.kind ?? '', name: call.definition ?? '' }, name: call.name },
          ),
        );
      case 'ownFile':
        return isDrawn(node) ? toAnswer(await ownNodeFile(services, built, from, { node: node!, isAsking: false })) : notOnGraph();
      case 'renameDefinition':
        return isDrawn(node)
          ? toAnswer(await renameNode(services, built, from, { node: node!, name: call.name ?? '', leaveBroken: call.leaveBroken, isAsking: false }))
          : notOnGraph();
      case 'createDefinition': {
        const keyword = findDefinitionKeyword(await documents.getSchema(), call.kind ?? '');

        return keyword
          ? toAnswer(await createDefinition(services, drawn, from, { keyword, name: call.name ?? '' }))
          : { error: vscode.l10n.t('{0} is not a definition the game reads at the top of a file', call.kind ?? '') };
      }
    }
  };

  return registerCommand(OBJECT_EDIT_COMMAND, async (request?: ObjectEditRequest) => {
    if (!request) {
      return undefined;
    }
    try {
      return await run(request);
    } catch (error) {
      if (request.quiet) {
        return { error: describeError(error) };
      }
      void vscode.window.showErrorMessage(describeError(error));
      return undefined;
    }
  });
};
