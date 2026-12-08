import { isInsidePolygon } from '../../formats/map/mapGround';
import { CELL_SIZE, getSurfaceHeight, type TerrainSource } from '../terrain/terrainChunk';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';

export const EDGE_DROP = 2;

const SAMPLE_STEP = 2.5;

const SPECK_CELLS = 4;

const SHORTEST_LISTED = 10;

const WARNING_LENGTH = 40;
const WARNING_DROP = 8;

export interface CheckedWater {
  name: string;
  height: number;
  points: readonly [number, number][];
}

export interface WaterEdges extends DebugCheckResult {
  id: 'waterEdges';
  lines: number[];
}

type HeightSource = Pick<TerrainSource, 'width' | 'height' | 'border' | 'samples' | 'verticalScale'>;

const nameLake = (lake: CheckedWater, index: number) => lake.name || l10n.t('Lake {0}', index + 1);

const countWetCells = (lake: CheckedWater, source: HeightSource): number => {
  const xs = lake.points.map(([x]) => x);
  const ys = lake.points.map(([, y]) => y);
  const low = (value: number) => Math.floor(value / CELL_SIZE) * CELL_SIZE + CELL_SIZE / 2;
  let count = 0;
  const minX = Math.max(low(Math.min(...xs)), -source.border * CELL_SIZE);
  const minY = Math.max(low(Math.min(...ys)), -source.border * CELL_SIZE);
  const maxX = Math.min(Math.max(...xs), (source.width - 1 - source.border) * CELL_SIZE);
  const maxY = Math.min(Math.max(...ys), (source.height - 1 - source.border) * CELL_SIZE);

  for (let y = minY; y <= maxY && count < SPECK_CELLS; y += CELL_SIZE) {
    for (let x = minX; x <= maxX && count < SPECK_CELLS; x += CELL_SIZE) {
      if (isInsidePolygon(xs, ys, x, y) && getSurfaceHeight(source as TerrainSource, x, y) < lake.height) {
        count++;
      }
    }
  }
  return count;
};

export const findWaterEdges = (water: readonly CheckedWater[], source: HeightSource): WaterEdges => {
  const lines: number[] = [];
  const findings: DebugFinding[] = [];
  const mapLow = [-source.border * CELL_SIZE, -source.border * CELL_SIZE];
  const mapHigh = [(source.width - 1 - source.border) * CELL_SIZE, (source.height - 1 - source.border) * CELL_SIZE];
  const isOnMap = (x: number, y: number) => x >= mapLow[0] && y >= mapLow[1] && x <= mapHigh[0] && y <= mapHigh[1];
  const corners = water.map((lake) => ({ xs: lake.points.map(([x]) => x), ys: lake.points.map(([, y]) => y) }));
  const isUnderOtherWater = (index: number, x: number, y: number, normalX: number, normalY: number) =>
    water.some(
      (other, at) =>
        at !== index &&
        other.height >= water[index].height - EDGE_DROP &&
        (isInsidePolygon(corners[at].xs, corners[at].ys, x + normalX, y + normalY) || isInsidePolygon(corners[at].xs, corners[at].ys, x - normalX, y - normalY)),
    );

  water.forEach((lake, index) => {
    const points = lake.points;

    if (points.length < 3 || !Number.isFinite(lake.height) || source.width < 2 || source.height < 2) {
      return;
    }
    const wet = countWetCells(lake, source);

    if (wet < SPECK_CELLS) {
      const [x, y] = points[0];

      findings.push({
        severity: 'note',
        message: wet ? l10n.t('{0} shows water over only {1}', nameLake(lake, index), formatCount(wet, l10n.t('cell'), l10n.t('cells'))) : l10n.t('{0} lies wholly under the ground', nameLake(lake, index)),
        at: [x, y],
      });
      return;
    }
    let longest: { length: number; drop: number; at: [number, number] } | undefined;
    let total = 0;

    for (let edge = 0; edge < points.length; edge++) {
      const [ax, ay] = points[edge];
      const [bx, by] = points[(edge + 1) % points.length];
      const length = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
      const normalX = length ? -(by - ay) / length : 0;
      const normalY = length ? (bx - ax) / length : 0;
      let runStart = -1;
      let runDrop = 0;
      const closeRun = (end: number) => {
        const from = runStart / steps;
        const to = end / steps;
        const runLength = (to - from) * length;
        const x1 = ax + (bx - ax) * from;
        const y1 = ay + (by - ay) * from;
        const x2 = ax + (bx - ax) * to;
        const y2 = ay + (by - ay) * to;

        lines.push(x1, y1, x2, y2);
        total += runLength;
        if (!longest || runLength > longest.length) {
          longest = { length: runLength, drop: runDrop, at: [(x1 + x2) / 2, (y1 + y2) / 2] };
        }
        runStart = -1;
        runDrop = 0;
      };

      for (let step = 0; step <= steps; step++) {
        const x = ax + ((bx - ax) * step) / steps;
        const y = ay + ((by - ay) * step) / steps;
        const drop = isOnMap(x, y) ? lake.height - getSurfaceHeight(source as TerrainSource, x, y) : 0;

        if (drop > EDGE_DROP && !isUnderOtherWater(index, x, y, normalX, normalY)) {
          runStart = runStart < 0 ? Math.max(0, step - 0.5) : runStart;
          runDrop = Math.max(runDrop, drop);
        } else if (runStart >= 0) {
          closeRun(step - 0.5);
        }
      }
      if (runStart >= 0) {
        closeRun(steps);
      }
    }
    if (longest && total >= SHORTEST_LISTED) {
      findings.push({
        severity: total >= WARNING_LENGTH || longest.drop >= WARNING_DROP ? 'warning' : 'note',
        message: l10n.t('{0}: {1} units of its edge stand over lower ground, up to {2} above it, so the water\'s border shows', nameLake(lake, index), Math.round(total), Math.round(longest.drop)),
        at: longest.at,
      });
    }
  });
  return { id: 'waterEdges', findings, lines };
};
