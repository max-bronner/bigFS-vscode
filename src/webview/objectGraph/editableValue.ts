import type { ObjectGraph } from '../../game/objects/objectGraph';
import { toFieldInput } from '../../game/objects/objectGraph';
import type { OverviewValue } from '../../game/objects/objectOverview';
import { listWriteChoices } from '../../game/objects/overviewEdits';
import type { WriteTarget } from '../../game/objects/overviewEdits';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { LOCKED_VALUE_TITLE } from './copyLabels';
import { createValueEditor, takeEditorProgress } from './valueEditor';
import type { EditorProgress } from './valueEditor';

export interface EditableValueHandlers {
  write(target: WriteTarget, text: string): void;
  offerCopy(): void;
}

export interface EditableValueOptions {
  unit?: string;
  graph: Pick<ObjectGraph, 'nodes' | 'inputValues'>;
  focusKey: string;
}

const reopeners = new WeakMap<Element, (progress: EditorProgress) => void>();

export const LONG_VALUE = 24;

export const describeValue = (value: OverviewValue): string =>
  [
    value.macro
      ? value.macro.uses === 1
        ? l10n.t('{0} = {1}, used in 1 place', value.macro.name, value.macro.value)
        : l10n.t('{0} = {1}, used in {2} places', value.macro.name, value.macro.value, value.macro.uses)
      : value.writtenAs && l10n.t('Written as {0}', value.writtenAs),
    value.origin === 'inherited' && l10n.t('Inherited from {0}', value.owner),
    ...(value.changedBy?.length ? [l10n.t('Changed by:'), ...value.changedBy.map((each) => `  ${each}`)] : []),
    value.isReadOnly && value.origin === 'own' ? LOCKED_VALUE_TITLE : l10n.t('Click to change {0}', value.keyword),
  ]
    .filter(Boolean)
    .join('\n');

export const createEditableValue = (value: OverviewValue, { unit, graph, focusKey }: EditableValueOptions, handlers: EditableValueHandlers): HTMLButtonElement => {
  const text = `${value.shown}${unit ? `${/^[°%]/.test(unit) ? '' : ' '}${unit}` : ''}`;
  const shown = element('button', undefined, `value-shown${value.isReadOnly ? ' value-locked' : ''}${text.length > LONG_VALUE ? ' value-long' : ''}`);
  const object = graph.nodes[0];

  shown.type = 'button';
  shown.dataset.focus = focusKey;
  shown.title = describeValue(value);
  shown.append(element('span', text, 'value-number'));
  if (value.macro) {
    shown.append(element('span', value.macro.name, 'value-macro'));
  }
  const isLocked = value.isReadOnly && value.origin === 'own';
  const openEditor = (progress?: EditorProgress) => {
    const editor = createValueEditor(
      {
        keyword: value.keyword,
        input: toFieldInput(value, graph.inputValues),
        choices: listWriteChoices(value, { title: object.title, isReadOnly: object.place?.isReadOnly ?? true }),
      },
      {
        write: handlers.write,
        close: () => {
          if (editor.isConnected) {
            editor.replaceWith(shown);
            shown.focus();
          }
        },
      },
      focusKey,
      progress,
    );

    shown.replaceWith(editor);
  };

  shown.onclick = () => (isLocked ? handlers.offerCopy() : openEditor());
  if (!isLocked) {
    reopeners.set(shown, openEditor);
  }
  return shown;
};

export const keepOpenValueEditor = (container: HTMLElement): (() => boolean) => {
  const active = document.activeElement;
  const editor = active instanceof HTMLElement && container.contains(active) ? active.closest<HTMLElement>('.value-editor') : null;
  const key = editor?.dataset.editing;
  const progress = editor && takeEditorProgress(editor);

  if (!key || !progress) {
    return () => false;
  }
  return () => {
    const shown = container.querySelector(`[data-focus="${CSS.escape(key)}"]`);
    const reopen = shown ? reopeners.get(shown) : undefined;

    reopen?.(progress);
    return reopen !== undefined;
  };
};
