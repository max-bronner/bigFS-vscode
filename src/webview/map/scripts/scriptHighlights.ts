import type { ScriptArrow, ScriptItem, ScriptPoint } from '../../../game/mapScripts/listScriptItems';
import { getMiddle } from '../../../game/mapScripts/listScriptItems';
import type { ScriptLine } from '../../../game/mapScripts/scriptNodes';
import { paintLabel, strokeLine, type GroundProjection, type TraceLine } from '../editPaint';

export interface ScriptPicture {
  items: ScriptItem[];
  arrows: ScriptArrow[];
  focus?: { item?: ScriptItem; line?: ScriptLine };
}

const COLOURS: Record<ScriptItem['kind'], string> = { area: '#ffd24a', waypoint: '#ffaa33', team: '#4fc3ff', unit: '#4fc3ff', path: '#c89bff' };
const ARROW = '#ff6f6f';
const MAX_LABELS = 12;
const DOT = 5;
const HEAD = 10;

export const isSameLine = (first: ScriptLine, second: ScriptLine): boolean =>
  first.part === second.part && first.group === second.group && first.index === second.index;

const isFocused = (picture: ScriptPicture, item: ScriptItem): boolean =>
  picture.focus?.item === item || (!!picture.focus?.line && item.lines.some((line) => isSameLine(line, picture.focus!.line!)));

const paintDot = (context: CanvasRenderingContext2D, [x, y]: readonly [number, number], colour: string, radius: number) => {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = colour;
  context.fill();
  context.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  context.lineWidth = 1.5;
  context.stroke();
};

const paintHead = (context: CanvasRenderingContext2D, from: readonly [number, number], to: readonly [number, number]) => {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);

  context.beginPath();
  context.moveTo(to[0], to[1]);
  for (const side of [-0.45, 0.45]) {
    context.lineTo(to[0] - Math.cos(angle + side) * HEAD, to[1] - Math.sin(angle + side) * HEAD);
  }
  context.closePath();
  context.fillStyle = ARROW;
  context.fill();
};

export const paintScriptPicture = (context: CanvasRenderingContext2D, picture: ScriptPicture, project: GroundProjection, trace: TraceLine): void => {
  context.save();
  for (const item of picture.items) {
    const strong = isFocused(picture, item);
    const colour = COLOURS[item.kind];

    if (item.kind === 'area') {
      const outline = trace(item.points, true);

      context.beginPath();
      outline.forEach((at, index) => at && (index ? context.lineTo(at[0], at[1]) : context.moveTo(at[0], at[1])));
      context.globalAlpha = strong ? 0.35 : 0.18;
      context.fillStyle = colour;
      context.fill();
      context.globalAlpha = 1;
      strokeLine(context, outline, colour, strong ? 4 : 2);
    } else {
      for (const [x, y] of item.points) {
        const at = project(x, y);

        if (at) {
          paintDot(context, at, colour, strong ? DOT + 3 : DOT);
        }
      }
    }
  }
  for (const { from, to, line } of picture.arrows) {
    const start = project(...from);
    const end = project(...to);

    if (start && end) {
      const strong = picture.focus?.line && isSameLine(line, picture.focus.line);

      strokeLine(context, [start, end], ARROW, strong ? 3.5 : 2, [7, 5]);
      paintHead(context, start, end);
    }
  }
  const isCrowded = picture.items.length > MAX_LABELS;

  for (const item of picture.items.filter((candidate) => !isCrowded || isFocused(picture, candidate))) {
    const middle: ScriptPoint | undefined = item.points.length ? getMiddle(item.points) : undefined;
    const at = middle && project(...middle);

    if (at) {
      paintLabel(context, item.name, [at[0], at[1] - DOT - 3], COLOURS[item.kind]);
    }
  }
  context.restore();
};
