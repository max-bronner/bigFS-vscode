import { l10n } from '../../core/l10n';
import type { ParticleDef } from '../../formats/particles/particleDef';
import { element } from '../shared/element';
import { pushVolumeLines } from '../shared/emitterVolume';
import { getLayerColour, listShapeLayers, SELECTED_COLOUR } from './listShapeLayers';
import type { PlacedSystem, ShapeLayer } from './listShapeLayers';
import { editorSettings, findDefinition, select, state } from './page';

export interface ShapeSources {
  findSystem: (name: string) => ParticleDef | undefined;
  planSystems: () => readonly PlacedSystem[];
  liveSystems: () => readonly PlacedSystem[];
}

let sources: ShapeSources;
let legend: HTMLElement;
let legendText = '';
let layers: ShapeLayer[] = [];

const getSelectedName = (): string | undefined => {
  const selected = findDefinition(state.selection?.definition);

  return selected?.kind === 'particleSystem' ? selected.name.toLowerCase() : undefined;
};

const listSystems = () => state.effect?.definitions.filter((definition) => definition.kind === 'particleSystem') ?? [];

const getColourIndex = (name: string) => Math.max(0, listSystems().findIndex((each) => each.name.toLowerCase() === name.toLowerCase()));

const showLegend = () => {
  const selected = getSelectedName();
  const drawn = new Set(layers.map((layer) => layer.name.toLowerCase()));
  const systems = editorSettings.values.emitterShapes ? listSystems().filter((each) => drawn.has(each.name.toLowerCase())) : [];
  const text = systems.map((each) => `${each.id} ${getColourIndex(each.name)} ${each.name.toLowerCase() === selected}`).join('\n');

  if (text === legendText) {
    return;
  }
  legendText = text;
  legend.replaceChildren(
    ...systems.map((system) => {
      const row = element('button', undefined, 'fx-shape-row');
      const swatch = element('span', undefined, 'fx-shape-swatch');
      const isSelected = system.name.toLowerCase() === selected;
      const [red, green, blue] = isSelected ? SELECTED_COLOUR : getLayerColour(getColourIndex(system.name), false);

      swatch.style.background = `rgb(${red * 255}, ${green * 255}, ${blue * 255})`;
      row.type = 'button';
      row.setAttribute('aria-pressed', String(isSelected));
      row.title = l10n.t('Select {0}', system.name);
      row.append(swatch, system.name);
      row.addEventListener('click', () => select({ definition: system.id }));
      return row;
    }),
  );
};

export const createEmitterShapes = (stage: HTMLElement, from: ShapeSources): void => {
  const panel = element('div', undefined, 'fx-shapes');
  const label = element('label');
  const box = element('input');

  sources = from;
  box.type = 'checkbox';
  box.checked = editorSettings.values.emitterShapes;
  box.addEventListener('change', () => editorSettings.set('emitterShapes', box.checked));
  label.title = l10n.t("Keep every system's emitter shape drawn, before its delay and after its lifetime");
  label.append(box, l10n.t('Keep emitter shapes'));
  legend = element('div', undefined, 'fx-shape-legend');
  panel.append(label, legend);
  stage.append(panel);
};

export const pushEmitterShapes = (lines: number[]): void => {
  const selected = getSelectedName();

  layers = listShapeLayers(sources.planSystems(), sources.liveSystems(), editorSettings.values.emitterShapes, selected);
  for (const layer of layers) {
    const def = sources.findSystem(layer.name);

    if (def) {
      pushVolumeLines(lines, def, layer.origin, layer.isSelected ? SELECTED_COLOUR : getLayerColour(getColourIndex(layer.name), selected !== undefined));
    }
  }
  showLegend();
};

export const findSelectedShape = (): { definition: string; def: ParticleDef; origin: ShapeLayer['origin'] } | undefined => {
  const layer = layers.find((each) => each.isSelected);
  const definition = findDefinition(state.selection?.definition);
  const def = layer && sources.findSystem(layer.name);

  return layer && definition && def ? { definition: definition.id, def, origin: layer.origin } : undefined;
};
