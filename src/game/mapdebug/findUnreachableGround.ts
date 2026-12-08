import { findStandingCell, labelRegions } from '../../formats/map/mapCheck';
import { CELL_SIZE, DEEP, isPassable, type MapGround } from '../../formats/map/mapGround';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { groupCells } from './groupCells';
import { l10n } from '../../core/l10n';

export const MAX_LISTED_REGIONS = 200;

export interface UnreachableGround extends DebugCheckResult {
  id: 'unreachable';
  cells: Uint8Array;
  cellCount: number;
  seed: 'starts' | 'middle' | 'largest';
}

const countCells = (count: number) => (count === 1 ? l10n.t('1 cell') : l10n.t('{0} cells', count.toLocaleString('en-US')));

const isCutByWater = (ground: MapGround, cells: Int32Array): boolean => {
  const { columns, rows, flags } = ground;

  for (const cell of cells) {
    const column = cell % columns;
    const row = (cell - column) / columns;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = column + dx;
        const r = row + dy;

        if (c >= 0 && r >= 0 && c < columns && r < rows && flags[r * columns + c] & DEEP) {
          return true;
        }
      }
    }
  }
  return false;
};

const findReachedRegions = (
  ground: MapGround,
  labels: Int32Array,
  starts: readonly (readonly [number, number])[],
): { reached: Set<number>; seed: UnreachableGround['seed'] } => {
  const fromStarts = new Set(starts.map(([x, y]) => findStandingCell(ground, x, y)).filter((cell) => cell >= 0 && labels[cell] > 0).map((cell) => labels[cell]));

  if (fromStarts.size) {
    return { reached: fromStarts, seed: 'starts' };
  }
  const [highX, highY] = ground.playable[0] ?? [(ground.columns - 2 * ground.border) * CELL_SIZE, (ground.rows - 2 * ground.border) * CELL_SIZE];
  const middle = findStandingCell(ground, highX / 2, highY / 2);

  if (middle >= 0 && labels[middle] > 0) {
    return { reached: new Set([labels[middle]]), seed: 'middle' };
  }
  const sizes = new Map<number, number>();

  for (const label of labels) {
    if (label) {
      sizes.set(label, (sizes.get(label) ?? 0) + 1);
    }
  }
  const largest = [...sizes].sort((a, b) => b[1] - a[1])[0];

  return { reached: new Set(largest ? [largest[0]] : []), seed: 'largest' };
};

export const getCellCentre = (ground: Pick<MapGround, 'columns' | 'border'>, cell: number): [number, number] => {
  const column = cell % ground.columns;
  const row = (cell - column) / ground.columns;

  return [(column - ground.border + 0.5) * CELL_SIZE, (row - ground.border + 0.5) * CELL_SIZE];
};

export const findUnreachableGround = (ground: MapGround, starts: readonly (readonly [number, number])[]): UnreachableGround => {
  const labels = labelRegions(ground);
  const { reached, seed } = findReachedRegions(ground, labels, starts);
  const cells = new Uint8Array(labels.length);
  let cellCount = 0;

  for (let cell = 0; cell < labels.length; cell++) {
    if (labels[cell] && !reached.has(labels[cell]) && isPassable(ground, cell)) {
      cells[cell] = 1;
      cellCount++;
    }
  }
  const from = seed === 'starts' ? l10n.t('from any start') : seed === 'middle' ? l10n.t('from the map\'s middle') : l10n.t('from the map\'s largest walkable area');
  const findings = groupCells(cells, ground.columns, ground.rows)
    .slice(0, MAX_LISTED_REGIONS)
    .map((group): DebugFinding => ({
      severity: group.count >= 4 ? 'warning' : 'note',
      message: l10n.t('{0} of walkable ground no unit reaches {1}, {2}; not marked impassable', countCells(group.count), from, isCutByWater(ground, group.cells) ? l10n.t('cut off by deep water') : l10n.t('enclosed by cliffs')),
      at: getCellCentre(ground, group.centre),
    }));

  return { id: 'unreachable', findings, cells, cellCount, seed };
};
