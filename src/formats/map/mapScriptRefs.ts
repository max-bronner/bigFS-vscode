import { createByteReader, type ByteReader } from '../../core/byteReader';
import { describeError } from '../../core/errors';
import { decodeWindows1252 } from '../../core/windows1252';
import { findChunk, type MapChunk, type MapFile } from './mapFile';
import { l10n } from '../../core/l10n';

export type ScriptNameKind = 'team' | 'waypoint' | 'area' | 'unit' | 'path' | 'player';

export type ScriptCallPart = 'condition' | 'action' | 'else';

const NAMED_PARAMETERS: Record<ScriptNameKind, string> = {
  team: `
    ATTACK_MOVE_TEAM_TO#0 ATTACK_MOVE_TEAM_TO_NAMED_OBJECT#0 BUILD_TEAM#0
    CREATE_NAMED_ON_TEAM_AT_OBJECTTYPE#2 CREATE_NAMED_ON_TEAM_AT_WAYPOINT#2 CREATE_OBJECT#1
    CREATE_REINFORCEMENT_TEAM#0 CREATE_REINFORCEMENT_TEAM_AT_UNIT_POSITION#0
    CREATE_UNNAMED_ON_TEAM_AT_WAYPOINT#1 DEPLOY_SIEGE_NEAR_TEAM#0 DEPLOY_SIEGE_NEAR_TEAM#1
    DISTANCE_BETWEEN_TEAM#0 DISTANCE_BETWEEN_TEAM#1 ENEMY_SIGHTED_BY_TEAM#0 EVAL_TEAM_HEALTH#0
    FIRE_SPECIAL_POWER_ON_NEAREST_OBJECTTYPE#3 FIRE_SPECIAL_POWER_ON_NEAREST_OBJECTTYPE_BY_PLAYER#3
    FIRE_SPECIAL_POWER_ON_TEAM#2 MOVE_TEAM_TO#0 NAMED_ATTACK_TEAM#1
    PLAYER_SET_OVERRIDE_RELATION_TO_TEAM#1 PLAY_SOUND_EFFECT_AT_TEAM#1
    RECRUIT_COMBO_UNITS_FROM_TEAM#0 RECRUIT_COMBO_UNITS_FROM_TEAM#3 RECRUIT_TEAM_AT_TEAM#0
    RECRUIT_TEAM_AT_TEAM#2 SET_COUNTER_TO_TEAM_THREAT#1
    SET_REF_TO_NEREST_TEAM_OF_TYPE_OWNED_BY_PLAYER#2
    SET_REF_TO_NEREST_TEAM_OF_UNNAMED_TYPE_OWNED_BY_PLAYER#2 SET_TEAM_REFERENCE#1
    SKIRMISH_COMMAND_BUTTON_READY_ALL#1 SKIRMISH_COMMAND_BUTTON_READY_PARTIAL#1
    TEAM_AFFECT_OBJECT_PANEL_FLAGS#0 TEAM_ALL_HAS_OBJECT_STATUS#0
    TEAM_ALL_USE_COMMANDBUTTON_ON_NEAREST_ENEMY_BUILDING#0
    TEAM_ALL_USE_COMMANDBUTTON_ON_NEAREST_ENEMY_UNIT#0
    TEAM_ALL_USE_COMMANDBUTTON_ON_NEAREST_KINDOF#0
    TEAM_ALL_USE_COMMANDBUTTON_ON_NEAREST_OBJECTTYPE#0 TEAM_APPLY_ATTACK_PRIORITY_SET#0
    TEAM_ATTACKED_BY_OBJECTTYPE#0 TEAM_ATTACKED_BY_PLAYER#0 TEAM_ATTACK_AREA#0
    TEAM_ATTACK_MOVE_FOLLOW_WAYPOINTS#0 TEAM_ATTACK_NAMED#0 TEAM_ATTACK_TEAM#0 TEAM_ATTACK_TEAM#1
    TEAM_CHANGE_OBJECT_STATUS#0 TEAM_CREATED#0 TEAM_CREATE_RADAR_EVENT#0 TEAM_DECREASE_PRIORITY#0
    TEAM_DELETE#0 TEAM_DELETE_LIVING#0 TEAM_DESTROYED#0 TEAM_DISCOVERED#0
    TEAM_ENTERED_AREA_ENTIRELY#0 TEAM_ENTERED_AREA_PARTIALLY#0 TEAM_EXECUTE_SEQUENTIAL_SCRIPT#0
    TEAM_EXECUTE_SEQUENTIAL_SCRIPT_LOOPING#0 TEAM_EXITED_AREA_ENTIRELY#0
    TEAM_EXITED_AREA_PARTIALLY#0 TEAM_EXIT_ALL_BUILDINGS#0 TEAM_FACE_NAMED#0 TEAM_FACE_WAYPOINT#0
    TEAM_FLASH#0 TEAM_FLASH_WHITE#0 TEAM_FOLLOW_WAYPOINTS#0 TEAM_FOLLOW_WAYPOINTS_EXACT#0
    TEAM_FORCE_EMOTION#0 TEAM_GARRISON_NEAREST_BUILDING#0 TEAM_GARRISON_SPECIFIC_BUILDING#0
    TEAM_GARRISON_SPECIFIC_BUILDING_INSTANTLY#0 TEAM_GARRISON_TEAM_INSTANTLY#0
    TEAM_GARRISON_TEAM_INSTANTLY#1 TEAM_GIVE_EXPERIENCE_POINTS#0 TEAM_GUARD#0 TEAM_GUARD_AREA#0
    TEAM_GUARD_AREA_FROM_POSITION#0 TEAM_GUARD_FOR_FRAMECOUNT#0 TEAM_GUARD_FOR_SECONDS#0
    TEAM_GUARD_NEAREST_KINDOF#0 TEAM_GUARD_OBJECT#0 TEAM_GUARD_POSITION#0 TEAM_GUARD_TEAM#0
    TEAM_GUARD_TEAM#1 TEAM_HAS_CUSTOM_STATE#0 TEAM_HAS_FEWER_THAN_X_UNITS_WITH_KINDOF#0
    TEAM_HAS_UNITS#0 TEAM_HUNT#0 TEAM_IDLE_FOR_FRAMECOUNT#0 TEAM_IDLE_FOR_SECONDS#0
    TEAM_INCREASE_PRIORITY#0 TEAM_INSIDE_AREA_ENTIRELY#0 TEAM_INSIDE_AREA_PARTIALLY#0
    TEAM_IS_ATTACKED_AND_CANNOT_RETALIATE_ALL#0 TEAM_KILL#0 TEAM_LOAD_TRANSPORTS#0
    TEAM_MERGE_INTO_TEAM#0 TEAM_MERGE_INTO_TEAM#1 TEAM_MOVE_TO_NEAREST_OBJECT_OF_KINDOF#0
    TEAM_MOVE_TO_NEAREST_OBJECT_OF_TYPE#0 TEAM_MOVE_TO_NEAREST_OBJECT_OF_TYPE_OWNED_BY_PLAYER#0
    TEAM_OUTSIDE_AREA_ENTIRELY#0 TEAM_PANIC#0 TEAM_REACHED_WAYPOINTS_END#0 TEAM_RECRUIT_UNITS#0
    TEAM_RECRUIT_UNITS_FROM_TEAM#0 TEAM_RECRUIT_UNITS_FROM_TEAM#3
    TEAM_REMOVE_ALL_OVERRIDE_RELATIONS#0 TEAM_SET_ATTITUDE#0 TEAM_SET_AUTO_ABILITY#0
    TEAM_SET_CUSTOM_STATE#0 TEAM_SET_HEALTH#0 TEAM_SET_MODELCONDITION_FOR_DURATION#0
    TEAM_SET_OVERRIDE_RELATION_TO_PLAYER#0 TEAM_SET_OVERRIDE_RELATION_TO_TEAM#0
    TEAM_SET_OVERRIDE_RELATION_TO_TEAM#1 TEAM_SET_PLAYERS_NEAREST_UNIT_OF_TYPE_TO_REFERENCE#1
    TEAM_SET_STATE#0 TEAM_SOME_HAVE_OBJECT_STATUS#0 TEAM_STAND_GROUND#0 TEAM_STATE_IS#0
    TEAM_STATE_IS_NOT#0 TEAM_STOP#0 TEAM_STOP_AND_DISBAND#0 TEAM_STOP_SEQUENTIAL_SCRIPT#0
    TEAM_TELEPORT_TO_WAYPOINT#0 TEAM_THREAT_LEVEL#0 TEAM_TRANSFER_TO_PLAYER#0 TEAM_UPGRADE#0
    TEAM_USE_COMMANDBUTTON_ABILITY#0 TEAM_USE_COMMANDBUTTON_ABILITY_AT_WAYPOINT#0
    TEAM_USE_COMMANDBUTTON_ABILITY_ON_NAMED#0 TEAM_WANDER#0 TEAM_WANDER_IN_PLACE#0 UNIT_SET_TEAM#1
    UNIT_SPAWN_NAMED_LOCATION_ORIENTATION#2
  `,
  waypoint: `
    ATTACK_MOVE_NAMED_UNIT_TO#1 ATTACK_MOVE_TEAM_TO#1 CAMERA_LOOK_TOWARD_WAYPOINT#0
    CAMERA_MOD_LOOK_TOWARD#0 CHANGE_BURN_RATE_AT_WAYPOINT#0
    CREATE_DELAYED_CARRYOVER_UNIT_AT_WAYPOINT#2 CREATE_NAMED_ON_TEAM_AT_WAYPOINT#3
    CREATE_REINFORCEMENT_TEAM#1 CREATE_UNNAMED_ON_TEAM_AT_WAYPOINT#2 MAP_REVEAL_AT_WAYPOINT#0
    MAP_REVEAL_PERMANENTLY_AT_WAYPOINT#0 MAP_SHROUD_AT_WAYPOINT#0 MOVE_CAMERA_TO#0
    MOVE_NAMED_UNIT_TO#1 MOVE_TEAM_TO#1 NAMED_BUILD_STRUCTURE_AT_WAYPOINT#3 NAMED_FACE_WAYPOINT#1
    NAMED_USE_COMMANDBUTTON_ABILITY_AT_WAYPOINT#2 PLAYER_FIRE_SPECIAL_POWER_AT_WAYPOINT#2
    PLAY_SOUND_EFFECT_AT#1 RESET_CAMERA#0 SETUP_CAMERA#0 SETUP_CAMERA#3 TEAM_FACE_WAYPOINT#1
    TEAM_GUARD_AREA_FROM_POSITION#2 TEAM_GUARD_POSITION#1 TEAM_TELEPORT_TO_WAYPOINT#1
    TEAM_USE_COMMANDBUTTON_ABILITY_AT_WAYPOINT#2 UNIT_GUARD_AREA_FROM_POSITION#2
    UNIT_GUARD_POSITION#1 UNIT_TELEPORT_TO_WAYPOINT#1
  `,
  area: `
    AUDIO_SET_REVERB_SUPPRESSION_POLYGON#0 CAMERA_RESTRICT_TO_AREA#0 HUMAN_IMPASSABLE_AREA#0
    MAP_REVEAL_IN_TRIGGER#0 MAP_REVEAL_PERMANENTLY_IN_TRIGGER#0 NAMED_ATTACK_AREA#1
    NAMED_ENTERED_AREA#1 NAMED_EXITED_AREA#1 NAMED_INSIDE_AREA#1 NAMED_OUTSIDE_AREA#1
    PLAYER_HAS_COMPARISON_UNIT_TYPE_IN_TRIGGER_AREA#4
    PLAYER_HAS_COMPARISON_UNIT_TYPE_IN_TRIGGER_AREA_COMPLETELY_BUILT#4
    SKIRMISH_PLAYER_HAS_UNITS_IN_AREA#1 SKIRMISH_PLAYER_IS_OUTSIDE_AREA#1 SKIRMISH_VALUE_IN_AREA#3
    TEAM_ATTACK_AREA#1 TEAM_ENTERED_AREA_ENTIRELY#1 TEAM_ENTERED_AREA_PARTIALLY#1
    TEAM_EXITED_AREA_ENTIRELY#1 TEAM_EXITED_AREA_PARTIALLY#1 TEAM_GUARD_AREA#1
    TEAM_GUARD_AREA_FROM_POSITION#1 TEAM_INSIDE_AREA_ENTIRELY#1 TEAM_INSIDE_AREA_PARTIALLY#1
    TEAM_OUTSIDE_AREA_ENTIRELY#1 UNIT_GUARD_AREA#1 UNIT_GUARD_AREA_FROM_POSITION#1
  `,
  unit: `
    ATTACK_MOVE_NAMED_UNIT_TO#0 ATTACK_MOVE_TEAM_TO_NAMED_OBJECT#1 BUILD_BASE_BUILDING#1
    BUILD_BASE_BUILDING_PER_TACTICAL_MARKER#3 BUILD_BUILDING_ON_FOUNDATION#1 CAMERA_FOLLOW_NAMED#0
    CAMERA_LOOK_TOWARD_OBJECT#0 CAN_BUILD_AT_BASE#1 CAN_BUILD_OBJECTTYPE_AT_BASE#1
    CREATE_NAMED_ON_TEAM_AT_OBJECTTYPE#0 CREATE_NAMED_ON_TEAM_AT_WAYPOINT#0
    CREATE_REINFORCEMENT_TEAM_AT_UNIT_POSITION#1 ENABLE_OBJECT_SOUND#0 ENEMY_SIGHTED#0
    EXIT_SPECIFIC_BUILDING#0 GATE_CLOSE#0 GATE_IS_OPEN#0 GATE_OPEN#0 KILL_HORDE_MEMBERS#0
    MOVE_NAMED_UNIT_TO#0 NAMED_APPLY_ATTACK_PRIORITY_SET#0 NAMED_ATTACKED_BY_OBJECTTYPE#0
    NAMED_ATTACKED_BY_PLAYER#0 NAMED_ATTACK_AREA#0 NAMED_ATTACK_FOLLOW_WAYPOINTS#0
    NAMED_ATTACK_NAMED#0 NAMED_ATTACK_NAMED#1 NAMED_ATTACK_TEAM#0 NAMED_BASE_UNPACK#0
    NAMED_BASE_UNPACKABLE_FOR_PLAYER#0 NAMED_BASE_UNPACK_FREE#0 NAMED_BUILDING_IS_EMPTY#0
    NAMED_BUILD_STRUCTURE_AT_WAYPOINT#0 NAMED_CREATED#0 NAMED_DELETE#0 NAMED_DESTROYED#0
    NAMED_DISCOVERED#0 NAMED_ENTERED_AREA#0 NAMED_EXITED_AREA#0 NAMED_FACE_NAMED#0
    NAMED_FACE_NAMED#1 NAMED_FACE_WAYPOINT#0 NAMED_FLASH#0 NAMED_FLASH_WHITE#0
    NAMED_FOLLOW_WAYPOINTS#0 NAMED_FOLLOW_WAYPOINTS_EXACT#0 NAMED_GARRISON_SPECIFIC_BUILDING#0
    NAMED_GARRISON_SPECIFIC_BUILDING#1 NAMED_GARRISON_SPECIFIC_BUILDING_INSTANTLY#0
    NAMED_GARRISON_SPECIFIC_BUILDING_INSTANTLY#1 NAMED_GUARD#0 NAMED_HUNT#0 NAMED_INSIDE_AREA#0
    NAMED_KILL#0 NAMED_NOT_DESTROYED#0 NAMED_OUTSIDE_AREA#0 NAMED_OWNED_BY_PLAYER#0
    NAMED_RANK_LEVEL#0 NAMED_RECEIVE_UPGRADE#0 NAMED_SELECTED#0 NAMED_SET_ATTITUDE#0
    NAMED_SET_STEALTH_ENABLED#0 NAMED_SET_TOPPLE_DIRECTION#0 NAMED_SHOCK#0 NAMED_STOP#0
    NAMED_STOP_FLUSH#0 NAMED_TOTALLY_DEAD#0 NAMED_TRANSFER_OWNERSHIP_PLAYER#0
    NAMED_USE_COMMANDBUTTON_ABILITY#0 NAMED_USE_COMMANDBUTTON_ABILITY_AT_WAYPOINT#0
    NAMED_USE_COMMANDBUTTON_ABILITY_ON_NAMED#0 NAMED_USE_COMMANDBUTTON_ABILITY_ON_NAMED#2
    NAMED_USE_COMMANDBUTTON_ON_NEAREST_ENEMY_UNIT#0 NAMED_USE_COMMANDBUTTON_ON_NEAREST_KINDOF#0
    NAMED_USE_COMMANDBUTTON_ON_NEAREST_OBJECTTYPE#0 NAME_SET_AUTO_ABILITY#0
    OBJECT_CREATE_RADAR_EVENT#0 PLAYER_HAS_NUMBER_UNITS_DISTANCE_FROM_OBJECT#4 SELECT_OBJECT#1
    SET_UNIT_REFERENCE#1 SOUND_PLAY_NAMED#1 TEAM_ATTACK_NAMED#1 TEAM_FACE_NAMED#1
    TEAM_GARRISON_SPECIFIC_BUILDING#1 TEAM_GARRISON_SPECIFIC_BUILDING_INSTANTLY#1
    TEAM_GUARD_OBJECT#1 TEAM_USE_COMMANDBUTTON_ABILITY_ON_NAMED#2 TYPE_SIGHTED#0
    UNIT_AFFECT_OBJECT_PANEL_FLAGS#0 UNIT_CHANGE_OBJECT_STATUS#0 UNIT_FORCE_EMOTION#0
    UNIT_GAIN_LEVEL#0 UNIT_GIVE_EXPERIENCE_LEVEL#0 UNIT_GIVE_EXPERIENCE_POINTS#0 UNIT_GUARD_AREA#0
    UNIT_GUARD_AREA_FROM_POSITION#0 UNIT_GUARD_POSITION#0 UNIT_HAS_GAINED_LEVEL#0
    UNIT_HAS_OBJECT_STATUS#0 UNIT_HEALTH#0 UNIT_IDLE_FOR_FRAMECOUNT#0 UNIT_IS_AT_LEVEL#0
    UNIT_SET_EXPERIENCE_POINTS#0 UNIT_SET_MAX_LEVEL#0 UNIT_SET_MODELCONDITION#0
    UNIT_SET_MODELCONDITION_FOR_DURATION#0 UNIT_SET_TEAM#0 UNIT_SPAWN_NAMED_LOCATION_ORIENTATION#0
    UNIT_STAND_GROUND#0 UNIT_TELEPORT_TO_WAYPOINT#0 UNIT_THREAT_LEVEL#0 UNIT_USING_STANCE#0
    UPGRADE_NEAREST_WALL#0
  `,
  player: `
    AI_PLAYER_BUILD_UPGRADE#0 ALLOW_DISALLOW_ALL_BUILDINGS#0 ALLOW_DISALLOW_ONE_BUILDING#0
    ANY_HERO_REACHED_RANK#0 BUILT_BY_PLAYER#1 CAN_BUILD_AT_BASE#0 CAN_BUILD_OBJECTTYPE_AT_BASE#0
    CREATE_DELAYED_CARRYOVER_UNIT_AT_WAYPOINT#1 CREATE_UNIT_REVIVAL_ENTRY_AT_LEVEL#1
    CREATE_UNIT_REVIVAL_ENTRY_FROM_DELAYED_CARRYOVER_HERO#1 ENEMY_SIGHTED#2 ENEMY_SIGHTED_BY_TEAM#2
    FIND_HOME_BASE_OF_PLAYER#0 FIRE_SPECIAL_POWER_ON_NEAREST_OBJECTTYPE#0
    FIRE_SPECIAL_POWER_ON_NEAREST_OBJECTTYPE_BY_PLAYER#0
    FIRE_SPECIAL_POWER_ON_NEAREST_OBJECTTYPE_BY_PLAYER#4 FIRE_SPECIAL_POWER_ON_TEAM#0
    GIVE_PLAYER_UPGRADE#0 HAS_DELAYED_CARRYOVER_UNIT_OF_TYPE#1
    IS_NUM_OF_UNITS_BELONGING_TO_PLAYER_NEAR_EVA_EVENT_LAST_PLAYED_LOCATION_COMPARISON_INT#0
    MAP_REVEAL_ALL#0 MAP_REVEAL_ALL_PERM#0 MAP_REVEAL_ALL_UNDO_PERM#0 MAP_REVEAL_AT_WAYPOINT#2
    MAP_REVEAL_IN_TRIGGER#1 MAP_REVEAL_PERMANENTLY_AT_WAYPOINT#2
    MAP_REVEAL_PERMANENTLY_IN_TRIGGER#1 MAP_SHROUD_ALL#0 MAP_SHROUD_AT_WAYPOINT#2
    NAMED_ATTACKED_BY_PLAYER#1 NAMED_BASE_UNPACKABLE_FOR_PLAYER#1 NAMED_DISCOVERED#1
    NAMED_OWNED_BY_PLAYER#1 NAMED_TRANSFER_OWNERSHIP_PLAYER#1 OVERRIDE_PLAYER_COMMAND_POINTS#0
    PLAYER_ACQUIRED_SCIENCE#0 PLAYER_ALL_DESTROYED#0 PLAYER_BUILT_UPGRADE#0
    PLAYER_CAN_PURCHASE_SCIENCE#0 PLAYER_DESTROYED_N_BUILDINGS_PLAYER#0
    PLAYER_DESTROYED_N_BUILDINGS_PLAYER#2 PLAYER_DISABLE_BASE_CONSTRUCTION#0
    PLAYER_DISABLE_UNIT_CONSTRUCTION#0 PLAYER_ENABLE_BASE_CONSTRUCTION#0 PLAYER_ENABLE_FACTORIES#0
    PLAYER_ENABLE_UNIT_CONSTRUCTION#0 PLAYER_FIRE_SPECIAL_POWER_AT_WAYPOINT#0
    PLAYER_FORCE_EMOTION#0 PLAYER_GIVE_MONEY#0 PLAYER_GRANT_SCIENCE#0
    PLAYER_HAS_COMPARISON_UNIT_TYPE_IN_TRIGGER_AREA#0
    PLAYER_HAS_COMPARISON_UNIT_TYPE_IN_TRIGGER_AREA_COMPLETELY_BUILT#0 PLAYER_HAS_CREDITS#2
    PLAYER_HAS_KILLED_TYPE_UNITS#0 PLAYER_HAS_NUMBER_OBJECTS_WITH_MODELCONDITION#0
    PLAYER_HAS_NUMBER_UNITS_DISTANCE_FROM_OBJECT#0 PLAYER_HAS_NUM_UNITS_WITH_UPGRADE#0
    PLAYER_HAS_N_OR_FEWER_BASES#0 PLAYER_HAS_OBJECT_COMPARISON#0 PLAYER_HAS_OBJECT_OF_VETERANCY#0
    PLAYER_HAS_REACHED_LEVEL_CAP#0 PLAYER_HAS_SCIENCEPURCHASEPOINTS#0 PLAYER_HUNT#0 PLAYER_KILL#0
    PLAYER_LOST_OBJECT_TYPE#0 PLAYER_PURCHASE_SCIENCE#0 PLAYER_RELATES_PLAYER#0
    PLAYER_RELATES_PLAYER#1 PLAYER_SCIENCE_AVAILABILITY#0 PLAYER_SELL_EVERYTHING#0
    PLAYER_SET_MAX_SPELLPOINTS#0 PLAYER_SET_MONEY#0 PLAYER_SET_OVERRIDE_RELATION_TO_TEAM#0
    PLAYER_SET_RANKLEVEL#0 PLAYER_TRANSFER_OWNERSHIP_PLAYER#0 PLAYER_TRANSFER_OWNERSHIP_PLAYER#1
    PLAYER_TRIGGERED_SPECIAL_POWER#0 SELECT_OBJECT#0 SET_BASE_CONSTRUCTION_SPEED#0
    SET_PLAYER_COMMAND_POINTS_AVAILABLE_TO_COUNTER#0 SET_PLAYER_COMMAND_POINTS_TOTAL_TO_COUNTER#0
    SET_PLAYER_COMMAND_POINTS_USED_TO_COUNTER#0 SET_PLAYER_KILLS_OF_TYPE_TO_COUNTER#0
    SET_PLAYER_MONEY_TO_COUNTER#0 SET_PLAYER_OWNERSHIP_OF_TYPE_COUNTER#1
    SET_PLAYER_OWNERSHIP_OF_TYPE_COUNTER_INCLUDE_DEAD#1
    SET_REF_TO_NEREST_TEAM_OF_TYPE_OWNED_BY_PLAYER#1
    SET_REF_TO_NEREST_TEAM_OF_UNNAMED_TYPE_OWNED_BY_PLAYER#1 SKIRMISH_COMMAND_BUTTON_READY_ALL#0
    SKIRMISH_COMMAND_BUTTON_READY_PARTIAL#0 SKIRMISH_FIRE_SPECIAL_POWER_AT_MOST_COST#0
    SKIRMISH_PLAYER_FACTION#0 SKIRMISH_PLAYER_HAS_BEEN_ATTACKED_BY_PLAYER#0
    SKIRMISH_PLAYER_HAS_BEEN_ATTACKED_BY_PLAYER#1 SKIRMISH_PLAYER_HAS_COMPARISON_GARRISONED#0
    SKIRMISH_PLAYER_HAS_UNITS_IN_AREA#0 SKIRMISH_PLAYER_IS_OUTSIDE_AREA#0
    SKIRMISH_SPECIAL_POWER_READY#0 SKIRMISH_VALUE_IN_AREA#0 START_POSITION_IS#0
    TEAM_ATTACKED_BY_PLAYER#1 TEAM_DISCOVERED#1
    TEAM_MOVE_TO_NEAREST_OBJECT_OF_TYPE_OWNED_BY_PLAYER#2 TEAM_SET_OVERRIDE_RELATION_TO_PLAYER#1
    TEAM_TRANSFER_TO_PLAYER#1 TOGGLE_AUTO_BUILD#0 TYPE_SIGHTED#2
  `,
  path: `
    MOVE_CAMERA_ALONG_SPLINE_PATH#0 NAMED_ATTACK_FOLLOW_WAYPOINTS#1 NAMED_FOLLOW_WAYPOINTS#1
    NAMED_FOLLOW_WAYPOINTS_EXACT#1 TEAM_ATTACK_MOVE_FOLLOW_WAYPOINTS#1 TEAM_FOLLOW_WAYPOINTS#1
    TEAM_FOLLOW_WAYPOINTS_EXACT#1 TEAM_PANIC#1 TEAM_REACHED_WAYPOINTS_END#1 TEAM_WANDER#1
  `,
};

