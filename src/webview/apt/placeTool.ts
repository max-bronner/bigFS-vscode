import type { Rect } from '../../formats/apt/aptMovie';
import { l10n } from '../../core/l10n';
import { byId } from './dom';
import { absoluteOf } from './placement';
import { findFreeDepth } from './inspector';
import type { Instance } from './instance';
import type { PlaceAt } from './protocol';
import { apply, invert } from './scene';
import { addTool, currentPlayer, getPixelSize, play, render, view } from './stage';
import type { StageTool } from './stagePointer';
import { state } from './state';

export interface Placement {
  name: string;
  bounds: Rect;
  paint?(ctx: CanvasRenderingContext2D): void;
  commit(at: PlaceAt): void;
}

const DRAG_PIXELS = 4;

const toTwips = (value: number) => Math.round(value * 20) / 20;

let pending: { placement: Placement; target: Instance } | undefined;
let start: [number, number] | undefined;
let end: [number, number] | undefined;
let isUniform = false;
let isRegistered = false;

const findTarget = (shownOnly: boolean): Instance | undefined => {
  const player = currentPlayer();
  const entered = !shownOnly && state.entered !== undefined ? player.find(state.entered) : undefined;
  const target = entered?.movie === state.movie && entered?.character?.type === 'sprite' ? entered : player.root;

  return target.movie === state.movie && (target.character?.type === 'sprite' || target.character?.type === 'movie')
    ? target
    : undefined;
};

const showBanner = () => {
  const banner = byId('placing');

  banner.hidden = !pending;
  if (!pending) {
    banner.replaceChildren();
    return;
  }

  const text = document.createElement('span');
  const cancel = document.createElement('button');

  text.textContent = l10n.t('Drag on the stage to place and size {0}, or click to place it at its own size. Shift keeps the shape.', pending.placement.name);
  cancel.textContent = l10n.t('Cancel');
  cancel.onclick = () => cancelPlacement();
  banner.replaceChildren(text, cancel);
};

export const cancelPlacement = (): void => {
  if (!pending) {
    return;
  }
  pending = undefined;
  start = end = undefined;
  showBanner();
  render();
};

const getPlacement = (target: Instance, bounds: Rect): Pick<PlaceAt, 'matrix' | 'translate'> => {
  const back = invert(absoluteOf(target));
  const from = apply(back, start!);
  const to = apply(back, end!);
  const [left, top, right, bottom] = bounds;
  const moved = Math.hypot(end![0] - start![0], end![1] - start![1]) / getPixelSize();

  if (moved < DRAG_PIXELS) {
    return { matrix: [1, 0, 0, 1], translate: [toTwips(from[0] - left), toTwips(from[1] - top)] };
  }

  let scaleX = Math.abs(to[0] - from[0]) / (right - left || 1);
  let scaleY = Math.abs(to[1] - from[1]) / (bottom - top || 1);

  if (isUniform) {
    scaleX = scaleY = Math.min(scaleX, scaleY);
  }
  scaleX ||= 0.01;
  scaleY ||= 0.01;

  return {
    matrix: [scaleX, 0, 0, scaleY],
    translate: [toTwips(Math.min(from[0], to[0]) - scaleX * left), toTwips(Math.min(from[1], to[1]) - scaleY * top)],
  };
};

const tool: StageTool = {
  down: (point, event) => {
    if (!pending || event.button !== 0) {
      return false;
    }
    start = end = point;
    isUniform = event.shiftKey;
    return true;
  },
  move: (point, event) => {
    if (!start) {
      return false;
    }
    end = point;
    isUniform = event.shiftKey;
    render();
    return true;
  },
  up: () => {
    if (!pending || !start) {
      return;
    }

    const { placement, target } = pending;
    const depth = findFreeDepth(target);
    const at: PlaceAt = { timeline: target.id, frame: target.frame, depth, ...getPlacement(target, placement.bounds) };

    pending = undefined;
    start = end = undefined;
    showBanner();
    state.inspected = `${target.path}/${depth}`;
    placement.commit(at);
    render();
  },
  draw: (ctx, pixel) => {
    if (!pending || !start) {
      return;
    }

    const { placement, target } = pending;
    const { matrix, translate } = getPlacement(target, placement.bounds);
    const [left, top, right, bottom] = placement.bounds;

    ctx.transform(...absoluteOf(target));
    ctx.transform(...matrix, ...translate);
    ctx.save();
    ctx.globalAlpha = 0.6;
    placement.paint?.(ctx);
    ctx.restore();
    ctx.lineWidth = pixel / Math.max(0.01, Math.abs(matrix[0]));
    ctx.strokeStyle = 'rgba(0,255,140,0.95)';
    ctx.strokeRect(left, top, right - left, bottom - top);
  },
  cursor: () => (pending ? 'crosshair' : undefined),
};

export const startPlacement = (placement: Placement, shownOnly = false): string | undefined => {
  if (view.interact) {
    byId('mode-inspect').click();
  }
  play(false);

  const target = findTarget(shownOnly);

  if (!target) {
    return l10n.t('Select the movie or one of its sprites to place into.');
  }
  if (!isRegistered) {
    isRegistered = true;
    addTool(tool);
  }
  pending = { placement, target };
  start = end = undefined;
  showBanner();
  render();
  return undefined;
};

window.addEventListener(
  'keydown',
  (event) => {
    if (pending && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelPlacement();
    }
  },
  true,
);
