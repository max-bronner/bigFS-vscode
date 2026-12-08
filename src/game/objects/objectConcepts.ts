import { l10n } from '../../core/l10n';
import type { GraphNode, GraphRow, ObjectGraph } from './objectGraph';
import { listNodeRows } from './objectGraph';

export type ObjectConcept =
  | 'combat'
  | 'defence'
  | 'movement'
  | 'abilities'
  | 'upgrades'
  | 'look'
  | 'sounds'
  | 'text'
  | 'spawns';

export const OBJECT_CONCEPTS: readonly { concept: ObjectConcept; label: string }[] = [
  { concept: 'combat', label: l10n.t('Combat') },
  { concept: 'defence', label: l10n.t('Defence') },
  { concept: 'movement', label: l10n.t('Movement') },
  { concept: 'abilities', label: l10n.t('Abilities') },
  { concept: 'upgrades', label: l10n.t('Upgrades') },
  { concept: 'look', label: l10n.t('Look') },
  { concept: 'sounds', label: l10n.t('Sounds') },
  { concept: 'text', label: l10n.t('Text') },
  { concept: 'spawns', label: l10n.t('Produces') },
];

const entries = (concept: ObjectConcept, names: string): [string, ObjectConcept][] =>
  names.split(/\s+/).filter(Boolean).map((name) => [name.toLowerCase(), concept]);

