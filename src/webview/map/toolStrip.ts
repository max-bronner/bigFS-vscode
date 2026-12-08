import { MAP_TOOLS, formatToolTitle, isToolEnabled, isToolShown } from './mapTools';
import type { MapToolId, ToolContext } from './mapTools';
import { l10n } from '../../core/l10n';

export interface ToolStrip {
  readonly element: HTMLElement;
  update(tool: MapToolId, context: ToolContext): void;
}

export const createToolStrip = (onPick: (tool: MapToolId) => void): ToolStrip => {
  const strip = document.createElement('div');
  let context: ToolContext = { view: '2d', readOnly: false };

  strip.id = 'toolStrip';
  strip.setAttribute('role', 'radiogroup');
  strip.setAttribute('aria-label', l10n.t('Map tools'));
  strip.setAttribute('aria-orientation', 'vertical');

  const buttons = MAP_TOOLS.map((tool) => {
    const button = document.createElement('button');

    button.type = 'button';
    button.dataset.tool = tool.id;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-keyshortcuts', tool.key);
    button.setAttribute('aria-label', tool.label);
    button.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linejoin="round" aria-hidden="true">${tool.icon}</svg>`;
    button.onclick = () => {
      if (isToolEnabled(tool.id, context)) {
        onPick(tool.id);
      }
    };
    if (tool.id === 'play') {
      const separator = document.createElement('div');

      separator.className = 'tool-separator';
      separator.setAttribute('role', 'separator');
      strip.append(separator);
    }
    strip.append(button);
    return button;
  });

  strip.addEventListener('keydown', (event) => {
    const enabled = buttons.filter((button) => !button.hidden && button.getAttribute('aria-disabled') !== 'true');
    const at = enabled.indexOf(event.target as HTMLButtonElement);
    const next =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? enabled[(at + 1) % enabled.length]
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? enabled[(at - 1 + enabled.length) % enabled.length]
          : event.key === 'Home'
            ? enabled[0]
            : event.key === 'End'
              ? enabled[enabled.length - 1]
              : undefined;

    if (!next) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onPick(next.dataset.tool as MapToolId);
    next.focus();
  });

  return {
    element: strip,
    update(tool, next) {
      context = next;
      buttons.forEach((button, index) => {
        const id = MAP_TOOLS[index].id;
        const isChecked = id === tool;

        button.hidden = !isToolShown(id, context.view);
        button.setAttribute('aria-checked', String(isChecked));
        button.setAttribute('aria-disabled', String(!isToolEnabled(id, context)));
        button.title = formatToolTitle(id, context);
        button.tabIndex = isChecked ? 0 : -1;
      });
      strip.querySelector<HTMLElement>('.tool-separator')!.hidden = !isToolShown('play', context.view);
    },
  };
};
