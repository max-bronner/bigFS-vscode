import { isPowerRoot } from '../../game/objects/graphRoots';

export interface RootLevel {
  level: 'overview' | 'detail';
  isOverviewSetAside: boolean;
}

export const chooseRootLevel = (shown: RootLevel, keyword: string): RootLevel => {
  if (isPowerRoot(keyword)) {
    return shown.level === 'overview' ? { level: 'detail', isOverviewSetAside: true } : shown;
  }
  return shown.isOverviewSetAside ? { level: 'overview', isOverviewSetAside: false } : shown;
};
