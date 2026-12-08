import { l10n } from '../../core/l10n';
import { DEFAULT_SCATTER_OPTIONS, DEFAULT_TEXTURE_PART, MAX_BRUSH_ROWS, MAX_BRUSH_TEXTURES, MAX_MAP_BRUSHES, SCATTER_BOUNDS, createScatterRow, isBrushSorting, getNewTextureWeight, makeUniqueBrushName } from './mapBrush';
import type { MapBrush } from './mapBrush';
import { MAX_PALETTE_DEPTH } from './mapPalette';
import type { PaletteItem } from './mapPalette';

export interface TemplateAddition {
  template: string;
  weight?: number;
}

export interface BrushAdditions {
  templates: TemplateAddition[];
  textures: string[];
}

export interface BrushAddOutcome {
  brush: MapBrush;
  added: string[];
  present: string[];
  overCap: number;
}

export const weighTemplates = (templates: readonly string[], getSorting: (template: string) => string | undefined): TemplateAddition[] => {
  const counts = new Map<string, { template: string; count: number }>();

  for (const template of templates.filter((each) => isBrushSorting(getSorting(each)))) {
    const key = template.toLowerCase();
    const found = counts.get(key);

    if (found) {
      found.count++;
    } else {
      counts.set(key, { template, count: 1 });
    }
  }

  const sorted = [...counts.values()].sort((a, b) => b.count - a.count);
  const most = sorted[0]?.count ?? 1;

  return sorted.map(({ template, count }) => ({
    template,
    weight: Math.min(Math.max(Math.round((count / most) * 100), SCATTER_BOUNDS.weight.min), SCATTER_BOUNDS.weight.max),
  }));
};

export const readBrushAdditions = (item: PaletteItem): BrushAdditions => {
  const additions: BrushAdditions = { templates: [], textures: [] };
  const visit = (each: PaletteItem, depth: number) => {
    if (each.kind === 'template') {
      additions.templates.push({ template: each.name });
    } else if (each.kind === 'texture') {
      additions.textures.push(each.name);
    } else if (each.kind === 'palette' && depth < MAX_PALETTE_DEPTH) {
      each.items.forEach((child) => visit(child, depth + 1));
    }
  };

  visit(item, 0);
  return additions;
};

export const addToBrush = (brush: MapBrush, additions: BrushAdditions, getSorting: (template: string) => string | undefined): BrushAddOutcome => {
  const next = structuredClone(brush);
  const outcome: BrushAddOutcome = { brush: next, added: [], present: [], overCap: 0 };
  const rowNames = new Set(next.rows.map((row) => row.template.toLowerCase()));

  for (const { template, weight } of additions.templates) {
    if (rowNames.has(template.toLowerCase())) {
      outcome.present.push(template);
    } else if (next.rows.length >= MAX_BRUSH_ROWS) {
      outcome.overCap++;
    } else {
      next.rows.push({ ...createScatterRow(template, getSorting(template)), ...(weight !== undefined && { weight }) });
      rowNames.add(template.toLowerCase());
      outcome.added.push(template);
    }
  }
  for (const name of additions.textures) {
    const textures = next.texture?.textures ?? [];

    if (textures.some((texture) => texture.name.toLowerCase() === name.toLowerCase())) {
      outcome.present.push(name);
    } else if (textures.length >= MAX_BRUSH_TEXTURES) {
      outcome.overCap++;
    } else {
      next.texture = { ...DEFAULT_TEXTURE_PART, ...next.texture, textures: [...textures, { name, weight: getNewTextureWeight(textures.length) }] };
      outcome.added.push(name);
    }
  }
  return outcome;
};

export const createBrushFrom = (
  additions: BrushAdditions,
  brushes: readonly MapBrush[],
  getSorting: (template: string) => string | undefined,
): BrushAddOutcome | { error: string } => {
  const first = additions.templates[0]?.template ?? additions.textures[0];

  if (first === undefined) {
    return { error: l10n.t('Only objects and textures make a map brush') };
  }
  if (brushes.length >= MAX_MAP_BRUSHES) {
    return { error: l10n.t('Up to {0} map brushes are kept', MAX_MAP_BRUSHES) };
  }
  return addToBrush({ name: makeUniqueBrushName(first, brushes), rows: [], options: { ...DEFAULT_SCATTER_OPTIONS } }, additions, getSorting);
};

export const describeBrushAddOutcome = (outcome: BrushAddOutcome): string =>
  [
    outcome.added.length
      ? l10n.t('Added {0} to {1}', outcome.added.length === 1 ? outcome.added[0] : outcome.added.length, outcome.brush.name)
      : l10n.t('Nothing new for {0}', outcome.brush.name),
    outcome.present.length && l10n.t('{0} in it already', outcome.present.length),
    outcome.overCap && l10n.t('{0} past its limit of {1} objects and {2} textures', outcome.overCap, MAX_BRUSH_ROWS, MAX_BRUSH_TEXTURES),
  ]
    .filter(Boolean)
    .join(' · ');
