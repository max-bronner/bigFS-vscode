import {
  CIVILIAN_FACTION,
  MAX_SKIRMISH_PLAYERS,
  getPlayerName,
  getPlayerNumber,
  getRelation,
  getStartWaypointName,
  planSkirmishPlayers,
  readPlayerColour,
  setRelation,
  toPlayerColour,
  type PlayerRelation,
} from '../../formats/map/mapSides';
import { showNotice } from '../shared/noticeBar';
import { element } from '../shared/element';
import { countScripts } from '../shared/scriptTreeText';
import { createDictTable } from './dictionary';
import { getCheckFacts } from './mapCheckView';
import { getObjectName, isStart } from './mapModel';
import { sendEdit, sendEditThen } from './messaging';
import { buildAddPlayer, buildRemovePlayer, describeRemoval, getNextPlayerNumber, getPlayableExtent } from './playerEdits';
import type { DictEntryView } from './protocol';
import { state } from './state';
import { announce } from './statusRegion';
import { l10n } from '../../core/l10n';
import { formatHexColour, readHexColour } from '../../core/rgbaColour';
import { createColourPicker } from '../shared/createColourPicker';

export interface PlayersSectionHost {
  armStart(player: number): void;
  goTo(x: number, y: number): void;
}

const RELATION_NAMES: Record<PlayerRelation, string> = { neutral: l10n.t('Neutral'), ally: l10n.t('Ally'), enemy: l10n.t('Enemy') };

const readValue = (entries: readonly DictEntryView[], key: string) => entries.find((entry) => entry.key === key)?.value;

const getDefaultPlayerCount = (): number =>
  Math.min(MAX_SKIRMISH_PLAYERS, Math.max(2, state.map.objects.filter(isStart).length));

const createButton = (text: string, title: string, onClick: () => void): HTMLButtonElement => {
  const button = element('button', text, 'field-button');

  button.type = 'button';
  button.title = title;
  button.onclick = onClick;
  return button;
};

const createRow = (label: string, ...controls: HTMLElement[]): HTMLDivElement => {
  const row = element('div', undefined, 'field');
  const cell = element('div', undefined, 'field-row');

  cell.append(...controls);
  row.append(element('label', label), cell);
  return row;
};

const createAddRow = (): HTMLDivElement => {
  const count = element('select');
  const factions = getCheckFacts().facts?.skirmishFactions;

  for (let players = 1; players <= MAX_SKIRMISH_PLAYERS; players++) {
    const option = element('option', String(players));

    option.value = String(players);
    option.selected = players === getDefaultPlayerCount();
    count.append(option);
  }
  count.setAttribute('aria-label', l10n.t('Skirmish players'));

  const button = createButton(
    l10n.t('Add skirmish players'),
    l10n.t('Adds the players a skirmish map holds, as the shipped maps do: PlyrCivilian, PlyrCreeps, a Skirmish player per faction and Player_1 to Player_N, each with its default team, and fills MPPositionList'),
    () => {
      const plan = planSkirmishPlayers({ sides: state.map.sides, teams: state.map.teams }, Number(count.value), factions ?? []);

      if ('refusal' in plan) {
        showNotice(plan.refusal);
        announce(plan.refusal);
        return;
      }
      sendEdit(plan.edit);
      announce(plan.sides.length ? l10n.t('Added {0}', plan.sides.join(', ')) : l10n.t('Every skirmish player is there'));
    },
  );

  button.disabled = state.readOnly || !factions;
  if (!factions) {
    button.title = l10n.t('Waiting for the INI files, which name the factions');
  }
  count.disabled = state.readOnly;
  return createRow(l10n.t('Skirmish'), count, button);
};

