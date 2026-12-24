import * as vscode from 'vscode';
import type { MapFile, MapScriptNode } from '../../formats/map/mapFile';
import type { MapEdit } from '../../formats/map/mapEdit';
import { listNamedCameras } from '../../formats/map/mapScriptExtras';
import { buildCallCatalogue, readScriptVersions, type CallEntry } from '../../game/mapScripts/callCatalogue';
import { buildScriptNodes, toScriptTextEdits, type ScriptBuild } from '../../game/mapScripts/buildScriptText';
import { indexScripts, readScriptNames, type ScriptIndex, type ScriptMapSource } from '../../game/mapScripts/indexScripts';
import { findNearName, type ScriptChoiceMap, type ScriptChoices } from '../../game/mapScripts/listScriptChoices';
import { listCallTypes, printScriptText, type CallTypes } from '../../game/mapScripts/printScriptText';
import type { ScriptInfo } from '../../game/mapScripts/readScriptInfo';
import { findScriptNode, toPathKey } from '../../game/mapScripts/scriptNodes';
import { listTextNames, walkTextNodes } from '../../game/mapScripts/readScriptTextNames';
import { parseScriptSyntax, type ScriptSyntax, type TextNode, type TextProblem, type TextSpan } from '../../game/mapScripts/scriptTextSyntax';
import { createKeyedDebouncer } from '../../core/debounce';
import { describeError } from '../../core/errors';
import { READ_ONLY_MESSAGE } from './recordMapEdit';

export const SCRIPT_TEXT_SCHEME = 'bigfs-map-script';

export const SCRIPT_LANGUAGE = 'map-script';

const CHECK_DELAY_MS = 300;

export interface ScriptTextMap {
  uri: vscode.Uri;
  snapshot: MapFile;
  isReadOnly: boolean;
}

export interface ScriptTextHost {
  find(map: vscode.Uri): ScriptTextMap | undefined;
  open(map: vscode.Uri): Promise<ScriptTextMap>;
  load(map: vscode.Uri): Promise<ScriptTextMap>;
  commit(map: vscode.Uri, edit: MapEdit): void;
  readChoices(map: vscode.Uri, snapshot: MapFile): Promise<ScriptChoices>;
  readInfo(map: vscode.Uri, snapshot: MapFile): Promise<ScriptInfo>;
  reveal(map: vscode.Uri, path: number[]): void;
  onDidChangeMap: vscode.Event<vscode.Uri>;
}

export interface ScriptContainerAddress {
  slot: number;
  groups: [string, number][];
}

export interface ScriptContainer {
  path: number[];
  nodes: MapScriptNode[];
  side: string;
  groups: string[];
}

export interface ScriptTextAnalysis {
  map: ScriptTextMap;
  container: ScriptContainer;
  syntax: ScriptSyntax;
  build: ScriptBuild;
  catalogue: CallEntry[];
  types: CallTypes;
  info: ScriptInfo | undefined;
}

const readName = (entries: readonly { key: string; value: { value: unknown } }[] | undefined): string => String(entries?.find((entry) => entry.key === 'playerName')?.value.value ?? '');

export const readSideName = (map: MapFile, slot: number): string => readName(map.sides[slot]?.entries);

export const toScriptSource = (map: MapFile, lists: readonly (readonly MapScriptNode[])[] = map.scripts): ScriptMapSource & ScriptChoiceMap => ({
  scripts: lists,
  sides: map.sides.map((side) => side.entries),
  teams: map.teams.map((team) => team.entries),
  objects: map.objects.map((object) => ({ template: object.template, properties: object.properties.entries })),
  triggerAreas: map.triggerAreas,
  cameras: listNamedCameras(map),
});

export const toContainerAddress = (lists: readonly (readonly MapScriptNode[])[], path: readonly number[]): ScriptContainerAddress => {
  const groups: [string, number][] = [];
  let nodes = lists[path[0]] ?? [];

  for (const at of path.slice(1)) {
    const node = nodes[at];

    if (node?.kind !== 'group') {
      break;
    }
    groups.push([node.name, nodes.slice(0, at).filter((other) => other.kind === 'group' && other.name === node.name).length]);
    nodes = node.children;
  }
  return { slot: path[0], groups };
};

