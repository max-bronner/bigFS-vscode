import { listDefinitionFields } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectDefinition } from '../../game/fx/composedEffect';
import { findFreeName } from '../../game/fx/effectTemplates';
import type { NewEffectDefinition } from '../../game/fx/effectTemplates';
import { COPY_NAME_PATTERN, suggestCopyName } from '../../game/objects/planDefinitionCopy';

const renameLines = (built: BuiltComposedEffect, definition: EffectDefinition, names: ReadonlyMap<string, string>): string[] => {
  const snapshot = built.snapshots[definition.id];
  const lines = [...snapshot.lines];
  const references = listDefinitionFields(definition)
    .flatMap((field) => field.references)
    .filter((reference) => reference.target && names.has(reference.target))
    .sort((a, b) => b.start - a.start);

  for (const { line, start, end, target } of references) {
    const at = line - snapshot.startLine;

    lines[at] = lines[at].slice(0, start) + names.get(target!) + lines[at].slice(end);
  }
  lines[0] = lines[0].replace(/^(\s*\S+\s+)[^\s;]+/, (_, keyword: string) => keyword + names.get(definition.id)!);
  return lines;
};

export const planDuplicateEffect = (
  built: BuiltComposedEffect,
  name: string,
  isSharing: boolean,
  prefix: string,
  isTaken: (name: string) => boolean,
): NewEffectDefinition[] => {
  const { definitions, root } = built.effect;
  const copied = definitions.filter((each) => each.id === root || (!isSharing && each.form !== 'flat'));
  const names = new Map<string, string>();
  const chosen = new Set([name.toLowerCase()]);
  const isChosen = (each: string) => chosen.has(each.toLowerCase()) || isTaken(each);

  for (const definition of copied) {
    if (definition.id === root) {
      names.set(definition.id, name);
      continue;
    }

    const suggested = suggestCopyName(definition.name, prefix, isChosen);
    const free = COPY_NAME_PATTERN.test(suggested) ? suggested : findFreeName(`${name}_Copy`, isChosen);

    names.set(definition.id, free);
    chosen.add(free.toLowerCase());
  }
  return copied.map((definition) => ({ kind: definition.kind, name: names.get(definition.id)!, lines: renameLines(built, definition, names) }));
};
