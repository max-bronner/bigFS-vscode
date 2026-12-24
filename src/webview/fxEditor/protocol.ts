import type { CatalogueEffect } from '../../game/fx/listCatalogueEffects';
import type { PlaySoundRequest, SoundReply } from '../../core/soundClip';
import type { ParticleDef } from '../../formats/particles/particleDef';
import type { FxListDef } from '../../formats/particles/particleIni';
import { MAX_KEYS } from '../../formats/particles/particleKeys';
import type { KeyKind, KeyValue } from '../../formats/particles/particleKeys';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import type { ComposedEffect } from '../../game/fx/composedEffect';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import { MAX_EFFECT_TEXT, readEffectAction } from '../../game/fx/composedEffectEdits';
import type { FxReference } from '../../game/fx/fxField';
import { readEffectChoice } from '../../game/fx/effectTemplates';
import type { EffectChoice } from '../../game/fx/effectTemplates';
import type { EffectDefinitionKind } from '../../game/fx/composedEffect';
import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';
import type { TextureThumbnailMessage } from '../shared/textureThumbnails';

export interface EffectPreview {
  systems: Record<string, ParticleDef>;
  fxLists: Record<string, FxListDef>;
  textures: Record<string, string | null>;
  notes: string[];
}

export interface EffectMessage {
  kind: 'effect';
  revision: number;
  effect: ComposedEffect;
  preview: EffectPreview;
  isNewEffect: boolean;
  writeTarget?: string;
}

export interface SampleEffect {
  root: { kind: EffectDefinitionKind; name: string };
  preview: EffectPreview;
}

export type ToFxEditorPage =
  | EffectMessage
  | SoundReply
  | { kind: 'sample'; token: number; name: string; sample?: SampleEffect }
  | { kind: 'noEffect' }
  | { kind: 'openGallery' }
  | { kind: 'focusName' }
  | { kind: 'previewDefinitions'; systems: Record<string, ParticleDef>; fxLists: Record<string, FxListDef> }
  | { kind: 'names'; references: FxReference; names: string[] }
  | { kind: 'status'; text: string; isError?: boolean }
    | { kind: 'draft'; count: number }
    | { kind: 'effects'; effects: CatalogueEffect[] }
    | { kind: 'revealEffect'; effectKind: EffectDefinitionKind; name: string }
  | { kind: 'select'; definition: string; block?: number }
  | { kind: 'model'; model?: { name: string; scene: ModelScene } }
  | { kind: 'particleTextures'; textures: ParticleTexture[] }
  | TextureThumbnailMessage
  | { kind: 'texture'; name: string; source: string | null }
  | { kind: 'textureSaved'; name: string }
  | { kind: 'textureSaveFailed' };

export interface SaveTextureMessage {
  kind: 'saveTexture';
  revision: number;
  definition: string;
  stem: string;
  settings: unknown;
}

export interface FieldPreview {
  kind: 'previewField';
  definition: string;
  block: number;
  field: string;
  line?: number;
  value?: string;
}

export type FromFxEditorPage =
  | { kind: 'ready' }
  | { kind: 'edit'; revision: number; action: EffectAction }
  | FieldPreview
  | { kind: 'previewKeys'; definition: string; keyKind: KeyKind; keys: KeyValue[] }
  | { kind: 'endPreview' }
  | { kind: 'names'; references: FxReference }
  | { kind: 'reveal'; definition: string; line: number }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'save' }
  | { kind: 'discard' }
  | { kind: 'pickModel' }
  | { kind: 'sampleEffect'; choice: EffectChoice; token: number }
  | { kind: 'createEffect'; choice: EffectChoice; name?: string }
  | { kind: 'createLightObject' }
  | { kind: 'listEffects' }
  | { kind: 'openEffect'; effectKind: EffectDefinitionKind; name: string }
  | { kind: 'keepSettings'; settings: unknown }
  | { kind: 'listTextures' }
  | { kind: 'textureThumbnails'; names: string[] }
  | { kind: 'texture'; name: string }
  | SaveTextureMessage
  | PlaySoundRequest;

