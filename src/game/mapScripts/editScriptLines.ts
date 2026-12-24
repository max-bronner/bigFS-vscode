import type { MapScriptCall, MapScriptParameter } from '../../formats/map/mapFile';
import type { ScriptOfKind } from './editScripts';
import { createCall, type ScriptVersions } from './callCatalogue';
import { formatParameter } from './scriptParameters';
import type { ScriptLine } from './scriptNodes';

const ALWAYS = 'CONDITION_TRUE';

const createAlways = (versions: ScriptVersions): MapScriptCall => createCall({ name: ALWAYS, part: 'condition', ordinal: 3, types: [] }, versions);

const getList = (node: ScriptOfKind, { part, group }: ScriptLine): MapScriptCall[] =>
  part === 'condition' ? (node.conditions[group] ?? []) : part === 'action' ? node.actions : node.actionsFalse;

const withList = (node: ScriptOfKind, { part, group }: ScriptLine, list: MapScriptCall[]): ScriptOfKind => {
  if (part === 'condition') {
    return { ...node, conditions: node.conditions.map((and, at) => (at === group ? list : and)) };
  }
  return part === 'action' ? { ...node, actions: list } : { ...node, actionsFalse: list };
};

export const findCallAt = (node: ScriptOfKind, line: ScriptLine): MapScriptCall | undefined => getList(node, line)[line.index];

export const addCall = (node: ScriptOfKind, part: ScriptLine['part'], group: number, call: MapScriptCall): { node: ScriptOfKind; line: ScriptLine } => {
  const base = part === 'condition' && !node.conditions.length ? { ...node, conditions: [[]] as MapScriptCall[][] } : node;
  const list = getList(base, { part, group, index: 0 });
  const kept = part === 'condition' && list.length === 1 && list[0].name === ALWAYS && call.name !== ALWAYS ? [] : list;

  return { node: withList(base, { part, group, index: 0 }, [...kept, call]), line: { part, group, index: kept.length } };
};

export const addOrGroup = (node: ScriptOfKind, call: MapScriptCall): { node: ScriptOfKind; line: ScriptLine } => ({
  node: { ...node, conditions: [...node.conditions, [call]] },
  line: { part: 'condition', group: node.conditions.length, index: 0 },
});

export const removeCall = (node: ScriptOfKind, line: ScriptLine, versions: ScriptVersions): ScriptOfKind => {
  const list = getList(node, line).filter((_, at) => at !== line.index);

  if (line.part !== 'condition' || list.length) {
    return withList(node, line, list);
  }

  const others = node.conditions.filter((_, at) => at !== line.group);

  return { ...node, conditions: others.length ? others : [[createAlways(versions)]] };
};

export const insertCall = (node: ScriptOfKind, line: ScriptLine, call: MapScriptCall): { node: ScriptOfKind; line: ScriptLine } => {
  const list = getList(node, line);
  const at = Math.min(line.index + 1, list.length);
  const copy = JSON.parse(JSON.stringify(call, (key, value) => (key === 'sounds' ? undefined : value))) as MapScriptCall;

  return { node: withList(node, line, [...list.slice(0, at), copy, ...list.slice(at)]), line: { ...line, index: at } };
};

export const moveCall = (node: ScriptOfKind, line: ScriptLine, by: 1 | -1): { node: ScriptOfKind; line: ScriptLine } | undefined => {
  const list = [...getList(node, line)];
  const to = line.index + by;

  if (to < 0 || to >= list.length) {
    return undefined;
  }
  [list[line.index], list[to]] = [list[to], list[line.index]];
  return { node: withList(node, line, list), line: { ...line, index: to } };
};

const changeCall = (node: ScriptOfKind, line: ScriptLine, change: (call: MapScriptCall) => MapScriptCall): ScriptOfKind =>
  withList(
    node,
    line,
    getList(node, line).map((call, at) => (at === line.index ? change(call) : call)),
  );

export const canSwitchCall = (call: MapScriptCall): boolean => (call.record?.trailer.length ?? 0) >= 4;

export const setCallEnabled = (node: ScriptOfKind, line: ScriptLine, isEnabled: boolean): ScriptOfKind =>
  changeCall(node, line, (call) => ({
    ...call,
    enabled: isEnabled,
    record: call.record && { ...call.record, trailer: call.record.trailer.map((byte, at) => (at === 0 ? Number(isEnabled) : byte)) },
  }));

const withValues = (call: MapScriptCall, values: MapScriptParameter[]): MapScriptCall => ({
  ...call,
  parameters: values.map(formatParameter),
  record: { ...call.record!, values },
});

export const setCallValue = (node: ScriptOfKind, line: ScriptLine, index: number, value: MapScriptParameter): ScriptOfKind =>
  changeCall(node, line, (call) => withValues(call, call.record!.values.map((old, at) => (at === index ? value : old))));

export const setCallValueCount = (node: ScriptOfKind, line: ScriptLine, added: MapScriptParameter | undefined): ScriptOfKind =>
  changeCall(node, line, (call) => withValues(call, added ? [...call.record!.values, added] : call.record!.values.slice(0, -1)));
