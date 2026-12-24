import type { LineEdit } from '../../core/lineEdit';
import { findParticleDefinitions } from './particleDefinitions';
import type { IniDefinition } from './particleDefinitions';
import { MAX_KEYS, applyLineEdits, computeKeyEdits } from './particleKeys';
import type { KeyKind, KeyValue } from './particleKeys';
import { applyValueEdits, computeValueEdits, findNumericFields, prunePendingValues } from './particleValueEdits';
import type { NumericField } from './particleValueEdits';

export interface PendingChanges {
  values: ReadonlyMap<string, number>;
  keys: Partial<Record<KeyKind, readonly KeyValue[]>>;
}

export const NO_PENDING_CHANGES: PendingChanges = { values: new Map(), keys: {} };

export const countPendingChanges = ({ values, keys }: PendingChanges): number => values.size + Object.keys(keys).length;

const findDefinitionAt = (text: string, startLine: number) => findParticleDefinitions(text).find((each) => each.startLine === startLine);

export const applyPendingChanges = (
  text: string,
  startLine: number,
  { values, keys }: PendingChanges,
): { text: string; definition: IniDefinition } | undefined => {
  let written = text;
  let definition = findDefinitionAt(written, startLine);

  for (const kind of ['Color', 'Alpha'] as const) {
    const kindKeys = keys[kind];

    if (!definition || !kindKeys) {
      continue;
    }
    written = applyLineEdits(written, computeKeyEdits(written, definition, kind, [...kindKeys]));
    definition = findDefinitionAt(written, startLine);
  }
  if (!definition) {
    return undefined;
  }
  if (values.size) {
    written = applyValueEdits(written, computeValueEdits(definition, values));
    definition = findDefinitionAt(written, startLine)!;
  }
  return { text: written, definition };
};

export const planPendingChanges = (lines: readonly string[], startLine: number, changes: PendingChanges): LineEdit | undefined => {
  const changed = applyPendingChanges(lines.join('\n'), startLine, changes)?.text.split('\n');

  if (!changed) {
    return undefined;
  }

  let first = 0;

  while (first < lines.length && first < changed.length && lines[first] === changed[first]) {
    first += 1;
  }
  if (first === lines.length && first === changed.length) {
    return undefined;
  }

  let last = 0;

  while (last < lines.length - first && last < changed.length - first && lines[lines.length - 1 - last] === changed[changed.length - 1 - last]) {
    last += 1;
  }
  return { line: first, remove: lines.length - first - last, insert: changed.slice(first, changed.length - last) };
};

const isFinite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const readKeyValues = (kind: KeyKind, value: unknown): KeyValue[] | undefined => {
  if (!Array.isArray(value) || value.length > MAX_KEYS) {
    return undefined;
  }

  const keys: KeyValue[] = [];

  for (const each of value as Record<string, unknown>[]) {
    if (typeof each !== 'object' || each === null || !isFinite(each.frame)) {
      return undefined;
    }
    if (kind === 'Color') {
      const rgb = each.rgb;

      if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every(isFinite)) {
        return undefined;
      }
      keys.push({ rgb: [rgb[0], rgb[1], rgb[2]], frame: each.frame });
    } else {
      if (!isFinite(each.min) || !isFinite(each.max)) {
        return undefined;
      }
      keys.push({ min: each.min, max: each.max, frame: each.frame });
    }
  }
  return keys;
};

const isKeyKind = (value: unknown): value is KeyKind => value === 'Color' || value === 'Alpha';

const withoutKeyValues = (values: ReadonlyMap<string, number>, fields: readonly NumericField[], kind: KeyKind) => {
  const pattern = new RegExp(`^${kind}[1-8]$`, 'i');
  const keyIds = new Set(fields.filter((field) => pattern.test(field.keyword)).map((field) => field.id));

  return new Map([...values].filter(([id]) => !keyIds.has(id)));
};

export const listPendingFields = (text: string, startLine: number, changes: PendingChanges): NumericField[] => {
  const keyed = applyPendingChanges(text, startLine, { values: new Map(), keys: changes.keys });

  return keyed ? findNumericFields(keyed.definition) : [];
};

export const reducePendingChanges = (changes: PendingChanges, message: unknown, text: string, startLine: number): PendingChanges | undefined => {
  if (typeof message !== 'object' || message === null) {
    return undefined;
  }

  const asked = message as Record<string, unknown>;
  const values = new Map(changes.values);

  switch (asked.kind) {
    case 'set':
      if (typeof asked.id !== 'string' || !isFinite(asked.value)) {
        return undefined;
      }
      values.set(asked.id, asked.value);
      return { values, keys: changes.keys };
    case 'setMany':
      if (typeof asked.values !== 'object' || asked.values === null) {
        return undefined;
      }
      for (const [id, value] of Object.entries(asked.values)) {
        if (isFinite(value)) {
          values.set(id, value);
        }
      }
      return { values, keys: changes.keys };
    case 'reset':
      return NO_PENDING_CHANGES;
    case 'resetValues':
      if (!Array.isArray(asked.ids)) {
        return undefined;
      }
      asked.ids.forEach((id) => values.delete(String(id)));
      return { values, keys: changes.keys };
    case 'resetKeys': {
      if (!isKeyKind(asked.keyKind)) {
        return undefined;
      }

      const keys = { ...changes.keys };

      delete keys[asked.keyKind];
      return { values: withoutKeyValues(values, listPendingFields(text, startLine, changes), asked.keyKind), keys };
    }
    case 'keys': {
      const kind = asked.keyKind;
      const keys = isKeyKind(kind) ? readKeyValues(kind, asked.keys) : undefined;

      if (!isKeyKind(kind) || !keys) {
        return undefined;
      }
      return { values: withoutKeyValues(values, listPendingFields(text, startLine, changes), kind), keys: { ...changes.keys, [kind]: keys } };
    }
    default:
      return undefined;
  }
};

export const prunePendingChanges = (text: string, startLine: number, changes: PendingChanges): { changes: PendingChanges; gone: number } => {
  const lines = text.split(/\r?\n/);
  const keys = Object.fromEntries(
    Object.entries(changes.keys).filter(([kind, kindKeys]) => planPendingChanges(lines, startLine, { values: new Map(), keys: { [kind]: kindKeys } })),
  ) as PendingChanges['keys'];
  const keyed = applyPendingChanges(text, startLine, { values: new Map(), keys });

  if (!keyed) {
    return { changes: NO_PENDING_CHANGES, gone: changes.values.size };
  }

  const values = new Map(changes.values);
  const gone = prunePendingValues(keyed.definition, values);

  return { changes: { values, keys }, gone };
};
