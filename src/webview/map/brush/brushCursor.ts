import { drapePolyline } from '../../../game/terrain/drapedLines';
import { createOverlayPass } from '../overlayPass';
import type { OverlayLine, OverlayPicture } from '../overlayPass';
import type { TerrainScene } from '../terrainScene';

export interface BrushCursor {
  centre: readonly [number, number];
  radius: number;
  inner: number;
  shape: 'circle' | 'square';
  isInverted: boolean;
  drag?: { from: readonly [number, number]; to: readonly [number, number]; isWarned: boolean };
  bands?: readonly number[];
}

const RIM = '#FFFFFF';
const INVERTED_RIM = '#FFB86C';
const WARNED = '#F14C4C';
const BAND = '#4FC1FF';
const CIRCLE_POINTS = 64;

const toRgba = (hex: string, alpha: number): [number, number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16) / 255,
  Number.parseInt(hex.slice(3, 5), 16) / 255,
  Number.parseInt(hex.slice(5, 7), 16) / 255,
  alpha,
];

export const listOutline = (centre: readonly [number, number], radius: number, shape: BrushCursor['shape']): [number, number][] => {
  const [x, y] = centre;

  if (shape === 'square') {
    return [
      [x - radius, y - radius],
      [x + radius, y - radius],
      [x + radius, y + radius],
      [x - radius, y + radius],
      [x - radius, y - radius],
    ];
  }
  return Array.from({ length: CIRCLE_POINTS + 1 }, (_, at) => {
    const angle = (at / CIRCLE_POINTS) * Math.PI * 2;

    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
  });
};

export const buildCursorPicture = (cursor: BrushCursor, groundHeight: (x: number, y: number) => number, ratio: number): OverlayPicture => {
  const rim = cursor.isInverted ? INVERTED_RIM : RIM;
  const lines: OverlayLine[] = [
    { points: drapePolyline(listOutline(cursor.centre, cursor.radius, cursor.shape), groundHeight, false), colour: toRgba(rim, 1), width: 2 * ratio },
  ];

  if (cursor.inner > 0.5 && cursor.inner < cursor.radius - 0.5) {
    lines.push({
      points: drapePolyline(listOutline(cursor.centre, cursor.inner, cursor.shape), groundHeight, false),
      colour: toRgba(rim, 0.55),
      width: 1.25 * ratio,
    });
  }
  for (const radius of cursor.bands ?? []) {
    lines.push({ points: drapePolyline(listOutline(cursor.centre, radius, cursor.shape), groundHeight, false), colour: toRgba(BAND, 0.85), width: 1.25 * ratio });
  }
  if (cursor.drag) {
    lines.push({
      points: drapePolyline([cursor.drag.from, cursor.drag.to], groundHeight, false),
      colour: toRgba(cursor.drag.isWarned ? WARNED : rim, 1),
      width: 3 * ratio,
    });
  }
  return { lines, shapes: [], halo: [0, 0, 0, 0.6] };
};

export const paintCursor2d = (context: CanvasRenderingContext2D, cursor: BrushCursor, project: (x: number, y: number) => [number, number]): void => {
  const rim = cursor.isInverted ? INVERTED_RIM : RIM;
  const trace = (points: [number, number][]) => {
    context.beginPath();
    points.forEach(([x, y], at) => {
      const [px, py] = project(x, y);

      if (at) {
        context.lineTo(px, py);
      } else {
        context.moveTo(px, py);
      }
    });
  };

  context.save();
  trace(listOutline(cursor.centre, cursor.radius, cursor.shape));
  context.strokeStyle = 'rgba(0, 0, 0, 0.6)';
  context.lineWidth = 4;
  context.stroke();
  context.strokeStyle = rim;
  context.lineWidth = 2;
  context.stroke();
  if (cursor.inner > 0.5 && cursor.inner < cursor.radius - 0.5) {
    trace(listOutline(cursor.centre, cursor.inner, cursor.shape));
    context.globalAlpha = 0.55;
    context.lineWidth = 1;
    context.stroke();
    context.globalAlpha = 1;
  }
  for (const radius of cursor.bands ?? []) {
    trace(listOutline(cursor.centre, radius, cursor.shape));
    context.strokeStyle = BAND;
    context.lineWidth = 1.25;
    context.stroke();
  }
  if (cursor.drag) {
    trace([[...cursor.drag.from] as [number, number], [...cursor.drag.to] as [number, number]]);
    context.strokeStyle = cursor.drag.isWarned ? WARNED : rim;
    context.lineWidth = 3;
    context.stroke();
  }
  context.restore();
};

export const attachCursorPass = (scene: TerrainScene, getCursor: () => BrushCursor | undefined): (() => void) => {
  if (!scene.gl) {
    return () => {};
  }

  const pass = createOverlayPass(scene.gl);
  const groundHeight = (x: number, y: number) => scene.getSurfaceHeight(x, y);
  let drawn = 0;

  const remove = scene.addPass({
    drawTransparent(frame) {
      const cursor = getCursor();

      if (frame.isMirror || !cursor) {
        return;
      }
      pass.setPicture(`${JSON.stringify(cursor)}|${drawn++}`, () => buildCursorPicture(cursor, groundHeight, window.devicePixelRatio || 1));
      pass.drawTransparent(frame);
    },
    dispose: (gl) => pass.dispose(gl),
  });

  return remove;
};
