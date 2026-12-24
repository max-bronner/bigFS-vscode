import { l10n } from '../../core/l10n';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import { findEffectDefinition, getEffectDefinitionId, listDefinitionFields } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectDefinition, EffectDefinitionKind, EffectLookup } from '../../game/fx/composedEffect';
import { describeFlatForm, getEffectKeyword, planEffectEdit, planEffectWire, writeEffectTemplate } from '../../game/fx/composedEffectEdits';
import type { EffectAction, EffectContentAction, EffectPlanningFile, EffectWire } from '../../game/fx/composedEffectEdits';
import { findFreeName, listEffectTemplates, writeEffectFromTemplate } from '../../game/fx/effectTemplates';
import type { EffectChoice, NewEffectDefinition } from '../../game/fx/effectTemplates';
import type { ObjectSnapshot } from '../../game/objects/objectBlockEdits';
import { COPY_NAME_PATTERN, suggestCopyName } from '../../game/objects/planDefinitionCopy';
import { planDuplicateEffect } from './duplicateEffect';
import type { FxDraft } from './fxDraft';

export interface DraftEffectContext {
  draft: FxDraft;
  lookup: EffectLookup;
  isTaken(name: string): boolean;
  isDefined(kind: EffectDefinitionKind, name: string): boolean;
  prefix: string;
  openFile(uri: string, snapshot: ObjectSnapshot): Promise<EffectPlanningFile | undefined>;
}

export type DraftOutcome =
  | {
      kind: 'applied';
      text: string;
      node?: string;
      flash: { uri: string; line: number };
      renamed?: { from: string; to: string };
    }
  | { kind: 'refused'; reason: string }
  | { kind: 'stale' };

export interface PlannedEffect {
  kind: EffectDefinitionKind;
  name: string;
  definitions: NewEffectDefinition[];
}

const refuse = (reason: string): DraftOutcome => ({ kind: 'refused', reason });

const readHeader = (lines: readonly string[]): { keyword: string; name: string } => {
  const [keyword, name] = lines[0].trim().split(/\s+/);

  return { keyword, name };
};

export const stageDefinitions = (draft: FxDraft, definitions: readonly NewEffectDefinition[]): Promise<void> =>
  draft.group(() => definitions.forEach((definition) => draft.stageNew(readHeader(definition.lines), definition.lines)));

const suggestEffectName = (choice: EffectChoice, prefix: string): string => {
  if (choice.source === 'existing') {
    return suggestCopyName(choice.name, prefix, () => false);
  }
  return (choice.source === 'template' && listEffectTemplates().find((each) => each.id === choice.template)?.name) || 'FX_NewEffect';
};

export const planNewEffect = async (
  context: Pick<DraftEffectContext, 'isTaken' | 'prefix'>,
  choice: EffectChoice,
  given: string | undefined,
  readSource: (kind: EffectDefinitionKind, name: string) => Promise<BuiltComposedEffect | string>,
): Promise<PlannedEffect | string> => {
  const wanted = given?.trim() || suggestEffectName(choice, context.prefix);

  if (!COPY_NAME_PATTERN.test(wanted)) {
    return l10n.t('{0} cannot be written as a name', wanted);
  }

  const name = findFreeName(wanted, context.isTaken);

  if (choice.source === 'existing') {
    const built = await readSource(choice.effectKind, choice.name);

    if (typeof built === 'string') {
      return built;
    }

    const root = findEffectDefinition(built.effect, built.effect.root)!;

    return root.form === 'flat'
      ? describeFlatForm(root.name)
      : { kind: root.kind, name, definitions: planDuplicateEffect(built, name, choice.isSharing, context.prefix, context.isTaken) };
  }

  const template = choice.source === 'template' ? listEffectTemplates().find((each) => each.id === choice.template) : undefined;

  if (choice.source === 'template' && !template) {
    return l10n.t('There is no template {0}', choice.template);
  }

  const definitions = writeEffectFromTemplate(template, name, context.isTaken, choice.source === 'template' && choice.isSystemOnly);

  return { kind: definitions[0].kind, name, definitions };
};

export const describeContentAction = (definition: EffectDefinition, action: EffectContentAction): string => {
  switch (action.kind) {
    case 'setField':
      return action.value?.trim()
        ? l10n.t('Changed {0} of {1} to {2}', action.field, definition.name, action.value.trim())
        : l10n.t('Reset {0} of {1}', action.field, definition.name);
    case 'setReference':
      return l10n.t('{0} of {1} is now {2}', action.field, definition.name, action.name);
    case 'addNugget':
      return l10n.t('Added {0} to {1}', action.nugget, definition.name);
    case 'removeNugget':
      return l10n.t('Removed a nugget of {0}', definition.name);
    case 'moveNugget':
      return l10n.t('Moved a nugget of {0}', definition.name);
    case 'duplicateNugget':
      return l10n.t('Duplicated a nugget of {0}', definition.name);
    case 'addModule':
      return l10n.t('Added {0} to {1}', action.moduleKind ?? action.slot, definition.name);
    case 'changeModuleKind':
      return l10n.t('Changed a module of {0} to {1}', definition.name, action.moduleKind);
    case 'removeModule':
      return l10n.t('Removed a module of {0}', definition.name);
    case 'setKeys':
      return action.keyKind === 'Color'
        ? l10n.t('Changed the colour keys of {0}', definition.name)
        : l10n.t('Changed the alpha keys of {0}', definition.name);
  }
};