const FALLBACK_KINDS: Readonly<Record<number, ScriptNameKind>> = { 3: 'team', 7: 'waypoint', 9: 'area', 11: 'player', 14: 'unit', 24: 'path' };

const PARAMETER_KINDS: ReadonlyMap<string, ReadonlyMap<number, ScriptNameKind>> = (() => {
  const calls = new Map<string, Map<number, ScriptNameKind>>();

  for (const [kind, list] of Object.entries(NAMED_PARAMETERS) as [ScriptNameKind, string][]) {
    if (kind === 'player') {
      continue;
    }
    for (const token of list.split(/\s+/).filter(Boolean)) {
      const [name, index] = token.split('#');
      const call = calls.get(name) ?? calls.set(name, new Map()).get(name)!;

      call.set(Number(index), kind);
    }
  }
  return calls;
})();

const PLAYER_PLACES: ReadonlySet<string> = new Set(NAMED_PARAMETERS.player.split(/\s+/).filter(Boolean));

export const getParameterKind = (call: string, index: number, type: number): ScriptNameKind | undefined => {
  const name = call.toUpperCase();

  if (PLAYER_PLACES.has(`${name}#${index}`)) {
    return 'player';
  }

  const known = PARAMETER_KINDS.get(name);

  return known ? known.get(index) : FALLBACK_KINDS[type];
};

