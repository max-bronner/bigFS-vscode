import { element } from '../../shared/element';
import type { ScriptEntry, ScriptLineEntry } from '../../../game/mapScripts/indexScripts';
import { toUseKey } from '../../../game/mapScripts/scriptUses';
import type { UsedName } from '../../../game/mapScripts/indexScripts';
import type { SentenceValue } from '../../../game/mapScripts/describeScript';
import { toSignature, type TestSwitch } from '../../../game/scriptTest/testOverrides';
import type { TestExplanation } from '../../../game/scriptTest/testRun';
import { formatTime, type TestSession } from './testSession';
import { l10n } from '../../../core/l10n';

export interface TestViewHost {
  readonly session: TestSession;
  follow(value: SentenceValue): void;
  showUses(used: UsedName): void;
}

const updaters = new WeakMap<Element, () => void>();

const register = (node: HTMLElement, update: () => void): HTMLElement => {
  node.dataset.testPart = '';
  updaters.set(node, update);
  return node;
};

export const refreshTestParts = (root: HTMLElement): void => {
  root.querySelectorAll('[data-test-part]').forEach((node) => updaters.get(node)?.());
};

const createButton = (label: string, className: string, run: () => void, title?: string): HTMLButtonElement => {
  const button = element('button', label, className);

  button.type = 'button';
  if (title) {
    button.title = title;
  }
  button.onclick = (event) => {
    event.stopPropagation();
    run();
  };
  return button;
};

const createChoices = <Value extends string>(label: string, choices: [Value, string][], pick: (value: Value) => void) => {
  const group = element('span', undefined, 'test-switch');
  const buttons = choices.map(([value, text]) => {
    const button = createButton(text, 'test-switch-button', () => pick(value));

    button.setAttribute('role', 'radio');
    button.dataset.value = value;
    return button;
  });

  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  group.append(...buttons);
  group.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const at = buttons.indexOf(event.target as HTMLButtonElement);

    if (step && at >= 0) {
      event.preventDefault();
      event.stopPropagation();

      const next = buttons[(at + step + buttons.length) % buttons.length];

      next.focus();
      pick(next.dataset.value as Value);
    }
  });
  return {
    element: group,
    show(taken: Value, texts: [Value, string][] = choices) {
      buttons.forEach((button, at) => {
        const isTaken = button.dataset.value === taken;

        button.setAttribute('aria-checked', String(isTaken));
        button.tabIndex = isTaken ? 0 : -1;
        button.textContent = texts[at][1];
      });
    },
  };
};

export const createConditionSwitch = (host: TestViewHost, entry: ScriptEntry, line: ScriptLineEntry): HTMLElement => {
  const { session } = host;
  const box = element('div', undefined, 'test-condition');
  const row = element('div', undefined, 'test-condition-row');
  const state = element('span', undefined, 'test-chip');
  const note = element('span', undefined, 'script-where');
  const scope = element('div', undefined, 'test-condition-row');
  const first = session.getSwitch(entry, line);
  const choices: [TestSwitch, string][] = first.isSimulated
    ? [
        ['auto', l10n.t('Auto')],
        ['true', l10n.t('True')],
        ['false', l10n.t('False')],
      ]
    : [
        ['true', l10n.t('True')],
        ['false', l10n.t('False')],
      ];
  const value = createChoices(l10n.t('Test value of: {0}', line.text), choices, (next) => session.setSwitch(entry, line, next, session.getSwitch(entry, line).isShared));
  const scopes: [string, string][] = [
    ['this', l10n.t('This script')],
    ['all', ''],
  ];
  const applies = createChoices(l10n.t('Applies to'), scopes, (next) => session.setSwitch(entry, line, session.getSwitch(entry, line).value, next === 'all'));

  row.append(value.element, state, note);
  scope.append(element('span', l10n.t('Applies to'), 'script-where'), applies.element);
  box.append(row, scope);

  const update = () => {
    const current = session.getSwitch(entry, line);
    const condition = session.listConditions(entry).find(({ group, index }) => group === line.line.group && index === line.line.index);
    const sharers = session.listSharers(toSignature(line.call)).length;
    const real = condition?.real === undefined ? undefined : condition.real ? l10n.t('true') : l10n.t('false');

    value.show(current.value);
    state.hidden = false;
    state.classList.toggle('forced', current.isForced);
    state.classList.remove('holds');
    note.textContent = current.isSimulated ? '' : l10n.t('your answer; false until you change it');
    if (line.call.enabled === false) {
      state.textContent = l10n.t('disabled, counts as true');
    } else if (!current.isSimulated) {
      state.textContent = current.isForced ? l10n.t('forced true · not simulated') : l10n.t('not simulated');
    } else if (current.isForced) {
      state.textContent = real === undefined ? l10n.t('forced') : current.value === 'true' ? l10n.t('forced true · really {0}', real) : l10n.t('forced false · really {0}', real);
    } else if (real !== undefined) {
      state.textContent = l10n.t('now: {0}', real);
      state.classList.toggle('holds', !!condition!.real);
      note.textContent = condition!.detail ?? '';
    } else {
      state.hidden = true;
    }
    scope.hidden = sharers < 2 || (!current.isForced && !current.isShared);
    applies.show(current.isShared ? 'all' : 'this', [scopes[0], ['all', l10n.t('All {0} with this condition', sharers)]]);
    box.closest('.script-line, .test-why-item')?.classList.toggle('forced', current.isForced);
  };

  update();
  queueMicrotask(update);
  return register(box, update);
};