interface DrawnDefinition {
  definition: EffectDefinition;
  snapshot: ObjectSnapshot;
}

const findDrawn = (built: BuiltComposedEffect, id: string): DrawnDefinition | undefined => {
  const definition = findEffectDefinition(built.effect, id);
  const snapshot = definition && built.snapshots[definition.id];

  return definition && snapshot ? { definition, snapshot } : undefined;
};

const notPartOfEffect = () => refuse(l10n.t('That definition is not part of the effect'));

const nameLayer = (context: DraftEffectContext, owner: EffectDefinition, suffix: string): string => {
  const base = `${owner.name}_${suffix}`;

  return owner.source.isReadOnly ? suggestCopyName(base, context.prefix, context.isTaken) : findFreeName(base, context.isTaken);
};

const stageWired = async (
  context: DraftEffectContext,
  owner: DrawnDefinition,
  wire: EffectWire,
  created: NewEffectDefinition,
  text: string,
): Promise<DraftOutcome> => {
  const { uri } = owner.definition.source;
  const file = await context.openFile(uri, owner.snapshot);

  if (!file) {
    return { kind: 'stale' };
  }

  const planned = planEffectWire(file, owner.snapshot, wire, created.name, created.kind);

  if (planned.kind !== 'edit') {
    return planned.kind === 'stale' ? { kind: 'stale' } : refuse(planned.reason);
  }

  return context.draft.group(async (): Promise<DraftOutcome> => {
    await stageDefinitions(context.draft, [created]);
    context.draft.stage(uri, owner.snapshot, planned.edit);
    return { kind: 'applied', text, node: getEffectDefinitionId(created.kind, created.name), flash: { uri, line: planned.edit.line } };
  });
};

const renameHeader = (lines: readonly string[], name: string): string[] => [
  lines[0].replace(/^(\s*\S+\s+)[^\s;]+/, (_, keyword: string) => keyword + name),
  ...lines.slice(1),
];

const renameDefinition = async (context: DraftEffectContext, built: BuiltComposedEffect, id: string, name: string): Promise<DraftOutcome> => {
  const renamed = findDrawn(built, id);

  if (!renamed) {
    return notPartOfEffect();
  }

  const { definition } = renamed;
  const keyword = getEffectKeyword(definition.kind);

  if (!context.draft.isNew(keyword, definition.name)) {
    return refuse(l10n.t('{0} is saved already; rename it in its file', definition.name));
  }
  if (!COPY_NAME_PATTERN.test(name)) {
    return refuse(l10n.t('{0} cannot be written as a name', name));
  }
  if (name.toLowerCase() !== definition.name.toLowerCase() && context.isTaken(name)) {
    return refuse(l10n.t('A {0} named {1} exists already', keyword, name));
  }

  const changed = built.effect.definitions.flatMap((each) => {
    const snapshot = built.snapshots[each.id];
    const lines = [...snapshot.lines];
    const references = listDefinitionFields(each)
      .flatMap((field) => field.references)
      .filter((reference) => reference.target === id)
      .sort((a, b) => b.start - a.start);

    for (const { line, start, end } of references) {
      const at = line - snapshot.startLine;

      lines[at] = lines[at].slice(0, start) + name + lines[at].slice(end);
    }
    return references.length || each.id === id ? [{ definition: each, snapshot, lines }] : [];
  });

  await context.draft.group(() => {
    for (const { definition: each, snapshot, lines } of changed) {
      if (each.id === id) {
        context.draft.stageNew(readHeader(snapshot.lines), []);
        context.draft.stageNew({ keyword: readHeader(lines).keyword, name }, renameHeader(lines, name));
      } else {
        context.draft.stage(each.source.uri, snapshot, { line: snapshot.startLine, remove: snapshot.lines.length, insert: lines });
      }
    }
  });
  return {
    kind: 'applied',
    text: l10n.t('Renamed {0} to {1}', definition.name, name),
    node: getEffectDefinitionId(definition.kind, name),
    flash: { uri: definition.source.uri, line: definition.source.startLine },
    renamed: { from: id, to: name },
  };
};

