export interface Typing {
  focusKey: string;
  value: string;
  rendered: string | undefined;
  caret: [number, number] | undefined;
}

export const readTyping = (focused: Element | null): Typing | undefined => {
  if (!(focused instanceof HTMLInputElement) || !focused.dataset.focusKey) {
    return undefined;
  }

  const { selectionStart, selectionEnd, value, dataset } = focused;

  return {
    focusKey: dataset.focusKey!,
    value,
    rendered: dataset.rendered,
    caret: selectionStart === null || selectionEnd === null ? undefined : [selectionStart, selectionEnd],
  };
};

export const restoreTyping = (field: HTMLElement, typing: Typing): void => {
  if (!(field instanceof HTMLInputElement) || (field.type !== 'text' && field.type !== 'number')) {
    return;
  }
  if (typing.value !== typing.rendered && field.value === typing.rendered) {
    field.value = typing.value;
  }
  if (typing.caret) {
    field.setSelectionRange(...typing.caret);
  }
};
