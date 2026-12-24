import {
  CATALOGUE_BIOMES,
  OBJECT_SITUATIONS,
  OBJECT_TYPES,
  TEXTURE_SITUATIONS,
  TEXTURE_TYPES,
  getBiomeScore,
  type CatalogueEntry,
} from '../../game/mapgen/catalogue/catalogueModel';
import { MAX_USER_ENTRIES, USER_WEIGHT_BOUNDS, readUserAddition, type MergedCatalogue, type UserAddition, type UserCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import { element } from '../shared/element';
import type { BrushTexturePicker } from './brushTextureForm';
import type { HoverPreview } from '../shared/pickerPopup';
import type { TemplatePicker } from './templatePicker';
import { l10n } from '../../core/l10n';

export interface CatalogueSectionHost {
  request(): void;
  save(user: UserCatalogue): void;
  importList(): void;
  exportList(): void;
  createTemplatePicker?(onPick: (template: string) => void): TemplatePicker;
  createTexturePicker?(onPick: (name: string) => void): BrushTexturePicker;
  getThumbnail(template: string): string | null | undefined;
  requestThumbnail(template: string): void;
  getTextureSwatch(name: string, colour: readonly number[] | undefined): string;
  preview?: HoverPreview;
}

export interface CatalogueSection {
  readonly element: HTMLDetailsElement;
  setCatalogue(catalogue: MergedCatalogue | undefined, user: UserCatalogue, note?: string): void;
  showThumbnail(template: string): void;
  readonly templatePicker: TemplatePicker | undefined;
}

const MAX_ROWS = 150;

const THUMBNAILS_ASKED = 40;

const SOURCE_LABELS: Record<string, string> = { user: l10n.t('You'), override: l10n.t('Override'), ini: 'INI', retail: l10n.t('Shipped maps'), colour: 'Colour', name: l10n.t('Name') };

const createButton = (text: string, title: string, onClick: () => void): HTMLButtonElement => {
  const button = element('button', text);

  button.type = 'button';
  button.title = title;
  button.onclick = onClick;
  return button;
};

const createSelect = (label: string, choices: readonly (readonly [string, string])[], value: string): HTMLSelectElement => {
  const select = element('select');

  select.append(...choices.map(([choice, text]) => Object.assign(element('option', text), { value: choice })));
  select.value = value;
  select.setAttribute('aria-label', label);
  select.title = label;
  return select;
};

const toWords = (id: string): string => id.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

const sameKey = (kind: string, name: string) => `${kind}:${name.toLowerCase()}`;

export const createCatalogueSection = (host: CatalogueSectionHost): CatalogueSection => {
  const root = element('details', undefined, 'catalogue');
  const summary = element('summary', l10n.t('Generation catalogue'));
  const intro = element('div', l10n.t('What the map generator lays and why. Your list adds or excludes entries, for generation only.'), 'muted');
  const filters = element('div', undefined, 'toolbar catalogue-filters');
  const kind = createSelect(l10n.t('Kind'), [['texture', l10n.t('Textures')], ['object', l10n.t('Objects')]], 'texture');
  const type = createSelect(l10n.t('Type'), [['', l10n.t('Any type')]], '');
  const biome = createSelect(l10n.t('Biome'), [['', l10n.t('Any biome')], ...CATALOGUE_BIOMES.map((each) => [each, toWords(each)] as const)], '');
  const search = element('input');
  const usedOnly = element('input');
  const list = element('div', undefined, 'catalogue-list');
  const details = element('div', undefined, 'catalogue-details');
  const mine = element('div', undefined, 'catalogue-mine');
  const form = element('div', undefined, 'catalogue-form');
  const message = element('div', '', 'muted catalogue-message');
  let catalogue: MergedCatalogue | undefined;
  let user: UserCatalogue = { additions: [], exclusions: [] };
  let selected: CatalogueEntry | undefined;
  let isAsked = false;
  let templatePicker: TemplatePicker | undefined;
  let texturePicker: BrushTexturePicker | undefined;

  search.type = 'search';
  search.placeholder = l10n.t('Search');
  search.setAttribute('aria-label', l10n.t('Search the catalogue'));
  usedOnly.type = 'checkbox';
  usedOnly.checked = true;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', l10n.t('Catalogue entries'));
  form.hidden = true;

  const usedLabel = element('label');

  usedLabel.append(usedOnly, l10n.t(' Used only'));
  usedLabel.title = l10n.t('Only the entries the generator lays');
  filters.append(kind, type, biome, search, usedLabel);

  const say = (text: string) => (message.textContent = text);
  const save = (next: UserCatalogue) => {
    user = next;
    host.save(next);
  };

  const fillTypes = () => {
    const types: readonly string[] = kind.value === 'texture' ? TEXTURE_TYPES : OBJECT_TYPES;
    const previous = type.value;

    type.replaceChildren(...[['', l10n.t('Any type')], ...types.map((each) => [each, toWords(each)])].map(([value, text]) => Object.assign(element('option', text), { value })));
    type.value = types.includes(previous) ? previous : '';
  };

  const renderPreview = (entry: CatalogueEntry, isAsking = true): HTMLElement => {
    const swatch = element('span', undefined, 'catalogue-swatch');

    if (entry.kind === 'texture') {
      swatch.style.background = host.getTextureSwatch(entry.name, entry.colour);
    } else {
      const thumbnail = host.getThumbnail(entry.name);

      if (thumbnail) {
        swatch.style.background = `url(${thumbnail}) center / contain no-repeat`;
      } else if (thumbnail === undefined && isAsking) {
        host.requestThumbnail(entry.name);
      }
    }
    return swatch;
  };

  const describeBiomes = (entry: CatalogueEntry) =>
    Object.entries(entry.biomes)
      .sort(([, a], [, b]) => (b ?? 0) - (a ?? 0))
      .map(([each]) => toWords(each))
      .join(', ') || l10n.t('no biome');

  const showDetails = () => {
    details.replaceChildren();
    if (!selected) {
      return;
    }
    const entry = selected;
    const key = sameKey(entry.kind, entry.name);
    const isExcluded = user.exclusions.some((each) => sameKey(each.kind, each.name) === key);
    const isAdded = user.additions.some((each) => sameKey(each.kind, each.name) === key);
    const subtype = entry.kind === 'object' && entry.subtype ? ` (${toWords(entry.subtype)})` : '';
    const lines = [
      l10n.t('{0}{1} · {2} · confidence {3}%', toWords(entry.type), subtype, entry.isUsable ? l10n.t('used by the generator') : l10n.t('not used'), Math.round(entry.confidence * 100)),
      l10n.t('Biomes: {0}', describeBiomes(entry)),
      l10n.t('Situations: {0} · slope {1} to {2}', entry.situations.map(toWords).join(', ') || 'none', entry.slope[0], entry.slope[1]),
      ...(entry.kind === 'object' && entry.cluster ? [l10n.t('Groups of {0} to {1}, {2} apart{3}', entry.cluster.group[0], entry.cluster.group[1], entry.cluster.spacing, entry.buffer ? l10n.t(' · {0} buffer', entry.buffer) : '')] : []),
    ];
    const head = element('div', entry.name, 'label');
    const evidence = element('ul', undefined, 'catalogue-evidence');
    const actions = element('div', undefined, 'toolbar');

    evidence.append(...entry.evidence.map((each) => element('li', `${SOURCE_LABELS[each.source] ?? each.source}: ${each.note}`)));
    actions.append(
      createButton(isAdded ? l10n.t('Edit in my list') : l10n.t('Add to my list'), l10n.t('Choose its type, biomes, situations and weight for generation'), () => openForm(toAddition(entry), isAdded)),
      createButton(isExcluded ? l10n.t('Include') : l10n.t('Exclude'), isExcluded ? l10n.t('Let the generator lay it again') : l10n.t('Keep the generator from laying it'), () => {
        if (!isExcluded && user.exclusions.length >= MAX_USER_ENTRIES) {
          say(l10n.t('Up to {0} entries are excluded', MAX_USER_ENTRIES));
          return;
        }
        save({
          ...user,
          exclusions: isExcluded ? user.exclusions.filter((each) => sameKey(each.kind, each.name) !== key) : [...user.exclusions, { kind: entry.kind, name: entry.name }],
        });
        showDetails();
        showMine();
      }),
    );
    details.append(head, ...lines.map((line) => element('div', line, 'muted')), evidence, actions);
  };

  const showList = () => {
    list.replaceChildren();
    if (!catalogue) {
      list.append(element('div', isAsked ? l10n.t('Reading the catalogue of this map’s load order…') : '', 'muted'));
      return;
    }
    const words = search.value.trim().toLowerCase();
    const entries = (kind.value === 'texture' ? catalogue.textures : catalogue.objects)
      .filter(
        (entry) =>
          (!usedOnly.checked || entry.isUsable) &&
          (!type.value || entry.type === type.value) &&
          (!biome.value || ((entry.biomes as Record<string, number>)[biome.value] ?? 0) > 0) &&
          (!words || entry.name.toLowerCase().includes(words)),
      )
      .sort((a, b) => getBiomeScore(b, biome.value || undefined) - getBiomeScore(a, biome.value || undefined) || a.name.localeCompare(b.name));

    for (const [at, entry] of entries.slice(0, MAX_ROWS).entries()) {
      const row = element('div', undefined, 'catalogue-row');
      const sources = [...new Set(entry.evidence.map((each) => SOURCE_LABELS[each.source] ?? each.source))].join(' · ');

      row.setAttribute('role', 'option');
      row.title = `${entry.name}: ${sources}`;
      row.setAttribute('aria-selected', String(entry === selected));
      row.tabIndex = 0;
      row.classList.toggle('unused', !entry.isUsable);
      row.append(
        renderPreview(entry, at < THUMBNAILS_ASKED),
        element('span', entry.name, 'label'),
        element('span', `${toWords(entry.type)} · ${Math.round(entry.confidence * 100)}%`, 'muted'),
      );
      row.onclick = () => {
        selected = entry;
        showList();
        showDetails();
      };
      row.onkeydown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          row.click();
        }
      };
      row.onpointerenter = () => host.preview?.show(row, renderPreview(entry), `${entry.name} · ${describeBiomes(entry)}`);
      row.onpointerleave = () => host.preview?.hide();
      list.append(row);
    }
    list.append(
      element(
        'div',
        entries.length > MAX_ROWS ? l10n.t('{0} more: narrow the search', entries.length - MAX_ROWS) : entries.length ? l10n.t('{0} entries', entries.length) : l10n.t('Nothing matches'),
        'muted',
      ),
    );
  };

  const toAddition = (entry: CatalogueEntry): UserAddition =>
    user.additions.find((each) => sameKey(each.kind, each.name) === sameKey(entry.kind, entry.name)) ?? {
      kind: entry.kind,
      name: entry.name,
      type: entry.type,
      subtype: entry.kind === 'object' ? entry.subtype : undefined,
      biomes: Object.keys(entry.biomes).filter((each) => ((entry.biomes as Record<string, number>)[each] ?? 0) >= 0.5) as UserAddition['biomes'],
      situations: [...entry.situations],
      weight: 1,
    };

  const openForm = (addition: UserAddition, isListed: boolean) => {
    const types: readonly string[] = addition.kind === 'texture' ? TEXTURE_TYPES : OBJECT_TYPES;
    const situations: readonly string[] = addition.kind === 'texture' ? TEXTURE_SITUATIONS : OBJECT_SITUATIONS;
    const typeSelect = createSelect(l10n.t('Type'), types.map((each) => [each, toWords(each)] as const), addition.type);
    const subtype = element('input');
    const weight = element('input');
    const checks = (choices: readonly string[], chosen: readonly string[], legend: string) => {
      const set = element('fieldset', undefined, 'brush-fieldset catalogue-checks');
      const inputs = choices.map((choice) => {
        const input = element('input');
        const label = element('label');

        input.type = 'checkbox';
        input.checked = chosen.includes(choice);
        input.value = choice;
        label.append(input, ` ${toWords(choice)}`);
        set.append(label);
        return input;
      });

      set.prepend(element('legend', legend));
      return { set, read: () => inputs.filter((input) => input.checked).map((input) => input.value) };
    };
    const biomeChecks = checks(CATALOGUE_BIOMES, addition.biomes, l10n.t('Biomes'));
    const situationChecks = checks(situations, addition.situations, l10n.t('Situations'));
    const close = () => {
      form.hidden = true;
      form.replaceChildren();
    };
    const submit = () => {
      const read = readUserAddition({
        ...addition,
        type: typeSelect.value,
        subtype: subtype.value.trim() || undefined,
        biomes: biomeChecks.read(),
        situations: situationChecks.read(),
        weight: Number(weight.value),
      });

      if (!read) {
        say(l10n.t('This entry does not read; check its type'));
        return;
      }
      const others = user.additions.filter((each) => sameKey(each.kind, each.name) !== sameKey(read.kind, read.name));

      if (others.length >= MAX_USER_ENTRIES) {
        say(l10n.t('Up to {0} entries are added', MAX_USER_ENTRIES));
        return;
      }
      save({ ...user, additions: [...others, read] });
      say(l10n.t('{0} is in your list', read.name));
      close();
      showMine();
      showDetails();
    };

    subtype.value = addition.subtype ?? '';
    subtype.placeholder = addition.kind === 'object' ? l10n.t('conifer, small, fish…') : '';
    subtype.setAttribute('aria-label', l10n.t('Subtype'));
    subtype.hidden = addition.kind === 'texture';
    weight.type = 'number';
    weight.min = String(USER_WEIGHT_BOUNDS.min);
    weight.max = String(USER_WEIGHT_BOUNDS.max);
    weight.step = '0.1';
    weight.value = String(addition.weight);
    weight.setAttribute('aria-label', l10n.t('Weight against the typical entry of its type, 1'));
    weight.title = l10n.t('How often it is picked against the typical entry of its type, which is 1');

    const fields = element('div', undefined, 'brush-options');
    const bar = element('div', undefined, 'toolbar');
    const label = (text: string, control: HTMLElement) => {
      const wrapper = element('label');

      wrapper.append(`${text} `, control);
      return wrapper;
    };

    fields.append(label(l10n.t('Type'), typeSelect), label(l10n.t('Weight'), weight));
    if (addition.kind === 'object') {
      fields.append(label(l10n.t('Subtype'), subtype));
    }
    bar.append(
      createButton(isListed ? l10n.t('Save') : l10n.t('Add'), l10n.t('Keep it in your generation list'), submit),
      ...(isListed
        ? [
            createButton(l10n.t('Remove'), l10n.t('Take it off your list'), () => {
              save({ ...user, additions: user.additions.filter((each) => sameKey(each.kind, each.name) !== sameKey(addition.kind, addition.name)) });
              close();
              showMine();
              showDetails();
            }),
          ]
        : []),
      createButton(l10n.t('Cancel'), l10n.t('Close without saving'), close),
    );
    form.replaceChildren(element('div', `${addition.kind === 'texture' ? l10n.t('Texture') : l10n.t('Object')} ${addition.name}`, 'label'), fields, biomeChecks.set, situationChecks.set, bar);
    form.hidden = false;
    typeSelect.focus();
  };

  const addPicked = (entryKind: 'texture' | 'object', name: string) => {
    const found = catalogue && (entryKind === 'texture' ? catalogue.textures : catalogue.objects).find((entry) => entry.name.toLowerCase() === name.toLowerCase());

    openForm(
      found
        ? toAddition(found)
        : { kind: entryKind, name, type: entryKind === 'texture' ? 'grass' : 'prop', biomes: [...CATALOGUE_BIOMES], situations: [], weight: 1 },
      user.additions.some((each) => sameKey(each.kind, each.name) === sameKey(entryKind, name)),
    );
  };

  const showMine = () => {
    const rows = [
      ...user.additions.map((addition) => {
        const row = element('div', undefined, 'catalogue-row');

        row.append(
          element('span', addition.name, 'label'),
          element('span', l10n.t('{0} · {1} · weight {2}', toWords(addition.type), addition.biomes.map(toWords).join(', '), addition.weight), 'muted'),
          createButton(l10n.t('Edit'), l10n.t('Edit {0}', addition.name), () => openForm(addition, true)),
        );
        return row;
      }),
      ...user.exclusions.map((exclusion) => {
        const row = element('div', undefined, 'catalogue-row');

        row.append(
          element('span', exclusion.name, 'label'),
          element('span', l10n.t('excluded'), 'muted'),
          createButton(l10n.t('Include'), l10n.t('Let the generator lay {0} again', exclusion.name), () => {
            save({ ...user, exclusions: user.exclusions.filter((each) => each !== exclusion) });
            showMine();
            showDetails();
          }),
        );
        return row;
      }),
    ];
    const missing = catalogue?.missing.length ? [element('div', l10n.t('Not in this load order, so not laid: {0}', catalogue.missing.join(', ')), 'muted')] : [];

    mine.replaceChildren(element('div', l10n.t('My list'), 'catalogue-heading'), ...(rows.length ? rows : [element('div', l10n.t('Nothing added or excluded yet'), 'muted')]), ...missing, mineBar);
  };

  const mineBar = element('div', undefined, 'toolbar catalogue-actions');

  templatePicker = host.createTemplatePicker?.((template) => addPicked('object', template));
  texturePicker = host.createTexturePicker?.((name) => addPicked('texture', name));
  texturePicker?.refresh();
  mineBar.append(
    ...(texturePicker ? [texturePicker.element] : []),
    ...(templatePicker ? [templatePicker.element] : []),
    createButton(l10n.t('Import…'), l10n.t('Add the entries of a generation list JSON file'), () => host.importList()),
    createButton(l10n.t('Export…'), l10n.t('Save your generation list as JSON'), () => host.exportList()),
  );

  kind.onchange = () => {
    fillTypes();
    showList();
  };
  for (const control of [type, biome, usedOnly]) {
    control.onchange = showList;
  }
  search.oninput = showList;
  root.ontoggle = () => {
    if (root.open && !isAsked) {
      isAsked = true;
      host.request();
      showList();
    }
  };
  fillTypes();
  root.append(summary, intro, filters, list, details, form, mine, message);
  showList();
  showMine();

  return {
    element: root,
    setCatalogue(next, nextUser, note) {
      catalogue = next;
      user = nextUser;
      if (selected) {
        selected = (selected.kind === 'texture' ? next?.textures : next?.objects)?.find((entry: CatalogueEntry) => entry.name === selected!.name);
      }
      say(note ?? '');
      showList();
      showDetails();
      showMine();
    },
    showThumbnail(template) {
      const row = [...list.querySelectorAll<HTMLElement>('.catalogue-row')].find((each) => each.querySelector('.label')?.textContent?.toLowerCase() === template.toLowerCase());
      const entry = catalogue?.objects.find((each) => each.name.toLowerCase() === template.toLowerCase());

      if (row && entry) {
        row.firstElementChild?.replaceWith(renderPreview(entry));
      }
      templatePicker?.showThumbnail(template);
    },
    get templatePicker() {
      return templatePicker;
    },
  };
};