const createAddPlayerRow = (host: PlayersSectionHost): HTMLDivElement => {
  const factions = getCheckFacts().facts?.skirmishFactions;
  const number = getNextPlayerNumber(state.map);
  const heights = state.heights;
  const button = createButton(
    l10n.t('Add Player_{0}', number),
    l10n.t('Adds Player_{0} with its team and its start {1}, placed as far from the other starts as the playable area allows; drag the start where it belongs', number, getStartWaypointName(number)),
    () => {
      if (!heights) {
        return;
      }

      const added = buildAddPlayer(state.map, getPlayableExtent(heights), factions ?? []);

      if ('refusal' in added) {
        showNotice(added.refusal);
        announce(added.refusal);
        return;
      }
      sendEditThen({ kind: 'batch', edits: added.batch.edits, label: added.batch.label }, (error) => {
        if (error) {
          return;
        }
        announce(l10n.t('Added {0}', added.player));
        if (added.spot) {
          host.goTo(added.spot[0], added.spot[1]);
        }
      });
    },
  );

  button.disabled = state.readOnly || !factions || !heights || number > MAX_SKIRMISH_PLAYERS;
  if (number > MAX_SKIRMISH_PLAYERS) {
    button.title = l10n.t('The game reads {0} skirmish players at most', MAX_SKIRMISH_PLAYERS);
  } else if (!factions) {
    button.title = l10n.t('Waiting for the INI files, which name the factions');
  } else if (!heights) {
    button.title = l10n.t('This map has no height map to place a start on');
  }
  return createRow(l10n.t('Player'), button);
};

const createRemoveRow = (index: number, name: string): HTMLDivElement => {
  const number = getPlayerNumber(name);
  const later = state.map.sides.filter((side) => (getPlayerNumber(getPlayerName(side) ?? '') ?? 0) > (number ?? Infinity)).length;
  const button = createButton(
    l10n.t('Remove {0}', name),
    l10n.t('Removes {0} with its teams{1}; its objects go to the neutral player{2}', name, number !== undefined ? l10n.t(' and {0}', getStartWaypointName(number)) : '', later ? l10n.t(', and the {0} after it move down one so the starts stay numbered from 1', later === 1 ? 'player' : l10n.t('{0} players', later)) : ''),
    () => {
      const plan = buildRemovePlayer(state.map, index);

      if ('refusal' in plan) {
        showNotice(plan.refusal);
        announce(plan.refusal);
        return;
      }

      const notes = describeRemoval(countScripts(state.map.scripts[index] ?? []), plan.orphanedScripts);

      sendEditThen({ kind: 'batch', edits: plan.edit.edits, label: plan.edit.label }, (error) => {
        if (error) {
          return;
        }
        announce(l10n.t('Removed {0}{1}', name, plan.renamed.map(([from, to]) => l10n.t('; {0} is now {1}', from, to)).join('')));
        if (notes.length) {
          showNotice(l10n.t('Removed {0}: {1}. Ctrl+Z brings it back.', name, notes.join(', and ')));
        }
      });
    },
  );

  button.disabled = state.readOnly;
  return createRow('', button);
};

const createStartRow = (player: number, host: PlayersSectionHost): HTMLDivElement => {
  const name = getStartWaypointName(player);
  const start = state.map.objects.find((object) => isStart(object) && getObjectName(object).toLowerCase() === name.toLowerCase());

  if (start) {
    return createRow(l10n.t('Start'), element('span', name), createButton(l10n.t('Go to'), l10n.t('Shows {0} on the map', name), () => host.goTo(start.x, start.y)));
  }
  if (player > MAX_SKIRMISH_PLAYERS) {
    return createRow(l10n.t('Start'), element('span', l10n.t('None: the game reads Player_1_Start to Player_{0}_Start', MAX_SKIRMISH_PLAYERS), 'muted'));
  }

  const place = createButton(l10n.t('Place'), l10n.t('Arms the Waypoints tool to place {0}', name), () => host.armStart(player));

  place.disabled = state.readOnly;
  return createRow(l10n.t('Start'), element('span', l10n.t('No start: place {0}', name), 'muted'), place);
};

const createColourRow = (side: readonly DictEntryView[], index: number, name: string): HTMLDivElement => {
  const colour = readPlayerColour(side);
  const previous = readValue(side, 'playerColor');
  const picker = createColourPicker({
    value: readHexColour(colour ?? '#808080')!,
    label: l10n.t('Colour of {0}', name),
    shouldCommitOnClose: true,
    onChange: (picked) =>
      sendEdit({
        kind: 'property',
        owner: { side: index },
        key: 'playerColor',
        value: { type: 'int', value: toPlayerColour(formatHexColour(picked, false).toLowerCase(), previous?.type === 'int' ? previous.value : undefined) },
        label: l10n.t('Set colour of {0}', name),
      }),
  });

  picker.element.disabled = state.readOnly;

  const controls: HTMLElement[] = [picker.element];

  if (colour) {
    const clear = createButton(l10n.t('None'), l10n.t('Takes {0}\'s colour away, so the game picks one', name), () =>
      sendEdit({ kind: 'property', owner: { side: index }, key: 'playerColor', value: null, label: l10n.t('Clear colour of {0}', name) }),
    );

    clear.disabled = state.readOnly;
    controls.push(clear);
  } else {
    controls.push(element('span', l10n.t('none set'), 'muted'));
  }
  return createRow(l10n.t('Colour'), ...controls);
};

