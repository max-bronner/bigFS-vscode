import { element } from '../../shared/element';
import {
  buildRecipe,
  listRecipeQuestions,
  listRecipes,
  type RecipeAnswers,
  type RecipeContext,
  type RecipeId,
  type RecipeQuestion,
  type RecipeResult,
} from '../../../game/mapScripts/scriptRecipes';
import { listChoices, type ChoiceSources } from '../../../game/mapScripts/listScriptChoices';
import { filterChoices } from '../../shared/createSearchPicker';
import type { MapPicker, PickResult } from './pickOnMap';
import { l10n } from '../../../core/l10n';

export interface RecipeViewHost {
  getContext(): RecipeContext;
  getSources(type: number, side: string): ChoiceSources;
  picker: MapPicker;
  finish(result: RecipeResult): void;
  close(): void;
  notify(message: string): void;
}

export interface RecipeView {
  readonly element: HTMLElement;
  start(recipe?: RecipeId, answers?: RecipeAnswers): void;
  update(): void;
}

const MAX_LISTED = 60;

const TEMPLATE_TYPE = 15;

const createButton = (text: string, onPress: () => void, className = 'script-button'): HTMLButtonElement => {
  const button = element('button', text, className);

  button.type = 'button';
  button.onclick = onPress;
  return button;
};

