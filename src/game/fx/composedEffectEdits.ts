import { l10n } from '../../core/l10n';
import { mergeLineEdits } from '../../core/lineEdit';
import { stripComment, tokenize } from '../../formats/ini/sageIniParser';
import type { SageBlock, SageDocument, SageStatement } from '../../formats/ini/sageIniParser';
import { findParticleDefinitions, parseIniNumber } from '../../formats/particles/particleDefinitions';
import { MAX_KEYS, computeKeyEdits } from '../../formats/particles/particleKeys';
import type { KeyKind, KeyValue } from '../../formats/particles/particleKeys';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import { writeDefinitionTemplate } from '../objects/definitionTemplates';
import { findChildIndent, findCommentStart, findSeenBlock, listBlockTree, planFieldEdit, planNestedBlockEdit } from '../objects/objectBlockEdits';
import type { ObjectSnapshot, PlannedObjectEdit } from '../objects/objectBlockEdits';
import { listDirectFields } from '../objects/objectBlocks';
import { EFFECT_KEYWORDS, getStartedKind, isParticleSysBone, readBlockHeader } from './composedEffect';
import type { EffectDefinitionKind } from './composedEffect';
import { DEFAULT_NUGGET_FIELDS } from './effectTemplates';
import type { FxField } from './fxField';
import { FX_LIST_FIELDS, NUGGET_ADMISSION_FIELDS, findNuggetKind } from './fxNuggetKinds';
import { PARTICLE_MODULE_SLOTS, findModuleKind, findModuleSlot } from './particleModuleSlots';

export interface EffectFieldPlace {
  block: number;
  field: string;
  line?: number;
}

export type EffectWire = ({ kind: 'field' } & EffectFieldPlace) | { kind: 'nugget'; index: number };

export type EffectContentAction =
  | ({ kind: 'setField'; definition: string; value?: string } & EffectFieldPlace)
  | { kind: 'addNugget'; definition: string; nugget: string; index: number }
  | { kind: 'removeNugget'; definition: string; line: number }
  | { kind: 'duplicateNugget'; definition: string; line: number }
  | { kind: 'moveNugget'; definition: string; line: number; index: number }
  | { kind: 'addModule'; definition: string; slot: string; moduleKind?: string }
  | { kind: 'changeModuleKind'; definition: string; line: number; moduleKind: string }
  | { kind: 'removeModule'; definition: string; line: number }
  | { kind: 'setKeys'; definition: string; keyKind: KeyKind; keys: KeyValue[] }
  | ({ kind: 'setReference'; definition: string; name: string } & EffectFieldPlace);

export type EffectAction =
  | EffectContentAction
  | { kind: 'createDefinition'; definitionKind: EffectDefinitionKind; template?: number; name?: string; definition?: string; wire?: EffectWire }
  | ({ kind: 'makeUnique'; definition: string; name?: string } & EffectFieldPlace)
  | { kind: 'copyLayer'; definition: string; name: string; index: number }
  | { kind: 'rename'; definition: string; name: string };

export interface EffectPlanningFile {
  lines: string[];
  parsed: SageDocument;
}

const refuse = (reason: string): PlannedObjectEdit => ({ kind: 'refused', reason });

export const describeFlatForm = (name: string): string =>
  l10n.t('{0} is written in the flat form, which the editor only previews; write it as an FXParticleSystem to edit it', name);

const getNamedKind = (fieldName: string, field: FxField | undefined, isListField: boolean): EffectDefinitionKind | undefined =>
  isListField && isParticleSysBone(fieldName) ? 'particleSystem' : getStartedKind(field?.references);

const edit = (line: number, remove: number, insert: string[]): PlannedObjectEdit => ({ kind: 'edit', edit: { line, remove, insert } });

const indentOf = (line: string) => /^\s*/.exec(line)![0];

const isSameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const indentPast = (indent: string) => indent + (indent.includes('\t') ? '\t' : '  ');