const createFactionRow = (side: readonly DictEntryView[], index: number, name: string): HTMLDivElement => {
  const picker = element('select');
  const current = readValue(side, 'playerFaction');
  const currentName = current?.type === 'string' || current?.type === 'wide' ? current.value : '';
  const factions = getCheckFacts().facts?.skirmishFactions ?? [];
  const choices = new Map<string, string>();

  for (const faction of [currentName, ...factions.map((each) => each.faction), CIVILIAN_FACTION]) {
    if (faction && !choices.has(faction.toLowerCase())) {
      choices.set(faction.toLowerCase(), faction);
    }
  }
  for (const faction of choices.values()) {
    picker.append(Object.assign(element('option', faction), { value: faction, selected: faction.toLowerCase() === currentName.toLowerCase() }));
  }
  picker.disabled = state.readOnly;
  picker.setAttribute('aria-label', l10n.t('Faction of {0}', name));
  picker.onchange = () =>
    sendEdit({
      kind: 'property',
      owner: { side: index },
      key: 'playerFaction',
      value: { type: current?.type === 'wide' ? 'wide' : 'string', value: picker.value },
      label: l10n.t('Set faction of {0} to {1}', name, picker.value),
    });
  return createRow(l10n.t('Faction'), picker);
};

const createRelations = (side: readonly DictEntryView[], index: number, name: string): HTMLDetailsElement => {
  const details = element('details');
  const others = state.map.sides.map(getPlayerName).filter((other): other is string => !!other && other !== name);
  const table = element('table', undefined, 'dict');
  details.append(element('summary', l10n.t('Allies and enemies')));
  for (const other of others) {
    const row = element('tr');
    const cell = element('td');
    const select = element('select');

    for (const relation of ['neutral', 'ally', 'enemy'] as const) {
      const option = element('option', RELATION_NAMES[relation]);

      option.value = relation;
      option.selected = getRelation(side, other) === relation;
      select.append(option);
    }
    select.disabled = state.readOnly;
    select.setAttribute('aria-label', l10n.t('{0} towards {1}', name, other));
    select.onchange = () => {
      const relation = select.value as PlayerRelation;
      const next = setRelation(side, other, relation);

      sendEdit({
        kind: 'batch',
        label: l10n.t('Make {0} {1} {2}', other, relation === 'neutral' ? l10n.t('neutral to') : relation === 'ally' ? l10n.t('an ally of') : l10n.t('an enemy of'), name),
        edits: (['playerAllies', 'playerEnemies'] as const).map((key) => ({
          kind: 'property' as const,
          owner: { side: index },
          key,
          value: { type: 'string' as const, value: next[key] },
        })),
      });
    };
    cell.append(select);
    row.append(element('td', other, 'key'), cell);
    table.append(row);
  }
  details.append(others.length ? table : element('p', l10n.t('No other named player'), 'muted'));
  return details;
};

const createPlayer = (side: readonly DictEntryView[], index: number, host: PlayersSectionHost): HTMLDetailsElement => {
  const name = getPlayerName(side) ?? '';
  const faction = readValue(side, 'playerFaction')?.value;
  const details = element('details');
  const number = getPlayerNumber(name);
  const raw = element('details');

  details.append(element('summary', `${name || l10n.t('Neutral')}${faction ? ` · ${String(faction)}` : ''}`));
  if (number !== undefined) {
    details.append(createStartRow(number, host));
  }
  if (name) {
    details.append(createFactionRow(side, index, name), createColourRow(side, index, name), createRelations(side, index, name), createRemoveRow(index, name));
  }
  raw.append(element('summary', l10n.t('Properties')), createDictTable(side, { side: index }));
  details.append(raw);
  return details;
};

export const createPlayersSection = (host: PlayersSectionHost): HTMLDetailsElement => {
  const section = element('details');

  section.append(element('summary', l10n.t('Players')), createAddRow(), createAddPlayerRow(host));
  state.map.sides.forEach((side, index) => section.append(createPlayer(side, index, host)));
  return section;
};