export interface ScriptParameterSite {
  type: number;
  text: string;
  shown: string;
  span: [number, number] | undefined;
}

export interface ScriptCallSite {
  path: number[];
  script: string;
  part: ScriptCallPart;
  name: string;
  parameters: ScriptParameterSite[];
}

export interface ScriptCalls {
  calls: ScriptCallSite[];
  problems: string[];
}

const MAX_SCRIPT_DEPTH = 64;

const COORD3D = 16;

const MAX_PROBLEMS = 20;

const CALL_TRAILERS: Readonly<Record<string, Readonly<Record<number, number>>>> = {
  Condition: { 4: 0, 5: 8, 6: 8 },
  ScriptAction: { 2: 0, 3: 4 },
  ScriptActionFalse: { 2: 0, 3: 4 },
};
const NODE_VERSIONS: Readonly<Record<string, readonly number[]>> = {
  PlayerScriptsList: [1, 5, 6],
  ScriptList: [1],
  ScriptGroup: [2, 3],
  Script: [2, 3, 4],
  OrCondition: [1, 2],
};

const createReader = (body: Uint8Array, chunk: MapChunk): ByteReader =>
  createByteReader(body, true, {
    start: chunk.start,
    end: chunk.end,
    describeOverrun: (offset) => l10n.t('{0} at {1} ends early at {2}', chunk.name, chunk.header, offset),
  });