const stageContentEdit = async (context: DraftEffectContext, built: BuiltComposedEffect, action: EffectContentAction): Promise<DraftOutcome> => {
  const drawn = findDrawn(built, action.definition);

  if (!drawn) {
    return notPartOfEffect();
  }

  const { definition, snapshot } = drawn;
  const { uri } = definition.source;
  const file = await context.openFile(uri, snapshot);

  if (!file) {
    return { kind: 'stale' };
  }

  const planned = planEffectEdit(file, snapshot, action, context.isDefined);

  if (planned.kind !== 'edit') {
    return planned.kind === 'stale' ? { kind: 'stale' } : refuse(planned.reason);
  }

  const orphans = action.kind === 'removeNugget' ? listOrphanedSystems(context.draft, built, definition, action.line) : [];

  return context.draft.group((): DraftOutcome => {
    if (!context.draft.stage(uri, snapshot, planned.edit)) {
      return { kind: 'stale' };
    }
    orphans.forEach((orphan) => context.draft.stageNew(readHeader(built.snapshots[orphan.id].lines), []));
    return { kind: 'applied', text: describeContentAction(definition, action), flash: { uri, line: planned.edit.line } };
  });
};

const listOrphanedSystems = (draft: FxDraft, built: BuiltComposedEffect, list: EffectDefinition, line: number): EffectDefinition[] => {
  const nugget = list.nuggets.find((each) => each.line === line);
  const named = new Set(nugget?.fields.flatMap((field) => field.references).flatMap((reference) => reference.target ?? []));

  return built.effect.definitions.filter(
    (each) =>
      named.has(each.id) &&
      draft.isNew(getEffectKeyword(each.kind), each.name) &&
      built.effect.definitions
        .flatMap((other) => listDefinitionFields(other).flatMap((field) => field.references))
        .filter((reference) => reference.target === each.id).length === 1,
  );
};

export const applyDraftAction = async (context: DraftEffectContext, built: BuiltComposedEffect, action: EffectAction): Promise<DraftOutcome> => {
  if (action.kind === 'rename') {
    return renameDefinition(context, built, action.definition, action.name.trim());
  }
  if (action.kind === 'createDefinition') {
    const template = action.template === undefined ? undefined : PARTICLE_TEMPLATES[action.template];
    const owner = action.definition === undefined ? undefined : findDrawn(built, action.definition);

    if (!owner || !action.wire) {
      return notPartOfEffect();
    }

    const suffix = template ? template.id[0].toUpperCase() + template.id.slice(1) : 'New';
    const name = action.name ?? nameLayer(context, owner.definition, suffix);

    return stageWired(
      context,
      owner,
      action.wire,
      { kind: action.definitionKind, name, lines: writeEffectTemplate(action.definitionKind, name, action.template) },
      l10n.t('Added the new {0} {1} to {2}', getEffectKeyword(action.definitionKind), name, owner.definition.name),
    );
  }
  if (action.kind === 'copyLayer') {
    const owner = findDrawn(built, action.definition);
    const found = await context.lookup.findDefinition('particleSystem', action.name);
    const block = found?.file.parsed.blocks.find((each) => each.startLine === found.line);

    if (!owner) {
      return notPartOfEffect();
    }
    if (!found || !block) {
      return refuse(l10n.t('No {0} named {1} is defined', getEffectKeyword('particleSystem'), action.name));
    }
    if (block.keyword.toLowerCase() === 'particlesystem') {
      return refuse(describeFlatForm(action.name));
    }

    const name = suggestCopyName(action.name, context.prefix, context.isTaken);

    return stageWired(
      context,
      owner,
      { kind: 'nugget', index: action.index },
      { kind: 'particleSystem', name, lines: renameHeader(found.file.lines.slice(block.startLine, block.endLine + 1), name) },
      l10n.t('Copied {0} as {1}, a new layer of {2}', action.name, name, owner.definition.name),
    );
  }
  if (action.kind === 'makeUnique') {
    const owner = findDrawn(built, action.definition);
    const reference =
      owner &&
      listDefinitionFields(owner.definition)
        .filter((field) => field.name.toLowerCase() === action.field.toLowerCase() && field.line !== undefined && (action.line === undefined || field.line === action.line))
        .flatMap((field) => field.references)
        .find((each) => each.target);
    const copied = reference?.target ? findDrawn(built, reference.target) : undefined;

    if (!owner || !copied) {
      return refuse(l10n.t('{0} names no definition of the effect', action.field));
    }
    if (copied.definition.form === 'flat') {
      return refuse(describeFlatForm(copied.definition.name));
    }

    const name = action.name ?? suggestCopyName(copied.definition.name, context.prefix, context.isTaken);

    return stageWired(
      context,
      owner,
      { kind: 'field', block: action.block, field: action.field, line: reference!.line },
      { kind: copied.definition.kind, name, lines: renameHeader(copied.snapshot.lines, name) },
      l10n.t('Copied {0} as {1}; {2} names the copy', copied.definition.name, name, owner.definition.name),
    );
  }
  return stageContentEdit(context, built, action);
};
