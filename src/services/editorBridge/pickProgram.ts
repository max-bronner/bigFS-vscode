import { ThemeIcon, window, l10n } from 'vscode';
import type { Memento, QuickPickItem } from 'vscode';

export interface ProgramPickChoice {
  label: string;
  description?: string;
  detail?: string;
  remembered?: string;
}

export interface ProgramPickOptions {
  title: string;
  placeholder: string;
  state: Memento;
  programsKey: string;
}

interface ChoiceItem<T> extends QuickPickItem {
  choice: T;
}

const REMOVE_BUTTON = { iconPath: new ThemeIcon('trash'), tooltip: l10n.t('Remove from this list') };

export const pickProgram = <T extends ProgramPickChoice>(choices: readonly T[], options: ProgramPickOptions): Promise<T | undefined> =>
  new Promise((resolve) => {
    const pick = window.createQuickPick<ChoiceItem<T>>();
    const toItem = (choice: T): ChoiceItem<T> => ({
      label: choice.label,
      description: choice.description,
      detail: choice.detail,
      buttons: choice.remembered ? [REMOVE_BUTTON] : [],
      choice,
    });

    pick.title = options.title;
    pick.placeholder = options.placeholder;
    pick.matchOnDescription = true;
    pick.items = choices.map(toItem);
    pick.onDidTriggerItemButton(async ({ item }) => {
      const program = item.choice.remembered;

      if (!program) {
        return;
      }
      await options.state.update(
        options.programsKey,
        options.state.get<string[]>(options.programsKey, []).filter((each) => each !== program),
      );
      pick.items = pick.items.filter((each) => each !== item);
    });
    pick.onDidAccept(() => {
      resolve(pick.selectedItems[0]?.choice);
      pick.hide();
    });
    pick.onDidHide(() => {
      resolve(undefined);
      pick.dispose();
    });
    pick.show();
  });

export const pickProgramFile = async (
  state: Memento,
  programsKey: string,
  texts: { openLabel: string; title: string },
): Promise<string | undefined> => {
  const [picked] =
    (await window.showOpenDialog({
      canSelectMany: false,
      openLabel: texts.openLabel,
      title: texts.title,
      filters: process.platform === 'win32' ? { Programs: ['exe'] } : undefined,
    })) ?? [];

  if (!picked) {
    return undefined;
  }
  const remembered = state.get<string[]>(programsKey, []);

  if (!remembered.includes(picked.fsPath)) {
    await state.update(programsKey, [...remembered, picked.fsPath]);
  }
  return picked.fsPath;
};
