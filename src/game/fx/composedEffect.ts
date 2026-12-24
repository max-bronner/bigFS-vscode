import { stripComment, tokenize } from '../../formats/ini/sageIniParser';
import type { SageBlock, SageDocument, SageStatement, SageToken } from '../../formats/ini/sageIniParser';
import type { ObjectSnapshot } from '../objects/objectBlockEdits';
import { listDirectFields } from '../objects/objectBlocks';
import { findFlatFieldPlace } from './findFlatFieldPlace';
import type { FxField, FxReference } from './fxField';
import { FX_LIST_FIELDS, NUGGET_ADMISSION_FIELDS, findNuggetKind } from './fxNuggetKinds';
import { findModuleKind, findModuleSlot } from './particleModuleSlots';

export type EffectDefinitionKind = 'fxList' | 'particleSystem';

export type EffectDefinitionForm = 'fxList' | 'block' | 'flat';

export const MAX_EFFECT_DEPTH = 12;

export const MAX_EFFECT_DEFINITIONS = 256;

export interface EffectSource {
  uri: string;
  path: string;
  startLine: number;
  endLine: number;
  isReadOnly: boolean;
  isNew?: boolean;
}

export interface EffectReference {
  name: string;
  references: FxReference;
  line: number;
  start: number;
  end: number;
  status: 'resolved' | 'missing' | 'unchecked';
  target?: string;
}

export interface EffectField {
  name: string;
  descriptor: FxField;
  isKnown: boolean;
  value?: string;
  line?: number;
  references: EffectReference[];
}

export interface EffectNugget {
  keyword: string;
  isKnown: boolean;
  line: number;
  endLine: number;
  fields: EffectField[];
}

export interface EffectModule {
  slot: string;
  kind?: string;
  isKnown: boolean;
  line: number;
  endLine: number;
  fields: EffectField[];
}

export interface EffectDefinition {
  id: string;
  kind: EffectDefinitionKind;
  form: EffectDefinitionForm;
  name: string;
  source: EffectSource;
  depth: number;
  fields: EffectField[];
  nuggets: EffectNugget[];
  modules: EffectModule[];
}

export interface ComposedEffect {
  root: string;
  definitions: EffectDefinition[];
  cutoff?: 'depth' | 'budget';
}

export interface EffectFile {
  uri: string;
  path: string;
  isReadOnly: boolean;
  lines: readonly string[];
  parsed: SageDocument;
  isNew?: boolean;
}

export interface FoundEffectDefinition {
  file: EffectFile;
  line: number;
}

export interface EffectLookup {
  findDefinition(kind: EffectDefinitionKind, name: string): Promise<FoundEffectDefinition | undefined>;
  isDefined?(references: FxReference, name: string): boolean | undefined;
}

export interface BuiltComposedEffect {
  effect: ComposedEffect;
  snapshots: Record<string, ObjectSnapshot>;
}

export const EFFECT_KEYWORDS: Readonly<Record<EffectDefinitionKind, readonly string[]>> = {
  fxList: ['FXList'],
  particleSystem: ['FXParticleSystem', 'ParticleSystem'],
};

export const REFERENCE_KEYWORDS: Readonly<Partial<Record<FxReference, readonly string[]>>> = {
  ...EFFECT_KEYWORDS,
  audioEvent: ['AudioEvent'],
  evaEvent: ['EvaEvent'],
  object: ['Object'],
};

export const getEffectDefinitionId = (kind: EffectDefinitionKind, name: string): string => `${kind}:${name.toLowerCase()}`;

const DEFINITION_REFERENCES: Partial<Record<FxReference, EffectDefinitionKind>> = {
  fxList: 'fxList',
  particleSystem: 'particleSystem',
};

export const getStartedKind = (references: FxReference | undefined): EffectDefinitionKind | undefined =>
  references && DEFINITION_REFERENCES[references];

const TEXT_FIELD: FxField = { name: '', kind: 'text' };

export const isParticleSysBone = (field: string): boolean => field.toLowerCase() === 'particlesysbone';

export const readBlockHeader = (line: string): { keyword: string; value?: string } => {
  const [keyword, value] = tokenize(stripComment(line));

  return { keyword: keyword?.text ?? '', value: value?.text };
};

const readWrittenValue = (lines: readonly string[], statement: SageStatement): string => {
  const { values } = statement;

  return values.length ? lines[statement.line].slice(values[0].start, values[values.length - 1].end) : '';
};