const formatNumber = (value: number, places: number) => String(Math.round(value * 10 ** places) / 10 ** places);

const readCall = (map: MapFile, chunk: MapChunk): Pick<ScriptCallSite, 'name' | 'parameters'> => {
  const trailer = CALL_TRAILERS[chunk.name]?.[chunk.version];

  if (trailer === undefined) {
    throw new Error(l10n.t('{0} version {1} is not one mint2 reads', chunk.name, chunk.version));
  }

  const reader = createReader(map.body, chunk);

  reader.i32();

  const key = reader.u32();

  if ((key & 255) !== 3) {
    throw new Error(l10n.t('{0} at {1} names its call oddly', chunk.name, chunk.header));
  }

  const name = map.names.get(key >>> 8) ?? `#${key >>> 8}`;
  const count = reader.i32();

  if (count < 0 || count * 4 > reader.remaining) {
    throw new Error(l10n.t('{0} parameters cannot fit in {1} at {2}', count, chunk.name, chunk.header));
  }

  const parameters = Array.from({ length: count }, (): ScriptParameterSite => {
    const type = reader.i32();

    if (type === COORD3D) {
      const values = [reader.f32(), reader.f32(), reader.f32()];

      return { type, text: '', shown: `(${values.map((value) => formatNumber(value, 1)).join(', ')})`, span: undefined };
    }

    const int = reader.i32();
    const real = reader.f32();
    const start = reader.offset;
    const text = decodeWindows1252(reader.bytes(reader.u16()));

    return {
      type,
      text,
      shown: text || (real ? formatNumber(real, 3) : String(int)),
      span: [start, reader.offset],
    };
  });

  if (reader.remaining !== trailer) {
    throw new Error(l10n.t('{0} at {1} holds {2} bytes after its parameters, not {3}', chunk.name, chunk.header, reader.remaining, trailer));
  }
  return { name, parameters };
};

