import { stripComment } from '../../formats/ini/sageIniParser';
import { l10n } from '../../core/l10n';
import type { SageMacroDefinition } from '../../formats/ini/sageIniParser';
import type { PlannedObjectEdit } from './objectBlockEdits';
import type { ObjectGraph } from './objectGraph';
import type { ObjectGraphAction } from './objectGraphEdits';
import type { OverviewValue } from './objectOverview';

export type WriteTarget = 'here' | 'parent' | 'macro';

export interface WriteChoice {
  target: WriteTarget;
  label: string;
  title: string;
  initial: string;
  refusal?: string;
}

export type PlannedWrite =
  | { kind: 'edit'; action: ObjectGraphAction }
  | { kind: 'macro'; name: string; value: string; shownValue: string }
  | { kind: 'refused'; reason: string };

const toLiteral = (value: OverviewValue) => (value.macro ? value.shown : value.value);

export const listWriteChoices = (value: OverviewValue, object: { title: string; isReadOnly: boolean }): WriteChoice[] => {
  const { macro, keyword, owner } = value;
  const choices: WriteChoice[] = [];

  if (value.origin === 'inherited') {
    choices.push(
      {
        target: 'here',
        label: l10n.t('Set here only'),
        title: l10n.t('Adds {0} to {1} itself, in place of what {2} writes; {2} and the objects based on it keep theirs', keyword, object.title, owner),
        initial: toLiteral(value),
        refusal: object.isReadOnly
          ? l10n.t("{0} is in the game's files, which bigFS never changes: edit it in your mod first", object.title)
          : value.isTopField
            ? undefined
            : l10n.t(
                '{0} writes {1} inside a block, which {2} would have to replace whole to change it: change it in {0}, or replace the block in Detail',
                owner,
                keyword,
                object.title,
              ),
      },
      {
        target: 'parent',
        label: l10n.t('Change in parent {0}', owner),
        title: l10n.t('Changes {0} in {1}, for every object based on it', keyword, owner),
        initial: toLiteral(value),
        refusal: value.isReadOnly ? l10n.t("{0} is in the game's files, which bigFS never changes: edit it in your mod in Detail", owner) : undefined,
      },
    );
  } else {
    choices.push({
      target: 'here',
      label: macro ? l10n.t('Set here only') : l10n.t('Set'),
      title: macro ? l10n.t('Writes the number into {0} in place of {1}, which its other users keep', owner, macro.name) : l10n.t('Changes {0} in {1}', keyword, owner),
      initial: toLiteral(value),
    });
  }
  if (macro) {
    choices.push({
      target: 'macro',
      label: macro.uses === 1 ? l10n.t('Change {0} for all 1 user', macro.name) : l10n.t('Change {0} for all {1} users', macro.name, macro.uses),
      title:
        macro.uses === 1
          ? l10n.t('Changes #define {0} in {1}, which every one of its 1 user reads', macro.name, macro.path)
          : l10n.t('Changes #define {0} in {1}, which every one of its {2} users reads', macro.name, macro.path, macro.uses),
      initial: macro.value,
      refusal: macro.isReadOnly
        ? l10n.t("{0} is defined in {1}, in the game's files, which bigFS never changes: set the value here only instead", macro.name, macro.path)
        : undefined,
    });
  }
  return choices;
};

export const planValueWrite = (graph: Pick<ObjectGraph, 'nodes'>, value: OverviewValue, target: WriteTarget, text: string): PlannedWrite => {
  if (target === 'macro') {
    return value.macro ? { kind: 'macro', name: value.macro.name, value: text, shownValue: value.macro.value } : { kind: 'refused', reason: l10n.t('{0} is not written as a macro', value.keyword) };
  }
  if (target === 'here' && value.origin === 'inherited') {
    const object = graph.nodes[0];

    if (!value.isTopField || !object?.place) {
      return { kind: 'refused', reason: l10n.t('{0} can only be changed in {1}', value.keyword, value.owner) };
    }
    return { kind: 'edit', action: { kind: 'object', action: { kind: 'addField', block: object.place.line, keyword: value.keyword, value: text } } };
  }

  const node = graph.nodes.find((each) => each.id === value.node);

  if (!node) {
    return { kind: 'refused', reason: l10n.t('{0} is no longer drawn', value.owner) };
  }

  const action = { kind: 'setField' as const, line: value.line, value: text };

  return { kind: 'edit', action: node.kind === 'definition' ? { kind: 'field', node: node.id, action } : { kind: 'object', action } };
};

export const planMacroEdit = (lines: readonly string[], macro: SageMacroDefinition, value: string): PlannedObjectEdit => {
  const text = lines[macro.line];

  if (text === undefined || !text.includes(macro.name)) {
    return { kind: 'stale' };
  }
  if (!value.trim() || /[\r\n]/.test(value) || stripComment(value) !== value) {
    return { kind: 'refused', reason: l10n.t('A macro needs a value on one line, without ; or //') };
  }

  const before = text.slice(0, macro.valueStart);
  const spacer = macro.value || /\s$/.test(before) ? '' : ' ';

  return {
    kind: 'edit',
    edit: { line: macro.line, remove: 1, insert: [`${before}${spacer}${value.trim()}${text.slice(macro.valueStart + macro.value.length)}`] },
  };
};