const listReferenceTokens = (descriptor: FxField, statement: SageStatement, isListLevel: boolean): { token: SageToken; references: FxReference }[] => {
  if (isListLevel && isParticleSysBone(descriptor.name)) {
    return statement.values[1] ? [{ token: statement.values[1], references: 'particleSystem' }] : [];
  }
  if (!descriptor.references) {
    return [];
  }

  const tokens = descriptor.kind === 'names' ? statement.values : statement.values.slice(0, 1);

  return tokens.map((token) => ({ token, references: descriptor.references! }));
};

const isNoneName = (name: string) => name.toLowerCase() === 'none';

const listEffectFields = (
  lines: readonly string[],
  descriptors: readonly FxField[],
  statements: readonly SageStatement[],
  describeUnknown: (name: string) => FxField | undefined = () => undefined,
): { field: Omit<EffectField, 'references'>; statement?: SageStatement }[] => {
  const used = new Set<SageStatement>();
  const fields: { field: Omit<EffectField, 'references'>; statement?: SageStatement }[] = [];

  for (const descriptor of descriptors) {
    const written = statements.filter((each) => each.keyword.text.toLowerCase() === descriptor.name.toLowerCase());

    written.forEach((statement) => used.add(statement));
    if (!written.length) {
      fields.push({ field: { name: descriptor.name, descriptor, isKnown: true } });
    }
    for (const statement of written) {
      fields.push({ field: { name: descriptor.name, descriptor, isKnown: true, value: readWrittenValue(lines, statement), line: statement.line }, statement });
    }
  }
  for (const statement of statements.filter((each) => !used.has(each))) {
    const name = statement.keyword.text;
    const described = describeUnknown(name);

    fields.push({
      field: {
        name,
        descriptor: described ?? { ...TEXT_FIELD, name },
        isKnown: described !== undefined,
        value: readWrittenValue(lines, statement),
        line: statement.line,
      },
      statement,
    });
  }
  return fields;
};

const describeFlatField = (name: string): FxField | undefined => {
  const place = findFlatFieldPlace(name);
  const field = place && findModuleKind(place.slot, place.kind)?.fields.find((each) => each.name === place.field);

  return field && { ...field, name };
};

interface PendingDefinition {
  kind: EffectDefinitionKind;
  name: string;
  depth: number;
}

export const buildComposedEffect = async (
  root: { kind: EffectDefinitionKind; name: string },
  lookup: EffectLookup,
  limits: { depth?: number; definitions?: number } = {},
): Promise<BuiltComposedEffect | undefined> => {
  const maxDepth = limits.depth ?? MAX_EFFECT_DEPTH;
  const maxDefinitions = limits.definitions ?? MAX_EFFECT_DEFINITIONS;
  const definitions: EffectDefinition[] = [];
  const snapshots: Record<string, ObjectSnapshot> = {};
  const found = new Map<string, FoundEffectDefinition | undefined>();
  const queue: PendingDefinition[] = [{ ...root, depth: 0 }];
  const queued = new Set([getEffectDefinitionId(root.kind, root.name)]);
  const references: EffectReference[] = [];
  let cutoff: ComposedEffect['cutoff'];

  const find = async (kind: EffectDefinitionKind, name: string) => {
    const id = getEffectDefinitionId(kind, name);

    if (!found.has(id)) {
      found.set(id, await lookup.findDefinition(kind, name));
    }
    return found.get(id);
  };

  for (let pending = queue.shift(); pending; pending = queue.shift()) {
    const at = await find(pending.kind, pending.name);
    const block = at?.file.parsed.blocks.find((each) => each.startLine === at.line);

    if (!at || !block) {
      continue;
    }

    const { file } = at;
    const definition = readEffectDefinition(file, block, pending.kind, pending.depth);

    definitions.push(definition);
    snapshots[definition.id] = { startLine: block.startLine, lines: file.lines.slice(block.startLine, block.endLine + 1) };

    for (const reference of listDefinitionFields(definition).flatMap((field) => field.references)) {
      references.push(reference);

      const kind = getStartedKind(reference.references);

      if (!kind) {
        const isDefined = lookup.isDefined?.(reference.references, reference.name);

        reference.status = isDefined === undefined ? 'unchecked' : isDefined ? 'resolved' : 'missing';
        continue;
      }
      if (!(await find(kind, reference.name))) {
        reference.status = 'missing';
        continue;
      }
      reference.status = 'resolved';

      const id = getEffectDefinitionId(kind, reference.name);

      if (queued.has(id)) {
        continue;
      }
      if (pending.depth + 1 > maxDepth) {
        cutoff ??= 'depth';
        continue;
      }
      if (queued.size >= maxDefinitions) {
        cutoff = 'budget';
        continue;
      }
      queued.add(id);
      queue.push({ kind, name: reference.name, depth: pending.depth + 1 });
    }
  }

  if (!definitions.length) {
    return undefined;
  }

  const ids = new Set(definitions.map((each) => each.id));

  for (const reference of references) {
    const kind = getStartedKind(reference.references);
    const id = kind && getEffectDefinitionId(kind, reference.name);

    if (id && ids.has(id)) {
      reference.target = id;
    }
  }
  return { effect: { root: definitions[0].id, definitions, ...(cutoff ? { cutoff } : {}) }, snapshots };
};

