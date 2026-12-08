import { OBJECT_CONCEPTS, assignConcepts, findFieldConcept, findModuleConcept } from './objectConcepts';
import type { ObjectConcept } from './objectConcepts';
import { NO_FACTS } from './objectFacts';
import type { MacroFact, OverviewFacts, WeaponFact } from './objectFacts';
import { describeCondition, describeConditions, describeName, findGraphFrames } from './objectFrames';
import type { GraphInput, GraphNode, GraphRow, GraphSection, ObjectGraph } from './objectGraph';
import { getDefinitionNodeId, listNodeRows, listNodeSections } from './objectGraph';
import { findModulePurpose } from './modulePurposes';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';

export type ValueOrigin = 'own' | 'inherited';

export interface OverviewValue {
  node: string;
  line: number;
  keyword: string;
  value: string;
  shown: string;
  writtenAs?: string;
  input: GraphInput;
  origin: ValueOrigin;
  owner: string;
  isReadOnly: boolean;
  isTopField: boolean;
  macro?: MacroFact;
  changedBy?: string[];
}

export type OverviewPart = { text: string; title?: string } | { value: OverviewValue; unit?: string };

export interface OverviewLink {
  node: string;
  line?: number;
}

export interface OverviewLine {
  label?: string;
  labelTitle?: string;
  parts: OverviewPart[];
  link?: OverviewLink;
}

export interface OverviewCard {
  key: ObjectConcept | 'recruiting' | 'members';
  concept?: ObjectConcept;
  label: string;
  lines: OverviewLine[];
  isEmpty?: boolean;
  nodeCount: number;
  tag?: string;
}

export interface OverviewLineage {
  keyword: string;
  parent: string;
  parentNode?: string;
  overrides: number;
}

const toKey = (text: string) => text.toLowerCase();

const findRow = (node: GraphNode | undefined, keyword: string): GraphRow | undefined =>
  node && listNodeRows(node).find((row) => toKey(row.keyword) === toKey(keyword) && !row.isHeader);

export const readOverviewValue = (node: GraphNode, row: GraphRow, facts: OverviewFacts, origin: ValueOrigin): OverviewValue => {
  const written = row.value.trim();
  const shown = facts.texts[toKey(written)] ?? row.resolved ?? written;

  return {
    node: node.id,
    line: row.line,
    keyword: row.keyword,
    value: row.value,
    shown,
    writtenAs: shown !== written ? written : undefined,
    input: row.input,
    origin,
    owner: node.title,
    isReadOnly: node.place?.isReadOnly ?? true,
    isTopField: node.rows.includes(row),
    macro: facts.macros[toKey(written)],
  };
};

export const listParents = (graph: Pick<ObjectGraph, 'nodes'>, from: GraphNode = graph.nodes[0]): GraphNode[] => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const parents: GraphNode[] = [];

  for (let node = from; node; ) {
    const parent = byId.get(node.rows.find((row) => row.isHeader)?.ports[0]?.target ?? '');

    if (!parent || parent === from || parents.includes(parent)) {
      break;
    }
    parents.push(parent);
    node = parent;
  }
  return parents;
};

const MODULE_KEYWORDS = new Set(['behavior', 'draw', 'body', 'clientupdate', 'clientbehavior']);

const MODULE_WRAPPERS = new Set(['addmodule', 'inheritablemodule']);

interface UnitBlock {
  node: GraphNode;
  keyword: string;
  moduleType?: string;
  moduleTag?: string;
  rows: GraphRow[];
  sections: GraphSection[];
  line: number;
}

interface OwnBlocks {
  blocks: UnitBlock[];
  dropped: string[];
}

const readRemovals = (node: GraphNode) =>
  node.rows.filter((row) => toKey(row.keyword) === 'removemodule').map((row) => row.value.trim().split(/\s+/)[0]);

const readSectionBlocks = (node: GraphNode): OwnBlocks => {
  const blocks: UnitBlock[] = [];
  const dropped = readRemovals(node);
  const toBlock = (section: GraphSection): UnitBlock => {
    const [moduleType, moduleTag] = MODULE_KEYWORDS.has(toKey(section.keyword)) ? (section.name ?? '').split(/\s+/) : [];

    return { node, keyword: section.keyword, moduleType, moduleTag, rows: section.rows, sections: section.sections, line: section.line };
  };

  for (const section of node.sections) {
    const keyword = toKey(section.keyword);

    if (keyword === 'replacemodule') {
      dropped.push((section.name ?? '').split(/\s+/)[0]);
    }
    blocks.push(...(MODULE_WRAPPERS.has(keyword) || keyword === 'replacemodule' ? section.sections : [section]).map(toBlock));
  }
  return { blocks, dropped };
};

