import { canvas } from './elements';
import { draw } from './draw';
import { describeMode } from './modeText';
import { labelAddObject } from './editLabels';
import type { MapMode } from './modeText';
import { state } from './state';
import { NEUTRAL_OWNER, buildPlaceEdit, getNextUniqueNumber } from './selectionEdits';
import type { Placement } from './selectionEdits';
import { sendAdditions } from './objectEdits';
import { l10n } from '../../core/l10n';

export const placeObjects = (placements: readonly Placement[], owner = NEUTRAL_OWNER): void => {
  const first = getNextUniqueNumber(state.map.objects);
  const edits = placements.map((placement, at) => buildPlaceEdit(placement, owner, first + at));
  const label = placements.length === 1 ? labelAddObject(placements[0].template, false) : l10n.t('Add {0} objects', placements.length);

  sendAdditions({ edits, label }, placements.length);
};

export const setMode = (mode: MapMode | undefined): void => {
  state.mode = mode;
  canvas.style.cursor = mode ? 'copy' : 'crosshair';
  document.getElementById('modebar')!.hidden = !mode;
  draw();
  onModeChanged(describeMode(mode));
};

let onModeChanged: (hint: string) => void = () => {};

export const watchMode = (listener: (hint: string) => void): void => {
  onModeChanged = listener;
};

export const placeAt = (x: number, y: number): void => {
  const mode = state.mode;

  if (mode?.kind !== 'place') {
    return;
  }
  placeObjects([{ template: mode.template, x, y, angle: 0 }]);
  setMode(undefined);
};