const MODULE_CONCEPTS = new Map<string, ObjectConcept>([
  ...entries(
    'combat',
    `AimWeaponBehavior BezierProjectileBehavior DamageFieldUpdate DualWeaponBehavior FireWeaponUpdate
     FireWeaponWhenDeadBehavior LockWeaponCreate ProjectileStreamUpdate ThreatFinderUpdate StancesBehavior
     BloodthirstyUpdate`,
  ),
  ...entries(
    'defence',
    `ActiveBody DelayedDeathBody DetachableRiderBody HighlanderBody ImmortalBody InactiveBody
     PorcupineFormationBodyModule RespawnBody StructureBody SymbioticStructuresBody AutoHealBehavior
     HitReactionBehavior SlowDeathBehavior ShipSlowDeathBehavior ClearanceTestingSlowDeathBehavior DestroyDie
     HeroDie KeepObjectDie RefundDie UpgradeDie PoisonedBehavior FlammableUpdate StealthDetectorUpdate
     StealthUpdate InvisibilityUpdate EvacuateDamage TransitionDamageFX StructureCollapseUpdate
     StructureToppleUpdate ToppleUpdate`,
  ),
  ...entries(
    'movement',
    `AIUpdateInterface AnimalAIUpdate DeployStyleAIUpdate FoundationAIUpdate GiantBirdAIUpdate HordeAIUpdate
     HordeWorkerAIUpdate SiegeAIUpdate WorkerAIUpdate AIGateUpdate PhysicsBehavior SquishCollide
     HordeMemberCollide AODCrushCollide RunOffMapBehavior`,
  ),
  ...entries(
    'abilities',
    `ActivateModuleSpecialPower AISpecialPowerUpdate ArrowStormUpdate AutoAbilityBehavior CloudBreakSpecialPower
     CommandButtonHuntUpdate CurseSpecialPower DeflectSpecialPower DevastateSpecialPower DominateEnemySpecialPower
     ElvenWoodSpecialPower FellBeastSwoopPower FlingPassengerSpecialAbilityUpdate FreezingRainSpecialPower
     GrabPassengerSpecialPower HeroModeSpecialAbilityUpdate HordeDispatchSpecialPower InvisibilitySpecialPower
     LevelGrantSpecialPower ManTheWallsSpecialPower ModelConditionSpecialAbilityUpdate OCLSpecialPower
     PartTheHeavensUpdate PlayerHealSpecialPower PlayerUpgradeSpecialPower RepairSpecialPower RousingSpeechUpdate
     ScavengerSpecialPower SiegeDeployHordeSpecialPower SiegeDeploySpecialPower SpecialAbilityUpdate
     SpecialDisguiseUpdate SpecialEnemySenseUpdate SpecialPowerModule SpecialPowerTimerRefreshSpecialPower
     SplitHordeSpecialPower StopSpecialPower StoreObjectsSpecialPower StrafeAreaUpdate
     SummonReplacementSpecialAbilityUpdate TeleportSpecialAbilityUpdate TeleportToCasterSpecialPower
     ToggleDeploySpecialAbilityUpdate ToggleHiddenSpecialAbilityUpdate ToggleMountedSpecialAbilityUpdate
     UnleashSpecialPower UntamedAllegianceSpecialPower WeaponChangeSpecialPowerModule
     WeaponFireSpecialAbilityUpdate WeaponModeSpecialPowerUpdate RadiateFearUpdate AttributeModifierAuraUpdate
     PassiveAreaEffectBehavior WoundArrowUpdate GloriousChargeUpdate`,
  ),
  ...entries(
    'upgrades',
    `AllowBannerSpawnUpgrade ArmorUpgrade AttributeModifierUpgrade AudioLoopUpgrade BaseUpgrade
     BuildableHeroListUpgrade CastleUpgrade CommandPointsUpgrade CommandSetUpgrade CostModifierUpgrade
     DoCommandUpgrade GeometryUpgrade LevelUpUpgrade LocomotorSetUpgrade ModelConditionUpgrade
     ObjectCreationUpgrade RemoveUpgradeUpgrade ReplaceSelfUpgrade SpellRechargeModifierUpgrade StatusBitsUpgrade
     SubObjectsUpgrade TooltipUpgrade UnpauseSpecialPowerUpgrade WeaponSetUpgrade GrantUpgradeCreate
     InheritUpgradeCreate GiveUpgradeUpdate ExperienceLevelCreate`,
  ),
  ...entries(
    'look',
    `ButterflyDraw DefaultDraw GpuDraw LightningDraw QuadDraw RenderObjectDraw StreakDraw W3DBuffDraw
     W3DDebrisDraw W3DDefaultDraw W3DFloorDraw W3DHordeModelDraw W3DLightDraw W3DProjectileStreamDraw W3DPropDraw
     W3DSailModelDraw W3DScriptedModelDraw W3DStreakDraw W3DTankDraw W3DTreeDraw W3DTruckDraw W3DDependencyModelDraw
     W3DOverlordTankDraw W3DLaserDraw W3DRopeDraw W3DSupplyDraw W3DTracerDraw W3DModelDraw BeaconClientUpdate
     LaserUpdate RadarMarkerClientUpdate SwayClientUpdate FXListDie FadeAndDieOrnamentUpdate`,
  ),
  ...entries(
    'sounds',
    `AnimationSoundClientBehavior ModelConditionAudioLoopClientBehavior ModelConditionSoundSelectorClientBehavior
     RandomSoundSelectorClientBehavior UpgradeSoundSelectorClientBehavior LargeGroupAudioUpdate
     AnnounceBirthAndDeathBehavior EvaAnnounceClientCreate`,
  ),
  ...entries(
    'spawns',
    `CreateObjectDie DamageFilteredCreateObjectDie OCLUpdate SpawnBehavior SpawnUnitBehavior ProductionUpdate
     QueueProductionExitUpdate SpawnPointProductionExitUpdate SupplyCenterProductionExitUpdate HordeContain
     AODHordeContain CitadelSlaughterHordeContain HorseHordeContain HordeGarrisonContain HordeTransportContain
     ProductionQueueHordeContain SlaughterHordeContain TransportContain TunnelContain SiegeEngineContain
     RespawnUpdate SlavedUpdate SlaveWatcherBehavior ReplaceObjectUpdate RubbleRiseUpdate BannerCarrierUpdate`,
  ),
]);

const BLOCK_CONCEPTS = new Map<string, ObjectConcept>([
  ...entries('combat', 'WeaponSet'),
  ...entries('defence', 'ArmorSet'),
  ...entries('movement', 'LocomotorSet'),
  ...entries('sounds', 'UnitSpecificSounds UnitSpecificFX'),
  ...entries('look', 'Draw ClientUpdate ClientBehavior'),
  ...entries('defence', 'Body'),
]);

const NAMESPACE_CONCEPTS = new Map<string, ObjectConcept>([
  ...entries('combat', 'Weapon DamageFX'),
  ...entries('defence', 'Armor'),
  ...entries('movement', 'Locomotor'),
  ...entries('abilities', 'SpecialPower CommandButton CommandSet ModifierList'),
  ...entries('upgrades', 'Upgrade Science'),
  ...entries('look', 'FXList FXParticleSystem ParticleSystem MappedImage Model'),
  ...entries('sounds', 'AudioEvent DialogEvent MusicTrack MultisoundSoundBankNugget'),
  ...entries('spawns', 'ObjectCreationList'),
]);

