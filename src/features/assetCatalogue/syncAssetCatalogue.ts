import {
  CancellationError,
  ProgressLocation,
  Uri,
  ViewColumn,
  commands,
  window,
  workspace, l10n,
} from 'vscode';
import type { CancellationToken, EventEmitter, Progress } from 'vscode';
import { formatCount } from '../../core/messages';
import { describeError } from '../../core/errors';
import {
  ASSET_CATALOGUE_NAME,
  ASSET_CATALOGUE_VERSION,
  parseAssetCatalogue,
  toFileTime,
  writeAssetCatalogue,
} from '../../formats/asset/assetCatalogue';
import type { AssetCatalogue, FileTime } from '../../formats/asset/assetCatalogue';
import { readW3dAssetEntries } from '../../formats/asset/readW3dAssetEntries';
import type { W3dAssetContents } from '../../formats/asset/readW3dAssetEntries';
import { applyAssetChanges } from '../../game/asset/applyAssetChanges';
import type { RecordUpdate } from '../../game/asset/applyAssetChanges';
import { compareAssetCatalogue, isRecordStale } from '../../game/asset/compareAssetCatalogue';
import type { AssetFile, RecordCheck } from '../../game/asset/compareAssetCatalogue';
import type { GameFile } from '../../game/install/gameView';
import { getOriginalTime, writeKeepingOriginal } from '../../node/originalCopy';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { findErrorAction, showErrorWithActions } from '../../platform/errorActions';
import {
  getPageBundleFolder,
  getPageBundleOptions,
} from '../../platform/webview/pageBundle';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { getNodeUri } from '../../services/archives/nodeAddress';
import { findAssetCatalogue } from '../../services/archives/findAssetCatalogue';
import type { GameFileRef } from '../../services/archives/gameViewModel';
import type { Services } from '../../services/createServices';
import type {
  FromAssetCataloguePage,
  OriginalState,
  SyncGroup,
  SyncMessage,
  SyncResultMessage,
} from '../../webview/assetCatalogue/protocol';
import { isChangeOf } from './catalogueChange';
import type { CatalogueChange } from './catalogueChange';
import { canHoldCatalogue, canWriteCatalogue, chooseCatalogueTarget } from './chooseCatalogueTarget';
import { collectAssetCandidates } from './collectAssetCandidates';
import { readSyncBase } from './readSyncBase';
import { renderAssetCataloguePage } from './renderAssetCataloguePage';

type GameAsset = AssetFile<GameFile<GameFileRef>>;

interface SyncFindings {
  catalogue: AssetCatalogue;
  source: ArchiveSource;
  missing: GameAsset[];
  gone: AssetCatalogue['records'];
  stale: RecordCheck<GameFile<GameFileRef>>[];
}

const readCatalogue = async (uri: Uri): Promise<AssetCatalogue> => {
  let bytes: Uint8Array;

  try {
    bytes = await workspace.fs.readFile(uri);
  } catch {
    return { version: ASSET_CATALOGUE_VERSION, records: [], dependencies: [] };
  }

  return parseAssetCatalogue(bytes);
};

const readGameFiles = async <T extends { ref: GameFileRef }>(
  items: readonly T[],
  { archives }: Services,
  token: CancellationToken,
  onFile: (item: T, bytes: Uint8Array) => void,
): Promise<void> => {
  const check = () => {
    if (token.isCancellationRequested) {
      throw new CancellationError();
    }
  };
  const entries = items.flatMap((item) =>
    item.ref.kind === 'entry' ? [{ item, node: item.ref.node }] : [],
  );

  await archives.readFiles(entries, async ({ item }, bytes) => {
    check();
    onFile(item, bytes);
  });

  for (const item of items) {
    if (item.ref.kind === 'loose') {
      check();
      onFile(item, await workspace.fs.readFile(item.ref.uri));
    }
  }
};

