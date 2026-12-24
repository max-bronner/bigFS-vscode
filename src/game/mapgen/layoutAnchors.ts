import { CELL_SIZE } from '../../formats/map/mapGround';
import { createRandom } from './noise';
import type { GeneratorSettings, SymmetryMode } from './generatorSettings';

export type WorldPoint = [number, number];

export type CoastSide = 'south' | 'north' | 'west' | 'east';

export type ImageKind = 'none' | 'rotation' | 'mirrorX' | 'mirrorY' | 'mirrorDiagonal';

export interface LayoutAnchors {
  starts: WorldPoint[];
  centre: WorldPoint;
  size: [number, number];
  coast: CoastSide | undefined;
  coastBand: number;
  coastSides: CoastSide[];
  coastReach: number;
  getCoastDistance(x: number, y: number): number;
  imageKind: ImageKind;
  imageCentre: WorldPoint;
  getImages(x: number, y: number): WorldPoint[];
  isCanonical(x: number, y: number): boolean;
}

export const sampleSymmetricNoise = (images: readonly WorldPoint[], sample: (x: number, y: number) => number): number => {
  if (images.length === 1) {
    const [[x, y]] = images;

    return sample(x, y);
  }

  const mean = images.reduce((sum, [ix, iy]) => sum + sample(ix, iy), 0) / images.length;

  return Math.min(1, Math.max(0, 0.5 + (mean - 0.5) * Math.sqrt(images.length)));
};

const COAST_BAND = 0.24;

const SYMMETRIC_COAST_BANDS: Record<number, number> = { 1: COAST_BAND, 2: 0.15, 4: 0.11 };

const CROWDED_COAST_BAND = 0.08;

export interface LayoutOptions {
  symmetricCoast?: boolean;
}

const FIRST_ANGLE = (-3 * Math.PI) / 4;

const FREE_CANDIDATES = 40;

const FREE_LAYOUTS = 24;

const FREE_SPACING = 0.6;

const FREE_RIM = 0.65;

const getNearestDistance = (starts: readonly WorldPoint[]): number =>
  Math.min(...starts.flatMap(([x, y], at) => starts.slice(0, at).map(([ox, oy]) => Math.hypot(x - ox, y - oy))));

const getStartArea = (size: [number, number], margin: number, coasts: readonly CoastSide[], band: number, isSquare: boolean) => {
  const [width, height] = size;
  let [x0, y0, x1, y1] = [margin, margin, width - margin, height - margin];
  const shore = margin * (coasts.length > 1 ? 1 : 0.5);

  if (coasts.includes('south')) {
    y0 = Math.max(y0, height * band + shore);
  }
  if (coasts.includes('north')) {
    y1 = Math.min(y1, height * (1 - band) - shore);
  }
  if (coasts.includes('west')) {
    x0 = Math.max(x0, width * band + shore);
  }
  if (coasts.includes('east')) {
    x1 = Math.min(x1, width * (1 - band) - shore);
  }
  if (x1 < x0) {
    [x0, x1] = [(x0 + x1) / 2, (x0 + x1) / 2];
  }
  if (y1 < y0) {
    [y0, y1] = [(y0 + y1) / 2, (y0 + y1) / 2];
  }
  if (isSquare) {
    const half = Math.min(x1 - x0, y1 - y0) / 2;
    const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];

    [x0, x1, y0, y1] = [cx - half, cx + half, cy - half, cy + half];
  }
  return { x0, y0, x1, y1 };
};

const COAST_SIDES: readonly CoastSide[] = ['south', 'north', 'west', 'east'];

const pickCoastSide = (value: number, imageKind: ImageKind): CoastSide =>
  imageKind === 'mirrorX' ? (['south', 'north'] as const)[value % 2] : imageKind === 'mirrorY' ? (['west', 'east'] as const)[value % 2] : COAST_SIDES[value % 4];

const listCoastImages = (coast: CoastSide, imageKind: ImageKind, turnCount: number): CoastSide[] => {
  const opposite: Record<CoastSide, CoastSide> = { south: 'north', north: 'south', west: 'east', east: 'west' };
  const across: Record<CoastSide, CoastSide> = { south: 'west', west: 'south', north: 'east', east: 'north' };

  switch (imageKind) {
    case 'rotation':
      return turnCount === 2 ? [coast, opposite[coast]] : [...COAST_SIDES];
    case 'mirrorX':
      return coast === 'west' || coast === 'east' ? [coast, opposite[coast]] : [coast];
    case 'mirrorY':
      return coast === 'south' || coast === 'north' ? [coast, opposite[coast]] : [coast];
    case 'mirrorDiagonal':
      return [coast, across[coast]];
    default:
      return [coast];
  }
};

