const TYPED_INPUTS = ['text', 'number', 'search'];

export const keepFocusedField = (container: HTMLElement): (() => HTMLElement | undefined) => {
  const active = document.activeElement;
  const key = active instanceof HTMLElement && container.contains(active) ? active.dataset.focus : undefined;

  if (!key) {
    return () => undefined;
  }

  const typed =
    active instanceof HTMLInputElement && TYPED_INPUTS.includes(active.type)
      ? { value: active.value, start: active.selectionStart, end: active.selectionEnd }
      : undefined;

  return () => {
    const found = container.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`);

    if (!found) {
      return undefined;
    }
    found.focus({ preventScroll: true });
    if (typed && found instanceof HTMLInputElement && found.value !== typed.value) {
      found.value = typed.value;
    }
    if (typed && found instanceof HTMLInputElement && typed.start !== null && typed.end !== null) {
      try {
        found.setSelectionRange(typed.start, typed.end);
      } catch {
      }
    }
    return found;
  };
};
