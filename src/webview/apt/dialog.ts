import { l10n } from '../../core/l10n';

export interface Dialog {
  body: HTMLDivElement;
  actions: HTMLDivElement;
  close(): void;
}

let openOne: Dialog | undefined;

export const closeDialog = (): void => openOne?.close();

export const isDialogOpen = (): boolean => !!openOne;

export const openDialog = (title: string): Dialog => {
  closeDialog();

  const backdrop = document.createElement('div');
  const box = document.createElement('div');
  const heading = document.createElement('h3');
  const body = document.createElement('div');
  const actions = document.createElement('div');
  const cancel = document.createElement('button');

  backdrop.className = 'picker-backdrop';
  box.className = 'picker add-dialog';
  box.tabIndex = -1;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  heading.textContent = title;
  body.className = 'add-body';
  actions.className = 'add-actions';
  cancel.textContent = l10n.t('Cancel');
  actions.append(cancel);
  box.append(heading, body, actions);
  backdrop.append(box);

  const dialog: Dialog = {
    body,
    actions,
    close: () => {
      backdrop.remove();
      openOne = undefined;
    },
  };

  cancel.onclick = () => dialog.close();
  backdrop.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
  };
  backdrop.onmousedown = (event) => {
    if (event.target === backdrop) {
      dialog.close();
    }
  };
  document.body.append(backdrop);
  openOne = dialog;
  box.focus();
  return dialog;
};
