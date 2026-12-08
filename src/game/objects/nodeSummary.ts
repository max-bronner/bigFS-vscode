import type { OverviewFacts } from './objectFacts';
import type { GraphNode, GraphRow, GraphSection, ObjectGraph } from './objectGraph';
import { listNodeSections } from './objectGraph';
import { findModulePurpose } from './modulePurposes';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';

const toKey = (text: string) => text.toLowerCase();

const findRow = (rows: readonly GraphRow[], keyword: string): GraphRow | undefined =>
  rows.find((row) => !row.isHeader && toKey(row.keyword) === toKey(keyword));

const readWord = (row: GraphRow | undefined): string | undefined => (row?.resolved ?? row?.value)?.trim().split(/\s+/)[0] || undefined;

const readNumber = (row: GraphRow | undefined): number | undefined => {
  const word = readWord(row)?.replace(/%$/, '');
  const number = word === undefined ? NaN : Number(word);

  return Number.isFinite(number) ? number : undefined;
};

const formatNumber = (number: number) => String(Math.round(number * 100) / 100);

const sectionsOf = (node: GraphNode, keyword: string): GraphSection[] =>
  listNodeSections(node).filter((section) => toKey(section.keyword) === toKey(keyword));

const describeWeapon = (node: GraphNode, facts: OverviewFacts): string => {
  const fact = facts.weapons[toKey(node.title)];
  const nuggets = sectionsOf(node, 'DamageNugget');
  const damages = nuggets.map((nugget) => readNumber(findRow(nugget.rows, 'Damage')));
  const summed = damages.length && damages.every((damage) => damage !== undefined) ? formatNumber(damages.reduce((sum, each) => sum! + each!, 0)!) : undefined;
  const damage = fact?.damage ?? summed;
  const type = nuggets.map((nugget) => readWord(findRow(nugget.rows, 'DamageType'))).find(Boolean);
  const isRanged = fact?.isRanged ?? sectionsOf(node, 'ProjectileNugget').length > 0;
  const range = fact?.range ?? readWord(findRow(node.rows, 'AttackRange'));
  const delay = readNumber(findRow(node.rows, 'DelayBetweenShots'));
  const seconds = fact?.delay !== undefined ? fact.delay + (fact.windUp ?? 0) : delay !== undefined ? delay / 1000 : undefined;

  return [
    damage && l10n.t('{0} dmg', damage),
    type,
    isRanged ? l10n.t('ranged') : l10n.t('melee'),
    range && (isRanged ? l10n.t('range {0}', range) : l10n.t('reach {0}', range)),
    seconds !== undefined && seconds > 0 && l10n.t('{0} s', formatNumber(seconds)),
  ]
    .filter(Boolean)
    .join(' · ');
};

const findDefaultArmor = (graph: Pick<ObjectGraph, 'nodes'>): string | undefined => {
  const sets = graph.nodes.filter((node) => node.kind === 'module' && toKey(node.keyword) === 'armorset');
  const isDefault = (set: GraphNode) => /^(none)?$/i.test(readWord(findRow(set.rows, 'Conditions')) ?? '');

  return readWord(findRow((sets.find(isDefault) ?? sets[0])?.rows ?? [], 'Armor'));
};

const describeBody = (node: GraphNode, graph: Pick<ObjectGraph, 'nodes'>): string => {
  const health = readWord(findRow(node.rows, 'MaxHealth'));

  return [health && l10n.t('{0} health', health), findDefaultArmor(graph)].filter(Boolean).join(' · ');
};

const describeObject = (node: GraphNode, graph: Pick<ObjectGraph, 'nodes'>): string => {
  const blocks = node.kind === 'object' ? graph.nodes.filter((each) => each.kind === 'module').length : node.sections.length;

  return [readWord(findRow(node.rows, 'Side')), formatCount(blocks, l10n.t('block'), l10n.t('blocks'))].filter(Boolean).join(' · ');
};

const describeButton = (node: GraphNode, facts: OverviewFacts): string => {
  const command = readWord(findRow(node.rows, 'Command'));
  const text = facts.buttons.find((button) => toKey(button.name) === toKey(node.title))?.text;

  return [text && `"${text}"`, command].filter(Boolean).join(' · ');
};

