import type { MapScriptCall } from '../../formats/map/mapFile';
import type { MapEdit } from '../../formats/map/mapEdit';
import { createCall, findCall, type CallEntry, type CallPart, type ScriptVersions } from './callCatalogue';
import { createScript, makeUniqueScriptName, type ScriptOfKind } from './editScripts';
import { l10n } from '../../core/l10n';

export type RecipeId = 'start' | 'timer' | 'areaEnter' | 'destroyed' | 'wave' | 'reinforce' | 'count' | 'message' | 'objective' | 'ambush';

export type RecipePoint = { name: string } | { x: number; y: number };

export type RecipeArea = { name: string } | { points: [number, number][] };

export type RecipeTeam = { name: string } | { units: { template: string; count: number }[] };

export interface RecipeUnit {
  name: string;
  object?: number;
}

export interface RecipeAnswers {
  seconds?: number;
  repeats?: boolean;
  leaves?: boolean;
  who?: 'player' | 'team' | 'unit';
  player?: string;
  team?: RecipeTeam;
  unit?: RecipeUnit;
  fallen?: { name: string };
  units?: RecipeUnit[];
  area?: RecipeArea;
  from?: RecipePoint;
  to?: RecipePoint;
  owner?: string;
  behaviour?: 'hunt' | 'attack' | 'guard';
  counter?: string;
  label?: string;
  sound?: string;
  objective?: number;
  victory?: boolean;
}

export type RecipeQuestionKind =
  | { kind: 'choice'; options: [string, string][] }
  | { kind: 'number'; initial: number }
  | { kind: 'text'; initial: string }
  | { kind: 'player' }
  | { kind: 'team' }
  | { kind: 'newTeam' }
  | { kind: 'unit' }
  | { kind: 'units' }
  | { kind: 'area' }
  | { kind: 'point' }
  | { kind: 'label' }
  | { kind: 'sound' };

export type RecipeQuestion = RecipeQuestionKind & { id: keyof RecipeAnswers; ask: string };

export const listRecipes = (): { id: RecipeId; label: string; detail: string }[] => [
  { id: 'ambush', label: l10n.t('Ambush'), detail: l10n.t('Units appear and attack when someone walks into a place') },
  { id: 'reinforce', label: l10n.t('Reinforcements'), detail: l10n.t('New units arrive and march to a place') },
  { id: 'wave', label: l10n.t('Next wave'), detail: l10n.t('A new team comes when one is destroyed') },
  { id: 'areaEnter', label: l10n.t('Entering a place'), detail: l10n.t('Something happens when units step into an area') },
  { id: 'destroyed', label: l10n.t('A unit or building is destroyed'), detail: l10n.t('Something happens when it falls') },
  { id: 'timer', label: l10n.t('After a while'), detail: l10n.t('Once after some seconds, or again and again') },
  { id: 'start', label: l10n.t('At the start of the map'), detail: l10n.t('Something happens as the map begins') },
  { id: 'count', label: l10n.t('Count up to a number'), detail: l10n.t('Something happens when enough of some units have fallen') },
  { id: 'message', label: l10n.t('Message and sound'), detail: l10n.t('A caption appears as the map begins') },
  { id: 'objective', label: l10n.t('Objective and victory'), detail: l10n.t('Show an objective and complete it when a target falls') },
];

const choose = (id: keyof RecipeAnswers, ask: string, options: [string, string][]): RecipeQuestion => ({ id, ask, kind: 'choice', options });