const createTimeReader = () => {
  const times = new Map<string, Promise<FileTime>>();

  return (ref: GameFileRef): Promise<FileTime> => {
    const uri = ref.kind === 'loose' ? ref.uri : Uri.file(ref.node.archive.archivePath);
    const key = uri.toString();

    if (!times.has(key)) {
      times.set(key, Promise.resolve(workspace.fs.stat(uri)).then(({ mtime }) => toFileTime(mtime)));
    }

    return times.get(key)!;
  };
};

const findDifferences = async (
  uri: Uri,
  services: Services,
  progress: Progress<{ message?: string; increment?: number }>,
  token: CancellationToken,
): Promise<SyncFindings> => {
  const catalogue = await readCatalogue(uri);

  progress.report({ message: l10n.t('reading the game view') });

  const scope = await collectAssetCandidates(uri, services.archives, services.gameView);

  if (!scope) {
    throw new Error(
      l10n.t('{0} is in no workspace folder or game install bigFS reads, so there are no files to compare it with.', uri.fsPath),
    );
  }

  const { missing, gone, toCheck } = compareAssetCatalogue(catalogue.records, scope.candidates);
  const stale: SyncFindings['stale'] = [];
  const step = toCheck.length ? 100 / toCheck.length : 0;
  let done = 0;

  await readGameFiles(
    toCheck.map((check) => ({ check, ref: check.file.ref.ref })),
    services,
    token,
    ({ check }, bytes) => {
      if (isRecordStale(check.record, readW3dAssetEntries(bytes))) {
        stale.push(check);
      }
      done++;
      progress.report({
        message: l10n.t('checking models, {0} of {1}', done, toCheck.length),
        increment: step,
      });
    },
  );

  return { catalogue, source: scope.source, missing, gone, stale };
};

const findFileUri = (
  findings: SyncFindings,
  group: SyncGroup,
  id: string,
): Uri | undefined => {
  const file =
    group === 'missing'
      ? findings.missing.find((each) => each.key === id)
      : group === 'stale'
        ? findings.stale.find(({ record }) => record.name === id)?.file
        : undefined;
  const ref = file?.ref.ref;

  return ref && (ref.kind === 'loose' ? ref.uri : getNodeUri(ref.node));
};

