import { CELL_SIZE, type TerrainSource } from './terrainChunk';
import type { Vec3 } from './terrainLighting';

const MAX_INDEX = 65535;

const NORMAL_PROBE_CELLS = 0.5;

type HeightSource = Pick<TerrainSource, 'width' | 'height' | 'border' | 'samples' | 'verticalScale'>;

const floorIndex = (value: number, limit: number): number | undefined => {
  if (!Number.isFinite(value) || value < 0) {
    return undefined;
  }

  const floored = Math.floor(value);

  return floored < MAX_INDEX && floored < limit ? floored : undefined;
};

const readCell = (source: HeightSource, x: number, y: number) => {
  const gridX = x / CELL_SIZE + source.border;
  const gridY = y / CELL_SIZE + source.border;
  const x0 = floorIndex(gridX, source.width);
  const y0 = floorIndex(gridY, source.height);

  if (x0 === undefined || y0 === undefined) {
    return undefined;
  }

  const x1 = Math.min(x0 + 1, source.width - 1);
  const y1 = Math.min(y0 + 1, source.height - 1);
  const at = (column: number, row: number) => Number(source.samples[row * source.width + column] ?? 0);

  return {
    fx: gridX - x0,
    fy: gridY - y0,
    h00: at(x0, y0),
    h10: at(x1, y0),
    h01: at(x0, y1),
    h11: at(x1, y1),
  };
};

const finiteScale = (scale: number) => (Number.isFinite(scale) ? scale : 0);

export const getSurfaceHeight = (source: HeightSource, x: number, y: number): number | undefined => {
  const cell = readCell(source, x, y);

  if (!cell) {
    return undefined;
  }

  const { fx, fy, h00, h10, h01, h11 } = cell;
  const height = fx >= fy ? h00 + fx * (h10 - h00) + fy * (h11 - h10) : h00 + fy * (h01 - h00) + fx * (h11 - h01);

  return height * finiteScale(source.verticalScale);
};

export const getMaxCellHeight = (source: HeightSource, x: number, y: number): number | undefined => {
  const cell = readCell(source, x, y);

  return cell && Math.max(cell.h00, cell.h10, cell.h01, cell.h11) * finiteScale(source.verticalScale);
};

export const getSurfaceNormal = (source: HeightSource, x: number, y: number): Vec3 | undefined => {
  const centre = getSurfaceHeight(source, x, y);

  if (centre === undefined) {
    return undefined;
  }

  const span = CELL_SIZE * NORMAL_PROBE_CELLS;
  const probe = (dx: number, dy: number) => getSurfaceHeight(source, x + dx, y + dy) ?? centre;
  const slopeX = (probe(span, 0) - probe(-span, 0)) / (span + span);
  const slopeY = (probe(0, span) - probe(0, -span)) / (span + span);
  const length = Math.hypot(slopeX, slopeY, 1);
  const normal: Vec3 = [-slopeX / length, -slopeY / length, 1 / length];

  return normal.every(Number.isFinite) ? normal : undefined;
};
