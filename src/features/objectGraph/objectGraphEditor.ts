import * as vscode from 'vscode';
import path from 'path';
import { createHash } from 'crypto';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { createSingletonPanel } from '../../platform/webview/singletonPanel';
import { registerCommand } from '../../platform/commands';
import { describeError } from '../../core/errors';
import { createDebouncer } from '../../core/debounce';
import { createSerialQueue } from '../../core/createSerialQueue';
import { runNewest } from '../../core/runNewest';
import { describeSchemaFields } from '../../game/objects/objectBlocks';
import { findNamedGraphRootBlock, isGraphRoot } from '../../game/objects/graphRoots';
import { createWriteHistory } from '../../core/createWriteHistory';
import type { UndoCheck } from '../../core/createWriteHistory';
import type { FileEdit } from '../../core/fileEdits';
import type { PlannedObjectEdit } from '../../game/objects/objectBlockEdits';
import type { BuiltObjectGraph, GraphPlace, ObjectGraph } from '../../game/objects/objectGraph';
import { diffGraph } from '../../game/objects/graphDelta';
import {
  describeGraphChange,
  markWeaponUses,
  planObjectGraphAction,
  readObjectGraphAction,
} from '../../game/objects/objectGraphEdits';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { EntryLocator } from '../../services/entryLocator';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { GameLanguage } from '../../services/ini/gameLanguage';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { createParseCache, findOpenDocument } from '../../services/ini/workspaceText';
import { applyLineEdit } from '../../platform/applyLineEdit';
import type { FromObjectGraphPage, GraphLayoutState, GraphOwnership, ObjectGraphMessage } from '../../webview/objectGraph/protocol';
import { getGamePath } from '../../services/archives/findFileVersions';
import { listInheritedModuleTags } from '../../services/ini/effectiveObject';
import { createObjectGraphLayoutStore, readGraphLayoutState } from './objectGraphLayoutStore';
import { OBJECT_GRAPH_STYLE } from './objectGraphStyle';
import { copyDefinitionIntoMod, countDefinitionUses } from '../../services/definitions/copyDefinitionIntoMod';
import type { CopyOutcome, CopyRequest } from '../../services/definitions/copyDefinitionIntoMod';
import { planMacroEdit } from '../../game/objects/overviewEdits';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import { addAbilityRecipe } from './addAbilityRecipe';
import { addUpgradeRecipe, readUpgradeAnswers } from './addUpgradeRecipe';
import { listCreatableKinds } from '../../game/objects/definitionKinds';
import { describeGraphPlace } from '../../services/ini/describeGraphPlace';
import { readObjectGraph } from '../../services/ini/readObjectGraph';
import type { ObjectGraphLookups } from '../../services/ini/readObjectGraph';
import { readModView } from './modView';
import { ownNodeFile } from './graphNodeEdits';
import { dropUnusedArchive } from '../../services/archives/askWriteTarget';
import { askWriteTarget } from '../../services/definitions/writeTarget';
import { createWriteTargetStore, resolveWriteTarget } from '../../services/archives/writeTargets';
import type { ModTarget } from '../../services/archives/modTargets';
import { createDefinition, findDefinitionKeyword } from '../../services/definitions/createDefinition';
import type { CreateRequest } from '../../services/definitions/createDefinition';
import {
  deleteNode,
  getNodeDefinition,
  duplicateNode,
  moveModule,
  pasteIntoGraph,
  readNodeText,
  renameNode,
  writeChildModule,
} from './graphNodeEdits';
import { listReferencePlaces } from '../../services/definitions/definitionEdits';
import type { DefinitionEditServices } from '../../services/definitions/definitionEdits';

const REFRESH_DELAY = 300;
const KEPT_DRAWINGS = 4;
const PANEL_SHARE = 0.7;
const MAX_NAMESPACES = 8;
const MAX_MACRO_VALUE = 200;
const MAX_SHOWN_MACRO_VALUE = 4096;
const PREVIEW_LINES = 40;
const MAX_NAME = 200;
const MAX_PASTED_TEXT = 1_000_000;

interface ObjectTarget {
  uri: vscode.Uri;
  name: string;
  line: number;
  openedUri: vscode.Uri;
}

interface ShownGraph extends BuiltObjectGraph {
  revision: number;
  layoutKey: string;
}

type Drawing =
  | { graph?: undefined; message: ObjectGraphMessage }
  | (BuiltObjectGraph & {
      line: number;
      layoutKey: string;
      layout: GraphLayoutState;
      versions: Map<string, number>;
      indexRevision: number;
      facts: OverviewFacts;
      ownership: GraphOwnership;
      viewUri: vscode.Uri;
      fingerprint: string;
      isQuiet: boolean;
      message?: ObjectGraphMessage;
    });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isText = (value: unknown, isOptional = false) => typeof value === 'string' || (isOptional && value === undefined);

const hashText = (text: string) => createHash('sha1').update(text).digest('base64');

const listWrittenFiles = (edits: readonly FileEdit[]) =>
  [...new Set(edits.map((each) => each.uri))].map((uri) => {
    const isCreated = edits.some((each) => each.uri === uri && each.kind === 'create');

    return { uri, isCreated, version: isCreated ? undefined : findOpenDocument(vscode.Uri.parse(uri))?.version };
  });

