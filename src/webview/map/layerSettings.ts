import { isBoolean, isOneOf } from '../shared/createPreviewSettings';
import type { SettingRules } from '../shared/createPreviewSettings';
import type { AreaNameMode, MapLayers } from './state';
import type { ViewKind } from './barLayout';
import type { MapToolId } from './mapTools';
import { l10n } from '../../core/l10n';
import { isRecord } from '../../core/isRecord';

export const LAYER_SECTION = 'layers';

export const LAYER_SETTINGS: SettingRules<MapLayers> = {
  objects: { fallback: true, check: isBoolean },
  markers: { fallback: true, check: isBoolean },
  waypoints: { fallback: true, check: isBoolean },
  links: { fallback: true, check: isBoolean },
  starts: { fallback: true, check: isBoolean },
  areas: { fallback: true, check: isBoolean },
  boundary: { fallback: true, check: isBoolean },
  playground: { fallback: true, check: isBoolean },
  waterBorders: { fallback: false, check: isBoolean },
};

export const seedMarkersLayer = (kept: unknown): unknown => {
  const layers = isRecord(kept) ? kept[LAYER_SECTION] : undefined;

  if (!isRecord(kept) || !isRecord(layers) || typeof layers.markers === 'boolean' || typeof layers.objects !== 'boolean') {
    return kept;
  }
  return { ...kept, [LAYER_SECTION]: { ...layers, markers: layers.objects } };
};

export const LAYER_LABELS: Record<keyof MapLayers, string> = {
  objects: l10n.t('Objects'),
  markers: l10n.t('Object markers'),
  waypoints: l10n.t('Waypoints'),
  links: l10n.t('Waypoint links'),
  starts: l10n.t('Start positions'),
  areas: l10n.t('Trigger areas'),
  boundary: l10n.t('Playable area'),
  playground: l10n.t('Playground'),
  waterBorders: l10n.t('Water borders'),
};

export const LAYER_GROUPS: readonly (readonly (keyof MapLayers)[])[] = [
  ['objects', 'markers'],
  ['waypoints', 'links', 'starts'],
  ['areas', 'boundary'],
  ['waterBorders'],
  ['playground'],
];

export const VIEW_LAYERS: Record<ViewKind, readonly (keyof MapLayers)[]> = {
  '2d': ['objects', 'waypoints', 'links', 'starts', 'areas', 'boundary'],
  '3d': LAYER_GROUPS.flat(),
};

export const TOOL_LAYERS: Partial<Record<MapToolId, readonly (keyof MapLayers)[]>> = {
  waypoints: ['waypoints', 'links', 'starts'],
  areas: ['areas'],
  scatter: ['objects'],
  play: ['playground'],
};

export const getShownLayers = (chosen: MapLayers, tool: MapToolId): MapLayers => {
  const shown = { ...chosen };

  for (const name of TOOL_LAYERS[tool] ?? []) {
    shown[name] = true;
  }
  return shown;
};

export const isLayerForced = (name: keyof MapLayers, tool: MapToolId): boolean => !!TOOL_LAYERS[tool]?.includes(name);

export const describeForcedLayers = (chosen: MapLayers, tool: MapToolId, toolLabel: string): string | undefined => {
  const hidden = (TOOL_LAYERS[tool] ?? []).filter((name) => !chosen[name]);

  if (!hidden.length) {
    return undefined;
  }

  const names = hidden.map((name, at) => (at ? LAYER_LABELS[name].toLowerCase() : LAYER_LABELS[name]));
  const list = names.length > 1 ? l10n.t('{0} and {1}', names.slice(0, -1).join(', '), names[names.length - 1]) : names[0];

  return l10n.t('{0} shown while the {1} tool is active', list, toolLabel);
};

export const AREA_NAME_MODES: readonly { mode: AreaNameMode; label: string }[] = [
  { mode: 'selected', label: l10n.t('Selected') },
  { mode: 'hovered', label: l10n.t('Hovered') },
  { mode: 'all', label: l10n.t('All') },
];

export const LABEL_SECTION = 'labels';

export const LABEL_SETTINGS: SettingRules<{ areaNames: AreaNameMode }> = {
  areaNames: { fallback: 'hovered', check: isOneOf<AreaNameMode>(['selected', 'hovered', 'all']) },
};
