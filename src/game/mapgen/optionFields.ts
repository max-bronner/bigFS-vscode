import type { ArchetypeId } from './archetypes/archetypeTypes';
import { ARCHETYPES, getArchetype } from './archetypes/listArchetypes';
import { hasRiverChoice, type GenerationOptions, type OptionChoice, type ResolvedSettings } from './generationSettings';
import type { PanelSettings } from './panelGenerator';
import { l10n } from '../../core/l10n';

export type OptionKey = 'symmetry' | keyof GenerationOptions;

export type OptionGroup = 'Layout' | 'Land' | 'Water';

export interface OptionField {
  key: OptionKey;
  group: OptionGroup;
  label: string;
  title: string;
  listValues(archetype: ArchetypeId | 'random'): readonly { value: string | number | boolean; label: string }[];
}

const named = <T extends string | number | boolean>(value: T, label: string) => ({ value, label });

const range = (low: number, high: number) => Array.from({ length: high - low + 1 }, (_, at) => named(low + at, String(low + at)));

const listTypes = (archetype: ArchetypeId | 'random') => (archetype === 'random' ? ARCHETYPES : [getArchetype(archetype)]);

const hasRiver = (archetype: ArchetypeId | 'random') => listTypes(archetype).some((type) => hasRiverChoice(type.water.chances));
const hasLake = (archetype: ArchetypeId | 'random') => listTypes(archetype).some((type) => type.water.chances?.lakeForms);
const hasSea = (archetype: ArchetypeId | 'random') => listTypes(archetype).some((type) => type.water.sea);

