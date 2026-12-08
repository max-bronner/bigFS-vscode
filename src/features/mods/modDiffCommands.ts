import * as vscode from 'vscode';
import { getGameFiles } from '../../game/install/gameView';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import { getNodeUri } from '../../services/archives/nodeAddress';
import {
  BaseIndex,
  ComparedFile,
  ModFile,
  compareWithBase,
  indexBaseGame,
  readBaseEntry,
} from '../../node/modDiff';
import { findBaseGameFolders } from '../../services/archives/baseGameFolders';
import {
  getPackedArchives,
  useOutputStore,
} from '../../services/archives/packagedOutputs';
import type { FromModDiffPage } from '../../webview/mods/protocol';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { registerPackageMod } from './packageModCommand';
import { decodeIniText } from '../../core/windows1252';
import { diffDefinitions } from '../../game/objects/definitionDiff';
import type { DefinitionDiff } from '../../game/objects/definitionDiff';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { settings } from '../../platform/settings';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import { registerCommand } from '../../platform/commands';
import { describeError } from '../../core/errors';

const BASE_SCHEME = 'bigfs-base';

const TEXT_FILES = /\.(ini|inc|bhav|str|wnd|txt|lua|xml|cfg|scb|csv)$/i;

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

const renderDefinitionLines = (diff: DefinitionDiff): string[] => {
  const shown = (value?: string) => (value === undefined ? '∅' : value);

  return [
    ...diff.added.map((name) => `<span class="add">+ ${escapeHtml(name)}</span>`),
    ...diff.removed.map((name) => `<span class="del">− ${escapeHtml(name)}</span>`),
    ...diff.changed.map(
      ({ name, changes }) =>
        `<b>${escapeHtml(name)}</b>: ${changes
          .map(
            (change) =>
              `<code>${escapeHtml(change.path)}</code> ${escapeHtml(shown(change.before))} → ${escapeHtml(shown(change.after))}`,
          )
          .join('; ')}`,
    ),
  ];
};

const MAX_DEFINITIONS = 60;

const renderReport = (
  webview: vscode.Webview,
  scripts: vscode.Uri,
  results: ComparedFile[],
  folder: string,
  archives: number,
  unreadable: string[],
  definitions: ReadonlyMap<string, DefinitionDiff> = new Map(),
): string => {
  const groups: [string, string, ComparedFile[]][] = [
    ['changed', vscode.l10n.t('Changed'), results.filter((file) => file.change === 'changed')],
    ['added', vscode.l10n.t('Added'), results.filter((file) => file.change === 'added')],
    [
      'same',
      vscode.l10n.t('Same as the base game'),
      results.filter((file) => file.change === 'same'),
    ],
  ];
  const renderRows = (files: ComparedFile[]) =>
    files
      .map(
        (file) =>
          `<tr data-path="${escapeHtml(file.entryPath)}"><td class="path">${escapeHtml(file.entryPath)}</td><td>${file.baseSize === undefined ? '' : `${file.baseSize.toLocaleString()} → `}${vscode.l10n.t('{0} bytes', file.size.toLocaleString())}</td><td class="actions">${
            file.change === 'changed' && TEXT_FILES.test(file.entryPath)
              ? `<button data-action="diff">${vscode.l10n.t('Diff')}</button>`
              : ''
          }<button data-action="open">${vscode.l10n.t('Open')}</button></td></tr>${(() => {
            const diff = definitions.get(file.entryPath);
            const lines = diff ? renderDefinitionLines(diff) : [];

            return lines.length
              ? `<tr class="defs" data-path="${escapeHtml(file.entryPath)}"><td colspan="3">${lines
                  .slice(0, MAX_DEFINITIONS)
                  .join(
                    '<br>',
                  )}${lines.length > MAX_DEFINITIONS ? `<br><span class="muted">${vscode.l10n.t('and {0} more: use Diff', lines.length - MAX_DEFINITIONS)}</span>` : ''}</td></tr>`
              : '';
          })()}`,
      )
      .join('');

  return renderWebviewPage({
    allow: { script: webview.cspSource },
    scriptFiles: [
      webview
        .asWebviewUri(vscode.Uri.joinPath(scripts, 'modDiff.js'))
        .toString(),
    ],
    style: `
  body { padding: 8px 16px; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  input { width: 100%; box-sizing: border-box; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 4px; }
  table { border-collapse: collapse; width: 100%; } td { padding: 2px 6px; border-bottom: 1px solid var(--vscode-panel-border); }
  td.path { font-family: var(--vscode-editor-font-family, monospace); word-break: break-all; } td.actions { white-space: nowrap; text-align: right; }
  button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: none; padding: 2px 8px; margin-left: 4px; cursor: pointer; }
  summary { cursor: pointer; font-weight: bold; margin: 10px 0 4px; } .muted { opacity: 0.7; }
  tr.defs td { padding: 2px 6px 8px 24px; font-size: 12px; } tr.defs code { opacity: 0.85; }
  .add { color: var(--vscode-gitDecoration-addedResourceForeground, #81b88b); } .del { color: var(--vscode-gitDecoration-deletedResourceForeground, #c74e39); }
`,
    body: `<h2>${vscode.l10n.t('Mod against the base game')}</h2>
<p class="muted">${vscode.l10n.t('Base: {0} ({1} archives{2})', escapeHtml(folder), archives, unreadable.length ? vscode.l10n.t(', {0} unreadable: {1}', unreadable.length, escapeHtml(unreadable.join(', '))) : '')}</p>
<input id="filter" placeholder="${vscode.l10n.t('Filter by path')}">
${groups
  .map(
    ([key, title, files]) =>
      `<details ${key === 'same' ? '' : 'open'} data-group="${key}"><summary>${title} (${files.length})</summary><table>${renderRows(files)}</table></details>`,
  )
  .join('')}`,
  });
};