export const createRecipeView = (host: RecipeViewHost): RecipeView => {
  const root = element('div', undefined, 'script-view script-recipe');
  let recipe: RecipeId | undefined;
  let answers: RecipeAnswers = {};
  let changing: string | undefined;

  const set = <Key extends keyof RecipeAnswers>(id: Key, value: RecipeAnswers[Key]) => {
    answers = { ...answers, [id]: value };
    changing = undefined;
    render();
    root.querySelector<HTMLElement>('.script-question.open input, .script-question.open button, .script-finish')?.focus();
  };

  const names = (type: number, source: 'team' | 'unit' | 'waypoint' | 'area' | 'player' | 'label' | 'sound' | 'template') => listChoices(source, host.getSources(type, ''));

  const createNameList = (listNames: () => { value: string; label: string; detail?: string }[], label: string, pick: (value: string) => void, free = false): HTMLElement => {
    let choices = listNames();
    const box = element('div');
    const search = element('input');
    const list = element('div', undefined, 'script-choices');
    const render = () => {
      const byKey = new Map(choices.map((choice) => [`${choice.label}\n${choice.detail ?? ''}\n${choice.value}`, choice]));
      const shown = filterChoices([...byKey.keys()], search.value, MAX_LISTED).map((key) => byKey.get(key)!);

      list.replaceChildren(
        ...shown.map((choice) => {
          const button = createButton(choice.label, () => pick(choice.value), 'script-choice');

          if (choice.detail) {
            button.append(element('span', choice.detail, 'script-where'));
          }
          return button;
        }),
      );
      if (!choices.length && free) {
        list.append(element('div', l10n.t('Reading the game’s names… or type one'), 'script-where'));
      }
    };

    search.type = 'search';
    search.placeholder = free ? l10n.t('Search or type a name') : l10n.t('Search');
    search.setAttribute('aria-label', label);
    search.oninput = render;
    search.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();

        const first = list.querySelector<HTMLButtonElement>('button');

        if (free && search.value.trim() && !choices.some((choice) => choice.value === search.value.trim()) && !first) {
          pick(search.value.trim());
        } else {
          first?.click();
        }
      }
    };
    box.append(search, list);
    render();

    const refresh = () => {
      if (!box.isConnected) {
        window.removeEventListener('bigfs-script-choices', refresh);
        return;
      }
      choices = listNames();
      render();
    };

    window.addEventListener('bigfs-script-choices', refresh);
    return box;
  };

  const startPick = (kind: 'unit' | 'waypoint' | 'area' | 'team', done: (result: PickResult) => void) => host.picker.start(kind, done);
  const createPickButton = (kind: 'unit' | 'waypoint' | 'area' | 'team', done: (result: PickResult) => void) => createButton(l10n.t('◎ Pick on map'), () => startPick(kind, done));

  const toUnit = (result: PickResult) =>
    result.kind === 'name' ? { name: result.name } : result.kind === 'unnamed' ? { name: '', object: result.object } : undefined;

  const listPlayers = (id: string) => {
    const all = names(11, 'player');

    if (id === 'owner') {
      return all.filter((choice) => !choice.value.startsWith('<'));
    }
    return all
      .filter((choice) => !choice.value.startsWith('<This'))
      .sort((first, second) => Number(second.value === '<Local Player>') - Number(first.value === '<Local Player>'));
  };

  const createInput = (question: RecipeQuestion): HTMLElement[] => {
    const { id } = question;

    switch (question.kind) {
      case 'choice':
        return question.options.map(([value, label]) =>
          createButton(label, () => set(id, (id === 'repeats' || id === 'victory' || id === 'leaves' ? value === 'true' : value) as never), 'script-choice'),
        );
      case 'number':
      case 'text': {
        const form = element('form', undefined, 'script-form');
        const field = element('input');
        const ok = element('button', l10n.t('OK'), 'script-button');

        field.type = question.kind === 'number' ? 'number' : 'text';
        field.min = '0';
        field.value = String(answers[id] ?? question.initial);
        field.setAttribute('aria-label', question.ask);
        ok.type = 'submit';
        form.append(field, ok);
        form.onsubmit = (event) => {
          event.preventDefault();
          set(id, (question.kind === 'number' ? Math.max(0, Math.round(Number(field.value) || 0)) : field.value) as never);
        };
        return [form];
      }
      case 'player':
        return [
          createNameList(
            () => listPlayers(id),
            question.ask,
            (value) => set(id, value as never),
          ),
        ];
      case 'team':
        return [
          createPickButton('team', (result) => result.kind === 'name' && set(id, { name: result.name } as never)),
          createNameList(
            () => host.getSources(3, '').map.teams.map((team) => {
              const read = (key: string) => String(team.find((entry) => entry.key === key)?.value.value ?? '');

              return { value: read('teamName'), label: read('teamName'), detail: read('teamOwner') };
            }),
            question.ask,
            (value) => set(id, { name: value } as never),
          ),
        ];
      case 'newTeam': {
        const picked = answers.team && 'units' in answers.team ? [...answers.team.units] : [];
        const list = element('ul', undefined, 'script-units');
        const draw = () => {
          list.replaceChildren(
            ...picked.map((unit, at) => {
              const item = element('li');
              const count = element('input');

              count.type = 'number';
              count.min = '1';
              count.max = '999';
              count.value = String(unit.count);
              count.setAttribute('aria-label', l10n.t('How many {0}', unit.template));
              count.onchange = () => (unit.count = Math.max(1, Math.min(999, Math.round(Number(count.value) || 1))));
              item.append(
                count,
                element('span', unit.template),
                createButton(l10n.t('Remove'), () => {
                  picked.splice(at, 1);
                  draw();
                }),
              );
              return item;
            }),
          );
          use.disabled = !picked.length;
        };
        const use = createButton(l10n.t('Use these units'), () => set('team', { units: picked }));
        const add = createNameList(
          () => names(TEMPLATE_TYPE, 'template'),
          question.ask,
          (value) => {
            const known = picked.find((unit) => unit.template === value);

            if (known) {
              known.count++;
            } else if (picked.length < 7) {
              picked.push({ template: value, count: 1 });
            } else {
              host.notify(l10n.t('A team holds up to 7 kinds of unit'));
            }
            draw();
          },
          true,
        );

        draw();
        return [list, add, use];
      }
      case 'unit':
        return [
          createPickButton('unit', (result) => {
            const unit = toUnit(result);

            if (unit) {
              set(id, unit as never);
            }
          }),
          createNameList(() => names(14, 'unit'), question.ask, (value) => set(id, { name: value } as never)),
        ];
      case 'units': {
        const picked = [...(answers.units ?? [])];
        const list = element('ul', undefined, 'script-units');
        const add = (unit: { name: string; object?: number } | undefined) => {
          if (unit && !picked.some((other) => (unit.object === undefined ? other.name === unit.name : other.object === unit.object))) {
            picked.push(unit);
            draw();
          }
        };
        const use = createButton(l10n.t('Count these'), () => set('units', picked));
        const pick = createButton(l10n.t('◎ Pick on map'), () => {
          startPick('unit', (result) => {
            add(toUnit(result));
          });
        });
        const draw = () => {
          list.replaceChildren(...picked.map((unit) => element('li', unit.name || l10n.t('a unit picked on the map'))));
          use.disabled = !picked.length;
        };

        draw();
        return [list, pick, createNameList(() => names(14, 'unit'), question.ask, (value) => add({ name: value })), use];
      }
      case 'area':
        return [
          createPickButton('area', (result) => {
            if (result.kind === 'name') {
              set(id, { name: result.name } as never);
            } else if (result.kind === 'area') {
              set(id, { points: result.points } as never);
            }
          }),
          createNameList(() => names(9, 'area'), question.ask, (value) => set(id, { name: value } as never)),
        ];
      case 'point':
        return [
          createPickButton('waypoint', (result) => {
            if (result.kind === 'name') {
              set(id, { name: result.name } as never);
            } else if (result.kind === 'point') {
              set(id, { x: result.x, y: result.y } as never);
            }
          }),
          createNameList(() => names(7, 'waypoint').filter((choice) => !choice.detail), question.ask, (value) => set(id, { name: value } as never)),
        ];
      case 'label':
        return [createNameList(() => names(25, 'label'), question.ask, (value) => set(id, value as never), true)];
      case 'sound':
        return [createButton(l10n.t('No sound'), () => set('sound', '')), createNameList(() => names(12, 'sound'), question.ask, (value) => set('sound', value), true)];
    }
  };

  const describeAnswer = (question: RecipeQuestion): string => {
    const value = answers[question.id];

    if (question.kind === 'player') {
      return names(11, 'player').find((choice) => choice.value === value)?.label ?? String(value);
    }
    if (question.kind === 'choice') {
      return question.options.find(([id]) => id === String(value))?.[1] ?? '';
    }
    if (typeof value !== 'object') {
      return value === '' ? l10n.t('none') : String(value);
    }
    if (Array.isArray(value)) {
      return value.map((unit) => unit.name || l10n.t('a unit picked on the map')).join(', ');
    }
    if ('units' in value) {
      return value.units.map((unit) => `${unit.count} × ${unit.template}`).join(', ');
    }
    if ('points' in value) {
      return l10n.t('a new area');
    }
    if ('x' in value) {
      return l10n.t('a new waypoint at {0}, {1}', Math.round(value.x), Math.round(value.y));
    }
    return value.name || l10n.t('a unit picked on the map');
  };

  const render = () => {
    if (!recipe) {
      root.replaceChildren(
        element('h3', l10n.t('New script from a recipe')),
        ...listRecipes().map((entry) => {
          const button = createButton(
            entry.label,
            () => {
              recipe = entry.id;
              answers = {};
              render();
              root.querySelector<HTMLElement>('.script-question.open input, .script-question.open button, .script-finish')?.focus();
            },
            'script-choice script-recipe-choice',
          );

          button.dataset.recipe = entry.id;
          button.append(element('span', entry.detail, 'script-where'));
          return button;
        }),
        createButton(l10n.t('Cancel'), () => host.close()),
      );
      return;
    }

    const questions = listRecipeQuestions(recipe, answers);
    const current = changing ?? questions.find((question) => answers[question.id] === undefined)?.id;
    const steps: HTMLElement[] = [];

    for (const question of questions) {
      const isOpen = question.id === current;

      if (!isOpen && answers[question.id] === undefined) {
        break;
      }

      const step = element('div', undefined, `script-question${isOpen ? ' open' : ''}`);

      step.append(element('div', question.ask, 'script-question-text'));
      if (isOpen) {
        step.append(...createInput(question));
      } else {
        const answered = element('div', undefined, 'script-answer');

        answered.append(
          element('span', describeAnswer(question)),
          createButton(
            l10n.t('Change'),
            () => {
              changing = question.id;
              render();
            },
            'script-link',
          ),
        );
        step.append(answered);
      }
      steps.push(step);
    }

    const summary = questions.filter((question) => answers[question.id] !== undefined).map(describeAnswer);
    const finish = createButton(l10n.t('Create'), () => {
      try {
        const built = buildRecipe(recipe!, answers, host.getContext());

        if ('missing' in built) {
          host.notify(built.missing);
        } else {
          host.finish(built);
        }
      } catch (error) {
        host.notify(error instanceof Error ? error.message : String(error));
      }
    }, 'script-button script-finish');
    const actions = element('div', undefined, 'script-popover-actions');
    const title = listRecipes().find((entry) => entry.id === recipe)!.label;

    finish.disabled = questions.some((question) => answers[question.id] === undefined && question.id !== 'sound');
    actions.append(finish, createButton(l10n.t('Cancel'), () => host.close()));
    root.replaceChildren(element('h3', title), ...steps, element('p', summary.length ? l10n.t('So far: {0}', summary.join(' · ')) : '', 'script-sentence'), actions);
  };

  return {
    element: root,
    start(next, preset = {}) {
      recipe = next;
      answers = { ...preset };
      changing = undefined;
      render();
    },
    update() {
      if (!root.contains(document.activeElement)) {
        render();
      }
    },
  };
};