export const listScriptCalls = (map: MapFile): ScriptCalls => {
  const calls: ScriptCallSite[] = [];
  const problems: string[] = [];
  let untold = 0;
  const tell = (problem: string) => {
    if (problems.length < MAX_PROBLEMS) {
      problems.push(problem);
    } else {
      untold++;
    }
  };
  const isKnown = (chunk: MapChunk) => {
    const isVersionKnown = NODE_VERSIONS[chunk.name]?.includes(chunk.version) ?? false;

    if (!isVersionKnown) {
      tell(l10n.t('{0} version {1} at {2} is not one mint2 reads', chunk.name, chunk.version, chunk.header));
    } else if (!chunk.children) {
      tell(l10n.t('{0} at {1} could not be read', chunk.name, chunk.header));
    }
    return isVersionKnown && !!chunk.children;
  };
  const addCall = (chunk: MapChunk, path: number[], script: string, part: ScriptCallPart) => {
    try {
      calls.push({ path, script, part, ...readCall(map, chunk) });
    } catch (error) {
      tell(describeError(error));
    }
  };
  const walkScript = (chunk: MapChunk, path: number[]) => {
    if (!isKnown(chunk)) {
      return;
    }

    const reader = createReader(map.body, chunk);
    const script = decodeWindows1252(reader.bytes(reader.u16()));

    for (const child of chunk.children!) {
      if (child.name === 'OrCondition') {
        if (isKnown(child)) {
          for (const condition of child.children!) {
            if (condition.name === 'Condition') {
              addCall(condition, path, script, 'condition');
            } else {
              tell(l10n.t('An OrCondition holds a {0}', condition.name));
            }
          }
        }
      } else if (child.name === 'ScriptAction' || child.name === 'ScriptActionFalse') {
        addCall(child, path, script, child.name === 'ScriptAction' ? 'action' : 'else');
      } else {
        tell(l10n.t('A Script holds a {0}', child.name));
      }
    }
  };
  const walkNodes = (chunks: readonly MapChunk[], path: number[], depth: number) => {
    let place = 0;

    for (const chunk of chunks) {
      if (chunk.name !== 'Script' && chunk.name !== 'ScriptGroup') {
        tell(l10n.t('A script list holds a {0}', chunk.name));
        continue;
      }

      const nodePath = [...path, place++];

      if (depth > MAX_SCRIPT_DEPTH) {
        tell(l10n.t('The scripts nest deeper than 64 groups'));
      } else if (chunk.name === 'Script') {
        walkScript(chunk, nodePath);
      } else if (isKnown(chunk)) {
        walkNodes(chunk.children!, nodePath, depth + 1);
      }
    }
  };
  const root = findChunk(map.chunks, 'PlayerScriptsList');

  if (root && isKnown(root)) {
    root.children!.forEach((list, slot) => {
      if (list.name !== 'ScriptList') {
        tell(l10n.t('PlayerScriptsList holds a {0}', list.name));
      } else if (isKnown(list)) {
        walkNodes(list.children!, [slot], 1);
      }
    });
  }
  if (untold) {
    problems.push(l10n.t('and {0} more', untold));
  }
  return { calls, problems };
};