export const registerModDiffCommands = (
  context: vscode.ExtensionContext,
  gameView: GameViewModel,
  documents: SageIniDocuments,
  archiveModel: ArchiveModel,
): void => {
  let base: { folder: string; index: BaseIndex } | undefined;
  const scripts = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');

  useOutputStore(context.globalState);

  const getBaseFolder = async (): Promise<string | undefined> => {
    const configured = settings.baseGameFolder.get();

    if (configured) {
      return configured;
    }

    const [picked] =
      (await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        openLabel: vscode.l10n.t('Use as Base Game'),
        title: vscode.l10n.t('The install folder of the unmodded game'),
      })) ?? [];

    if (picked) {
      await settings.baseGameFolder.update(
        picked.fsPath,
        vscode.ConfigurationTarget.Global,
      );
    }

    return picked?.fsPath;
  };

  const findBaseLayers = async (): Promise<string[]> =>
    (await getBaseFolder()) ? findBaseGameFolders() : [];

  const compare = (folders: string[]): Thenable<void> =>
    vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: vscode.l10n.t('Comparing with the base game'),
        cancellable: true,
      },
      async (progress, token) => {
        progress.report({ message: vscode.l10n.t('reading the base game') });

        const indexed = await indexBaseGame(folders, {
          exclude: getPackedArchives(),
        });
        const folder = folders.join(', ');

        base = { folder, index: indexed.index };

        const files = getGameFiles(await gameView.getRoot()).flatMap((node) => {
          const winner = node.winner;

          if (!winner || winner.ref.base) {
            return [];
          }

          const uri =
            winner.ref.kind === 'entry'
              ? getNodeUri(winner.ref.node)
              : winner.ref.uri;

          return [{ entryPath: winner.entryPath.replace(/\\/g, '/'), uri }];
        });
        const sized: ModFile[] = [];

        for (const file of files) {
          try {
            sized.push({
              entryPath: file.entryPath,
              size: (await vscode.workspace.fs.stat(file.uri)).size,
              read: () => vscode.workspace.fs.readFile(file.uri),
            });
          } catch {
          }
        }

        const results = await compareWithBase(
          sized,
          indexed.index,
          (done) =>
            progress.report({ message: vscode.l10n.t('{0} of {1} files', done, sized.length) }),
          () => token.isCancellationRequested,
        );

        if (token.isCancellationRequested) {
          return;
        }

        const byPath = new Map(files.map((file) => [file.entryPath, file.uri]));

        progress.report({ message: vscode.l10n.t('comparing definitions') });

        const schema = await documents.getSchema();
        const definitions = new Map<string, DefinitionDiff>();

        for (const file of results) {
          if (token.isCancellationRequested) {
            return;
          }

          const entry = indexed.index.get(file.entryPath.toLowerCase());
          const modUri = byPath.get(file.entryPath);

          if (
            file.change !== 'changed' ||
            !entry ||
            !modUri ||
            !/\.ini$/i.test(file.entryPath)
          ) {
            continue;
          }

          const read = (bytes: Uint8Array) => {
            const lines = decodeIniText(bytes).split(/\r?\n/);

            return { document: parseSageIni(lines, schema), lines };
          };

          try {
            definitions.set(
              file.entryPath,
              diffDefinitions(
                read(await readBaseEntry(entry)),
                read(await vscode.workspace.fs.readFile(modUri)),
              ),
            );
          } catch {
          }
        }

        const panel = vscode.window.createWebviewPanel(
          'bigfs.modDiff',
          'Mod against Base Game',
          vscode.ViewColumn.Active,
          { enableScripts: true, localResourceRoots: [scripts] },
        );

        panel.webview.html = renderReport(
          panel.webview,
          scripts,
          results,
          folder,
          indexed.archives,
          indexed.unreadable,
          definitions,
        );
        panel.webview.onDidReceiveMessage(async (message: FromModDiffPage) => {
          const modUri = byPath.get(message.path);

          if (!modUri) {
            return;
          }

          if (message.action === 'diff') {
            await vscode.commands.executeCommand(
              'vscode.diff',
              vscode.Uri.from({
                scheme: BASE_SCHEME,
                path: `/${message.path}`,
              }),
              modUri,
              vscode.l10n.t('{0} (base ↔ mod)', message.path.slice(message.path.lastIndexOf('/') + 1)),
            );
          } else {
            await vscode.commands.executeCommand('vscode.open', modUri);
          }
        });
      },
    );

  context.subscriptions.push(
    registerPackageMod(findBaseLayers, documents, archiveModel),
    vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, {
      provideTextDocumentContent: async (uri) => {
        const entry = base?.index.get(
          uri.path.replace(/^\//, '').toLowerCase(),
        );

        return entry ? decodeIniText(await readBaseEntry(entry)) : '';
      },
    }),
    registerCommand('bigfs.compareWithBaseGame', async () => {
      const folders = await findBaseLayers();

      if (!folders.length) {
        void vscode.window.showWarningMessage(
          vscode.l10n.t('No base game folder is set, or it cannot be read (bigfs.baseGameFolder).'),
        );
        return;
      }

      try {
        await compare(folders);
      } catch (error) {
        void vscode.window.showErrorMessage(
          vscode.l10n.t('Comparing with the base game failed: {0}', describeError(error)),
        );
      }
    }),
  );
};