export const isDefaultValue = (field: FxField, value: string): boolean => {
  if (field.defaultValue === undefined) {
    return false;
  }

  const tokens = tokenize(value).map((token) => token.text);
  const defaults = tokenize(field.defaultValue).map((token) => token.text);
  const written = field.kind === 'range' && tokens.length === 1 ? [tokens[0], tokens[0]] : tokens;

  return (
    written.length === defaults.length &&
    written.every((token, at) => {
      const [a, b] = [parseIniNumber(token), parseIniNumber(defaults[at])];

      return Number.isNaN(a) || Number.isNaN(b) ? isSameName(token, defaults[at]) : a === b;
    })
  );
};

const checkFieldValue = (field: FxField, value: string): string | undefined => {
  if (field.kind === 'enum' && field.values && !field.values.some((each) => isSameName(each, value.trim()))) {
    return l10n.t('{0} takes one of {1}', field.name, field.values.join(', '));
  }
  if (field.kind === 'flag' && !/^(yes|no)$/i.test(value.trim())) {
    return l10n.t('{0} takes Yes or No', field.name);
  }
  return undefined;
};

const listTableFields = (lines: readonly string[], top: SageBlock, block: SageBlock): readonly FxField[] => {
  const header = readBlockHeader(lines[block.startLine]);

  if (block === top) {
    return top.keyword.toLowerCase() === 'fxlist' ? FX_LIST_FIELDS : [];
  }
  if (top.keyword.toLowerCase() === 'fxlist') {
    return [...(findNuggetKind(header.keyword)?.fields ?? []), ...NUGGET_ADMISSION_FIELDS];
  }

  const slot = findModuleSlot(header.keyword);

  return (slot && findModuleKind(slot.slot, slot.slot === 'System' ? undefined : header.value)?.fields) ?? [];
};

const findPlaceStatement = (parsed: SageDocument, block: SageBlock, place: EffectFieldPlace): SageStatement | undefined => {
  const written = listDirectFields(parsed, block).filter((each) => isSameName(each.keyword.text, place.field));

  return place.line === undefined ? written[written.length - 1] : written.find((each) => each.line === place.line);
};

interface SeenEffectBlock {
  top: SageBlock;
  blocks: SageBlock[];
}

const findSeenEffectBlock = (file: EffectPlanningFile, snapshot: ObjectSnapshot): SeenEffectBlock | undefined => {
  const top = findSeenBlock(file.lines, file.parsed, snapshot);

  return top && { top, blocks: listBlockTree(top) };
};

