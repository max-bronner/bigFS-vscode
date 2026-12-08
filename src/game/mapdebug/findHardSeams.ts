import type { TerrainSource } from '../terrain/terrainChunk';
import { getCellBlend, getCornerRamp } from '../terrain/cellBlend';
import { createTileLayout } from '../terrain/tileLayout';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { getCellCentre } from './findUnreachableGround';
import { groupCells } from './groupCells';
import { l10n } from '../../core/l10n';

export const MAX_LISTED_SEAMS = 200;

const WARNING_CELLS = 20;

const EAST = 0b1010;
const WEST = 0b0101;
const NORTH = 0b1100;
const SOUTH = 0b0011;

type Textures = NonNullable<TerrainSource['textures']>;

export interface HardSeams extends DebugCheckResult {
  id: 'seams';
  cells: Uint8Array;
  edgeCount: number;
}

export interface SeamGrid {
  width: number;
  height: number;
  border: number;
  boundaries: readonly (readonly [number, number])[];
}

export const findHardSeams = ({ width, height, border, boundaries }: SeamGrid, textures: Textures | undefined): HardSeams => {
  const columns = Math.max(0, width - 1);
  const rows = Math.max(0, height - 1);
  const cells = new Uint8Array(columns * rows);

  if (!textures || textures.tiles.length < width * height) {
    return { id: 'seams', findings: [], cells, edgeCount: 0 };
  }
  const layout = createTileLayout(textures.textureClasses);
  const names = textures.textureClasses.map((entry) => entry.name.toLowerCase());
  const typeIds = names.map((name) => names.indexOf(name));
  const types = new Int32Array(width * height).fill(-1);
  const playable = boundaries.filter(([x, y]) => x > 0 && y > 0);
  const isPlayable = (column: number, row: number) =>
    !playable.length || playable.some(([x, y]) => column >= border && row >= border && column < border + x && row < border + y);

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!isPlayable(column, row)) {
        continue;
      }
      const at = row * width + column;
      const tile = layout.getCell(Number(textures.tiles[at]));

      if (tile && !Number(textures.cliffs[at] ?? 0)) {
        types[at] = typeIds[tile.textureClass];
      }
    }
  }
  const recordTypes = textures.blendRecords.map((_, at) => {
    const blend = getCellBlend(layout, textures.blendRecords, at + 1);

    return blend ? typeIds[blend.tile.textureClass] : -1;
  });
  const recordCorners = textures.blendRecords.map((record) => getCornerRamp(record).reduce((mask, value, corner) => (value >= 1 ? mask | (1 << corner) : mask), 0));
  const isFadedIn = (at: number, type: number, corners: number) => {
    for (const index of [Number(textures.blends[at] ?? 0), Number(textures.extraBlends[at] ?? 0)]) {
      if (index && recordTypes[index - 1] === type && recordCorners[index - 1] & corners) {
        return true;
      }
    }
    return false;
  };
  const pairs = new Map<number, [number, number]>();
  let edgeCount = 0;
  const visit = (a: number, b: number, cellA: number, cellB: number, cornersA: number, cornersB: number) => {
    const typeA = types[a];
    const typeB = types[b];

    if (typeA < 0 || typeB < 0 || typeA === typeB || isFadedIn(a, typeB, cornersA) || isFadedIn(b, typeA, cornersB)) {
      return;
    }
    edgeCount++;
    for (const cell of [cellA, cellB]) {
      if (!cells[cell]) {
        cells[cell] = 1;
        pairs.set(cell, [Math.min(typeA, typeB), Math.max(typeA, typeB)]);
      }
    }
  };

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const at = row * width + column;
      const cell = row * columns + column;

      if (column + 1 < columns) {
        visit(at, at + 1, cell, cell + 1, EAST, WEST);
      }
      if (row + 1 < rows) {
        visit(at, at + width, cell, cell + columns, NORTH, SOUTH);
      }
    }
  }
  const findings = groupCells(cells, columns, rows)
    .slice(0, MAX_LISTED_SEAMS)
    .map((group): DebugFinding => {
      const [a, b] = pairs.get(group.centre) ?? [0, 0];

      return {
        severity: group.count >= WARNING_CELLS ? 'warning' : 'note',
        message: l10n.t('Hard texture edge, {0} cells: {1} against {2} with no blend', group.count, textures.textureClasses[a]?.name ?? '?', textures.textureClasses[b]?.name ?? '?'),
        at: getCellCentre({ columns, border }, group.centre),
      };
    });

  return { id: 'seams', findings, cells, edgeCount };
};