const readModuleBlocks = (graph: ObjectGraph): OwnBlocks => ({
  blocks: graph.nodes
    .filter((node) => node.kind === 'module')
    .map((node) => ({
      node,
      keyword: node.keyword,
      moduleType: node.moduleType,
      moduleTag: node.moduleTag,
      rows: node.rows,
      sections: node.sections,
      line: node.place?.line ?? 0,
    })),
  dropped: [
    ...readRemovals(graph.nodes[0]),
    ...graph.nodes.flatMap((node) => (toKey(node.wrapper?.keyword ?? '') === 'replacemodule' ? [(node.wrapper!.name ?? '').split(/\s+/)[0]] : [])),
  ],
});

const composeBlocks = (lineage: readonly OwnBlocks[]): UnitBlock[] => {
  let blocks: UnitBlock[] = [];

  lineage.forEach((own, depth) => {
    if (depth === 0) {
      blocks = [...own.blocks];
      return;
    }

    const dropped = new Set(own.dropped.map(toKey));
    const cleared = new Set<string>();
    const isListOf = (key: string) => (each: UnitBlock) => !each.moduleTag && toKey(each.keyword) === key;

    blocks = blocks.filter((block) => !block.moduleTag || !dropped.has(toKey(block.moduleTag)));
    for (const block of own.blocks) {
      const key = toKey(block.keyword);
      const sameTag = block.moduleTag ? blocks.findIndex((each) => toKey(each.moduleTag ?? '') === toKey(block.moduleTag!)) : -1;
      const replaced = sameTag >= 0 || key !== 'body' ? sameTag : blocks.findIndex((each) => toKey(each.keyword) === 'body');

      if (replaced >= 0) {
        blocks[replaced] = block;
      } else if (!block.moduleTag && !cleared.has(key) && blocks.some(isListOf(key))) {
        const at = blocks.findIndex(isListOf(key));

        blocks = blocks.filter((each) => !isListOf(key)(each));
        blocks.splice(at, 0, block);
      } else {
        blocks.push(block);
      }
      if (!block.moduleTag) {
        cleared.add(key);
      }
    }
  });
  return blocks;
};

const findBlockRow = (block: UnitBlock | undefined, keyword: string) => block?.rows.find((row) => toKey(row.keyword) === toKey(keyword));

const listDeepSections = (sections: readonly GraphSection[]): GraphSection[] => sections.flatMap((section) => [section, ...listDeepSections(section.sections)]);

export const describeLineage = (graph: ObjectGraph): OverviewLineage | undefined => {
  const object = graph.nodes[0];
  const port = object?.rows.find((row) => row.isHeader)?.ports[0];

  if (!object || !port) {
    return undefined;
  }

  const parent = graph.nodes.find((node) => node.id === port.target);
  const parentFields = new Set(parent?.rows.filter((row) => !row.isHeader).map((row) => toKey(row.keyword)));
  const parentBlocks = parent ? readSectionBlocks(parent).blocks : [];
  const fields = object.rows.filter((row) => !row.isHeader && parentFields.has(toKey(row.keyword))).length;
  const modules = readModuleBlocks(graph).blocks.filter((block) =>
    parentBlocks.some((each) =>
      block.moduleTag ? toKey(each.moduleTag ?? '') === toKey(block.moduleTag) : !each.moduleTag && toKey(each.keyword) === toKey(block.keyword),
    ),
  ).length;

  return { keyword: object.keyword, parent: port.name, parentNode: parent?.id, overrides: fields + modules };
};

const describeWeapon = (weapon: string, object: string, set = ''): string => {
  const shared = new Set(`${describeName(object)} ${set}`.toLowerCase().split(/\W+/));
  const words = describeName(weapon).split(' ');
  const own = words.filter((word) => !shared.has(word.toLowerCase()));

  return (own.length ? own : words).join(' ');
};

const isModelState = (section: GraphSection) => /conditionstate$/i.test(section.keyword);

const DEBRIS_MODULE = /(Die|SlowDeathBehavior|TransitionDamageFX|StructureCollapseUpdate|StructureToppleUpdate)$/i;

const DEBRIS_FIELD = /damage|death|destroy|rubble/i;

const CREATED_NAMESPACES = new Set(['object', 'objectcreationlist']);

const HORDE_CONTAIN = /hordecontain$/i;

const PURCHASE_COMMANDS = new Set(['PLAYER_UPGRADE', 'OBJECT_UPGRADE']);

const BUILD_COMMANDS = new Set(['DOZER_CONSTRUCT', 'FOUNDATION_CONSTRUCT']);

const MAX_LOOK_LINES = 8;

const SLOTS = ['PRIMARY', 'SECONDARY', 'TERTIARY'];

const formatSeconds = (seconds: number) => String(Math.round(seconds * 100) / 100);

const readSetWeapons = (row: GraphRow): { slot: string; name: string; at: number }[] => {
  const tokens = row.value.trim().split(/\s+/);

  return tokens.flatMap((slot, at) =>
    at % 2 === 0 && tokens[at + 1] && !/^none$/i.test(tokens[at + 1]) ? [{ slot: slot.toUpperCase(), name: tokens[at + 1], at: at / 2 }] : [],
  );
};