const planNameWrite = (
  file: EffectPlanningFile,
  seen: SeenEffectBlock,
  place: EffectFieldPlace,
  name: string,
  kind: EffectDefinitionKind,
): PlannedObjectEdit => {
  const block = seen.blocks.find((each) => each.startLine === place.block);

  if (!block) {
    return refuse(l10n.t('No block of the definition starts on that line'));
  }
  if (!/^[^\s"=;]+$/.test(name)) {
    return refuse(l10n.t('{0} cannot be written as a name', name));
  }

  const field = listTableFields(file.lines, seen.top, block).find((each) => isSameName(each.name, place.field));
  const isSysBone = block === seen.top && isParticleSysBone(place.field);
  const started = getNamedKind(place.field, field, block === seen.top);

  if (!field || started !== kind) {
    return refuse(l10n.t('{0} does not name a {1}', place.field, getEffectKeyword(kind)));
  }

  const statement = findPlaceStatement(file.parsed, block, place);

  if (!statement) {
    return isSysBone
      ? refuse(l10n.t('ParticleSysBone needs a bone; write the field first'))
      : planFieldEdit(file.lines, file.parsed, [block], { kind: 'addField', block: block.startLine, keyword: field.name, value: name });
  }

  const token = statement.values[isSysBone ? 1 : 0];

  if (!token) {
    return planFieldEdit(file.lines, file.parsed, [block], { kind: 'setField', line: statement.line, value: name });
  }

  const text = file.lines[statement.line];

  return edit(statement.line, 1, [text.slice(0, token.start) + name + text.slice(token.end)]);
};

const planNuggetInsert = (
  file: EffectPlanningFile,
  top: SageBlock,
  keyword: string,
  index: number,
  fields: readonly (readonly [string, string])[] = [],
): PlannedObjectEdit => {
  if (top.keyword.toLowerCase() !== 'fxlist') {
    return refuse(l10n.t('Only an FXList holds nuggets'));
  }
  if (!top.isClosed || top.children.some((child) => !child.isClosed)) {
    return refuse(l10n.t('{0} or a block inside it has no End', top.keyword));
  }

  const nuggets = top.children;
  const at = Math.max(0, Math.min(Math.trunc(index), nuggets.length));
  const before = nuggets[at];
  const after = nuggets[at - 1];
  const indent = before
    ? indentOf(file.lines[before.startLine])
    : after
      ? indentOf(file.lines[after.startLine])
      : findChildIndent(file.lines, top, listDirectFields(file.parsed, top).map((statement) => statement.line));
  const line = before ? findCommentStart(file.lines, before, top.startLine) : after ? after.endLine + 1 : top.endLine;

  return edit(line, 0, [`${indent}${keyword}`, ...fields.map(([name, value]) => `${indentPast(indent)}${name} = ${value}`), `${indent}End`]);
};

const planModuleInsert = (file: EffectPlanningFile, top: SageBlock, slotName: string, moduleKind: string | undefined): PlannedObjectEdit => {
  const slot = findModuleSlot(slotName);

  if (!slot) {
    return refuse(l10n.t('{0} is not a module slot', slotName));
  }

  const isSystem = slot.slot === 'System';
  const kind = isSystem ? slot.kinds[0] : moduleKind === undefined ? slot.kinds[0] : findModuleKind(slot.slot, moduleKind);

  if (!kind) {
    return refuse(l10n.t('{0} takes no module {1}', slot.slot, moduleKind ?? ''));
  }
  if (!top.isClosed || top.children.some((child) => !child.isClosed)) {
    return refuse(l10n.t('{0} or a block inside it has no End', top.keyword));
  }

  const rankOf = (keyword: string) => PARTICLE_MODULE_SLOTS.findIndex((each) => isSameName(each.slot, keyword));
  const modules = top.children.map((child) => ({ child, rank: rankOf(readBlockHeader(file.lines[child.startLine]).keyword) }));

  if (modules.some(({ rank }) => rank === rankOf(slot.slot))) {
    return refuse(l10n.t('The system has a {0} module already', slot.slot));
  }

  const rank = rankOf(slot.slot);
  const previous = modules.filter((each) => each.rank >= 0 && each.rank < rank).pop();
  const next = modules.find((each) => each.rank > rank);
  const sample = previous ?? next ?? modules[0];
  const indent = sample ? indentOf(file.lines[sample.child.startLine]) : findChildIndent(file.lines, top, []);
  const line = previous ? previous.child.endLine + 1 : next ? findCommentStart(file.lines, next.child, top.startLine) : top.endLine;

  return edit(line, 0, [isSystem ? `${indent}System` : `${indent}${slot.slot} = ${kind.name}`, `${indent}End`]);
};

const planModuleKindChange = (file: EffectPlanningFile, top: SageBlock, line: number, moduleKind: string): PlannedObjectEdit => {
  const module = top.children.find((child) => child.startLine === line);

  if (!module) {
    return refuse(l10n.t('No module of the system starts on that line'));
  }

  const header = tokenize(stripComment(file.lines[line]));
  const slot = findModuleSlot(header[0]?.text ?? '');
  const kind = slot && findModuleKind(slot.slot, moduleKind);

  if (!slot || slot.slot === 'System') {
    return refuse(l10n.t('{0} names no kind', header[0]?.text ?? ''));
  }
  if (!kind?.name) {
    return refuse(l10n.t('{0} takes no module {1}', slot.slot, moduleKind));
  }
  if (!module.isClosed || module.children.length) {
    return refuse(l10n.t('{0} has no End', slot.slot));
  }

  const text = file.lines[line];
  const value = header[1];
  const newHeader = value ? text.slice(0, value.start) + kind.name + text.slice(value.end) : `${stripComment(text).trimEnd()} = ${kind.name}`;
  const dropped = new Set(
    listDirectFields(file.parsed, module)
      .filter((statement) => !kind.fields.some((field) => isSameName(field.name, statement.keyword.text)))
      .map((statement) => statement.line),
  );
  const body = file.lines.slice(line + 1, module.endLine + 1).filter((_, at) => !dropped.has(line + 1 + at));

  return edit(line, module.endLine - line + 1, [newHeader, ...body]);
};

const planKeyEdit = (file: EffectPlanningFile, top: SageBlock, keyKind: KeyKind, keys: KeyValue[]): PlannedObjectEdit => {
  if (keyKind !== 'Color' && keyKind !== 'Alpha') {
    return refuse(l10n.t('{0} is not a kind of key', String(keyKind)));
  }
  if (keys.length > MAX_KEYS) {
    return refuse(l10n.t('A system holds at most {0} {1} keys', MAX_KEYS, keyKind));
  }

  const blockLines = file.lines.slice(top.startLine, top.endLine + 1);
  const [definition] = findParticleDefinitions(blockLines.join('\n'));

  if (!definition) {
    return refuse(l10n.t('The system has no End'));
  }

  const edits = computeKeyEdits(blockLines.join('\n'), definition, keyKind, keys).map((each) => ({ ...each, line: each.line + top.startLine }));
  const merged = mergeLineEdits(file.lines, edits);

  return merged ? { kind: 'edit', edit: merged } : refuse(l10n.t('The keys are written so already'));
};

const planSetField = (file: EffectPlanningFile, seen: SeenEffectBlock, place: EffectFieldPlace, value: string | undefined): PlannedObjectEdit => {
  const block = seen.blocks.find((each) => each.startLine === place.block);

  if (!block) {
    return refuse(l10n.t('No block of the definition starts on that line'));
  }

  const statement = findPlaceStatement(file.parsed, block, place);
  const field = listTableFields(file.lines, seen.top, block).find((each) => isSameName(each.name, place.field));
  const isReset = !value?.trim() || (field !== undefined && isDefaultValue(field, value));

  if (place.line !== undefined && !statement) {
    return { kind: 'stale' };
  }
  if (isReset) {
    return statement
      ? planFieldEdit(file.lines, file.parsed, [block], { kind: 'removeField', line: statement.line })
      : refuse(l10n.t('{0} is not written, so its default holds already', place.field));
  }

  const problem = field && checkFieldValue(field, value!);

  if (problem) {
    return refuse(problem);
  }
  if (statement) {
    return planFieldEdit(file.lines, file.parsed, [block], { kind: 'setField', line: statement.line, value: value!.trim() });
  }
  if (!field) {
    return refuse(l10n.t('The table has no field {0} here', place.field));
  }
  return planFieldEdit(file.lines, file.parsed, [block], { kind: 'addField', block: block.startLine, keyword: field.name, value: value!.trim() });
};

export const planEffectEdit = (
  file: EffectPlanningFile,
  snapshot: ObjectSnapshot,
  action: EffectContentAction,
  isDefined: (kind: EffectDefinitionKind, name: string) => boolean,
): PlannedObjectEdit => {
  const seen = findSeenEffectBlock(file, snapshot);

  if (!seen) {
    return { kind: 'stale' };
  }

  const { top } = seen;
  const keyword = top.keyword.toLowerCase();

  if (keyword === 'particlesystem') {
    return refuse(describeFlatForm(top.name ?? ''));
  }

  const isList = keyword === 'fxlist';

  switch (action.kind) {
    case 'setField':
      return planSetField(file, seen, action, action.value);
    case 'setReference': {
      const block = seen.blocks.find((each) => each.startLine === action.block);
      const field = block && listTableFields(file.lines, top, block).find((each) => isSameName(each.name, action.field));
      const kind = getNamedKind(action.field, field, block === top);

      if (!kind) {
        return refuse(l10n.t('{0} does not name a definition', action.field));
      }
      if (!isDefined(kind, action.name)) {
        return refuse(l10n.t('No {0} named {1} is defined', getEffectKeyword(kind), action.name));
      }
      return planNameWrite(file, seen, action, action.name, kind);
    }
    case 'addNugget': {
      const nugget = findNuggetKind(action.nugget);

      return nugget
        ? planNuggetInsert(file, top, nugget.keyword, action.index, DEFAULT_NUGGET_FIELDS[nugget.keyword.toLowerCase()])
        : refuse(l10n.t('{0} is not a nugget', action.nugget));
    }
    case 'duplicateNugget': {
      const nugget = top.children.find((child) => child.startLine === action.line);

      if (!isList || !nugget?.isClosed) {
        return refuse(l10n.t('No nugget of the list starts on that line'));
      }
      return edit(nugget.endLine + 1, 0, file.lines.slice(nugget.startLine, nugget.endLine + 1));
    }
    case 'removeNugget':
    case 'removeModule':
      if ((action.kind === 'removeNugget') !== isList) {
        return refuse(isList ? l10n.t('An FXList holds no modules') : l10n.t('Only an FXList holds nuggets'));
      }
      return planNestedBlockEdit(file.lines, file.parsed, [top], { kind: 'removeNestedBlock', line: action.line });
    case 'moveNugget': {
      const at = top.children.findIndex((child) => child.startLine === action.line);
      const to = Math.max(0, Math.min(Math.trunc(action.index), top.children.length - 1));

      if (!isList || at < 0) {
        return refuse(l10n.t('No nugget of the list starts on that line'));
      }
      if (to === at) {
        return refuse(l10n.t('The block is there already'));
      }
      return planNestedBlockEdit(file.lines, file.parsed, [top], {
        kind: 'placeNestedBlock',
        line: action.line,
        sibling: top.children[to].startLine,
        side: to < at ? 'before' : 'after',
      });
    }
    case 'addModule':
      return isList ? refuse(l10n.t('An FXList holds no modules')) : planModuleInsert(file, top, action.slot, action.moduleKind);
    case 'changeModuleKind':
      return isList ? refuse(l10n.t('An FXList holds no modules')) : planModuleKindChange(file, top, action.line, action.moduleKind);
    case 'setKeys':
      return isList ? refuse(l10n.t('An FXList holds no keys')) : planKeyEdit(file, top, action.keyKind, action.keys);
  }
};

export const planEffectWire = (
  file: EffectPlanningFile,
  snapshot: ObjectSnapshot,
  wire: EffectWire,
  name: string,
  kind: EffectDefinitionKind,
): PlannedObjectEdit => {
  const seen = findSeenEffectBlock(file, snapshot);

  if (!seen) {
    return { kind: 'stale' };
  }
  if (seen.top.keyword.toLowerCase() === 'particlesystem') {
    return refuse(describeFlatForm(seen.top.name ?? ''));
  }
  if (wire.kind === 'field') {
    return planNameWrite(file, seen, wire, name, kind);
  }
  return kind === 'particleSystem'
    ? planNuggetInsert(file, seen.top, 'ParticleSystem', wire.index, [['Name', name]])
    : planNuggetInsert(file, seen.top, 'FXListAtBonePos', wire.index, [['FX', name]]);
};

export const getEffectKeyword = (kind: EffectDefinitionKind): string => EFFECT_KEYWORDS[kind][0];

export const writeEffectTemplate = (kind: EffectDefinitionKind, name: string, template?: number): string[] => {
  const chosen = kind === 'particleSystem' && template !== undefined ? PARTICLE_TEMPLATES[template] : undefined;

  if (!chosen) {
    return writeDefinitionTemplate(getEffectKeyword(kind), name);
  }

  const body = chosen.body.replace(/\$\{\d+:([^}]*)\}/g, '$1').split(/\r?\n/);

  return [`FXParticleSystem ${name}`, ...body, 'End'];
};

