import { DEFAULT_TEXTURE_PART, MAX_BRUSH_TEXTURES, SCATTER_BOUNDS, getNewTextureWeight } from '../../game/mapbrush/mapBrush';
import type { BrushEdge, BrushTexture, BrushTextureCondition, BrushTexturePart } from '../../game/mapbrush/mapBrush';
import { TEXTURE_MERGES } from './brush/texturePaint';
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
  getRadiusScale(): number | undefined;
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
  createBandSelect?: (band: number | undefined) => HTMLSelectElement,
): BrushTextureForm => {
  const root = element('fieldset', undefined, 'brush-texture');
  const table = element('table', undefined, 'dict brush-rows');
  const header = element('tr');
  const rows: { name: HTMLInputElement; weight: HTMLInputElement; rule: HTMLSelectElement; value: HTMLInputElement; band: HTMLSelectElement | undefined }[] = [];
  const empty = element('div', l10n.t('No texture: strokes lay objects only. Add one to paint the ground too'), 'muted');
  const edge = element('select');
  const merge = element('select');
  const scale = element('input');
  const toolbar = element('div', undefined, 'toolbar');
  const optionGrid = element('div', undefined, 'brush-options');

  root.append(element('legend', l10n.t('Texture')));
  const columns: [string, string | undefined][] = [
    ['swatch', createSwatch ? '' : undefined],
    ['name', l10n.t('Texture')],
    ['cover', l10n.t('Cover %')],
    ['rule', l10n.t('Rule')],
    ['value', l10n.t('Value')],
    ['band', createBandSelect ? l10n.t('Band') : undefined],
    ['remove', ''],
  ];

  columns.filter(([, text]) => text !== undefined).forEach(([column, text]) => header.append(element('th', text, `column-${column}`)));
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
    const band = createBandSelect?.(texture.band);
    const inputs = { name, weight, rule, value, band };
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
    tr.append(...(createSwatch ? [cell(createSwatch(texture.name))] : []), cell(name), cell(weight), cell(rule), cell(value), ...(band ? [cell(band)] : []), cell(remove));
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
  merge.append(...TEXTURE_MERGES.map((choice) => Object.assign(element('option', choice.label), { value: choice.value })));
  merge.value = part?.merge ?? 'mixed';
  merge.setAttribute('aria-label', l10n.t('Merge'));
  merge.title = l10n.t('Which way a soft edge fades: Mixed sinks part of the rim under the ground so it breaks up, Outwards fades the texture out over the ground, Inwards fades the ground in over it');
  scale.type = 'number';
  scale.min = String(SCATTER_BOUNDS.radiusScale.min * 100);
  scale.max = String(SCATTER_BOUNDS.radiusScale.max * 100);
  scale.step = '5';
  scale.value = String(Math.round((part?.radiusScale ?? DEFAULT_TEXTURE_PART.radiusScale) * 100));
  scale.setAttribute('aria-label', l10n.t('Texture size, percent of the scatter size'));
  scale.title = l10n.t('The texture brush against the scatter area: 120 paints a rim a fifth wider than the objects reach');

  const edgeLabel = element('label');
  const mergeLabel = element('label');
  const scaleLabel = element('label');
  const showMerge = () => (mergeLabel.hidden = edge.value === 'hard');

  edgeLabel.append(l10n.t('Edge '), edge);
  mergeLabel.append(l10n.t('Merge '), merge);
  scaleLabel.append(l10n.t('Texture size % '), scale);
  edge.addEventListener('change', showMerge);
  showMerge();
  optionGrid.append(edgeLabel, mergeLabel, scaleLabel);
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
          ...(row.band?.value && { band: Number(row.band.value) }),
        })),
      edge: edge.value,
      merge: merge.value,
      radiusScale: Number(scale.value) / 100,
    }),
    add,
    getRadiusScale: () => (rows.some((row) => row.name.value.trim()) ? Number(scale.value) / 100 || DEFAULT_TEXTURE_PART.radiusScale : undefined),
    close: () => picker?.close(),
  };
};