interface UpgradeEffect {
  upgrade: string;
  text: string;
  changes?: string;
}

type PartInput = OverviewPart | string | undefined | false;

const toParts = (parts: readonly PartInput[]): OverviewPart[] =>
  parts.flatMap((part) => (!part ? [] : typeof part === 'string' ? [{ text: part }] : [part]));

const listed = (...groups: (PartInput | PartInput[])[]): OverviewPart[] =>
  groups
    .map((group) => toParts(Array.isArray(group) ? group : [group]))
    .filter((group) => group.length)
    .flatMap((group, at) => (at ? [{ text: ', ' }, ...group] : group));

export const buildOverview = (graph: ObjectGraph, facts: OverviewFacts = NO_FACTS): OverviewCard[] => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const concepts = assignConcepts(graph);
  const object = graph.nodes[0];
  const parents = listParents(graph);
  const parentIds = new Set(parents.map((node) => node.id));
  const lineage = [object, ...parents];
  const blocks = composeBlocks([...[...parents].reverse().map(readSectionBlocks), readModuleBlocks(graph)]);
  const kindOf = (lineage.map((node) => findRow(node, 'KindOf')).find(Boolean)?.value ?? '').toUpperCase().split(/\s+/);
  const weaponOf = (name: string): WeaponFact | undefined => facts.weapons[toKey(name)];
  const toValue = (node: GraphNode, row: GraphRow): OverviewValue =>
    readOverviewValue(node, row, facts, parentIds.has(node.id) ? 'inherited' : 'own');
  const objectPart = (keyword: string, unit?: string): Extract<OverviewPart, { value: OverviewValue }> | undefined => {
    for (const owner of lineage) {
      const row = findRow(owner, keyword);

      if (row) {
        return { value: toValue(owner, row), unit };
      }
    }
    return undefined;
  };
  const line = (label: string | undefined, link: OverviewLink | undefined, ...parts: (PartInput | OverviewPart[])[]): OverviewLine => ({
    label,
    link,
    parts: parts.flatMap((part) => (Array.isArray(part) ? part : toParts([part]))),
  });
  const linkTo = (block: UnitBlock, at?: number): OverviewLink => ({ node: block.node.id, line: at ?? (block.node.kind === 'module' ? undefined : block.line) });
  const frames = findGraphFrames(graph);
  const abilityNodes = new Set(frames.filter((frame) => frame.kind === 'ability').flatMap((frame) => frame.nodes));
  const ofConcept = (concept: ObjectConcept) => graph.nodes.filter((node) => concepts.get(node.id) === concept);
  const isMounted = (conditions: string | undefined) => /\bMOUNTED\b/i.test(conditions ?? '');
  const buttonsOf = (commands: ReadonlySet<string>) => facts.buttons.filter((button) => commands.has(button.command));
  const trained = facts.buttons.filter((button) => button.command === 'UNIT_BUILD' && button.object);
  const isStructure = kindOf.includes('STRUCTURE') || kindOf.includes('IMMOBILE');
  const unitText = (name: string) => facts.units[toKey(name)] ?? describeName(name);
  const upgradeText = (upgrade: string) =>
    facts.buttons.find((button) => button.upgrade && toKey(button.upgrade) === toKey(upgrade))?.text ?? describeName(upgrade);
  const commandSet = byId.get(lineage.map((node) => findRow(node, 'CommandSet')).find(Boolean)?.ports[0]?.target ?? '');
  const commandSetLink = commandSet && { node: commandSet.id };

  const contain = blocks.find((block) => HORDE_CONTAIN.test(block.moduleType ?? ''));
  const payload = findBlockRow(contain, 'InitialPayload');
  const ranks = contain?.rows.filter((row) => toKey(row.keyword) === 'rankinfo') ?? [];
  const memberName = payload?.value.trim().split(/\s+/)[0] ?? ranks.flatMap((row) => /\bUnitType:(\S+)/i.exec(row.value)?.[1] ?? [])[0];
  const memberNode = memberName ? (byId.get(payload?.ports[0]?.target ?? '') ?? byId.get(getDefinitionNodeId('Object', memberName))) : undefined;
  const memberLineage = memberNode?.kind === 'definition' ? [memberNode, ...listParents(graph, memberNode)] : [];
  const memberBlocks = memberLineage.length ? composeBlocks([...memberLineage].reverse().map(readSectionBlocks)) : undefined;
  const fighting = memberBlocks ?? blocks;
  const fighter = memberBlocks ? memberNode!.title : object.title;

  const setsOf = (of: readonly UnitBlock[], keyword: string) => of.filter((block) => toKey(block.keyword) === toKey(keyword));
  const conditionsOf = (set: UnitBlock) =>
    (findBlockRow(set, 'Conditions') ?? findBlockRow(set, 'Condition'))?.value
      .trim()
      .split(/\s+/)
      .filter((token) => token && !token.startsWith('-') && !/^none$/i.test(token))
      .join(' ') || undefined;
  const isDefault = (set: UnitBlock) => conditionsOf(set) === undefined;
  const pickSet = (sets: readonly UnitBlock[], condition?: string) =>
    condition ? sets.find((set) => (conditionsOf(set) ?? '').toUpperCase().split(/\s+/).includes(condition)) : (sets.find(isDefault) ?? sets[0]);
  const weaponIn = (set: UnitBlock | undefined, slot: string) => {
    const row = findBlockRow(set, 'Weapon');

    return row && readSetWeapons(row).find((each) => each.slot === slot)?.name;
  };
  const speedOf = (set: UnitBlock | undefined) => {
    const row = findBlockRow(set, 'Speed');

    return row && (row.resolved ?? row.value.trim());
  };

  const describeEffect = (of: readonly UnitBlock[], block: UnitBlock, upgrade: string): UpgradeEffect => {
    const effect = (text: string, changes?: string): UpgradeEffect => ({ upgrade, text, changes });

    switch (toKey(block.moduleType ?? '')) {
      case 'weaponsetupgrade': {
        const sets = setsOf(of, 'WeaponSet');
        const [before, after] = [pickSet(sets), pickSet(sets, 'PLAYER_UPGRADE')];
        const swaps = SLOTS.flatMap((slot) => {
          const [from, to] = [weaponIn(before, slot), weaponIn(after, slot)];

          if (!to || (from && toKey(from) === toKey(to))) {
            return [];
          }

          const [was, now] = [from && weaponOf(from)?.damage, weaponOf(to)?.damage];
          const name = describeWeapon(to, fighter);

          if (!from) {
            return [{ slot, text: now ? l10n.t('gains {0} ({1} damage)', name, now) : l10n.t('gains {0}', name) }];
          }
          return [{ slot, text: was && now ? l10n.t('{0} {1} → {2} damage', describeWeapon(from, fighter), was, now) : `${describeWeapon(from, fighter)} → ${name}` }];
        });

        return swaps.length ? effect(swaps.map((swap) => swap.text).join(', '), `damage:${swaps[0].slot}`) : effect(l10n.t('switches weapons'));
      }
      case 'armorupgrade': {
        const flag = (findBlockRow(block, 'ArmorSetFlag')?.value.trim() || 'PLAYER_UPGRADE').toUpperCase();
        const sets = setsOf(of, 'ArmorSet');
        const [from, to] = [findBlockRow(pickSet(sets), 'Armor'), findBlockRow(pickSet(sets, flag), 'Armor')];

        return to
          ? effect(
              from
                ? l10n.t('armor {0} → {1}', describeName(from.value.trim()), describeName(to.value.trim()))
                : l10n.t('armor {0}', describeName(to.value.trim())),
              'armor',
            )
          : effect(l10n.t('switches armor'));
      }
      case 'maxhealthupgrade': {
        const add = findBlockRow(block, 'AddMaxHealth');

        return effect(add ? l10n.t('+{0} health', add.resolved ?? add.value.trim()) : l10n.t('raises health'), 'health');
      }
      case 'locomotorsetupgrade': {
        const sets = setsOf(of, 'LocomotorSet');
        const [from, to] = [speedOf(pickSet(sets, 'SET_NORMAL') ?? pickSet(sets)), speedOf(pickSet(sets, 'SET_NORMAL_UPGRADED'))];

        return effect(from && to ? l10n.t('speed {0} → {1}', from, to) : l10n.t('moves differently'), 'speed');
      }
      case 'attributemodifierupgrade': {
        const modifier = findBlockRow(block, 'AttributeModifier')?.value.trim();

        return effect(modifier ? l10n.t('applies {0}', describeName(modifier)) : l10n.t('applies a modifier'));
      }
      default: {
        const purpose = findModulePurpose(block.moduleType ?? '');

        return effect(
          purpose
            ? purpose.replace(/ after an upgrade$/i, '').replace(/^./, (first) => first.toLowerCase())
            : describeName(block.moduleType ?? block.keyword).replace(/ upgrade$/i, '').toLowerCase(),
        );
      }
    }
  };
  const triggersOf = (block: UnitBlock) => findBlockRow(block, 'TriggeredBy')?.value.trim().split(/\s+/).filter(Boolean) ?? [];
  const isAbility = (block: UnitBlock) => findModuleConcept(block.moduleType ?? '') === 'abilities' || abilityNodes.has(block.node.id);
  const effects = [blocks, memberBlocks ?? []].flatMap((of) =>
    of.flatMap((block) => (isAbility(block) ? [] : triggersOf(block).map((upgrade) => describeEffect(of, block, upgrade)))),
  );
  const changesOf = (changes: string) =>
    effects
      .filter((effect) => effect.changes === changes)
      .map((effect) => {
        const level = facts.levels[toKey(effect.upgrade)];

        return level ? l10n.t('Level {0} ({1}): {2}', level, upgradeText(effect.upgrade), effect.text) : `${upgradeText(effect.upgrade)}: ${effect.text}`;
      });
  const withChanges = (part: OverviewPart | undefined, changes: string): OverviewPart | undefined => {
    const changedBy = changesOf(changes);

    return part && 'value' in part && changedBy.length ? { ...part, value: { ...part.value, changedBy } } : part;
  };

  const combat = (): OverviewLine[] => {
    const sets = setsOf(fighting, 'WeaponSet');
    const isMountedElsewhere = sets.some((set) => isMounted(conditionsOf(set)));

    return sets.flatMap((set) =>
      set.rows
        .filter((row) => toKey(row.keyword) === 'weapon')
        .flatMap((row) =>
          readSetWeapons(row).map(({ slot, name: weaponName, at }) => {
            const weapon = byId.get(row.ports[at]?.target ?? '') ?? byId.get(getDefinitionNodeId('Weapon', weaponName));
            const fact = weaponOf(weaponName);
            const damageRows = weapon
              ? listNodeSections(weapon)
                  .filter((section) => toKey(section.keyword) === 'damagenugget')
                  .flatMap((section) => section.rows.filter((each) => toKey(each.keyword) === 'damage'))
              : [];
            const isRanged = fact?.isRanged ?? (weapon && listNodeSections(weapon).some((section) => toKey(section.keyword) === 'projectilenugget'));
            const rangeRow = weapon && findRow(weapon, 'AttackRange');
            const range: OverviewPart | undefined = weapon && rangeRow ? { value: toValue(weapon, rangeRow) } : fact?.range ? { text: fact.range } : undefined;
            const damage: OverviewPart | undefined =
              weapon && damageRows.length === 1
                ? { value: toValue(weapon, damageRows[0]), unit: l10n.t('damage') }
                : fact?.damage
                  ? {
                      text: l10n.t('{0} damage', fact.damage),
                      title: [
                        fact.warhead ? l10n.t('Dealt by {0}, the warhead {1} fires', fact.warhead, weaponName) : l10n.t('Written in {0}', weaponName),
                        fact.nuggets > 1 && l10n.t('Summed over its {0} damage nuggets', fact.nuggets),
                      ]
                        .filter(Boolean)
                        .join('\n'),
                    }
                  : undefined;
            const timing = fact?.delay !== undefined && {
              text: l10n.t('every {0} s', formatSeconds(fact.delay + (fact.windUp ?? 0))),
              title: fact.windUp
                ? l10n.t('{0} s between shots and a {1} s wind-up before each, in whole game frames', formatSeconds(fact.delay), formatSeconds(fact.windUp))
                : l10n.t('{0} s between shots, in whole game frames', formatSeconds(fact.delay)),
            };
            const setName = sets.length > 1 ? describeConditions(conditionsOf(set), isMountedElsewhere, l10n.t('Normal')) : undefined;
            const name = [setName, slot === 'PRIMARY' ? undefined : describeCondition(slot), describeWeapon(weaponName, fighter, setName)]
              .filter(Boolean)
              .join(' · ');

            return line(
              name,
              weapon ? { node: weapon.id } : linkTo(set, row.line),
              listed(
                isDefault(set) ? withChanges(damage, `damage:${slot}`) : damage,
                isRanged !== undefined && (isRanged ? l10n.t('ranged') : l10n.t('melee')),
                range && [`${isRanged ? l10n.t('range') : l10n.t('reach')} `, range],
                timing,
              ),
            );
          }),
        ),
    );
  };
  const defence = (): OverviewLine[] => {
    const body = fighting.find((block) => toKey(block.keyword) === 'body');
    const armorSet = pickSet(setsOf(fighting, 'ArmorSet'));
    const armor = findBlockRow(armorSet, 'Armor');
    const health = findBlockRow(body, 'MaxHealth');
    const armorChanges = changesOf('armor');

    return [
      body && health ? line(l10n.t('Health'), linkTo(body, health.line), withChanges({ value: toValue(body.node, health) }, 'health')) : undefined,
      armorSet && armor
        ? line(l10n.t('Armor'), linkTo(armorSet, armor.line), {
            text: describeName(armor.value.trim()),
            title: [armor.value.trim(), ...(armorChanges.length ? [l10n.t('Changed by:'), ...armorChanges] : [])].join('\n'),
          })
        : undefined,
    ].filter((each): each is OverviewLine => each !== undefined);
  };
  const movement = (): OverviewLine[] => {
    const lines = setsOf(blocks, 'LocomotorSet').flatMap((set) => {
      const speed = findBlockRow(set, 'Speed');
      const condition = findBlockRow(set, 'Condition')?.value.trim();
      const part = speed && withChanges({ value: toValue(set.node, speed) }, /^(SET_NORMAL)?$/i.test(condition ?? '') ? 'speed' : '');

      return findBlockRow(set, 'Locomotor') ? [line(describeConditions(condition, false), linkTo(set, speed?.line), part && `${l10n.t('Speed')} `, part)] : [];
    });

    return lines.length || !isStructure ? lines : [line(undefined, { node: object.id }, l10n.t('Does not move'))];
  };
  const abilities = (): OverviewLine[] => {
    const shown = frames.filter((frame) => frame.kind === 'ability');
    const powerOf = (nodes: readonly string[]) => nodes.map((id) => byId.get(id)!).find((node) => toKey(node.namespace ?? '') === 'specialpower');
    const covered = new Set(shown.flatMap((frame) => powerOf(frame.nodes)?.title ?? []).map(toKey));
    const buttonFor = (power: string) => facts.buttons.find((each) => toKey(each.power ?? '') === toKey(power));
    const fromFrames = shown.map((frame) => {
      const nodes = frame.nodes.map((id) => byId.get(id)!);
      const power = powerOf(frame.nodes);
      const button = power && buttonFor(power.title);
      const trigger = nodes.flatMap((node) => findRow(node, 'TriggeredBy')?.value.trim().split(/\s+/) ?? [])[0];
      const level = trigger && facts.levels[toKey(trigger)];
      const unlock = level ? (level > 1 ? l10n.t('from level {0}', level) : undefined) : trigger ? l10n.t('after {0}', describeName(trigger)) : undefined;

      return line(undefined, { node: frame.nodes[0] }, { text: button?.text ?? (power ? describeName(power.title) : frame.label), title: power?.title }, unlock && ` · ${unlock}`);
    });
    const inherited = blocks
      .filter((block) => block.node.kind === 'definition' && findBlockRow(block, 'SpecialPowerTemplate'))
      .flatMap((block) => {
        const power = findBlockRow(block, 'SpecialPowerTemplate')!.value.trim();

        if (covered.has(toKey(power))) {
          return [];
        }
        covered.add(toKey(power));
        return [line(undefined, linkTo(block), { text: buttonFor(power)?.text ?? describeName(power), title: power })];
      });
    const cast = buttonsOf(new Set(['SPECIAL_POWER']))
      .filter((button) => button.power && !covered.has(toKey(button.power)))
      .map((button) => line(undefined, commandSetLink || { node: object.id }, { text: button.text ?? describeName(button.power!), title: button.power }));
    const lines = [...fromFrames, ...inherited, ...cast];
    const builds = buttonsOf(BUILD_COMMANDS);

    return lines.length
      ? lines
      : [
          builds.length ? line(l10n.t('Build menu'), commandSetLink, formatCount(builds.length, l10n.t('button'), l10n.t('buttons'))) : undefined,
          trained.length
            ? line(l10n.t('Command set'), commandSetLink, l10n.t('trains {0} (see Produces)', formatCount(trained.length, l10n.t('unit'), l10n.t('units'))))
            : undefined,
        ].filter((each): each is OverviewLine => each !== undefined);
  };
  const upgrades = (): OverviewLine[] => {
    const isLevelled = (upgrade: string) => facts.levels[toKey(upgrade)] !== undefined;
    const bought = buttonsOf(PURCHASE_COMMANDS).filter((button) => button.upgrade);
    const boughtNames = new Set(bought.map((button) => toKey(button.upgrade!)));
    const triggers = [...new Map(effects.map((effect) => [toKey(effect.upgrade), effect.upgrade])).values()];
    const waited = triggers.filter((upgrade) => !isLevelled(upgrade) && !boughtNames.has(toKey(upgrade)));
    const levelled = triggers.filter(isLevelled).sort((a, b) => facts.levels[toKey(a)] - facts.levels[toKey(b)]);
    const linkOf = (upgrade: string) => {
      const block = [...blocks, ...(memberBlocks ?? [])].find((each) => triggersOf(each).some((token) => toKey(token) === toKey(upgrade)));

      return block ? linkTo(block, findBlockRow(block, 'TriggeredBy')!.line) : commandSetLink;
    };
    const upgradeLine = (label: string, upgrade: string, link: OverviewLink | undefined, text?: string) => {
      const said = [...new Set(effects.filter((effect) => toKey(effect.upgrade) === toKey(upgrade)).map((effect) => effect.text))];

      return line(label, link, { text: text ?? describeName(upgrade), title: upgrade }, said.length > 0 && ` → ${said.join('; ')}`);
    };

    return [
      ...bought.map((button) => upgradeLine(l10n.t('Buys'), button.upgrade!, commandSetLink || linkOf(button.upgrade!), button.text)),
      ...waited.map((upgrade) => upgradeLine(l10n.t('Changed by'), upgrade, linkOf(upgrade))),
      ...levelled.map((upgrade) => upgradeLine(l10n.t('Level {0}', facts.levels[toKey(upgrade)]), upgrade, linkOf(upgrade))),
    ];
  };
  const look = (): OverviewLine[] => {
    const states = setsOf(blocks, 'Draw').flatMap((draw) =>
      listDeepSections(draw.sections)
        .filter(isModelState)
        .flatMap((section) => {
          const model = section.rows.find((row) => toKey(row.keyword) === 'model');

          return model ? [{ draw, section, model }] : [];
        }),
    );
    const isMountedElsewhere = states.some(({ section }) => isMounted(section.name));
    const labelOf = (section: GraphSection) =>
      /^default/i.test(section.keyword) ? (isMountedElsewhere ? l10n.t('On foot') : l10n.t('Default')) : describeConditions(section.name, isMountedElsewhere);
    const bare = states.filter(({ model }) => /^none$/i.test(model.value.trim()));
    const byModel = new Map<string, typeof states>();

    for (const state of states.filter((each) => !bare.includes(each))) {
      const key = toKey(state.model.value.trim());

      byModel.set(key, [...(byModel.get(key) ?? []), state]);
    }

    const models = [...byModel.values()];
    const lines = models.slice(0, MAX_LOOK_LINES).map(([{ draw, section, model }, ...others]) => ({
      ...line(
        others.length ? l10n.t('{0} and {1}', labelOf(section), formatCount(others.length, l10n.t('other state'), l10n.t('other states'))) : labelOf(section),
        linkTo(draw, section.line),
        { value: toValue(draw.node, model) },
      ),
      labelTitle: others.length ? l10n.t('Also shown when: {0}', others.map((other) => labelOf(other.section)).join('; ')) : undefined,
    }));

    return [
      ...lines,
      models.length > MAX_LOOK_LINES
        ? line(undefined, linkTo(models[MAX_LOOK_LINES][0].draw), l10n.t('and {0}, in Detail', formatCount(models.length - MAX_LOOK_LINES, l10n.t('more model'), l10n.t('more models'))))
        : undefined,
      bare.length ? line(l10n.t('No model when'), linkTo(bare[0].draw, bare[0].section.line), [...new Set(bare.map(({ section }) => labelOf(section)))].join(', ')) : undefined,
    ].filter((each): each is OverviewLine => each !== undefined);
  };
  const sounds = (): OverviewLine[] => {
    const rows = [
      ...new Map(
        lineage
          .flatMap((node) => node.rows.map((row) => ({ node, row })))
          .reverse()
          .map((each) => [toKey(each.row.keyword), each] as const),
      ).values(),
    ]
      .reverse()
      .filter(({ row }) => !row.isHeader && findFieldConcept(row.keyword) === 'sounds');
    const voices = rows.filter(({ row }) => /^voice/i.test(row.keyword) && row.value.trim());
    const counts = new Map<string, number>();

    for (const { row } of voices) {
      const stem = /^(.+?)_?Voice/i.exec(row.value.trim())?.[1];

      if (stem) {
        counts.set(stem, (counts.get(stem) ?? 0) + 1);
      }
    }

    const set = describeName([...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '');
    const others = rows.filter((each) => !voices.includes(each));
    const linkOf = ({ node, row }: (typeof rows)[number]) => ({ node: node.id, line: row.line });

    return [
      voices.length
        ? line(
            l10n.t('Voice set'),
            linkOf(voices[0]),
            { text: set || l10n.t('Mixed'), title: voices.map(({ row }) => row.value.trim()).join('\n') },
            ` · ${formatCount(voices.length, l10n.t('voice'), l10n.t('voices'))}`,
          )
        : undefined,
      others.length ? line(l10n.t('Other sounds'), linkOf(others[0]), { text: `${others.length}`, title: others.map(({ row }) => row.keyword).join('\n') }) : undefined,
    ].filter((each): each is OverviewLine => each !== undefined);
  };
  const objectLine = (label: string, keyword: string) => {
    const part = objectPart(keyword);

    return part && line(label, { node: part.value.node, line: part.value.line }, part);
  };
  const text = (): OverviewLine[] => [objectLine(l10n.t('Name'), 'DisplayName'), objectLine(l10n.t('Description'), 'Description')].filter((each): each is OverviewLine => each !== undefined);

  const readMembers = (): { name: string; count: number; isBanner?: boolean; title?: string }[] => {
    if (!contain || !memberName) {
      return [];
    }

    const counts = new Map<string, { name: string; count: number }>();

    if (payload) {
      const count = Math.floor(Number((payload.resolved ?? payload.value).trim().split(/\s+/)[1]));

      counts.set(toKey(memberName), { name: memberName, count: count > 0 ? count : 1 });
    } else {
      const slots = findBlockRow(contain, 'Slots');
      let left = Number(slots?.resolved ?? slots?.value) || Infinity;

      for (const rank of ranks) {
        const type = /\bUnitType:(\S+)/i.exec(rank.value)?.[1];
        const positions = Math.min(left, (rank.value.match(/\bPosition:/gi) ?? []).length);

        if (type && positions > 0) {
          counts.set(toKey(type), { name: type, count: (counts.get(toKey(type))?.count ?? 0) + positions });
          left -= positions;
        }
      }
    }

    const banner = findBlockRow(contain, 'BannerCarriersAllowed')?.value.trim().split(/\s+/)[0];
    const level = findBlockRow(contain, 'BannerCarrierMinLevel');

    return [
      ...counts.values(),
      ...(banner && !/^none$/i.test(banner)
        ? [{ name: banner, count: 1, isBanner: true, title: level ? l10n.t('{0}, the banner carrier, from level {1}', banner, level.resolved ?? level.value.trim()) : l10n.t('{0}, the banner carrier', banner) }]
        : []),
    ];
  };
  const members = readMembers();
  const memberNames = new Set(members.map((member) => toKey(member.name)));

  const spawns = (): OverviewLine[] => {
    const nodes = ofConcept('spawns').filter(
      (node) =>
        node.kind !== 'missing' && node.kind !== 'module' && !abilityNodes.has(node.id) && !memberNames.has(toKey(node.title)) && !memberLineage.includes(node),
    );
    const isDebris = (node: GraphNode) =>
      graph.nodes.some((owner) =>
        listNodeRows(owner).some(
          (row) => row.ports.some((port) => port.target === node.id) && (DEBRIS_MODULE.test(owner.moduleType ?? '') || DEBRIS_FIELD.test(row.keyword)),
        ),
      );
    const debris = nodes.filter(isDebris);
    const created = nodes.filter((node) => !isDebris(node) && CREATED_NAMESPACES.has(toKey(node.namespace ?? '')));
    const helpers = nodes.filter((node) => !isDebris(node) && !created.includes(node));
    const helperPart = helpers.length > 0 && { text: formatCount(helpers.length, l10n.t('helper'), l10n.t('helpers')), title: helpers.map((node) => node.title).join('\n') };

    return [
      trained.length ? line(l10n.t('Trains'), commandSetLink, listed(...trained.map((button) => ({ text: unitText(button.object!), title: button.object! })))) : undefined,
      created.length
        ? line(
            l10n.t('Creates'),
            { node: created[0].id },
            listed(...created.map((node) => ({ text: describeName(node.title), title: node.title }))),
            helperPart && ` ${l10n.t('and')} `,
            helperPart,
          )
        : undefined,
      !created.length && helperPart ? line(l10n.t('Helpers'), { node: helpers[0].id }, { ...helperPart, text: `${helpers.length}` }) : undefined,
      debris.length
        ? line(l10n.t('When damaged or destroyed'), { node: debris[0].id }, { text: formatCount(debris.length, l10n.t('debris object'), l10n.t('debris objects')), title: debris.map((node) => node.title).join('\n') })
        : undefined,
      members.length ? line(l10n.t('Members'), memberNode ? { node: memberNode.id } : linkTo(contain!, payload?.line), l10n.t('listed under Members')) : undefined,
    ].filter((each): each is OverviewLine => each !== undefined);
  };
  const readers: Record<ObjectConcept, () => OverviewLine[]> = {
    combat,
    defence,
    movement,
    abilities,
    upgrades,
    look,
    sounds,
    text,
    spawns,
  };
  const cards: OverviewCard[] = OBJECT_CONCEPTS.map(({ concept, label }) => {
    const lines = readers[concept]();
    const nodes = ofConcept(concept);

    return {
      key: concept,
      concept,
      label,
      lines: lines.length
        ? lines
        : [line(undefined, nodes.length ? { node: nodes[0].id } : undefined, nodes.length ? l10n.t('{0}, none summed up here', formatCount(nodes.length, l10n.t('block'), l10n.t('blocks'))) : l10n.t('None'))],
      isEmpty: !lines.length,
      nodeCount: nodes.length,
      tag: memberBlocks && lines.length && (concept === 'combat' || concept === 'defence') ? l10n.t('per member') : undefined,
    };
  });

  if (members.length) {
    cards.unshift({
      key: 'members',
      label: l10n.t('Members'),
      lines: [
        line(
          undefined,
          memberNode ? { node: memberNode.id } : linkTo(contain!, payload?.line),
          listed(...members.map((member) => ({ text: member.isBanner ? l10n.t('{0} × {1} (banner)', member.count, unitText(member.name)) : `${member.count} × ${unitText(member.name)}`, title: member.title ?? member.name }))),
        ),
      ],
      nodeCount: 0,
    });
  }

  const cost = objectPart('BuildCost');
  const time = objectPart('BuildTime', 's');
  const points = objectPart('CommandPoints', l10n.t('command points'));

  if (cost || time || points) {
    cards.push({
      key: 'recruiting',
      label: l10n.t('Recruiting'),
      lines: [line(undefined, { node: object.id }, cost && `${l10n.t('Cost')} `, cost, cost && (time || points) && ' · ', time, time && points && ' · ', points)],
      nodeCount: 0,
    });
  }
  return cards;
};
