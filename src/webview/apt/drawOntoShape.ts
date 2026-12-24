import { fitRunTo, getRunBounds } from '../../formats/apt/aptGeometry';
import type { Rgba, RuRun } from '../../formats/apt/aptGeometry';
import type { Rect } from '../../formats/apt/aptMovie';
import { triangulatePolygon } from '../../game/terrain/triangulatePolygon';

export type DrawFill =
  | { kind: 'run'; run: number }
  | { kind: 'colour'; colour: Rgba }
  | { kind: 'image'; image: number; box: Rect };

export type DrawLine = { kind: 'run'; run: number } | { kind: 'colour'; colour: Rgba; width: number };

export interface DrawnRuns {
  runs: RuRun[];
  run: number;
}

type Point = readonly [number, number];

export const drawPolygon = (runs: readonly RuRun[], points: readonly [number, number][], fill: DrawFill): DrawnRuns | undefined => {
  const triangles = triangulatePolygon(points).flatMap((triangle) => triangle.flatMap((index) => points[index]));

  if (!triangles.length) {
    return undefined;
  }
  if (fill.kind === 'run') {
    return {
      runs: runs.map((run, index) => (index === fill.run ? { ...run, triangles: [...run.triangles, ...triangles] } : run)),
      run: fill.run,
    };
  }

  const solid: RuRun = {
    style: { kind: 'solid', color: fill.kind === 'colour' ? fill.colour : [255, 255, 255, 255] },
    triangles,
    lines: [],
  };

  return { runs: [...runs, fill.kind === 'image' ? fitRunTo(solid, fill.image, fill.box) : solid], run: runs.length };
};

export const drawLines = (runs: readonly RuRun[], points: readonly Point[], line: DrawLine): DrawnRuns | undefined => {
  const lines = points.slice(1).flatMap((point, index) => [...points[index], ...point]);

  if (!lines.length) {
    return undefined;
  }
  return line.kind === 'run'
    ? { runs: runs.map((run, index) => (index === line.run ? { ...run, lines: [...run.lines, ...lines] } : run)), run: line.run }
    : { runs: [...runs, { style: { kind: 'line', width: line.width, color: line.colour }, triangles: [], lines }], run: runs.length };
};

const isInTriangle = ([px, py]: Point, t: readonly number[]): boolean => {
  const sides = [0, 2, 4].map((at) => {
    const [ax, ay, bx, by] = [t[at], t[at + 1], t[(at + 2) % 6], t[(at + 3) % 6]];

    return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  });

  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
};

const getDistanceToLine = ([px, py]: Point, [ax, ay, bx, by]: readonly number[]): number => {
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  const along = length ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length)) : 0;

  return Math.hypot(px - ax - along * (bx - ax), py - ay - along * (by - ay));
};

export const eraseAt = (runs: readonly RuRun[], point: Point, reach: number): RuRun[] | undefined => {
  for (let index = runs.length - 1; index >= 0; index--) {
    const run = runs[index];
    const width = run.style.kind === 'line' ? run.style.width : 0;

    for (const [list, size, isAt] of [
      ['lines', 4, (each: number[]) => getDistanceToLine(point, each) <= width / 2 + reach],
      ['triangles', 6, (each: number[]) => isInTriangle(point, each)],
    ] as const) {
      for (let at = run[list].length - size; at >= 0; at -= size) {
        if (isAt(run[list].slice(at, at + size))) {
          const left = { ...run, [list]: run[list].filter((_, slot) => slot < at || slot >= at + size) };

          return runs.flatMap((each, other) => (other !== index ? [each] : left.triangles.length || left.lines.length ? [left] : []));
        }
      }
    }
  }
  return undefined;
};

export const makeSolid = (run: RuRun): RuRun => ({ ...run, style: { kind: 'solid', color: run.style.color } });

export const getDrawingRoom = (runs: RuRun[]): Rect => {
  const [left, top, right, bottom] = getRunBounds(runs) ?? [0, 0, 100, 100];
  const margin = Math.max(20, (right - left) / 2, (bottom - top) / 2);

  return [left - margin, top - margin, right + margin, bottom + margin];
};
