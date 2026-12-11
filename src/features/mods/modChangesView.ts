import * as path from 'path';
import {
  CancellationTokenSource,
  ViewColumn,
  commands,
  l10n,
  window,
  workspace,
} from 'vscode';
import type { Disposable, Uri } from 'vscode';
import { ASSET_FILES } from '../../core/assetFiles';
import { decodeIniText } from '../../core/windows1252';
import { getSidePlace, getSideTitle } from '../../game/install/describeFileVersion';
import { diffDefinitions } from '../../game/objects/definitionDiff';
import type { DefinitionDiff } from '../../game/objects/definitionDiff';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { registerCommand } from '../../platform/commands';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { toUri } from '../../services/archives/commandTarget';
import { findVersionSide } from '../../services/archives/findFileVersions';
import { findModChanges, readCopy } from '../../services/archives/findModChanges';
import type { FoundModChanges } from '../../services/archives/findModChanges';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import { compareModChangeRow, createModChangeRows } from './modChangeRows';
import type { ComparisonCache, ModChangeRow } from './modChangeRows';
import { ModChangesTreeProvider, formatLineChanges, modChangeDecorations } from './modChangesTree';
import type { ModChangesElement } from './modChangesTree';

const VIEW_ID = 'bigfs.modChanges';

const COMPARE_ASSETS = 'bigfs.compareAssets';

const PARALLEL_COMPARISONS = 4;

const REDRAW_INTERVAL = 300;

interface ShownComparison {
  from?: Uri;
  found: FoundModChanges;
  rows: ModChangeRow[];
  done: Promise<void>;
}

const getStackName = (found: FoundModChanges): string => found.stack[0]?.label ?? '';

const getInstallName = ({ kind, label }: ArchiveSource): string =>
  kind === 'rotwk' ? 'ROTWK' : kind === 'bfme2' ? 'BFME II' : label;

