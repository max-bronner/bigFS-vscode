import { DEFAULT_TEXTURE_PART, MAX_BRUSH_TEXTURES, SCATTER_BOUNDS, getNewTextureWeight } from '../../game/mapbrush/mapBrush';
import type { BrushEdge, BrushTexture, BrushTextureCondition, BrushTexturePart } from '../../game/mapbrush/mapBrush';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';

export interface BrushTexturePicker {
  readonly element: HTMLElement;
  refresh(): void;
  close(): void;
}

export interface BrushTextureForm {
  readonly element: HTMLElement;
  read(): unknown;
  add(name: string): boolean;
  close(): void;
}

const EDGES: readonly { value: BrushEdge; label: string }[] = [
  { value: 'hard', label: l10n.t('Hard') },
  { value: 'soft', label: l10n.t('Soft') },
  { value: 'noise', label: l10n.t('Noise') },
];

const RULES: readonly { value: BrushTextureCondition | ''; label: string }[] = [
  { value: '', label: l10n.t('Weighed') },
  { value: 'slopeAbove', label: l10n.t('Slope above °') },
  { value: 'heightBelow', label: l10n.t('Height below') },
  { value: 'heightAbove', label: l10n.t('Height above') },
];

const cell = (child: HTMLElement) => {
  const td = element('td');

  td.append(child);
  return td;
};

export const createBrushTextureForm = (
  part: BrushTexturePart | undefined,
  createPicker: ((onPick: (name: string) => void) => BrushTexturePicker) | undefined,
  createSwatch?: (name: string) => HTMLElement,
): BrushTextureForm => {
  const root = element('fieldset', undefined, 'brush-texture');
  const table = element('table', undefined, 'dict brush-rows');
  const header = element('tr');
  const rows: { name: HTMLInputElement; weight: HTMLInputElement; rule: HTMLSelectElement; value: HTMLInputElement }[] = [];
  const empty = element('div', l10n.t('No texture: strokes lay objects only. Add one to paint the ground too'), 'muted');
  const edge = element('select');
  const scale = element('input');
  const toolbar = element('div', undefined, 'toolbar');
  const optionGrid = element('div', undefined, 'brush-options');

  root.append(element('legend', l10n.t('Texture')));
  [createSwatch ? '' : undefined, l10n.t('Texture'), l10n.t('Cover %'), l10n.t('Rule'), l10n.t('Value'), ''].filter((text) => text !== undefined).forEach((text) => header.append(element('th', text)));
  table.append(header);

  const showEmpty = () => {
    empty.hidden = rows.length > 0;
    table.hidden = rows.length === 0;
  };

  const addRow = (texture: BrushTexture) => {
    if (rows.length >= MAX_BRUSH_TEXTURES) {
      return;
    }

    const tr = element('tr');
    const name = element('input');
    const weight = element('input');
    const rule = element('select');
    const value = element('input');

    name.value = texture.name;
    name.setAttribute('aria-label', l10n.t('Terrain type'));
    weight.type = 'number';
    weight.min = String(SCATTER_BOUNDS.weight.min);
    weight.max = String(SCATTER_BOUNDS.weight.max);
    weight.value = String(texture.weight);
    weight.setAttribute('aria-label', l10n.t('Cover: the percent of the brushed cells this texture paints; the rest stay as they were'));
    weight.title = weight.getAttribute('aria-label')!;
    rule.append(...RULES.map((choice) => Object.assign(element('option', choice.label), { value: choice.value })));
    rule.value = texture.condition ?? '';
    rule.setAttribute('aria-label', l10n.t('Rule: weighed, or a slope or height the cell passes to take this texture first'));
    value.type = 'number';
    value.value = texture.value === undefined ? '' : String(texture.value);
    value.setAttribute('aria-label', l10n.t('Degrees for a slope, world units for a height'));

    const showRule = () => {
      value.disabled = rule.value === '';
      weight.disabled = rule.value !== '';
    };
    const inputs = { name, weight, rule, value };
    const remove = element('button', '×');

    rule.onchange = showRule;
    remove.type = 'button';
    remove.title = l10n.t('Remove this texture');
    remove.onclick = () => {
      rows.splice(rows.indexOf(inputs), 1);
      tr.remove();
      showEmpty();
    };
    showRule();
    rows.push(inputs);
    tr.append(...(createSwatch ? [cell(createSwatch(texture.name))] : []), cell(name), cell(weight), cell(rule), cell(value), cell(remove));
    table.append(tr);
    showEmpty();
  };

  const add = (name: string): boolean => {
    if (rows.length >= MAX_BRUSH_TEXTURES || rows.some((row) => row.name.value.trim().toLowerCase() === name.toLowerCase())) {
      return false;
    }
    addRow({ name, weight: getNewTextureWeight(rows.length) });
    return true;
  };
  const picker = createPicker?.(add);

  edge.append(...EDGES.map((choice) => Object.assign(element('option', choice.label), { value: choice.value })));
  edge.value = part?.edge ?? DEFAULT_TEXTURE_PART.edge;
  edge.setAttribute('aria-label', l10n.t('Edge'));
  edge.title = l10n.t('How the painted texture meets the ground around it');
  scale.type = 'number';
  scale.min = String(SCATTER_BOUNDS.radiusScale.min * 100);
  scale.max = String(SCATTER_BOUNDS.radiusScale.max * 100);
  scale.step = '5';
  scale.value = String(Math.round((part?.radiusScale ?? DEFAULT_TEXTURE_PART.radiusScale) * 100));
  scale.setAttribute('aria-label', l10n.t('Texture size, percent of the scatter size'));
  scale.title = l10n.t('The texture brush against the scatter area: 120 paints a rim a fifth wider than the objects reach');

  const edgeLabel = element('label');
  const scaleLabel = element('label');

  edgeLabel.append(l10n.t('Edge '), edge);
  scaleLabel.append(l10n.t('Texture size % '), scale);
  optionGrid.append(edgeLabel, scaleLabel);
  if (picker) {
    toolbar.append(picker.element);
  } else {
    const add = element('button', l10n.t('Add texture'));

    add.type = 'button';
    add.onclick = () => {
      addRow({ name: '', weight: getNewTextureWeight(rows.length) });
      rows.at(-1)?.name.focus();
    };
    toolbar.append(add);
  }
  part?.textures.forEach(addRow);
  root.append(empty, table, toolbar, optionGrid);
  showEmpty();
  picker?.refresh();

  return {
    element: root,
    read: () => ({
      textures: rows
        .filter((row) => row.name.value.trim())
        .map((row) => ({
          name: row.name.value,
          weight: row.weight.value.trim() === '' ? undefined : Number(row.weight.value),
          ...(row.rule.value && { condition: row.rule.value, value: row.value.value.trim() === '' ? undefined : Number(row.value.value) }),
        })),
      edge: edge.value,
      radiusScale: Number(scale.value) / 100,
    }),
    add,
    close: () => picker?.close(),
  };
};