const findContainer = (map: MapFile, { slot, groups }: ScriptContainerAddress): ScriptContainer | undefined => {
  let nodes = map.scripts[slot];
  const path = [slot];

  for (const [name, occurrence] of groups) {
    let seen = 0;
    const at = nodes?.findIndex((node) => node.kind === 'group' && node.name === name && seen++ === occurrence) ?? -1;
    const node = nodes?.[at];

    if (node?.kind !== 'group') {
      return undefined;
    }
    path.push(at);
    nodes = node.children;
  }
  return nodes && { path, nodes, side: readSideName(map, slot), groups: groups.map(([name]) => name) };
};

export const describeContainer = (side: string, groups: readonly string[]): string => [side || vscode.l10n.t('Neutral'), ...groups].join(' / ');

export const getScriptTextUri = (map: vscode.Uri, address: ScriptContainerAddress, title: string): vscode.Uri =>
  vscode.Uri.from({
    scheme: SCRIPT_TEXT_SCHEME,
    path: `/${title.replace(/[\\/:*?"<>|#%]+/g, ' ').trim() || 'Scripts'}.mapscript`,
    query: JSON.stringify({ map: map.toString(), ...address }),
  });

export const readScriptTextUri = (uri: vscode.Uri): { map: vscode.Uri; address: ScriptContainerAddress } => {
  const { map, slot, groups } = JSON.parse(uri.query) as { map: string } & ScriptContainerAddress;

  return { map: vscode.Uri.parse(map), address: { slot, groups } };
};

const withNodes = (lists: readonly (readonly MapScriptNode[])[], path: readonly number[], nodes: MapScriptNode[]): MapScriptNode[][] => {
  const replace = (list: readonly MapScriptNode[], at: number): MapScriptNode[] =>
    list.map((node, index) => (index === path[at] && node.kind === 'group' ? { ...node, children: at === path.length - 1 ? nodes : replace(node.children, at + 1) } : node));

  return lists.map((list, slot) => (slot !== path[0] ? [...list] : path.length === 1 ? nodes : replace(list, 1)));
};

const toRange = (span: TextSpan): vscode.Range => new vscode.Range(span.line, span.start, span.endLine, span.end);

const SEVERITIES: Record<TextProblem['severity'], vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  note: vscode.DiagnosticSeverity.Information,
};

interface Rendered {
  canonical: string;
  text: string;
  mtime: number;
}

