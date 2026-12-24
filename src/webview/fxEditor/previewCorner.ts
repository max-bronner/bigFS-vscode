import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { followPointer } from '../shared/followPointer';
import { editorSettings } from './page';

const WIDTH_LIMITS = [200, 900] as const;
const HEIGHT_LIMITS = [140, 700] as const;

const CORNER_GAP = 12;

const clamp = (value: number, [low, high]: readonly [number, number]) => Math.round(Math.max(low, Math.min(high, value)));

export const createPreviewCorner = (
  body: HTMLElement,
  previewColumn: HTMLElement,
  onCover: (covered: { width: number; height: number }) => void,
  onToggle: () => void,
) => {
  const dock = element('button', undefined, 'fx-dock');
  const grip = element('div', undefined, 'fx-corner-grip');
  let isNodes = false;

  dock.type = 'button';
  grip.title = l10n.t('Drag to resize the corner view');
  previewColumn.append(dock, grip);

  const place = () => {
    const isCorner = isNodes && editorSettings.values.previewCorner;
    const { cornerWidth, cornerHeight } = editorSettings.values;

    body.classList.toggle('nodes', isNodes);
    body.classList.toggle('preview-corner', isCorner);
    body.style.setProperty('--corner-width', `${cornerWidth}px`);
    body.style.setProperty('--corner-height', `${cornerHeight}px`);
    dock.hidden = !isNodes;
    dock.textContent = isCorner ? '⇲' : '⇱';
    dock.title = isCorner ? l10n.t('Dock the preview in its own column') : l10n.t('Float the preview in a corner of the plane');
    dock.setAttribute('aria-label', dock.title);
    onCover(isCorner ? { width: previewColumn.offsetWidth + CORNER_GAP, height: previewColumn.offsetTop + previewColumn.offsetHeight } : { width: 0, height: 0 });
  };

  new ResizeObserver(() => place()).observe(body);
  dock.addEventListener('click', () => {
    editorSettings.set('previewCorner', !editorSettings.values.previewCorner);
    place();
    onToggle();
  });
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const start = { x: event.clientX, y: event.clientY, width: previewColumn.offsetWidth, height: previewColumn.offsetHeight };
    const sizeAt = (at: PointerEvent) => ({
      width: clamp(start.width + start.x - at.clientX, WIDTH_LIMITS),
      height: clamp(start.height + at.clientY - start.y, HEIGHT_LIMITS),
    });

    followPointer(
      (moved) => {
        const { width, height } = sizeAt(moved);

        body.style.setProperty('--corner-width', `${width}px`);
        body.style.setProperty('--corner-height', `${height}px`);
      },
      (ended, isCancelled) => {
        if (!isCancelled) {
          const { width, height } = sizeAt(ended);

          editorSettings.set('cornerWidth', width);
          editorSettings.set('cornerHeight', height);
        }
        place();
      },
    );
  });

  return {
    showMode(isNodesMode: boolean) {
      isNodes = isNodesMode;
      place();
    },
  };
};
