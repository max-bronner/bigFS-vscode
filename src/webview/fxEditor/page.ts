import type { ComposedEffect, EffectDefinition } from '../../game/fx/composedEffect';
import { findEffectDefinition } from '../../game/fx/composedEffect';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import type { CatalogueEffect } from '../../game/fx/listCatalogueEffects';
import { createPreviewSettings, isBoolean, isOneOf, readKeptSettings } from '../shared/createPreviewSettings';
import type { SettingRules } from '../shared/createPreviewSettings';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { EffectPreview, FromFxEditorPage } from './protocol';

const api = getVsCodeApi<FromFxEditorPage>();

export const post = (message: FromFxEditorPage): void => api.postMessage(message);

export interface Selection {
  definition: string;
  block?: number;
}

export interface FxEditorSettings {
  emitterShapes: boolean;
  stats: boolean;
  mode: 'outline' | 'nodes';
  previewCorner: boolean;
  explorer: boolean;
  cornerWidth: number;
  cornerHeight: number;
}

const isPixelSize = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 100 && value <= 2000;

const FX_EDITOR_SETTINGS: SettingRules<FxEditorSettings> = {
  emitterShapes: { fallback: false, check: isBoolean },
  stats: { fallback: true, check: isBoolean },
  mode: { fallback: 'outline', check: isOneOf(['outline', 'nodes'] as const) },
  previewCorner: { fallback: true, check: isBoolean },
  explorer: { fallback: true, check: isBoolean },
  cornerWidth: { fallback: 340, check: isPixelSize },
  cornerHeight: { fallback: 230, check: isPixelSize },
};

export const previewSettings = createPreviewSettings(readKeptSettings(), (kept) => post({ kind: 'keepSettings', settings: kept }));

export const editorSettings = previewSettings.section('fxEditor', FX_EDITOR_SETTINGS);

export const state = {
  revision: 0,
  effect: undefined as ComposedEffect | undefined,
  preview: { systems: {}, fxLists: {}, textures: {}, notes: [] } as EffectPreview,
  selection: undefined as Selection | undefined,
  names: new Map<string, string[]>(),
  effects: [] as CatalogueEffect[],
};

type Listener = () => void;

const listeners = { effect: [] as Listener[], selection: [] as Listener[], names: [] as Listener[], effects: [] as Listener[] };

export const on = (event: keyof typeof listeners, listener: Listener): void => {
  listeners[event].push(listener);
};

export const emit = (event: keyof typeof listeners): void => listeners[event].forEach((listener) => listener());

export const select = (selection: Selection | undefined): void => {
  if (state.selection?.definition === selection?.definition && state.selection?.block === selection?.block) {
    return;
  }
  state.selection = selection;
  emit('selection');
};

export const findDefinition = (id: string | undefined): EffectDefinition | undefined =>
  id === undefined || !state.effect ? undefined : findEffectDefinition(state.effect, id);

export const edit = (action: EffectAction): void => post({ kind: 'edit', revision: state.revision, action });

export const requestNames = (references: string): void => {
  if (!state.names.has(references)) {
    state.names.set(references, []);
    post({ kind: 'names', references: references as never });
  }
};
