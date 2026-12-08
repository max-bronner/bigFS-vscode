import { getAreaCentre, listMidpoints } from './areaEdits';
import type { AreaPoint } from './areaEdits';
import type { AreaToolPicture } from './areaTool';
import { isHighContrast } from './selectionPaint';
import { l10n } from '../../core/l10n';

export const WAYPOINT_COLOUR = '#4FC1FF';
export const AREA_COLOUR = '#D040E0';
export const BOUNDARY_COLOUR = '#E2C541';
export const FALLBACK_ERROR_COLOUR = '#BE1100';
export const HALO = 'rgba(0, 0, 0, 0.6)';

export const toRgb = (colour: string): [number, number, number] => {
  const text = colour.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/i.exec(text);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(text);
  const functional = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);

  if (short) {
    return [short[1], short[2], short[3]].map((digit) => parseInt(digit + digit, 16) / 255) as [number, number, number];
  }
  if (long) {
    return [long[1], long[2], long[3]].map((pair) => parseInt(pair, 16) / 255) as [number, number, number];
  }
  if (functional) {
    return [functional[1], functional[2], functional[3]].map((value) => Math.min(Number(value), 255) / 255) as [number, number, number];
  }
  return [1, 1, 1];
};

export const readErrorColour = (): string =>
  getComputedStyle(document.body).getPropertyValue('--vscode-inputValidation-errorBorder').trim() || FALLBACK_ERROR_COLOUR;

export type TraceLine = (points: readonly AreaPoint[], isClosed: boolean) => (readonly [number, number] | undefined)[];

export type GroundProjection = (x: number, y: number) => readonly [number, number] | undefined;

const VERTEX_SIZE = 8;
const MIDPOINT_SIZE = 6;
const CENTRE_RADIUS = 7;

export const strokeLine = (
  context: CanvasRenderingContext2D,
  line: readonly (readonly [number, number] | undefined)[],
  colour: string,
  width: number,
  dash: number[] = [],
) => {
  context.beginPath();
  let isDown = false;

  for (const at of line) {
    if (!at) {
      isDown = false;
    } else if (isDown) {
      context.lineTo(at[0], at[1]);
    } else {
      context.moveTo(at[0], at[1]);
      isDown = true;
    }
  }
  context.setLineDash(isHighContrast() ? [] : dash);
  context.strokeStyle = HALO;
  context.lineWidth = width + 2;
  context.stroke();
  context.setLineDash(dash);
  context.strokeStyle = colour;
  context.lineWidth = width;
  context.stroke();
  context.setLineDash([]);
};

export const paintSquare = (context: CanvasRenderingContext2D, [x, y]: readonly [number, number], size: number, fill: string | undefined, stroke: string) => {
  const half = size / 2;

  context.fillStyle = HALO;
  context.fillRect(x - half - 1.5, y - half - 1.5, size + 3, size + 3);
  if (fill) {
    context.fillStyle = fill;
    context.fillRect(x - half, y - half, size, size);
  }
  context.strokeStyle = stroke;
  context.lineWidth = 1.5;
  context.strokeRect(x - half + 0.75, y - half + 0.75, size - 1.5, size - 1.5);
};

