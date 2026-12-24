import type { AptEdit } from '../../../formats/apt/writer/aptEdit';
import type { FromPage, ToPage } from '../protocol';
import { send } from '../send';
import { getVsCodeApi } from '../../shared/vscodeApi';
import { state } from '../state';
import { blockCard } from './blockCard';
import { action, createField } from './controls';
import { scriptField } from './scriptField';
import { l10n } from '../../../core/l10n';

const vscode = getVsCodeApi<FromPage>();

export interface ScriptSite {
  label: string;
  block: number;
  tab: string;
  remove?: AptEdit;
  when?: () => HTMLElement;
  events?: number;
  whenLabel?: string;
  onMove?: (by: -1 | 1) => void;
  open?: boolean;
}

const host = (block: number): Element | null =>
  document.querySelector(`#details [data-script-block="${block}"]`);

export const scriptBlock = (site: ScriptSite): HTMLElement => {
  const open = action(
    l10n.t('↗ Open in tab'),
    () =>
      vscode.postMessage({
        kind: 'openScript',
        block: site.block,
        label: site.tab,
      }),
    l10n.t('Open this script in its own editor tab'),
  );
  const remove = site.remove;

  const copy = action(
    l10n.t('Copy'),
    () => vscode.postMessage({ kind: 'copyScript', block: site.block, events: site.events ?? 0 }),
    l10n.t('Copy this script, to paste it onto a frame, button or item of this or another movie'),
  );

  for (const link of [copy, open]) {
    link.classList.add('bk-link');
    link.addEventListener('click', (event) => event.stopPropagation());
  }
  return blockCard({
    key: `script:${site.block}`,
    kind: 'script',
    title: site.label,
    summary: '0x' + site.block.toString(16),
    open: site.open,
    actions: [copy, open],
    onMove: site.onMove,
    onRemove: remove && (() => send(remove)),
    body: () => {
      const placeholder = document.createElement('div');

      placeholder.className = 'bk-script-host';
      placeholder.dataset.scriptBlock = String(site.block);
      placeholder.textContent = '…';
      return [
        ...(site.when ? [createField(site.whenLabel ?? l10n.t('When'), site.when())] : []),
        placeholder,
      ];
    },
    onOpen: () => vscode.postMessage({ kind: 'script', block: site.block }),
  });
};

export const showScript = (data: Extract<ToPage, { kind: 'script' }>): void => {
  host(data.block)?.replaceChildren(
    scriptField({
      block: data.block,
      text: data.text,
      mode: data.mode,
      note: data.note,
      onCommit: (text) =>
        vscode.postMessage({ kind: 'scriptEdit', block: data.block, text }),
    }),
  );
};

export const scriptSaved = (previous: number, block: number): void => {
  state.drafts.delete(previous);
  state.cards.delete(`script:${previous}`);
  state.cards.set(`script:${block}`, true);
};
