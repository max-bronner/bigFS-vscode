import type { GraphPort } from '../../game/objects/objectGraph';
import { l10n } from '../../core/l10n';
import type { Plane } from '../shared/plane/plane';
import { getNodeBounds } from '../shared/plane/planeNodes';
import type { PlaneNodes } from '../shared/plane/planeNodes';
import { READABLE_ZOOM, createViewFit } from '../shared/plane/viewFit';
import type { PageContext } from './pageState';

const FIRST_VIEW_MARGIN = 24;

export interface GraphViewFitContext extends PageContext {
  plane: Plane;
  nodes: PlaneNodes;
  notify(text: string): void;
  findPort(id: string): GraphPort | undefined;
}

export const createGraphViewFit = ({ state, elements: { viewport }, plane, nodes, notify, findPort }: GraphViewFitContext) => {
  const viewFit = createViewFit({ plane, viewport, nodes, selected: state.selected });

  const fitReadable = () => {
    viewFit.fitView();

    const placed = nodes.list();

    if (placed.length && plane.zoom < READABLE_ZOOM) {
      const object = state.graph?.nodes[0];
      const { minX, minY } = getNodeBounds(placed);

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

  const pulseNode = (target: string | undefined, describe?: (title: string) => string) => {
    const shown = viewFit.pulseNode(target) && state.views.get(target!);

    if (shown && describe) {
      notify(describe(shown.node.title));
    }
  };

  const revealLoaded = (portId: string) => pulseNode(findPort(portId)?.target, (title) => l10n.t('Loaded {0}', title));

  return {
    fitView: viewFit.fitView,
    fitReadable,
    showFirstView,
    zoomToLevel: viewFit.zoomToLevel,
    centreNode: viewFit.centreNode,
    zoomToNode: viewFit.zoomToNode,
    pulseNode,
    revealLoaded,
  };
};
