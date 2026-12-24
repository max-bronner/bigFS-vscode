import { l10n } from '../../core/l10n';
import { listDefinitionFields } from '../../game/fx/composedEffect';
import type { EffectDefinition, EffectField, EffectModule } from '../../game/fx/composedEffect';
import { findModuleSlot, PARTICLE_MODULE_SLOTS } from '../../game/fx/particleModuleSlots';
import { element } from '../shared/element';
import { readRangeValue } from './chooseFieldControl';
import { createFieldRow } from './fieldControls';
import type { FieldPlace } from './fieldControls';
import { readTyping, restoreTyping } from './keepTyping';
import { createAlphaKeyEditor, createColourKeyEditor } from './keyEditors';
import { edit, findDefinition, post, state } from './page';
import { followShapeDrags } from './shapeHandles';

const SHOWN_UNWRITTEN = 3;
const KEY_EDITOR_WIDTH = 300;

const isKeyField = (field: EffectField) => field.descriptor.kind === 'colorKey' || field.descriptor.kind === 'alphaKey';

const openSections = new Map<string, boolean>();

const keepOpenState = (details: HTMLDetailsElement, key: string, isOpen: boolean) => {
  details.open = openSections.get(key) ?? isOpen;
  details.addEventListener('toggle', () => openSections.set(key, details.open));
};

const createFieldRows = (fields: readonly EffectField[], place: FieldPlace, isLocked: boolean): HTMLElement[] => {
  const shown = fields.filter((field) => !isKeyField(field));
  const written = shown.filter((field) => field.line !== undefined);
  const unwritten = shown.filter((field) => field.line === undefined);
  const rows = written.map((field) => createFieldRow(field, place, isLocked));

  if (unwritten.length <= SHOWN_UNWRITTEN) {
    return [...rows, ...unwritten.map((field) => createFieldRow(field, place, isLocked))];
  }

  const more = element('details', undefined, 'more-fields');

  keepOpenState(more, `${place.definition} more ${fields[0]?.name}`, false);
  more.append(element('summary', l10n.t('{0} more fields, at their defaults', unwritten.length)), ...unwritten.map((field) => createFieldRow(field, place, isLocked)));
  return [...rows, more];
};

const getKeySpan = (definition: EffectDefinition): number => {
  const fields = listDefinitionFields(definition);
  const life = readRangeValue(fields.find((field) => field.name === 'Lifetime')?.value)?.[1] ?? 30;
  const lastKey = Math.max(0, ...fields.filter(isKeyField).map((field) => Number(field.value?.trim().split(/\s+/).pop()) || 0));

  return Math.max(1, life, lastKey);
};

const createSection = (key: string, title: string, isOpen: boolean, heading: HTMLElement[] = []): { section: HTMLDetailsElement; body: HTMLElement } => {
  const section = element('details', undefined, 'section');
  const summary = element('summary');
  const body = element('div', undefined, 'section-body');

  summary.append(element('span', title), ...heading);
  keepOpenState(section, key, isOpen);
  section.append(summary, body);
  return { section, body };
};

const createModuleSection = (definition: EffectDefinition, module: EffectModule, isOpen: boolean, isFocused: boolean): HTMLElement => {
  const slot = findModuleSlot(module.slot);
  const heading: HTMLElement[] = [];

  if (module.kind !== undefined && slot && slot.kinds.length > 1) {
    const kinds = element('select', undefined, 'section-kind');

    kinds.setAttribute('aria-label', l10n.t('Kind of {0}', module.slot));
    kinds.append(...slot.kinds.map((each) => new Option(each.name ?? '', each.name ?? '', false, each.name?.toLowerCase() === module.kind?.toLowerCase())));
    kinds.addEventListener('click', (event) => event.stopPropagation());
    kinds.addEventListener('change', () => edit({ kind: 'changeModuleKind', definition: definition.id, line: module.line, moduleKind: kinds.value }));
    heading.push(kinds);
  } else if (module.kind) {
    heading.push(element('span', module.kind, 'section-kind muted'));
  }

  const remove = element('button', '×', 'section-remove');

  remove.title = l10n.t('Remove the {0} module', module.slot);
  remove.addEventListener('click', (event) => {
    event.preventDefault();
    edit({ kind: 'removeModule', definition: definition.id, line: module.line });
  });
  heading.push(remove);

  const { section, body } = createSection(`${definition.id} ${module.slot}`, module.slot, isOpen, heading);
  const place = { definition: definition.id, block: module.line };

  section.classList.toggle('focused', isFocused);
  if (isFocused) {
    section.open = true;
  }
  section.dataset.block = String(module.line);
  if (module.slot === 'Color') {
    body.append(createColourKeyEditor(definition.id, module.fields, getKeySpan(definition), KEY_EDITOR_WIDTH));
  } else if (module.slot === 'Alpha') {
    body.append(createAlphaKeyEditor(definition.id, module.fields, getKeySpan(definition), KEY_EDITOR_WIDTH));
  }
  body.append(...createFieldRows(module.fields, place, false));
  return section;
};

