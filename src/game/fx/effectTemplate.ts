import type { ParticleTemplate } from '../../formats/particles/particleTemplates';
import type { ParticleSpec } from './particleSpec';

export type EffectTemplateLayer =
  | {
      particle: ParticleTemplate['id'];
      suffix: string;
      values?: Readonly<Record<string, string>>;
      nugget?: readonly (readonly [string, string])[];
    }
  | { suffix: string; system: ParticleSpec; nugget?: readonly (readonly [string, string])[] }
  | { nuggetKind: string; fields: readonly (readonly [string, string])[] };

export type EffectCategory = 'fire' | 'combat' | 'siege' | 'magic' | 'ambient' | 'water' | 'layer';

export interface EffectTemplate {
  id: string;
  category: EffectCategory;
  label: string;
  detail: string;
  name: string;
  layers: readonly EffectTemplateLayer[];
  isTrail?: boolean;
}
