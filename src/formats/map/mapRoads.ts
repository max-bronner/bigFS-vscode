import type { DictValue } from './mapFile';
import { l10n } from '../../core/l10n';

export const ROAD_START = 0x2;
export const ROAD_END = 0x4;
export const ROAD_ANGLED = 0x8;
export const ROAD_TIGHT = 0x40;
export const ROAD_END_CAP = 0x80;

export const DEFAULT_MAX_ROAD_SEGMENTS = 4000;
export const DEFAULT_MAX_ROAD_TYPES = 65;

export type RoadCorner = 'broad' | 'tight' | 'angled';

export const ROAD_CORNERS: readonly { corner: RoadCorner; label: string }[] = [
  { corner: 'broad', label: l10n.t('Broad curve') },
  { corner: 'tight', label: l10n.t('Tight curve') },
  { corner: 'angled', label: l10n.t('Angled') },
];

export const getCornerFlags = (corner: RoadCorner): number => (corner === 'angled' ? ROAD_ANGLED : corner === 'tight' ? ROAD_TIGHT : 0);

export const readCorner = (flags: number): RoadCorner => (flags & ROAD_ANGLED ? 'angled' : flags & ROAD_TIGHT ? 'tight' : 'broad');

export const withCorner = (flags: number, corner: RoadCorner): number => (flags & ~(ROAD_ANGLED | ROAD_TIGHT)) | getCornerFlags(corner);

export const withEndCap = (flags: number, isCapped: boolean): number => (isCapped ? flags | ROAD_END_CAP : flags & ~ROAD_END_CAP);

export const isRoadFlags = (flags: number): boolean => (flags & (ROAD_START | ROAD_END)) !== 0;

export const getRoadPointProperties = (template: string, uniqueNumber: number): { key: string; value: DictValue }[] => [
  { key: 'objectInitialHealth', value: { type: 'int', value: 100 } },
  { key: 'objectEnabled', value: { type: 'bool', value: true } },
  { key: 'objectIndestructible', value: { type: 'bool', value: false } },
  { key: 'objectUnsellable', value: { type: 'bool', value: false } },
  { key: 'objectPowered', value: { type: 'bool', value: true } },
  { key: 'objectRecruitableAI', value: { type: 'bool', value: true } },
  { key: 'objectTargetable', value: { type: 'bool', value: false } },
  { key: 'objectBasePriority', value: { type: 'int', value: 40 } },
  { key: 'objectBasePhase', value: { type: 'int', value: 1 } },
  { key: 'originalOwner', value: { type: 'string', value: '/team' } },
  { key: 'uniqueID', value: { type: 'string', value: `${template} ${uniqueNumber}` } },
  { key: 'objectLayer', value: { type: 'string', value: '' } },
];

interface RoadPlacement {
  flags: number;
  template: string;
}

export const countRoads = (objects: readonly RoadPlacement[]): { segments: number; types: Set<string> } => {
  const types = new Set<string>();
  let segments = 0;

  objects.forEach((object, index) => {
    if (object.flags & ROAD_START && (objects[index + 1]?.flags ?? 0) & ROAD_END) {
      segments++;
      types.add(object.template.toLowerCase());
    }
  });
  return { segments, types };
};
