import {
  EventEmitter,
  MarkdownString,
  ThemeColor,
  ThemeIcon,
  TreeItem,
  TreeItemCollapsibleState,
  Uri,
  l10n,
} from 'vscode';
import type {
  Disposable,
  Event,
  FileDecoration,
  FileDecorationProvider,
  TreeDataProvider,
} from 'vscode';
import { formatFileSize } from '../../core/formatFileSize';
import type { DefinitionDiff, FieldChange } from '../../game/objects/definitionDiff';
import type { ModChangeRow, ModChangeStatus } from './modChangeRows';

export const MOD_CHANGE_SCHEME = 'bigfs-mod-change';

const GROUPS: readonly { status: ModChangeStatus; isOpen: boolean }[] = [
  { status: 'changed', isOpen: true },
  { status: 'added', isOpen: true },
  { status: 'unloaded', isOpen: true },
  { status: 'same', isOpen: false },
];

export interface ModChangeGroup {
  readonly type: 'group';
  status: ModChangeStatus;
  rows: ModChangeRow[];
}

export interface ModDefinitionRow {
  readonly type: 'definition';
  row: ModChangeRow;
  change: 'added' | 'removed' | 'changed';
  name: string;
  fields: FieldChange[];
}

export type ModChangesElement = ModChangeGroup | ModChangeRow | ModDefinitionRow;

const DESCRIBED_FIELDS = 3;

