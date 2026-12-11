import type { TerrainSource } from '../terrain/terrainChunk';
import { EDGE_ENDS, createHardEdgeReader } from '../terrain/hardEdges';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { getCellCentre } from './findUnreachableGround';
import { groupCells } from './groupCells';
import { l10n } from '../../core/l10n';

export const MAX_LISTED_SEAMS = 200;

const WARNING_CELLS = 20;

type Textures = NonNullable<TerrainSource['textures']>;

export interface HardSeams extends DebugCheckResult {
  id: 'seams';
  cells: Uint8Array;
  edgeCount: number;
  cornerCount: number;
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
    return { id: 'seams', findings: [], cells, edgeCount: 0, cornerCount: 0 };
  }
  const playable = boundaries.filter(([x, y]) => x > 0 && y > 0);
  const isPlayable = (column: number, row: number) =>
    !playable.length || playable.some(([x, y]) => column >= border && row >= border && column < border + x && row < border + y);
  const reader = createHardEdgeReader(textures, width, (at) => {
    const column = at % width;
    const row = Math.floor(at / width);

    return column < columns && row < rows && isPlayable(column, row);
  });
  const pairs = new Map<number, [number, number]>();
  let edgeCount = 0;
  let cornerCount = 0;
  const visit = (a: number, side: 'east' | 'north', cellA: number, cellB: number) => {
    const ends = reader.getHardEnds(a, side);

    if (!ends) {
      return;
    }

    const [corner, otherCorner] = EDGE_ENDS[side][ends & 1 ? 0 : 1];
    const typeA = reader.getShownType(a, corner);
    const typeB = reader.getShownType(side === 'east' ? a + 1 : a + width, otherCorner);

    if (ends === 3) {
      edgeCount++;
    } else {
      cornerCount++;
    }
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
        visit(at, 'east', cell, cell + 1);
      }
      if (row + 1 < rows) {
        visit(at, 'north', cell, cell + columns);
      }
    }
  }
  const findings = groupCells(cells, columns, rows)
    .slice(0, MAX_LISTED_SEAMS)
    .map((group): DebugFinding => {
      const [a, b] = pairs.get(group.centre) ?? [0, 0];

      return {
        severity: group.count >= WARNING_CELLS ? 'warning' : 'note',
        message: l10n.t('Hard texture edge, {0} cells: {1} against {2} with no fade between', group.count, textures.textureClasses[a]?.name ?? '?', textures.textureClasses[b]?.name ?? '?'),
        at: getCellCentre({ columns, border }, group.centre),
      };
    });

  return { id: 'seams', findings, cells, edgeCount, cornerCount };
};