const describeOff = (explanation: TestExplanation): string => {
  const { off } = explanation;

  return off?.kind === 'ran'
    ? l10n.t('Switched itself off after running (runs once)')
    : off?.kind === 'action'
      ? l10n.t('Switched off by the script "{0}"', off.by)
      : l10n.t('Off at the start');
};

const createFixes = (host: TestViewHost, entry: ScriptEntry, line: ScriptLineEntry): HTMLElement[] => {
  const fixes: HTMLElement[] = [];
  const thing = line.values.find((value) => value.kind === 'team' || value.kind === 'unit' || value.kind === 'area');
  const variable = line.values.find((value) => value.kind === 'flag' || value.kind === 'counter' || value.kind === 'timer');

  if (thing) {
    fixes.push(createButton(l10n.t('Show {0} on the map', thing.shown), 'script-button', () => host.follow({ value: thing } as SentenceValue)));
  }
  if (/^(TEAM|NAMED)_(TOTALLY_)?(DESTROYED|DEAD)$/.test(line.call.name)) {
    fixes.push(
      createButton(l10n.t('Kill them'), 'script-button', () => {
        const run = host.session.getRun();
        const name = line.call.parameters[0]?.split('/').pop();
        const units = run?.world.units.filter((unit) => unit.isAlive && (line.call.name.startsWith('TEAM') ? unit.team.endsWith(`/${name}`) : unit.name === name)) ?? [];

        host.session.killUnits(units.map((unit) => unit.id));
      }),
    );
  }
  if (variable) {
    const slash = variable.raw.indexOf('/');
    const name = variable.raw.slice(slash + 1);
    const owner = slash < 0 ? entry.side : variable.raw.slice(0, slash);

    fixes.push(createButton(l10n.t('Find who sets it'), 'script-button', () => host.showUses({ family: variable.kind, name, key: toUseKey(variable.kind as 'flag', name, owner) })));
  }
  return fixes;
};

