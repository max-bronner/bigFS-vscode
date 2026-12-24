import type { PlaneBounds, Point } from './plane';

export interface PlacedNode extends Point {
  id: string;
  view: HTMLElement;
  width: number;
  height: number;
}

export interface PlaneNodes {
  list(): PlacedNode[];
  find(id: string): PlacedNode | undefined;
}

export const getNodeBounds = (nodes: readonly PlacedNode[]): PlaneBounds => ({
  minX: Math.min(...nodes.map((node) => node.x)),
  minY: Math.min(...nodes.map((node) => node.y)),
  maxX: Math.max(...nodes.map((node) => node.x + node.width)),
  maxY: Math.max(...nodes.map((node) => node.y + node.height)),
});
