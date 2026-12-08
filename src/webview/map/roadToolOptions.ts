import { ROAD_CORNERS, type RoadCorner } from '../../formats/map/mapRoads';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';

export interface RoadToolValues {
  template: string | undefined;
  corner: RoadCorner;
  endCap: boolean;
}

export interface RoadToolOptions {
  readonly element: HTMLElement;
  readonly values: RoadToolValues;
  refresh(): void;
  setRoadTypes(names: readonly string[]): void;
  readonly roadTypes: readonly string[];
}

export const ROAD_TYPE_LIST_ID = 'roadTypeList';

export const createRoadToolOptions = (onChange: () => void): RoadToolOptions => {
  const values: RoadToolValues = { template: undefined, corner: 'broad', endCap: false };
  let roadTypes: string[] = [];
  const root = element('span', undefined, 'tool-option-group');
  const list = element('datalist');

  list.id = ROAD_TYPE_LIST_ID;

  const typeLabel = element('label', undefined, 'tool-option');
  const type = element('input');

  type.type = 'search';
  type.size = 14;
  type.setAttribute('list', ROAD_TYPE_LIST_ID);
  type.placeholder = l10n.t('Road type');
  type.title = l10n.t('The Road declaration a new segment is laid as · type to search');
  type.setAttribute('aria-label', l10n.t('Road type'));
  type.onchange = () => {
    const typed = type.value.trim();
    const known = roadTypes.find((name) => name.toLowerCase() === typed.toLowerCase());

    values.template = known ?? (typed || values.template);
    show();
    onChange();
  };
  typeLabel.append(l10n.t('Road '), type, list);

  const cornerLabel = element('label', undefined, 'tool-option');
  const corner = element('select');

  corner.append(...ROAD_CORNERS.map(({ corner: id, label }) => Object.assign(element('option', label), { value: id })));
  corner.title = l10n.t('How a new segment turns where it meets the one before: a broad curve, a tight one, or a sharp mitred corner');
  corner.setAttribute('aria-label', l10n.t('Join'));
  corner.onchange = () => {
    values.corner = corner.value as RoadCorner;
    onChange();
  };
  cornerLabel.append(l10n.t('Join '), corner);

  const cap = element('button', l10n.t('End cap'), 'tool-toggle');

  cap.type = 'button';
  cap.title = l10n.t('A new road\'s free ends fade out rather than stop square; the game draws it only where no other segment meets the end');
  cap.onclick = () => {
    values.endCap = !values.endCap;
    show();
    onChange();
  };

  const show = () => {
    type.value = values.template ?? '';
    corner.value = values.corner;
    cap.setAttribute('aria-pressed', String(values.endCap));
  };

  root.append(typeLabel, cornerLabel, cap);
  show();
  return {
    element: root,
    values,
    refresh: show,
    get roadTypes() {
      return roadTypes;
    },
    setRoadTypes(names) {
      roadTypes = [...names];
      list.replaceChildren(...roadTypes.map((name) => Object.assign(element('option'), { value: name })));
      values.template ??= roadTypes[0];
      show();
    },
  };
};