export const listRecipeQuestions = (recipe: RecipeId, answers: RecipeAnswers): RecipeQuestion[] => {
  const newTeam = (ask: string): RecipeQuestion[] => [
    { id: 'owner', ask: l10n.t('Which player do the new units belong to?'), kind: 'player' },
    { id: 'team', ask, kind: 'newTeam' },
  ];

  switch (recipe) {
    case 'start':
      return [];
    case 'timer':
      return [
        { id: 'seconds', ask: l10n.t('After how many seconds?'), kind: 'number', initial: 30 },
        choose('repeats', l10n.t('How often?'), [
          ['false', l10n.t('Once')],
          ['true', l10n.t('Again after every such time')],
        ]),
      ];
    case 'areaEnter':
      return [
        { id: 'area', ask: l10n.t('Which place?'), kind: 'area' },
        choose('leaves', l10n.t('Walking in or out?'), [
          ['false', l10n.t('Walking in')],
          ['true', l10n.t('Walking out')],
        ]),
        choose('who', l10n.t('Who sets it off?'), [
          ...(answers.leaves ? [] : [['player', l10n.t('Any unit of a player')] as [string, string]]),
          ['team', l10n.t('A team')],
          ['unit', l10n.t('One unit')],
        ]),
        ...(answers.who === 'team'
          ? [{ id: 'team', ask: l10n.t('Which team?'), kind: 'team' } as RecipeQuestion]
          : answers.who === 'unit'
            ? [{ id: 'unit', ask: l10n.t('Which unit?'), kind: 'unit' } as RecipeQuestion]
            : answers.who === 'player'
              ? [{ id: 'player', ask: l10n.t('Which player?'), kind: 'player' } as RecipeQuestion]
              : []),
      ];
    case 'destroyed':
      return [{ id: 'unit', ask: l10n.t('Which unit or building?'), kind: 'unit' }];
    case 'wave':
      return [
        { id: 'fallen', ask: l10n.t('When which team is destroyed?'), kind: 'team' },
        ...newTeam(l10n.t('Which units make the next wave?')),
        { id: 'from', ask: l10n.t('Where do they appear?'), kind: 'point' },
      ];
    case 'reinforce':
      return [
        { id: 'seconds', ask: l10n.t('After how many seconds? (0: at the start)'), kind: 'number', initial: 0 },
        ...newTeam(l10n.t('Which units arrive?')),
        { id: 'from', ask: l10n.t('Where do they appear?'), kind: 'point' },
        { id: 'to', ask: l10n.t('Where do they march to?'), kind: 'point' },
      ];
    case 'count':
      return [{ id: 'units', ask: l10n.t('Whose fall is counted? All of them have to fall.'), kind: 'units' }];
    case 'message':
      return [
        { id: 'label', ask: l10n.t('Which message text?'), kind: 'label' },
        { id: 'seconds', ask: l10n.t('For how many seconds?'), kind: 'number', initial: 8 },
        { id: 'sound', ask: l10n.t('Play a sound with it? (leave empty for none)'), kind: 'sound' },
      ];
    case 'objective':
      return [
        { id: 'objective', ask: l10n.t('Which objective number?'), kind: 'number', initial: 1 },
        { id: 'unit', ask: l10n.t('Completed when which unit or building falls?'), kind: 'unit' },
        choose('victory', l10n.t('Does that win the mission?'), [
          ['false', l10n.t('No')],
          ['true', l10n.t('Yes')],
        ]),
      ];
    case 'ambush':
      return [
        { id: 'area', ask: l10n.t('Where is the ambush sprung?'), kind: 'area' },
        { id: 'player', ask: l10n.t('Who springs it?'), kind: 'player' },
        ...newTeam(l10n.t('Who attacks?')),
        { id: 'from', ask: l10n.t('Where do the attackers appear?'), kind: 'point' },
        choose('behaviour', l10n.t('What do they do?'), [
          ['hunt', l10n.t('Hunt the enemy')],
          ['attack', l10n.t('Attack-move to a place')],
          ['guard', l10n.t('Guard where they are')],
        ]),
        ...(answers.behaviour === 'attack' ? [{ id: 'to', ask: l10n.t('To where?'), kind: 'point' } as RecipeQuestion] : []),
      ];
  }
};

export interface RecipeContext {
  catalogue: readonly CallEntry[];
  versions: ScriptVersions;
  sides: readonly string[];
  scriptNames: readonly ReadonlySet<string>[];
  listLengths: readonly number[];
  teams: ReadonlyMap<string, string>;
  waypointNames: ReadonlySet<string>;
  areaNames: ReadonlySet<string>;
  unitNames: ReadonlySet<string>;
  counterNames: ReadonlySet<string>;
  objectCount: number;
  nextWaypointId: number;
  waypointTemplate: string;
}

export interface RecipeResult {
  edits: MapEdit[];
  label: string;
  open: { slot: number; index: number };
}

export const pickRecipeName = (stem: string, taken: ReadonlySet<string>): string => {
  const lower = new Set([...taken].map((name) => name.toLowerCase()));
  let number = 1;

  while (lower.has(`${stem} ${number}`.toLowerCase())) {
    number++;
  }
  return `${stem} ${number}`;
};

