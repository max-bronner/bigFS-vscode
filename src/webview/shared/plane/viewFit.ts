import type { Plane, Point } from './plane';
import { getNodeBounds } from './planeNodes';
import type { PlacedNode, PlaneNodes } from './planeNodes';

export const READABLE_ZOOM = 0.5;

export interface ViewFitOptions {
  plane: Plane;
  viewport: HTMLElement;
  nodes: PlaneNodes;
  selected: ReadonlySet<string>;
}

export const createViewFit = ({ plane, viewport, nodes, selected }: ViewFitOptions) => {
  const fitView = () => {
    const placed = nodes.list();

    if (placed.length) {
      plane.fit(getNodeBounds(placed));
    }
  };

  const getSelectionCentre = (): Point | undefined => {
    const placed = [...selected].flatMap((id) => nodes.find(id) ?? []);

    if (!placed.length) {
      return undefined;
    }

    const { minX, minY, maxX, maxY } = getNodeBounds(placed);

    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  };

  const zoomToLevel = (level: number) => plane.zoomTo(level, getSelectionCentre());

  const centreOnNode = ({ x, y, width, height }: PlacedNode) =>
    plane.centreOn({ x: x + width / 2, y: y + Math.min(height, viewport.clientHeight / plane.zoom) / 2 });

  const pulseNode = (id: string | undefined): PlacedNode | undefined => {
    const node = id === undefined ? undefined : nodes.find(id);

    if (!node) {
      return undefined;
    }

    const visible = plane.getVisibleBounds();
    const isInView =
      node.x >= visible.minX && node.x + node.width <= visible.maxX && node.y >= visible.minY && node.y + node.height <= visible.maxY;

    if (!isInView) {
      centreOnNode(node);
    }
    node.view.classList.remove('pulse');
    void node.view.offsetWidth;
    node.view.classList.add('pulse');
    return node;
  };

  const centreNode = (id: string) => {
    const node = nodes.find(id);

    if (!node) {
      return;
    }
    if (plane.zoom < READABLE_ZOOM) {
      plane.zoomTo(1);
    }
    centreOnNode(node);
  };

  const zoomToNode = (id: string) => {
    if (nodes.find(id)) {
      plane.zoomTo(1);
      centreNode(id);
    }
  };

  return { fitView, zoomToLevel, pulseNode, centreNode, zoomToNode };
};