const readEffectDefinition = (file: EffectFile, block: SageBlock, kind: EffectDefinitionKind, depth: number): EffectDefinition => {
  const { lines, parsed } = file;
  const name = block.name?.trim().split(/\s+/)[0] ?? '';
  const form: EffectDefinitionForm = kind === 'fxList' ? 'fxList' : block.keyword.toLowerCase() === 'fxparticlesystem' ? 'block' : 'flat';
  const toFields = (descriptors: readonly FxField[], owner: SageBlock, describeUnknown?: (name: string) => FxField | undefined): EffectField[] =>
    listEffectFields(lines, descriptors, listDirectFields(parsed, owner), describeUnknown).map(({ field, statement }) => ({
      ...field,
      references: statement
        ? listReferenceTokens(field.descriptor, statement, form === 'fxList' && owner === block)
            .filter(({ token }) => token.text && !isNoneName(token.text))
            .map(({ token, references }) => ({
              name: token.text,
              references,
              line: statement.line,
              start: token.start,
              end: token.end,
              status: 'unchecked' as const,
            }))
        : [],
    }));
  const definition: EffectDefinition = {
    id: getEffectDefinitionId(kind, name),
    kind,
    form,
    name,
    source: { uri: file.uri, path: file.path, startLine: block.startLine, endLine: block.endLine, isReadOnly: file.isReadOnly, ...(file.isNew ? { isNew: true } : {}) },
    depth,
    fields: [],
    nuggets: [],
    modules: [],
  };

  if (form === 'fxList') {
    definition.fields = toFields(FX_LIST_FIELDS, block);
    definition.nuggets = block.children.map((child) => {
      const keyword = readBlockHeader(lines[child.startLine]).keyword;
      const nuggetKind = findNuggetKind(keyword);

      return {
        keyword: nuggetKind?.keyword ?? keyword,
        isKnown: nuggetKind !== undefined,
        line: child.startLine,
        endLine: child.endLine,
        fields: toFields([...(nuggetKind?.fields ?? []), ...NUGGET_ADMISSION_FIELDS], child),
      };
    });
  } else if (form === 'block') {
    definition.fields = toFields([], block);
    definition.modules = block.children.map((child) => {
      const header = readBlockHeader(lines[child.startLine]);
      const slot = findModuleSlot(header.keyword);
      const isSystem = slot?.slot === 'System';
      const moduleKind = slot && findModuleKind(slot.slot, isSystem ? undefined : header.value);

      return {
        slot: slot?.slot ?? header.keyword,
        ...(isSystem ? {} : { kind: moduleKind?.name ?? header.value }),
        isKnown: moduleKind !== undefined,
        line: child.startLine,
        endLine: child.endLine,
        fields: toFields(moduleKind?.fields ?? [], child),
      };
    });
  } else {
    definition.fields = toFields([], block, describeFlatField);
  }
  return definition;
};

export const listDefinitionFields = (definition: EffectDefinition): EffectField[] => [
  ...definition.fields,
  ...definition.nuggets.flatMap((each) => each.fields),
  ...definition.modules.flatMap((each) => each.fields),
];

export const findSystemModule = (definition: EffectDefinition | undefined): EffectModule | undefined =>
  definition?.kind === 'particleSystem' && definition.form === 'block' ? definition.modules.find((module) => module.slot.toLowerCase() === 'system') : undefined;

export const findEffectDefinition = (effect: ComposedEffect, id: string): EffectDefinition | undefined =>
  effect.definitions.find((each) => each.id === id);
