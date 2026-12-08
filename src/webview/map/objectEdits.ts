import { labelDelete, labelLink, labelMove, labelRaise } from './editLabels';
import { READ_ONLY_NOTICE, sendEdit } from './messaging';
import { showNotice } from '../shared/noticeBar';
import { formatWaypointLabel, roundTo, waypointsById } from './mapModel';
import { formatCount, listSelected, toAreaId, toObjectId } from './mapSelection';
import type { MapThingId } from './mapSelection';
import { announce } from './statusRegion';
import type { MapEdit } from '../../formats/map/mapEdit';
import { state } from './state';
import { buildKeyBatch } from './selectKeys';
import type { SelectKeyAction } from './selectKeys';
import type { LabelledEdits } from './selectionEdits';
import { buildWaterDelete, listSelectedWater } from './waterEdits';
import { l10n } from '../../core/l10n';

export const sendBatch = ({ edits, label }: LabelledEdits): void => sendAsOne(edits, label);

export const sendAdditions = (batch: LabelledEdits, count: number, onArrived?: () => void): void => {
  if (!count || state.readOnly) {
    sendBatch(batch);
    return;
  }
  state.pendingSelection = Array.from({ length: count }, (_, at) => state.map.objects.length + at);
  state.pendingArrival = onArrived;
  sendBatch(batch);
};

export const settlePendingAdditions = (): { indexes: number[]; onArrived: (() => void) | undefined } | undefined => {
  const indexes = state.pendingSelection;
  const onArrived = state.pendingArrival;

  state.pendingSelection = undefined;
  state.pendingArrival = undefined;
  return indexes?.every((index) => index < state.map.objects.length) ? { indexes, onArrived } : undefined;
};

export const runSelectKey = (action: SelectKeyAction, frame: () => void): boolean => {
  const indexes = listSelected(state.selection, 'object').filter((index) => state.map.objects[index]);

  if (action.kind === 'frame') {
    frame();
    return true;
  }
  if (action.kind === 'delete') {
    deleteSelected();
    return true;
  }
  if (!indexes.length) {
    return false;
  }
  if (state.readOnly) {
    showNotice(READ_ONLY_NOTICE);
    return true;
  }

  const batch = buildKeyBatch(action, state.map.objects, indexes);

  if (!batch || !batch.edits.length) {
    return true;
  }
  if ('count' in batch) {
    sendAdditions(batch, batch.count);
  } else {
    sendBatch(batch);
  }
  return true;
};

export const sendAsOne = (edits: MapEdit[], label: string): void => {
  if (edits.length === 1) {
    sendEdit({ ...edits[0], label });
  } else if (edits.length) {
    sendEdit({ kind: 'batch', label, edits });
  }
};

export const sendMoves = (indexes: readonly number[], origins: readonly (readonly [number, number])[], rise?: number): void => {
  const objects = indexes.flatMap((index) => state.map.objects[index] ?? []);
  const originOf = new Map(indexes.map((index, at) => [index, origins[at]]));

  if (rise !== undefined) {
    sendAsOne(
      objects.map((object) => ({ kind: 'object', index: object.index, z: roundTo(object.z) })),
      labelRaise(objects.length, rise),
    );
    announce(l10n.t('Raised {0}', formatCount(objects.length, 'object')));
    return;
  }

  const edits = objects.flatMap((object): MapEdit[] => {
    const origin = originOf.get(object.index);
    const isXKept = origin?.[0] === object.x;
    const isYKept = origin?.[1] === object.y;

    return isXKept && isYKept
      ? []
      : [{ kind: 'object', index: object.index, ...(isXKept ? {} : { x: roundTo(object.x) }), ...(isYKept ? {} : { y: roundTo(object.y) }) }];
  });

  if (!edits.length) {
    return;
  }
  sendAsOne(edits, labelMove(objects.length));
  announce(l10n.t('Moved {0}', formatCount(objects.length, 'object')));
};

export const deleteSelected = (): void => {
  const water = state.readOnly ? [] : listSelectedWater(state.selection, state.terrain);

  if (!water.length) {
    deleteSelectedWhere(() => true);
    return;
  }

  const objects = listSelected(state.selection, 'object').filter((index) => state.map.objects[index]);
  const areas = listSelected(state.selection, 'area').filter((index) => state.map.triggerAreas[index]);
  const waterBatch = buildWaterDelete(state.terrain, water);
  const label = objects.length || areas.length
    ? l10n.t('{0} and {1}', labelDelete(objects.length, areas.map((index) => state.map.triggerAreas[index].name)), waterBatch.label.replace(/^Delete /, ''))
    : waterBatch.label;

  state.selection.clear();
  sendAsOne(
    [...objects.map((index): MapEdit => ({ kind: 'objectDelete', index })), ...areas.map((index): MapEdit => ({ kind: 'areaDelete', index })), ...waterBatch.edits],
    label,
  );
};

export const deleteSelectedWhere = (
  isDeleted: (id: MapThingId) => boolean,
  label: (objects: number, areaNames: readonly string[]) => string = labelDelete,
): boolean => {
  if (state.readOnly) {
    return false;
  }

  const objects = listSelected(state.selection, 'object').filter((index) => state.map.objects[index] && isDeleted(toObjectId(index)));
  const areas = listSelected(state.selection, 'area').filter((index) => state.map.triggerAreas[index] && isDeleted(toAreaId(index)));

  if (!objects.length && !areas.length) {
    return false;
  }
  state.selection.clear();
  sendAsOne(
    [
      ...objects.map((index): MapEdit => ({ kind: 'objectDelete', index })),
      ...areas.map((index): MapEdit => ({ kind: 'areaDelete', index })),
    ],
    label(
      objects.length,
      areas.map((index) => state.map.triggerAreas[index].name),
    ),
  );
  return true;
};

export const toggleLink = (from: number, to: number, present: boolean): void => {
  const ids = waypointsById(state.map.objects);
  const name = (id: number) => {
    const waypoint = ids.get(id);

    return waypoint ? formatWaypointLabel(waypoint) : `#${id}`;
  };

  sendEdit({ kind: 'waypointLink', from, to, present, label: labelLink(name(from), name(to), present) });
};