const renderExplanation = (host: TestViewHost, entry: ScriptEntry, explanation: TestExplanation, frame: number): HTMLElement[] => {
  const title = explanation.runs ? l10n.t('Why does it not run again? Checked at {0}', formatTime(frame)) : l10n.t('Why has it not run? Checked at {0}', formatTime(frame));
  const items: HTMLElement[] = [element('div', title, 'test-why-title')];
  const add = (passes: boolean, text: string, extra: HTMLElement[] = []) => {
    const item = element('div', undefined, `test-why-item ${passes ? 'passes' : 'fails'}`);

    item.append(element('div', `${passes ? '✓' : '✗'} ${text}`), ...extra);
    items.push(item);
  };

  if (explanation.off?.kind !== 'ran') {
    add(explanation.isOn, explanation.isOn ? l10n.t('Switched on') : describeOff(explanation));
  }
  for (const group of explanation.groups) {
    add(
      group.isOn && !group.isSubroutine,
      !group.isOn ? l10n.t('The group "{0}" is off', group.name) : group.isSubroutine ? l10n.t('The group "{0}" runs only when called', group.name) : l10n.t('The group "{0}" is on', group.name),
    );
  }
  add(explanation.isForDifficulty, explanation.isForDifficulty ? l10n.t('It runs on this difficulty') : l10n.t('It does not run on this difficulty'));
  if (explanation.isSubroutine) {
    add(explanation.runs > 0, l10n.t('It runs only when another script or a team calls it'), [
      createButton(l10n.t('Find who calls it'), 'script-button', () => host.showUses({ family: 'script', name: entry.node.name, key: toUseKey('script', entry.node.name, entry.side) })),
    ]);
  }
  add(explanation.off?.kind !== 'ran', explanation.off?.kind === 'ran' ? describeOff(explanation) : explanation.runs ? l10n.t('Has run {0} times', explanation.runs) : l10n.t('Has not run yet'));
  for (const line of entry.lines.filter((own) => own.line.part === 'condition')) {
    const condition = explanation.conditions.find(({ group, index }) => group === line.line.group && index === line.line.index);

    if (!condition) {
      continue;
    }

    const prefix = line.line.group && line.line.index === 0 ? `${l10n.t('or')} ` : '';

    add(condition.holds, prefix + line.text, [
      ...(condition.detail ? [element('div', l10n.t('Now: {0}', condition.detail), 'script-where')] : []),
      ...(condition.holds ? [] : createFixes(host, entry, line)),
      createConditionSwitch(host, entry, line),
    ]);
  }
  items.push(element('p', explanation.holds ? l10n.t('Its conditions hold now.') : l10n.t('The first ✗ from the top is usually the reason.'), 'script-where'));
  if (explanation.off?.kind === 'ran') {
    items.push(element('p', l10n.t('A switch does not start a script again that runs once. Restart the test, or use Run this now.'), 'script-where'));
  }
  return items;
};

const asked = new Set<string>();

export const createTestHeader = (host: TestViewHost, entry: ScriptEntry): HTMLElement => {
  const { session } = host;
  const box = element('div', undefined, 'test-header');
  const row = element('div', undefined, 'test-condition-row');
  const state = element('span', undefined, 'test-chip');
  const why = element('div', undefined, 'test-why');
  const toggle = createButton(l10n.t('Why not?'), 'script-button', () => {
    if (!asked.delete(entry.key)) {
      asked.add(entry.key);
    }
    update();
  });
  const runNow = createButton(l10n.t('▶ Run this now'), 'script-button', () => session.runNow(entry), l10n.t('Runs its actions once, whatever its conditions say'));
  let shown = '';

  row.append(state, runNow, toggle);
  box.append(row, why);

  const update = () => {
    const run = session.getRun();
    const status = run?.getStatus(entry.key);
    const explanation = asked.has(entry.key) ? run?.explain(entry.key) : undefined;

    state.textContent = !status
      ? ''
      : status.lastRun !== undefined
        ? l10n.t('✓ ran at {0}', formatTime(status.lastRun))
        : status.isOn
          ? l10n.t('○ has not run')
          : l10n.t('off');
    state.hidden = !status;
    state.classList.toggle('holds', status?.lastRun !== undefined);
    toggle.setAttribute('aria-expanded', String(!!explanation));
    why.hidden = !explanation;

    const next = explanation
      ? JSON.stringify([explanation, session.getState() === 'running' ? 0 : run!.getFrame(), entry.lines.map((line) => line.line.part === 'condition' && session.getSwitch(entry, line))])
      : '';

    if (next !== shown && !why.contains(document.activeElement)) {
      shown = next;
      why.replaceChildren(...(explanation ? renderExplanation(host, entry, explanation, run!.getFrame()) : []));
      refreshTestParts(why);
    }
  };

  update();
  return register(box, update);
};