interface ParameterName {
  name: string;
  owner?: string;
  prefix: string;
}

const splitParameterName = (kind: ScriptNameKind, text: string, side: string): ParameterName => {
  const slash = text.indexOf('/');

  if (kind === 'team') {
    return slash < 0 ? { name: text, owner: side, prefix: '' } : { name: text.slice(slash + 1), owner: text.slice(0, slash), prefix: text.slice(0, slash + 1) };
  }
  if (kind === 'unit' && slash >= 0) {
    return { name: text.slice(slash + 1), prefix: text.slice(0, slash + 1) };
  }
  return { name: text, prefix: '' };
};

const listSideNames = (map: MapFile): string[] =>
  map.sides.map((side) => {
    const value = side.entries.find((entry) => entry.key === 'playerName')?.value.value;

    return typeof value === 'string' ? value : '';
  });

export interface ScriptNameTarget {
  kind: ScriptNameKind;
  name: string;
  owner?: string;
}

const isNameOf = (target: ScriptNameTarget, kind: ScriptNameKind, named: Pick<ParameterName, 'name' | 'owner'>): boolean =>
  target.name !== '' &&
  target.kind === kind &&
  (kind === 'path' || kind === 'player' ? named.name.toLowerCase() === target.name.toLowerCase() : named.name === target.name) &&
  (kind !== 'team' || named.owner === (target.owner ?? ''));

