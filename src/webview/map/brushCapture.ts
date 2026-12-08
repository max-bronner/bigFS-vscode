import { captureMapBrush } from '../../game/mapbrush/captureBrush';
import type { CaptureGround, CapturedObject } from '../../game/mapbrush/captureBrush';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { listSelected } from './mapSelection';
import { isWaypoint } from './mapModel';
import { state } from './state';
import { l10n } from '../../core/l10n';

const SELECTION_MARGIN = 20;
const ROAD_POINT_FLAGS = 0x2 | 0x4;

const readObjects = (): CapturedObject[] =>
  state.map.objects
    .filter((object) => !isWaypoint(object) && (object.flags & ROAD_POINT_FLAGS) === 0)
    .map((object) => ({
      template: object.template,
      x: object.x,
      y: object.y,
      angle: object.angle,
      scale: Number(object.properties.find((entry) => entry.key === 'objectPrototypeScale')?.value.value ?? 1) || 1,
    }));

const readGround = (): CaptureGround | undefined => {
  const heights = state.heights;
  const textures = state.terrain?.textures;

  if (!heights || !textures) {
    return undefined;
  }

  const layout = createTileLayout(textures.textureClasses);

  return {
    width: heights.width,
    height: heights.height,
    border: heights.border,
    getClass: (x, y) => layout.getCell(textures.tiles[y * heights.width + x])?.textureClass,
    classNames: textures.textureClasses.map((entry) => entry.name),
  };
};

export const captureFromPage = (name: string, polygon: readonly (readonly [number, number])[], getSorting: (template: string) => string | undefined): MapBrush =>
  captureMapBrush(name, polygon, readObjects(), readGround(), getSorting);

export const getSelectionArea = (): { polygon: [number, number][]; name: string } | undefined => {
  const [area] = listSelected(state.selection, 'area').map((index) => state.map.triggerAreas[index]).filter((each) => each && each.points.length > 2);

  if (area) {
    return { polygon: area.points.map(([x, y]) => [x, y]), name: area.name };
  }

  const objects = listSelected(state.selection, 'object')
    .map((index) => state.map.objects[index])
    .filter((object) => object && !isWaypoint(object));

  if (!objects.length) {
    return undefined;
  }

  const xs = objects.map((object) => object.x);
  const ys = objects.map((object) => object.y);
  const [x0, y0, x1, y1] = [Math.min(...xs) - SELECTION_MARGIN, Math.min(...ys) - SELECTION_MARGIN, Math.max(...xs) + SELECTION_MARGIN, Math.max(...ys) + SELECTION_MARGIN];

  return {
    polygon: [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    name: l10n.t('Captured'),
  };
};
