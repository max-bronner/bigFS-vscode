import { readCanvasTheme } from './readCanvasTheme';

export interface CurvePoint {
  frame: number;
  value: number;
}

export const sampleKeys = (points: readonly CurvePoint[], frame: number): number => {
  if (!points.length) {
    return 0;
  }
  for (let index = 0; index < points.length - 1; index++) {
    const a = points[index];
    const b = points[index + 1];

    if (frame < b.frame) {
      return frame <= a.frame ? a.value : a.value + (b.value - a.value) * ((frame - a.frame) / (b.frame - a.frame));
    }
  }
  return points[points.length - 1].value;
};

export const computeSizeAt = (start: number, rate: number, damping: number, age: number): number =>
  damping === 1 ? start + rate * age : start + (rate * (1 - damping ** age)) / (1 - damping);

export const drawCurveGrid = (ctx: CanvasRenderingContext2D, width: number, height: number, padding: number): void => {
  const theme = readCanvasTheme();

  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = theme.faint;
  for (let tenth = 0; tenth <= 10; tenth++) {
    const x = padding + (tenth / 10) * (width - 2 * padding);

    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
};
