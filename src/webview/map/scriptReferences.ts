import { countScripts, listReferencesTo, type ScriptCallPart, type ScriptNameTarget } from '../../formats/map/mapScriptRefs';
import { element } from '../shared/element';
import type { TeamWaypointField } from './renameEdits';
import { state } from './state';
import { l10n } from '../../core/l10n';

const PART_TITLES: Record<ScriptCallPart, string> = {
  condition: l10n.t('In its conditions'),
  action: l10n.t('In its actions'),
  else: l10n.t('In the actions it runs when its conditions fail'),
};

const TEAM_KEY_TITLES: Record<string, string> = { teamHome: 'home', teamReinforcementOrigin: l10n.t('reinforcement origin') };

let openScript: (path: number[]) => void = () => {};

export const setScriptOpener = (open: (path: number[]) => void): void => {
  openScript = open;
};

export const createScriptReferences = (wanted: readonly ScriptNameTarget[], teamFields: readonly TeamWaypointField[] = []): HTMLDetailsElement => {
  const references = listReferencesTo(state.map.scriptReferences, wanted);
  const section = element('details', undefined, 'script-references');
  const teams = new Set(teamFields.map((field) => field.team)).size;

  section.append(element('summary', l10n.t('Referenced by scripts ({0}){1}', countScripts(references), teams ? l10n.t(' and teams ({0})', teams) : '')));
  section.open = references.length + teamFields.length <= 8;
  for (const field of teamFields) {
    const row = element('p', undefined, 'team-reference');

    row.append(element('span', field.teamName, 'script-name'), element('span', ` · ${TEAM_KEY_TITLES[field.key] ?? field.key}`, 'muted'));
    row.title = l10n.t('The team\'s {0} names it', field.key);
    section.append(row);
  }
  if (!references.length) {
    if (!teamFields.length) {
      section.append(element('p', l10n.t('Not named by any script'), 'muted'));
    }
    return section;
  }
  for (const reference of references) {
    const row = element('button', undefined, 'script-reference');

    row.type = 'button';
    row.title = l10n.t('{0} · open it in the Scripts tool', PART_TITLES[reference.part]);
    row.append(element('span', reference.script, 'script-name'), element('span', ` · ${reference.call}`, 'muted'));
    row.onclick = () => openScript(reference.path);
    section.append(row);
  }
  return section;
};