const MAX_TEXT = MAX_EFFECT_TEXT;
const MAX_THUMBNAILS = 64;

const REFERENCES: readonly FxReference[] = [
  'particleSystem',
  'fxList',
  'texture',
  'model',
  'audioEvent',
  'evaEvent',
  'object',
  'bone',
  'modelCondition',
  'objectFilter',
];

const isLine = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_TEXT;
const isKeyKind = (value: unknown): value is KeyKind => value === 'Color' || value === 'Alpha';

const isKey = (value: unknown): value is KeyValue => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const key = value as Record<string, unknown>;
  const isNumber = (each: unknown) => typeof each === 'number' && Number.isFinite(each);

  return isNumber(key.frame) && (Array.isArray(key.rgb) ? key.rgb.length === 3 && key.rgb.every(isNumber) : isNumber(key.min) && isNumber(key.max));
};

export const readFxEditorMessage = (value: unknown): FromFxEditorPage | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const message = value as Record<string, unknown>;

  switch (message.kind) {
    case 'sampleEffect': {
      const choice = readEffectChoice(message.choice);

      return choice && isLine(message.token) ? { kind: 'sampleEffect', choice, token: message.token } : undefined;
    }
    case 'createEffect': {
      const choice = readEffectChoice(message.choice);

      return choice && (message.name === undefined || isText(message.name))
        ? { kind: 'createEffect', choice, ...(message.name === undefined ? {} : { name: message.name }) }
        : undefined;
    }
    case 'ready':
    case 'endPreview':
    case 'undo':
    case 'redo':
    case 'save':
    case 'discard':
    case 'pickModel':
    case 'listTextures':
    case 'listEffects':
    case 'createLightObject':
      return { kind: message.kind };
    case 'edit': {
      const action = readEffectAction(message.action);

      return action && isLine(message.revision) ? { kind: 'edit', revision: message.revision, action } : undefined;
    }
    case 'previewField':
      return isText(message.definition) &&
        isLine(message.block) &&
        isText(message.field) &&
        (message.line === undefined || isLine(message.line)) &&
        (message.value === undefined || isText(message.value))
        ? {
            kind: 'previewField',
            definition: message.definition,
            block: message.block,
            field: message.field,
            ...(message.line === undefined ? {} : { line: message.line }),
            ...(message.value === undefined ? {} : { value: message.value }),
          }
        : undefined;
    case 'previewKeys':
      return isText(message.definition) && isKeyKind(message.keyKind) && Array.isArray(message.keys) && message.keys.length <= MAX_KEYS && message.keys.every(isKey)
        ? { kind: 'previewKeys', definition: message.definition, keyKind: message.keyKind, keys: message.keys }
        : undefined;
    case 'names':
      return REFERENCES.includes(message.references as FxReference) ? { kind: 'names', references: message.references as FxReference } : undefined;
    case 'reveal':
      return isText(message.definition) && isLine(message.line) ? { kind: 'reveal', definition: message.definition, line: message.line } : undefined;
    case 'openEffect':
      return (message.effectKind === 'fxList' || message.effectKind === 'particleSystem') && isText(message.name)
        ? { kind: 'openEffect', effectKind: message.effectKind, name: message.name }
        : undefined;
    case 'keepSettings':
      return { kind: 'keepSettings', settings: message.settings };
    case 'textureThumbnails':
      return Array.isArray(message.names) && message.names.length <= MAX_THUMBNAILS && message.names.every(isText)
        ? { kind: 'textureThumbnails', names: message.names }
        : undefined;
    case 'texture':
      return isText(message.name) ? { kind: 'texture', name: message.name } : undefined;
    case 'saveTexture':
      return isLine(message.revision) && isText(message.definition) && isText(message.stem)
        ? { kind: 'saveTexture', revision: message.revision, definition: message.definition, stem: message.stem, settings: message.settings }
        : undefined;
    case 'playSound':
      return isText(message.name) ? (message as unknown as PlaySoundRequest) : undefined;
    default:
      return undefined;
  }
};
