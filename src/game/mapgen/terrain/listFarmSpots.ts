import { FARM_SHARE, findStandingCell, getBuildableShare, labelRegions, type BuildRule } from '../../../formats/map/mapCheck';
import { BORDER, CELL_SIZE, CLIFF, WET, type MapGround } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';

export interface FarmSpot {
  point: WorldPoint;
  region: number;
  layer: number;
  owner: number;
  isReachable: boolean;
}

export interface FarmRoom {
  spots: FarmSpot[];
  capacity: number[];
}

export interface FarmRoomInput {
  ground: MapGround;
  rule: BuildRule;
  starts: readonly WorldPoint[];
  castleRadius: number;
  farmRadius: number;
  claimCellSize: number;
  getRegion(point: WorldPoint): { region: number; layer: number; owner: number };
  players: number;
}

const TRY_STEP = 40;

export const listFarmSpots = (input: FarmRoomInput): FarmRoom => {
  const { ground, rule, starts, castleRadius, farmRadius, claimCellSize: size } = input;
  const origin = -ground.border * CELL_SIZE;
  const columns = Math.ceil((ground.columns * CELL_SIZE) / size);
  const rows = Math.ceil((ground.rows * CELL_SIZE) / size);
  const isInCastle = (x: number, y: number) => starts.some(([sx, sy]) => (x - sx) ** 2 + (y - sy) ** 2 < castleRadius * castleRadius);
  const open = new Uint8Array(columns * rows);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const cx = origin + (c + 0.5) * size;
      const cy = origin + (r + 0.5) * size;
      const cell = ground.getCell(cx, cy);

      open[r * columns + c] = cell >= 0 && !(ground.flags[cell] & (CLIFF | WET | BORDER)) && !isInCastle(cx, cy) ? 1 : 0;
    }
  }
  const span = Math.ceil(farmRadius / size);
  const offsets: number[] = [];

  for (let r = -span; r <= span; r++) {
    for (let c = -span; c <= span; c++) {
      if ((r * size) ** 2 + (c * size) ** 2 <= farmRadius * farmRadius) {
        offsets.push(c, r);
      }
    }
  }
  const missLimit = (offsets.length / 2) * (1 - FARM_SHARE);
  const isOpen = (c: number, r: number) => c >= 0 && r >= 0 && c < columns && r < rows && open[r * columns + c] === 1;

  const labels = labelRegions(ground);
  const reached = new Set<number>();

  for (const [x, y] of starts) {
    const cell = findStandingCell(ground, x, y);

    if (cell >= 0 && labels[cell]) {
      reached.add(labels[cell]);
    }
  }
  if (!reached.size) {
    const sizes = new Map<number, number>();

    labels.forEach((label) => label && sizes.set(label, (sizes.get(label) ?? 0) + 1));
    const largest = [...sizes].sort((a, b) => b[1] - a[1])[0];

    if (largest) {
      reached.add(largest[0]);
    }
  }

  const [playX, playY] = [(ground.columns - 2 * ground.border) * CELL_SIZE, (ground.rows - 2 * ground.border) * CELL_SIZE];
  const candidates: { point: WorldPoint; order: number; region: { region: number; layer: number; owner: number } }[] = [];

  for (let y = TRY_STEP / 2; y < playY; y += TRY_STEP) {
    for (let x = TRY_STEP / 2; x < playX; x += TRY_STEP) {
      const region = input.getRegion([x, y]);
      const nearest = starts.length ? Math.min(...starts.map(([sx, sy], at) => (region.owner === at || region.owner < 0 ? Math.hypot(x - sx, y - sy) : Infinity))) : 0;

      candidates.push({ point: [x, y], order: (region.owner >= 0 && input.players ? 0 : 1e7) + nearest, region });
    }
  }
  candidates.sort((a, b) => a.order - b.order);

  const spots: FarmSpot[] = [];

  for (const { point, region } of candidates) {
    const [x, y] = point;

    if (isInCastle(x, y) || getBuildableShare(ground, rule, x, y, 0) < 1) {
      continue;
    }
    const column = Math.floor((x - origin) / size);
    const row = Math.floor((y - origin) / size);
    let misses = 0;

    for (let at = 0; at < offsets.length && misses < missLimit; at += 2) {
      if (!isOpen(column + offsets[at], row + offsets[at + 1])) {
        misses++;
      }
    }
    if (misses >= missLimit) {
      continue;
    }
    for (let at = 0; at < offsets.length; at += 2) {
      if (isOpen(column + offsets[at], row + offsets[at + 1])) {
        open[(row + offsets[at + 1]) * columns + column + offsets[at]] = 0;
      }
    }
    const cell = ground.getCell(x, y);

    spots.push({ point, ...region, owner: input.players ? region.owner : -1, isReachable: cell >= 0 && reached.has(labels[cell]) });
  }
  return {
    spots,
    capacity: Array.from({ length: input.players ? starts.length : 0 }, (_, player) => spots.filter((spot) => spot.owner === player && spot.isReachable).length),
  };
};