const toGamePathText = (gamePath: string): string => gamePath.replace(/\//g, '\\');

const getFolderText = (gamePath: string): string =>
  toGamePathText(gamePath.slice(0, Math.max(0, gamePath.lastIndexOf('/'))));

export const formatLineChanges = (added: number, removed: number, isEstimate = false): string =>
  `${isEstimate ? '~' : ''}+${added.toLocaleString()} −${removed.toLocaleString()}`;

const getGroupTitle = (status: ModChangeStatus): string =>
  ({
    changed: l10n.t('Changed'),
    added: l10n.t('Added'),
    unloaded: l10n.t('Not loaded'),
    same: l10n.t('Same as retail'),
  })[status];

const GROUP_ICONS: Record<ModChangeStatus, string> = {
  changed: 'diff-modified',
  added: 'diff-added',
  unloaded: 'circle-slash',
  same: 'diff-ignored',
};

const sumLines = (rows: readonly ModChangeRow[]): { added: number; removed: number } | undefined => {
  const counted = rows.filter((row) => row.lines);

  return counted.length
    ? {
        added: counted.reduce((sum, row) => sum + row.lines!.added, 0),
        removed: counted.reduce((sum, row) => sum + row.lines!.removed, 0),
      }
    : undefined;
};

const hasDefinitions = (row: ModChangeRow): boolean =>
  row.status === 'changed' && !row.isComparing && row.isText && !!row.originalUri && /\.ini$/i.test(row.gamePath);

const describeRow = (row: ModChangeRow): string => {
  const folder = getFolderText(row.gamePath);
  const change =
    row.lines && (row.lines.added || row.lines.removed)
      ? formatLineChanges(row.lines.added, row.lines.removed, row.lines.isEstimate)
      : row.status === 'changed' && !row.isText && row.size !== undefined && row.originalSize !== undefined && row.size !== row.originalSize
        ? `${formatFileSize(row.originalSize)} → ${formatFileSize(row.size)}`
        : row.status === 'added' && !row.isText && row.size !== undefined
          ? formatFileSize(row.size)
          : '';

  return [change, folder].filter(Boolean).join(' · ');
};

const describeRowTooltip = (row: ModChangeRow, describeCopy: (uri: Uri) => string | undefined): MarkdownString => {
  const { change } = row;
  const status = row.isComparing
    ? l10n.t('Comparing with retail…')
    : {
        changed: l10n.t('Changes the retail file'),
        added: l10n.t('New: retail has no file at this path'),
        same: l10n.t('Byte for byte the retail file: it changes nothing'),
        unloaded: l10n.t('The game never loads this copy: another copy of the path wins'),
      }[row.status];
  const lines = [
    status,
    l10n.t('Mod: {0}', describeCopy(row.uri) ?? change.copy.origin),
    ...(change.retail ? [l10n.t('Retail: {0}', (row.originalUri && describeCopy(row.originalUri)) ?? change.retail.origin)] : []),
    ...(change.loaded ? [l10n.t('Loaded instead: {0}', (row.originalUri && describeCopy(row.originalUri)) ?? change.loaded.origin)] : []),
    ...(row.lines
      ? [l10n.t('{0} lines added, {1} removed', row.lines.added.toLocaleString(), row.lines.removed.toLocaleString())]
      : []),
    ...(row.lines?.isEstimate ? [l10n.t('Counted by the lines each side holds: the files differ too much for a full diff.')] : []),
  ];
  const tooltip = new MarkdownString().appendMarkdown('**').appendText(toGamePathText(row.gamePath)).appendMarkdown('**');

  lines.forEach((line) => tooltip.appendMarkdown('\n\n').appendText(line));
  return tooltip;
};

export class ModChangesTreeProvider implements TreeDataProvider<ModChangesElement>, Disposable {
  private readonly onDidChangeEmitter = new EventEmitter<void>();
  private rows: ModChangeRow[] = [];

  public readonly onDidChangeTreeData: Event<void> = this.onDidChangeEmitter.event;

  public constructor(
    private readonly loadDefinitions: (row: ModChangeRow) => Promise<DefinitionDiff | undefined>,
    private readonly describeCopy: (uri: Uri) => string | undefined,
  ) {}

  public dispose(): void {
    this.onDidChangeEmitter.dispose();
  }

  public setRows(rows: ModChangeRow[]): void {
    this.rows = rows;
    this.onDidChangeEmitter.fire();
  }

  public refresh(): void {
    this.onDidChangeEmitter.fire();
  }

  public getTreeItem(element: ModChangesElement): TreeItem {
    if (element.type === 'group') {
      const { isOpen } = GROUPS.find(({ status }) => status === element.status)!;
      const item = new TreeItem(
        getGroupTitle(element.status),
        isOpen ? TreeItemCollapsibleState.Expanded : TreeItemCollapsibleState.Collapsed,
      );
      const lines = element.status === 'unloaded' || element.status === 'same' ? undefined : sumLines(element.rows);

      item.id = `group:${element.status}`;
      item.iconPath = new ThemeIcon(GROUP_ICONS[element.status]);
      item.description = [element.rows.length.toLocaleString(), lines && formatLineChanges(lines.added, lines.removed)]
        .filter(Boolean)
        .join(' · ');
      item.contextValue = 'modChangeGroup';
      return item;
    }

    if (element.type === 'definition') {
      const item = new TreeItem(element.name, TreeItemCollapsibleState.None);

      item.iconPath = new ThemeIcon(
        element.change === 'added' ? 'diff-added' : element.change === 'removed' ? 'diff-removed' : 'diff-modified',
      );
      item.description =
        element.change === 'changed'
          ? element.fields
              .slice(0, DESCRIBED_FIELDS)
              .map((field) => field.path)
              .join(', ') + (element.fields.length > DESCRIBED_FIELDS ? ` +${element.fields.length - DESCRIBED_FIELDS}` : '')
          : element.change === 'added'
            ? l10n.t('added')
            : l10n.t('removed');

      if (element.fields.length) {
        const tooltip = new MarkdownString();

        element.fields.forEach((field, index) =>
          tooltip.appendText(`${index ? '\n' : ''}${field.path}: ${field.before ?? '∅'} → ${field.after ?? '∅'}`),
        );
        item.tooltip = tooltip;
      }
      item.command = { command: 'bigfs.openModChange', title: l10n.t('Open Changes'), arguments: [element.row] };
      item.contextValue = 'modChangeDefinition';
      return item;
    }

    const item = new TreeItem(
      Uri.from({ scheme: MOD_CHANGE_SCHEME, path: `/${element.gamePath}`, query: element.status }),
      hasDefinitions(element) ? TreeItemCollapsibleState.Collapsed : TreeItemCollapsibleState.None,
    );

    item.id = `${element.change.kind}:${element.uri.toString()}`;
    item.description = describeRow(element);
    item.accessibilityInformation = {
      label: [element.gamePath.slice(element.gamePath.lastIndexOf('/') + 1), getGroupTitle(element.status), item.description]
        .filter(Boolean)
        .join(', '),
    };
    item.tooltip = describeRowTooltip(element, this.describeCopy);
    item.iconPath = element.isComparing ? new ThemeIcon('loading~spin') : undefined;
    item.command = { command: 'bigfs.openModChange', title: l10n.t('Open Changes'), arguments: [element] };
    item.contextValue = [
      'modChange',
      element.status,
      ...(element.originalUri ? ['original'] : []),
      ...(element.isText ? ['text'] : []),
    ].join(' ');
    return item;
  }

  public async getChildren(element?: ModChangesElement): Promise<ModChangesElement[]> {
    if (!element) {
      return GROUPS.map(({ status }) => ({
        type: 'group' as const,
        status,
        rows: this.rows.filter((row) => row.status === status),
      })).filter(({ rows }) => rows.length);
    }

    if (element.type === 'group') {
      return element.rows;
    }

    if (element.type === 'definition' || !hasDefinitions(element)) {
      return [];
    }

    const diff = await this.loadDefinitions(element);

    return diff
      ? [
          ...diff.changed.map(({ name, changes }): ModDefinitionRow => ({ type: 'definition', row: element, change: 'changed', name, fields: changes })),
          ...diff.added.map((name): ModDefinitionRow => ({ type: 'definition', row: element, change: 'added', name, fields: [] })),
          ...diff.removed.map((name): ModDefinitionRow => ({ type: 'definition', row: element, change: 'removed', name, fields: [] })),
        ]
      : [];
  }
}

const DECORATIONS: Record<ModChangeStatus, () => FileDecoration> = {
  changed: () => ({
    badge: 'M',
    tooltip: l10n.t('Changed'),
    color: new ThemeColor('gitDecoration.modifiedResourceForeground'),
  }),
  added: () => ({
    badge: 'A',
    tooltip: l10n.t('Added'),
    color: new ThemeColor('gitDecoration.addedResourceForeground'),
  }),
  unloaded: () => ({
    badge: 'I',
    tooltip: l10n.t('Not loaded'),
    color: new ThemeColor('gitDecoration.ignoredResourceForeground'),
  }),
  same: () => ({
    badge: '=',
    tooltip: l10n.t('Same as retail'),
    color: new ThemeColor('gitDecoration.ignoredResourceForeground'),
  }),
};

export const modChangeDecorations: FileDecorationProvider = {
  provideFileDecoration: (uri) =>
    uri.scheme === MOD_CHANGE_SCHEME && uri.query in DECORATIONS
      ? DECORATIONS[uri.query as ModChangeStatus]()
      : undefined,
};
