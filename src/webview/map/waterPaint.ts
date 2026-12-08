import type { AreaPoint } from './areaEdits';
import { paintLabel, paintSquare, strokeLine, type GroundProjection, type TraceLine } from './editPaint';
import { isHighContrast } from './selectionPaint';
import type { TerrainView } from './protocol';
import { getRiverOutline, getWaterCentre, getWaterPoints, listWaterMidpoints, listWaterOutlines, type WaterThing } from './waterEdits';
import type { WaterToolPicture } from './waterTool';
import { l10n } from '../../core/l10n';

export const LAKE_COLOUR = '#3DB8FF';
export const RIVER_COLOUR = '#4EC9B0';
export const WAVE_COLOUR = '#9CDCFE';

const COLOURS: Record<WaterThing['target'], string> = { lake: LAKE_COLOUR, river: RIVER_COLOUR, wave: WAVE_COLOUR };

const VERTEX_SIZE = 8;
const MIDPOINT_SIZE = 6;
const BANK_RADIUS = 4;
const CENTRE_RADIUS = 7;

const fillOutline = (context: CanvasRenderingContext2D, points: readonly (readonly [number, number] | undefined)[], fill: string) => {
  context.beginPath();
  points.forEach((point, at) => point && (at ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1])));
  context.closePath();
  context.fillStyle = fill;
  context.fill('evenodd');
};

const paintDot = (context: CanvasRenderingContext2D, [x, y]: readonly [number, number], radius: number, fill: string, stroke: string) => {
  context.beginPath();
  context.arc(x, y, radius + 1.5, 0, Math.PI * 2);
  context.fillStyle = 'rgba(0, 0, 0, 0.6)';
  context.fill();
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = fill;
  context.fill();
  context.strokeStyle = stroke;
  context.lineWidth = 1.5;
  context.stroke();
};

const isSame = (a: WaterThing | undefined, b: WaterThing | undefined) => !!a && !!b && a.target === b.target && a.index === b.index;

export const paintWater2d = (
  context: CanvasRenderingContext2D,
  terrain: TerrainView | undefined,
  project: (x: number, y: number) => readonly [number, number],
  selected: readonly WaterThing[],
  hovered: WaterThing | undefined,
): void => {
  if (!terrain) {
    return;
  }

  const isContrast = isHighContrast();
  const width = isContrast ? 3 : 1.5;
  const paint = (thing: WaterThing, points: readonly AreaPoint[], isClosed: boolean) => {
    if (points.length < 2) {
      return;
    }

    const shown = points.map(([x, y]) => project(x, y));
    const isChosen = selected.some((other) => isSame(other, thing));
    const isStrong = isChosen || isSame(thing, hovered);
    const colour = COLOURS[thing.target];

    if (isClosed && (!isContrast || isChosen)) {
      context.globalAlpha = isStrong ? 0.45 : 0.25;
      fillOutline(context, shown, colour);
      context.globalAlpha = 1;
    }
    strokeLine(context, isClosed ? [...shown, shown[0]] : shown, isChosen ? '#ffffff' : colour, isStrong ? width + 1 : width, thing.target === 'wave' ? [6, 4] : []);
  };

  context.save();
  context.lineJoin = 'round';
  terrain.water.forEach((lake, index) => paint({ target: 'lake', index }, lake.points, true));
  terrain.rivers.forEach((river, index) => paint({ target: 'river', index }, getRiverOutline(river.lines), true));
  terrain.waves.forEach((wave, index) => paint({ target: 'wave', index }, wave.points, false));
  context.restore();
};

const RIVER_TINT_ALPHA = 0.2;

export const paintRiverOutlines = (
  context: CanvasRenderingContext2D,
  terrain: TerrainView | undefined,
  rivers: readonly number[],
  trace: TraceLine,
): void => {
  const width = isHighContrast() ? 3 : 1.5;

  context.save();
  context.lineJoin = 'round';
  for (const index of rivers) {
    const lines = terrain?.rivers[index]?.lines ?? [];

    if (lines.length < 2) {
      continue;
    }

    const shown = trace(getRiverOutline(lines), true);

    context.globalAlpha = RIVER_TINT_ALPHA;
    fillOutline(context, shown, RIVER_COLOUR);
    context.globalAlpha = 1;
    strokeLine(context, shown, RIVER_COLOUR, width);
  }
  context.restore();
};

export interface WaterBorders {
  isAll: boolean;
  hovered: WaterThing | undefined;
  selected: readonly WaterThing[];
}

