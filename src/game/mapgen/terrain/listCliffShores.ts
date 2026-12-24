import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import type { PlanGrid } from '../plan/planGrid';
import { measureShoreField, outlineShores } from '../waterBodies';

export interface CliffShore {
  point: WorldPoint;
  normal: WorldPoint;
  height: number;
  turn: number;
}

const SPACING = 50;

const LEAST_RISE = 25;
const RISE_REACH = 60;

const LINE_REACH = 60;

const OPEN_REACH = 30;

const HEADING_REACH = 20;

const CORNER_REACH = 45;

const WALK_STEP = 5;

const readTurn = (walk: readonly WorldPoint[], at: number): number => {
  const reach = Math.round(CORNER_REACH / WALK_STEP);
  const [before, here, after] = [-reach, 0, reach].map((step) => walk[(at + step + walk.length * reach) % walk.length]);
  const turn = Math.atan2(after[1] - here[1], after[0] - here[0]) - Math.atan2(here[1] - before[1], here[0] - before[0]);

  return Math.round(Math.atan2(Math.sin(turn), Math.cos(turn)) * 100) / 100;
};

export const listCliffShores = (sea: Uint8Array, heights: Float32Array, surface: number, grid: Pick<PlanGrid, 'width' | 'height' | 'border' | 'toSample' | 'getEdgeDistance'>): CliffShore[] => {
  const { width, height } = grid;
  const shores: CliffShore[] = [];
  const readGround = ([x, y]: WorldPoint): number => {
    const [column, row] = grid.toSample(x, y);
    const c = Math.min(width - 1.001, Math.max(0, column));
    const r = Math.min(height - 1.001, Math.max(0, row));
    const at = Math.floor(r) * width + Math.floor(c);
    const [tx, ty] = [c % 1, r % 1];

    return (heights[at] * (1 - tx) + heights[at + 1] * tx) * (1 - ty) + (heights[at + width] * (1 - tx) + heights[at + width + 1] * tx) * ty;
  };

  for (const outline of outlineShores(measureShoreField(Uint8Array.from(sea, (value) => 1 - value), width, height), grid)) {
    const walk = outline.flatMap(([ax, ay], at): WorldPoint[] => {
      const [bx, by] = outline[(at + 1) % outline.length];
      const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / WALK_STEP));

      return Array.from({ length: steps }, (_, step): WorldPoint => [ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps]);
    });
    const heading = Math.round(HEADING_REACH / WALK_STEP);
    const spacing = Math.max(1, Math.round(SPACING / WALK_STEP));

    for (let at = 0; at + spacing / 2 < walk.length; at += spacing) {
      const [ax, ay] = walk[(at - heading + walk.length * heading) % walk.length];
      const [bx, by] = walk[(at + heading) % walk.length];
      const length = Math.hypot(bx - ax, by - ay);

      if (length < 1) {
        continue;
      }
      const normal: WorldPoint = [(by - ay) / length, (ax - bx) / length];
      const along = (distance: number): WorldPoint => [walk[at][0] + normal[0] * distance, walk[at][1] + normal[1] * distance];
      let line = LINE_REACH;

      while (line >= -LINE_REACH && readGround(along(line)) <= surface) {
        line -= CELL_SIZE / 5;
      }
      if (line < -LINE_REACH || line === LINE_REACH || readGround(along(line + OPEN_REACH)) >= surface) {
        continue;
      }
      let rise = 0;

      for (let inland = 0; inland <= RISE_REACH; inland += CELL_SIZE / 2) {
        rise = Math.max(rise, readGround(along(line - inland)) - surface);
      }
      const point = along(line);

      if (rise >= LEAST_RISE && grid.getEdgeDistance(...point) > 0) {
        shores.push({ point: [Math.round(point[0] * 10) / 10, Math.round(point[1] * 10) / 10], normal, height: Math.round(rise), turn: readTurn(walk, at) });
      }
    }
  }
  return shores;
};
