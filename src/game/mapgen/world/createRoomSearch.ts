import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { measureChamfer } from '../plan/planGrid';
import type { PlacementGround } from './placementGround';

const STEEP = 0.5;

const AMPLE_ROOM = 200;

const DISTANCE_COST = 0.2;

export interface RoomSearch {
  getRoom(point: WorldPoint): number;
  findSpot(point: WorldPoint, reach: number, least: number, accept: (spot: WorldPoint) => boolean): WorldPoint | undefined;
}

export const createRoomSearch = (ground: PlacementGround): RoomSearch => {
  const { width, height, grid } = ground;
  const closed = Uint8Array.from(ground.walkable, (isWalkable, cell) => {
    const [x, y] = ground.getCentre(cell);

    return !isWalkable || ground.wet[cell] || ground.slopes[cell] > STEEP || grid.getEdgeDistance(x, y) < CELL_SIZE ? 1 : 0;
  });
  const toClosed = measureChamfer(closed, width, height, 1);
  const getRoom = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return cell < 0 ? 0 : toClosed[cell] * CELL_SIZE;
  };

  return {
    getRoom,
    findSpot(point, reach, least, accept) {
      const [column, row] = grid.toSample(...point).map(Math.floor);
      const span = Math.ceil(reach / CELL_SIZE);
      const spots: { spot: WorldPoint; score: number }[] = [];

      for (let y = Math.max(0, row - span); y <= Math.min(height - 1, row + span); y++) {
        for (let x = Math.max(0, column - span); x <= Math.min(width - 1, column + span); x++) {
          const cell = y * width + x;
          const room = toClosed[cell] * CELL_SIZE;
          const distance = Math.hypot(x - column, y - row) * CELL_SIZE;

          if (room >= least && distance <= reach) {
            const spot = distance ? ground.getCentre(cell) : point;

            spots.push({ spot, score: Math.min(room, AMPLE_ROOM) - distance * DISTANCE_COST });
          }
        }
      }
      return spots.sort((a, b) => b.score - a.score).find(({ spot }) => accept(spot))?.spot;
    },
  };
};
