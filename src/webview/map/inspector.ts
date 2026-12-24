import type { MapActions } from './actions';
import { showAreaInspector } from './areaInspector';
import { renderKeepingFocus } from './inspectorFields';
import { objectDetails } from './elements';
import { parseThingId } from './mapSelection';
import { showObject } from './objectDetails';
import { showRoadInspector } from './roadInspector';
import { state } from './state';
import { toWaterTarget } from './waterEdits';
import { flushWaterEdit, showWaterInspector } from './waterInspector';

export const showInspector = (actions: MapActions): void => {
  const lastId = [...state.selection].pop() ?? '';

  flushWaterEdit(lastId);
  renderKeepingFocus(objectDetails, lastId, () => renderInspector(actions, lastId));
};

const renderInspector = (actions: MapActions, lastId: string): void => {
  const last = parseThingId(lastId);

  if (!last || last.kind === 'object') {
    showObject(actions);
    return;
  }
  const water = toWaterTarget(last.kind);

  if (water) {
    showWaterInspector(objectDetails, { target: water, index: last.index }, actions);
    return;
  }
  objectDetails.replaceChildren();
  if (last.kind === 'area') {
    showAreaInspector(objectDetails, last.index, actions);
    return;
  }
  showRoadInspector(objectDetails, last.index, actions);
};
