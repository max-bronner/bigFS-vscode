import type { GraphPort } from '../../game/objects/objectGraph';
import { NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { l10n } from '../../core/l10n';
import type { Plane } from './plane';
import type { PageContext } from './pageState';

const FIRST_VIEW_MARGIN = 24;

const READABLE_ZOOM = 0.5;

export interface ViewFitContext extends PageContext {
  plane: Plane;
  notify(text: string): void;
  findPort(id: string): GraphPort | undefined;
}

export const createViewFit = ({ state, elements: { viewport }, plane, notify, findPort }: ViewFitContext) => {
  const getBounds = () => {
    const boxes = [...state.views.values()].map(({ node, measure }) => ({ ...state.positions[node.id], height: measure.height }));

    return {
      minX: Math.min(...boxes.map((box) => box.x)),
      minY: Math.min(...boxes.map((box) => box.y)),
      maxX: Math.max(...boxes.map((box) => box.x + NODE_WIDTH)),
      maxY: Math.max(...boxes.map((box) => box.y + box.height)),
    };
  };

  const fitView = () => {
    if (state.views.size) {
      plane.fit(getBounds());
    }
  };

  const fitReadable = () => {
    fitView();
    if (state.views.size && plane.zoom < READABLE_ZOOM) {
      const object = state.graph?.nodes[0];
      const { minX, minY } = getBounds();

      plane.showAt(object && state.views.has(object.id) ? state.positions[object.id] : { x: minX, y: minY }, 1, FIRST_VIEW_MARGIN);
      notify(l10n.t('Showing the start of the graph at full size. Fit (F) shows everything.'));
      state.isShowingStartHint = true;
    }
  };

  const showFirstView = () => {
    const object = state.graph?.nodes[0];
    const at = object && state.positions[object.id];

    if (at) {
      plane.showAt(at, 1, FIRST_VIEW_MARGIN);
    }
  };

  const getSelectionCentre = (): Point | undefined => {
    const boxes = [...state.selected].flatMap((id) => {
      const at = state.positions[id];
      const shown = state.views.get(id);

      return at && shown ? [{ ...at, height: shown.measure.height }] : [];
    });

    if (!boxes.length) {
      return undefined;
    }
    return {
      x: (Math.min(...boxes.map((box) => box.x)) + Math.max(...boxes.map((box) => box.x + NODE_WIDTH))) / 2,
      y: (Math.min(...boxes.map((box) => box.y)) + Math.max(...boxes.map((box) => box.y + box.height))) / 2,
    };
  };

  const zoomToLevel = (level: number) => plane.zoomTo(level, getSelectionCentre());

  const pulseNode = (target: string | undefined, describe?: (title: string) => string) => {
    const shown = target && state.views.get(target);
    const at = target && state.positions[target];

    if (!shown || !at) {
      return;
    }

    const visible = plane.getVisibleBounds();
    const isInView =
      at.x >= visible.minX && at.x + NODE_WIDTH <= visible.maxX && at.y >= visible.minY && at.y + shown.measure.height <= visible.maxY;

    if (!isInView) {
      plane.centreOn({ x: at.x + NODE_WIDTH / 2, y: at.y + Math.min(shown.measure.height, viewport.clientHeight / plane.zoom) / 2 });
    }
    shown.view.classList.remove('pulse');
    void shown.view.offsetWidth;
    shown.view.classList.add('pulse');
    if (describe) {
      notify(describe(shown.node.title));
    }
  };

  const centreNode = (id: string) => {
    const shown = state.views.get(id);
    const at = state.positions[id];

    if (!shown || !at) {
      return;
    }
    if (plane.zoom < READABLE_ZOOM) {
      plane.zoomTo(1);
    }
    plane.centreOn({ x: at.x + NODE_WIDTH / 2, y: at.y + Math.min(shown.measure.height, viewport.clientHeight / plane.zoom) / 2 });
  };

  const zoomToNode = (id: string) => {
    if (state.views.has(id)) {
      plane.zoomTo(1);
      centreNode(id);
    }
  };

  const revealLoaded = (portId: string) => pulseNode(findPort(portId)?.target, (title) => l10n.t('Loaded {0}', title));

  return { fitView, fitReadable, showFirstView, zoomToLevel, centreNode, zoomToNode, pulseNode, revealLoaded };
};
