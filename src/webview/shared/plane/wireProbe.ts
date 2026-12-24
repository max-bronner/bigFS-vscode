import type { Plane } from './plane';
import { SVG_NAMESPACE } from './wirePath';

const WIRE_REACH = 6;

export const createWireProbe = (wireLayer: SVGSVGElement, plane: Plane) => {
  const probe = document.createElementNS(SVG_NAMESPACE, 'path');

  probe.setAttribute('class', 'wire-probe');

  return (clientX: number, clientY: number, lines: Iterable<readonly [string, SVGPathElement]>): string | undefined => {
    const point = plane.toPlane(clientX, clientY);
    const reach = WIRE_REACH / plane.zoom;
    const at = new DOMPoint(point.x, point.y);

    if (probe.parentNode !== wireLayer) {
      wireLayer.append(probe);
    }
    probe.style.strokeWidth = String(2 * reach);
    for (const [id, line] of [...lines].reverse()) {
      const box = line.getBBox();

      if (point.x < box.x - reach || point.x > box.x + box.width + reach || point.y < box.y - reach || point.y > box.y + box.height + reach) {
        continue;
      }
      probe.setAttribute('d', line.getAttribute('d') ?? '');
      if (probe.isPointInStroke(at)) {
        return id;
      }
    }
    return undefined;
  };
};