export const registerModChangesView = (
  archives: ArchiveModel,
  gameView: GameViewModel,
  documents: SageIniDocuments,
): Disposable[] => {
  const cache: ComparisonCache = new Map();
  const definitions = new WeakMap<ModChangeRow, Promise<DefinitionDiff | undefined>>();
  let shown: ShownComparison | undefined;
  let running: CancellationTokenSource | undefined;
  let isStale = false;

  const loadDefinitions = (row: ModChangeRow): Promise<DefinitionDiff | undefined> => {
    let loaded = definitions.get(row);

    if (!loaded) {
      loaded = (async () => {
        const schema = await documents.getSchema();
        const [mine, theirs] = await Promise.all([
          readCopy(archives, row.change.copy),
          row.change.retail && readCopy(archives, row.change.retail),
        ]);

        if (!mine || !theirs) {
          return undefined;
        }

        const read = (bytes: Uint8Array) => {
          const lines = decodeIniText(bytes).split(/\r?\n/);

          return { document: parseSageIni(lines, schema), lines };
        };

        return diffDefinitions(read(theirs), read(mine));
      })().catch(() => undefined);
      definitions.set(row, loaded);
    }
    return loaded;
  };

  const tree = new ModChangesTreeProvider(loadDefinitions, (uri) => {
    const side = findVersionSide(archives, uri);

    return side && getSidePlace(side);
  });
  const view = window.createTreeView<ModChangesElement>(VIEW_ID, {
    treeDataProvider: tree,
    showCollapseAll: true,
  });

  const updateMessage = (comparing?: { done: number; total: number }): void => {
    if (!shown) {
      view.message = undefined;
      view.description = undefined;
      return;
    }

    const { rows, found } = shown;
    const count = (status: ModChangeRow['status']) => rows.filter((row) => row.status === status).length;
    const counted = rows.filter((row) => row.lines && (row.status === 'changed' || row.status === 'added'));
    const added = counted.reduce((sum, row) => sum + row.lines!.added, 0);
    const removed = counted.reduce((sum, row) => sum + row.lines!.removed, 0);

    view.description = found.installs.length
      ? l10n.t('{0} against {1}', getStackName(found), found.installs.map(getInstallName).join(' + '))
      : getStackName(found);
    view.message = comparing
      ? l10n.t('Comparing {0} of {1} files with retail…', comparing.done.toLocaleString(), comparing.total.toLocaleString())
      : !rows.length
        ? l10n.t('{0} changes nothing: every file it loads is retail\'s.', getStackName(found))
        : l10n.t(
            '{0} changed, {1} added, {2} not loaded, {3} same as retail · {4} lines',
            count('changed').toLocaleString(),
            count('added').toLocaleString(),
            count('unloaded').toLocaleString(),
            count('same').toLocaleString(),
            formatLineChanges(added, removed),
          );
  };

  const compareRows = async (rows: readonly ModChangeRow[], isCancelled: () => boolean): Promise<void> => {
    const queue = rows.filter((row) => row.isComparing);
    const total = queue.length;
    let done = 0;
    const timer = setInterval(() => {
      tree.refresh();
      updateMessage({ done, total });
    }, REDRAW_INTERVAL);

    try {
      await Promise.all(
        Array.from({ length: PARALLEL_COMPARISONS }, async () => {
          for (let row = queue.shift(); row && !isCancelled(); row = queue.shift()) {
            try {
              await compareModChangeRow(row, archives, cache);
            } catch {
              row.isComparing = false;
            }
            done++;
          }
        }),
      );
    } finally {
      clearInterval(timer);
    }
  };

  const compare = (from: Uri | undefined): Promise<void> => {
    running?.cancel();
    running?.dispose();

    const source = new CancellationTokenSource();
    const { token } = source;

    running = source;
    isStale = false;

    return Promise.resolve(
      window.withProgress({ location: { viewId: VIEW_ID } }, async () => {
        const found = await findModChanges(archives, gameView, from);

        if (token.isCancellationRequested) {
          return;
        }

        const rows = createModChangeRows(found.changes).sort((a, b) =>
          a.gamePath.toLowerCase() < b.gamePath.toLowerCase() ? -1 : a.gamePath.toLowerCase() > b.gamePath.toLowerCase() ? 1 : 0,
        );
        const done = compareRows(rows, () => token.isCancellationRequested);

        shown = { from, found, rows, done };
        tree.setRows(rows);
        updateMessage({ done: 0, total: rows.filter((row) => row.isComparing).length });

        if (!found.installs.length) {
          void window
            .showWarningMessage(
              l10n.t('No game install is beneath {0}, so every file counts as added. Find the game install to compare with retail.', getStackName(found)),
              l10n.t('Find Game Installs…'),
            )
            .then((answer) => answer && commands.executeCommand('bigfs.findGameInstalls'));
        }

        await done;

        if (!token.isCancellationRequested) {
          tree.refresh();
          updateMessage();
        }
      }),
    );
  };

  const chooseStack = async (target: unknown): Promise<{ from?: Uri } | undefined> => {
    const uri = toUri(target);

    if (uri) {
      return { from: uri };
    }

    const mods = archives.getSources().filter((source) => !source.base);

    if (mods.length <= 1) {
      return { from: mods[0]?.baseUri };
    }

    const picked = await window.showQuickPick(
      mods.map((source: ArchiveSource) => ({
        label: source.label,
        description: source.kind === 'mod' ? undefined : getInstallName(source),
        detail: source.baseUri.fsPath,
        source,
      })),
      { title: l10n.t('Compare which mod with the retail game?') },
    );

    return picked && { from: picked.source.baseUri };
  };

  const getSideName = (uri: Uri): string => {
    const name = path.posix.basename(uri.path);
    const side = findVersionSide(archives, uri);

    return side ? getSideTitle(name, side) : name;
  };

  const showBoth = async (original: Uri, changed: Uri): Promise<void> => {
    if (ASSET_FILES.test(changed.path)) {
      await commands.executeCommand(COMPARE_ASSETS, original, changed);
      return;
    }

    await commands.executeCommand('vscode.open', original, { viewColumn: ViewColumn.Active, preview: false });
    await commands.executeCommand('vscode.open', changed, { viewColumn: ViewColumn.Beside, preview: false });
  };

  const openChange = async (row: ModChangeRow): Promise<void> => {
    if (!row.originalUri) {
      await commands.executeCommand('vscode.open', row.uri);
    } else if (row.isText) {
      await commands.executeCommand(
        'vscode.diff',
        row.originalUri,
        row.uri,
        `${getSideName(row.originalUri)} ↔ ${getSideName(row.uri)}`,
      );
    } else {
      await showBoth(row.originalUri, row.uri);
    }
  };

  const toRow = (element: unknown): ModChangeRow | undefined => {
    const given = element as ModChangesElement | undefined;

    return given?.type === 'file' ? given : given?.type === 'definition' ? given.row : undefined;
  };

  return [
    tree,
    view,
    window.registerFileDecorationProvider(modChangeDecorations),
    { dispose: () => running?.cancel() },
    gameView.onDidChange(() => {
      if (!shown) {
        return;
      }
      if (view.visible) {
        void compare(shown.from);
      } else {
        isStale = true;
      }
    }),
    view.onDidChangeVisibility(({ visible }) => {
      if (visible && isStale && shown) {
        void compare(shown.from);
      }
    }),
    workspace.onDidSaveTextDocument(async (document) => {
      const saved = shown?.rows.filter((row) => row.uri.toString() === document.uri.toString()) ?? [];

      for (const row of saved) {
        definitions.delete(row);
        await compareModChangeRow(row, archives, cache).catch(() => undefined);
      }
      if (saved.length) {
        tree.refresh();
        updateMessage();
      }
    }),
    registerCommand('bigfs.compareWithBaseGame', async (target?: unknown) => {
      const chosen = await chooseStack(target);

      if (!chosen) {
        return;
      }

      await commands.executeCommand(`${VIEW_ID}.focus`);
      await compare(chosen.from);
    }),
    registerCommand('bigfs.refreshModChanges', async () => {
      if (shown) {
        await compare(shown.from);
      } else {
        await commands.executeCommand('bigfs.compareWithBaseGame');
      }
    }),
    registerCommand('bigfs.openModChange', async (element?: unknown) => {
      const row = toRow(element);

      if (row) {
        await openChange(row);
      }
    }),
    registerCommand('bigfs.openModChangeFile', async (element?: unknown) => {
      const row = toRow(element);

      if (row) {
        await commands.executeCommand('vscode.open', row.uri);
      }
    }),
    registerCommand('bigfs.openModChangeOriginal', async (element?: unknown) => {
      const row = toRow(element);

      if (row?.originalUri) {
        await commands.executeCommand('vscode.open', row.originalUri);
      }
    }),
    registerCommand('bigfs.openAllModChanges', async () => {
      if (!shown) {
        await commands.executeCommand('bigfs.compareWithBaseGame');
        return;
      }

      await window.withProgress({ location: { viewId: VIEW_ID } }, () => shown!.done);

      const files = shown.rows.filter((row) => row.isText && (row.status === 'changed' || row.status === 'added'));

      if (!files.length) {
        void window.showInformationMessage(l10n.t('{0} changes no text file of retail and adds none.', getStackName(shown.found)));
        return;
      }

      await commands.executeCommand(
        'vscode.changes',
        l10n.t('{0} against retail', getStackName(shown.found)),
        files.map((row) => [row.uri, row.originalUri, row.uri]),
      );
    }),
  ];
};