const describeUndoRefusal = (command: 'undo' | 'redo', check: Extract<UndoCheck, { kind: 'none' | 'changed' }>): string => {
  if (check.kind === 'none') {
    return command === 'undo' ? vscode.l10n.t('Nothing the graph wrote is left to undo') : vscode.l10n.t('Nothing the graph undid is left to redo');
  }

  const path = vscode.workspace.asRelativePath(vscode.Uri.parse(check.uri));

  return command === 'undo'
    ? vscode.l10n.t('{0} changed since the graph wrote it: undo there in the text editor instead', path)
    : vscode.l10n.t('{0} changed since the graph wrote it: redo there in the text editor instead', path);
};

const createObjectGraphEditor = (
  context: vscode.ExtensionContext,
  documents: SageIniDocuments,
  index: SageIniIndex,
  archives: ArchiveModel,
  gameView: GameViewModel,
  locator: EntryLocator,
  gameLanguage: GameLanguage,
) => {
  const scripts = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  const layouts = createObjectGraphLayoutStore(context.workspaceState);
  let target: ObjectTarget | undefined;
  let shown: ShownGraph | undefined;
  let viewUri: vscode.Uri | undefined;
  let kept: ShownGraph[] = [];
  let revision = 0;
  let shownPanel: vscode.WebviewPanel | undefined;
  const history = createWriteHistory();
  let isNewPanel = false;
  let watched = new Set<string>();
  let shownLayoutKeys = new Set<string>();
  let drawnVersions = new Map<string, number>();
  let isRefreshForced = false;
  let drawnIndexRevision: number | undefined;
  let isQuietRefresh = false;
  let posted: { message: ObjectGraphMessage; fingerprint: string } | undefined;
  let pageDrawing: { revision: number; layoutKey: string; graph: ObjectGraph; facts: OverviewFacts } | undefined;
  let factsRead: { key: string; facts: OverviewFacts } | undefined;
  const parses = createParseCache(documents);
  const targets = createWriteTargetStore(context.workspaceState);
  const services: DefinitionEditServices = { archives, gameView, index, parses, documents, targets };
  let copied: { text: string; uri: vscode.Uri } | undefined;

  const hasDrawingChanged = () =>
    [...watched].some((key) => {
      const open = findOpenDocument(vscode.Uri.parse(key));

      return open !== undefined && drawnVersions.get(key) !== open.version;
    });

  const queue = createSerialQueue();
  const refreshSoon = createDebouncer(() => {
    if (!isRefreshForced && !hasDrawingChanged()) {
      return;
    }
    isRefreshForced = false;
    queue(refreshQuietly).catch((error: unknown) => {
      void vscode.window.showErrorMessage(describeError(error));
    });
  }, REFRESH_DELAY);
  const indexRefresh = createDebouncer(() => {
    queue(async () => {
      if (shown && index.revision !== drawnIndexRevision) {
        await refreshQuietly();
      }
    }).catch((error: unknown) => {
      void vscode.window.showErrorMessage(describeError(error));
    });
  }, REFRESH_DELAY);
  const forceRefreshSoon = () => {
    isRefreshForced = true;
    refreshSoon.schedule();
  };
  const dropParse = (uri: vscode.Uri) => {
    parses.delete(uri);
    if (watched.has(uri.toString())) {
      forceRefreshSoon();
    }
  };
  const dropAllParses = () => {
    parses.clear();
    forceRefreshSoon();
  };
  const panel = createSingletonPanel<unknown, ObjectGraphMessage>({
    viewType: 'bigfs.objectGraph',
    title: vscode.l10n.t('Object graph'),
    column: vscode.ViewColumn.Beside,
    options: {
      enableScripts: true,
      localResourceRoots: [scripts],
      retainContextWhenHidden: true,
    },
    render: (created) => {
      const { webview } = created;

      shownPanel = created;
      isNewPanel = true;
      pageDrawing = undefined;
      webview.html = renderWebviewPage({
        allow: { script: webview.cspSource },
        scriptFiles: [
          webview.asWebviewUri(vscode.Uri.joinPath(scripts, 'objectGraph.js')).toString(),
        ],
        style: OBJECT_GRAPH_STYLE,
        body: '<div id="root"></div>',
      });

      const watcher = vscode.workspace.createFileSystemWatcher('**/*.{ini,inc,INI,INC}');

      return [
        vscode.workspace.onDidChangeTextDocument((event) => {
          parses.delete(event.document.uri);
          if (watched.has(event.document.uri.toString())) {
            refreshSoon.schedule();
          }
        }),
        vscode.workspace.onDidCloseTextDocument((document) => dropParse(document.uri)),
        index.onDidChange(indexRefresh.schedule),
        watcher,
        watcher.onDidChange(dropParse),
        watcher.onDidDelete(dropParse),
        documents.onDidChangeSchema(dropAllParses),
        archives.onDidChangeArchive(dropAllParses),
        archives.onDidScan(dropAllParses),
        gameLanguage.onDidChange(forceRefreshSoon),
        { dispose: refreshSoon.cancel },
        { dispose: indexRefresh.cancel },
      ];
    },
    onMessage: (message) =>
      receiveInOrder(message).catch(async (error: unknown) => {
        const text = describeError(error);

        void vscode.window.showErrorMessage(text);
        await panel.post({ kind: 'notice', text });
      }),
    onDispose: () => {
      shownPanel = undefined;
      target = undefined;
      shown = undefined;
      kept = [];
      posted = undefined;
      pageDrawing = undefined;
      factsRead = undefined;
      watched = new Set();
      shownLayoutKeys = new Set();
      parses.clear();
    },
  });

  const widenPanel = async () => {
    const groups = vscode.window.tabGroups?.all ?? [];

    if (groups.length === 2 && shownPanel?.viewColumn === groups[1].viewColumn) {
      await vscode.commands.executeCommand('vscode.setEditorLayout', {
        orientation: 0,
        groups: [{ size: 1 - PANEL_SHARE }, { size: PANEL_SHARE }],
      });
    }
  };

  const describePlace = (uri: vscode.Uri, line: number): GraphPlace => describeGraphPlace(archives, uri, line, target?.uri);
  const lookups: ObjectGraphLookups = { index, parses, locator, describePlace };

  const drawTarget = async (): Promise<Drawing | undefined> => {
    const isQuiet = isQuietRefresh;

    isQuietRefresh = false;
    if (!target) {
      return undefined;
    }

    const versions = new Map(vscode.workspace.textDocuments.map((each) => [each.uri.toString(), each.version]));

    await index.syncOpenDocuments();

    const indexRevision = index.revision;
    const asked = target;

    if (asked.uri.toString() !== asked.openedUri.toString() && !(await vscode.workspace.fs.stat(asked.uri).then(() => true, () => false))) {
      asked.uri = asked.openedUri;
    }

    let view = await readModView(services, asked.uri);

    if (view.modFile) {
      const copy = await vscode.workspace.openTextDocument(view.modFile).then(
        (opened) => opened,
        () => undefined,
      );
      const copied = copy && findNamedGraphRootBlock(await documents.parse(copy), asked.name, asked.line);

      if (copied) {
        asked.uri = view.modFile;
        asked.line = copied.startLine;
        view = await readModView(services, asked.uri);
      }
    }

    const { uri, name } = asked;
    const from = view.viewUri;
    const document = await vscode.workspace.openTextDocument(uri).then(
      (opened) => opened,
      () => undefined,
    );

    if (!document) {
      return { message: { kind: 'missing', name } };
    }

    const parsed = await documents.parse(document);
    const block = findNamedGraphRootBlock(parsed, name, asked.line);

    if (!block) {
      return { message: { kind: 'missing', name } };
    }

    const schema = await documents.getSchema();
    const lines = document.getText().split(/\r?\n/);
    const layoutKey = `${getGamePath(archives, uri) ?? uri.toString()}#${name.toLowerCase()}`;
    const layout = layouts.get(layoutKey);
    const { built, readFacts } = (await readObjectGraph(lookups, {
      schema,
      uri,
      name,
      line: block.startLine,
      file: { parsed, lines },
      from,
      expanded: layout.expanded,
      sections: layout.sections,
      pinned: layout.pinned,
    }))!;

    const language = await gameLanguage.ensure().catch(() => undefined);
    const graphHash = hashText(JSON.stringify(built.graph));
    const factsKey = `${graphHash}:${indexRevision}:${language ?? ''}:${from.toString()}`;
    const facts = factsRead?.key === factsKey ? factsRead.facts : await readFacts();

    factsRead = { key: factsKey, facts };

    const { ownership } = view;
    const fingerprint = hashText(JSON.stringify([layoutKey, graphHash, facts, ownership]));

    return { line: block.startLine, ...built, layoutKey, layout, versions, indexRevision, facts, ownership, viewUri: from, fingerprint, isQuiet };
  };

  const showDrawing = async (drawing: Drawing | undefined) => {
    if (!drawing) {
      return;
    }
    if (!drawing.graph) {
      shown = undefined;
      kept = [];
      pageDrawing = undefined;
      await panel.post(drawing.message);
      return;
    }

    const { graph, snapshots, layoutKey, layout, facts, ownership, fingerprint } = drawing;
    const isRepeat = drawing.isQuiet && posted?.fingerprint === fingerprint && shown?.layoutKey === layoutKey;

    target!.line = drawing.line;
    watched = new Set(graph.nodes.flatMap((node) => (node.place ? [node.place.uri] : [])));
    drawnVersions = drawing.versions;
    drawnIndexRevision = drawing.indexRevision;
    viewUri = drawing.viewUri;
    if (isRepeat) {
      shown = { ...shown!, graph, snapshots };
      kept = [...kept.slice(0, -1), shown];
      drawing.message = posted!.message;
      return;
    }
    revision += 1;
    shown = { revision, layoutKey, graph, snapshots };
    shownLayoutKeys.add(layoutKey);
    kept = [...kept.slice(1 - KEPT_DRAWINGS), shown];
    if (shownPanel) {
      shownPanel.title = vscode.l10n.t('Graph: {0}', graph.name);
    }
    drawing.message = { kind: 'graph', revision, layoutKey, graph, layout, facts, ownership };
    posted = { message: drawing.message, fingerprint };

    const held = pageDrawing;
    const delta = held?.layoutKey === layoutKey ? diffGraph(held.graph, graph) : undefined;
    const areFactsHeld = held !== undefined && (held.facts === facts || JSON.stringify(held.facts) === JSON.stringify(facts));

    pageDrawing = { revision, layoutKey, graph, facts };
    await panel.post(
      delta
        ? { kind: 'graphDelta', revision, base: held!.revision, layoutKey, delta, ownership, ...(areFactsHeld ? {} : { facts }) }
        : drawing.message,
    );
  };

  const refreshNewest = runNewest(drawTarget, showDrawing);

  const refresh = async (): Promise<ObjectGraphMessage | undefined> => (await refreshNewest())?.message;

  const refreshQuietly = () => {
    isQuietRefresh = true;
    return refresh();
  };

  const refuse = async (reason: string) => {
    await panel.post({ kind: 'notice', text: reason });
  };

  const apply = async (
    document: vscode.TextDocument,
    version: number,
    planned: PlannedObjectEdit,
    change: string,
  ) => {
    const result = planned.kind === 'edit' ? await applyLineEdit(document, version, planned.edit) : planned.kind;

    if (result === 'stale') {
      await refuse(vscode.l10n.t('The file changed since the graph was drawn; it has been refreshed'));
    } else if (planned.kind === 'refused') {
      await refuse(planned.reason);
    } else if (result === 'failed') {
      void vscode.window.showErrorMessage(vscode.l10n.t('The edit could not be applied'));
      await refuse(vscode.l10n.t('The edit could not be applied'));
    } else if (result === 'applied' && planned.kind === 'edit') {
      const { line } = planned.edit;

      history.record([{ uri: document.uri.toString(), isCreated: false, version: document.version }]);
      await panel.post({
        kind: 'applied',
        text: change,
        where: vscode.l10n.t('{0}, line {1}', vscode.workspace.asRelativePath(document.uri), line + 1),
        uri: document.uri.toString(),
        line,
      });
    }
    await refresh();
  };

  const plan = async (built: BuiltObjectGraph, action: ObjectGraphAction) => {
    const schema = await documents.getSchema();

    return planObjectGraphAction(built, action, {
      schema,
      open: async (place) => {
        const uri = vscode.Uri.parse(place.uri);

        if (archives.isReadOnlyUri(uri)) {
          return vscode.l10n.t('{0} is read-only', place.path);
        }

        const document = await vscode.workspace.openTextDocument(uri);
        const { version } = document;
        const lines = document.getText().split(/\r?\n/);

        return { uri, document, version, lines, parsed: await documents.parse(document) };
      },
      isDefined: (namespace, name) => index.findDefinitions(namespace, name, viewUri ?? target!.uri).length > 0,
      resolveMacro: (name, file) => index.findMacro(name, file.uri)?.value,
      listInheritedTags: (file, line) => listInheritedModuleTags(documents, index, file.uri, line),
    });
  };

  const write = async (asked: number, action: ObjectGraphAction) => {
    const seen = kept.find((each) => each.revision === asked);

    if (!target || !shown || !seen) {
      await refuse(vscode.l10n.t('The graph changed since it was drawn; it has been refreshed'));
      await refresh();
      return;
    }

    const result = await plan(seen, action);

    if (typeof result === 'string') {
      await refuse(result);
      return;
    }
    await apply(result.file.document, result.file.version, result.planned, describeGraphChange(seen.graph, action));
  };

  const writeMacro = async (asked: number, name: string, value: string, shownValue: string) => {
    if (!target || !kept.some((each) => each.revision === asked)) {
      await refuse(vscode.l10n.t('The graph changed since it was drawn; it has been refreshed'));
      await refresh();
      return;
    }
    await index.syncOpenDocuments();

    const macro = index.findMacro(name, viewUri ?? target.uri);

    if (!macro) {
      await refuse(vscode.l10n.t('{0} is no longer defined', name));
      return;
    }
    if (archives.isReadOnlyUri(macro.uri)) {
      await refuse(
        vscode.l10n.t(
          "{0} is defined in {1}, in the game's files, which bigFS never changes: set the value here only instead",
          name,
          describePlace(macro.uri, macro.line).path,
        ),
      );
      return;
    }

    const document = await vscode.workspace.openTextDocument(macro.uri);
    const { version } = document;
    const lines = document.getText().split(/\r?\n/);
    const definition = (await documents.parse(document)).macros.find(
      (each) => each.line === macro.line && each.name.toLowerCase() === name.toLowerCase(),
    );

    if (definition && definition.value.trim() !== shownValue.trim()) {
      await refuse(vscode.l10n.t('{0} was changed to {1} since the graph was drawn; it has been refreshed', name, definition.value.trim()));
      await refresh();
      return;
    }
    await apply(document, version, definition ? planMacroEdit(lines, definition, value) : { kind: 'stale' }, vscode.l10n.t('Changed {0} to {1}', name, value.trim()));
  };

  const runOnDrawing = async (
    asked: number,
    run: (seen: BuiltObjectGraph, from: vscode.Uri) => Promise<CopyOutcome>,
    nothing: string,
  ) => {
    const seen = kept.find((each) => each.revision === asked);

    if (!target || !seen) {
      await refuse(vscode.l10n.t('The graph changed since it was drawn; it has been refreshed'));
      await refresh();
      return;
    }

    const outcome = await run(seen, viewUri ?? target.uri);

    if (outcome.kind === 'applied') {
      targets.takeCreated();
    } else {
      await dropUnusedArchive(archives, targets);
    }

    switch (outcome.kind) {
      case 'applied':
        history.record(listWrittenFiles(outcome.edits));
        if (outcome.pin && shown) {
          await pin(shown.layoutKey, outcome.pin);
        }
        await panel.post({ kind: 'applied', text: outcome.text, where: outcome.where, ...outcome.flash, node: outcome.node });
        break;
      case 'refused':
        await refuse(outcome.reason);
        break;
      case 'stale': {
        await refuse(vscode.l10n.t('A file changed since the graph was drawn; it has been refreshed'));
        break;
      }
      case 'cancelled':
        await panel.post({ kind: 'notice', text: nothing });
        break;
    }
    await refresh();
  };

  const pin = async (layoutKey: string, key: string) => {
    const layout = layouts.get(layoutKey);

    await layouts.keep(layoutKey, { ...layout, pinned: [...(layout.pinned ?? []), key] });
  };

  const copy = (asked: number, request: CopyRequest) =>
    runOnDrawing(asked, (seen, from) => copyDefinitionIntoMod(services, seen, from, request), vscode.l10n.t('Nothing was copied'));

  const own = (asked: number, node: string, isAsking: boolean, isWhole = false) =>
    runOnDrawing(asked, (seen, from) => ownNodeFile(services, seen, from, { node, isAsking, isWhole }), vscode.l10n.t('Nothing was copied'));

  const changeWriteTarget = async (named: ModTarget | undefined) => {
    if (named) {
      if (!resolveWriteTarget(archives, named)) {
        await refuse(vscode.l10n.t('{0} is not a mod folder or archive the graph can write into', path.basename(named.fsPath)));
        return;
      }
      await targets.set(named);
    } else {
      const chosen = await askWriteTarget(archives, targets, target?.uri);

      targets.takeCreated();

      if (typeof chosen === 'string') {
        await refuse(chosen);
        return;
      }
      if (!chosen) {
        await panel.post({ kind: 'notice', text: vscode.l10n.t('Nothing was changed') });
        return;
      }
    }
    isRefreshForced = true;
    await refresh();
  };

  const create = async (asked: number, request: CreateRequest) => {
    const keyword = findDefinitionKeyword(await documents.getSchema(), request.keyword);

    if (!keyword) {
      await refuse(vscode.l10n.t('{0} is not a definition the game reads at the top of a file', request.keyword));
      return;
    }
    await index.whenReady();
    await runOnDrawing(
      asked,
      (seen, from) => createDefinition(services, seen, from, { ...request, keyword }),
      vscode.l10n.t('Nothing was written'),
    );
  };

  const sendDefinitionText = async (namespace: string, name: string) => {
    const [definition] = namespace.split('|').flatMap((each) => index.findDefinitions(each, name, viewUri ?? target?.uri));
    const file = definition && (await parses.getFile(definition.uri));
    const block = file?.parsed.blocks.find((each) => each.startLine === definition.line);

    await panel.post({
      kind: 'definitionText',
      namespace,
      name,
      lines: block && file ? file.lines.slice(block.startLine, Math.min(block.endLine + 1, block.startLine + PREVIEW_LINES)) : [],
      path: definition ? describePlace(definition.uri, definition.line).path : '',
    });
  };

  const reveal = async (id: string, line?: number, isBeside = false) => {
    const node = shown?.graph.nodes.find((each) => each.id === id);

    if (!node?.place) {
      return;
    }

    const uri = vscode.Uri.parse(node.place.uri);
    const visible = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === uri.toString(),
    );
    const at = new vscode.Position(line ?? node.place.line, 0);
    const editor = await vscode.window.showTextDocument(uri, {
      viewColumn: isBeside ? vscode.ViewColumn.Beside : (visible?.viewColumn ?? vscode.ViewColumn.One),
      selection: new vscode.Range(at, at),
    });

    editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  };

  const follow = (id: string, line?: number) => {
    const node = shown?.graph.nodes.find((each) => each.id === id);

    if (!node?.place || node.kind === 'file') {
      return;
    }

    const at = new vscode.Position(line ?? node.place.line, 0);

    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === node.place.uri && at.line < editor.document.lineCount) {
        editor.selection = new vscode.Selection(at, editor.document.lineAt(at.line).range.end);
        editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      }
    }
  };

  const copyToClipboard = async (node: string, section?: string) => {
    if (!shown) {
      return;
    }

    const read = await readNodeText(services, shown, { node, section });

    if (typeof read === 'string') {
      await refuse(read);
      return;
    }
    await vscode.env.clipboard.writeText(read.text);

    const place = shown.graph.nodes.find((each) => each.id === node)?.place;

    copied = place && { text: read.text, uri: vscode.Uri.parse(place.uri) };
    await panel.post({ kind: 'notice', text: vscode.l10n.t('Copied {0}', read.title) });
  };

  const runOnText = async (command: 'undo' | 'redo') => {
    const readVersion = (uri: string) => findOpenDocument(vscode.Uri.parse(uri))?.version;
    const check = history.check(command, readVersion);

    if (check.kind === 'created') {
      await deleteCreatedFiles(check.files.map((file) => vscode.Uri.parse(file.uri)));
      return;
    }
    if (check.kind !== 'run') {
      await refuse(describeUndoRefusal(command, check));
      return;
    }

    const uri = vscode.Uri.parse(check.uri);
    const visible = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === uri.toString(),
    );

    await vscode.window.showTextDocument(uri, {
      viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One,
      preserveFocus: false,
    });
    await vscode.commands.executeCommand(command);

    const edited = check.files.filter((file) => !file.isCreated);
    const unmoved = history.settle(command, readVersion);

    panel.show({ preserveFocus: false });
    if (unmoved.length === edited.length) {
      await refuse(
        command === 'undo'
          ? vscode.l10n.t('The text editor had nothing to undo in {0}', vscode.workspace.asRelativePath(uri))
          : vscode.l10n.t('The text editor had nothing to redo in {0}', vscode.workspace.asRelativePath(uri)),
      );
    } else if (unmoved.length) {
      const rest = unmoved.map((file) => vscode.workspace.asRelativePath(vscode.Uri.parse(file.uri))).join(', ');

      await refuse(
        command === 'undo'
          ? vscode.l10n.t('Undone in {0} only: undo in the text editor of {1} too', vscode.workspace.asRelativePath(uri), rest)
          : vscode.l10n.t('Redone in {0} only: redo in the text editor of {1} too', vscode.workspace.asRelativePath(uri), rest),
      );
    } else if (check.files.length > 1) {
      await refuse(
        command === 'undo'
          ? vscode.l10n.t('Undid the change in {0} files', check.files.length)
          : vscode.l10n.t('Redid the change in {0} files', check.files.length),
      );
    }
  };

  const deleteCreatedFiles = async (uris: vscode.Uri[]) => {
    const paths = uris.map((uri) => vscode.workspace.asRelativePath(uri)).join(', ');
    const remove = vscode.l10n.t('Delete');
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t('That change created {0}. Delete it to take the change back?', paths),
      { modal: true },
      remove,
    );

    if (answer !== remove) {
      await refuse(vscode.l10n.t('Nothing was undone'));
      return;
    }

    const change = new vscode.WorkspaceEdit();

    for (const uri of uris) {
      change.deleteFile(uri, { ignoreIfNotExists: true, recursive: false });
    }

    const isDeleted = await vscode.workspace.applyEdit(change);

    if (isDeleted) {
      history.settle('undo', () => undefined);
      gameView.invalidate();
    }
    await refuse(isDeleted ? vscode.l10n.t('Deleted {0}', paths) : vscode.l10n.t('{0} could not be deleted', paths));
    await refresh();
  };

  const sendNames = async (namespaces: string[]) => {
    const names = [...new Set(namespaces.flatMap((namespace) => index.getNames(namespace)))].sort((a, b) =>
      a.localeCompare(b),
    );
    const isWeapon = namespaces.some((namespace) => namespace.toLowerCase() === 'weapon');
    const marks = isWeapon
      ? markWeaponUses(names, (name) => index.findReferences('Weapon', name).map((reference) => reference.field))
      : {};

    await panel.post({ kind: 'names', namespaces: namespaces.join('|'), names, marks });
  };

  const readLayoutKey = (value: unknown): string | undefined =>
    value === undefined ? shown?.layoutKey : typeof value === 'string' && shownLayoutKeys.has(value) ? value : undefined;

  const receive = async (value: unknown, isAutomated = false): Promise<void> => {
    const message = isRecord(value) ? value : {};

    switch (message.kind) {
      case 'ready':
        pageDrawing = undefined;
        await refresh();
        return;
      case 'preview':
        if (target && Array.isArray(message.candidates) && message.candidates.every((each) => typeof each === 'string')) {
          await vscode.commands.executeCommand('bigfs.openAsset', message.candidates.slice(0, 8), (viewUri ?? target.uri).toString());
        }
        return;
      case 'reveal':
      case 'follow':
        if (
          typeof message.node === 'string' &&
          (message.line === undefined || (Number.isInteger(message.line) && (message.line as number) >= 0))
        ) {
          if (message.kind === 'follow') {
            follow(message.node, message.line as number | undefined);
          } else {
            await reveal(message.node, message.line as number | undefined, message.beside === true);
          }
        }
        return;
      case 'clipboardCopy':
        if (isText(message.node) && isText(message.section, true)) {
          await copyToClipboard(message.node as string, message.section as string | undefined);
        }
        return;
      case 'paste':
        if (
          typeof message.revision === 'number' &&
          isText(message.target, true) &&
          isText(message.section, true) &&
          isText(message.name, true) &&
          isText(message.text, true) &&
          ((message.text as string | undefined)?.length ?? 0) <= MAX_PASTED_TEXT
        ) {
          const text = (message.text as string | undefined) ?? (await vscode.env.clipboard.readText());
          const request = {
            text,
            target: message.target as string | undefined,
            section: message.section as string | undefined,
            name: message.name as string | undefined,
            sourceUri: copied?.text === text ? copied.uri : undefined,
          };

          await runOnDrawing(message.revision, (seen, from) => pasteIntoGraph(services, seen, from, request), vscode.l10n.t('Nothing was pasted'));
        }
        return;
      case 'duplicate':
        if (typeof message.revision === 'number' && isText(message.node) && isText(message.section, true) && isText(message.name, true)) {
          const request = { node: message.node as string, section: message.section as string | undefined, name: message.name as string | undefined };

          await runOnDrawing(message.revision, (seen, from) => duplicateNode(services, seen, from, request), vscode.l10n.t('Nothing was duplicated'));
        }
        return;
      case 'references': {
        const node = shown?.graph.nodes.find((each) => each.id === message.node);

        if (target && node) {
          const seen = node.kind === 'definition' || node.kind === 'object' ? getNodeDefinition(shown!, node) : undefined;

          await index.syncOpenDocuments();
          await panel.post({ kind: 'references', node: node.id, places: seen ? await listReferencePlaces(services, seen, viewUri ?? target.uri) : [] });
        }
        return;
      }
      case 'delete':
        if (typeof message.revision === 'number' && isText(message.node)) {
          const request = { node: message.node as string };

          await runOnDrawing(message.revision, (seen) => deleteNode(services, seen, request), vscode.l10n.t('Nothing was deleted'));
        }
        return;
      case 'rename':
        if (typeof message.revision === 'number' && isText(message.node) && isText(message.name, true)) {
          const request = { node: message.node as string, name: message.name as string | undefined, leaveBroken: message.leaveBroken === true };
          const isRoot = shown?.graph.nodes[0]?.id === request.node;

          await runOnDrawing(
            message.revision,
            (seen, from) =>
              renameNode(services, seen, from, request, (name) => {
                if (isRoot && target) {
                  target.name = name;
                }
              }),
            vscode.l10n.t('Nothing was renamed'),
          );
        }
        return;
      case 'moveModule':
        if (
          typeof message.revision === 'number' &&
          isText(message.node) &&
          isText(message.to) &&
          (message.mode === 'move' || message.mode === 'copy')
        ) {
          const request = { node: message.node as string, to: message.to as string, mode: message.mode as 'move' | 'copy' };

          await runOnDrawing(message.revision, (seen) => moveModule(services, seen, request), vscode.l10n.t('Nothing was moved'));
        }
        return;
      case 'childModule':
        if (
          typeof message.revision === 'number' &&
          isText(message.node) &&
          isText(message.section) &&
          (message.mode === 'replace' || message.mode === 'remove')
        ) {
          const request = { node: message.node as string, section: message.section as string, mode: message.mode as 'replace' | 'remove' };

          await runOnDrawing(message.revision, (seen) => writeChildModule(services, seen, request), vscode.l10n.t('Nothing was changed'));
        }
        return;
      case 'showEffective':
        if (target) {
          await vscode.commands.executeCommand('bigfs.showEffectiveObject', target.uri, target.line);
        }
        return;
      case 'names': {
        const namespaces = Array.isArray(message.namespaces)
          ? message.namespaces.filter((each): each is string => typeof each === 'string').slice(0, MAX_NAMESPACES)
          : [];

        if (namespaces.length) {
          await sendNames(namespaces);
        }
        return;
      }
      case 'fields':
        if (typeof message.context === 'string') {
          const fields = describeSchemaFields(await documents.getSchema(), message.context);

          await panel.post({ kind: 'fields', context: message.context, fields });
        }
        return;
      case 'expand': {
        const layoutKey = readLayoutKey(message.layoutKey);

        if (layoutKey && Array.isArray(message.expanded)) {
          await layouts.keep(layoutKey, { ...layouts.get(layoutKey), expanded: message.expanded });
          if (layoutKey === shown?.layoutKey) {
            await refresh();
          }
        }
        return;
      }
      case 'layout': {
        const layoutKey = readLayoutKey(message.layoutKey);

        if (layoutKey) {
          await layouts.keep(layoutKey, { ...readGraphLayoutState(message.layout), pinned: layouts.get(layoutKey).pinned });
        }
        return;
      }
      case 'pin': {
        const layoutKey = readLayoutKey(message.layoutKey);

        if (layoutKey && Array.isArray(message.pinned)) {
          await layouts.keep(layoutKey, { ...layouts.get(layoutKey), pinned: message.pinned });
          if (layoutKey === shown?.layoutKey) {
            await refresh();
          }
        }
        return;
      }
      case 'own':
        if (typeof message.revision === 'number' && typeof message.node === 'string') {
          await own(message.revision, message.node, !isAutomated, message.whole === true);
        }
        return;
      case 'writeTarget': {
        const named = isAutomated && isRecord(message.target) ? message.target : undefined;

        if (named && (named.kind !== 'folder' && named.kind !== 'archive' || typeof named.fsPath !== 'string')) {
          return;
        }
        if (isAutomated && message.target === null) {
          await targets.clear();
          isRefreshForced = true;
          await refresh();
          return;
        }
        await changeWriteTarget(named && { kind: named.kind as ModTarget['kind'], fsPath: named.fsPath as string });
        return;
      }
      case 'create':
        if (
          typeof message.revision === 'number' &&
          typeof message.keyword === 'string' &&
          message.keyword.length <= MAX_NAME &&
          (message.name === undefined || typeof message.name === 'string') &&
          (message.port === undefined || typeof message.port === 'string')
        ) {
          await create(message.revision, {
            keyword: message.keyword,
            name: message.name as string | undefined,
            port: message.port as string | undefined,
          });
        }
        return;
      case 'definitionText':
        if (
          typeof message.namespace === 'string' &&
          typeof message.name === 'string' &&
          message.namespace.length <= MAX_NAME &&
          message.name.length <= MAX_NAME
        ) {
          await sendDefinitionText(message.namespace, message.name);
        }
        return;
      case 'undo':
      case 'redo':
        await runOnText(message.kind);
        return;
      case 'popOut':
        panel.show({ preserveFocus: false });
        await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
        return;
      case 'copy': {
        const source = isRecord(message.source) ? message.source : undefined;
        const isSourceRead =
          source === undefined
            ? typeof message.node === 'string'
            : typeof source.namespace === 'string' && typeof source.name === 'string' && message.mode === 'copy';

        if (
          typeof message.revision === 'number' &&
          isSourceRead &&
          (message.mode === 'copy' || message.mode === 'override') &&
          (message.port === undefined || typeof message.port === 'string') &&
          (message.name === undefined || typeof message.name === 'string')
        ) {
          if (message.mode === 'override') {
            await own(message.revision, message.node as string, message.name === undefined);
            return;
          }
          await copy(message.revision, {
            node: source ? undefined : (message.node as string),
            source: source && { namespace: source.namespace as string, name: source.name as string },
            port: message.port as string | undefined,
            name: message.name as string | undefined,
          });
        }
        return;
      }
      case 'recipe':
        await index.whenReady();
        if (
          typeof message.revision === 'number' &&
          message.recipe === 'ability' &&
          (message.name === undefined || typeof message.name === 'string')
        ) {
          const asked = { name: message.name as string | undefined, effect: message.effect === 'boost' ? ('boost' as const) : undefined };

          await gameLanguage.ensure();
          await runOnDrawing(
            message.revision,
            (seen, from) => addAbilityRecipe(services, seen, from, asked),
            vscode.l10n.t('No ability was added'),
          );
        } else if (typeof message.revision === 'number' && message.recipe === 'upgrade') {
          const asked = readUpgradeAnswers(message);

          if (asked) {
            await gameLanguage.ensure();
            await runOnDrawing(
              message.revision,
              (seen, from) => addUpgradeRecipe(services, seen, from, asked),
              vscode.l10n.t('No upgrade was added'),
            );
          }
        }
        return;
      case 'definitionKinds':
        await panel.post({ kind: 'definitionKinds', kinds: listCreatableKinds(await documents.getSchema(), (namespace) => index.countDefinitions(namespace)) });
        return;
      case 'uses': {
        const node = shown?.graph.nodes.find((each) => each.id === message.node && each.kind === 'definition');

        if (target && node?.namespace) {
          const count = await countDefinitionUses(services, node.namespace, node.title, viewUri ?? target.uri);

          await panel.post({ kind: 'uses', node: node.id, count });
        }
        return;
      }
      case 'macro':
        if (
          typeof message.revision === 'number' &&
          typeof message.name === 'string' &&
          /^[A-Za-z_]\w*$/.test(message.name) &&
          typeof message.value === 'string' &&
          message.value.length <= MAX_MACRO_VALUE &&
          typeof message.shownValue === 'string' &&
          message.shownValue.length <= MAX_SHOWN_MACRO_VALUE
        ) {
          await writeMacro(message.revision, message.name, message.value, message.shownValue);
        }
        return;
      case 'edit': {
        const action = readObjectGraphAction(message.action);

        if (typeof message.revision === 'number' && action) {
          await write(message.revision, action);
        }
      }
    }
  };

  const receiveInOrder = (message: unknown, isAutomated = false) => queue(() => receive(message, isAutomated));

  const open = async (uri: vscode.Uri, line: number) => {
    const document = await vscode.workspace.openTextDocument(uri);
    const block = (await documents.parse(document)).blocks.find(
      (each) => each.startLine === line && isGraphRoot(each.keyword),
    );

    if (!block) {
      return undefined;
    }
    const name = block.name?.split(/\s+/)[0] ?? '';

    if (target?.openedUri.toString() !== uri.toString() || target.name.toLowerCase() !== name.toLowerCase()) {
      history.clear();
      kept = [];
    }
    target = { uri, line, name, openedUri: uri };
    panel.show();
    index.whenReady().then(forceRefreshSoon, () => undefined);

    const shown = await refresh();

    if (isNewPanel) {
      isNewPanel = false;
      await widenPanel();
    }
    return shown;
  };

  return { open, receive: receiveInOrder, refresh };
};

