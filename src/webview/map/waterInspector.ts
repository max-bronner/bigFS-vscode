import type { WaterFields, WaterTarget } from '../../formats/map/mapWaterEdit';
import type { MapWaveSettings } from '../../formats/map/mapWater';
import { addMapWaterChoices, listWaterChoices, type WaterChoiceField, type WaterChoices } from '../../game/terrain/waterAssetChoices';
import { element } from '../shared/element';
import { createSearchPicker } from '../shared/createSearchPicker';
import { createLiveEdits, type LiveField } from './createLiveEdits';
import type { MapActions } from './actions';
import { vscode } from './messaging';
import { sendBatch } from './objectEdits';
import { state } from './state';
import { buildWaterDelete, buildWaterFieldsSet, formatWaterName, toWaterId, WATER_NOUNS, type WaterThing } from './waterEdits';
import { l10n } from '../../core/l10n';
import { createColourPicker } from '../shared/createColourPicker';
import type { RgbaColour } from '../../core/rgbaColour';

type FieldControl =
  | { kind: 'text'; key: string; label: string; title?: string }
  | { kind: 'choice'; key: WaterChoiceField; label: string; title?: string }
  | { kind: 'number'; key: string; label: string; title?: string; isWhole?: boolean; step?: number; min?: number; max?: number }
  | { kind: 'flag'; key: string; label: string; title?: string }
  | { kind: 'colour'; key: string; label: string; title?: string };

