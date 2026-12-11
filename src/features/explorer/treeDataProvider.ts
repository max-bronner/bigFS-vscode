import type { Disposable, Event, Uri } from 'vscode';
import { settings } from '../../platform/settings';
import {
  TreeItem,
  TreeDataProvider,
  EventEmitter,
  ThemeIcon,
  TreeItemCollapsibleState,
  FileType, l10n,
} from 'vscode';
import { formatCount } from '../../core/messages';
import { countFileNodes, isArchiveRoot } from '../../services/archives/virtualTree';
import { getNodePath, getNodeUri } from '../../services/archives/nodeAddress';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { VirtualNode } from '../../services/archives/virtualNode';
import {
  isFolderRow,
  isGameRow,
  isSourceRow,
  isVirtualNode,
} from '../../services/archives/explorerRow';
import type { ExplorerRow, FolderRow, GameRow } from '../../services/archives/explorerRow';
import { GameViewModel } from '../../services/archives/gameViewModel';
import { getGameFiles } from '../../game/install/gameView';
import { getContextValue, getSourceContextValue } from './getContextValue';
import { getParentRow } from './getParentRow';
import { findAssetCatalogue } from '../../services/archives/findAssetCatalogue';
import { findSourceFor, readModdingGame } from '../../services/archives/archiveSource';
import { ASSET_CATALOGUE_NAME } from '../../formats/asset/assetCatalogue';
import { getOriginalTime } from '../../node/originalCopy';

const REDRAW_DELAY_MS = 50;

const nameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

const compareRows = (a: ExplorerRow, b: ExplorerRow): number => {
  const aIsBranch = isBranch(a);
  const bIsBranch = isBranch(b);

  if (aIsBranch !== bIsBranch) {
    return aIsBranch ? -1 : 1;
  }

  return nameCollator.compare(getRowName(a), getRowName(b));
};

const isBranch = (element: ExplorerRow): boolean =>
  isGameRow(element)
    ? Boolean(element.node.children)
    : !isVirtualNode(element) || element.type === FileType.Directory;

const getRowName = (element: ExplorerRow): string =>
  isSourceRow(element)
    ? element.source.label
    : isGameRow(element)
      ? element.node.name
      : element.name;

export const isGameViewShown = (): boolean =>
  settings.explorerView.get() === 'game';

const createGameItem = (
  { node, sourceId }: GameRow,
  isReadOnly: (node: VirtualNode) => boolean,
  isLooseFileReadOnly: (uri: Uri) => boolean,
  hasOriginal = false,
): TreeItem => {
  if (node.children) {
    const item = new TreeItem(node.name, TreeItemCollapsibleState.Collapsed);

    item.id = `game:/${node.path}`;
    item.iconPath = ThemeIcon.Folder;
    item.contextValue = getContextValue('gameFolder');
    item.description = `(${formatCount(getGameFiles(node).length, l10n.t('file'), l10n.t('files'))})`;

    return item;
  }

  const winner = node.winner!;
  const uri =
    winner.ref.kind === 'entry' ? getNodeUri(winner.ref.node) : winner.ref.uri;
  const item = new TreeItem(node.name, TreeItemCollapsibleState.None);

  item.id = sourceId ? `/${sourceId}/${node.path}` : `game:/${node.path}`;
  item.resourceUri = uri;
  item.description = node.shadowed?.length
    ? l10n.t('{0} · overrides {1}', winner.origin, node.shadowed.length)
    : winner.origin;
  item.tooltip = [
    `${node.path}`,
    l10n.t('Loaded from {0}', winner.origin),
    ...(node.shadowed ?? []).map((copy) => l10n.t('Ignored in {0}', copy.origin)),
  ].join('\n');
  item.contextValue =
    winner.ref.kind === 'entry'
      ? getContextValue('file', isReadOnly(winner.ref.node), node.name)
      : getContextValue('looseFile', isLooseFileReadOnly(uri), node.name, hasOriginal);
  item.command = { command: 'vscode.open', title: l10n.t('Open'), arguments: [uri] };

  return item;
};

