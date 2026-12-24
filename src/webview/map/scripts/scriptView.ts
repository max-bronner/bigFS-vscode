import type { PlaySoundRequest } from '../../../core/soundClip';
import { createSoundButton } from '../../shared/createSoundButton';
import { element } from '../../shared/element';
import { describeCall, describeScriptNode, type SentencePart, type SentenceValue } from '../../../game/mapScripts/describeScript';
import { listUsedNames, type ScriptEntry, type ScriptIndex, type ScriptLineEntry, type UsedName } from '../../../game/mapScripts/indexScripts';
import { toPathKey, type ScriptLine } from '../../../game/mapScripts/scriptNodes';
import type { ScriptCallHelp } from '../../../game/mapScripts/readScriptInfo';
import { toCallName } from '../../../game/mapScripts/toCallName';
import { findSoundParameterIndexes } from '../../../formats/map/mapScriptSounds';
import { isSameLine } from './scriptHighlights';
import { createConditionSwitch, createTestHeader, type TestViewHost } from './testSwitches';
import { isSimulatedAction } from '../../../game/scriptTest/testActions';
import { openMenu, type MenuEntry } from '../../shared/popupMenu';
import type { MapScriptCall, MapScriptNode, MapScriptParameter } from '../../../formats/map/mapFile';
import type { MapEdit } from '../../../formats/map/mapEdit';
import { createCall, findCall, readScriptVersions, type CallEntry, type CallPart } from '../../../game/mapScripts/callCatalogue';
import type { GroupOfKind, ScriptOfKind } from '../../../game/mapScripts/editScripts';
import { addCall, addOrGroup, canSwitchCall, findCallAt, insertCall, moveCall, removeCall, setCallEnabled, setCallValue, setCallValueCount } from '../../../game/mapScripts/editScriptLines';
import { createParameter, getParameterSpec } from '../../../game/mapScripts/scriptParameters';
import { createCheckMenu } from '../checkMenu';
import { openAddCallPopup } from './addCallPopup';
import { openValuePicker, type ValuePickerHost } from './valuePicker';
import type { ScriptEditing } from './scriptEditing';
import { l10n } from '../../../core/l10n';

export interface ScriptViewHost {
  getIndex(): ScriptIndex;
  getHelp(call: string): ScriptCallHelp | undefined;
  isReadOnly(): boolean;
  open(key: string): void;
  follow(value: SentenceValue): boolean;
  showUses(used: UsedName): void;
  hover(line: ScriptLine | undefined): void;
  postSound(request: PlaySoundRequest): void;
  openText(path: number[]): void;
  showList(): void;
  back(): void;
  forward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  readonly editing: ScriptEditing;
  readonly picker: ValuePickerHost;
  getCatalogue(): CallEntry[];
  getTest(): TestViewHost | undefined;
}

export type ScriptViewSubject = { kind: 'script'; key: string; line?: ScriptLine } | { kind: 'uses'; used: UsedName } | { kind: 'recipe' };

export interface ScriptView {
  readonly element: HTMLElement;
  show(subject: ScriptViewSubject | undefined): void;
  startRename(): void;
  keydown(event: KeyboardEvent): boolean;
}

let copiedCall: { part: CallPart; call: MapScriptCall } | undefined;

const MAX_SHOWN_PROBLEMS = 4;

const FOLLOWED: ReadonlySet<string> = new Set(['team', 'unit', 'area', 'waypoint', 'path', 'flag', 'counter', 'timer', 'script']);

const createButton = (text: string, title: string, onPress: () => void, className = 'script-button'): HTMLButtonElement => {
  const button = element('button', text, className);

  button.type = 'button';
  button.title = title;
  button.setAttribute('aria-label', title);
  button.onclick = onPress;
  return button;
};

