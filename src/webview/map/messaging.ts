import { showNotice } from '../shared/noticeBar';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { MapEdit } from '../../formats/map/mapEdit';
import { createAwaitedEdits } from './awaitedEdits';
import type { FromMapPage } from './protocol';
import { state } from './state';
import { l10n } from '../../core/l10n';

export const vscode = getVsCodeApi<FromMapPage>();

export const READ_ONLY_NOTICE = l10n.t('This map is read-only: it is part of a game install. Copy it into the workspace to edit it.');

export const sendEdit = (edit: MapEdit & { label: string }): void => {
  if (state.readOnly) {
    showNotice(READ_ONLY_NOTICE);
    return;
  }
  vscode.postMessage({ kind: 'edit', edit });
};

export const awaitedEdits = createAwaitedEdits();

export const sendEditThen = (edit: MapEdit & { label: string }, onApplied: (error: string | undefined) => void): void => {
  if (state.readOnly) {
    showNotice(READ_ONLY_NOTICE);
    return;
  }
  vscode.postMessage({ kind: 'edit', edit, id: awaitedEdits.add(onApplied) });
};
