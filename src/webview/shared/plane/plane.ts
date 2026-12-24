import { adoptStyle } from '../adoptStyle';
import { PLANE_STYLE } from './planeStyle';

export const ZOOM_LIMITS = [0.1, 2.5] as const;

const WHEEL_LINE_PIXELS = 100 / 3;
const WHEEL_PAGE_PIXELS = 400;

const WHEEL_STEP_PIXELS = 50;

const NOTCH_ZOOM = 1.18;

export interface WheelZoomInput {
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}

export const getWheelZoomFactor = ({ deltaY, deltaMode, ctrlKey }: WheelZoomInput): number => {
  const pixels = deltaY * (deltaMode === 1 ? WHEEL_LINE_PIXELS : deltaMode === 2 ? WHEEL_PAGE_PIXELS : 1);
  const step = Math.max(-WHEEL_STEP_PIXELS, Math.min(WHEEL_STEP_PIXELS, pixels));

  return ctrlKey ? Math.exp(-step * 0.01) : NOTCH_ZOOM ** (-step / WHEEL_STEP_PIXELS);
};

export interface Point {
  x: number;
  y: number;
}

export interface PlaneBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Plane {
  toPlane(clientX: number, clientY: number): Point;
  toViewport(point: Point): Point;
  panBy(dx: number, dy: number): void;
  zoomAt(clientX: number, clientY: number, factor: number): void;
  zoomTo(zoom: number, anchor?: Point): void;
  showAt(point: Point, zoom: number, margin: number): void;
  fit(bounds: PlaneBounds): void;
  centreOn(point: Point): void;
  readonly zoom: number;
  getVisibleBounds(): PlaneBounds;
  reserveRight(owner: string, width: number): void;
  getReservedRight(except?: string): number;
}

export const createPlane = (
  viewport: HTMLElement,
  world: HTMLElement,
  onChange: (zoom: number) => void,
): Plane => {
  let x = 40;
  let y = 40;
  let zoom = 1;
  let width = viewport.clientWidth;
  let height = viewport.clientHeight;
  const reserved = new Map<string, number>();

  adoptStyle(PLANE_STYLE);

  new ResizeObserver(() => {
    width = viewport.clientWidth;
    height = viewport.clientHeight;
  }).observe(viewport);

  const place = () => {
    world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    const step = 24 * zoom;

    viewport.style.backgroundSize = `${step}px ${step}px`;
    viewport.style.backgroundPosition = `${x}px ${y}px`;
    viewport.classList.toggle('far', zoom < 0.35);
  };
  const apply = () => {
    place();
    onChange(zoom);
  };
  const clampZoom = (value: number) =>
    Math.min(ZOOM_LIMITS[1], Math.max(ZOOM_LIMITS[0], value));
  const getReservedRight = (except?: string) =>
    [...reserved].reduce((sum, [owner, each]) => (owner === except ? sum : sum + each), 0);
  const getClearWidth = () => Math.max(width / 3, width - getReservedRight());
  const toPlane = (clientX: number, clientY: number): Point => {
    const box = viewport.getBoundingClientRect();

    return { x: (clientX - box.left - x) / zoom, y: (clientY - box.top - y) / zoom };
  };

  place();
  return {
    toPlane,
    toViewport: (point) => ({ x: point.x * zoom + x, y: point.y * zoom + y }),
    panBy(dx, dy) {
      x += dx;
      y += dy;
      apply();
    },
    zoomAt(clientX, clientY, factor) {
      const box = viewport.getBoundingClientRect();
      const before = { x: (clientX - box.left - x) / zoom, y: (clientY - box.top - y) / zoom };

      zoom = clampZoom(zoom * factor);
      x = clientX - box.left - before.x * zoom;
      y = clientY - box.top - before.y * zoom;
      apply();
    },
    zoomTo(level, anchor) {
      const box = viewport.getBoundingClientRect();
      const [clientX, clientY] = anchor
        ? [box.left + anchor.x * zoom + x, box.top + anchor.y * zoom + y]
        : [box.left + getClearWidth() / 2, box.top + box.height / 2];

      this.zoomAt(clientX, clientY, clampZoom(level) / zoom);
    },
    showAt(point, level, margin) {
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      zoom = clampZoom(level);
      x = margin - point.x * zoom;
      y = margin - point.y * zoom;
      apply();
    },
    fit(bounds) {
      width = viewport.clientWidth;
      height = viewport.clientHeight;

      const margin = 40;
      const spanX = Math.max(1, bounds.maxX - bounds.minX);
      const spanY = Math.max(1, bounds.maxY - bounds.minY);

      const clear = getClearWidth();

      zoom = clampZoom(
        Math.min(1, (clear - 2 * margin) / spanX, (height - 2 * margin) / spanY),
      );
      x = (clear - spanX * zoom) / 2 - bounds.minX * zoom;
      y = (height - spanY * zoom) / 2 - bounds.minY * zoom;
      apply();
    },
    centreOn(point) {
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      x = getClearWidth() / 2 - point.x * zoom;
      y = height / 2 - point.y * zoom;
      apply();
    },
    get zoom() {
      return zoom;
    },
    getVisibleBounds: () => ({
      minX: -x / zoom,
      minY: -y / zoom,
      maxX: (getClearWidth() - x) / zoom,
      maxY: (height - y) / zoom,
    }),
    reserveRight(owner, reservedWidth) {
      if ((reserved.get(owner) ?? 0) === reservedWidth) {
        return;
      }
      if (reservedWidth > 0) {
        reserved.set(owner, reservedWidth);
      } else {
        reserved.delete(owner);
      }
      onChange(zoom);
    },
    getReservedRight,
  };
};
