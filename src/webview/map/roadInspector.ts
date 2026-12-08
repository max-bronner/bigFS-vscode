import { DEFAULT_MAX_ROAD_SEGMENTS, DEFAULT_MAX_ROAD_TYPES, ROAD_CORNERS, type RoadCorner } from '../../formats/map/mapRoads';
import { showNotice } from '../shared/noticeBar';
import { element } from '../shared/element';
import type { MapActions } from './actions';
import { roundTo } from './mapModel';
import { sendBatch } from './objectEdits';
import {
  buildRoadCorner,
  buildRoadDelete,
  buildRoadEndCap,
  buildRoadTypeChange,
  listRoadOf,
  listRoadSegments,
  type RoadLimits,
} from './roadEdits';
import { state } from './state';
import { l10n } from '../../core/l10n';

export interface RoadInspectorSources {
  getRoadTypes(): readonly string[];
  getLimits(): RoadLimits;
}

let sources: RoadInspectorSources = {
  getRoadTypes: () => [],
  getLimits: () => ({ maxSegments: DEFAULT_MAX_ROAD_SEGMENTS, maxTypes: DEFAULT_MAX_ROAD_TYPES }),
};

export const setRoadInspectorSources = (next: RoadInspectorSources): void => {
  sources = next;
};

export const showRoadInspector = (container: HTMLElement, index: number, actions: MapActions): void => {
  const segments = listRoadSegments(state.map.objects);
  const segment = segments[index];

  if (!segment) {
    return;
  }

  const objects = state.map.objects;
  const send = (batch: ReturnType<typeof buildRoadTypeChange>) => {
    if (batch && 'refusal' in batch) {
      showNotice(batch.refusal);
      actions.setSelection(new Set(state.selection));
    } else if (batch) {
      sendBatch(batch);
    }
  };

  const bar = element('div', undefined, 'toolbar');
  const goTo = element('button', l10n.t('Go to'));
  const removeSegment = element('button', l10n.t('Delete segment'), 'edit-only');
  const removeRoad = element('button', l10n.t('Delete road'), 'edit-only');

  goTo.onclick = () => actions.goTo(`road:${index}`);
  removeSegment.title = l10n.t('Delete in the Roads tool');
  removeSegment.onclick = () => {
    actions.setSelection(new Set());
    send(buildRoadDelete(objects, segments, [index]));
  };
  removeRoad.title = l10n.t('Every segment of this type joined to it end to end · Shift+Delete in the Roads tool');
  removeRoad.onclick = () => {
    actions.setSelection(new Set());
    send(buildRoadDelete(objects, segments, listRoadOf(segments, index), true));
  };
  bar.append(goTo, removeSegment, removeRoad);

  const fields = element('div', undefined, 'water-fields');
  const typeLabel = element('label', undefined, 'field');
  const type = element('input');
  const list = element('datalist');

  list.id = 'roadInspectorTypes';
  list.append(...sources.getRoadTypes().map((name) => Object.assign(element('option'), { value: name })));
  type.type = 'search';
  type.value = segment.template;
  type.setAttribute('list', list.id);
  type.setAttribute('aria-label', l10n.t('Road type'));
  type.onchange = () => {
    const typed = type.value.trim();
    const known = sources.getRoadTypes().find((name) => name.toLowerCase() === typed.toLowerCase());

    send(buildRoadTypeChange(objects, segments, [index], known ?? typed, sources.getLimits()));
  };
  typeLabel.title = l10n.t('The Road declaration the segment is drawn as; the game reads it from the start point, both points are named');
  typeLabel.append(element('span', l10n.t('Road')), type, list);

  const cornerLabel = element('label', undefined, 'field');
  const corner = element('select');

  corner.append(...ROAD_CORNERS.map(({ corner: id, label }) => Object.assign(element('option', label), { value: id })));
  corner.value = segment.corner;
  corner.setAttribute('aria-label', l10n.t('Join'));
  corner.onchange = () => send(buildRoadCorner(objects, segments, [index], corner.value as RoadCorner));
  cornerLabel.title = l10n.t('How the road turns where this segment meets the next: a corner under 27 degrees is always mitred');
  cornerLabel.append(element('span', l10n.t('Join')), corner);

  const caps = ([0, 1] as const).map((end) => {
    const label = element('label', undefined, 'field');
    const box = element('input');

    box.type = 'checkbox';
    box.checked = segment.caps[end];
    box.setAttribute('aria-label', end === 0 ? l10n.t('End cap at the start') : l10n.t('End cap at the end'));
    box.onchange = () => send(buildRoadEndCap(objects, segment, end, box.checked));
    label.title = l10n.t('The end fades out rather than stops square; drawn only where no other segment of the type meets it');
    label.append(element('span', end === 0 ? l10n.t('Start cap') : l10n.t('End cap')), box);
    return label;
  });

  for (const input of [type, corner, ...caps.map((label) => label.querySelector('input')!)]) {
    input.disabled = state.readOnly;
  }
  fields.append(typeLabel, cornerLabel, ...caps);
  container.append(
    element('h3', l10n.t('Road segment {0}', index + 1)),
    bar,
    fields,
    element('p', l10n.t('{0}, {1} to {2}, {3}', roundTo(segment.from[0]), roundTo(segment.from[1]), roundTo(segment.to[0]), roundTo(segment.to[1])), 'muted'),
  );
};