const FIELDS: Record<WaterTarget, readonly FieldControl[]> = {
  lake: [
    { kind: 'text', key: 'name', label: l10n.t('Name') },
    { kind: 'number', key: 'height', label: l10n.t('Height'), title: l10n.t('The surface height, world units'), isWhole: true, min: 0, max: 65535 },
    { kind: 'choice', key: 'fxShader', label: l10n.t('Shader model'), title: l10n.t('The .w3d whose shader material holds the water\'s look') },
    { kind: 'choice', key: 'bumpTexture', label: l10n.t('Bump texture') },
    { kind: 'choice', key: 'skyTexture', label: l10n.t('Sky texture'), title: l10n.t('Mostly unused: the shader model\'s environment texture wins') },
    { kind: 'choice', key: 'depthColors', label: l10n.t('Depth colours'), title: l10n.t('A terrain texture the water\'s colour is looked up in by depth') },
    { kind: 'number', key: 'uvScrollSpeed', label: l10n.t('Scroll speed'), step: 0.01, title: l10n.t('How fast the surface texture scrolls') },
    { kind: 'flag', key: 'additiveBlend', label: l10n.t('Additive blend') },
  ],
  river: [
    { kind: 'text', key: 'name', label: l10n.t('Name') },
    { kind: 'number', key: 'height', label: l10n.t('Height'), title: l10n.t('The surface height, world units'), isWhole: true, min: 0, max: 65535 },
    { kind: 'choice', key: 'riverTexture', label: l10n.t('Texture') },
    { kind: 'choice', key: 'noiseTexture', label: l10n.t('Noise texture') },
    { kind: 'choice', key: 'alphaEdgeTexture', label: l10n.t('Edge texture'), title: l10n.t('The alpha texture the banks fade by') },
    { kind: 'choice', key: 'sparkleTexture', label: l10n.t('Sparkle texture') },
    { kind: 'colour', key: 'color', label: l10n.t('Colour') },
    { kind: 'number', key: 'alpha', label: l10n.t('Alpha'), title: l10n.t('Surface opacity, 0 to 1'), step: 0.05, min: 0, max: 1 },
    { kind: 'number', key: 'uvScrollSpeed', label: l10n.t('Scroll speed'), step: 0.01, title: l10n.t('How fast the flow texture scrolls') },
    { kind: 'flag', key: 'additiveBlend', label: l10n.t('Additive blend') },
    { kind: 'choice', key: 'minimumWaterLod', label: l10n.t('Minimum detail'), title: l10n.t('The lowest water detail level the river is drawn at') },
  ],
  wave: [
    { kind: 'text', key: 'name', label: l10n.t('Name') },
    { kind: 'choice', key: 'waveTexture', label: l10n.t('Texture'), title: l10n.t('The wave sprite\'s texture') },
    { kind: 'number', key: 'settings.finalWidth', label: l10n.t('Size'), title: l10n.t('Width along the shore a wave grows to, world units'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.finalHeight', label: l10n.t('Depth'), title: l10n.t('Depth across the shore a wave brakes to a stop over, world units'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.initialWidthFraction', label: l10n.t('Start width %'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.initialHeightFraction', label: l10n.t('Start depth %'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.initialVelocity', label: l10n.t('Speed'), title: l10n.t('Four world units a second for each'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.timeToFade', label: l10n.t('Fade ms'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.timeToCompress', label: l10n.t('Compress ms'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.timeOffsetSecondWave', label: l10n.t('Second wave ms'), isWhole: true, min: 0 },
    { kind: 'number', key: 'settings.distanceFromShore', label: l10n.t('From shore'), title: l10n.t('How far out to sea a wave starts, world units'), isWhole: true, min: 0 },
    { kind: 'flag', key: 'pcaWave', label: l10n.t('PCA wave'), title: l10n.t('The line gates a PCA water body\'s 3D waves instead of rolling sprite waves') },
  ],
};

type WaterRecord = Record<string, unknown>;

const readField = (record: WaterRecord, key: string): unknown =>
  key.startsWith('settings.') ? (record.settings as WaterRecord | undefined)?.[key.slice(9)] : record[key];

const toFields = (target: WaterTarget, key: string, value: unknown): WaterFields<WaterTarget> =>
  key.startsWith('settings.')
    ? ({ settings: { [key.slice(9)]: value } as Partial<MapWaveSettings> } as WaterFields<'wave'>)
    : ({ [key]: target === 'wave' && key === 'pcaWave' ? (value ? 1 : 0) : value } as WaterFields<WaterTarget>);

const listRecords = (target: WaterTarget): WaterRecord[] | undefined =>
  (target === 'lake' ? state.terrain?.water : target === 'river' ? state.terrain?.rivers : state.terrain?.waves) as WaterRecord[] | undefined;

const writeField = ({ target, index }: WaterThing, key: string, value: unknown): void => {
  const records = listRecords(target);
  const record = records?.[index];

  if (records && record) {
    records[index] = key.startsWith('settings.')
      ? { ...record, settings: { ...(record.settings as WaterRecord), [key.slice(9)]: value } }
      : { ...record, ...(toFields(target, key, value) as WaterRecord) };
  }
};

let choices: WaterChoices = listWaterChoices();
let areChoicesAsked = false;

const liveEdits = createLiveEdits();

let shown: { key: string; root: HTMLElement; update(): void } | undefined;

export const flushWaterEdit = (keep?: string): void => liveEdits.flush(keep);

export const receiveWaterChoices = (received: WaterChoices): void => {
  choices = received;
  shown?.update();
};

interface Control {
  element: HTMLElement;
  show(value: unknown): void;
}

interface ControlEvents {
  preview(value: unknown): void;
  keep(): void;
  commit(value: unknown): void;
  revert(): void;
}

const KEEPING_KEYS = new Set(['s', 'z', 'y']);

const keepBeforeShortcut = (event: KeyboardEvent): void => {
  if ((event.ctrlKey || event.metaKey) && KEEPING_KEYS.has(event.key.toLowerCase())) {
    liveEdits.flush();
  }
};

const createRow = (field: FieldControl, control: HTMLElement, tag: 'label' | 'div' = 'label'): HTMLElement => {
  const row = element(tag, undefined, 'field');

  if (field.title) {
    row.title = field.title;
  }
  row.append(element('span', field.label), control);
  return row;
};

const createNumberControl = (field: Extract<FieldControl, { kind: 'number' }>, events: ControlEvents): Control => {
  const input = element('input');

  input.type = 'number';
  input.step = String(field.step ?? (field.isWhole ? 1 : 'any'));
  if (field.min !== undefined) {
    input.min = String(field.min);
  }
  if (field.max !== undefined) {
    input.max = String(field.max);
  }
  input.addEventListener('input', () => {
    const number = Number(input.value.replace(',', '.'));
    const isValid =
      input.value.trim() !== '' &&
      Number.isFinite(number) &&
      (!field.isWhole || Number.isInteger(number)) &&
      (field.min === undefined || number >= field.min) &&
      (field.max === undefined || number <= field.max);

    input.classList.toggle('invalid', !isValid);
    if (isValid) {
      events.preview(number);
    }
  });
  input.addEventListener('blur', () => events.keep());
  input.addEventListener('keydown', (event) => {
    keepBeforeShortcut(event);
    if (event.key === 'Enter') {
      events.keep();
    } else if (event.key === 'Escape') {
      events.revert();
      event.stopPropagation();
    }
  });
  input.setAttribute('aria-label', field.label);
  input.disabled = state.readOnly;
  return {
    element: createRow(field, input),
    show(value) {
      const text = String(field.isWhole ? value : Number(Number(value).toPrecision(6)));

      if (input.value === '' || Number(input.value.replace(',', '.')) !== Number(text)) {
        input.value = text;
      }
      input.classList.remove('invalid');
    },
  };
};

const createChoiceControl = (field: Extract<FieldControl, { kind: 'choice' }>, events: ControlEvents, listNames: () => string[]): Control => {
  let kept = '';
  const keep = (value: string) => {
    if (value !== kept) {
      kept = value;
      events.commit(value);
    }
  };
  const picker = createSearchPicker({ placeholder: '', label: field.label, isFreeText: true, onPick: keep });
  const input = picker.element.querySelector('input')!;

  input.addEventListener('focus', () => picker.setChoices(listNames()), { capture: true });
  input.addEventListener('input', () => {
    const typed = picker.getValue();

    if (listNames().some((name) => name.toLowerCase() === typed.toLowerCase())) {
      keep(typed);
    }
  });
  input.addEventListener('blur', () => keep(picker.getValue()));
  input.addEventListener('keydown', keepBeforeShortcut);
  input.disabled = state.readOnly;
  return {
    element: createRow(field, picker.element, 'div'),
    show(value) {
      const text = String(value ?? '');

      picker.setChoices(listNames());
      if (kept !== text || document.activeElement !== input) {
        picker.setValue(text);
      }
      kept = text;
    },
  };
};

const toBytes = ({ red, green, blue }: RgbaColour): number[] => [red, green, blue].map((channel) => Math.round(channel * 255));

const createFieldRow = (field: FieldControl, events: ControlEvents, listNames: (key: WaterChoiceField) => string[]): Control => {
  if (field.kind === 'number') {
    return createNumberControl(field, events);
  }
  if (field.kind === 'choice') {
    return createChoiceControl(field, events, () => listNames(field.key));
  }
  if (field.kind === 'colour') {
    const picker = createColourPicker({
      value: { red: 0, green: 0, blue: 0, alpha: 1 },
      label: field.label,
      shouldCommitOnClose: true,
      onInput: (colour) => events.preview(toBytes(colour)),
      onChange: (colour) => {
        events.preview(toBytes(colour));
        events.keep();
      },
    });

    picker.element.disabled = state.readOnly;
    picker.element.setAttribute('aria-label', field.label);
    return {
      element: createRow(field, picker.element),
      show(value) {
        const [red, green, blue] = (value as number[]).map((channel) => channel / 255);

        if (!picker.isOpen) {
          picker.value = { red, green, blue, alpha: 1 };
        }
      },
    };
  }

  const input = element('input');

  input.setAttribute('aria-label', field.label);
  input.disabled = state.readOnly;
  if (field.kind === 'flag') {
    input.type = 'checkbox';
    input.onchange = () => events.commit(input.checked);
    return {
      element: createRow(field, input),
      show: (value) => {
        input.checked = value === true || value === 1;
      },
    };
  }
  input.type = 'text';
  input.onchange = () => events.commit(input.value.trim());
  input.addEventListener('keydown', keepBeforeShortcut);
  return {
    element: createRow(field, input),
    show: (value) => {
      input.value = String(value ?? '');
    },
  };
};

const buildInspector = (thing: WaterThing, actions: MapActions): { root: HTMLElement; update(): void } => {
  const { target, index } = thing;
  const id = toWaterId(thing);
  const root = element('div', undefined, 'water-inspector');
  const heading = element('h3');
  const bar = element('div', undefined, 'toolbar');
  const goTo = element('button', l10n.t('Go to'));
  const remove = element('button', l10n.t('Delete'), 'edit-only');
  const fields = element('div', undefined, 'water-fields');
  const footer = element('p', undefined, 'muted');

  goTo.onclick = () => actions.goTo(id);
  remove.title = l10n.t('Shift+Delete in the Water tool');
  remove.onclick = () => {
    flushWaterEdit();
    state.selection.delete(id);
    sendBatch(buildWaterDelete(state.terrain, [thing]));
  };
  bar.append(goTo, remove);

  const readRecord = () => listRecords(target)?.[index];
  const listNames = (key: WaterChoiceField): string[] =>
    addMapWaterChoices(choices, [...(state.terrain?.water ?? []), ...(state.terrain?.rivers ?? []), ...(state.terrain?.waves ?? [])])[key];
  const controls = FIELDS[target].map((field) => {
    const send = (value: unknown) => {
      if (field.key === 'name' && !value) {
        return;
      }
      sendBatch(buildWaterFieldsSet(state.terrain, thing, toFields(target, field.key, value)));
    };
    const show = (value: unknown) => {
      writeField(thing, field.key, value);
      actions.previewWater();
    };
    const live: LiveField = {
      id,
      key: field.key,
      read: () => readField(readRecord() ?? {}, field.key),
      show,
      send,
    };
    const control: Control = createFieldRow(
      field,
      {
        preview(value) {
          if (readRecord()) {
            liveEdits.preview(live, value);
          }
        },
        keep: () => liveEdits.keep(id, field.key),
        commit(value) {
          if (field.kind === 'flag') {
            show(value);
          }
          send(value);
        },
        revert() {
          const reverted = liveEdits.revert(id, field.key);

          if (reverted) {
            control.show(reverted.value);
          }
        },
      },
      listNames,
    );

    fields.append(control.element);
    return { field, control };
  });

  root.append(heading, bar, fields, footer);
  return {
    root,
    update() {
      const record = readRecord();

      if (!record) {
        return;
      }

      const count =
        target === 'river' ? l10n.t('{0} cross-sections', (record.lines as unknown[]).length) : l10n.t('{0} points', (record.points as unknown[]).length);

      heading.textContent = `${WATER_NOUNS[target][0].toUpperCase()}${WATER_NOUNS[target].slice(1)} ${formatWaterName(state.terrain, thing)}`;
      footer.textContent = l10n.t('{0} · id {1}', count, String(record.id));
      for (const { field, control } of controls) {
        if (!liveEdits.isPending(id, field.key)) {
          control.show(readField(record, field.key));
        }
      }
    },
  };
};

export const showWaterInspector = (container: HTMLElement, thing: WaterThing, actions: MapActions): void => {
  const record = listRecords(thing.target)?.[thing.index];

  if (!record) {
    container.replaceChildren();
    return;
  }
  if (!areChoicesAsked) {
    areChoicesAsked = true;
    vscode.postMessage({ kind: 'loadWaterChoices' });
  }

  const key = `${toWaterId(thing)} ${String(record.id)} ${state.readOnly}`;

  if (shown?.key !== key || shown.root.parentElement !== container) {
    shown = { key, ...buildInspector(thing, actions) };
    container.replaceChildren(shown.root);
  }
  shown.update();
};
