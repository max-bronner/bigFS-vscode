import { readBlockAtLine } from './cahSystem';
import { readTopFields } from './definitionFields';
import type { DefinitionFinder } from './definitionFields';
import type { GraphNode, GraphRow } from './objectGraph';
import { listNodeRows, listNodeSections } from './objectGraph';
import { readWeaponStats } from './objectStats';
import { readUnitWeapon } from './unitProfile';

export type TextFinder = (label: string) => string | undefined;

export interface CommandSetButton {
  slot: string;
  name: string;
  command: string;
  object?: string;
  upgrade?: string;
  power?: string;
  image?: string;
  text?: string;
}

const readButtons = async (
  slots: readonly { slot: string; value: string }[],
  find: DefinitionFinder,
  findText: TextFinder,
): Promise<CommandSetButton[]> => {
  const filled = slots.filter((each) => /^\d+$/.test(each.slot) && each.value.trim()).sort((a, b) => Number(a.slot) - Number(b.slot));
  const buttons: CommandSetButton[] = [];

  for (const { slot, value } of filled) {
    const name = value.trim().split(/\s+/)[0];
    const definition = await find('CommandButton', name);

    if (definition) {
      const fields = readTopFields(definition);
      const first = (keyword: string) => fields.get(keyword)?.split(/\s+/)[0] || undefined;
      const label = first('textlabel');

      buttons.push({
        slot,
        name,
        command: (first('command') ?? '').toUpperCase(),
        object: first('object'),
        upgrade: first('upgrade'),
        power: first('specialpower'),
        image: first('buttonimage'),
        text: label && findText(label)?.replace(/&(.)/g, '$1'),
      });
    }
  }
  return buttons;
};

export const readCommandSetButtons = (commandSet: GraphNode, find: DefinitionFinder, findText: TextFinder): Promise<CommandSetButton[]> =>
  readButtons(
    listNodeRows(commandSet).map((row) => ({ slot: row.keyword, value: row.value })),
    find,
    findText,
  );

export interface OverviewFacts {
  texts: Record<string, string>;
  buttons: CommandSetButton[];
  units: Record<string, string>;
  levels: Record<string, number>;
  weapons: Record<string, WeaponFact>;
  macros: Record<string, MacroFact>;
}

export interface WeaponFact {
  damage?: string;
  nuggets: number;
  range?: string;
  isRanged: boolean;
  warhead?: string;
  delay?: number;
  windUp?: number;
}

export interface MacroFact {
  name: string;
  value: string;
  uses: number;
  path: string;
  isReadOnly: boolean;
}

export const NO_FACTS: OverviewFacts = { texts: {}, buttons: [], units: {}, levels: {}, weapons: {}, macros: {} };

const MAX_LOOKUPS = 64;

export interface FactLookups {
  find: DefinitionFinder;
  findText: TextFinder;
  findMacro: (name: string) => string | undefined;
  listNames: (namespace: string) => Iterable<string>;
  describeMacro?: (name: string) => Omit<MacroFact, 'name' | 'value'> | undefined;
}

const TEXT_LABEL = /^[A-Z][A-Z0-9_]{2,}:[A-Za-z_][\w.-]*$/;

const listLineage = ({ nodes }: { nodes: readonly GraphNode[] }): GraphNode[] => {
  const lineage: GraphNode[] = [];

  for (let node: GraphNode | undefined = nodes[0]; node && !lineage.includes(node); ) {
    lineage.push(node);

    const parent: string | undefined = node.rows.find((row) => row.isHeader)?.ports[0]?.target;

    node = nodes.find((each) => each.id === parent);
  }
  return lineage;
};