const createHead = (definition: EffectDefinition, title: string): HTMLElement => {
  const head = element('div', undefined, 'inspector-head');
  const source = element('div', undefined, 'inspector-source');
  const link = element('a', `${definition.source.path}:${definition.source.startLine + 1}`);

  link.title = l10n.t('Open the file at the definition');
  link.addEventListener('click', () => post({ kind: 'reveal', definition: definition.id, line: definition.source.startLine }));
  source.append(link);
  if (definition.source.isNew) {
    const name = element('input', undefined, 'inspector-name');

    name.type = 'text';
    name.spellcheck = false;
    name.value = definition.name;
    name.dataset.focusKey = 'name';
    name.setAttribute('aria-label', l10n.t('Name of {0}', definition.name));
    name.addEventListener('change', () => {
      const next = name.value.trim();

      if (next && next !== definition.name) {
        edit({ kind: 'rename', definition: definition.id, name: next });
      } else {
        name.value = definition.name;
      }
    });
    head.append(element('div', title, 'inspector-title'), name, element('span', l10n.t('New, not saved'), 'inspector-badge'));
    return head;
  }
  head.append(element('div', title, 'inspector-title'), source);
  if (definition.form === 'flat') {
    head.append(element('span', l10n.t('Flat ParticleSystem: previewed, not edited'), 'inspector-badge'));
  } else if (definition.source.isReadOnly) {
    const badge = element('span', l10n.t("Game file: an edit writes the mod's own version"), 'inspector-badge');

    badge.title = l10n.t("The first edit asks where to write and copies the game's file into the mod");
    head.append(badge);
  }
  return head;
};

followShapeDrags((place, field, value) => {
  const row = document.querySelector(`[data-focus-key="${CSS.escape(`${place.definition}:${field.name}:0`)}"]`)?.closest('.field-row');

  row?.replaceWith(createFieldRow({ ...field, value, line: field.line ?? place.block }, place));
});

export const renderInspector = (root: HTMLElement): void => {
  const selection = state.selection;
  const definition = findDefinition(selection?.definition);
  const scroll = root.scrollTop;
  const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.focusKey;
  const typing = readTyping(document.activeElement);

  if (!definition) {
    root.replaceChildren(element('div', l10n.t('Select a nugget, a system or a module in the outline'), 'inspector-empty'));
    return;
  }

  const parts: HTMLElement[] = [];
  const nugget = definition.nuggets.find((each) => each.line === selection?.block);

  if (nugget) {
    parts.push(createHead(definition, `${nugget.keyword} · ${definition.name}`));

    const { section, body } = createSection(`${definition.id} ${nugget.keyword}`, nugget.keyword, true);

    body.append(...createFieldRows(nugget.fields, { definition: definition.id, block: nugget.line }, false));
    parts.push(section);
  } else if (definition.kind === 'fxList') {
    parts.push(createHead(definition, definition.name));

    const { section, body } = createSection(`${definition.id} FXList`, 'FXList', true);

    body.append(
      element('div', l10n.t('{0} nuggets, run in file order', definition.nuggets.length), 'muted'),
      ...createFieldRows(definition.fields, { definition: definition.id, block: definition.source.startLine }, false),
    );
    parts.push(section);
  } else if (definition.form === 'flat') {
    parts.push(createHead(definition, definition.name));

    const { section, body } = createSection(`${definition.id} fields`, l10n.t('Fields'), true);

    body.append(...createFieldRows(definition.fields, { definition: definition.id, block: definition.source.startLine }, true));
    parts.push(section);
  } else {
    parts.push(createHead(definition, definition.name));

    const rank = (slot: string) => PARTICLE_MODULE_SLOTS.findIndex((each) => each.slot === slot);
    const modules = [...definition.modules].sort((a, b) => rank(a.slot) - rank(b.slot));
    const isModuleSelected = modules.some((module) => module.line === selection?.block);

    for (const module of modules) {
      const isFocused = module.line === selection?.block;

      parts.push(createModuleSection(definition, module, !isModuleSelected || isFocused, isFocused));
    }
  }
  root.replaceChildren(...parts);

  const focused = root.querySelector<HTMLElement>('.section.focused');

  if (focused) {
    focused.scrollIntoView({ block: 'nearest' });
  } else {
    root.scrollTop = scroll;
  }
  if (focusKey) {
    const byKey = (key: string) => root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`);
    let field = byKey(focusKey);

    if (field?.matches(':disabled')) {
      field = byKey(focusKey.replace(/:reset$/, ':0'));
    }

    for (let fold = field?.closest('details'); fold; fold = fold.parentElement?.closest('details')) {
      fold.open = true;
    }
    field?.focus({ preventScroll: true });
    if (field && typing) {
      restoreTyping(field, typing);
    }
  }
};