export class ScriptTextView implements vscode.FileSystemProvider, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  public readonly onDidChangeFile = this.changes.event;

  private readonly diagnostics = vscode.languages.createDiagnosticCollection(SCRIPT_LANGUAGE);
  private readonly rendered = new Map<string, Rendered>();
  private lastMtime = 0;
  private saving: string | undefined;
  private catalogue: { info: ScriptInfo | undefined; entries: CallEntry[] } | undefined;
  private readonly infos = new Map<string, { value?: ScriptInfo; read: Promise<void> }>();
  private readonly loaded = new Map<string, ScriptTextMap>();
  private readonly subscriptions: vscode.Disposable[];
  private readonly checkSoon = createKeyedDebouncer(
    (document: vscode.TextDocument) => void this.check(document),
    CHECK_DELAY_MS,
    (document: vscode.TextDocument) => document.uri.toString(),
  );

  public constructor(public readonly host: ScriptTextHost) {
    const own = (document: vscode.TextDocument) => document.uri.scheme === SCRIPT_TEXT_SCHEME;

    this.subscriptions = [
      this.changes,
      this.diagnostics,
      { dispose: this.checkSoon.dispose },
      vscode.workspace.registerFileSystemProvider(SCRIPT_TEXT_SCHEME, this, { isCaseSensitive: true }),
      vscode.workspace.onDidOpenTextDocument((document) => own(document) && void this.check(document)),
      vscode.workspace.onDidChangeTextDocument(({ document }) => own(document) && this.checkSoon.schedule(document)),
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.checkSoon.cancel(document.uri.toString());
        this.diagnostics.delete(document.uri);
      }),
      vscode.window.onDidChangeTextEditorSelection(({ textEditor, selections }) => own(textEditor.document) && this.revealAt(textEditor.document, selections[0].active.line)),
      host.onDidChangeMap((map) => this.changed(map)),
    ];
  }

  public dispose(): void {
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  private getCatalogue(info: ScriptInfo | undefined): CallEntry[] {
    if (!this.catalogue || this.catalogue.info?.help !== info?.help) {
      this.catalogue = { info, entries: buildCallCatalogue(info?.help ?? {}) };
    }
    return this.catalogue.entries;
  }

  public async readInfo(map: ScriptTextMap, wait = true): Promise<ScriptInfo | undefined> {
    const key = map.uri.toString();
    let entry = this.infos.get(key);

    if (!entry) {
      const created: { value?: ScriptInfo; read: Promise<void> } = { read: Promise.resolve() };

      created.read = this.host.readInfo(map.uri, map.snapshot).then(
        (value) => {
          created.value = value;
          vscode.workspace.textDocuments.filter((document) => document.uri.scheme === SCRIPT_TEXT_SCHEME).forEach((document) => this.checkSoon.schedule(document));
        },
        () => undefined,
      );
      this.infos.set(key, created);
      entry = created;
    }
    if (wait) {
      await entry.read;
    }
    return entry.value;
  }

  private async readMap(uri: vscode.Uri): Promise<ScriptTextMap> {
    const open = this.host.find(uri);

    if (open) {
      return open;
    }

    const key = uri.toString();
    let map = this.loaded.get(key);

    if (!map) {
      try {
        map = await this.host.load(uri);
      } catch (error) {
        throw vscode.FileSystemError.Unavailable(describeError(error));
      }
      this.loaded.set(key, map);
    }
    return map;
  }

  private async resolve(uri: vscode.Uri): Promise<{ map: ScriptTextMap; container: ScriptContainer }> {
    const { map: mapUri, address } = readScriptTextUri(uri);
    const map = await this.readMap(mapUri);
    const container = findContainer(map.snapshot, address);

    if (!container) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    return { map, container };
  }

  private print(map: ScriptTextMap, container: ScriptContainer): string {
    return printScriptText(container.nodes, listCallTypes(this.getCatalogue(undefined)), [describeContainer(container.side, container.groups)]);
  }

  private async render(uri: vscode.Uri): Promise<Rendered & { map: ScriptTextMap }> {
    const { map, container } = await this.resolve(uri);
    const key = uri.toString();
    const canonical = this.print(map, container);
    let rendered = this.rendered.get(key);

    if (rendered?.canonical !== canonical) {
      this.lastMtime = Math.max(Date.now(), this.lastMtime + 1);
      rendered = { canonical, text: canonical, mtime: this.lastMtime };
      this.rendered.set(key, rendered);
    }
    return { ...rendered, map };
  }

  public async readText(uri: vscode.Uri): Promise<string> {
    const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());

    return open ? open.getText() : (await this.render(uri)).text;
  }

  public async analyse(uri: vscode.Uri, text: string): Promise<ScriptTextAnalysis> {
    const { map, container } = await this.resolve(uri);
    const info = await this.readInfo(map, false);
    const catalogue = this.getCatalogue(info);
    const syntax = parseScriptSyntax(text);
    const build = buildScriptNodes(syntax, { catalogue, originals: container.nodes, lists: map.snapshot.scripts, versions: readScriptVersions(map.snapshot.scripts) });

    return { map, container, syntax, build, catalogue, types: listCallTypes(catalogue), info };
  }

  public index({ map, container, build, info }: ScriptTextAnalysis): ScriptIndex {
    return indexScripts(toScriptSource(map.snapshot, withNodes(map.snapshot.scripts, container.path, build.nodes)), info);
  }

  private listMapProblems(analysis: ScriptTextAnalysis): TextProblem[] {
    const { map, container, build } = analysis;
    const index = this.index(analysis);
    const lists = index.entries.length ? withNodes(map.snapshot.scripts, container.path, build.nodes) : [];
    const names = readScriptNames(toScriptSource(map.snapshot));
    const uses = listTextNames(analysis.syntax, container.side, analysis.types);
    const prefix = `${toPathKey(container.path)}/`;
    const found: TextProblem[] = [];

    for (const problem of index.problems) {
      if (!toPathKey(problem.path).startsWith(prefix)) {
        continue;
      }

      const node = findScriptNode(lists, problem.path);
      const source: TextNode | undefined = node && build.sources.get(node);

      if (!source) {
        continue;
      }

      let span: TextSpan = source.name;

      if (problem.line && source.kind === 'script') {
        const calls = problem.line.part === 'condition' ? source.conditions[problem.line.group] : problem.line.part === 'action' ? source.actions : source.actionsFalse;

        span = calls?.[problem.line.index]?.span ?? span;
      }

      let message = problem.message;
      const named = uses.find((use) => use.key === problem.subject && use.line >= span.line && use.line <= span.endLine);

      if (problem.code === 'missing' && named) {
        const sets: Partial<Record<string, ReadonlySet<string>>> = { team: names.teams, unit: names.units, area: names.areas, waypoint: names.waypoints };
        const near = findNearName(named.text, [...(sets[named.family] ?? [])]);

        span = named;
        message = near ? vscode.l10n.t('{0}. Did you mean "{1}"?', message, near) : message;
      }
      found.push({ line: span.line, start: span.start, endLine: span.endLine, end: span.end, severity: problem.severity === 'note' ? 'note' : 'warning', message });
    }
    return found;
  }

  private async check(document: vscode.TextDocument): Promise<void> {
    try {
      const version = document.version;
      const analysis = await this.analyse(document.uri, document.getText());
      const problems = [...analysis.build.problems, ...this.listMapProblems(analysis)];

      if (document.version === version && !document.isClosed) {
        this.diagnostics.set(
          document.uri,
          problems.map((problem) => {
            const diagnostic = new vscode.Diagnostic(toRange(problem), problem.message, SEVERITIES[problem.severity]);

            diagnostic.source = 'bigFS';
            return diagnostic;
          }),
        );
      }
    } catch {
      this.diagnostics.delete(document.uri);
    }
  }

  private revealAt(document: vscode.TextDocument, line: number): void {
    const { map, address } = readScriptTextUri(document.uri);
    const open = this.host.find(map);
    const container = open && findContainer(open.snapshot, address);

    if (!container) {
      return;
    }

    let found: TextNode | undefined;

    walkTextNodes(parseScriptSyntax(document.getText()).nodes, (node) => {
      if (node.span.line - (node.kind === 'script' ? node.comment.length : 0) <= line && line <= node.span.endLine) {
        found = node;
      }
    });
    if (found) {
      const path = this.findPath(container, found.kind, found.name.value);

      if (path) {
        this.host.reveal(map, path);
      }
    }
  }

  private findPath(container: ScriptContainer, kind: string, name: string): number[] | undefined {
    const search = (nodes: readonly MapScriptNode[], path: number[]): number[] | undefined => {
      for (const [at, node] of nodes.entries()) {
        if (node.kind === kind && node.name === name) {
          return [...path, at];
        }

        const inner = node.kind === 'group' ? search(node.children, [...path, at]) : undefined;

        if (inner) {
          return inner;
        }
      }
      return undefined;
    };

    return search(container.nodes, container.path);
  }

  public async open(mapUri: vscode.Uri, path: readonly number[]): Promise<vscode.TextEditor | undefined> {
    const map = await this.readMap(mapUri);
    const target = path.length > 1 ? findScriptNode(map.snapshot.scripts, path) : undefined;
    const address = toContainerAddress(map.snapshot.scripts, target?.kind === 'group' ? path : path.slice(0, Math.max(1, path.length - 1)));
    const uri = getScriptTextUri(mapUri, address, describeContainer(readSideName(map.snapshot, address.slot), address.groups.map(([name]) => name)).split(' / ').pop()!);
    const document = await vscode.languages.setTextDocumentLanguage(await vscode.workspace.openTextDocument(uri), SCRIPT_LANGUAGE);
    const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preview: false });

    if (target?.kind === 'script') {
      let line: number | undefined;

      walkTextNodes(parseScriptSyntax(document.getText()).nodes, (node) => {
        if (node.kind === 'script' && node.name.value === target.name) {
          line ??= node.name.line;
        }
      });
      if (line !== undefined) {
        const position = new vscode.Position(line, 0);

        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      }
    }
    return editor;
  }

  public changed(map: vscode.Uri): void {
    const key = map.toString();
    const events: vscode.FileChangeEvent[] = [];

    this.loaded.delete(key);
    for (const view of this.rendered.keys()) {
      const uri = vscode.Uri.parse(view, true);

      if (view !== this.saving && readScriptTextUri(uri).map.toString() === key) {
        events.push({ type: vscode.FileChangeType.Changed, uri });
      }
    }
    if (events.length) {
      this.changes.fire(events);
    }
    vscode.workspace.textDocuments
      .filter((document) => document.uri.scheme === SCRIPT_TEXT_SCHEME && readScriptTextUri(document.uri).map.toString() === key)
      .forEach((document) => this.checkSoon.schedule(document));
  }

  public async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const { text, mtime, map } = await this.render(uri);

    return {
      type: vscode.FileType.File,
      ctime: 0,
      mtime,
      size: Buffer.byteLength(text),
      ...(map.isReadOnly ? { permissions: vscode.FilePermission.Readonly } : {}),
    };
  }

  public async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    return new TextEncoder().encode((await this.render(uri)).text);
  }

  public async writeFile(uri: vscode.Uri, content: Uint8Array): Promise<void> {
    const text = new TextDecoder().decode(content);
    const { map: mapUri, address } = readScriptTextUri(uri);
    const map = this.host.find(mapUri) ?? (await this.host.open(mapUri));

    if (map.isReadOnly) {
      throw vscode.FileSystemError.NoPermissions(READ_ONLY_MESSAGE);
    }
    await this.readInfo(map);

    const analysis = await this.analyse(uri, text);
    const error = analysis.build.problems.find((problem) => problem.severity === 'error');

    if (error) {
      throw vscode.FileSystemError.Unavailable(vscode.l10n.t('Not applied. Line {0}: {1}', error.line + 1, error.message));
    }

    const edits = toScriptTextEdits(analysis.container.path, analysis.container.nodes, analysis.build.nodes);
    const key = uri.toString();

    if (edits.length) {
      this.saving = key;
      try {
        this.host.commit(mapUri, { kind: 'batch', edits, label: vscode.l10n.t('Edit scripts as text') });
      } catch (failure) {
        throw vscode.FileSystemError.Unavailable(describeError(failure));
      } finally {
        this.saving = undefined;
      }
    }

    const after = this.host.find(mapUri) ?? map;
    const container = findContainer(after.snapshot, address);

    if (container) {
      this.lastMtime = Math.max(Date.now(), this.lastMtime + 1);
      this.rendered.set(key, { canonical: this.print(after, container), text, mtime: this.lastMtime });
    }
  }

  public watch(): vscode.Disposable {
    return new vscode.Disposable(() => undefined);
  }

  public readDirectory(): [string, vscode.FileType][] {
    return [];
  }

  public createDirectory(): void {
    throw vscode.FileSystemError.NoPermissions();
  }

  public delete(): void {
    throw vscode.FileSystemError.NoPermissions();
  }

  public rename(): void {
    throw vscode.FileSystemError.NoPermissions();
  }
}