const resolveImageKind = (layout: GeneratorSettings['layout'], symmetry: SymmetryMode, players: number): ImageKind => {
  if (players < 2 || symmetry === 'none') {
    return 'none';
  }
  if (layout === 'ring' || layout === 'corners') {
    return symmetry === 'rotational' ? 'rotation' : 'mirrorDiagonal';
  }
  if (layout === 'lines') {
    return symmetry === 'rotational' && players % 2 === 0 ? 'rotation' : 'mirrorY';
  }
  return symmetry === 'rotational' ? 'rotation' : 'mirrorX';
};

const needsSquareArea = (kind: ImageKind, layout: GeneratorSettings['layout']) => kind === 'rotation' && layout !== 'lines';

export const createImages = (
  imageKind: ImageKind,
  turnCount: number,
  areaCentre: WorldPoint,
  [halfX, halfY]: [number, number],
  firstStart: WorldPoint | undefined,
): Pick<LayoutAnchors, 'getImages' | 'isCanonical'> => {
  const turns = Array.from({ length: turnCount }, (_, turn) => [Math.cos((2 * Math.PI * turn) / turnCount), Math.sin((2 * Math.PI * turn) / turnCount)]);
  const toUnit = (x: number, y: number): [number, number] => [(x - areaCentre[0]) / halfX, (y - areaCentre[1]) / halfY];
  const fromUnit = (u: number, v: number): WorldPoint => [areaCentre[0] + u * halfX, areaCentre[1] + v * halfY];
  const getImages = (x: number, y: number): WorldPoint[] => {
    switch (imageKind) {
      case 'rotation': {
        const [u, v] = toUnit(x, y);

        return turns.map(([cos, sin]) => fromUnit(u * cos - v * sin, u * sin + v * cos));
      }
      case 'mirrorX':
        return [[x, y], [2 * areaCentre[0] - x, y]];
      case 'mirrorY':
        return [[x, y], [x, 2 * areaCentre[1] - y]];
      case 'mirrorDiagonal': {
        const [u, v] = toUnit(x, y);

        return [[x, y], fromUnit(v, u)];
      }
      default:
        return [[x, y]];
    }
  };
  const first = firstStart ? toUnit(...firstStart) : [0, 0];
  const isCanonical = (x: number, y: number): boolean => {
    const [u, v] = toUnit(x, y);

    switch (imageKind) {
      case 'rotation': {
        const wedge = (2 * Math.PI) / turnCount;
        let offset = Math.atan2(v, u) - Math.atan2(first[1], first[0]);

        offset = ((((offset + wedge / 2) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - wedge / 2;
        return (u === 0 && v === 0) || (offset >= -wedge / 2 && offset < wedge / 2);
      }
      case 'mirrorX':
        return Math.sign(u) !== -Math.sign(first[0] || -1);
      case 'mirrorY':
        return Math.sign(v) !== -Math.sign(first[1] || -1);
      case 'mirrorDiagonal':
        return u - v >= 0;
      default:
        return true;
    }
  };

  return { getImages, isCanonical };
};

export const planLayoutAnchors = (settings: GeneratorSettings, margin: number, lineInset = 0, options: LayoutOptions = {}): LayoutAnchors => {
  const random = createRandom(settings.seed, 1);
  const size: [number, number] = [(settings.width - 2 * settings.border) * CELL_SIZE, (settings.height - 2 * settings.border) * CELL_SIZE];
  const centre: WorldPoint = [size[0] / 2, size[1] / 2];
  const count = settings.players;
  const imageKind = resolveImageKind(settings.layout, settings.symmetry, count);
  const turnCount = imageKind === 'rotation' ? (settings.layout === 'lines' ? 2 : count) : 1;
  const coast = settings.water === 'coast' ? pickCoastSide(random.nextUint32(), options.symmetricCoast ? imageKind : 'none') : undefined;
  const coastSides = coast ? (options.symmetricCoast ? listCoastImages(coast, imageKind, turnCount) : [coast]) : [];
  const band = options.symmetricCoast && turnCount > 4 ? CROWDED_COAST_BAND : (SYMMETRIC_COAST_BANDS[coastSides.length] ?? COAST_BAND);
  const area = getStartArea(size, margin, coastSides, band, needsSquareArea(imageKind, settings.layout));
  const areaCentre: WorldPoint = [(area.x0 + area.x1) / 2, (area.y0 + area.y1) / 2];
  const halfX = Math.max((area.x1 - area.x0) / 2, 1);
  const halfY = Math.max((area.y1 - area.y0) / 2, 1);
  const turns = Array.from({ length: turnCount }, (_, turn) => [Math.cos((2 * Math.PI * turn) / turnCount), Math.sin((2 * Math.PI * turn) / turnCount)]);
  const fromUnit = (u: number, v: number): WorldPoint => [areaCentre[0] + u * halfX, areaCentre[1] + v * halfY];
  let starts: WorldPoint[] = [];

  if (count === 1) {
    starts = [areaCentre];
  } else if (count >= 2 && (settings.layout === 'ring' || settings.layout === 'corners')) {
    starts = Array.from({ length: count }, (_, at) => {
      const angle = FIRST_ANGLE + (2 * Math.PI * at) / count;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const stretch = settings.layout === 'corners' ? 1 / Math.max(Math.abs(cos), Math.abs(sin)) : 0.92;

      return fromUnit(cos * stretch, sin * stretch);
    });
  } else if (count >= 2 && settings.layout === 'lines') {
    const south = Math.ceil(count / 2);
    const north = count - south;
    const along = (index: number, of: number) => area.x0 + ((index + 0.5) / of) * (area.x1 - area.x0);
    const inset = Math.max(0, Math.min(lineInset, (area.y1 - area.y0 - 2 * margin) / 2));

    starts = Array.from({ length: count }, (_, at) =>
      at % 2 === 0 ? [along(at / 2, south), area.y0 + inset] : [along((at - 1) / 2, north), area.y1 - inset],
    );
  } else if (count >= 2 && imageKind === 'rotation') {
    const angle = FIRST_ANGLE + (random.next() - 0.5) * ((2 * Math.PI) / count) * 0.6;
    const reach = 0.6 + random.next() * 0.32;
    const [u, v] = [Math.cos(angle) * reach, Math.sin(angle) * reach];

    starts = turns.map(([cos, sin]) => fromUnit(u * cos - v * sin, u * sin + v * cos));
  } else if (count >= 2) {
    const isMirrored = imageKind === 'mirrorX';
    const spacing = isMirrored ? Infinity : Math.max(2 * margin, FREE_SPACING * Math.sqrt(((area.x1 - area.x0) * (area.y1 - area.y0)) / count) * Math.SQRT2);
    const placeFree = (wanted: number, x1: number): WorldPoint[] => {
      const placed: WorldPoint[] = [];

      for (let at = 0; at < wanted; at++) {
        let best: WorldPoint = [area.x0, area.y0];
        let bestDistance = -1;

        for (let tries = 0; tries < FREE_CANDIDATES; tries++) {
          const candidate: WorldPoint = [area.x0 + random.next() * (x1 - area.x0), area.y0 + random.next() * (area.y1 - area.y0)];

          if (Math.max(Math.abs(candidate[0] - areaCentre[0]) / halfX, Math.abs(candidate[1] - areaCentre[1]) / halfY) < FREE_RIM) {
            continue;
          }
          const others = isMirrored ? [...placed, ...placed.map(([px, py]): WorldPoint => [2 * areaCentre[0] - px, py])] : placed;
          const distance = Math.min(Infinity, ...others.map(([px, py]) => Math.hypot(candidate[0] - px, candidate[1] - py)), isMirrored ? 2 * (areaCentre[0] - candidate[0]) : Infinity);

          if (distance > bestDistance) {
            best = candidate;
            bestDistance = distance;
          }
          if (distance >= spacing) {
            break;
          }
        }
        placed.push(best);
      }
      return placed;
    };

    if (isMirrored) {
      const left = placeFree(Math.ceil(count / 2), areaCentre[0]);

      starts = left.flatMap((point, at): WorldPoint[] =>
        at * 2 + 1 < count ? [point, [2 * areaCentre[0] - point[0], point[1]]] : [[areaCentre[0], point[1]]],
      );
    } else {
      for (let tries = 0; tries < FREE_LAYOUTS && (!starts.length || getNearestDistance(starts) < spacing); tries++) {
        const layout = placeFree(count, area.x1);

        if (!starts.length || getNearestDistance(layout) > getNearestDistance(starts)) {
          starts = layout;
        }
      }
    }
  }

  const { getImages, isCanonical } = createImages(imageKind, turnCount, areaCentre, [halfX, halfY], starts[0]);

  const coastReach = coast ? band * (coast === 'south' || coast === 'north' ? size[1] : size[0]) : 0;
  const getEdgeDistance = ([x, y]: WorldPoint) => (coast === 'south' ? y : coast === 'north' ? size[1] - y : coast === 'west' ? x : size[0] - x);
  const getCoastDistance = (x: number, y: number): number =>
    !coast ? Infinity : options.symmetricCoast ? Math.min(...getImages(x, y).map(getEdgeDistance)) : getEdgeDistance([x, y]);

  return {
    starts: starts.map(([x, y]): WorldPoint => [Math.round(x), Math.round(y)]),
    centre,
    size,
    coast,
    coastBand: band,
    coastSides,
    coastReach,
    getCoastDistance,
    imageKind,
    imageCentre: areaCentre,
    getImages,
    isCanonical,
  };
};

const plainAnchors = new WeakMap<LayoutAnchors, LayoutAnchors>();

export const toPlainAnchors = (anchors: LayoutAnchors): LayoutAnchors => {
  const kept = plainAnchors.get(anchors);

  if (kept) {
    return kept;
  }
  const plain: LayoutAnchors = { ...anchors, imageKind: 'none', getImages: (x, y) => [[x, y]], isCanonical: () => true };

  plainAnchors.set(anchors, plain);
  return plain;
};
