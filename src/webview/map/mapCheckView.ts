import {
  COUNTED,
  DEFAULT_OBJECT_LIMITS,
  createMapChecker,
  type MapCheckFacts,
  type MapCheckReport,
  type MapFinding,
  type ObjectLimits,
} from '../../formats/map/mapCheck';
import type { GroundHeights, GroundWater } from '../../formats/map/mapGround';
import { DEFAULT_MAX_ROAD_TYPES } from '../../formats/map/mapRoads';
import { DEFAULT_BUILD_RULES, type BuildRules } from '../../game/terrain/buildableGround';
import { element } from '../shared/element';
import type { MapCheckFactsMessage, TerrainTextureMessage } from './protocol';
import { state } from './state';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export const MAP_CHECK_SUMMARY = l10n.t('Map check');

const checker = createMapChecker();
let facts: MapCheckFacts | undefined;
let limits: ObjectLimits = DEFAULT_OBJECT_LIMITS;
const missingTextures = new Set<string>();
let water: readonly GroundWater[] = [];
let waterSource: unknown;
let heights: { source: unknown; value: GroundHeights | undefined } = { source: undefined, value: undefined };
let report: { map: unknown; facts: unknown; limits: unknown; missing: number; value: MapCheckReport } | undefined;

export const receiveCheckFacts = (message: MapCheckFactsMessage): void => {
  facts = message.facts;
  limits = message.limits;
};

export const getCheckFacts = (): { facts: MapCheckFacts | undefined; limits: ObjectLimits } => ({ facts, limits });

export const getRoadLimits = (): { maxSegments: number; maxTypes: number } => ({
  maxSegments: facts?.maxRoadSegments !== undefined && facts.maxRoadSegments > 0 ? facts.maxRoadSegments : limits.roadSegments.hard,
  maxTypes: facts?.maxRoadTypes ?? DEFAULT_MAX_ROAD_TYPES,
});

export const noteTerrainChanged = (): void => {
  heights = { source: undefined, value: undefined };
  report = undefined;
};

export const getBuildRules = (): BuildRules => ({
  allowedHeightVariation: facts?.heightVariation ?? DEFAULT_BUILD_RULES.allowedHeightVariation,
  minDistFromEdge: facts?.minEdgeDistance ?? DEFAULT_BUILD_RULES.minDistFromEdge,
});

export const noteTerrainTexture = (message: TerrainTextureMessage): void => {
  if (message.missing && message.name) {
    missingTextures.add(message.name);
  }
};

export const getMapCheckReport = (): MapCheckReport => {
  if (report && report.map === state.map && report.facts === facts && report.limits === limits && report.missing === missingTextures.size) {
    return report.value;
  }
  if (heights.source !== state.heights) {
    heights = {
      source: state.heights,
      value: state.heights && {
        ...state.heights,
        verticalScale: state.terrain?.verticalScale ?? 0,
        planes: state.terrain?.passability?.flags,
      },
    };
  }
  if (waterSource !== state.terrain?.water) {
    waterSource = state.terrain?.water;
    water = state.terrain?.water ?? [];
  }
  const value = checker.check(
    {
      objects: state.map.objects,
      waypointLinks: state.map.waypointLinks,
      triggerAreas: state.map.triggerAreas,
      scriptListCount: state.map.scripts.length,
      heights: heights.value,
      water,
      textureTileCount: state.terrain?.textures?.textureClasses.reduce((total, textureClass) => total + textureClass.tileCount, 0),
      missingTextures: [...missingTextures],
      players: state.map.sides.map((side) => String(side.find((entry) => entry.key === 'playerName')?.value.value ?? '')),
      mpPositionCount: state.map.mpPositionCount,
    },
    facts,
    limits,
  );

  report = { map: state.map, facts, limits, missing: missingTextures.size, value };
  return value;
};

const getLimitState = (count: number | undefined, limit: { soft: number; hard: number }): 'hard' | 'soft' | undefined =>
  count === undefined ? undefined : count > limit.hard ? 'hard' : count > limit.soft ? 'soft' : undefined;