export const createScriptView = (host: ScriptViewHost): ScriptView => {
  const root = element('div', undefined, 'script-view');
  let subject: ScriptViewSubject | undefined;
  let line: ScriptLine | undefined;
  let isOtherwiseOpen = false;
  let isSettingsOpen = false;

  const getEntry = () => (subject?.kind === 'script' ? host.getIndex().byKey.get(subject.key) : undefined);
  const getScript = (): { entry: ScriptEntry; node: ScriptOfKind } | undefined => {
    const entry = getEntry();

    return entry && entry.node.kind === 'script' ? { entry, node: entry.node } : undefined;
  };
  const getVersions = () => readScriptVersions(host.getIndex().entries.length ? [host.getIndex().entries.map((entry) => entry.node)] : []);

  const commit = (entry: ScriptEntry, node: MapScriptNode, label: string, next?: ScriptLine, others?: MapEdit[]) => {
    line = next;
    isOtherwiseOpen ||= next?.part === 'else';
    host.editing.set(entry, node, label, others);
  };

  const getChip = (at: ScriptLine, index: number): HTMLElement | null =>
    root.querySelector(`[data-chip="${at.part}-${at.group}-${at.index}-${index}"]`);

  const chooseValue = (at: ScriptLine, index: number) => {
    const found = getScript();
    const value = found && findCallAt(found.node, at)?.record?.values[index];
    const chip = getChip(at, index);

    if (!found || !value || !chip) {
      return;
    }
    openValuePicker(host.picker, chip, value, found.entry.side, (next: MapScriptParameter, edits?: MapEdit[]) => {
      const now = getScript();

      if (now && findCallAt(now.node, at)) {
        commit(now.entry, setCallValue(now.node, at, index, next), l10n.t('Change script value'), at, edits);
      }
    });
  };

  const renderChip = (part: SentenceValue): Node => {
    const found = getScript();
    const stored = found && findCallAt(found.node, part.line)?.record?.values[part.index];

    if (!stored) {
      return renderFixed(part);
    }

    const spec = getParameterSpec(stored.type);
    const isMissing = spec.input.control === 'name' && spec.input.source !== 'used' && !stored.text;
    const chip = element('button', isMissing ? l10n.t('choose: {0}', spec.noun()) : part.value.shown || l10n.t('(empty)'), 'script-chip-value');
    const wrap = element('span');

    chip.type = 'button';
    chip.classList.toggle('missing', isMissing);
    chip.title = l10n.t('Change this {0}', spec.noun());
    chip.dataset.chip = `${part.line.part}-${part.line.group}-${part.line.index}-${part.index}`;
    chip.onclick = (event) => {
      event.stopPropagation();
      chooseValue(part.line, part.index);
    };
    wrap.append(chip);
    if (!isMissing && FOLLOWED.has(part.value.kind) && !part.value.raw.startsWith('<') && part.value.raw) {
      const go = createButton('↗', part.value.kind === 'script' ? l10n.t('Open this script') : l10n.t('Show: {0}', part.value.shown), () => host.follow(part), 'script-link script-go');

      go.onclick = (event) => {
        event.stopPropagation();
        host.follow(part);
      };
      wrap.append(go);
    }
    return wrap;
  };

  const renderFixed = (part: SentenceValue): Node => {
    const { value } = part;

    if (!value.raw.trim() && !['number', 'position', 'comparison', 'boolean', 'attitude', 'math'].includes(value.kind)) {
      return element('span', l10n.t('(empty)'), 'script-empty-value');
    }
    if (!FOLLOWED.has(value.kind) || value.raw.startsWith('<')) {
      return element('span', value.shown, 'script-value');
    }

    const link = element('button', value.shown, 'script-link script-value');

    link.type = 'button';
    link.title = value.kind === 'script' ? l10n.t('Open this script') : ['flag', 'counter', 'timer'].includes(value.kind) ? l10n.t('Who uses this') : l10n.t('Show on the map');
    link.onclick = (event) => {
      event.stopPropagation();
      host.follow(part);
    };
    return link;
  };

  const renderParts = (parts: readonly SentencePart[], render: (part: SentenceValue) => Node = renderFixed): Node[] =>
    parts.map((part) => (typeof part === 'string' ? document.createTextNode(part) : render(part)));

  const renderName = (entry: ScriptEntry): HTMLElement => {
    const heading = element('h3');
    const name = createButton(entry.node.name, l10n.t('Rename (F2)'), () => startRename(), 'script-name-button');

    name.setAttribute('aria-label', l10n.t('{0}, rename', entry.node.name));
    heading.append(name);
    return heading;
  };

  const startRename = () => {
    const entry = getEntry();
    const heading = root.querySelector('h3');

    if (!entry || !heading || host.isReadOnly()) {
      return;
    }

    const field = element('input', undefined, 'script-rename');
    let isDone = false;
    const finish = (isKept: boolean) => {
      if (isDone) {
        return;
      }
      isDone = true;
      if (!isKept || !host.editing.rename(entry, field.value)) {
        render();
      }
    };

    field.value = entry.node.name;
    field.setAttribute('aria-label', l10n.t('Name'));
    field.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        finish(event.key === 'Enter');
      }
    };
    field.onblur = () => finish(true);
    heading.replaceChildren(field);
    field.focus();
    field.select();
  };

  const renderHeader = (title: string, path: string, extra: HTMLElement[]): HTMLElement[] => {
    const bar = element('div', undefined, 'script-nav');
    const list = createButton(l10n.t('‹ All scripts'), l10n.t('Back to the list'), () => host.showList(), 'script-link script-all');
    const back = createButton('‹', l10n.t('Back (Alt+Left)'), () => host.back());
    const forward = createButton('›', l10n.t('Forward (Alt+Right)'), () => host.forward());

    back.disabled = !host.canGoBack();
    forward.disabled = !host.canGoForward();
    bar.append(list, element('span', '', 'script-nav-gap'), back, forward);

    const entry = getEntry();

    if (entry) {
      bar.append(createButton(l10n.t('Open as text'), l10n.t('Edit these scripts as text beside the map'), () => host.openText(entry.path), 'script-link script-text'));
    }
    const heading = entry && !host.isReadOnly() ? renderName(entry) : element('h3', title);
    const where = element('div', path, 'script-where');
    const tools = element('div', undefined, 'script-flags');

    tools.append(...extra);
    return [bar, heading, where, tools];
  };

  const describeWhere = (entry: ScriptEntry): string =>
    [entry.side || (entry.path[0] === 0 ? l10n.t('Neutral') : l10n.t('Player {0}', entry.path[0] + 1)), ...entry.groups].join(' › ');

  const createOnSwitch = (entry: ScriptEntry): HTMLElement => {
    const label = element('label', undefined, 'script-on');
    const box = element('input');

    box.type = 'checkbox';
    box.checked = entry.node.active;
    box.disabled = host.isReadOnly();
    box.onchange = () => commit(entry, { ...entry.node, active: box.checked }, box.checked ? l10n.t('Turn script on') : l10n.t('Turn script off'), line);
    label.append(box, document.createTextNode(l10n.t('On')));
    label.title = host.isReadOnly() ? l10n.t('This map cannot be changed') : l10n.t('Whether the script is on when the map starts');
    return label;
  };

  const createChip = (text: string, title: string): HTMLElement => {
    const chip = element('span', text, 'script-badge');

    chip.title = title;
    return chip;
  };

  const renderProblems = (entry: ScriptEntry): HTMLElement[] => {
    const problems = host.getIndex().problemsByKey.get(entry.key) ?? [];

    if (!problems.length) {
      return [];
    }

    const list = element('ul', undefined, 'script-problem-list');

    for (const problem of problems.slice(0, MAX_SHOWN_PROBLEMS)) {
      const item = element('li', `${problem.severity === 'note' ? 'ℹ' : '⚠'} ${problem.message}`, problem.severity);

      if (problem.line) {
        item.classList.add('script-pick');
        item.onclick = () => {
          line = problem.line;
          isOtherwiseOpen ||= problem.line?.part === 'else';
          render();
        };
      }
      list.append(item);
    }
    if (problems.length > MAX_SHOWN_PROBLEMS) {
      list.append(element('li', l10n.t('And {0} more, listed under Problems', problems.length - MAX_SHOWN_PROBLEMS), 'script-where'));
    }
    return [list];
  };

  const createSelect = (label: string, options: [string, string][], value: string, onChange: (value: string) => void): HTMLSelectElement => {
    const select = element('select');

    select.setAttribute('aria-label', label);
    select.append(...options.map(([id, text]) => new Option(text, id)));
    select.value = value;
    select.onchange = () => onChange(select.value);
    return select;
  };

  const getDifficultyNames = (): [string, string][] => [
    ['easy', l10n.t('Easy')],
    ['normal', l10n.t('Medium')],
    ['hard', l10n.t('Hard')],
  ];

  const renderFlags = (entry: ScriptEntry, node: ScriptOfKind): HTMLElement[] => {
    const runs = createSelect(
      l10n.t('How often it runs'),
      [
        ['once', l10n.t('Runs once')],
        ['repeats', l10n.t('Repeats')],
      ],
      node.oneShot ? 'once' : 'repeats',
      (value) => commit(entry, { ...node, oneShot: value === 'once' }, l10n.t('Change how often a script runs'), line),
    );
    const levels = createCheckMenu(
      node.difficulties.length === 3
        ? l10n.t('All difficulties')
        : getDifficultyNames()
            .filter(([id]) => node.difficulties.includes(id))
            .map(([, name]) => name)
            .join(', ') || l10n.t('No difficulty'),
      l10n.t('The difficulties it runs on'),
      () =>
        getDifficultyNames().map(([id, label]) => ({
          label,
          isChecked: node.difficulties.includes(id),
          onSelect: () => {
            const now = getScript();

            if (now) {
              const difficulties = getDifficultyNames()
                .map(([level]) => level)
                .filter((level) => now.node.difficulties.includes(level) !== (level === id));

              commit(now.entry, { ...now.node, difficulties }, l10n.t('Change difficulties'), line);
            }
          },
        })),
    );

    return [createOnSwitch(entry), runs, levels.element];
  };

  const renderSettings = (entry: ScriptEntry, node: ScriptOfKind): HTMLElement => {
    const details = element('details', undefined, 'script-card');
    const called = element('label', undefined, 'script-on');
    const box = element('input');
    const every = element('label', undefined, 'script-field');
    const seconds = element('input');
    const notes = element('label', undefined, 'script-field');
    const comment = element('textarea');

    details.append(element('summary', l10n.t('More settings')));
    box.type = 'checkbox';
    box.checked = node.subroutine;
    box.onchange = () => commit(entry, { ...node, subroutine: box.checked }, l10n.t('Change when a script runs'), line);
    called.append(box, document.createTextNode(l10n.t('Runs only when another script or a team calls it')));
    seconds.type = 'number';
    seconds.min = '0';
    seconds.step = '1';
    seconds.value = String(node.delaySeconds ?? 0);
    seconds.onchange = () => {
      const value = Math.max(0, Math.round(Number(seconds.value) || 0));

      commit(entry, { ...node, delaySeconds: value }, l10n.t('Change check interval'), line);
    };
    every.append(element('span', l10n.t('Check the conditions every … seconds (0: all the time)')), seconds);
    comment.rows = 3;
    comment.value = node.comment;
    comment.onchange = () => commit(entry, { ...node, comment: comment.value.slice(0, 4000) }, l10n.t('Change comment'), line);
    notes.append(element('span', l10n.t('Comment')), comment);
    details.append(called, every, notes);
    details.open = isSettingsOpen;
    details.ontoggle = () => (isSettingsOpen = details.open);
    return details;
  };

  const addEntry = (part: ScriptLine['part'], group: number | 'new', chosen: CallEntry) => {
    const found = getScript();

    if (!found) {
      return;
    }

    const call = createCall(chosen, getVersions());
    const { node, line: added } = group === 'new' ? addOrGroup(found.node, call) : addCall(found.node, part, group, call);

    commit(found.entry, node, part === 'condition' ? l10n.t('Add condition') : l10n.t('Add action'), added);
    if (call.record!.values.length) {
      chooseValue(added, 0);
    }
  };

  const createAddButton = (part: ScriptLine['part'], group: number | 'new', label: string, title: string): HTMLElement => {
    const button = createButton(label, title, () => openAddCallPopup(button, part === 'condition' ? 'condition' : 'action', host.getCatalogue(), (chosen) => addEntry(part, group, chosen)));

    button.dataset.add = `${part}-${group}`;
    return button;
  };

  const changeLine = (at: ScriptLine, label: string, change: (node: ScriptOfKind) => { node: ScriptOfKind; line?: ScriptLine } | undefined) => {
    const found = getScript();
    const result = found && change(found.node);

    if (found && result) {
      commit(found.entry, result.node, label, result.line);
    }
  };

  const move = (at: ScriptLine, by: 1 | -1) => changeLine(at, l10n.t('Move script line'), (node) => moveCall(node, at, by));
  const duplicate = (at: ScriptLine) => changeLine(at, l10n.t('Duplicate script line'), (node) => insertCall(node, at, findCallAt(node, at)!));
  const remove = (at: ScriptLine) => changeLine(at, l10n.t('Delete script line'), (node) => ({ node: removeCall(node, at, getVersions()) }));
  const copy = (at: ScriptLine) => {
    const found = getScript();
    const call = found && findCallAt(found.node, at);

    if (call) {
      copiedCall = { part: at.part === 'condition' ? 'condition' : 'action', call };
    }
  };
  const canPaste = (at: ScriptLine) => copiedCall?.part === (at.part === 'condition' ? 'condition' : 'action');
  const paste = (at: ScriptLine) => {
    if (canPaste(at)) {
      changeLine(at, l10n.t('Paste script line'), (node) => insertCall(node, at, copiedCall!.call));
    }
  };

  const openLineMenu = (at: ScriptLine, button: HTMLElement) => {
    const found = getScript();
    const call = found && findCallAt(found.node, at);

    if (!call) {
      return;
    }

    const entries: MenuEntry[] = [
      { label: l10n.t('Duplicate'), run: () => duplicate(at) },
      { label: l10n.t('Move up'), key: l10n.t('Alt+Up'), run: () => move(at, -1), enabled: at.index > 0 },
      { label: l10n.t('Move down'), key: l10n.t('Alt+Down'), run: () => move(at, 1) },
      { label: l10n.t('Copy'), run: () => copy(at) },
      { label: l10n.t('Paste after'), run: () => paste(at), enabled: canPaste(at) },
      'separator',
      {
        label: l10n.t('Switched on'),
        checked: call.enabled !== false,
        enabled: canSwitchCall(call),
        title: canSwitchCall(call) ? l10n.t('The game skips a line that is off') : l10n.t('This script’s format cannot switch a line off'),
        run: () => changeLine(at, l10n.t('Switch script line on or off'), (node) => ({ node: setCallEnabled(node, at, call.enabled === false), line: at })),
      },
      { label: l10n.t('Delete'), key: l10n.t('Del'), run: () => remove(at) },
    ];

    openMenu(entries, { below: button }, button);
  };

  const renderRawValues = (lineEntry: ScriptLineEntry): HTMLElement[] => {
    const part = lineEntry.line.part === 'condition' ? 'condition' : 'action';
    const known = findCall(host.getCatalogue(), lineEntry.call.name, part);

    if (known?.types || host.isReadOnly()) {
      return [];
    }

    const box = element('div', undefined, 'script-popover-actions');
    const add = createSelect(
      l10n.t('Add a value'),
      [
        ['', l10n.t('+ Add value…')],
        ['10', l10n.t('Text')],
        ['0', l10n.t('Whole number')],
        ['1', l10n.t('Decimal number')],
        ['16', l10n.t('Position')],
      ],
      '',
      (type) =>
        type &&
        changeLine(lineEntry.line, l10n.t('Add script value'), (node) => ({ node: setCallValueCount(node, lineEntry.line, createParameter(Number(type))), line: lineEntry.line })),
    );
    const fewer = createButton(l10n.t('Remove last value'), l10n.t('Remove last value'), () =>
      changeLine(lineEntry.line, l10n.t('Remove script value'), (node) => ({ node: setCallValueCount(node, lineEntry.line, undefined), line: lineEntry.line })),
    );

    fewer.disabled = !lineEntry.values.length;
    box.append(add, fewer);
    return [element('div', l10n.t('bigFS does not know what values this takes. A wrong set can stop the game.'), 'script-warning'), box];
  };

  const renderDetail = (lineEntry: ScriptLineEntry): HTMLElement => {
    const detail = element('div', undefined, 'script-detail');
    const help = host.getHelp(lineEntry.call.name);

    detail.append(element('code', lineEntry.call.name));
    if (help?.title) {
      detail.append(element('div', help.title, 'script-where'));
    }
    if (help?.help) {
      detail.append(element('div', help.help));
    }
    detail.append(...renderRawValues(lineEntry));
    if (lineEntry.values.length && host.isReadOnly()) {
      const values = element('div', undefined, 'script-where');

      values.textContent = l10n.t('Stored values: {0}', lineEntry.values.map((value) => value.shown || l10n.t('(empty)')).join(' · '));
      detail.append(values);
    }
    return detail;
  };

  const renderLine = (lineEntry: ScriptLineEntry): HTMLElement => {
    const { call, values } = lineEntry;
    const row = element('div', undefined, 'script-line');
    const isSelected = !!line && isSameLine(line, lineEntry.line);
    const text = element('div', undefined, 'script-line-text');

    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-pressed', String(isSelected));
    row.classList.toggle('selected', isSelected);
    const canEdit = !host.isReadOnly();

    text.append(...renderParts(describeCall(call, lineEntry.line, values), canEdit ? renderChip : renderFixed));
    for (const at of findSoundParameterIndexes(call.name, call.parameters)) {
      text.append(createSoundButton(call.parameters[at], (request) => host.postSound(request), 'script-sound'));
    }
    if (call.enabled === false) {
      row.classList.add('disabled');
      text.append(createChip(l10n.t('disabled'), l10n.t('The game skips this line; a disabled condition counts as true')));
    }
    row.dataset.line = `${lineEntry.line.part}-${lineEntry.line.group}-${lineEntry.line.index}`;
    if (canEdit) {
      const more = createButton('⋯', l10n.t('Line menu'), () => openLineMenu(lineEntry.line, more), 'script-link script-more');

      more.onclick = (event) => {
        event.stopPropagation();
        openLineMenu(lineEntry.line, more);
      };
      row.append(more);
    }
    row.append(text);

    const test = host.getTest();
    const entry = test && getEntry();

    if (test && entry && lineEntry.line.part === 'condition') {
      row.append(createConditionSwitch(test, entry, lineEntry));
    } else if (test && call.enabled !== false && !isSimulatedAction(call.name)) {
      row.classList.add('skipped');
      text.append(createChip(l10n.t('skipped'), l10n.t('The test does not simulate this action')));
    }
    if (isSelected) {
      row.append(renderDetail(lineEntry));
    }

    const select = () => {
      line = isSelected ? undefined : lineEntry.line;
      render();
      host.hover(line);
    };

    row.onclick = (event) => {
      if (!(event.target as Element).closest('button, select, input')) {
        select();
      }
    };
    row.onkeydown = (event) => {
      if (event.target === row && canEdit && event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        remove(lineEntry.line);
      } else if (event.target === row && canEdit && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        event.stopPropagation();
        move(lineEntry.line, event.key === 'ArrowUp' ? -1 : 1);
      } else if (event.target === row && (event.ctrlKey || event.metaKey) && ['c', 'v', 'd'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key.toLowerCase() === 'c') {
          copy(lineEntry.line);
        } else if (canEdit) {
          (event.key.toLowerCase() === 'v' ? paste : duplicate)(lineEntry.line);
        }
      } else if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        select();
      }
    };
    row.onpointerenter = () => host.hover(lineEntry.line);
    row.onpointerleave = () => host.hover(line);
    return row;
  };

  const createCard = (title: string, hint: string, className: string): HTMLElement => {
    const card = element('section', undefined, `script-card ${className}`);
    const head = element('h4', title);

    head.append(element('span', hint, 'script-hint'));
    card.append(head);
    return card;
  };

  const renderGroup = (entry: ScriptEntry, node: GroupOfKind): HTMLElement[] => {
    const inside = host.getIndex().entries.filter((other) => other.node.kind === 'script' && other.key.startsWith(`${entry.key}/`)).length;
    const controls = element('div', undefined, 'script-popover-actions');
    const flags: HTMLElement[] = [createOnSwitch(entry)];

    if (!host.isReadOnly()) {
      const label = element('label', undefined, 'script-on');
      const box = element('input');

      box.type = 'checkbox';
      box.checked = node.subroutine;
      box.onchange = () => commit(entry, { ...node, subroutine: box.checked }, l10n.t('Change when a group runs'));
      label.append(box, document.createTextNode(l10n.t('Runs only when called')));
      flags.push(label);
      controls.append(
        createButton(l10n.t('New script in this group'), l10n.t('New script in this group'), () => host.editing.addScript({ parent: entry.path, index: node.children.length })),
        createButton(l10n.t('New group in this group'), l10n.t('New group in this group'), () => host.editing.addGroup({ parent: entry.path, index: node.children.length })),
      );
    } else if (node.subroutine) {
      flags.push(createChip(l10n.t('Runs only when called'), l10n.t('The group runs only when a script calls it')));
    }
    return [
      ...renderHeader(node.name, describeWhere(entry), flags),
      ...(host.getTest() ? [createTestHeader(host.getTest()!, entry)] : []),
      ...renderProblems(entry),
      element('p', l10n.t('A group of {0} scripts. While it is off, none of them runs.', inside)),
      controls,
      ...renderUses(entry),
    ];
  };

  const renderScript = (entry: ScriptEntry): HTMLElement[] => {
    const { node } = entry;

    const canEdit = !host.isReadOnly();

    if (node.kind === 'group') {
      return renderGroup(entry, node);
    }

    const flags = canEdit
      ? renderFlags(entry, node)
      : [
          createOnSwitch(entry),
          createChip(node.oneShot ? l10n.t('Runs once') : l10n.t('Repeats'), node.oneShot ? l10n.t('It switches itself off after it ran') : l10n.t('It runs each time its conditions are met')),
          createChip(
            node.difficulties.length === 3
              ? l10n.t('All difficulties')
              : getDifficultyNames()
                  .filter(([id]) => node.difficulties.includes(id))
                  .map(([, name]) => name)
                  .join(', ') || l10n.t('No difficulty'),
            l10n.t('The difficulties it runs on'),
          ),
          ...(node.subroutine ? [createChip(l10n.t('Runs only when called'), l10n.t('Another script or a team has to call it'))] : []),
          ...(node.delaySeconds ? [createChip(l10n.t('Checked every {0} s', node.delaySeconds), l10n.t('How often its conditions are looked at'))] : []),
        ];
    const sentence = element('p', undefined, 'script-sentence');

    sentence.append(...renderParts(describeScriptNode(node)));

    const isAlways = entry.lines.filter((own) => own.line.part === 'condition').length === 1 && entry.lines[0]?.call.name === 'CONDITION_TRUE';
    const when = createCard(l10n.t('When'), isAlways && node.oneShot ? l10n.t('the map starts') : l10n.t('all of these are true'), 'when');
    const groups = node.conditions.length;

    node.conditions.forEach((_, group) => {
      const box = element('div', undefined, 'script-or');

      if (group) {
        box.append(element('div', l10n.t('or'), 'script-or-label'));
      }
      box.append(...entry.lines.filter((own) => own.line.part === 'condition' && own.line.group === group).map(renderLine));
      if (canEdit && groups > 1) {
        box.append(createAddButton('condition', group, l10n.t('+ Add to this group'), l10n.t('Add a condition that must also be true')));
      }
      box.classList.toggle('boxed', groups > 1);
      when.append(box);
    });
    if (!entry.lines.some((own) => own.line.part === 'condition')) {
      when.append(element('p', l10n.t('No condition: never true'), 'script-where'));
    }
    if (canEdit) {
      const buttons = element('div', undefined, 'script-popover-actions');

      if (groups <= 1) {
        buttons.append(createAddButton('condition', 0, l10n.t('+ Add condition'), l10n.t('Add a condition (Shift+A)')));
      }
      buttons.append(createAddButton('condition', 'new', l10n.t('+ Add or group'), l10n.t('Add another way for this script to run')));
      when.append(buttons);
    }

    const listPart = (part: 'action' | 'else') => entry.lines.filter((own) => own.line.part === part).map(renderLine);
    const then = createCard(l10n.t('Then'), l10n.t('in this order'), 'then');
    const actions = listPart('action');

    then.append(...(actions.length ? actions : [element('p', l10n.t('nothing'), 'script-where')]));
    if (canEdit) {
      then.append(createAddButton('action', 0, l10n.t('+ Add action'), l10n.t('Add an action (A)')));
    }

    const otherwise = element('details', undefined, 'script-card otherwise');
    const summary = element('summary', l10n.t('Otherwise'));
    const others = listPart('else');

    summary.append(element('span', others.length ? l10n.t('{0} actions', others.length) : l10n.t('nothing'), 'script-hint'));
    otherwise.append(summary, ...others);
    if (canEdit) {
      otherwise.append(createAddButton('else', 0, l10n.t('+ Add action'), l10n.t('Add an action for when the conditions are not met')));
    }
    otherwise.open = (canEdit || others.length > 0) && isOtherwiseOpen;
    otherwise.ontoggle = () => (isOtherwiseOpen = otherwise.open);

    const comments = [canEdit ? '' : node.comment, node.conditionComment, node.actionComment].filter(Boolean).map((comment) => element('p', l10n.t('Comment: {0}', String(comment)), 'script-comment'));

    return [
      ...renderHeader(node.name, describeWhere(entry), flags),
      ...(host.getTest() ? [createTestHeader(host.getTest()!, entry)] : []),
      ...renderProblems(entry),
      sentence,
      when,
      then,
      otherwise,
      ...comments,
      ...(canEdit ? [renderSettings(entry, node)] : []),
      ...renderUses(entry),
    ];
  };

  const createUseLinks = (used: UsedName): HTMLElement => {
    const box = element('div', undefined, 'script-uses');
    const index = host.getIndex();
    const uses = index.uses.get(used.key) ?? [];
    const headings: [string, string[]][] = [
      [l10n.t('Sets it'), ['sets', 'creates']],
      [l10n.t('Reads it'), ['reads']],
      [l10n.t('Switches it on'), ['switchesOn']],
      [l10n.t('Switches it off'), ['switchesOff']],
      [l10n.t('Runs it'), ['runs']],
    ];

    for (const [heading, accesses] of headings) {
      const paths = [...new Set(uses.filter((use) => accesses.includes(use.access) && use.path.length).map((use) => toPathKey(use.path)))];
      const teams = uses.filter((use) => accesses.includes(use.access) && !use.path.length).length;

      if (!paths.length && !teams) {
        continue;
      }
      box.append(element('div', heading, 'script-use-heading'));
      for (const path of paths) {
        const entry = index.byKey.get(path);

        if (entry) {
          box.append(createButton(entry.node.name, describeWhere(entry), () => host.open(path), 'script-link script-use'));
        }
      }
      if (teams) {
        box.append(element('div', l10n.t('{0} team hooks', teams), 'script-where'));
      }
    }
    if (!box.childElementCount) {
      box.append(element('div', l10n.t('Nothing on this map uses it'), 'script-where'));
    }
    return box;
  };

  const getFamilyName = (family: string): string =>
    ({ flag: l10n.t('Flag'), counter: l10n.t('Counter'), timer: l10n.t('Timer'), script: l10n.t('Script'), team: l10n.t('Team'), unit: l10n.t('Unit'), area: l10n.t('Area'), waypoint: l10n.t('Waypoint'), path: l10n.t('Path') })[family] ??
    toCallName(family);

  const renderUses = (entry: ScriptEntry): HTMLElement[] => {
    const names = listUsedNames(entry).filter((used, at) => at > 0 || host.getIndex().uses.has(used.key));

    if (!names.length) {
      return [];
    }

    const section = element('details', undefined, 'script-card');

    section.append(element('summary', l10n.t('Who uses this')));
    for (const used of names) {
      const own = element('details', undefined, 'script-used');

      own.append(element('summary', `${getFamilyName(used.family)} ${used.name}`));
      own.ontoggle = () => {
        if (own.open && own.childElementCount === 1) {
          own.append(createUseLinks(used));
        }
      };
      section.append(own);
    }
    return [section];
  };

  const render = () => {
    const index = host.getIndex();

    if (subject?.kind === 'uses') {
      root.replaceChildren(...renderHeader(subject.used.name, getFamilyName(subject.used.family), []), createUseLinks(subject.used));
      return;
    }

    const entry = subject?.kind === 'script' ? index.byKey.get(subject.key) : undefined;

    if (!entry) {
      root.replaceChildren(
        element('p', index.entries.length ? l10n.t('Pick a script in the list, or click a unit or area on the map to see which scripts use it.') : l10n.t('This map has no scripts.'), 'script-where'),
      );
      return;
    }
    root.replaceChildren(...renderScript(entry));
  };

  return {
    element: root,
    startRename,
    keydown(event) {
      if (host.isReadOnly() || !getEntry() || !root.contains(document.activeElement) || /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as Element).tagName)) {
        return false;
      }
      if (event.key === 'F2') {
        startRename();
        return true;
      }
      if (event.key.toLowerCase() === 'a' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const add = root.querySelector<HTMLElement>(event.shiftKey ? '[data-add^="condition"]' : '[data-add="action-0"]');

        add?.click();
        return !!add;
      }
      return false;
    },
    show(next) {
      const isSame = next?.kind === 'script' && subject?.kind === 'script' && next.key === subject.key;

      line = next?.kind === 'script' && next.line ? next.line : isSame ? line : undefined;
      isOtherwiseOpen = next?.kind === 'script' && next.line ? next.line.part === 'else' || isOtherwiseOpen : isSame ? isOtherwiseOpen : false;

      const top = root.parentElement?.scrollTop ?? 0;

      const hadFocus = isSame && root.contains(document.activeElement);

      subject = next;
      render();
      if (root.parentElement) {
        root.parentElement.scrollTop = isSame ? top : 0;
      }

      const picked = root.querySelector<HTMLElement>('.script-line.selected');

      picked?.scrollIntoView({ block: 'nearest' });
      if (hadFocus) {
        picked?.focus({ preventScroll: true });
      }
    },
  };
};
