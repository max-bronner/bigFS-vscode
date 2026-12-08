import type { LayoutAnchors, WorldPoint } from './layoutAnchors';

export interface FarmZone {
  start: number;
  centre: WorldPoint;
  radius: number;
}

export interface FarmZoneRules {
  castleRadius: number;
  farmRadius: number;
  wanted: number;
  isOpen?(centre: WorldPoint, radius: number): boolean;
}

const GAP = 20;

const ANGLE_STEPS = 48;

const RINGS = 2;

const isOnLand = (anchors: LayoutAnchors, [x, y]: WorldPoint, radius: number): boolean => {
  const [width, height] = anchors.size;

  if (x - radius < 0 || y - radius < 0 || x + radius > width || y + radius > height) {
    return false;
  }

  return !anchors.coast || anchors.getCoastDistance(x, y) - radius > anchors.coastReach * 1.2;
};

const findNearestStart = (starts: readonly WorldPoint[], [x, y]: WorldPoint): number => {
  let nearest = 0;

  starts.forEach(([sx, sy], at) => {
    if (Math.hypot(sx - x, sy - y) < Math.hypot(starts[nearest][0] - x, starts[nearest][1] - y)) {
      nearest = at;
    }
  });
  return nearest;
};

export const listDistinctImages = (anchors: Pick<LayoutAnchors, 'getImages'>, x: number, y: number): WorldPoint[] =>
  anchors.getImages(x, y).filter(([ix, iy], at, images) => images.findIndex(([ox, oy]) => Math.hypot(ox - ix, oy - iy) < 1) === at);

export const planFarmZones = (anchors: LayoutAnchors, rules: FarmZoneRules): FarmZone[] => {
  const { starts } = anchors;
  const radius = rules.farmRadius;
  const zones: FarmZone[] = [];
  const isClear = (point: WorldPoint, start: number) =>
    starts.every((other, at) => {
      const distance = Math.hypot(point[0] - other[0], point[1] - other[1]);

      return distance >= rules.castleRadius + radius + GAP && (at === start || distance > Math.hypot(point[0] - starts[start][0], point[1] - starts[start][1]) + 2 * GAP);
    }) && zones.every((zone) => Math.hypot(point[0] - zone.centre[0], point[1] - zone.centre[1]) >= zone.radius + radius + GAP);
  const owners = starts.map((start) => anchors.getImages(start[0], start[1]).map((image) => findNearestStart(starts, image)));
  const isCanonical = starts.map(([x, y]) => anchors.isCanonical(x, y));
  const planned = starts.map((_, index) => isCanonical[index] || !owners.some((images, from) => from !== index && isCanonical[from] && images.includes(index)));

  const candidates = starts.map((start, index) => {
    const list: { point: WorldPoint; score: number }[] = [];
    const outward = Math.atan2(start[1] - anchors.centre[1], start[0] - anchors.centre[0]);

    for (let ring = 0; ring < RINGS; ring++) {
      const distance = rules.castleRadius + radius + GAP + ring * (2 * radius + GAP);

      for (let step = 0; step < ANGLE_STEPS; step++) {
        const angle = outward + (2 * Math.PI * step) / ANGLE_STEPS;
        const point: WorldPoint = [start[0] + Math.cos(angle) * distance, start[1] + Math.sin(angle) * distance];

        if (!isOnLand(anchors, point, radius) || !(rules.isOpen?.(point, radius) ?? true)) {
          continue;
        }

        const nearestOther = Math.min(Infinity, ...starts.filter((_, at) => at !== index).map((other) => Math.hypot(point[0] - other[0], point[1] - other[1])));

        list.push({ point, score: ring * 1e6 - Math.min(nearestOther, 1e5) });
      }
    }
    return list.sort((a, b) => a.score - b.score);
  });
  const counts = starts.map(() => 0);

  for (let round = 0; round < rules.wanted; round++) {
    starts.forEach((_, index) => {
      if (!planned[index] || counts[index] >= rules.wanted) {
        return;
      }

      const toCopies = (point: WorldPoint) => {
        const images = anchors.getImages(point[0], point[1]);

        return images
          .map((image, at) => ({ centre: [Math.round(image[0]), Math.round(image[1])] as WorldPoint, start: owners[index][at] ?? index }))
          .filter(({ centre }, at, all) => all.findIndex((other) => Math.hypot(other.centre[0] - centre[0], other.centre[1] - centre[1]) < 1) === at);
      };
      const found = candidates[index].find(({ point }) => {
        const copies = toCopies(point);

        return copies.every(({ centre, start }, at) =>
          isOnLand(anchors, centre, radius) &&
          (rules.isOpen?.(centre, radius) ?? true) &&
          isClear(centre, start) &&
          copies.slice(0, at).every((other) => Math.hypot(other.centre[0] - centre[0], other.centre[1] - centre[1]) >= 2 * radius + GAP),
        );
      });

      if (found) {
        for (const copy of toCopies(found.point)) {
          zones.push({ start: copy.start, centre: copy.centre, radius });
          counts[copy.start]++;
        }
      }
    });
  }
  return zones;
};