export const MAX_EFFECT_TEXT = 1000;

const isLine = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_EFFECT_TEXT;

const readOptional = <T>(value: unknown, check: (value: unknown) => value is T): T | undefined | null =>
  value === undefined ? undefined : check(value) ? value : null;

const readKeyValue = (value: unknown): KeyValue | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const key = value as Record<string, unknown>;
  const isNumber = (each: unknown): each is number => typeof each === 'number' && Number.isFinite(each);

  if (!isNumber(key.frame)) {
    return undefined;
  }
  if (Array.isArray(key.rgb)) {
    const rgb = key.rgb as unknown[];

    return rgb.length === 3 && rgb.every(isNumber) ? { rgb: [rgb[0], rgb[1], rgb[2]], frame: key.frame } : undefined;
  }
  return isNumber(key.min) && isNumber(key.max) ? { min: key.min, max: key.max, frame: key.frame } : undefined;
};

const readFieldPlace = (message: Record<string, unknown>): EffectFieldPlace | undefined => {
  const line = readOptional(message.line, isLine);

  return isLine(message.block) && isText(message.field) && line !== null
    ? { block: message.block, field: message.field, ...(line !== undefined ? { line } : {}) }
    : undefined;
};

const readWire = (value: unknown): EffectWire | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const wire = value as Record<string, unknown>;

  if (wire.kind === 'field') {
    const place = readFieldPlace(wire);

    return place && { kind: 'field', ...place };
  }
  return wire.kind === 'nugget' && isLine(wire.index) ? { kind: 'nugget', index: wire.index } : undefined;
};