export const paintWaterBorders = (context: CanvasRenderingContext2D, terrain: TerrainView | undefined, borders: WaterBorders, trace: TraceLine): void => {
  const width = isHighContrast() ? 3 : 1.5;

  context.save();
  context.lineJoin = 'round';
  for (const { thing, points, isClosed } of listWaterOutlines(terrain)) {
    const isSelected = borders.selected.some((other) => isSame(other, thing));
    const isHovered = isSame(thing, borders.hovered);

    if (points.length < 2 || (!isSelected && !isHovered && !borders.isAll)) {
      continue;
    }

    const shown = trace(points, isClosed);
    const dash = thing.target === 'wave' ? [6, 4] : [];

    if (isSelected) {
      strokeLine(context, shown, 'rgba(0, 0, 0, 0.55)', width + 4);
      strokeLine(context, shown, '#ffffff', width + 1, dash);
    } else if (isHovered) {
      strokeLine(context, shown, 'rgba(0, 0, 0, 0.45)', width + 3);
      strokeLine(context, shown, COLOURS[thing.target], width + 1, dash);
    } else {
      strokeLine(context, shown, COLOURS[thing.target], width, dash);
    }
  }
  context.restore();
};

export const paintWaterTool = (
  context: CanvasRenderingContext2D,
  picture: WaterToolPicture,
  terrain: TerrainView | undefined,
  project: GroundProjection,
  trace: TraceLine,
): void => {
  const width = isHighContrast() ? 3 : 2;
  const target = picture.subTool === 'waves' ? 'wave' : picture.subTool;
  const colour = COLOURS[target];

  context.save();
  context.lineJoin = 'round';
  context.lineCap = 'round';

  const outlineOf = (thing: WaterThing): { points: AreaPoint[]; isClosed: boolean } =>
    thing.target === 'river'
      ? { points: getRiverOutline(terrain?.rivers[thing.index]?.lines ?? []), isClosed: true }
      : { points: getWaterPoints(terrain, thing), isClosed: thing.target === 'lake' };

  if (picture.hovered && !isSame(picture.hovered, picture.handled)) {
    const { points, isClosed } = outlineOf(picture.hovered);

    strokeLine(context, trace(points, isClosed), COLOURS[picture.hovered.target], width + 1);
  }
  if (picture.draft?.length) {
    const points = picture.cursor ? [...picture.draft, picture.cursor] : picture.draft;

    if (picture.draftLines && picture.draftLines.length > 1) {
      strokeLine(context, trace(getRiverOutline(picture.draftLines), true), RIVER_COLOUR, width);
    }
    strokeLine(context, trace(points, target === 'lake' && points.length > 2), '#ffffff', width, [6, 4]);
    picture.draft.forEach((point, at) => {
      const shown = project(point[0], point[1]);

      if (shown) {
        paintSquare(context, shown, at === 0 && target === 'lake' && picture.draft!.length >= 3 ? VERTEX_SIZE + 4 : VERTEX_SIZE, colour, '#ffffff');
      }
    });
  }

  const handled = picture.handled;

  if (handled) {
    const handledColour = COLOURS[handled.target];
    const hovered = picture.hoveredHandle;
    const points = getWaterPoints(terrain, handled);
    const { points: outline, isClosed } = outlineOf(handled);

    strokeLine(context, trace(outline, isClosed), '#ffffff', width + 1);
    if (handled.target === 'river') {
      const lines = terrain?.rivers[handled.index]?.lines ?? [];

      lines.forEach((line, at) => {
        const a = project(line.a[0], line.a[1]);
        const b = project(line.b[0], line.b[1]);

        strokeLine(context, [a, b], handledColour, 1.5);
        for (const [side, shown] of [['a', a], ['b', b]] as const) {
          const isHovered = hovered?.kind === 'bank' && hovered.at === at && hovered.side === side;

          if (shown) {
            paintDot(context, shown, BANK_RADIUS + (isHovered ? 1 : 0), isHovered ? '#ffffff' : handledColour, '#ffffff');
          }
        }
      });
    }
    listWaterMidpoints(points, handled.target === 'lake').forEach((point, at) => {
      const shown = project(point[0], point[1]);
      const isHovered = hovered?.kind === 'midpoint' && hovered.at === at;

      if (shown) {
        paintSquare(context, shown, MIDPOINT_SIZE + (isHovered ? 2 : 0), isHovered ? handledColour : undefined, isHovered ? '#ffffff' : handledColour);
      }
    });
    points.forEach((point, at) => {
      const shown = project(point[0], point[1]);
      const isActive = picture.activePoint === at || (hovered?.kind === 'vertex' && hovered.at === at);

      if (shown) {
        paintSquare(context, shown, VERTEX_SIZE, isActive ? '#ffffff' : handledColour, isActive ? handledColour : '#ffffff');
      }
    });

    const [cx, cy] = getWaterCentre(points);
    const centre = points.length ? project(cx, cy) : undefined;

    if (centre) {
      const isHovered = hovered?.kind === 'centre';

      paintDot(context, centre, CENTRE_RADIUS + (isHovered ? 1 : 0), isHovered ? '#ffffff' : handledColour, '#ffffff');
      if (isHovered) {
        paintLabel(context, l10n.t('Move'), [centre[0], centre[1] - CENTRE_RADIUS - 4]);
      }
    }
  }
  context.restore();
};