const getCountsState = ({ counts, limits: held }: MapCheckReport): 'hard' | 'soft' | undefined => {
  const states = COUNTED.map(([key]) => getLimitState(counts[key], held[key]));

  return states.includes('hard') ? 'hard' : states.includes('soft') ? 'soft' : undefined;
};

const formatNumber = (value: number | undefined): string => (value === undefined ? '—' : value.toLocaleString('en-US'));

export const showMapCheckChip = (chip: HTMLElement, checked: MapCheckReport): void => {
  const { counts, findings, limits: held } = checked;
  const errors = findings.filter((finding) => finding.severity === 'error').length;
  const warnings = findings.filter((finding) => finding.severity === 'warning').length;
  const limitState = getCountsState(checked);
  const badge = element('span', errors || warnings ? String(errors + warnings) : '', 'map-check-badge');

  badge.hidden = !errors && !warnings;
  badge.classList.toggle('error', errors > 0);
  const total = counts.total === 1 ? l10n.t('1 object') : l10n.t('{0} objects', formatNumber(counts.total));

  chip.replaceChildren(element('span', total), badge);
  chip.classList.toggle('over-soft', limitState === 'soft');
  chip.classList.toggle('over-hard', limitState === 'hard');
  chip.title = [
    ...COUNTED.map(([key, label]) => l10n.t('{0} {1} (soft {2}, hard {3})', label, formatNumber(counts[key]), formatNumber(held[key].soft), formatNumber(held[key].hard))),
    errors || warnings ? l10n.t('{0}, {1}: open Map check', formatCount(errors, l10n.t('error'), l10n.t('errors')), formatCount(warnings, l10n.t('warning'), l10n.t('warnings'))) : l10n.t('Map check: no problems found'),
  ].join('\n');
  chip.setAttribute('aria-label', l10n.t('{0}, {1} errors and {2} warnings; opens the map check', total, errors, warnings));
};

const SEVERITY_LABELS: Record<MapFinding['severity'], string> = { error: l10n.t('Error'), warning: l10n.t('Warning'), note: l10n.t('Note') };

export const createMapCheckSection = (checked: MapCheckReport, goTo: (x: number, y: number) => void): HTMLDetailsElement => {
  const { counts, findings, limits: held } = checked;
  const section = element('details', undefined, 'map-check');
  const problems = findings.filter((finding) => finding.severity !== 'note').length;
  const table = element('table', undefined, 'dict');

  section.append(element('summary', MAP_CHECK_SUMMARY));
  section.querySelector('summary')!.append(element('span', problems ? l10n.t(' · {0} to look at', problems) : l10n.t(' · no problems'), 'muted'));
  for (const [key, label] of COUNTED) {
    const count = counts[key];
    const limit = held[key];
    const row = element('tr');
    const value = element('td', l10n.t('{0} of {1} (hard {2})', formatNumber(count), formatNumber(limit.soft), formatNumber(limit.hard)));
    const limitState = getLimitState(count, limit);

    row.title = l10n.t('Soft limit {0}: a warning past it. Hard limit {1}: an error past it', formatNumber(limit.soft), formatNumber(limit.hard));

    if (limitState) {
      value.classList.add(limitState === 'hard' ? 'over-hard' : 'over-soft');
    }
    row.append(element('td', label, 'key'), value);
    table.append(row);
  }
  section.append(table);

  const list = element('ul', undefined, 'map-check-findings');

  for (const finding of findings) {
    const item = element('li', undefined, `finding ${finding.severity}`);
    const label = `${SEVERITY_LABELS[finding.severity]}: ${finding.message}`;

    if (finding.at) {
      const [x, y] = finding.at;
      const button = element('button', finding.message, 'finding-go');

      button.type = 'button';
      button.title = l10n.t('Go there ({0}, {1})', Math.round(x), Math.round(y));
      button.setAttribute('aria-label', label);
      button.onclick = () => goTo(x, y);
      item.append(button);
    } else {
      item.append(element('span', finding.message));
      item.setAttribute('aria-label', label);
    }
    list.append(item);
  }
  section.append(list);
  return section;
};
