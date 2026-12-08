import { l10n } from '../../core/l10n';
import { ROOT_CONTEXT } from '../../formats/ini/sageIniSchema';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';

const DESCRIPTIONS = new Map<string, string>(
  (
    [
      ['Object', l10n.t('A unit, hero, building or prop: its modules, looks, buttons and stats')],
      ['ChildObject', l10n.t('An object built on a parent, writing only what it changes')],
      ['ObjectReskin', l10n.t("An object with another's modules and a look of its own")],
      ['Weapon', l10n.t('What a unit attacks with: its range, rate of fire and the damage it deals')],
      ['Armor', l10n.t('How much of each kind of damage a unit takes')],
      ['Locomotor', l10n.t('How a unit moves: its speed, turning and the ground it walks on')],
      ['FXList', l10n.t('A list of effects played together: particles, sounds, light and shake')],
      ['FXParticleSystem', l10n.t('A particle effect such as fire, smoke or dust')],
      ['ObjectCreationList', l10n.t('Objects created at once, such as debris, a summon or a spawn')],
      ['Upgrade', l10n.t('Something bought or researched that units react to, such as forged blades')],
      ['Science', l10n.t('A power of the spell book or a rank a player unlocks')],
      ['SpecialPower', l10n.t('An ability or spell: its reload time and what it may target')],
      ['CommandButton', l10n.t('A button of the command bar: what it orders, its image and its text')],
      ['CommandSet', l10n.t('The buttons a unit or building shows, by slot')],
      ['CrateData', l10n.t('What a killed unit may leave behind, such as a treasure chest')],
      ['ModifierList', l10n.t('A set of bonuses or penalties to damage, armour, speed and more')],
      ['AudioEvent', l10n.t('A sound or voice line with its volume, limits and variations')],
      ['Multisound', l10n.t('Several sounds played as one')],
      ['DamageFX', l10n.t('The effects played where a unit is hit, by damage type')],
      ['ExperienceLevel', l10n.t('A level a unit reaches with experience, and what it gains there')],
      ['ExperienceScalarTable', l10n.t('How much experience units gain, by level')],
      ['PlayerTemplate', l10n.t('A faction players pick: its side, starting units and buildings')],
      ['MappedImage', l10n.t('A named part of a texture, such as a button image or a portrait')],
      ['DialogEvent', l10n.t('A voice line or speech played from a file')],
      ['MusicTrack', l10n.t('A piece of music the game plays')],
      ['StreamedSound', l10n.t('A long sound streamed from a file')],
      ['AmbientStream', l10n.t('A looping background sound of a place')],
      ['Rank', l10n.t('A rank of the spell book and the points it takes')],
      ['AutoResolveArmor', l10n.t('How a unit defends when the War of the Ring resolves a battle')],
      ['AutoResolveWeapon', l10n.t('How a unit attacks when the War of the Ring resolves a battle')],
      ['AutoResolveBody', l10n.t('How much a unit endures when the War of the Ring resolves a battle')],
      ['AutoResolveCombatChain', l10n.t('The order units fight in when the War of the Ring resolves a battle')],
      ['AutoResolveLeadership', l10n.t('How a hero boosts an army when the War of the Ring resolves a battle')],
      ['AutoResolveReinforcementSchedule', l10n.t('When reinforcements arrive in a War of the Ring battle')],
      ['AutoResolveHandicapLevel', l10n.t('A difficulty of the War of the Ring battles')],
      ['StanceTemplate', l10n.t('The stances a unit switches between and what each changes')],
      ['MouseCursor', l10n.t('A mouse pointer and the image it shows')],
      ['Video', l10n.t('A movie the game plays, by its file')],
      ['Terrain', l10n.t('A ground texture maps are painted with')],
      ['Road', l10n.t('A road maps are drawn with')],
      ['Bridge', l10n.t('A bridge maps place over water')],
      ['NewEvaEvent', l10n.t('An announcement the game speaks to a player')],
      ['EmotionNugget', l10n.t('How units react to what they see, such as fear')],
      ['CrowdResponse', l10n.t('What a crowd of units says, by how many there are')],
      ['LivingWorldObject', l10n.t('An object drawn on the War of the Ring map')],
      ['WeatherData', l10n.t('A weather: its sky, light and particles')],
    ] as const
  ).map(([keyword, description]) => [keyword.toLowerCase(), description]),
);