export interface ScriptReference {
  kind: ScriptNameKind;
  name: string;
  owner?: string;
  path: number[];
  script: string;
  part: ScriptCallPart;
  call: string;
}

const formatCall = (call: ScriptCallSite): string =>
  `${call.name}${call.parameters.length ? `(${call.parameters.map((parameter) => parameter.shown).join(', ')})` : ''}`;

export const findScriptReferences = (map: MapFile): ScriptReference[] => {
  const sides = listSideNames(map);

  return listScriptCalls(map).calls.flatMap((call) => {
    const seen = new Set<string>();

    return call.parameters.flatMap((parameter, index): ScriptReference[] => {
      const kind = getParameterKind(call.name, index, parameter.type);

      if (!kind || !parameter.text) {
        return [];
      }

      const { name, owner } = splitParameterName(kind, parameter.text, sides[call.path[0]] ?? '');
      const key = `${kind}:${owner ?? ''}/${name}`;

      if (seen.has(key)) {
        return [];
      }
      seen.add(key);
      return [{ kind, name, ...(owner !== undefined ? { owner } : {}), path: call.path, script: call.script, part: call.part, call: formatCall(call) }];
    });
  });
};

export const listReferencesTo = (references: readonly ScriptReference[], wanted: readonly ScriptNameTarget[]): ScriptReference[] =>
  references.filter((reference) => wanted.some((target) => isNameOf(target, reference.kind, reference)));

