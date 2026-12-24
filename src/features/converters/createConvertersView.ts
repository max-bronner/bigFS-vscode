import * as vscode from 'vscode';
import { CONVERTER_FILE_TYPES } from '../../core/converterFileTypes';
import { describeError } from '../../core/errors';
import type { ConverterKind } from '../../core/converterFileTypes';
import { partitionByExtension } from '../../core/partitionByExtension';
import { readStrings } from '../../core/readStrings';
import { createDropReceiver } from '../../node/createDropReceiver';
import { getPageBundleFolder } from '../../platform/webview/pageBundle';
import type { FromConvertersPage, ListedFile, ToConvertersPage } from '../../webview/converters/protocol';
import { collectDroppedUris } from './collectDroppedUris';
import { renderConvertersPage } from './renderConvertersPage';

const CONVERTER_COMMANDS: Record<ConverterKind, string> = {
  image: 'bigfs.convertPng',
  upscale: 'bigfs.upscaleTextures',
  cursor: 'bigfs.convertPngToCursor',
  video: 'bigfs.convertToVp6',
  strings: 'bigfs.convertStringTable',
  model: 'bigfs.convertModel',
};

const getFileName = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf('/') + 1);

const parseUris = (texts: unknown): vscode.Uri[] =>
  (Array.isArray(texts) ? texts : []).flatMap((text: unknown) => {
    try {
      return typeof text === 'string' ? [vscode.Uri.parse(text, true)] : [];
    } catch {
      return [];
    }
  });

const collectFiles = (converter: ConverterKind, given: readonly vscode.Uri[]): ToConvertersPage => {
  const sorted = partitionByExtension(given, getFileName, CONVERTER_FILE_TYPES[converter].extensions);

  return {
    kind: 'add',
    converter,
    files: sorted.accepted.map((uri): ListedFile => ({ uri: uri.toString(), name: getFileName(uri) })),
    skipped: sorted.skipped.map(getFileName),
  };
};

export const createConvertersView = (context: vscode.ExtensionContext): vscode.Disposable => {
  let view: vscode.WebviewView | undefined;
  const listed: Record<ConverterKind, string[]> = { image: [], upscale: [], cursor: [], video: [], strings: [], model: [] };
  const receiver = createDropReceiver();
  const copyPaths = new Map<string, string>();

  const post = (message: ToConvertersPage) => void view?.webview.postMessage(message);

  const receiveDrop = async (
    message: Extract<FromConvertersPage, { kind: 'dropBegin' | 'dropChunk' | 'dropEnd' | 'dropCancel' }>,
  ): Promise<void> => {
    const { id } = message;

    try {
      if (message.kind === 'dropBegin') {
        if (!Object.hasOwn(CONVERTER_FILE_TYPES, message.converter)) {
          throw new Error(vscode.l10n.t('The dropped file was sent to no converter'));
        }
        await receiver.begin(id, message.name, message.size, CONVERTER_FILE_TYPES[message.converter].extensions);
        post({ kind: 'dropAck', id, received: 0 });
      } else if (message.kind === 'dropChunk') {
        post({ kind: 'dropAck', id, received: await receiver.write(id, message.offset, message.bytes) });
      } else if (message.kind === 'dropEnd') {
        const file = await receiver.end(id);
        const uri = vscode.Uri.file(file).toString();

        copyPaths.set(uri, file);
        post({ kind: 'dropDone', id, uri });
      } else {
        await receiver.cancel(id);
      }
    } catch (error) {
      post({ kind: 'dropError', id, message: describeError(error) });
    }
  };

  const onMessage = async (message: FromConvertersPage) => {
    if (
      message.kind === 'dropBegin' ||
      message.kind === 'dropChunk' ||
      message.kind === 'dropEnd' ||
      message.kind === 'dropCancel'
    ) {
      await receiveDrop(message);
      return;
    }
    if (message.kind === 'discard') {
      for (const uri of readStrings(message.uris)) {
        const file = copyPaths.get(uri);

        if (file !== undefined) {
          copyPaths.delete(uri);
          await receiver.discard(file);
        }
      }
      return;
    }
    if (message.kind === 'dropUris') {
      if (message.converter === undefined || Object.hasOwn(CONVERTER_COMMANDS, message.converter)) {
        post(await collectDroppedUris(message.uris, message.paths, listed, message.converter));
      }
      return;
    }
    if (!Object.hasOwn(CONVERTER_COMMANDS, message.converter)) {
      return;
    }
    if (message.kind === 'listed') {
      listed[message.converter] = readStrings(message.uris);
    } else if (message.kind === 'pick') {
      const { extensions, kind } = CONVERTER_FILE_TYPES[message.converter];
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: true,
        canSelectFolders: false,
        filters: { [kind]: [...extensions], 'All files': ['*'] },
        openLabel: vscode.l10n.t('Add'),
      });

      if (picked?.length) {
        post(collectFiles(message.converter, picked));
      }
    } else if (message.kind === 'convert') {
      const uris = parseUris(message.uris);

      if (uris.length) {
        await vscode.commands.executeCommand(CONVERTER_COMMANDS[message.converter], uris[0], uris);
      }
    }
  };

  const registration = vscode.window.registerWebviewViewProvider(
    'bigfs.converters',
    {
      resolveWebviewView: (resolved) => {
        view = resolved;
        resolved.webview.options = {
          enableScripts: true,
          localResourceRoots: [getPageBundleFolder(context.extensionUri)],
        };
        resolved.webview.html = renderConvertersPage(resolved.webview, context.extensionUri);
        resolved.webview.onDidReceiveMessage((message: FromConvertersPage) =>
          onMessage(message).catch((error: unknown) => void vscode.window.showErrorMessage(describeError(error))),
        );
        resolved.onDidDispose(() => {
          view = undefined;
          copyPaths.clear();
          receiver.clear();
          for (const converter of Object.keys(listed) as ConverterKind[]) {
            listed[converter] = [];
          }
        });
      },
    },
    { webviewOptions: { retainContextWhenHidden: true } },
  );

  return {
    dispose: () => {
      receiver.clear();
      registration.dispose();
    },
  };
};
