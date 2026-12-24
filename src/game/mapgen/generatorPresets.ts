import { DEFAULT_PANEL_SETTINGS, readPanelSettings, type PanelSettings } from './panelGenerator';
import { l10n } from '../../core/l10n';

export const MAX_PRESETS = 100;

export const MAX_PRESET_NAME = 60;

export type PresetSettings = Pick<PanelSettings, 'archetype' | 'symmetry' | 'options' | 'biomes' | 'sketch'>;

export interface GeneratorPreset {
  name: string;
  settings: PresetSettings;
}

const toPresetSettings = ({ archetype, symmetry, options, biomes, sketch }: PanelSettings): PresetSettings => ({ archetype, symmetry, options, biomes, ...(sketch ? { sketch } : {}) });

const preset = (name: string, settings: Partial<PresetSettings>): GeneratorPreset => {
  const read = readPanelSettings({ ...DEFAULT_PANEL_SETTINGS, ...settings });

  return { name, settings: toPresetSettings('refusal' in read ? DEFAULT_PANEL_SETTINGS : read) };
};

export const BUILT_IN_PRESETS: readonly GeneratorPreset[] = [
  preset(l10n.t('1v1 Fords'), { archetype: 'riverValley', symmetry: { mode: 'set', value: 'mirror' }, options: { crossings: { mode: 'set', value: 3 }, crossingKind: { mode: 'set', value: 'fords' } } }),
  preset(l10n.t('2v2 Highlands'), { archetype: 'highlandPlateaus', symmetry: { mode: 'set', value: 'mirror' }, options: { layers: { mode: 'set', value: 3 } } }),
  preset(l10n.t('4 player Lake basin'), { archetype: 'lakeBasin', symmetry: { mode: 'set', value: 'rotational' } }),
  preset(l10n.t('4 player Steppe'), { archetype: 'openSteppe', symmetry: { mode: 'set', value: 'rotational' }, biomes: ['dry', 'temperate'] }),
  preset(l10n.t('Natural world'), { archetype: 'riverValley', symmetry: { mode: 'set', value: 'none' }, biomes: ['woodland', 'temperate'] }),
  preset(l10n.t('1v1 Redhorn Pass'), { archetype: 'mountainPass', symmetry: { mode: 'set', value: 'rotational' }, biomes: ['dunland', 'mistyMountains'] }),
  preset(l10n.t('4 player Mountain passes'), { archetype: 'mountainPass', symmetry: { mode: 'set', value: 'rotational' }, biomes: ['dale', 'alpine'], options: { entrances: { mode: 'set', value: 2 } } }),
  preset(l10n.t('1v1 Belfalas coast'), { archetype: 'coastAndIsles', symmetry: { mode: 'set', value: 'mirror' }, biomes: ['belfalas', 'ithilien'] }),
  preset(l10n.t('4 player Isles'), { archetype: 'coastAndIsles', symmetry: { mode: 'set', value: 'rotational' }, biomes: ['belfalas'], options: { crossingKind: { mode: 'set', value: 'bridges' } } }),
  preset(l10n.t('2v2 Fangorn'), { archetype: 'forestRealm', symmetry: { mode: 'set', value: 'mirror' }, biomes: ['fangorn', 'woodland'] }),
  preset(l10n.t('4 player Lórien'), { archetype: 'forestRealm', symmetry: { mode: 'set', value: 'rotational' }, biomes: ['lorien', 'ithilien'] }),
];

export const readPreset = (value: unknown): GeneratorPreset | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const { name, settings } = value as { name?: unknown; settings?: unknown };
  const trimmed = typeof name === 'string' ? name.trim().slice(0, MAX_PRESET_NAME) : '';
  const read = settings && typeof settings === 'object' ? readPanelSettings({ ...DEFAULT_PANEL_SETTINGS, ...settings }) : undefined;

  return trimmed && read && !('refusal' in read) ? { name: trimmed, settings: toPresetSettings(read) } : undefined;
};

export const readStoredPresets = (value: unknown): GeneratorPreset[] =>
  (Array.isArray(value) ? value.slice(0, MAX_PRESETS * 2) : [])
    .flatMap((entry) => {
      const read = readPreset(entry);

      return read ? [read] : [];
    })
    .slice(0, MAX_PRESETS);

export const savePreset = (presets: readonly GeneratorPreset[], name: string, settings: PanelSettings): GeneratorPreset[] => {
  const saved: GeneratorPreset = { name: name.trim().slice(0, MAX_PRESET_NAME), settings: toPresetSettings(settings) };
  const at = presets.findIndex((each) => each.name.toLowerCase() === saved.name.toLowerCase());

  return at >= 0 ? presets.map((each, index) => (index === at ? saved : each)) : [...presets, saved].slice(-MAX_PRESETS);
};

export const deletePreset = (presets: readonly GeneratorPreset[], name: string): GeneratorPreset[] => presets.filter((each) => each.name.toLowerCase() !== name.trim().toLowerCase());

export const applyPreset = (settings: PanelSettings, chosen: GeneratorPreset): PanelSettings => ({ ...settings, ...chosen.settings, options: { ...chosen.settings.options } });
