import { l10n } from '../../core/l10n';
import { getTextKey, getTextLabel } from '../../formats/apt/aptText';
import { getVsCodeApi } from '../shared/vscodeApi';
import { action, text } from './blocks/controls';
import { openDialog } from './dialog';
import { isTextMissing, localise } from './gameText';
import type { FromPage } from './protocol';

const vscode = getVsCodeApi<FromPage>();

export const openCreateText = (key: string): void => {
  const label = getTextLabel(key);
  const dialog = openDialog(l10n.t('Create {0}', label));
  const input = document.createElement('textarea');
  const note = document.createElement('p');
  const create = document.createElement('button');

  input.rows = 4;
  input.maxLength = 4000;
  input.placeholder = l10n.t('What the game shows');
  input.setAttribute('aria-label', l10n.t('Text'));
  note.className = 'muted';
  note.textContent = l10n.t('Written into your mod\'s string table, for the language shown.');
  create.textContent = l10n.t('Create');
  create.disabled = true;
  input.oninput = () => (create.disabled = !input.value.trim());
  create.onclick = () => {
    vscode.postMessage({ kind: 'createText', key, text: input.value });
    dialog.close();
  };
  dialog.body.append(input, note);
  dialog.actions.append(create);
  input.focus();
};

export const createTextStatus = (value: string | undefined): HTMLElement[] => {
  const key = value === undefined ? undefined : getTextKey(value);
  const isMissing = key === undefined ? undefined : isTextMissing(key);

  if (key === undefined || isMissing === undefined) {
    return [];
  }
  return isMissing
    ? [text(l10n.t('No text for {0}', getTextLabel(key))), action(l10n.t('Create text…'), () => openCreateText(key))]
    : [text(localise(key), l10n.t('The text the game shows for {0}', key))];
};