const isFile = async (uri: Uri): Promise<boolean> => {
  try {
    await workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};

const findOriginalState = async (
  uri: Uri,
  { archives }: Services,
): Promise<OriginalState> => {
  if (!(await canWriteCatalogue(uri, archives.getSources()))) {
    return { kind: 'keepable' };
  }

  const time = await getOriginalTime(uri.fsPath);

  if (time !== undefined) {
    return { kind: 'kept', time };
  }

  return (await isFile(uri)) ? { kind: 'keepable' } : { kind: 'none' };
};

const toSyncMessage = (
  uri: Uri,
  findings: SyncFindings,
  original: OriginalState,
): SyncMessage => ({
  kind: 'sync',
  catalogue: uri.fsPath,
  target: canHoldCatalogue(findings.source)
    ? uri.fsPath
    : l10n.t('{0} is protected: Apply asks to overwrite it or to write asset.dat into a mod folder', findings.source.label),
  original,
  groups: {
    missing: findings.missing.map((file) => ({
      id: file.key,
      name: file.name,
      path: file.entryPath,
      origin: file.ref.origin,
    })),
    stale: findings.stale.map(({ record, file }) => ({
      id: record.name,
      name: record.name,
      path: file.entryPath,
      origin: file.ref.origin,
    })),
    gone: findings.gone.map((record) => ({ id: record.name, name: record.name })),
  },
});

const applySelection = async (
  uri: Uri,
  findings: SyncFindings,
  selected: Record<SyncGroup, string[]>,
  isKeepingOriginal: boolean,
  services: Services,
  changes: EventEmitter<CatalogueChange>,
): Promise<SyncResultMessage | undefined> => {
  const target = await chooseCatalogueTarget(uri, findings.source, services.archives.getSources());

  if (!target) {
    return undefined;
  }

  const ticked = {
    missing: new Set(selected.missing),
    stale: new Set(selected.stale),
    gone: new Set(selected.gone),
  };
  const missing = findings.missing.filter((file) => ticked.missing.has(file.key));
  const stale = findings.stale.filter(({ record }) => ticked.stale.has(record.name));
  const remove = findings.gone
    .filter((record) => ticked.gone.has(record.name))
    .map((record) => record.name);
  const count = missing.length + stale.length + remove.length;
  const isKeeping = isKeepingOriginal || (target.fsPath === uri.fsPath && !(await canWriteCatalogue(uri, services.archives.getSources())));
  const exists = await isFile(target);
  const originalTime = exists ? await getOriginalTime(target.fsPath) : undefined;
  const replaced = !exists
    ? ''
    : originalTime !== undefined
      ? l10n.t(' The file there is replaced; asset.dat.org, kept on {0}, stays as it is.', new Date(originalTime).toLocaleString())
      : isKeeping
        ? l10n.t(' The file there is kept as asset.dat.org first, then replaced.')
        : l10n.t(' The file there is replaced, and no original is kept.');
  const answer = await window.showInformationMessage(
    l10n.t('Write {0} to {1}?', formatCount(count, l10n.t('change'), l10n.t('changes')), target.fsPath),
    {
      modal: true,
      detail: l10n.t('{0} added, {1} written again, {2} removed.{3}', missing.length, stale.length, remove.length, replaced),
    },
    l10n.t('Write'),
  );

  if (answer !== l10n.t('Write')) {
    return undefined;
  }

  const toWrite = [
    ...missing.map((file) => ({ name: file.name, file })),
    ...stale.map(({ record, file }) => ({ name: record.name, file })),
  ];
  const contents = new Map<GameAsset, W3dAssetContents>();
  const getTime = createTimeReader();
  const put: RecordUpdate[] = await window.withProgress(
    { location: ProgressLocation.Notification, title: l10n.t('Reading the models to catalogue'), cancellable: true },
    async (_progress, token) => {
      await readGameFiles(
        toWrite
          .filter(({ file }) => file.kind === 'model')
          .map(({ file }) => ({ file, ref: file.ref.ref })),
        services,
        token,
        ({ file }, bytes) => contents.set(file, readW3dAssetEntries(bytes)),
      );

      return Promise.all(
        toWrite.map(async ({ name, file }) => ({
          name,
          kind: file.kind,
          timestamp: await getTime(file.ref.ref),
          contents: contents.get(file),
        })),
      );
    },
  );
  const base = await readSyncBase(uri.fsPath, target.fsPath, findings.catalogue, (filePath) =>
    readCatalogue(Uri.file(filePath)),
  );
  const synced = applyAssetChanges(base, { put, remove });

  const kept = await writeKeepingOriginal(
    target.fsPath,
    writeAssetCatalogue(synced),
    isKeeping,
  );

  changes.fire({ uri: target, cause: 'sync' });
  if (!exists || kept === 'kept') {
    void commands.executeCommand('bigfs.refreshArchives');
  }

  return {
    kind: 'applied',
    text: l10n.t('Wrote {0}: {1}.{2}', target.fsPath, formatCount(synced.records.length, l10n.t('record'), l10n.t('records')), kept === 'kept' ? l10n.t(' The original is kept as asset.dat.org.') : ''),
  };
};

const showSyncPanel = (
  uri: Uri,
  found: SyncFindings,
  services: Services,
  extensionUri: Uri,
  changes: EventEmitter<CatalogueChange>,
): void => {
  let findings = found;
  const panel = window.createWebviewPanel(
    'bigfs.assetSync',
    `Sync ${findings.source.label} ${ASSET_CATALOGUE_NAME}`,
    ViewColumn.Active,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [getPageBundleFolder(extensionUri)],
    },
  );
  let isDisposed = false;
  const post = (message: SyncMessage | SyncResultMessage) => {
    if (!isDisposed) {
      void panel.webview.postMessage(message);
    }
  };

  const subscription = changes.event(async (change) => {
    if (change.cause !== 'restore' || !isChangeOf(change, uri)) {
      return;
    }

    try {
      findings = await compareWithProgress(uri, services);
      post(toSyncMessage(uri, findings, await findOriginalState(uri, services)));
    } catch (error) {
      if (!(error instanceof CancellationError)) {
        post({ kind: 'failed', text: l10n.t('The restored catalogue was not compared: {0}', describeError(error)) });
      }
    }
  });

  panel.onDidDispose(() => {
    isDisposed = true;
    subscription.dispose();
  });

  panel.webview.html = renderAssetCataloguePage(
    getPageBundleOptions(extensionUri, panel.webview, 'assetCatalogue'),
  );
  panel.webview.onDidReceiveMessage(async (message: FromAssetCataloguePage) => {
    if (message?.kind === 'ready') {
      post(toSyncMessage(uri, findings, await findOriginalState(uri, services)));
    } else if (message?.kind === 'open') {
      const uri = findFileUri(findings, message.group, message.id);

      if (uri) {
        await commands.executeCommand('vscode.open', uri, ViewColumn.Beside);
      }
    } else if (message?.kind === 'apply') {
      try {
        post(
          (await applySelection(
            uri,
            findings,
            message.selected,
            message.isKeepingOriginal,
            services,
            changes,
          )) ?? {
            kind: 'failed',
            text: l10n.t('Nothing was written.'),
          },
        );
      } catch (error) {
        if (error instanceof WriteRefusedError && findErrorAction(error)) {
          void showErrorWithActions(error.message, error);
        }

        post({
          kind: 'failed',
          text:
            error instanceof CancellationError
              ? l10n.t('Cancelled; nothing was written.')
              : error instanceof WriteRefusedError
                ? error.message
                : l10n.t('Nothing was written: {0}', describeError(error)),
        });
      }
    }
  });
};

