import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { findStartedNames, readFxDefinition } from '../../formats/particles/particleIni';
import type { EffectDefinitionKind } from './composedEffect';

export interface CatalogueEffect {
  kind: EffectDefinitionKind;
  name: string;
  uses: { kind: EffectDefinitionKind; name: string }[];
}

export interface CatalogueEntry {
  keyword: string;
  effect: CatalogueEffect;
}

export const readCatalogueEntries = (text: string): CatalogueEntry[] =>
  findParticleDefinitions(text).map((definition) => {
    const { systems, fxLists } = findStartedNames(readFxDefinition(definition));
    const uses = new Map(
      [...fxLists.map((name) => ({ kind: 'fxList' as const, name })), ...systems.map((name) => ({ kind: 'particleSystem' as const, name }))]
        .filter((each) => each.name)
        .map((each) => [`${each.kind} ${each.name.toLowerCase()}`, each]),
    );

    return {
      keyword: definition.keyword,
      effect: { kind: definition.keyword === 'FXList' ? 'fxList' : 'particleSystem', name: definition.name, uses: [...uses.values()] },
    };
  });

export const mergeCatalogueEntries = (files: readonly (readonly CatalogueEntry[])[]): CatalogueEffect[] => {
  const found = new Map<string, CatalogueEffect>();
  const entries = files.flat();

  for (const { effect } of [...entries.filter((each) => each.keyword !== 'ParticleSystem'), ...entries.filter((each) => each.keyword === 'ParticleSystem')]) {
    const key = `${effect.kind} ${effect.name.toLowerCase()}`;

    if (!found.has(key)) {
      found.set(key, effect);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
};

export const listCatalogueEffects = (texts: readonly string[]): CatalogueEffect[] => mergeCatalogueEntries(texts.map(readCatalogueEntries));
