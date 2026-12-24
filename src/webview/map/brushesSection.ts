import {
  DEFAULT_SCATTER_OPTIONS,
  MAX_MAP_BRUSHES,
  MAX_BRUSH_ROWS,
  SCATTER_BOUNDS,
  createScatterRow,
  makeUniqueBrushName,
  readMapBrush,
} from '../../game/mapbrush/mapBrush';
import type { ScatterOptions, MapBrush, ScatterRow } from '../../game/mapbrush/mapBrush';
import { addToBrush, createBrushFrom, describeBrushAddOutcome, readBrushAdditions, weighTemplates } from '../../game/mapbrush/addToBrush';
import type { BrushAdditions } from '../../game/mapbrush/addToBrush';
import type { PaletteItem } from '../../game/mapbrush/mapPalette';
import { element } from '../shared/element';
import { createCheckMenu } from './checkMenu';
import { createBrushBandsForm } from './brushBandsForm';
import { createBrushTextureForm } from './brushTextureForm';
import type { BrushTexturePicker } from './brushTextureForm';
import { ITEM_DROP_EVENT, startItemDrag } from './itemDrag';
import type { ItemDropDetail } from './itemDrag';
import type { TemplatePicker } from './templatePicker';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import type { ThumbnailKind } from './thumbnailSlots';

export interface BrushesSectionHost {
  listSelectedTemplates(): string[];
  save(brushes: MapBrush[]): void;
  importBrushes(): void;
  exportBrushes(names: string[]): void;
  arm(name: string): void;
  capture(): void;
  getSorting(template: string): string | undefined;
  createTemplatePicker?(onPick: (template: string) => void): TemplatePicker;
  createTexturePicker?(onPick: (name: string) => void): BrushTexturePicker;
  createThumbnail?(kind: ThumbnailKind, name: string, size: number): HTMLElement;
}

export interface BrushesSection {
  readonly element: HTMLDetailsElement;
  setBrushes(brushes: readonly MapBrush[], armed: string | undefined): void;
  openNew(brush: MapBrush): void;
  say(text: string): void;
  readonly templatePicker: TemplatePicker | undefined;
}

const DELETE_CONFIRM_MS = 3000;
const LIST_THUMBNAILS = 4;

const ROTATIONS: readonly { value: ScatterRow['rotation']; label: string }[] = [
  { value: 'random', label: l10n.t('Random') },
  { value: 'snap', label: l10n.t('Snap') },
  { value: 'fixed', label: l10n.t('Fixed') },
];

const createButton = (text: string, title: string, onClick: () => void): HTMLButtonElement => {
  const button = element('button', text);

  button.type = 'button';
  button.title = title;
  button.onclick = onClick;
  return button;
};

const createNumberInput = (label: string, value: number | undefined, bounds: { min: number; max: number }, step: number): HTMLInputElement => {
  const input = element('input');

  input.type = 'number';
  input.min = String(bounds.min);
  input.max = String(bounds.max);
  input.step = String(step);
  input.value = value === undefined ? '' : String(value);
  input.setAttribute('aria-label', label);
  input.title = label;
  return input;
};

const labelled = (text: string, ...controls: HTMLElement[]): HTMLLabelElement => {
  const label = element('label');

  label.append(`${text} `, ...controls);
  return label;
};

const readInput = (input: HTMLInputElement): number | undefined => (input.value.trim() === '' ? undefined : Number(input.value));

interface RowInputs {
  template: string;
  weight: HTMLInputElement;
  rotation: HTMLSelectElement;
  degrees: HTMLInputElement;
  scaleMin: HTMLInputElement;
  scaleMax: HTMLInputElement;
  band: HTMLSelectElement;
}

