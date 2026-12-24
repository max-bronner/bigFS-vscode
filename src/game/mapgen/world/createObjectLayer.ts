import { listDistinctImages } from '../farmZones';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { CIVILIAN_OWNER, type WorldObject } from './objectSets';

export interface ObjectLayer {
  readonly objects: WorldObject[];
  imagesOf(point: WorldPoint): readonly WorldPoint[];
  lay(template: string, role: WorldObject['role'], point: WorldPoint, angle: number, extra?: Partial<Pick<WorldObject, 'scale' | 'owner' | 'z' | 'isHarvestable'>>): void;
}

export const createObjectLayer = (anchors: LayoutAnchors, objects: WorldObject[] = []): ObjectLayer => {
  const isSymmetric = anchors.imageKind !== 'none';

  return {
    objects,
    imagesOf: (point) => (isSymmetric ? listDistinctImages(anchors, point[0], point[1]) : [point]),
    lay(template, role, point, angle, extra = {}) {
      const images = isSymmetric ? anchors.getImages(...point) : [point];
      const ahead = isSymmetric ? anchors.getImages(point[0] + Math.cos(angle) * 10, point[1] + Math.sin(angle) * 10) : [];

      images.forEach(([x, y], at) => {
        if (images.findIndex(([ox, oy]) => Math.hypot(ox - x, oy - y) < 1) === at) {
          objects.push({ template, role, x: Math.round(x), y: Math.round(y), angle: isSymmetric ? Math.atan2(ahead[at][1] - y, ahead[at][0] - x) : angle, owner: CIVILIAN_OWNER, ...extra });
        }
      });
    },
  };
};
