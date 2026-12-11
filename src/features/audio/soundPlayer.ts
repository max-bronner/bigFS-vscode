import * as vscode from 'vscode';
import type { EntryLocator } from '../../services/entryLocator';
import { toPlayableAudio } from '../../formats/audio/audioTools';
import { renderSoundPage } from './renderSoundPage';
import { createSingletonPanel } from '../../platform/webview/singletonPanel';
import { findSoundFile } from '../../game/audio/findSoundFile';
import { AUDIO_KEYWORDS } from '../../game/audio/sageAudioResolve';
import { createAudioLookup } from '../../services/ini/audioLookup';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { registerCommand } from '../../platform/commands';
import { describeError } from '../../core/errors';
import type { PlaySoundRequest, SoundReply } from '../../core/soundClip';
import type { FromSoundPage, ToSoundPage } from '../../webview/audio/protocol';

const ROTWK_HINT =
  vscode.l10n.t('If this is The Rise of the Witch-king, add the BFME II install folder to the workspace; ROTWK\'s archives hold only its additions.');

type SoundRequest = Pick<PlaySoundRequest, 'name' | 'id' | 'open'>;

const createSoundPanel = (
  extensionUri: vscode.Uri,
  onRequest: (request: SoundRequest) => void,
) => {
  const scripts = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
  let ready = Promise.resolve();
  let markReady = () => {};

  const panel = createSingletonPanel<FromSoundPage, ToSoundPage>({
    viewType: 'bigfs.soundPlayer',
    title: vscode.l10n.t('Sound'),
    column: { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
    options: {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [scripts],
    },
    render: ({ webview }) => {
      ready = new Promise((resolve) => {
        markReady = resolve;
      });
      webview.html = renderSoundPage(webview, scripts);
    },
    onMessage: (message) => {
      if (message.kind === 'ready') {
        markReady();
      } else if (message.kind === 'playSound') {
        onRequest(message);
      }
    },
  });

  const play = async (reply: SoundReply) => {
    panel.show({ preserveFocus: true });
    await ready;
    await panel.post(reply);
  };

  const answer = (reply: SoundReply) => panel.post(reply);

  return { play, answer };
};

const toSoundClip = (file: string, bytes: Uint8Array) =>
  file.endsWith('.wav')
    ? {
        file,
        mime: 'audio/wav',
        data: Buffer.from(toPlayableAudio(bytes).wav).toString('base64'),
      }
    : { file, mime: 'audio/mpeg', data: Buffer.from(bytes).toString('base64') };

const createSoundLensProvider = (
  documents: SageIniDocuments,
): vscode.CodeLensProvider => ({
  async provideCodeLenses(document) {
    const parsed = await documents.parse(document);
    const keywords = AUDIO_KEYWORDS.map((keyword) => keyword.toLowerCase());

    return parsed.blocks.flatMap((block) => {
      const name = block.name?.split(/\s+/)[0];

      if (!name || !keywords.includes(block.keyword.toLowerCase())) {
        return [];
      }

      const range = new vscode.Range(block.startLine, 0, block.startLine, 0);
      const argumentsOf = [name, document.uri.toString()];

      return [
        new vscode.CodeLens(range, {
          title: vscode.l10n.t('▶ Play'),
          tooltip: vscode.l10n.t('Plays the sound here; the next lens opens its file'),
          command: 'bigfs.playAudioEvent',
          arguments: argumentsOf,
        }),
        new vscode.CodeLens(range, {
          title: vscode.l10n.t('Open file'),
          command: 'bigfs.openSound',
          arguments: argumentsOf,
        }),
      ];
    });
  },
});

export const registerSoundPlayer = (
  extensionUri: vscode.Uri,
  selector: vscode.DocumentSelector,
  documents: SageIniDocuments,
  index: SageIniIndex,
  locator: EntryLocator | undefined,
): vscode.Disposable[] => {
  const warned = new Set<string>();
  let lastNear: vscode.Uri | undefined;

  const getNear = (near?: string) =>
    (near ? vscode.Uri.parse(near) : undefined) ??
    lastNear ??
    vscode.window.activeTextEditor?.document.uri ??
    vscode.workspace.workspaceFolders?.[0]?.uri;

  const resolve = async (
    request: SoundRequest,
    near: vscode.Uri | undefined,
  ): Promise<SoundReply | undefined> => {
    const { name, id } = request;

    if (!locator || !near) {
      return undefined;
    }
    lastNear = near;
    await index.whenReady();

    const audioLookup = createAudioLookup(index, documents);

    try {
      const file = await findSoundFile(
        name,
        (lookupName) => audioLookup(lookupName, near),
        async (candidate) => !!(await locator.findUri(candidate, near)),
      );

      if (!file) {
        const message = vscode.l10n.t('No sound file for {0} in any archive or folder.', name);

        if (!warned.has(name)) {
          warned.add(name);
          void vscode.window.showWarningMessage(`${message} ${ROTWK_HINT}`);
        }
        return { kind: 'sound', name, id, error: message };
      }
      if (request.open) {
        await vscode.commands.executeCommand('bigfs.openAsset', [file], near.toString());
        return undefined;
      }

      const bytes = await locator.read(file, near);

      return bytes
        ? { kind: 'sound', name, id, clip: toSoundClip(file, bytes) }
        : { kind: 'sound', name, id, error: vscode.l10n.t('{0} could not be read', file) };
    } catch (error) {
      return { kind: 'sound', name, id, error: describeError(error) };
    }
  };

  const soundPanel = createSoundPanel(extensionUri, (request) => {
    void resolve(request, getNear()).then(
      (reply) => reply && soundPanel.answer(reply),
    );
  });

  const playInPanel = async (name: string, near?: string, open?: boolean) => {
    const reply = await resolve({ name, open }, getNear(near));

    if (reply) {
      await soundPanel.play(reply);
    }
  };

  return [
    vscode.languages.registerCodeLensProvider(
      selector,
      createSoundLensProvider(documents),
    ),
    registerCommand('bigfs.playSound', (name: string, near?: string) =>
      playInPanel(name, near),
    ),
    registerCommand('bigfs.openSound', (name: string, near?: string) =>
      playInPanel(name, near, true),
    ),
    registerCommand(
      'bigfs.resolveSound',
      (request: SoundRequest, near: string) => resolve(request, getNear(near)),
    ),
    registerCommand(
      'bigfs.playAudioEvent',
      async (name?: string, near?: string) => {
        if (!locator) {
          return undefined;
        }
        await index.whenReady();

        if (!name) {
          name = await vscode.window.showQuickPick(
            AUDIO_KEYWORDS.flatMap((keyword) => index.getNames(keyword)),
            { placeHolder: vscode.l10n.t('The audio event to play') },
          );
        }
        return name ? playInPanel(name, near) : undefined;
      },
    ),
  ];
};
