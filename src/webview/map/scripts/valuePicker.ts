import { element } from '../../shared/element';
import { createSoundButton } from '../../shared/createSoundButton';
import type { PlaySoundRequest } from '../../../core/soundClip';
import type { MapScriptParameter } from '../../../formats/map/mapFile';
import type { MapEdit } from '../../../formats/map/mapEdit';
import type { PickKind } from './pickOnMap';
import { getParameterSpec, type ScriptChoiceSource } from '../../../game/mapScripts/scriptParameters';
import { filterChoices } from '../../shared/createSearchPicker';
import { findNearName, isIniSource, listChoices, type Choice, type ChoiceSources } from '../../../game/mapScripts/listScriptChoices';
import { closePopover, openPopover } from './popover';
import { l10n } from '../../../core/l10n';

export interface ValuePickerHost {
  getSources(type: number, side: string): ChoiceSources;
  postSound(request: PlaySoundRequest): void;
  pickOnMap(kind: PickKind, side: string, done: (result: PickedValue) => void): void;
  createNew(kind: 'team' | 'label', anchor: HTMLElement, side: string, done: (name: string, edits: MapEdit[]) => void): void;
}

export interface PickedValue {
  name?: string;
  position?: [number, number];
  edits: MapEdit[];
}

const MAX_LISTED = 200;

const PICKABLE: Partial<Record<ScriptChoiceSource, 'unit' | 'waypoint' | 'area' | 'team'>> = { unit: 'unit', waypoint: 'waypoint', area: 'area', team: 'team' };