const FILES = new Map<string, string>(
  (
    [
      ['AIBase', 'data/ini/default/skirmishaidata.ini'],
      ['AIData', 'data/ini/ai.ini'],
      ['AIDozerAssignment', 'data/ini/default/skirmishaidata.ini'],
      ['Animation', 'data/ini/animation2d.ini'],
      ['ArmyDefinition', 'data/ini/default/skirmishaidata.ini'],
      ['AudioLOD', 'data/ini/gamelod.ini'],
      ['AudioSettings', 'data/ini/audiosettings.ini'],
      ['BannerType', 'data/ini/bannerui.ini'],
      ['ButtonSet', 'data/ini/default/buttonsets.ini'],
      ['CloudEffect', 'data/ini/environment.ini'],
      ['CommandMap', 'data/ini/commandmap.ini'],
      ['ControlBarResizer', 'data/ini/controlbarresizer.ini'],
      ['ControlBarScheme', 'data/ini/controlbarscheme.ini'],
      ['DebugCommandMap', 'data/ini/commandmapdebug.ini'],
      ['DynamicGameLOD', 'data/ini/gamelod.ini'],
      ['FactionVictoryData', 'data/ini/victorysystem.ini'],
      ['FireEffect', 'data/ini/environment.ini'],
      ['FontDefaultSettings', 'data/ini/fontsettings.ini'],
      ['FontSubstitution', 'data/ini/fontsubstitution.ini'],
      ['FormationAssistant', 'data/ini/formationassistant.ini'],
      ['GameData', 'data/ini/gamedata.ini'],
      ['GlowEffect', 'data/ini/environment.ini'],
      ['HeaderTemplate', 'headertemplate.ini'],
      ['InGameUI', 'data/ini/ingameui.ini'],
      ['LargeGroupAudioMap', 'data/ini/largegroupaudio.ini'],
      ['LargeGroupAudioUnusedKnownKeys', 'data/ini/largegroupaudio.ini'],
      ['LightPointLevel', 'data/ini/lightpoints.ini'],
      ['LinearCampaign', 'data/ini/linearcampaign.ini'],
      ['LivingWorldAITemplate', 'data/ini/livingworldaitemplate.ini'],
      ['LivingWorldAnimObject', 'data/ini/livingworld.ini'],
      ['LivingWorldBuildPlotIcon', 'data/ini/livingworldbuildploticons.ini'],
      ['LivingWorldBuilding', 'data/ini/livingworldbuildings.ini'],
      ['LivingWorldBuildingIcon', 'data/ini/livingworldbuildingicons.ini'],
      ['LivingWorldMapInfo', 'data/ini/livingworld.ini'],
      ['LivingWorldPlayerTemplate', 'data/ini/livingworldplayers.ini'],
      ['LivingWorldRegionEffects', 'data/ini/livingworldregioneffects.ini'],
      ['LivingWorldSound', 'data/ini/livingworld.ini'],
      ['LoadSubsystem', 'data/ini/default/subsystemlegend.ini'],
      ['MeshNameMatches', 'data/ini/meshinstancingmanager.ini'],
      ['MiscAudio', 'data/ini/miscaudio.ini'],
      ['MiscEvaData', 'data/ini/eva.ini'],
      ['Mouse', 'data/ini/mouse.ini'],
      ['MultiplayerColor', 'data/ini/multiplayer.ini'],
      ['MultiplayerSettings', 'data/ini/multiplayer.ini'],
      ['OnlineChatColors', 'data/ini/multiplayer.ini'],
      ['OptionGroup', 'data/ini/optionregistry.ini'],
      ['PlayerAIType', 'data/ini/playeraitypes.ini'],
      ['PredefinedEvaEvent', 'data/ini/eva.ini'],
      ['RegionCampain', 'data/ini/livingworldregions.ini'],
      ['RingEffect', 'data/ini/environment.ini'],
      ['ScoredKillEvaAnnouncer', 'data/ini/scoredkillevaannouncer.ini'],
      ['ShadowMap', 'data/ini/environment.ini'],
      ['ShellMenuScheme', 'data/ini/shellmenuscheme.ini'],
      ['SkirmishAIData', 'data/ini/default/skirmishaidata.ini'],
      ['SkyboxTextureSet', 'data/ini/environment.ini'],
      ['StaticGameLOD', 'data/ini/gamelod.ini'],
      ['VictorySystemData', 'data/ini/victorysystem.ini'],
      ['WaterSet', 'data/ini/water.ini'],
      ['WaterTextureList', 'data/ini/watertextures.ini'],
      ['WaterTransparency', 'data/ini/water.ini'],
      ['Weather', 'data/ini/weather.ini'],
      ['WebpageURL', 'data/ini/webpages.ini'],
      ['WindowTransition', 'data/ini/windowtransitions.ini'],
    ] as const
  ).map(([keyword, file]) => [keyword.toLowerCase(), file]),
);

export const describeDefinitionKind = (keyword: string): string => {
  const key = keyword.toLowerCase();
  const file = FILES.get(key);

  return (
    DESCRIPTIONS.get(key) ??
    (file ? l10n.t('A {0} block, as the game keeps them in {1}', keyword, file) : l10n.t('A {0} block; the inspector fills in its fields', keyword))
  );
};

export const isCommonDefinitionKind = (keyword: string): boolean => DESCRIPTIONS.has(keyword.toLowerCase());

export const listDefinitionKinds = (schema: Pick<SageIniSchema, 'getContextKeywords'>): string[] =>
  schema
    .getContextKeywords(ROOT_CONTEXT)
    .filter((keyword) => keyword.kind === 'block')
    .map((keyword) => keyword.name)
    .sort((a, b) => a.localeCompare(b));

export const listCreatableKinds = (
  schema: Pick<SageIniSchema, 'getContextKeywords'>,
  countDefinitions: (namespace: string) => number,
): string[] => {
  const kinds = listDefinitionKinds(schema);
  const named = kinds.filter((kind) => countDefinitions(kind) > 0);

  return named.length ? named : kinds;
};