const describeUpgrade = (node: GraphNode): string => {
  const cost = readWord(findRow(node.rows, 'BuildCost'));
  const time = readNumber(findRow(node.rows, 'BuildTime'));

  return [readWord(findRow(node.rows, 'Type'))?.toLowerCase(), cost && l10n.t('cost {0}', cost), time && l10n.t('{0} s', formatNumber(time))]
    .filter(Boolean)
    .join(' · ');
};

const describeFields = (node: GraphNode): string => {
  const first = node.rows.find((row) => !row.isHeader);

  if (first) {
    return `${first.keyword} ${first.resolved ?? first.value}`.trim();
  }
  return node.sections.length ? formatCount(node.sections.length, l10n.t('block'), l10n.t('blocks')) : l10n.t('Empty');
};

const describeConditions = (set: GraphNode): string => {
  const conditions = (findRow(set.rows, 'Conditions') ?? findRow(set.rows, 'Condition'))?.value.trim();

  return !conditions || /^none$/i.test(conditions) ? l10n.t('default') : conditions;
};

const describeBlock = (node: GraphNode, graph: Pick<ObjectGraph, 'nodes'>): string => {
  switch (toKey(node.keyword)) {
    case 'body':
      return describeBody(node, graph) || l10n.t('Health and damage');
    case 'weaponset':
      return [describeConditions(node), ...node.rows.flatMap((row) => row.ports.map((port) => port.name))].join(' · ');
    case 'armorset':
      return [describeConditions(node), readWord(findRow(node.rows, 'Armor'))].filter(Boolean).join(' · ');
    case 'locomotorset': {
      const speed = readWord(findRow(node.rows, 'Speed'));

      return [describeConditions(node), speed && l10n.t('Speed {0}', speed)].filter(Boolean).join(' · ');
    }
    case 'draw':
      return findModulePurpose(node.moduleType ?? node.keyword) ?? l10n.t('Draw a model');
    default:
      return findModulePurpose(node.moduleType ?? node.keyword) ?? describeFields(node);
  }
};

const describeFileKind = (kind: string): string =>
  ({ model: l10n.t('Model file'), animation: l10n.t('Animation file'), texture: l10n.t('Texture file'), sound: l10n.t('Sound file') })[kind] ??
  l10n.t('{0} file', kind);

const describeDefinition = (node: GraphNode, graph: Pick<ObjectGraph, 'nodes'>, facts: OverviewFacts): string => {
  switch (toKey(node.namespace ?? node.keyword)) {
    case 'weapon':
      return describeWeapon(node, facts);
    case 'locomotor': {
      const speed = readWord(findRow(node.rows, 'Speed'));

      return speed ? l10n.t('Speed {0}', speed) : describeFields(node);
    }
    case 'armor': {
      const types = node.rows.filter((row) => toKey(row.keyword) === 'armor').length;

      return types ? formatCount(types, l10n.t('damage type'), l10n.t('damage types')) : describeFields(node);
    }
    case 'fxlist':
    case 'objectcreationlist':
      return formatCount(node.sections.length, l10n.t('nugget'), l10n.t('nuggets'));
    case 'commandset':
      return formatCount(node.rows.filter((row) => row.ports.length).length, l10n.t('button'), l10n.t('buttons'));
    case 'commandbutton':
      return describeButton(node, facts) || describeFields(node);
    case 'specialpower': {
      const reload = readNumber(findRow(node.rows, 'ReloadTime'));

      return reload !== undefined ? l10n.t('reload {0} s', formatNumber(reload / 1000)) : describeFields(node);
    }
    case 'upgrade':
      return describeUpgrade(node) || describeFields(node);
    case 'object':
    case 'childobject':
    case 'objectreskin':
      return describeObject(node, graph);
    default:
      return describeFields(node);
  }
};

export const describeNodeSummary = (node: GraphNode, graph: Pick<ObjectGraph, 'nodes'>, facts: OverviewFacts): string => {
  switch (node.kind) {
    case 'object':
      return describeObject(node, graph);
    case 'module':
      return describeBlock(node, graph);
    case 'missing':
      return node.file ? l10n.t('No such file') : l10n.t('Not defined anywhere');
    case 'file':
      return node.file ? describeFileKind(node.file.kind) : l10n.t('File');
    default:
      return describeDefinition(node, graph, facts);
  }
};
