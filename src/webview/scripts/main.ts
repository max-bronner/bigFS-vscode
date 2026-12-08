import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { element } from '../shared/element';
import { createScriptTree, revealScriptPath } from '../shared/scriptTree';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { FromScriptsPage, ToScriptsPage } from './protocol';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromScriptsPage>();
const root = document.getElementById('root')!;

window.addEventListener(
  'message',
  ({ data }: MessageEvent<ToScriptsPage>) => {
  if (data.kind === 'sound') {
    void pageSoundPlayer.receive(data);
    return;
  }
  if (data.kind !== 'scripts') {
    return;
  }
  root.replaceChildren(element('h2', data.name));
  if (data.scripts.some((list) => list.length)) {
    const tree = createScriptTree(data.scripts, undefined, {
      editable: false,
      postSound: (request) => vscode.postMessage(request),
      onSetActive: () => undefined,
    });

    tree.open = true;
    root.append(tree);
    if (data.reveal && !revealScriptPath(tree, data.reveal)) {
      root.prepend(element('p', l10n.t('That script is no longer in the map.'), 'problems'));
    }
  } else {
    root.append(element('p', l10n.t('This file holds no scripts.'), 'muted'));
  }
  data.problems.forEach((problem) =>
    root.append(element('p', problem, 'problems')),
  );
  },
);
vscode.postMessage({ kind: 'ready' });
