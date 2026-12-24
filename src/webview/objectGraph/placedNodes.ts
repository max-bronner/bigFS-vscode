import { NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import type { PlacedNode, PlaneNodes } from '../shared/plane/planeNodes';
import type { PageState } from './pageState';

export const createPlacedNodes = (state: PageState): PlaneNodes => {
  const find = (id: string): PlacedNode | undefined => {
    const at = state.positions[id];
    const shown = state.views.get(id);

    return at && shown ? { id, view: shown.view, x: at.x, y: at.y, width: NODE_WIDTH, height: shown.measure.height } : undefined;
  };

  return {
    list: () => [...state.views.keys()].flatMap((id) => find(id) ?? []),
    find,
  };
};
