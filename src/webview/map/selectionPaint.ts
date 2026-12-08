import { getArrowLabel, type GizmoAxis } from './objectGizmo';
import type { WorldPoint } from './selectionShapes';
import { l10n } from '../../core/l10n';

export interface SelectionMark {
  ring: WorldPoint[];
  brackets: [WorldPoint, WorldPoint][];
  isBehind?: boolean;
}

export interface RingMark {
  ring: WorldPoint[];
  knob: WorldPoint;
  arc?: WorldPoint[];
  label?: string;
  labelAt?: WorldPoint;
  isHot?: boolean;
}

export interface ArrowMark {
  axis: GizmoAxis;
  from: WorldPoint;
  to: WorldPoint;
  isHot?: boolean;
}

export interface SelectionPicture {
  selected: SelectionMark[];
  dots?: WorldPoint[];
  hovered?: SelectionMark;
  ring?: RingMark;
  guide?: { line: WorldPoint[]; label: string };
  arrows?: ArrowMark[];
}

export const MAX_MARKS = 400;

export const splitMarked = <Thing>(selected: readonly Thing[]): { marked: Thing[]; dotted: Thing[] } => ({
  marked: selected.slice(-MAX_MARKS),
  dotted: selected.slice(0, Math.max(0, selected.length - MAX_MARKS)),
});

export const describeMarked = (count: number): string | undefined => (count > MAX_MARKS ? l10n.t('{0} of {1} marked', MAX_MARKS, count) : undefined);

export type CanvasProjection = (point: WorldPoint) => readonly [number, number] | undefined;

export const FALLBACK_ACCENT = '#3794FF';

const DARK_HALO = 'rgba(0, 0, 0, 0.6)';
const LIGHT_HALO = 'rgba(255, 255, 255, 0.8)';

const parseColour = (colour: string): [number, number, number] | undefined => {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(colour.trim())?.[1];

  if (hex) {
    const full = hex.length < 6 ? [...hex.slice(0, 3)].map((digit) => digit + digit).join('') : hex.slice(0, 6);

    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16) / 255) as [number, number, number];
  }

  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(colour.trim());

  return rgb ? [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255] : undefined;
};

export const getHalo = (colour: string): string => {
  const channels = parseColour(colour);

  if (!channels) {
    return DARK_HALO;
  }

  const [r, g, b] = channels.map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));

  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.12 ? LIGHT_HALO : DARK_HALO;
};

const KNOB_SIZE = 10;
const DOT_SIZE = 4;
const BEHIND_ALPHA = 0.3;
const BEHIND_DASH = [4, 4];
const GUIDE_DASH = [10, 6];

export const ARROW_COLOURS: Record<GizmoAxis, string> = { x: '#f0504a', y: '#62c440', height: '#4a9cf5' };
export const HOT_ARROW_COLOUR = '#ffd43b';
const ARROW_HEAD = 12;

export const isHighContrast = (): boolean =>
  document.body.classList.contains('vscode-high-contrast') || document.body.classList.contains('vscode-high-contrast-light');

export const readAccent = (): string => {
  const style = getComputedStyle(document.body);
  const colour = isHighContrast()
    ? style.getPropertyValue('--vscode-contrastActiveBorder').trim() || style.getPropertyValue('--vscode-focusBorder').trim()
    : style.getPropertyValue('--vscode-focusBorder').trim();

  return colour || FALLBACK_ACCENT;
};

const tracePaths = (context: CanvasRenderingContext2D, lines: readonly (readonly WorldPoint[])[], project: CanvasProjection) => {
  context.beginPath();
  for (const line of lines) {
    let isDown = false;

    for (const point of line) {
      const at = project(point);

      if (!at) {
        isDown = false;
      } else if (isDown) {
        context.lineTo(at[0], at[1]);
      } else {
        context.moveTo(at[0], at[1]);
        isDown = true;
      }
    }
  }
};

const strokeWithHalo = (
  context: CanvasRenderingContext2D,
  lines: readonly (readonly WorldPoint[])[],
  project: CanvasProjection,
  colour: string,
  width: number,
  dash: number[] = [],
) => {
  tracePaths(context, lines, project);
  context.setLineDash(isHighContrast() ? [] : dash);
  context.strokeStyle = getHalo(colour);
  context.lineWidth = width + 2;
  context.stroke();
  context.setLineDash(dash);
  context.strokeStyle = colour;
  context.lineWidth = width;
  context.stroke();
  context.setLineDash([]);
};

const paintText = (context: CanvasRenderingContext2D, text: string, [x, y]: readonly [number, number]) => {
  context.font = 'bold 12px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'bottom';
  context.lineWidth = 3;
  context.strokeStyle = DARK_HALO;
  context.strokeText(text, x, y - 8);
  context.fillStyle = '#ffffff';
  context.fillText(text, x, y - 8);
};