export const OPTION_FIELDS: readonly OptionField[] = [
  {
    key: 'symmetry',
    group: 'Layout',
    label: l10n.t('Symmetry'),
    title: l10n.t('How each player\'s part of the map copies the first\'s: turned copies round the middle, a mirror, or none'),
    listValues: () => [named('none', l10n.t('None')), named('rotational', l10n.t('Rotate')), named('mirror', l10n.t('Mirror'))],
  },
  {
    key: 'entrances',
    group: 'Layout',
    label: l10n.t('Entrances per base'),
    title: l10n.t('Distinct ways into each base land'),
    listValues: (archetype) => {
      const types = listTypes(archetype);

      return range(Math.min(...types.map((type) => type.routes.entrances[0])), Math.max(...types.map((type) => type.routes.entrances[1])));
    },
  },
  {
    key: 'chokes',
    group: 'Layout',
    label: l10n.t('Chokes'),
    title: l10n.t('How wide the routes between the regions are at their narrowest'),
    listValues: () => [named('narrow', l10n.t('Narrow')), named('normal', l10n.t('Normal')), named('open', l10n.t({ message: 'Open', comment: 'wide, of a route' }))],
  },
  {
    key: 'trails',
    group: 'Layout',
    label: l10n.t('Trails'),
    title: l10n.t('Whether the routes are painted as visible trails'),
    listValues: () => [named(true, l10n.t('On')), named(false, l10n.t('Off'))],
  },
  {
    key: 'layers',
    group: 'Land',
    label: l10n.t('Layers'),
    title: l10n.t('Walkable layers, the lowest at the base height'),
    listValues: () => range(1, 4),
  },
  {
    key: 'layerStep',
    group: 'Land',
    label: l10n.t('Layer step'),
    title: l10n.t('World units between two layers, as the shipped maps round theirs'),
    listValues: (archetype) =>
      [...new Set([25, 50, 100, ...listTypes(archetype).flatMap((type) => type.layers.steps)])].sort((a, b) => a - b).map((step) => named(step, String(step))),
  },
  {
    key: 'bases',
    group: 'Land',
    label: l10n.t('Bases stand'),
    title: l10n.t('Where the bases stand on the layers: all on one, spanning two, or in rows high and low'),
    listValues: () => [named('same', l10n.t('One layer')), named('span', l10n.t('Spanning two')), named('rows', l10n.t('Rows high and low'))],
  },
  {
    key: 'rims',
    group: 'Land',
    label: l10n.t('Rims'),
    title: l10n.t('How a terrace\'s rim falls to the layer below; mixed takes the map type\'s blend'),
    listValues: () => [named('mixed', l10n.t('Mixed')), named('cliffs', l10n.t('Cliffs')), named('steepBanks', l10n.t('Steep banks')), named('slopeBands', l10n.t('Slope bands')), named('stepped', l10n.t('Stepped'))],
  },
  {
    key: 'mountains',
    group: 'Land',
    label: l10n.t('Mountains'),
    title: l10n.t('How high the mountains on the wild ground rise'),
    listValues: () => [named('low', l10n.t('Low')), named('medium', l10n.t('Medium')), named('high', l10n.t('High'))],
  },
  {
    key: 'sea',
    group: 'Water',
    label: l10n.t('Sea'),
    title: l10n.t('How far a coast\'s sea reaches in: a strip along the edges, or a bay or gulf wide enough for ships to fight in and for harbours'),
    listValues: (archetype) => (hasSea(archetype) ? [named('narrow', l10n.t('Along the edges')), named('wide', l10n.t('Wide bay'))] : []),
  },
  {
    key: 'coast',
    group: 'Water',
    label: l10n.t('Coast'),
    title: l10n.t('How a coast\'s land meets the sea: on beaches, or high over it on cliffs with a few coves'),
    listValues: (archetype) => (hasSea(archetype) ? [named('beaches', l10n.t('Beaches')), named('cliffs', l10n.t('Cliffs'))] : []),
  },
  {
    key: 'river',
    group: 'Water',
    label: l10n.t('River'),
    title: l10n.t('The river a map holds beside its streams; a delta splits into arms before the sea'),
    listValues: (archetype) =>
      hasRiver(archetype)
        ? [named('none', l10n.t('None')), named('narrow', l10n.t('Narrow')), named('wide', l10n.t({ message: 'Wide', comment: 'of a river' })), ...(hasSea(archetype) ? [named('delta', l10n.t('Delta'))] : [])]
        : [],
  },
  {
    key: 'lake',
    group: 'Water',
    label: l10n.t('Lake'),
    title: l10n.t('Whether a map holds a lake beside its ponds'),
    listValues: (archetype) => (hasLake(archetype) ? [named(true, l10n.t('On')), named(false, l10n.t('Off'))] : []),
  },
  {
    key: 'crossings',
    group: 'Water',
    label: l10n.t('Crossings per arm'),
    title: l10n.t('Crossings each arm of a river takes'),
    listValues: () => range(1, 4),
  },
  {
    key: 'crossingKind',
    group: 'Water',
    label: l10n.t('Crossings'),
    title: l10n.t('How the rivers are crossed: fords, bridges, or both'),
    listValues: () => [named('fords', l10n.t('Fords')), named('mixed', l10n.t('Fords and bridges')), named('bridges', l10n.t('Bridges'))],
  },
];

export const getOptionChoice = (settings: Pick<PanelSettings, 'symmetry' | 'options'>, key: OptionKey): OptionChoice<unknown> =>
  (key === 'symmetry' ? settings.symmetry : settings.options[key]) ?? { mode: 'auto' };

export const setOptionChoice = (settings: PanelSettings, key: OptionKey, choice: OptionChoice<unknown>): PanelSettings =>
  key === 'symmetry'
    ? { ...settings, symmetry: choice as PanelSettings['symmetry'] }
    : { ...settings, options: { ...settings.options, [key]: choice } };

export const toChoiceValue = (choice: OptionChoice<unknown>): string => (choice.mode === 'set' ? `set:${JSON.stringify(choice.value)}` : choice.mode);

export const readChoiceValue = (text: string): OptionChoice<unknown> => {
  if (text === 'random') {
    return { mode: 'random' };
  }
  if (text.startsWith('set:')) {
    try {
      return { mode: 'set', value: JSON.parse(text.slice(4)) as unknown };
    } catch {
      return { mode: 'auto' };
    }
  }
  return { mode: 'auto' };
};

export const getResolvedValue = (resolved: ResolvedSettings, key: OptionKey): string | number | boolean => resolved[key];

export const formatOptionValue = (field: OptionField, archetype: ArchetypeId | 'random', value: string | number | boolean): string =>
  field.listValues(archetype).find((each) => each.value === value)?.label ?? String(value);