const sortRows = (rows: ExplorerRow[]): ExplorerRow[] =>
  rows.sort(compareRows);

export class BigTreeItem extends TreeItem {
  constructor(
    public readonly node: VirtualNode,
    public readonly collapsibleState: TreeItemCollapsibleState,
    isLoaded = true,
    isReadOnly = false,
  ) {
    super(node.name, collapsibleState);

    this.id = getNodePath(node);
    this.resourceUri = getNodeUri(node);
    this.tooltip = getNodePath(node);

    if (node.type === FileType.File) {
      this.contextValue = getContextValue('file', isReadOnly, node.name);
      this.command = {
        command: 'vscode.open',
        title: l10n.t('Open'),
        arguments: [this.resourceUri],
      };

      return;
    }

    this.contextValue = getContextValue(
      isArchiveRoot(node) ? 'archive' : 'folder',
      isReadOnly,
    );

    if (isLoaded) {
      this.description = `(${formatCount(countFileNodes(node), l10n.t('file'), l10n.t('files'))})`;
    }
  }
}

export class BigTreeDataProvider implements TreeDataProvider<ExplorerRow>, Disposable {
  private _onDidChangeTreeData = new EventEmitter<
    ExplorerRow | ExplorerRow[] | undefined | void
  >();

  readonly onDidChangeTreeData: Event<
    ExplorerRow | ExplorerRow[] | undefined | void
  > = this._onDidChangeTreeData.event;

  private changedRoots = new Set<ExplorerRow>();
  private isEveryRowChanged = false;
  private redrawTimer?: ReturnType<typeof setTimeout>;
  private readonly subscriptions: Disposable[];

  constructor(
    private archiveModel: ArchiveModel,
    private gameView: GameViewModel = new GameViewModel(archiveModel),
  ) {
    const onGameViewChange = gameView.onDidChange(() => {
      if (isGameViewShown()) {
        this.refresh();
      }
    });

    const onArchiveChange = this.archiveModel.onDidChangeArchive((change) => {
      const archive =
        change.type === 'changed' &&
        this.archiveModel.getArchiveByPath(change.archivePath);

      if (archive) {
        this.changedRoots.add(archive.root);
      } else {
        this.isEveryRowChanged = true;
      }
      this.redrawTimer ??= setTimeout(() => this.redraw(), REDRAW_DELAY_MS);
    });

    this.subscriptions = [onGameViewChange, onArchiveChange, this._onDidChangeTreeData];
  }