export const buildRecipe = (recipe: RecipeId, answers: RecipeAnswers, context: RecipeContext): RecipeResult | { missing: string } => {
  const missing = listRecipeQuestions(recipe, answers).find((question) => answers[question.id] === undefined && question.id !== 'sound');

  if (missing) {
    return { missing: missing.ask };
  }

  const edits: MapEdit[] = [];
  const takenTeams = new Set(context.teams.keys());
  const takenWaypoints = new Set(context.waypointNames);
  const takenUnits = new Set(context.unitNames);
  const scripts: ScriptOfKind[] = [];
  const stem = listRecipes().find((candidate) => candidate.id === recipe)!.label;
  const slot = Math.max(0, answers.owner === undefined ? 0 : context.sides.indexOf(answers.owner));
  const names = new Set(context.scriptNames[slot] ?? []);
  let waypointId = context.nextWaypointId;

  const call = (part: CallPart, name: string, values: (string | number)[] = []): MapScriptCall => {
    const entry = findCall(context.catalogue, name, part);

    if (!entry?.types) {
      throw new Error(l10n.t('The game’s call {0} is not known', name));
    }

    const made = createCall(entry, context.versions);

    made.record!.values = made.record!.values.map((value, at) => {
      const given = values[at];

      if (given === undefined) {
        return value;
      }
      return typeof given === 'string' ? { ...value, text: given } : value.type === 1 || value.type === 52 ? { ...value, real: given } : { ...value, int: given };
    });
    made.parameters = made.record!.values.map((value) => value.text || (value.real ? String(value.real) : String(value.int)));
    return made;
  };
  const add = (title: string, when: MapScriptCall[] | undefined, then: MapScriptCall[], repeats = false) => {
    const name = makeUniqueScriptName(title, names);

    names.add(name.toLowerCase());
    scripts.push({ ...createScript(name, context.versions), oneShot: !repeats, ...(when ? { conditions: [when] } : {}), actions: then });
  };
  const nameUnit = (unit: RecipeUnit): string => {
    if (unit.object === undefined) {
      return unit.name;
    }

    const name = pickRecipeName(l10n.t('Target'), takenUnits);

    takenUnits.add(name);
    edits.push({ kind: 'property', owner: { object: unit.object }, key: 'objectName', value: { type: 'string', value: name } });
    return name;
  };
  const point = (value: RecipePoint, waypointStem: string): string => {
    if ('name' in value) {
      return value.name;
    }

    const name = pickRecipeName(waypointStem, takenWaypoints);

    takenWaypoints.add(name);
    edits.push({
      kind: 'objectAdd',
      template: context.waypointTemplate,
      x: value.x,
      y: value.y,
      flags: 0,
      properties: [
        { key: 'waypointID', value: { type: 'int', value: waypointId++ } },
        { key: 'waypointName', value: { type: 'string', value: name } },
      ],
    });
    return name;
  };
  const area = (value: RecipeArea): string => {
    if ('name' in value) {
      return value.name;
    }

    const name = pickRecipeName(l10n.t('{0} area', stem), context.areaNames);

    edits.push({ kind: 'areaAdd', name, points: value.points });
    return name;
  };
  const team = (value: RecipeTeam): string => {
    if ('name' in value) {
      const owner = context.teams.get(value.name) ?? '';

      return owner === (context.sides[slot] ?? '') ? value.name : `${owner}/${value.name}`;
    }

    const name = pickRecipeName(l10n.t('{0} team', stem), takenTeams);
    const owner = answers.owner ?? '';

    takenTeams.add(name);
    edits.push({ kind: 'teamAdd', name, owner, units: value.units });
    return name;
  };
  const timer = () => pickRecipeName(l10n.t('{0} timer', stem), context.counterNames);

  switch (recipe) {
    case 'start':
      add(stem, undefined, []);
      break;
    case 'timer': {
      const name = timer();
      const start = () => call('action', 'SET_MILLISECOND_TIMER', [name, answers.seconds!]);

      add(l10n.t('{0}: start the timer', stem), undefined, [start()]);
      add(l10n.t('{0}: time is up', stem), [call('condition', 'TIMER_EXPIRED', [name])], answers.repeats ? [start()] : [], answers.repeats);
      break;
    }
    case 'areaEnter': {
      const place = area(answers.area!);
      const way = answers.leaves ? 'EXITED' : 'ENTERED';
      const when =
        answers.who === 'team'
          ? call('condition', answers.leaves ? 'TEAM_EXITED_AREA_ENTIRELY' : 'TEAM_ENTERED_AREA_PARTIALLY', [team(answers.team!), place])
          : answers.who === 'unit'
            ? call('condition', `NAMED_${way}_AREA`, [nameUnit(answers.unit!), place])
            : call('condition', 'SKIRMISH_PLAYER_HAS_UNITS_IN_AREA', [answers.player!, place]);

      add(answers.leaves ? l10n.t('Someone leaves {0}', place) : l10n.t('Someone enters {0}', place), [when], []);
      break;
    }
    case 'destroyed': {
      const target = nameUnit(answers.unit!);

      add(l10n.t('{0} is destroyed', target), [call('condition', 'NAMED_DESTROYED', [target])], []);
      break;
    }
    case 'wave': {
      const fallen = team(answers.fallen!);
      const next = team(answers.team!);
      const from = point(answers.from!, l10n.t('{0} point', stem));

      add(stem, [call('condition', 'TEAM_DESTROYED', [fallen])], [call('action', 'CREATE_REINFORCEMENT_TEAM', [next, from])]);
      break;
    }
    case 'reinforce': {
      const arrivals = team(answers.team!);
      const from = point(answers.from!, l10n.t('{0} point', stem));
      const to = point(answers.to!, l10n.t('{0} goal', stem));
      const then = [call('action', 'CREATE_REINFORCEMENT_TEAM', [arrivals, from]), call('action', 'ATTACK_MOVE_TEAM_TO', [arrivals, to])];

      if (answers.seconds! > 0) {
        const name = timer();

        add(l10n.t('{0}: start the timer', stem), undefined, [call('action', 'SET_MILLISECOND_TIMER', [name, answers.seconds!])]);
        add(stem, [call('condition', 'TIMER_EXPIRED', [name])], then);
      } else {
        add(stem, undefined, then);
      }
      break;
    }
    case 'count': {
      const counter = pickRecipeName(l10n.t('Fallen'), context.counterNames);
      const targets = answers.units!.map(nameUnit);

      for (const target of targets) {
        add(l10n.t('Count {0}', target), [call('condition', 'NAMED_DESTROYED', [target])], [call('action', 'INCREMENT_COUNTER', [1, counter])]);
      }
      add(l10n.t('All counted'), [call('condition', 'COUNTER', [counter, 3, targets.length])], []);
      break;
    }
    case 'message':
      add(stem, undefined, [
        call('action', 'SHOW_MILITARY_CAPTION', [answers.label!, answers.seconds!]),
        ...(answers.sound ? [call('action', 'PLAY_SOUND_EFFECT', [answers.sound])] : []),
      ]);
      break;
    case 'objective': {
      const target = nameUnit(answers.unit!);

      add(l10n.t('Show objective {0}', answers.objective!), undefined, [call('action', 'SHOW_MISSION_OBJECTIVE', [answers.objective!])]);
      add(
        l10n.t('Complete objective {0}', answers.objective!),
        [call('condition', 'NAMED_DESTROYED', [target])],
        [call('action', 'MARK_MISSION_OBJECTIVE_COMPLETED', [answers.objective!]), ...(answers.victory ? [call('action', 'VICTORY')] : [])],
      );
      break;
    }
    case 'ambush': {
      const place = area(answers.area!);
      const attackers = team(answers.team!);
      const from = point(answers.from!, l10n.t('{0} point', stem));
      const then = [
        call('action', 'CREATE_REINFORCEMENT_TEAM', [attackers, from]),
        answers.behaviour === 'attack'
          ? call('action', 'ATTACK_MOVE_TEAM_TO', [attackers, point(answers.to!, l10n.t('{0} goal', stem))])
          : call('action', answers.behaviour === 'guard' ? 'TEAM_GUARD' : 'TEAM_HUNT', [attackers]),
      ];

      add(pickRecipeName(stem, names), [call('condition', 'SKIRMISH_PLAYER_HAS_UNITS_IN_AREA', [answers.player!, place])], then);
      break;
    }
  }

  const index = context.listLengths[slot] ?? 0;

  edits.push({ kind: 'scriptInsert', parent: [slot], index, nodes: scripts });
  return { edits, label: l10n.t('Add {0}', stem), open: { slot, index: index + scripts.length - 1 } };
};
