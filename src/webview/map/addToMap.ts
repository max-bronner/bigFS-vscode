import { element } from '../shared/element';
import { labelAddTeam } from './editLabels';
import { splitOwner } from './mapModel';
import { formatCount } from './mapSelection';
import { sendAdditions } from './objectEdits';
import type { PlaygroundInstance } from './playgroundStore';
import type { DictEntryView, ObjectView } from './protocol';
import { buildAddFromPlayground, getDefaultOwner, listPlayers, listTeamsOf, pickTeamName } from './selectionEdits';
import { l10n } from '../../core/l10n';

export interface AddToMapHost {
  listSelection(): PlaygroundInstance[];
  getMap(): { objects: readonly ObjectView[]; sides: readonly (readonly DictEntryView[])[]; teams: readonly (readonly DictEntryView[])[] };
  isReadOnly(): boolean;
  onAdded(): void;
}

const NEW_TEAM = '\u0000new';

export const sendToMap = (host: AddToMapHost, instances: readonly PlaygroundInstance[], player: string, teamChoice: string): void => {
  const { objects, teams } = host.getMap();
  const isNewTeam = teamChoice === NEW_TEAM;
  const teamName = isNewTeam ? pickTeamName(teams, player) : teamChoice;
  const batch = buildAddFromPlayground(
    objects,
    instances.map((instance) => ({ template: instance.template, x: instance.position[0], y: instance.position[1], angle: instance.angle })),
    `${player}/${teamName}`,
  );

  if (isNewTeam) {
    batch.edits.unshift({ kind: 'teamAdd', name: teamName, owner: player, label: labelAddTeam(teamName) });
  }
  sendAdditions(batch, batch.count, () => host.onAdded());
};

export const createAddToMapRow = (host: AddToMapHost) => {
  const row = element('div', undefined, 'toolbar add-to-map');
  const text = element('span');
  const owner = element('select');
  const team = element('select');
  const add = element('button', l10n.t('Add'));
  const cancel = element('button', l10n.t('Cancel'));
  let dismissedFor = '';

  row.id = 'addToMap';
  owner.setAttribute('aria-label', l10n.t('Owner of the added objects'));
  team.setAttribute('aria-label', l10n.t('Team of the added objects'));
  add.title = l10n.t('Add the selected playground objects to the map as one undo step');
  row.append(text, owner, team, add, cancel);
  row.hidden = true;

  const listObjects = () => host.listSelection().filter((instance) => !instance.isDummy);
  const keyOf = (instances: readonly PlaygroundInstance[]) => instances.map((instance) => instance.id).join(',');

  const fillTeams = (selected?: string) => {
    const { teams } = host.getMap();
    const player = owner.value;
    const names = listTeamsOf(teams, player);

    team.replaceChildren(
      ...names.map((name) => Object.assign(element('option', name), { value: name })),
      Object.assign(element('option', l10n.t('New team ({0})', pickTeamName(teams, player))), { value: NEW_TEAM }),
    );
    team.value = selected && names.includes(selected) ? selected : (names[0] ?? NEW_TEAM);
  };

  const fill = (instances: readonly PlaygroundInstance[]) => {
    const { sides, teams } = host.getMap();
    const chosen = splitOwner(getDefaultOwner(sides, teams, instances[0]?.houseColour));

    owner.replaceChildren(
      ...listPlayers(sides).map((player) => Object.assign(element('option', player.name || l10n.t('Neutral')), { value: player.name })),
    );
    owner.value = chosen.player;
    fillTeams(chosen.team);
  };

  owner.onchange = () => fillTeams();

  add.onclick = () => {
    const instances = listObjects();

    if (!instances.length || host.isReadOnly()) {
      return;
    }
    sendToMap(host, instances, owner.value, team.value);
    row.hidden = true;
  };
  cancel.onclick = () => {
    dismissedFor = keyOf(listObjects());
    row.hidden = true;
  };

  return {
    element: row,
    update() {
      const instances = listObjects();
      const key = keyOf(instances);

      if (key !== dismissedFor) {
        dismissedFor = '';
      }
      row.hidden = !instances.length || host.isReadOnly() || key === dismissedFor;
      if (!row.hidden) {
        text.textContent = l10n.t('Add {0} as', formatCount(instances.length, 'object'));
        fill(instances);
      }
    },
  };
};