  dispose(): void {
    clearTimeout(this.redrawTimer);
    this.redrawTimer = undefined;
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  private redraw(): void {
    const roots = [...this.changedRoots];

    this.redrawTimer = undefined;
    this.changedRoots.clear();

    if (this.isEveryRowChanged) {
      this.isEveryRowChanged = false;
      this._onDidChangeTreeData.fire();
    } else if (roots.length) {
      this._onDidChangeTreeData.fire(roots);
    }
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: ExplorerRow): TreeItem | Promise<TreeItem> {
    if (isSourceRow(element)) {
      const item = new TreeItem(
        element.source.label,
        TreeItemCollapsibleState.Expanded,
      );

      item.id = `/${element.source.id}`;
      item.iconPath = new ThemeIcon('root-folder');
      item.resourceUri = element.source.baseUri;
      const moddingGame = readModdingGame();

      item.contextValue = getSourceContextValue(element.source.kind, moddingGame);
      item.description = element.source.kind === moddingGame ? l10n.t('modding this game') : undefined;

      return item;
    }

    if (isFolderRow(element)) {
      const item = new TreeItem(
        element.name,
        TreeItemCollapsibleState.Collapsed,
      );

      item.id = `/${element.sourceId}/${element.path}`;
      item.iconPath = ThemeIcon.Folder;
      item.contextValue = getContextValue('diskFolder');

      return item;
    }

    if (isGameRow(element)) {
      const createItem = (hasOriginal: boolean) =>
        createGameItem(
          element,
          (node) => this.archiveModel.isReadOnly(node.archive),
          (uri) => this.archiveModel.isReadOnlyUri(uri),
          hasOriginal,
        );
      const ref = element.node.winner?.ref;

      return ref?.kind === 'loose' &&
        element.node.name.toLowerCase() === ASSET_CATALOGUE_NAME &&
        !findSourceFor(this.archiveModel.getSources(), ref.uri)?.base
        ? getOriginalTime(ref.uri.fsPath).then((time) => createItem(time !== undefined))
        : createItem(false);
    }

    return new BigTreeItem(
      element,
      element.type === FileType.Directory
        ? TreeItemCollapsibleState.Collapsed
        : TreeItemCollapsibleState.None,
      !isArchiveRoot(element) || this.archiveModel.isLoaded(element),
      this.archiveModel.isReadOnly(element.archive),
    );
  }

  getParent(element: ExplorerRow): Promise<ExplorerRow | undefined> {
    return getParentRow(element, this.archiveModel, this.gameView);
  }

  async getChildren(element?: ExplorerRow): Promise<ExplorerRow[]> {
    if (!element && isGameViewShown()) {
      return this.listGameRows(await this.gameView.getRoot());
    }

    if (!element) {
      await this.archiveModel.whenReady();

      const sources = this.archiveModel.getSources();

      return sources.length === 1
        ? this.listFolderRows(sources[0].id, '')
        : sortRows(sources.map((source) => ({ kind: 'source', source })));
    }

    if (isGameRow(element)) {
      return this.listGameRows(element.node);
    }

    if (isSourceRow(element)) {
      return this.listFolderRows(element.source.id, '');
    }

    if (isFolderRow(element)) {
      return this.listFolderRows(element.sourceId, element.path);
    }

    if (element.type !== FileType.Directory) {
      return [];
    }

    if (isArchiveRoot(element)) {
      await this.archiveModel.loadArchiveOf(element);
    }

    return sortRows(Array.from(element.children?.values() ?? []));
  }

  private listGameRows(node: GameRow['node']): ExplorerRow[] {
    return sortRows(
      Array.from(node.children?.values() ?? [], (child) => ({
        kind: 'game' as const,
        node: child,
      })),
    );
  }

  private async listFolderRows(
    sourceId: string,
    directoryPath: string,
  ): Promise<ExplorerRow[]> {
    const source = this.archiveModel
      .getSources()
      .find((candidate) => candidate.id === sourceId);
    const catalogue =
      !directoryPath && source ? await findAssetCatalogue(source) : undefined;
    const looseRows: ExplorerRow[] = catalogue
      ? [
          {
            kind: 'game',
            sourceId,
            node: {
              name: ASSET_CATALOGUE_NAME,
              path: ASSET_CATALOGUE_NAME,
              winner: {
                entryPath: ASSET_CATALOGUE_NAME,
                ref: { kind: 'loose', uri: catalogue },
                origin: l10n.t('{0} (loose)', source!.label),
              },
            },
          },
        ]
      : [];

    return [...this.listArchiveRows(sourceId, directoryPath), ...looseRows];
  }

  private listArchiveRows(sourceId: string, directoryPath: string): ExplorerRow[] {
    const prefix = directoryPath ? `${directoryPath}/` : '';
    const folders = new Map<string, FolderRow>();
    const rows: ExplorerRow[] = [];

    for (const archive of this.archiveModel.getArchivesOf(sourceId)) {
      if (!archive.pathInSource.startsWith(prefix)) {
        continue;
      }

      const rest = archive.pathInSource.slice(prefix.length);
      const separator = rest.indexOf('/');

      if (separator < 0) {
        rows.push(archive.root);
        continue;
      }

      const name = rest.slice(0, separator);

      folders.set(name, {
        kind: 'folder',
        sourceId,
        path: `${prefix}${name}`,
        name,
      });
    }

    return sortRows([...folders.values(), ...rows]);
  }
}
