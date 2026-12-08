import type { Vec3 } from '../../../game/terrain/terrainLighting';
import { createOverlayPass } from '../overlayPass';
import type { OverlayLine, OverlayPicture, OverlayShape } from '../overlayPass';
import type { TerrainScene } from '../terrainScene';

export interface GhostMarker {
  x: number;
  y: number;
  radius: number;
  row: number | undefined;
}

export interface ScatterGhost {
  markers: readonly GhostMarker[];
  outline?: readonly (readonly [number, number])[];
  version: number;
}

const OUTLINE: readonly [number, number, number] = [1, 0.85, 0.2];

const ROW_COLOURS: readonly (readonly [number, number, number])[] = [
  [0.45, 0.83, 0.4],
  [0.3, 0.65, 1],
  [0.98, 0.8, 0.3],
  [0.75, 0.55, 1],
  [0.3, 0.85, 0.8],
  [1, 0.6, 0.35],
];
const ERASED: readonly [number, number, number] = [0.95, 0.3, 0.3];
const MARKER_SIDES = 6;
const LEAST_RADIUS = 3;

const toCss = (marker: GhostMarker, alpha: number): string => {
  const [r, g, b] = marker.row === undefined ? ERASED : ROW_COLOURS[marker.row % ROW_COLOURS.length];

  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
};

const buildOutlineLine = (outline: readonly (readonly [number, number])[], groundHeight: (x: number, y: number) => number): OverlayLine => {
  const points: Vec3[] = [];

  outline.forEach(([x, y], at) => {
    const [nx, ny] = outline[(at + 1) % outline.length];
    const steps = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) / OUTLINE_STEP));

    for (let step = 0; step < steps; step++) {
      const px = x + ((nx - x) * step) / steps;
      const py = y + ((ny - y) * step) / steps;

      points.push([px, py, groundHeight(px, py) + 1]);
    }
  });
  points.push(points[0]);
  return { points, colour: [...OUTLINE, 1], width: 2 };
};

const OUTLINE_STEP = 10;

export const buildGhostPicture = (ghost: ScatterGhost, groundHeight: (x: number, y: number) => number): OverlayPicture => {
  const shapes: OverlayShape[] = [];
  const byColour = new Map<number | undefined, Vec3[]>();

  for (const marker of ghost.markers) {
    const key = marker.row === undefined ? undefined : marker.row % ROW_COLOURS.length;
    const points = byColour.get(key) ?? [];
    const radius = Math.max(marker.radius, LEAST_RADIUS);
    const z = groundHeight(marker.x, marker.y) + 0.5;
    const centre: Vec3 = [marker.x, marker.y, z];

    for (let side = 0; side < MARKER_SIDES; side++) {
      const a = (side / MARKER_SIDES) * Math.PI * 2;
      const b = ((side + 1) / MARKER_SIDES) * Math.PI * 2;

      points.push(centre, [marker.x + Math.cos(a) * radius, marker.y + Math.sin(a) * radius, z], [marker.x + Math.cos(b) * radius, marker.y + Math.sin(b) * radius, z]);
    }
    byColour.set(key, points);
  }
  for (const [key, points] of byColour) {
    const [r, g, b] = key === undefined ? ERASED : ROW_COLOURS[key];

    shapes.push({ points, colour: [r, g, b, 0.85] });
  }
  return { lines: ghost.outline ? [buildOutlineLine(ghost.outline, groundHeight)] : [], shapes, halo: [0, 0, 0, 0.6] };
};

export const paintGhost2d = (
  context: CanvasRenderingContext2D,
  ghost: ScatterGhost,
  project: (x: number, y: number) => [number, number],
  pixelsPerUnit: number,
): void => {
  context.save();
  if (ghost.outline?.length) {
    context.beginPath();
    ghost.outline.forEach(([x, y], at) => (at ? context.lineTo(...project(x, y)) : context.moveTo(...project(x, y))));
    context.closePath();
    context.setLineDash([6, 4]);
    context.lineWidth = 2;
    context.strokeStyle = `rgb(${OUTLINE.map((channel) => Math.round(channel * 255)).join(', ')})`;
    context.stroke();
    context.setLineDash([]);
  }
  for (const marker of ghost.markers) {
    const [px, py] = project(marker.x, marker.y);

    context.beginPath();
    context.arc(px, py, Math.max(Math.max(marker.radius, LEAST_RADIUS) * pixelsPerUnit, 1.5), 0, Math.PI * 2);
    context.fillStyle = toCss(marker, 0.85);
    context.fill();
  }
  context.restore();
};

export const attachGhostPass = (scene: TerrainScene, getGhost: () => ScatterGhost | undefined): (() => void) => {
  if (!scene.gl) {
    return () => {};
  }

  const pass = createOverlayPass(scene.gl);
  const groundHeight = (x: number, y: number) => scene.getSurfaceHeight(x, y);

  return scene.addPass({
    drawTransparent(frame) {
      const ghost = getGhost();

      if (frame.isMirror || (!ghost?.markers.length && !ghost?.outline)) {
        return;
      }
      pass.setPicture(String(ghost.version), () => buildGhostPicture(ghost, groundHeight));
      pass.drawTransparent(frame);
    },
    dispose: (gl) => pass.dispose(gl),
  });
};
