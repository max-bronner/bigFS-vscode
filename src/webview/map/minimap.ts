import { element } from '../shared/element';
import { projectToCanvas, unprojectFromCanvas } from './mapModel';
import { state } from './state';
import type { TerrainScene } from './terrainScene';
import { l10n } from '../../core/l10n';

export const MINIMAP_SIZE = 160;

export interface Minimap {
  attach(scene: TerrainScene): void;
  detach(): void;
  invalidate(): void;
}

export const getMinimapSize = (width: number, height: number): [number, number] => {
  const scale = MINIMAP_SIZE / Math.max(width, height, 1);

  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
};

export const createMinimap = (): Minimap => {
  const canvas = element('canvas', undefined, 'minimap');
  let scene: TerrainScene | undefined;
  let removePass: (() => void) | undefined;
  let drawnKey = '';
  let pointer: number | undefined;

  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', l10n.t('Minimap: click to move the camera there'));
  canvas.title = l10n.t('Minimap · click or drag to move the camera');
  canvas.hidden = true;

  const paint = () => {
    const heights = state.heights;
    const relief = state.relief;

    if (!scene || !heights || !relief) {
      return;
    }

    const view = scene.getView();
    const key = `${view.focus[0]}|${view.focus[1]}|${view.yaw}|${view.distance}|${relief.surface.width}`;

    if (key === drawnKey) {
      return;
    }
    drawnKey = key;

    const ratio = window.devicePixelRatio || 1;
    const [width, height] = getMinimapSize(heights.width, heights.height);

    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);

    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }
    context.imageSmoothingEnabled = true;
    context.drawImage(relief.surface, 0, 0, canvas.width, canvas.height);

    const [x, y] = projectToCanvas(heights, canvas, view.focus[0], view.focus[1]);
    const reach = Math.min(MINIMAP_SIZE * 0.2 * ratio, Math.max(6 * ratio, (view.distance / 10) * (canvas.width / heights.width)));
    const facing = -view.yaw - Math.PI / 2;

    context.strokeStyle = '#fff';
    context.fillStyle = 'rgba(255, 255, 255, 0.25)';
    context.lineWidth = 1.5 * ratio;
    context.beginPath();
    context.moveTo(x, y);
    context.arc(x, y, reach, facing - 0.5, facing + 0.5);
    context.closePath();
    context.fill();
    context.stroke();
    context.beginPath();
    context.arc(x, y, 3 * ratio, 0, Math.PI * 2);
    context.fillStyle = '#fff';
    context.fill();
  };

  const moveCamera = (event: PointerEvent) => {
    const heights = state.heights;

    if (!scene || !heights) {
      return;
    }

    const box = canvas.getBoundingClientRect();
    const [x, y] = unprojectFromCanvas(
      heights,
      { width: box.width, height: box.height },
      event.clientX - box.left,
      event.clientY - box.top,
    );

    scene.setView({ ...scene.getView(), focus: scene.getGroundPoint(x, y) });
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    pointer = event.pointerId;
    canvas.setPointerCapture?.(event.pointerId);
    moveCamera(event);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId === pointer) {
      moveCamera(event);
    }
  });
  canvas.addEventListener('pointerup', () => {
    pointer = undefined;
  });

  return {
    attach(next) {
      scene = next;
      drawnKey = '';
      next.canvas.parentElement?.append(canvas);
      canvas.hidden = false;
      removePass = next.addPass({
        drawTransparent(frame) {
          if (!frame.isMirror) {
            paint();
          }
        },
      });
    },
    detach() {
      removePass?.();
      removePass = undefined;
      canvas.hidden = true;
      canvas.remove();
      scene = undefined;
    },
    invalidate() {
      drawnKey = '';
      scene?.requestDraw();
    },
  };
};