const readLevelUpgrades = async (names: readonly string[], { find, findMacro, listNames }: FactLookups): Promise<Record<string, number>> => {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const levels: Record<string, number> = {};

  for (const name of listNames('ExperienceLevel')) {
    const definition = await find('ExperienceLevel', name);
    const fields = definition && readTopFields(definition);
    const targets = (fields?.get('targetnames') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .flatMap((token) => {
        const listed = findMacro(token)?.trim().split(/\s+/) ?? [];

        return listed.length > 1 ? listed : [token];
      });
    const rank = Number(findMacro(fields?.get('rank') ?? '') ?? fields?.get('rank'));

    if (fields && Number.isFinite(rank) && targets.some((target) => wanted.has(target.toLowerCase()))) {
      for (const upgrade of (fields.get('upgrades') ?? '').split(/\s+/).filter((each) => each && !/^none$/i.test(each))) {
        levels[upgrade.toLowerCase()] = Math.min(rank, levels[upgrade.toLowerCase()] ?? rank);
      }
    }
  }
  return levels;
};

const HORDE_CONTAIN = /hordecontain$/i;

interface RowBlock {
  keyword: string;
  moduleType?: string;
  rows: readonly GraphRow[];
}

const listRowBlocks = (nodes: readonly GraphNode[]): RowBlock[] =>
  nodes.flatMap((node) => [
    { keyword: node.keyword, moduleType: node.moduleType, rows: node.rows },
    ...listNodeSections(node).map((section) => ({ keyword: section.keyword, moduleType: section.name?.split(/\s+/)[0], rows: section.rows })),
  ]);

const listSetWeapons = (nodes: readonly GraphNode[]): string[] => {
  const names = new Map<string, string>();

  for (const block of listRowBlocks(nodes).filter((each) => each.keyword.toLowerCase() === 'weaponset')) {
    for (const row of block.rows.filter((each) => each.keyword.toLowerCase() === 'weapon')) {
      for (const name of row.value.trim().split(/\s+/).filter((_, at) => at % 2 === 1)) {
        if (!/^none$/i.test(name)) {
          names.set(name.toLowerCase(), name);
        }
      }
    }
  }
  return [...names.values()].slice(0, MAX_LOOKUPS);
};

const listHordeMembers = (nodes: readonly GraphNode[]): string[] =>
  listRowBlocks(nodes)
    .filter((block) => HORDE_CONTAIN.test(block.moduleType ?? ''))
    .flatMap((block) =>
      block.rows.flatMap((row) => {
        const keyword = row.keyword.toLowerCase();
        const tokens = row.value.trim().split(/\s+/).filter(Boolean);

        if (keyword === 'initialpayload') {
          return tokens.slice(0, 1);
        }
        if (keyword === 'bannercarriersallowed') {
          return tokens;
        }
        return keyword === 'rankinfo' ? tokens.flatMap((token) => /^unittype:(.+)$/i.exec(token)?.[1] ?? []) : [];
      }),
    )
    .slice(0, MAX_LOOKUPS);

const readWeaponFact = async (name: string, { find, findMacro }: FactLookups): Promise<WeaponFact | undefined> => {
  const definition = await find('Weapon', name);

  if (!definition) {
    return undefined;
  }

  const evaluation = { lines: [], lookupMacro: findMacro };
  const stats = readWeaponStats(definition.parsed, definition.block, evaluation);
  const block = readBlockAtLine(definition.parsed, definition.block.startLine);
  const projectiles = block?.children.filter((child) => child.keyword.toLowerCase() === 'projectilenugget') ?? [];
  const warhead = (projectiles.find((each) => !each.fields.has('requiredupgradenames')) ?? projectiles[0])?.fields.get('warheadtemplatename')?.at(-1)?.[0];
  const warheadDefinition = !stats.damage && !stats.damageTotal && warhead ? await find('Weapon', warhead) : undefined;
  const dealt = warheadDefinition ? readWeaponStats(warheadDefinition.parsed, warheadDefinition.block, evaluation) : stats;
  const weapon =
    block &&
    (await readUnitWeapon(name, 0, block, {
      readDefinition: async (keyword, wanted) => {
        const found = await find(keyword, wanted);

        return found && readBlockAtLine(found.parsed, found.block.startLine);
      },
      readObject: async () => undefined,
      resolveMacro: findMacro,
    }));
  const windUp = weapon?.preAttackType === 'PER_SHOT' && weapon.preAttackDelay > 0 ? weapon.preAttackDelay : undefined;

  return {
    damage: dealt.damage?.value ?? dealt.damageTotal?.value,
    nuggets: dealt.damageTotal?.nuggets ?? (dealt.damage ? 1 : 0),
    range: stats.range?.value,
    isRanged: projectiles.length > 0,
    ...(warheadDefinition ? { warhead } : {}),
    ...(weapon && weapon.delayBetweenShots > 0 ? { delay: weapon.delayBetweenShots } : {}),
    ...(windUp ? { windUp } : {}),
  };
};

const MAX_NAME_PARENTS = 4;

const readDisplayName = async (object: string, { find, findText }: FactLookups): Promise<string | undefined> => {
  let name: string | undefined = object;

  for (let depth = 0; name && depth <= MAX_NAME_PARENTS; depth++) {
    const definition = await find('Object', name);

    if (!definition) {
      return undefined;
    }

    const label = readTopFields(definition).get('displayname')?.split(/\s+/)[0];

    if (label) {
      return findText(label);
    }
    name = /^(childobject|objectreskin)$/i.test(definition.block.keyword) ? definition.block.name?.split(/\s+/)[1] : undefined;
  }
  return undefined;
};

const listValueMacros = (nodes: readonly GraphNode[], findMacro: FactLookups['findMacro']): string[] => {
  const names = new Map<string, string>();

  for (const row of nodes.flatMap((node) => listNodeRows(node))) {
    const value = row.value.trim();

    if (!row.isHeader && /^[A-Za-z_]\w*$/.test(value) && findMacro(value) !== undefined) {
      names.set(value.toLowerCase(), value);
    }
  }
  return [...names.values()].slice(0, MAX_LOOKUPS);
};

export const readOverviewFacts = async (graph: { nodes: readonly GraphNode[] }, lookups: FactLookups): Promise<OverviewFacts> => {
  const { find, findText, findMacro } = lookups;
  const lineage = listLineage(graph);
  const texts: Record<string, string> = {};

  for (const row of lineage.flatMap((node) => node.rows)) {
    for (const label of row.value.split(/\s+/).filter((each) => TEXT_LABEL.test(each))) {
      const text = findText(label);

      if (text !== undefined) {
        texts[label.toLowerCase()] = text;
      }
    }
  }

  const setRow = lineage.flatMap((node) => node.rows).find((row) => !row.isHeader && row.keyword.toLowerCase() === 'commandset');
  const commandSet = graph.nodes.find((node) => node.id === setRow?.ports[0]?.target);
  const setName = setRow?.value.trim().split(/\s+/)[0];
  const setDefinition = !commandSet && setName ? await find('CommandSet', setName) : undefined;
  const buttons = commandSet
    ? await readCommandSetButtons(commandSet, find, findText)
    : setDefinition
      ? await readButtons([...readTopFields(setDefinition)].map(([slot, value]) => ({ slot, value })), find, findText)
      : [];
  const units: Record<string, string> = {};
  const unitNames = [
    ...buttons.filter((button) => button.command === 'UNIT_BUILD' && button.object).map((button) => button.object!),
    ...listHordeMembers(graph.nodes),
  ];

  for (const object of new Set(unitNames)) {
    const text = await readDisplayName(object, lookups);

    if (text) {
      units[object.toLowerCase()] = text;
    }
  }

  const weapons: Record<string, WeaponFact> = {};

  for (const name of listSetWeapons(graph.nodes)) {
    const fact = await readWeaponFact(name, lookups);

    if (fact) {
      weapons[name.toLowerCase()] = fact;
    }
  }

  const macros: Record<string, MacroFact> = {};

  for (const name of lookups.describeMacro ? listValueMacros(graph.nodes, findMacro) : []) {
    const place = lookups.describeMacro!(name);

    if (place) {
      macros[name.toLowerCase()] = { name, value: findMacro(name)!.trim(), ...place };
    }
  }
  return { texts, buttons, units, levels: await readLevelUpgrades(lineage.map((node) => node.title), lookups), weapons, macros };
};
