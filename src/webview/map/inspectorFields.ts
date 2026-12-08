export const STEP_SETTLE_MS = 500;

const STEP_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

export const commitWhenSettled = (input: HTMLInputElement, commit: () => void): void => {
  let isStepping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      commit();
    }
  };

  input.addEventListener('keydown', (event) => {
    if (STEP_KEYS.has(event.key)) {
      isStepping = true;
    } else {
      isStepping = false;
      if (event.key === 'Enter') {
        flush();
      }
    }
  });
  input.addEventListener('pointerdown', () => (isStepping = true));
  input.addEventListener('wheel', () => (isStepping = true), { passive: true });
  input.addEventListener('blur', flush);
  input.addEventListener('change', () => {
    if (!isStepping) {
      clearTimeout(timer);
      timer = undefined;
      commit();
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      commit();
    }, STEP_SETTLE_MS);
  });
};

const findFieldKey = (container: HTMLElement, field: Element): string | undefined => {
  const label = field.getAttribute('aria-label');

  if (label) {
    return `label:${label}`;
  }

  const at = [...container.querySelectorAll('input, select, textarea')].indexOf(field);

  return at < 0 ? undefined : `at:${at}`;
};

const findField = (container: HTMLElement, key: string): HTMLElement | undefined => {
  const fields = [...container.querySelectorAll<HTMLElement>('input, select, textarea')];

  return key.startsWith('label:')
    ? fields.find((field) => field.getAttribute('aria-label') === key.slice(6))
    : fields[Number(key.slice(3))];
};

export const renderKeepingFocus = (container: HTMLElement, thing: string, render: () => void): void => {
  const active = document.activeElement;
  const key = active && container.contains(active) && container.dataset.thing === thing ? findFieldKey(container, active) : undefined;

  render();
  container.dataset.thing = thing;

  const field = key && findField(container, key);

  if (field && !(field as HTMLInputElement).disabled) {
    field.focus({ preventScroll: true });
  }
};