const paintMark = (
  context: CanvasRenderingContext2D,
  mark: SelectionMark,
  project: CanvasProjection,
  colour: string,
  width: number,
  dash?: number[],
) => {
  const alpha = context.globalAlpha;

  if (mark.isBehind) {
    context.globalAlpha = alpha * BEHIND_ALPHA;
  }
  strokeWithHalo(context, [mark.ring, ...mark.brackets], project, colour, width, mark.isBehind ? BEHIND_DASH : dash);
  context.globalAlpha = alpha;
};

const paintDots = (context: CanvasRenderingContext2D, points: readonly WorldPoint[], project: CanvasProjection, colour: string) => {
  const shown = points.flatMap((point) => {
    const at = project(point);

    return at ? [at] : [];
  });

  for (const [fill, radius] of [
    [getHalo(colour), DOT_SIZE / 2 + 1],
    [colour, DOT_SIZE / 2],
  ] as const) {
    context.beginPath();
    for (const [x, y] of shown) {
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, Math.PI * 2);
    }
    context.fillStyle = fill;
    context.fill();
  }
};

const paintArrow = (context: CanvasRenderingContext2D, arrow: ArrowMark, project: CanvasProjection, width: number) => {
  const from = project(arrow.from);
  const to = project(arrow.to);

  if (!from || !to) {
    return;
  }

  const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const back: [number, number] = [to[0] - ux * ARROW_HEAD, to[1] - uy * ARROW_HEAD];
  const head = [to, [back[0] - uy * ARROW_HEAD * 0.45, back[1] + ux * ARROW_HEAD * 0.45], [back[0] + uy * ARROW_HEAD * 0.45, back[1] - ux * ARROW_HEAD * 0.45]];
  const colour = arrow.isHot ? HOT_ARROW_COLOUR : ARROW_COLOURS[arrow.axis];
  const shaft = width + (arrow.isHot ? 2 : 1);
  const halo = getHalo(colour);

  for (const [stroke, lineWidth] of [
    [halo, shaft + 2],
    [colour, shaft],
  ] as const) {
    context.beginPath();
    context.moveTo(from[0], from[1]);
    context.lineTo(back[0], back[1]);
    context.strokeStyle = stroke;
    context.lineWidth = lineWidth;
    context.stroke();
  }
  context.beginPath();
  context.moveTo(head[0][0], head[0][1]);
  context.lineTo(head[1][0], head[1][1]);
  context.lineTo(head[2][0], head[2][1]);
  context.closePath();
  context.fillStyle = colour;
  context.strokeStyle = halo;
  context.lineWidth = 2;
  context.stroke();
  context.fill();
  paintText(context, getArrowLabel(arrow.axis), [to[0] + ux * 10, to[1] + uy * 10 + 6]);
};

export const paintSelection = (context: CanvasRenderingContext2D, picture: SelectionPicture, project: CanvasProjection): void => {
  const colour = readAccent();
  const width = isHighContrast() ? 3 : 2;

  context.save();
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (picture.hovered) {
    context.globalAlpha = 0.5;
    paintMark(context, picture.hovered, project, colour, width, [6, 4]);
    context.globalAlpha = 1;
  }
  for (const mark of picture.selected) {
    paintMark(context, mark, project, colour, width);
  }
  if (picture.dots?.length) {
    paintDots(context, picture.dots, project, colour);
  }

  const ring = picture.ring;

  if (ring) {
    strokeWithHalo(context, [ring.ring], project, colour, ring.isHot ? width + 2 : width);
    if (ring.arc) {
      strokeWithHalo(context, [ring.arc], project, colour, width + 3);
    }

    const knob = project(ring.knob);

    if (knob) {
      context.beginPath();
      context.arc(knob[0], knob[1], KNOB_SIZE / 2 + 1, 0, Math.PI * 2);
      context.fillStyle = getHalo(colour);
      context.fill();
      context.beginPath();
      context.arc(knob[0], knob[1], KNOB_SIZE / 2, 0, Math.PI * 2);
      context.fillStyle = colour;
      context.fill();
    }

    const labelAt = ring.label && ring.labelAt ? project(ring.labelAt) : undefined;

    if (labelAt && ring.label) {
      paintText(context, ring.label, labelAt);
    }
  }

  const guide = picture.guide;

  if (guide) {
    strokeWithHalo(context, [guide.line], project, colour, width, GUIDE_DASH);

    const end = guide.line.length ? project(guide.line[guide.line.length - 1]) : undefined;

    if (end) {
      paintText(context, guide.label, end);
    }
  }
  for (const arrow of picture.arrows ?? []) {
    paintArrow(context, arrow, project, width);
  }
  context.restore();
};