const FIELD_CONCEPTS = new Map<string, ObjectConcept>([
  ...entries('text', 'DisplayName Description RecruitText ReviveText Hotkey EditorName'),
  ...entries('look', 'SelectPortrait ButtonImage Scale Shadow ShadowSizeX ShadowSizeY ShadowTexture'),
  ...entries('abilities', 'CommandSet'),
  ...entries('combat', 'VisionRange ShroudClearingRange CrushableLevel CrusherLevel'),
]);

const SOUND_FIELD = /^(voice|sound)/i;

const namesSpecialPower = (rows: readonly GraphRow[]) =>
  rows.some((row) => row.ports.some((port) => port.namespaces.some((namespace) => namespace.toLowerCase() === 'specialpower')));

const waitsForUpgrade = (rows: readonly GraphRow[]) => rows.some((row) => row.keyword.toLowerCase() === 'triggeredby');

export const findModuleConcept = (moduleType: string): ObjectConcept | undefined => MODULE_CONCEPTS.get(moduleType.toLowerCase());

export const findBlockConcept = (keyword: string): ObjectConcept | undefined => BLOCK_CONCEPTS.get(keyword.toLowerCase());

export const findFieldConcept = (keyword: string): ObjectConcept | undefined =>
  FIELD_CONCEPTS.get(keyword.toLowerCase()) ?? (SOUND_FIELD.test(keyword) ? 'sounds' : undefined);

export const findOwnConcept = (node: GraphNode): ObjectConcept | undefined => {
  if (node.kind === 'module') {
    const rows = listNodeRows(node);

    return (
      MODULE_CONCEPTS.get((node.moduleType ?? '').toLowerCase()) ??
      (namesSpecialPower(rows) ? 'abilities' : waitsForUpgrade(rows) ? 'upgrades' : undefined) ??
      BLOCK_CONCEPTS.get(node.keyword.toLowerCase())
    );
  }
  if (node.kind === 'file') {
    return node.file?.kind === 'model' ? 'look' : undefined;
  }
  if (node.kind === 'definition' || node.kind === 'missing') {
    return NAMESPACE_CONCEPTS.get((node.namespace ?? node.keyword).toLowerCase());
  }
  return undefined;
};

export const assignConcepts = (graph: ObjectGraph): Map<string, ObjectConcept> => {
  const concepts = new Map<string, ObjectConcept>();
  const named = new Map<string, { to: string; keyword: string }[]>();
  const owners = new Map<string, { node: string; keyword: string }>();

  for (const node of graph.nodes) {
    const own = findOwnConcept(node);

    if (own) {
      concepts.set(node.id, own);
    }
    for (const row of listNodeRows(node)) {
      for (const port of row.ports) {
        owners.set(port.id, { node: node.id, keyword: row.keyword });
      }
    }
    for (const slot of node.slots) {
      owners.set(slot.id, { node: node.id, keyword: slot.keyword });
    }
  }
  for (const wire of graph.wires) {
    const owner = owners.get(wire.from);

    if (owner) {
      const targets = named.get(owner.node);

      if (targets) {
        targets.push({ to: wire.to, keyword: owner.keyword });
      } else {
        named.set(owner.node, [{ to: wire.to, keyword: owner.keyword }]);
      }
    }
  }

  const object = graph.nodes.find((node) => node.kind === 'object');
  const queue = object ? [object.id] : [];
  const seen = new Set(queue);

  for (let at = 0; at < queue.length; at++) {
    const from = queue[at];

    for (const { to, keyword } of named.get(from) ?? []) {
      const concept = from === object?.id ? findFieldConcept(keyword) : concepts.get(from);

      if (concept && !concepts.has(to)) {
        concepts.set(to, concept);
      }
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return concepts;
};

export const keepConcepts = (graph: ObjectGraph, chosen: ReadonlySet<ObjectConcept>): ObjectGraph => {
  if (!chosen.size) {
    return graph;
  }

  const concepts = assignConcepts(graph);
  const nodes = graph.nodes.filter((node) => node.kind === 'object' || chosen.has(concepts.get(node.id)!));
  const ids = new Set(nodes.map((node) => node.id));
  const owners = new Map(
    graph.nodes.flatMap((node) => [
      ...listNodeRows(node).flatMap((row) => row.ports.map((port) => [port.id, node.id] as const)),
      ...node.slots.map((slot) => [slot.id, node.id] as const),
    ]),
  );

  return { ...graph, nodes, wires: graph.wires.filter((wire) => ids.has(owners.get(wire.from)!) && ids.has(wire.to)) };
};