export const paintAreaTool = (
  context: CanvasRenderingContext2D,
  picture: AreaToolPicture,
  areaPoints: (index: number) => readonly AreaPoint[] | undefined,
  project: GroundProjection,
  trace: TraceLine,
): void => {
  const width = isHighContrast() ? 3 : 2;

  context.save();
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (picture.flash) {
    strokeLine(context, trace(picture.flash.points, true), readErrorColour(), width + 1);
  }
  if (picture.draft?.length) {
    const points = picture.cursor ? [...picture.draft, picture.cursor] : picture.draft;

    strokeLine(context, trace(points, false), '#ffffff', width, [6, 4]);
    picture.draft.forEach((point, at) => {
      const shown = project(point[0], point[1]);

      if (shown) {
        paintSquare(context, shown, at === 0 && picture.draft!.length >= 3 ? VERTEX_SIZE + 4 : VERTEX_SIZE, AREA_COLOUR, '#ffffff');
      }
    });
  }

  const points = picture.handled === undefined ? undefined : areaPoints(picture.handled);

  if (points?.length) {
    const hovered = picture.hoveredHandle;

    listMidpoints(points).forEach((point, at) => {
      const shown = project(point[0], point[1]);

      if (shown) {
        const isHovered = hovered?.kind === 'midpoint' && hovered.at === at;

        paintSquare(context, shown, MIDPOINT_SIZE + (isHovered ? 2 : 0), isHovered ? AREA_COLOUR : undefined, isHovered ? '#ffffff' : AREA_COLOUR);
      }
    });
    points.forEach((point, at) => {
      const shown = project(point[0], point[1]);

      if (shown) {
        const isActive = picture.activeVertex === at || (hovered?.kind === 'vertex' && hovered.at === at);

        paintSquare(context, shown, VERTEX_SIZE, isActive ? '#ffffff' : AREA_COLOUR, isActive ? AREA_COLOUR : '#ffffff');
      }
    });

    const [cx, cy] = getAreaCentre(points);
    const centre = project(cx, cy);

    if (centre) {
      const radius = CENTRE_RADIUS + (hovered?.kind === 'centre' ? 1 : 0);

      context.beginPath();
      context.arc(centre[0], centre[1], radius + 1.5, 0, Math.PI * 2);
      context.fillStyle = HALO;
      context.fill();
      context.beginPath();
      context.arc(centre[0], centre[1], radius, 0, Math.PI * 2);
      context.fillStyle = hovered?.kind === 'centre' ? '#ffffff' : AREA_COLOUR;
      context.fill();
      context.strokeStyle = hovered?.kind === 'centre' ? AREA_COLOUR : '#ffffff';
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(centre[0] - radius + 2, centre[1]);
      context.lineTo(centre[0] + radius - 2, centre[1]);
      context.moveTo(centre[0], centre[1] - radius + 2);
      context.lineTo(centre[0], centre[1] + radius - 2);
      context.stroke();
      if (hovered?.kind === 'centre') {
        paintLabel(context, l10n.t('Move area'), [centre[0], centre[1] - radius - 4]);
      }
    }
  }
  context.restore();
};

export const paintLinkDrag = (
  context: CanvasRenderingContext2D,
  from: readonly [number, number] | undefined,
  to: readonly [number, number] | undefined,
  label: string | undefined,
): void => {
  if (!from || !to) {
    return;
  }
  context.save();
  context.lineCap = 'round';
  strokeLine(context, [from, to], WAYPOINT_COLOUR, isHighContrast() ? 3 : 2, [6, 4]);
  if (label) {
    paintLabel(context, label, [to[0], to[1] - 10]);
  }
  context.restore();
};

export const paintLabel = (context: CanvasRenderingContext2D, text: string, [x, y]: readonly [number, number], colour = '#ffffff'): void => {
  context.save();
  context.font = '12px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'bottom';
  if (isHighContrast()) {
    const style = getComputedStyle(document.body);
    const width = context.measureText(text).width + 8;

    context.fillStyle = style.getPropertyValue('--vscode-editorWidget-background').trim() || '#000000';
    context.fillRect(x - width / 2, y - 17, width, 17);
    context.strokeStyle = style.getPropertyValue('--vscode-contrastBorder').trim() || '#ffffff';
    context.lineWidth = 1;
    context.strokeRect(x - width / 2 + 0.5, y - 16.5, width - 1, 16);
    context.fillStyle = style.getPropertyValue('--vscode-editorWidget-foreground').trim() || '#ffffff';
    context.fillText(text, x, y - 2);
  } else {
    context.lineWidth = 3;
    context.lineJoin = 'round';
    context.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    context.strokeText(text, x, y);
    context.fillStyle = colour;
    context.fillText(text, x, y);
  }
  context.restore();
};
