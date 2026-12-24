import { followPointer } from '../followPointer';
import { drawMinimap } from './minimap';
import type { MinimapBox } from './minimap';
import type { Plane } from './plane';

export interface MinimapView {
  measure(): void;
  schedule(): void;
  readThemeAgain(): void;
}

export const createMinimapView = (
  canvas: HTMLCanvasElement,
  plane: Pick<Plane, 'getVisibleBounds' | 'centreOn'>,
  listBoxes: () => readonly MinimapBox[],
  canDraw: () => boolean,
  beforeDraw?: () => void,
): MinimapView => {
  let frame = 0;
  let size = { width: 0, height: 0 };
  let frameColour: string | undefined;
  let mapToPlane: ReturnType<typeof drawMinimap> | undefined;

  canvas.addEventListener('pointerdown', (event) => {
    event.stopPropagation();

    const centre = (at: PointerEvent) => {
      const box = canvas.getBoundingClientRect();

      if (mapToPlane) {
        plane.centreOn(mapToPlane(at.clientX - box.left, at.clientY - box.top));
      }
    };

    centre(event);
    followPointer(centre, () => undefined);
  });

  return {
    measure: () => {
      size = { width: canvas.clientWidth, height: canvas.clientHeight };
    },
    readThemeAgain: () => {
      frameColour = undefined;
    },
    schedule: () => {
      if (frame || !canDraw()) {
        return;
      }
      beforeDraw?.();
      frame = requestAnimationFrame(() => {
        frame = 0;
        frameColour ??= getComputedStyle(document.body).getPropertyValue('--vscode-focusBorder').trim() || '#3794ff';
        mapToPlane = drawMinimap(canvas, size, listBoxes(), plane.getVisibleBounds(), frameColour);
      });
    },
  };
};