export const openValuePicker = (
  host: ValuePickerHost,
  anchor: HTMLElement,
  value: MapScriptParameter,
  side: string,
  commit: (next: MapScriptParameter, edits?: MapEdit[]) => void,
): void => {
  const spec = getParameterSpec(value.type);
  const title = l10n.t('Choose: {0}', spec.noun());

  openPopover(anchor, title, (box, close) => {
    const done = (next: Partial<MapScriptParameter>) => {
      close();
      commit({ ...value, ...next });
    };
    const heading = element('div', title, 'script-popover-title');

    box.append(heading);

    const { input } = spec;

    if (input.control === 'enum' || input.control === 'pair') {
      const list = element('div', undefined, 'script-choices');
      const options: { int: number; text: string; label: string }[] =
        input.control === 'enum' ? input.options() : input.pairs().map((pair) => ({ ...pair, label: pair.text }));

      list.setAttribute('role', 'radiogroup');
      for (const option of options) {
        const button = element('button', option.label, 'script-choice');
        const isChosen = option.text ? option.text === value.text : option.int === value.int;

        button.type = 'button';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', String(isChosen));
        button.onclick = () => done({ int: option.int, text: option.text });
        list.append(button);
      }
      box.append(list);
      return;
    }
    if (input.control === 'integer' || input.control === 'real' || input.control === 'angle' || input.control === 'position') {
      const form = element('form', undefined, 'script-form');
      const isPosition = input.control === 'position';
      const fields = (isPosition ? [l10n.t('X'), l10n.t('Y'), l10n.t('Height')] : [spec.noun()]).map((label, at) => {
        const field = element('input');

        field.type = 'number';
        field.step = input.control === 'integer' ? '1' : 'any';
        field.setAttribute('aria-label', label);
        field.value = String(
          isPosition ? (value.position?.[at] ?? 0) : input.control === 'integer' ? value.int : input.control === 'angle' ? Math.round((value.real * 180) / Math.PI * 100) / 100 : Math.round(value.real * 1000) / 1000,
        );
        form.append(field);
        return field;
      });
      const ok = element('button', l10n.t('OK'), 'script-button');

      ok.type = 'submit';
      form.append(ok);
      form.onsubmit = (event) => {
        event.preventDefault();

        const numbers = fields.map((field) => Number(field.value));

        if (numbers.some((number) => !Number.isFinite(number))) {
          return;
        }
        if (isPosition) {
          done({ position: numbers as [number, number, number] });
        } else if (input.control === 'integer') {
          done({ int: Math.round(numbers[0]) });
        } else {
          done({ real: input.control === 'angle' ? (numbers[0] * Math.PI) / 180 : numbers[0] });
        }
      };
      box.append(form);
      if (isPosition) {
        const pick = element('button', l10n.t('◎ Pick on map'), 'script-button');

        pick.type = 'button';
        pick.onclick = () => {
          close();
          host.pickOnMap('position', side, ({ position }) => position && commit({ ...value, position: [position[0], position[1], 0] }));
        };
        box.append(pick);
      }
      return;
    }

    const source = input.source;
    const search = element('input');
    const list = element('div', undefined, 'script-choices');
    const warning = element('div', undefined, 'script-warning');
    const actions = element('div', undefined, 'script-popover-actions');
    let choices: Choice[] = listChoices(source, host.getSources(value.type, side));
    let shown: Choice[] = [];

    search.type = 'search';
    search.placeholder = l10n.t('Search or type a name');
    search.setAttribute('aria-label', title);
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', title);

    const pick = (name: string) => done({ text: name });
    const render = () => {
      const query = search.value;
      const byLabel = new Map(choices.map((choice) => [`${choice.label}\n${choice.detail ?? ''}\n${choice.value}`, choice]));

      shown = filterChoices([...byLabel.keys()], query, MAX_LISTED).map((key) => byLabel.get(key)!);
      list.replaceChildren(
        ...shown.map((choice) => {
          const row = element('div', undefined, 'script-choice-row');
          const button = element('button', choice.label, 'script-choice');

          button.type = 'button';
          button.setAttribute('role', 'option');
          button.setAttribute('aria-selected', String(choice.value === value.text));
          button.onclick = () => pick(choice.value);
          if (choice.detail) {
            button.append(element('span', choice.detail, 'script-where'));
          }
          row.append(button);
          if (source === 'sound' || source === 'speech' || source === 'music') {
            row.append(createSoundButton(choice.value, (request) => host.postSound(request), 'script-sound'));
          }
          return row;
        }),
      );
      if (!shown.length) {
        const empty =
          !choices.length && isIniSource(source)
            ? host.getSources(value.type, side).ini
              ? l10n.t('No names were read from the game’s files. Type the name.')
              : l10n.t('Reading the game’s names… or type one')
            : l10n.t('No match. Press Enter to use the name as typed.');

        list.append(element('div', empty, 'script-where'));
      }

      const typed = query.trim();
      const near = typed && (source === 'flag' || source === 'counter') ? findNearName(typed, choices.map((choice) => choice.value)) : undefined;

      warning.textContent = near ? l10n.t('"{0}" is nearly the same as "{1}", which is already used', typed, near) : '';
      warning.hidden = !near;
    };

    search.oninput = render;
    search.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();

        const typed = search.value.trim();
        const exact = shown.find((choice) => choice.value === typed || choice.label === typed);

        if (exact) {
          pick(exact.value);
        } else if (typed && ['flag', 'counter', 'used', 'sound', 'speech', 'music', 'movie', 'template', 'science', 'upgrade', 'specialPower', 'commandButton', 'label'].includes(source)) {
          pick(typed);
        } else if (shown.length) {
          pick(shown[0].value);
        } else if (typed) {
          pick(typed);
        }
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        list.querySelector<HTMLElement>('button.script-choice')?.focus();
      }
    };
    list.onkeydown = (event) => {
      const buttons = [...list.querySelectorAll<HTMLElement>('button.script-choice')];
      const at = buttons.indexOf(document.activeElement as HTMLElement);

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        (buttons[at + (event.key === 'ArrowDown' ? 1 : -1)] ?? search).focus();
      }
    };

    const pickable = PICKABLE[source];

    if (pickable) {
      const button = element('button', l10n.t('◎ Pick on map'), 'script-button');

      button.type = 'button';
      button.onclick = () => {
        close();
        host.pickOnMap(pickable, side, ({ name, edits }) => name && commit({ ...value, text: name }, edits));
      };
      actions.append(button);
    }
    if (source === 'team' || source === 'label') {
      const button = element('button', source === 'team' ? l10n.t('New team…') : l10n.t('New text…'), 'script-button');

      button.type = 'button';
      button.onclick = () => {
        closePopover();
        host.createNew(source, anchor, side, (name, edits) => commit({ ...value, text: name }, edits));
      };
      actions.append(button);
    }
    box.append(search, warning, list, actions);
    render();
    const refresh = () => {
      if (!box.isConnected) {
        window.removeEventListener('bigfs-script-choices', refresh);
        return;
      }
      choices = listChoices(source, host.getSources(value.type, side));
      render();
    };

    window.addEventListener('bigfs-script-choices', refresh);
  });
};
