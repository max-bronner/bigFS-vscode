import type { TemplateFacts, TerrainFacts } from './readTemplateFacts';
import { l10n } from '../../../core/l10n';

export type TerrainFactsRow = readonly string[];

export type TemplateFactsRow = readonly (string | number)[];

const KEPT_KIND_OF = new Set(['TREE', 'SHRUB', 'AMBIENTSOUND', 'CAPTUREFLAG', 'BRIDGE', 'BRIDGE_TOWER', 'TACTICAL_MARKER', 'STRUCTURE', 'LINKED_TO_FLAG', 'CAPTURABLE', 'ECONOMY_STRUCTURE', 'ROCK_VENDOR']);

const KEPT_BEHAVIORS = new Set(['animalaiupdate', 'spawnbehavior']);

const KEPT_DRAWS = new Set(['w3dtreedraw', 'w3dpropdraw', 'w3ddefaultdraw']);

const split = (value: unknown): string[] => (typeof value === 'string' && value ? value.split('|') : []);

export const toTerrainFactsRow = (facts: TerrainFacts): TerrainFactsRow => [facts.classType ?? '', facts.regions.join('|')];

export const fromTerrainFactsRow = (name: string, row: TerrainFactsRow): TerrainFacts => ({
  name,
  classType: typeof row[0] === 'string' && row[0] ? row[0] : undefined,
  regions: split(row[1]),
});

export const toTemplateFactsRow = (facts: TemplateFacts): TemplateFactsRow => [
  facts.editorSorting ?? '',
  facts.kindOf.filter((flag) => KEPT_KIND_OF.has(flag)).join('|'),
  [...new Set(facts.draws.map((draw) => (KEPT_DRAWS.has(draw.toLowerCase()) ? draw : l10n.t('Other'))))].join('|'),
  facts.behaviors.filter((behavior) => KEPT_BEHAVIORS.has(behavior.toLowerCase())).join('|'),
  facts.isHarvestable ? 1 : 0,
  facts.side ?? '',
  facts.soundAmbient ?? '',
  facts.model ?? '',
];

export const fromTemplateFactsRow = (name: string, row: TemplateFactsRow): TemplateFacts => {
  const text = (at: number) => (typeof row[at] === 'string' && row[at] ? (row[at] as string) : undefined);

  return {
    name,
    editorSorting: text(0),
    kindOf: split(row[1]),
    draws: split(row[2]),
    behaviors: split(row[3]),
    isHarvestable: row[4] === 1,
    side: text(5),
    soundAmbient: text(6),
    model: text(7),
  };
};
