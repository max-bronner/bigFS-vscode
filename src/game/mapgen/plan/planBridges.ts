import type { PlannedObject } from '../../../formats/map/mapBuilder';
import type { WorldPoint } from '../layoutAnchors';
import { CIVILIAN_OWNER } from '../world/objectSets';
import type { PlanGrid } from './planGrid';

export interface BridgeModel {
  template: string;
  spansY: boolean;
  deckHalf: number;
  rampEnd: number;
  halfWidth: number;
  deckZ: number;
  rampZ: number;
}

export const BRIDGE_MODELS: readonly BridgeModel[] = [
  { template: 'GenericTreeBridge', spansY: true, deckHalf: 80, rampEnd: 128, halfWidth: 51, deckZ: 48, rampZ: 36 },
  { template: 'DaleBridge', spansY: false, deckHalf: 110, rampEnd: 131, halfWidth: 50, deckZ: 6, rampZ: 0 },
  { template: 'IronHillsBridge01', spansY: true, deckHalf: 200, rampEnd: 237, halfWidth: 82, deckZ: 15, rampZ: 0 },
];

export interface BridgePlan {
  course: number;
  station: number;
  point: WorldPoint;
  direction: [number, number];
  layer: number;
  model: BridgeModel;
}

const DECK_BANK = 15;

const ABUTMENT_REACH = 40;
const ABUTMENT_SIDE = 25;

export const pickBridgeModel = (halfWidth: number, models: readonly BridgeModel[] = BRIDGE_MODELS): BridgeModel | undefined =>
  models.find((model) => model.deckHalf >= halfWidth + DECK_BANK);

export const forEachInBridge = (grid: PlanGrid, bridge: BridgePlan, alongReach: number, acrossReach: number, visit: (at: number, along: number, across: number) => void): void => {
  const [dx, dy] = bridge.direction;
  const [cx, cy] = grid.toSample(...bridge.point);
  const reach = Math.ceil(Math.hypot(alongReach, acrossReach) / 10) + 1;

  for (let row = Math.max(0, Math.floor(cy - reach)); row <= Math.min(grid.height - 1, Math.ceil(cy + reach)); row++) {
    for (let column = Math.max(0, Math.floor(cx - reach)); column <= Math.min(grid.width - 1, Math.ceil(cx + reach)); column++) {
      const [x, y] = grid.toWorld(column, row);
      const along = (x - bridge.point[0]) * dx + (y - bridge.point[1]) * dy;
      const across = -(x - bridge.point[0]) * dy + (y - bridge.point[1]) * dx;

      if (Math.abs(along) <= alongReach && Math.abs(across) <= acrossReach) {
        visit(row * grid.width + column, along, across);
      }
    }
  }
};

export const shapeBridgeBanks = (heights: Float32Array, grid: PlanGrid, bridges: readonly BridgePlan[], layerHeights: readonly number[]): void => {
  for (const bridge of bridges) {
    const top = layerHeights[bridge.layer];
    const { model } = bridge;

    forEachInBridge(grid, bridge, model.rampEnd + ABUTMENT_REACH, model.halfWidth + ABUTMENT_SIDE, (at, along) => {
      if (Math.abs(along) >= model.deckHalf - DECK_BANK) {
        heights[at] = top;
      }
    });
  }
};

export const placeBridges = (bridges: readonly BridgePlan[], layerHeights: readonly number[], groundAt: (point: WorldPoint) => number): PlannedObject[] =>
  bridges.map((bridge) => {
    const turn = Math.atan2(bridge.direction[1], bridge.direction[0]) + (bridge.model.spansY ? Math.PI / 2 : 0);
    const origin = layerHeights[bridge.layer] - bridge.model.rampZ;

    return {
      template: bridge.model.template,
      x: Math.round(bridge.point[0]),
      y: Math.round(bridge.point[1]),
      z: Math.round((origin - groundAt(bridge.point)) * 100) / 100,
      angle: turn,
      owner: CIVILIAN_OWNER,
    };
  });