export const readEffectAction = (value: unknown): EffectAction | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const message = value as Record<string, unknown>;
  const definition = isText(message.definition) ? message.definition : undefined;

  switch (message.kind) {
    case 'setField': {
      const place = readFieldPlace(message);
      const written = readOptional(message.value, isText);

      return definition !== undefined && place && written !== null
        ? { kind: 'setField', definition, ...place, ...(written !== undefined ? { value: written } : {}) }
        : undefined;
    }
    case 'addNugget':
      return definition !== undefined && isText(message.nugget) && isLine(message.index)
        ? { kind: 'addNugget', definition, nugget: message.nugget, index: message.index }
        : undefined;
    case 'removeNugget':
    case 'duplicateNugget':
    case 'removeModule':
      return definition !== undefined && isLine(message.line) ? { kind: message.kind, definition, line: message.line } : undefined;
    case 'moveNugget':
      return definition !== undefined && isLine(message.line) && isLine(message.index)
        ? { kind: 'moveNugget', definition, line: message.line, index: message.index }
        : undefined;
    case 'addModule': {
      const moduleKind = readOptional(message.moduleKind, isText);

      return definition !== undefined && isText(message.slot) && moduleKind !== null
        ? { kind: 'addModule', definition, slot: message.slot, ...(moduleKind !== undefined ? { moduleKind } : {}) }
        : undefined;
    }
    case 'changeModuleKind':
      return definition !== undefined && isLine(message.line) && isText(message.moduleKind)
        ? { kind: 'changeModuleKind', definition, line: message.line, moduleKind: message.moduleKind }
        : undefined;
    case 'setKeys': {
      const keys = Array.isArray(message.keys) && message.keys.length <= MAX_KEYS ? (message.keys as unknown[]).map(readKeyValue) : undefined;
      const keyKind = message.keyKind === 'Color' || message.keyKind === 'Alpha' ? message.keyKind : undefined;

      return definition !== undefined && keyKind && keys?.every((key) => key !== undefined)
        ? { kind: 'setKeys', definition, keyKind, keys: keys as KeyValue[] }
        : undefined;
    }
    case 'setReference': {
      const place = readFieldPlace(message);

      return definition !== undefined && place && isText(message.name) ? { kind: 'setReference', definition, ...place, name: message.name } : undefined;
    }
    case 'createDefinition': {
      const definitionKind = message.definitionKind === 'fxList' || message.definitionKind === 'particleSystem' ? message.definitionKind : undefined;
      const template = readOptional(message.template, isLine);
      const name = readOptional(message.name, isText);
      const wire = message.wire === undefined ? undefined : definition !== undefined ? (readWire(message.wire) ?? null) : null;

      return definitionKind && template !== null && name !== null && wire !== null
        ? {
            kind: 'createDefinition',
            definitionKind,
            ...(template !== undefined ? { template } : {}),
            ...(name !== undefined ? { name } : {}),
            ...(wire ? { definition, wire } : {}),
          }
        : undefined;
    }
    case 'makeUnique': {
      const place = readFieldPlace(message);
      const name = readOptional(message.name, isText);

      return definition !== undefined && place && name !== null
        ? { kind: 'makeUnique', definition, ...place, ...(name !== undefined ? { name } : {}) }
        : undefined;
    }
    case 'copyLayer':
      return definition !== undefined && isText(message.name) && isLine(message.index) ? { kind: 'copyLayer', definition, name: message.name, index: message.index } : undefined;
    case 'rename':
      return definition !== undefined && isText(message.name) ? { kind: 'rename', definition, name: message.name } : undefined;
    default:
      return undefined;
  }
};