const pickCatalogue = async ({ archives }: Services): Promise<Uri | undefined> => {
  const items = [];

  for (const source of archives.getSources()) {
    const found = await findAssetCatalogue(source);

    if (found) {
      items.push({ label: l10n.t('asset.dat of {0}', source.label), description: found.fsPath, uri: found });
    } else if (canHoldCatalogue(source)) {
      items.push({
        label: l10n.t('New asset.dat in {0}', source.label),
        description: l10n.t('built from the files of this folder'),
        uri: Uri.joinPath(source.baseUri, ASSET_CATALOGUE_NAME),
      });
    }
  }

  if (!items.length) {
    void window.showInformationMessage(
      l10n.t('No asset.dat to sync: open a game install or a mod folder first.'),
    );
    return undefined;
  }

  return (await window.showQuickPick(items, { title: l10n.t('Sync with Assets'), placeHolder: l10n.t('Catalogue to compare with the game\'s files') }))?.uri;
};

const compareWithProgress = (uri: Uri, services: Services): Thenable<SyncFindings> =>
  window.withProgress(
    {
      location: ProgressLocation.Notification,
      title: l10n.t('Comparing {0} with the game\'s files', ASSET_CATALOGUE_NAME),
      cancellable: true,
    },
    (progress, token) => findDifferences(uri, services, progress, token),
  );

export const syncAssetCatalogue = async (
  services: Services,
  extensionUri: Uri,
  changes: EventEmitter<CatalogueChange>,
  given?: Uri,
): Promise<void> => {
  const uri = given ?? (await pickCatalogue(services));

  if (!uri) {
    return;
  }

  let findings: SyncFindings;

  try {
    findings = await compareWithProgress(uri, services);
  } catch (error) {
    if (error instanceof CancellationError) {
      return;
    }
    throw error;
  }

  showSyncPanel(uri, findings, services, extensionUri, changes);
};
