import { element } from '../shared/element';
import { START_PLAYERS } from './waypointEdits';
import { l10n } from '../../core/l10n';

export const AREA_SNAP_GRID = 10;

export interface WaypointOptions {
  readonly element: HTMLElement;
  readonly prefix: string;
  readonly isLinkedToPrevious: boolean;
  readonly startPlayer: number | undefined;
  clearStart(): void;
  setStart(player: number): void;
}

export interface AreaOptions {
  readonly element: HTMLElement;
  readonly prefix: string;
  isSnapping(isCtrl: boolean): boolean;
}

const createNameField = (placeholder: string, title: string) => {
  const label = element('label', undefined, 'tool-option');
  const input = element('input');

  input.type = 'text';
  input.placeholder = placeholder;
  input.title = title;
  input.size = 10;
  input.setAttribute('aria-label', l10n.t('Name'));
  label.append(l10n.t('Name '), input);
  return { label, input };
};

const createToggle = (label: string, title: string, onChange: (isOn: boolean) => void) => {
  const button = element('button', label, 'tool-toggle');
  let isOn = false;

  button.type = 'button';
  button.title = title;
  button.setAttribute('aria-pressed', 'false');
  button.onclick = () => {
    isOn = !isOn;
    button.setAttribute('aria-pressed', String(isOn));
    onChange(isOn);
  };
  return button;
};

export const createWaypointOptions = (): WaypointOptions => {
  const root = element('span', undefined, 'tool-option-group');
  const name = createNameField(l10n.t('Waypoint'), l10n.t('The name placed waypoints start with, numbered after it'));
  const start = element('select');
  const startLabel = element('label', undefined, 'tool-option');
  let isLinked = false;

  start.append(
    Object.assign(element('option', l10n.t('None')), { value: '' }),
    ...Array.from({ length: START_PLAYERS }, (_, at) =>
      Object.assign(element('option', l10n.t('Player {0}', at + 1)), { value: String(at + 1) }),
    ),
  );
  start.title = l10n.t('Makes the next waypoint a player\'s start position, named Player_<n>_Start');
  start.setAttribute('aria-label', l10n.t('Start position'));
  startLabel.append(l10n.t('Start position '), start);
  root.append(
    name.label,
    createToggle(l10n.t('Link to previous'), l10n.t('Each placed waypoint links from the one placed or selected before it'), (isOn) => (isLinked = isOn)),
    startLabel,
  );
  return {
    element: root,
    get prefix() {
      return name.input.value.trim();
    },
    get isLinkedToPrevious() {
      return isLinked;
    },
    get startPlayer() {
      return start.value ? Number(start.value) : undefined;
    },
    clearStart() {
      start.value = '';
    },
    setStart(player) {
      start.value = String(player);
    },
  };
};

export const createAreaOptions = (): AreaOptions => {
  const root = element('span', undefined, 'tool-option-group');
  const name = createNameField(l10n.t('Area'), l10n.t('The name drawn areas start with, numbered after it'));
  let isSnap = false;

  root.append(
    name.label,
    createToggle(l10n.t('Snap'), l10n.t('Snap points to {0} · hold Ctrl to flip', AREA_SNAP_GRID), (isOn) => (isSnap = isOn)),
  );
  return {
    element: root,
    get prefix() {
      return name.input.value.trim();
    },
    isSnapping: (isCtrl) => isSnap !== isCtrl,
  };
};