export const createBrushesSection = (host: BrushesSectionHost): BrushesSection => {
  const root = element('details', undefined, 'brushes');
  const summary = element('summary', l10n.t('Map brushes'));
  const list = element('div', undefined, 'brush-list');
  const actions = element('div', undefined, 'toolbar brush-actions');
  const form = element('div', undefined, 'brush-form');
  const message = element('div', '', 'muted brush-message');
  let brushes: MapBrush[] = [];
  let armed: string | undefined;
  let picked: string | undefined;
  let deleteTimer: ReturnType<typeof setTimeout> | undefined;
  let templatePicker: TemplatePicker | undefined;
  let editing: { name: string | undefined; add(additions: BrushAdditions): void } | undefined;
  const getSorting = (template: string) => host.getSorting(template);

  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', l10n.t('Map brushes'));
  form.hidden = true;
  form.dataset.drop = 'form';
  form.addEventListener(ITEM_DROP_EVENT, (event) => {
    event.stopPropagation();
    editing?.add(readBrushAdditions((event as CustomEvent<ItemDropDetail>).detail.drag.item));
  });

  const getPicked = () => brushes.find((mapBrush) => mapBrush.name === picked);
  const say = (text: string) => (message.textContent = text);

  const save = (next: MapBrush[], pick?: string) => {
    picked = pick ?? picked;
    host.save(next);
  };

  const renderThumbnails = (mapBrush: MapBrush): HTMLElement => {
    const strip = element('span', undefined, 'brush-thumbnails');
    const shown: [ThumbnailKind, string][] = [
      ...mapBrush.rows.map((row): [ThumbnailKind, string] => ['model', row.template]),
      ...(mapBrush.texture?.textures ?? []).map((texture): [ThumbnailKind, string] => ['texture', texture.name]),
    ];

    strip.append(...(host.createThumbnail ? shown.slice(0, LIST_THUMBNAILS).map(([kind, name]) => host.createThumbnail!(kind, name, 18)) : []));
    return strip;
  };

  const dropOnBrush = (name: string, item: PaletteItem) => {
    const additions = readBrushAdditions(item);

    if (item.kind === 'brush') {
      return;
    }
    if (!additions.templates.length && !additions.textures.length) {
      say(l10n.t('Only objects and textures go into a map brush'));
      return;
    }
    if (editing?.name === name) {
      editing.add(additions);
      return;
    }
    addToSaved(name, additions);
  };

  const addToSaved = (name: string, additions: BrushAdditions) => {
    const mapBrush = brushes.find((each) => each.name === name);

    if (!mapBrush) {
      return;
    }

    const outcome = addToBrush(mapBrush, additions, getSorting);

    say(describeBrushAddOutcome(outcome));
    if (outcome.added.length) {
      save(
        brushes.map((each) => (each === mapBrush ? outcome.brush : each)),
        name,
      );
    }
  };

  list.dataset.drop = 'brushes';
  list.addEventListener(ITEM_DROP_EVENT, (event) => {
    const { item } = (event as CustomEvent<ItemDropDetail>).detail.drag;

    if (item.kind === 'brush') {
      return;
    }

    const result = createBrushFrom(readBrushAdditions(item), brushes, getSorting);

    if ('error' in result) {
      say(result.error);
      return;
    }
    say(l10n.t('Made the map brush {0}: double-click it to set it up', result.brush.name));
    save([...brushes, result.brush], result.brush.name);
  });

  const showList = () => {
    list.replaceChildren(
      ...brushes.map((mapBrush) => {
        const row = element('div', undefined, 'brush-row');
        const isArmed = mapBrush.name === armed;
        const objects = `${formatCount(mapBrush.rows.length, l10n.t('object'), l10n.t('objects'))}`;
        const textures = mapBrush.texture ? ` · ${formatCount(mapBrush.texture.textures.length, l10n.t('texture'), l10n.t('textures'))}` : '';

        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(mapBrush.name === picked));
        row.tabIndex = 0;
        row.title = isArmed
          ? l10n.t('Armed in the Map brush tool · Click to pick it and arm the Map brush tool (7) · double-click to edit · drag into a palette · drop objects and textures from the Palette here to add them')
          : l10n.t('Click to pick it and arm the Map brush tool (7) · double-click to edit · drag into a palette · drop objects and textures from the Palette here to add them');
        row.classList.toggle('armed', isArmed);
        row.dataset.drop = `brush:${mapBrush.name}`;
        row.addEventListener(ITEM_DROP_EVENT, (event) => {
          event.stopPropagation();
          dropOnBrush(mapBrush.name, (event as CustomEvent<ItemDropDetail>).detail.drag.item);
        });
        row.append(
          element('span', mapBrush.name, 'label'),
          renderThumbnails(mapBrush),
          element('span', `${objects}${textures}${isArmed ? l10n.t(' · armed') : ''}`, 'muted'),
        );
        row.onclick = () => {
          picked = mapBrush.name;
          showList();
          host.arm(mapBrush.name);
        };
        row.onpointerdown = (event) => startItemDrag(event, { item: { kind: 'brush', name: mapBrush.name } }, mapBrush.name);
        row.ondblclick = () => edit();
        row.onkeydown = (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            row.click();
          } else if (event.key === 'Delete') {
            event.preventDefault();
            remove();
          }
        };
        return row;
      }),
    );
    if (!brushes.length) {
      list.append(element('div', l10n.t('No map brushes yet. New makes one from the selected objects; Capture area makes one from a piece of the map.'), 'muted'));
    }
  };

  const openForm = (mapBrush: MapBrush, isNew: boolean) => {
    const name = element('input');
    const rowList = element('div', undefined, 'brush-objects');
    const rowInputs: RowInputs[] = [];
    const options = mapBrush.options;
    const empty = element('div', l10n.t('No objects: strokes paint texture only. Add object… picks one'), 'muted');
    const bandsForm = createBrushBandsForm(mapBrush.bands, () => {
      const size = readInput(optionInputs.get('size')!) ?? options.size;
      const radiusScale = textureForm.getRadiusScale();

      return { objects: size, texture: radiusScale === undefined ? undefined : (size * radiusScale) / 10 };
    });

    name.value = mapBrush.name;
    name.setAttribute('aria-label', l10n.t('Map brush name'));

    const showEmpty = () => (empty.hidden = rowInputs.length > 0);

    const addRow = (row: ScatterRow) => {
      const item = element('div', undefined, 'brush-object');
      const rotation = element('select');
      const inputs: RowInputs = {
        template: row.template,
        weight: createNumberInput(l10n.t('Weight, 1 to 100, against the other objects'), row.weight, SCATTER_BOUNDS.weight, 1),
        rotation,
        degrees: createNumberInput(l10n.t('Degrees: the step of Snap or the angle of Fixed'), row.degrees, SCATTER_BOUNDS.degrees, 1),
        scaleMin: createNumberInput(l10n.t('Least scale'), row.scaleMin, SCATTER_BOUNDS.scale, 0.05),
        scaleMax: createNumberInput(l10n.t('Greatest scale'), row.scaleMax, SCATTER_BOUNDS.scale, 0.05),
        band: bandsForm.createBandSelect(row.band),
      };
      const remove = createButton('×', l10n.t('Remove this object'), () => {
        rowInputs.splice(rowInputs.indexOf(inputs), 1);
        item.remove();
        showEmpty();
      });
      const head = element('div', undefined, 'brush-object-head');
      const fields = element('div', undefined, 'brush-object-fields');

      rotation.append(...ROTATIONS.map((choice) => Object.assign(element('option', choice.label), { value: choice.value })));
      rotation.value = row.rotation;
      rotation.setAttribute('aria-label', l10n.t('Turn'));
      rotation.onchange = () => (inputs.degrees.disabled = rotation.value === 'random');
      inputs.degrees.disabled = row.rotation === 'random';
      head.append(...(host.createThumbnail ? [host.createThumbnail('model', row.template, 24)] : []), element('span', row.template, 'label'), remove);
      fields.append(
        labelled(l10n.t('Weight'), inputs.weight),
        labelled(l10n.t('Turn'), rotation, inputs.degrees, element('span', '°')),
        labelled(l10n.t('Scale'), inputs.scaleMin, element('span', '–'), inputs.scaleMax),
        labelled(l10n.t('Band'), inputs.band),
      );
      item.append(head, fields);
      rowInputs.push(inputs);
      rowList.append(item);
      showEmpty();
    };

    const addTemplate = (template: string, weight?: number): boolean => {
      if (rowInputs.some((inputs) => inputs.template.toLowerCase() === template.toLowerCase())) {
        say(l10n.t('{0} is in this brush already', template));
      } else if (rowInputs.length >= MAX_BRUSH_ROWS) {
        say(l10n.t('A map brush holds up to {0} objects', MAX_BRUSH_ROWS));
      } else {
        addRow({ ...createScatterRow(template, getSorting(template)), ...(weight !== undefined && { weight }) });
        say('');
        return true;
      }
      return false;
    };

    rowList.append(empty);
    mapBrush.rows.forEach(addRow);
    showEmpty();

    const numberOptions: [keyof ScatterOptions, string, { min: number; max: number }, number][] = [
      ['size', l10n.t('Size'), SCATTER_BOUNDS.size, 5],
      ['density', l10n.t('Density per 100×100'), SCATTER_BOUNDS.density, 0.5],
      ['spacing', l10n.t('Spacing'), SCATTER_BOUNDS.spacing, 1],
      ['slopeMax', l10n.t('Slope max °'), SCATTER_BOUNDS.slopeMax, 1],
      ['heightMin', l10n.t('Height min'), SCATTER_BOUNDS.height, 1],
      ['heightMax', l10n.t('Height max'), SCATTER_BOUNDS.height, 1],
      ['clustering', l10n.t('Clustering %'), SCATTER_BOUNDS.percent, 5],
      ['edgeFalloff', l10n.t('Edge falloff %'), SCATTER_BOUNDS.percent, 5],
    ];
    const optionInputs = new Map<keyof ScatterOptions, HTMLInputElement>();
    const optionGrid = element('div', undefined, 'brush-options');

    for (const [key, label, bounds, step] of numberOptions) {
      const input = createNumberInput(label, options[key] as number | undefined, bounds, step);

      if (key === 'heightMin' || key === 'heightMax') {
        input.placeholder = l10n.t('any');
      }
      optionInputs.set(key, input);
      optionGrid.append(labelled(label, input));
    }

    const checks = (['avoidWater', 'avoidRoads', 'avoidFootprints'] as const).map((key) => {
      const input = element('input');
      const wrapper = element('label');

      input.type = 'checkbox';
      input.checked = options[key];
      wrapper.append(input, ` ${{ avoidWater: l10n.t('Avoid water'), avoidRoads: l10n.t('Avoid roads'), avoidFootprints: l10n.t('Avoid footprints') }[key]}`);
      optionGrid.append(wrapper);
      return [key, input] as const;
    });

    const textureForm = createBrushTextureForm(
      mapBrush.texture,
      host.createTexturePicker,
      host.createThumbnail && ((texture) => host.createThumbnail!('texture', texture, 20)),
      bandsForm.createBandSelect,
    );
    const picker = host.createTemplatePicker?.((template) => addTemplate(template));
    const close = () => {
      textureForm.close();
      picker?.close();
      templatePicker = undefined;
      editing = undefined;
      form.hidden = true;
      form.replaceChildren();
      actions.hidden = false;
    };
    const submit = () => {
      const raw = {
        name: name.value,
        rows: rowInputs.map((inputs) => ({
          template: inputs.template,
          weight: readInput(inputs.weight),
          rotation: inputs.rotation.value,
          degrees: readInput(inputs.degrees),
          scaleMin: readInput(inputs.scaleMin),
          scaleMax: readInput(inputs.scaleMax),
          ...(inputs.band.value && { band: Number(inputs.band.value) }),
        })),
        options: {
          ...Object.fromEntries([...optionInputs].map(([key, input]) => [key, readInput(input)])),
          ...Object.fromEntries(checks.map(([key, input]) => [key, input.checked])),
        },
        texture: textureForm.read(),
        bands: bandsForm.read(),
      };
      const read = readMapBrush(raw);

      if ('error' in read) {
        say(read.error);
        return;
      }

      const others = brushes.filter((each) => isNew || each.name !== mapBrush.name);
      const saved = { ...read.mapBrush, name: makeUniqueBrushName(read.mapBrush.name, others) };
      const next = isNew ? [...brushes, saved] : brushes.map((each) => (each.name === mapBrush.name ? saved : each));

      say('');
      close();
      save(next, saved.name);
      host.arm(saved.name);
    };

    const objectsBar = element('div', undefined, 'toolbar');
    const objects = element('fieldset', undefined, 'brush-fieldset');

    objectsBar.append(picker?.element ?? createButton(l10n.t('Add object'), l10n.t('Add a row'), () => undefined));
    objects.append(element('legend', l10n.t('Objects')), rowList, objectsBar);

    const nameRow = labelled(l10n.t('Name'), name);
    const saveBar = element('div', undefined, 'toolbar');

    saveBar.append(createButton(l10n.t('Save'), l10n.t('Keep the map brush in your user storage'), submit), createButton(l10n.t('Cancel'), l10n.t('Close without saving'), close));
    form.replaceChildren(nameRow, objects, optionGrid, textureForm.element, bandsForm.element, saveBar);
    form.oninput = () => bandsForm.refresh();
    bandsForm.refresh();
    templatePicker = picker;
    editing = {
      name: isNew ? undefined : mapBrush.name,
      add(additions) {
        const added = [
          ...additions.templates.filter(({ template, weight }) => addTemplate(template, weight)).map(({ template }) => template),
          ...additions.textures.filter((texture) => textureForm.add(texture)),
        ];

        say(added.length ? l10n.t('Added {0} to the form: Save keeps them', added.length === 1 ? added[0] : added.length) : l10n.t('Nothing new for this brush'));
      },
    };
    form.hidden = false;
    actions.hidden = true;
    root.open = true;
    name.focus();
  };

  const duplicate = () => {
      const mapBrush = getPicked();

      if (!mapBrush) {
        say(l10n.t('Pick a map brush first'));
      } else if (brushes.length < MAX_MAP_BRUSHES) {
        const copy = { ...structuredClone(mapBrush), name: makeUniqueBrushName(l10n.t('{0} copy', mapBrush.name), brushes) };

        save([...brushes, copy], copy.name);
      }
    };
  const edit = () => {
      const mapBrush = getPicked();

      if (mapBrush) {
        openForm(structuredClone(mapBrush), false);
      } else {
        say(l10n.t('Pick a map brush first'));
      }
    };
  const remove = (isFromMenu = false) => {
      const mapBrush = getPicked();

      if (!mapBrush) {
        say(l10n.t('Pick a map brush first'));
        return;
      }
      if (!deleteTimer) {
        if (!isFromMenu) {
          say(l10n.t('Delete again to delete {0}', mapBrush.name));
        }
        deleteTimer = setTimeout(() => {
          deleteTimer = undefined;
          say('');
        }, DELETE_CONFIRM_MS);
        return;
      }
      clearTimeout(deleteTimer);
      deleteTimer = undefined;
      say(l10n.t('Deleted {0}', mapBrush.name));
      picked = undefined;
      save(brushes.filter((each) => each !== mapBrush));
    };
  const manage = createCheckMenu(
    l10n.t('Manage'),
    l10n.t('Edit, duplicate, delete, import and export map brushes'),
    () => [
      { label: l10n.t('Edit…'), onSelect: edit },
      { label: l10n.t('Duplicate'), onSelect: duplicate },
      { label: deleteTimer ? l10n.t('Delete? Click again') : l10n.t('Delete'), keepsOpen: !deleteTimer && !!getPicked(), onSelect: () => remove(true) },
      { label: l10n.t('Import…'), isSeparated: true, onSelect: () => host.importBrushes() },
      { label: l10n.t('Export…'), onSelect: () => host.exportBrushes(picked ? [picked] : []) },
    ],
    'below-end',
  );

  actions.append(
    createButton(l10n.t('New'), l10n.t('New map brush, holding the selected objects\' templates when any are selected'), () => {
      if (brushes.length >= MAX_MAP_BRUSHES) {
        say(l10n.t('Up to {0} map brushes are kept', MAX_MAP_BRUSHES));
        return;
      }

      const templates = [...new Set(host.listSelectedTemplates())].slice(0, MAX_BRUSH_ROWS);

      openForm(
        { name: makeUniqueBrushName(l10n.t('Map brush'), brushes), rows: templates.map((template) => createScatterRow(template, host.getSorting(template))), options: { ...DEFAULT_SCATTER_OPTIONS } },
        true,
      );
    }),
    createButton(l10n.t('Capture area'), l10n.t('New map brush from the objects and textures in an area: the selected trigger area or objects, else a rectangle you drag on the map'), () => {
      if (brushes.length >= MAX_MAP_BRUSHES) {
        say(l10n.t('Up to {0} map brushes are kept', MAX_MAP_BRUSHES));
      } else {
        host.capture();
      }
    }),
    createButton(l10n.t('Add selection'), l10n.t("Add the selected objects' templates to the picked map brush, each weighed by how often it is selected"), () => {
      const mapBrush = getPicked();
      const templates = host.listSelectedTemplates();

      if (!mapBrush) {
        say(l10n.t('Pick a map brush first'));
      } else if (!templates.length) {
        say(l10n.t('Select objects on the map first'));
      } else {
        const weighed = weighTemplates(templates, getSorting);

        if (weighed.length) {
          addToSaved(mapBrush.name, { templates: weighed, textures: [] });
        } else {
          say(l10n.t('The selection holds only sounds and system objects, which no brush lays'));
        }
      }
    }),
  );
  summary.append(manage.element);
  root.open = true;
  root.append(summary, list, actions, form, message);
  showList();

  return {
    element: root,
    setBrushes(next, nextArmed) {
      brushes = [...next];
      armed = nextArmed;
      if (picked && !brushes.some((mapBrush) => mapBrush.name === picked)) {
        picked = undefined;
      }
      picked ??= armed;
      showList();
    },
    openNew(brush) {
      openForm({ ...brush, name: makeUniqueBrushName(brush.name, brushes) }, true);
    },
    say,
    get templatePicker() {
      return templatePicker;
    },
  };
};
