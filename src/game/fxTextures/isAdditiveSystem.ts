import { findSystemModule } from '../fx/composedEffect';
import type { EffectDefinition } from '../fx/composedEffect';

const DEFAULT_SHADER = 'ADDITIVE';

export const isAdditiveSystem = (definition: EffectDefinition | undefined): boolean => {
  const shader = findSystemModule(definition)?.fields.find((field) => field.name.toLowerCase() === 'shader');

  return (shader?.value ?? shader?.descriptor.defaultValue ?? DEFAULT_SHADER).trim().toUpperCase() === DEFAULT_SHADER;
};