const createGraphLensProvider = (documents: SageIniDocuments): vscode.CodeLensProvider => ({
  async provideCodeLenses(document) {
    return (await documents.parse(document)).blocks
      .filter((block) => isGraphRoot(block.keyword))
      .map(
        (block) =>
          new vscode.CodeLens(new vscode.Range(block.startLine, 0, block.startLine, 0), {
            title: vscode.l10n.t('Edit object'),
            command: 'bigfs.editObjectGraph',
            arguments: [document.uri, block.startLine],
          }),
      );
  },
});

export const registerObjectGraphEditor = (
  context: vscode.ExtensionContext,
  selector: vscode.DocumentSelector,
  documents: SageIniDocuments,
  index: SageIniIndex,
  archives: ArchiveModel,
  gameView: GameViewModel,
  locator: EntryLocator,
  gameLanguage: GameLanguage,
): vscode.Disposable[] => {
  const editor = createObjectGraphEditor(context, documents, index, archives, gameView, locator, gameLanguage);

  return [
    vscode.languages.registerCodeLensProvider(selector, createGraphLensProvider(documents)),
    registerCommand(
      'bigfs.editObjectGraph',
      async (uri?: vscode.Uri, line?: number, message?: FromObjectGraphPage) => {
        const active = vscode.window.activeTextEditor;

        if (!uri || line === undefined) {
          const cursor = active?.selection.active.line ?? -1;

          line =
            active &&
            (await documents.parse(active.document)).blocks.find(
              (block) =>
                isGraphRoot(block.keyword) &&
                block.startLine <= cursor &&
                cursor <= block.endLine,
            )?.startLine;
          uri = active?.document.uri;
        }
        if (!uri || line === undefined) {
          void vscode.window.showInformationMessage(
            vscode.l10n.t('Put the cursor inside an Object, ChildObject, ObjectReskin, SpecialPower, CommandButton or Upgrade'),
          );
          return undefined;
        }

        const shown = await editor.open(uri, line);

        if (message) {
          await editor.receive(message, true);
          return editor.refresh();
        }
        return shown;
      },
    ),
  ];
};
