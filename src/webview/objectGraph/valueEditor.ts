import type { FieldInput } from '../../game/objects/objectBlocks';
import type { WriteChoice, WriteTarget } from '../../game/objects/overviewEdits';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';
import { createGraphFieldControl, isRepeatedEdit } from './fieldControls';
import { findColourPickerSwatch } from '../shared/createColourPicker';

export interface EditedValue {
  keyword: string;
  input: FieldInput;
  choices: readonly WriteChoice[];
}

export interface ValueEditorHandlers {
  write(target: WriteTarget, text: string): void;
  close(): void;
}

export interface EditorProgress {
  target?: WriteTarget;
  typed?: { text: string; start: number | null; end: number | null; index: number };
  focusedKey?: string;
  focused?: WriteTarget;
}

export const VALUE_FIELD_SUFFIX = ':field';

const MAX_FIELD_WIDTH = 34;

const handovers = new WeakMap<Element, () => EditorProgress | undefined>();

export const takeEditorProgress = (editor: Element): EditorProgress | undefined => handovers.get(editor)?.();

const createField = (value: EditedValue, choice: WriteChoice, write: ValueEditorHandlers['write'], focusKey: string, onPopoverClose: () => void) => {
  const control = createGraphFieldControl(
    { keyword: value.keyword, value: choice.initial, input: value.input },
    { write: (text) => write(choice.target, text), focusKey: `${focusKey}${VALUE_FIELD_SUFFIX}`, label: `${value.keyword}: ${choice.label}`, onPopoverClose },
  );

  control.classList.add('value-editor-field');
  control.title = choice.title;
  const fields = listTypedFields(control);

  if (fields.length === 1 && fields[0].type !== 'search' && !fields[0].classList.contains('field-channels')) {
    fields[0].style.width = `${Math.min(MAX_FIELD_WIDTH, Math.max(5, choice.initial.trim().length + 5))}ch`;
  }
  return control;
};

const TYPED_FIELDS = 'input[type="text"], input[type="number"], input[type="search"]';

const listTypedFields = (control: HTMLElement | undefined): HTMLInputElement[] =>
  control ? [...control.querySelectorAll<HTMLInputElement>(TYPED_FIELDS)] : [];

const focusControl = (control: HTMLElement) => (listTypedFields(control)[0] ?? control.querySelector<HTMLElement>('input, select, button'))?.focus();

const restoreProgress = (control: HTMLElement, progress: EditorProgress) => {
  const { typed, focusedKey } = progress;
  const input = typed && listTypedFields(control)[typed.index];

  if (input && typed) {
    input.value = typed.text;
    input.dispatchEvent(new Event('input'));
    if (typed.start !== null && typed.end !== null) {
      try {
        input.setSelectionRange(typed.start, typed.end);
      } catch {
      }
    }
  }
  if (focusedKey) {
    control.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focusedKey)}"]`)?.focus();
  }
};

const readProgress = (control: HTMLElement | undefined): Pick<EditorProgress, 'typed' | 'focusedKey'> => {
  const fields = listTypedFields(control);
  const focused = fields.findIndex((input) => input === document.activeElement);
  const input = fields[Math.max(0, focused)];
  const active = document.activeElement;

  return {
    typed: input ? { text: input.value, start: input.selectionStart, end: input.selectionEnd, index: Math.max(0, focused) } : undefined,
    focusedKey: focused < 0 && active instanceof HTMLElement && control?.contains(active) ? active.dataset.focus : undefined,
  };
};

export const createValueEditor = (value: EditedValue, handlers: ValueEditorHandlers, focusKey: string, progress?: EditorProgress): HTMLElement => {
  const editor = element('span', undefined, 'value-editor');
  const isOpen = () => editor.isConnected;
  let shownChoice: WriteChoice | undefined;
  let field: HTMLElement | undefined;
  let buttons: HTMLElement[] = [];
  let isWritten = false;
  let isDismissed = false;
  const write = (target: WriteTarget, text: string) => {
    if (isDismissed) {
      return;
    }
    isWritten = !isRepeatedEdit(value.input);
    handlers.write(target, text);
  };
  const closeWhenFocusLeft = () => {
    setTimeout(() => {
      const active = document.activeElement;

      if (isOpen() && !editor.contains(active) && !editor.contains(findColourPickerSwatch(active) ?? null)) {
        handlers.close();
      }
    });
  };
  const show = (choice: WriteChoice, held?: EditorProgress) => {
    const where = value.choices.length > 1 ? [element('span', `${choice.label}:`, 'value-editor-where')] : [];

    shownChoice = choice;
    buttons = [];
    if (choice.refusal) {
      const back = element('button', l10n.t('Back'), 'value-editor-choice');

      field = undefined;
      back.type = 'button';
      back.dataset.focus = `${focusKey}:back`;
      back.onclick = () => showChoices(choice.target);
      editor.replaceChildren(...where, element('span', choice.refusal, 'value-editor-refusal'), back);
      back.focus();
      return;
    }

    field = createField(value, choice, write, focusKey, closeWhenFocusLeft);
    editor.replaceChildren(...where, field);
    focusControl(field);
    if (held) {
      restoreProgress(field, held);
    }
  };
  const showChoices = (focused?: WriteTarget) => {
    shownChoice = undefined;
    field = undefined;
    buttons = value.choices.map((choice) => {
      const button = element('button', choice.label, `value-editor-choice${choice.refusal ? ' value-editor-refused' : ''}`);

      button.type = 'button';
      button.title = choice.refusal ?? choice.title;
      button.dataset.focus = `${focusKey}:choice:${choice.target}`;
      button.onclick = () => show(choice);
      return button;
    });

    editor.replaceChildren(...buttons);
    (buttons[value.choices.findIndex((choice) => choice.target === focused)] ?? buttons[0])?.focus();
  };
  const handOver = (): EditorProgress | undefined => {
    if (isWritten) {
      return undefined;
    }
    isDismissed = true;
    return {
      target: shownChoice?.target,
      ...readProgress(field),
      focused: value.choices[buttons.findIndex((button) => button === document.activeElement)]?.target,
    };
  };
  const open = () => {
    const reopened = progress?.target && value.choices.find((choice) => choice.target === progress.target);

    if (reopened) {
      show(reopened, progress);
    } else if (value.choices.length === 1) {
      show(value.choices[0]);
    } else {
      showChoices(progress?.focused);
    }
  };

  editor.setAttribute('role', 'group');
  editor.setAttribute('aria-label', l10n.t('Change {0}', value.keyword));
  editor.dataset.editing = focusKey;
  handovers.set(editor, handOver);
  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      isDismissed = true;
      handlers.close();
    }
  });
  editor.addEventListener('focusout', closeWhenFocusLeft);
  queueMicrotask(open);
  return editor;
};
