import * as vscode from 'vscode';
import { registerCommand } from '../../platform/commands';
import { answerSoundRequest } from '../../platform/webview/answerSoundRequest';
import { getPageBundleFolder } from '../../platform/webview/pageBundle';
import type { FromScriptsPage, ScriptsMessage } from '../../webview/scripts/protocol';
import { createRevealSession, type RevealSession } from './revealSession';
import { renderScriptFileHtml } from './scriptFileEditorProvider';

export interface RevealScriptArguments {
  uri: vscode.Uri;
  title: string;
  scripts: ScriptsMessage['scripts'];
  problems: string[];
  path: number[];
}

const MAX_PATH_LENGTH = 66;

const isRevealArguments = (given: unknown): given is RevealScriptArguments => {
  const candidate = given as Partial<RevealScriptArguments> | undefined;

  return (
    !!candidate &&
    candidate.uri instanceof vscode.Uri &&
    typeof candidate.title === 'string' &&
    Array.isArray(candidate.scripts) &&
    Array.isArray(candidate.problems) &&
    Array.isArray(candidate.path) &&
    candidate.path.length <= MAX_PATH_LENGTH &&
    candidate.path.every((place) => Number.isInteger(place) && place >= 0)
  );
};

export const registerRevealScript = (extensionUri: vscode.Uri): vscode.Disposable => {
  const panels = new Map<string, { panel: vscode.WebviewPanel; session: RevealSession }>();

  const command = registerCommand('bigfs.scripts.reveal', (given: unknown) => {
    if (!isRevealArguments(given)) {
      throw new Error(vscode.l10n.t('bigfs.scripts.reveal is run by the map editor'));
    }

    const key = given.uri.toString();
    const message: ScriptsMessage = {
      kind: 'scripts',
      name: given.title,
      scripts: given.scripts,
      problems: given.problems,
      reveal: given.path,
    };
    const open = panels.get(key);

    if (open) {
      open.session.show(message);
      open.panel.reveal(vscode.ViewColumn.Beside);
      return;
    }

    const panel = vscode.window.createWebviewPanel('bigfs.scriptReveal', given.title, vscode.ViewColumn.Beside, {
      enableScripts: true,
      localResourceRoots: [getPageBundleFolder(extensionUri)],
    });
    const session = createRevealSession((scripts) => void panel.webview.postMessage(scripts));

    session.show(message);
    panels.set(key, { panel, session });
    panel.webview.html = renderScriptFileHtml(panel.webview, extensionUri);
    panel.webview.onDidReceiveMessage((reply: FromScriptsPage) => {
      if (reply?.kind === 'ready') {
        session.ready();
      } else if (reply?.kind === 'playSound') {
        void answerSoundRequest(reply, given.uri, (sound) => panel.webview.postMessage(sound));
      }
    });
    panel.onDidChangeViewState(() => {
      if (!panel.visible) {
        session.hide();
      }
    });
    panel.onDidDispose(() => panels.delete(key));
  });

  return command;
};
