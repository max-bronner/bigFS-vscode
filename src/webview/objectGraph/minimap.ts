import type { Point } from '../../game/objects/objectGraphLayout';
import type { PlaneBounds } from './plane';

export interface MinimapBox extends Point {
  width: number;
  height: number;
  color: string;
}

export const drawMinimap = (
  canvas: HTMLCanvasElement,
  { width, height }: { width: number; height: number },
  boxes: readonly MinimapBox[],
  visible: PlaneBounds,
  frame: string,
): ((x: number, y: number) => Point) => {
  const context = canvas.getContext('2d');
  const scale = window.devicePixelRatio || 1;

  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }

  const bounds = boxes.reduce(
    (all, box) => ({
      minX: Math.min(all.minX, box.x),
      minY: Math.min(all.minY, box.y),
      maxX: Math.max(all.maxX, box.x + box.width),
      maxY: Math.max(all.maxY, box.y + box.height),
    }),
    { minX: visible.minX, minY: visible.minY, maxX: visible.maxX, maxY: visible.maxY },
  );
  const fit = Math.min(width / (bounds.maxX - bounds.minX || 1), height / (bounds.maxY - bounds.minY || 1));
  const toMap = (x: number, y: number) => [(x - bounds.minX) * fit, (y - bounds.minY) * fit];

  if (context) {
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const box of boxes) {
      const [x, y] = toMap(box.x, box.y);

      context.fillStyle = box.color;
      context.fillRect(x, y, Math.max(2, box.width * fit), Math.max(2, box.height * fit));
    }

    const [x, y] = toMap(visible.minX, visible.minY);

    context.strokeStyle = frame;
    context.lineWidth = 1.5;
    context.strokeRect(x, y, (visible.maxX - visible.minX) * fit, (visible.maxY - visible.minY) * fit);
  }
  return (x, y) => ({ x: x / fit + bounds.minX, y: y / fit + bounds.minY });
};
