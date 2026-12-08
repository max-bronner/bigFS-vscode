import { paintSquare, strokeLine, type GroundProjection, type TraceLine } from './editPaint';
import type { RoadPointXY, RoadSegment } from './roadEdits';
import type { RoadToolPicture } from './roadTool';
import { isHighContrast } from './selectionPaint';

export const ROAD_COLOUR = '#E5C07B';

const BAND_WIDTH = 30;
const END_SIZE = 8;
const JOINT_RADIUS = 5;

const keyOf = ([x, y]: RoadPointXY) => `${x}|${y}`;

const countEnds = (segments: readonly RoadSegment[]) => {
  const counts = new Map<string, { point: RoadPointXY; count: number }>();

  for (const segment of segments) {
    for (const point of [segment.from, segment.to]) {
      const entry = counts.get(keyOf(point)) ?? { point, count: 0 };

      entry.count++;
      counts.set(keyOf(point), entry);
    }
  }
  return [...counts.values()];
};

const paintJoint = (context: CanvasRenderingContext2D, [x, y]: readonly [number, number], radius: number, fill: string) => {
  context.beginPath();
  context.arc(x, y, radius + 1.5, 0, Math.PI * 2);
  context.fillStyle = 'rgba(0, 0, 0, 0.6)';
  context.fill();
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = fill;
  context.fill();
  context.strokeStyle = '#ffffff';
  context.lineWidth = 2;
  context.stroke();
};

export const paintRoads2d = (
  context: CanvasRenderingContext2D,
  segments: readonly RoadSegment[],
  project: GroundProjection,
  pixelsPerUnit: number,
  selected: ReadonlySet<number>,
  hovered: number | undefined,
): void => {
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.globalAlpha = isHighContrast() ? 1 : 0.55;
  context.strokeStyle = ROAD_COLOUR;
  context.lineWidth = Math.max(2, BAND_WIDTH * pixelsPerUnit);
  context.beginPath();
  for (const segment of segments) {
    const a = project(segment.from[0], segment.from[1]);
    const b = project(segment.to[0], segment.to[1]);

    if (a && b) {
      context.moveTo(a[0], a[1]);
      context.lineTo(b[0], b[1]);
    }
  }
  context.stroke();
  context.globalAlpha = 1;
  for (const segment of segments) {
    if (selected.has(segment.index) || segment.index === hovered) {
      strokeLine(context, [project(segment.from[0], segment.from[1]), project(segment.to[0], segment.to[1])], '#ffffff', selected.has(segment.index) ? 2 : 1.5);
    }
  }
  context.restore();
};

export const paintRoadTool = (
  context: CanvasRenderingContext2D,
  picture: RoadToolPicture,
  project: GroundProjection,
  trace: TraceLine,
  selected: ReadonlySet<number>,
): void => {
  const width = isHighContrast() ? 3 : 2;

  context.save();
  context.lineJoin = 'round';
  context.lineCap = 'round';
  for (const segment of picture.segments) {
    if (selected.has(segment.index) || segment.index === picture.hovered) {
      strokeLine(context, trace([segment.from, segment.to], false), selected.has(segment.index) ? '#ffffff' : ROAD_COLOUR, width + (selected.has(segment.index) ? 1 : 0));
    }
  }
  for (const { point, count } of countEnds(picture.segments)) {
    const shown = project(point[0], point[1]);

    if (!shown) {
      continue;
    }
    if (count > 1) {
      paintJoint(context, shown, count > 2 ? JOINT_RADIUS + 2 : JOINT_RADIUS, ROAD_COLOUR);
    } else {
      paintSquare(context, shown, END_SIZE, ROAD_COLOUR, '#ffffff');
    }
  }
  if (picture.dragged) {
    const shown = project(picture.dragged.to[0], picture.dragged.to[1]);

    if (shown) {
      paintJoint(context, shown, JOINT_RADIUS + 1, '#ffffff');
    }
  }
  if (picture.chain?.length) {
    const points = picture.cursor ? [...picture.chain, picture.cursor] : picture.chain;

    strokeLine(context, trace(points, false), '#ffffff', width, [6, 4]);
    picture.chain.forEach((point) => {
      const shown = project(point[0], point[1]);

      if (shown) {
        paintSquare(context, shown, END_SIZE, '#ffffff', ROAD_COLOUR);
      }
    });
  }

  const cursor = picture.isSnapped && picture.cursor && project(picture.cursor[0], picture.cursor[1]);

  if (cursor) {
    context.beginPath();
    context.arc(cursor[0], cursor[1], JOINT_RADIUS + 5, 0, Math.PI * 2);
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2;
    context.stroke();
  }
  context.restore();
};