export const countScripts = (references: readonly ScriptReference[]): number =>
  new Set(references.map((reference) => reference.path.join('/'))).size;

export interface ScriptRenameSite {
  start: number;
  end: number;
  text: string;
}

export const findRenameSites = (map: MapFile, target: ScriptNameTarget, to: string, toOwner?: string): ScriptRenameSite[] => {
  const { calls, problems } = listScriptCalls(map);
  const failed = problems[0] ?? map.problems.find((problem) => problem.startsWith('PlayerScriptsList'));

  if (failed) {
    throw new Error(l10n.t('The scripts could not be read whole, so the names in them are kept: {0}', failed));
  }

  const sides = listSideNames(map);

  return calls.flatMap((call) =>
    call.parameters.flatMap((parameter, index): ScriptRenameSite[] => {
      const kind = getParameterKind(call.name, index, parameter.type);

      if (!parameter.span || !kind) {
        return [];
      }

      const named = splitParameterName(kind, parameter.text, sides[call.path[0]] ?? '');

      const prefix = kind === 'team' && named.prefix && toOwner !== undefined ? `${toOwner}/` : named.prefix;

      return isNameOf(target, kind, named) ? [{ start: parameter.span[0], end: parameter.span[1], text: prefix + to }] : [];
    }),
  );
};
